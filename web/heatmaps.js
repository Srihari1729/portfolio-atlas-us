import {cash, empty, escape as e, nameOf, pct, svg, ticker, when} from './format.js';
import {pageHeader} from './views.js';
import {heatScale, heatPaint, heatLegend, readHeatPalette, setHeatPalette} from './heat-color.js';
import {heatMetric, heatMetricLabel, heatFormat, heatInspector, heatSessionObservation} from './heat-metrics.js';
import {heatMatrix, sortHeatRows} from './heat-matrix.js';
import {portfolioLayout, labelPlan, companyName, segmentOf, adjacentTile, compactFace} from './portfolio-map-layout.js';

const modes=[['xirr','Position XIRR'],['today','Today'],['gainPct','Open return'],['period','Market return'],['weight','Weight']];
const extras=[['tradeXirr','Trade-backed XIRR'],['sessionPnl','Session P&L'],['openPnl','Unrealized P&L']];
const periods=['1D','1W','1M','3M','6M','1Y','3Y','5Y','all'].map(k=>[k,k==='all'?'All time':k]);
const assets=[['stocks','Stocks'],['funds','Other funds'],['etfs','ETFs'],['all','All assets']];
const cohorts=[['all','All holdings'],['cross','Positive XIRR, down today'],['up','Positive metric'],['down','Negative metric'],['missing','Metric unavailable']];
const cashModes=new Set(['sessionPnl','openPnl']);
const memory=new WeakMap();
const options=(items,selected)=>items.map(([v,label])=>'<option value="'+e(v)+'"'+(v===selected?' selected':'')+'>'+e(label)+'</option>').join('');
const field=(key,title,items,value)=>'<label class="ph-field"><span>'+e(title)+'</span><select data-opt="'+key+'">'+options(items,value)+'</select></label>';
const btn=(attr,text,active=null,label='')=>'<button type="button" '+attr+(active===null?'':' aria-pressed="'+active+'"')+(label?' aria-label="'+e(label)+'"':'')+'>'+text+'</button>';
const enterSearch=(row,words)=>words.every(word=>row.includes(word));
const positionsFor=(model,key)=>key==='all'?model.rows:key==='stocks'?model.equity:model.funds.filter(row=>key==='etfs'?row.navType==='ETF':row.navType!=='ETF');
const styleRect=t=>'left:'+t.x.toFixed(2)+'px;top:'+t.y.toFixed(2)+'px;width:'+Math.max(0,t.w).toFixed(2)+'px;height:'+Math.max(0,t.h).toFixed(2)+'px;';
const formatPart=(v)=>Number.isFinite(v)?(Math.abs(v)>0 && Math.abs(v)<.1?heatFormat('today',v):pct(v,1,true)):'—';
const method={
  xirr:'Annualized return on dated open lots, that reconcile to recorded basis.',
  today:'Latest comparable move in the saved market data.',
  gainPct:'Unrealized gain or loss relative to the recorded cost of the open position.',
  period:'Saved close-to-close security return over the selected horizon.',
  weight:'Share of the selected portfolio’s total market value.',
  tradeXirr:'Annualized return where dated trade purchases reconcile to the open position.',
  sessionPnl:'Dollar change in the position over its latest covered session.',
  openPnl:'Current value less the recorded cost of covered open units.',
};

export function heatmaps(state) {
  return pageHeader(state)+'<atlas-portfolio-map class="ph-workbench"></atlas-portfolio-map>';
}
export function mountHeatmaps(main,state,model,allModels) {
  const el=main.querySelector('atlas-portfolio-map');
  if(el)el.bind(state,model,allModels?.all ?? model);
  return ()=>el?.disconnect();
}

class PortfolioHeatmap extends HTMLElement {
  bind(state,model,combinedModel) {
    this.disconnect();
    this.state=state;this.model=model;this.combined=combinedModel;
    this.ui=memory.get(state) || {
      metric:'xirr',period:'1Y',view:'map',asset:'stocks',sector:'',size:'value',group:'sector',
      query:'',cohort:'all',rank:'value',rankOpen:false,more:false,expanded:false,selected:'',
      sortKey:'value',sortDir:'desc',page:0,namePage:0,rankLimit:40,
    };
    memory.set(state,this.ui);
    const u=this.ui;
    if(u.scope!==model.scope){
      Object.assign(u,{scope:model.scope,asset:model.scope==='2'?'all':model.scope==='1'?'stocks':u.asset,sector:'',selected:'',page:0,query:''});
    }
    if(state.privateMode){
      if(cashModes.has(u.metric))u.metric='xirr';
      if(cashModes.has(u.sortKey))u.sortKey='value';
    }
    this.rowsById=new Map(model.rows.map(r=>[r.isin,r]));
    this.searchText=new Map(model.rows.map(r=>[r.isin,[nameOf(r),companyName(r),ticker(r),r.isin,segmentOf(r)].join(' ').toLocaleLowerCase()]));
    this.names=new Map(model.rows.map(r=>[r.isin,companyName(r)]));
    this.symbols=new Map(model.rows.map(r=>[r.isin,r.marketQuote?.symbol||r.symbol?ticker(r):'']));
    this.metricCache=new Map();
    this.palette=readHeatPalette();
    this.innerHTML='<section class="ph-panel" aria-label="Portfolio performance map">'+
      '<header class="ph-head"><div><h2>Portfolio performance map</h2><p class="ph-method"></p></div><div class="ph-head-actions"></div></header>'+
      '<div class="ph-top"></div><div class="ph-filters" hidden></div><div class="ph-summary" aria-label="Coverage and breadth"></div>'+
      '<div class="ph-map-section"><div class="ph-mapbar"></div><div class="ph-scale"></div><div class="ph-grid"><div class="ph-map-side"><div class="ph-canvas" role="group" aria-label="Portfolio holdings treemap" aria-describedby="ph-map-help"></div><div class="ph-map-foot"></div></div>'+
      '<aside class="ph-rail" aria-label="Holdings index"><div class="ph-rail-pin" hidden></div><div class="ph-rank-head"></div><div class="ph-list"></div></aside></div></div>'+
      '<div class="ph-names" hidden></div><div class="ph-matrix"></div><div class="ph-pin"></div><div class="ph-bottom"></div><span class="sr-only ph-live" role="status" aria-live="polite"></span></section>';
    this.refs=Object.fromEntries(['method','head-actions','top','filters','summary','map-section','mapbar','scale','rail-pin','grid','canvas','map-foot','rail','rank-head','list','names','matrix','pin','bottom','live'].map(k=>[k,this.querySelector('.ph-'+k)]));
    this.abort=new AbortController();
    const signal=this.abort.signal;
    this.addEventListener('click',ev=>this.click(ev),{signal});
    this.addEventListener('change',ev=>this.change(ev),{signal});
    this.addEventListener('input',ev=>{if(ev.target.matches('[data-hm-query]'))this.search(ev.target.value);},{signal});
    this.addEventListener('keydown',ev=>this.keys(ev),{signal});
    this.refs.canvas.addEventListener('pointerover',ev=>{if(ev.pointerType!=='touch')this.tooltip(ev.target.closest('[data-tile]'));},{signal});
    this.refs.canvas.addEventListener('pointerleave',()=>this.tooltip(null),{signal});
    this.refs.canvas.addEventListener('focusin',ev=>this.tooltip(ev.target.closest('[data-tile]')),{signal});
    this.refs.canvas.addEventListener('focusout',()=>this.tooltip(null),{signal});
    window.addEventListener('atlas-heat-palette',()=>{this.palette=readHeatPalette();this.refresh(false);},{signal});
    this.observer=new ResizeObserver(()=>this.drawMap(false));
    this.observer.observe(this.refs.canvas);
    this.font=getComputedStyle(this).fontFamily;
    this.refresh(true);
    document.fonts?.ready.then(()=>{if(!signal.aborted){this.font=getComputedStyle(this).fontFamily;this.drawMap(true);}});
  }
  disconnect() {
    this.abort?.abort();
    this.observer?.disconnect();
    this.layout=null;
  }
  disconnectedCallback(){this.disconnect();}
  val(row,metric=this.ui.metric) {
    const cacheKey=metric+'|'+(metric==='period'?this.ui.period:'');
    if(!this.metricCache.has(cacheKey)){
      this.metricCache.set(cacheKey,new Map(this.model.rows.map(r=>[r.isin,heatMetric(r,metric,this.ui.period,this.model)])));
    }
    return this.metricCache.get(cacheKey).get(row.isin);
  }
  filterRows() {
    const u=this.ui;
    this.universe=positionsFor(this.model,u.asset);
    this.groups=Array.from(new Set(this.universe.map(segmentOf))).sort();
    if(u.sector && !this.groups.includes(u.sector))u.sector='';
    const scoped=u.sector?this.universe.filter(row=>segmentOf(row)===u.sector):this.universe;
    this.filtered=scoped.filter(row=>{
      if(u.cohort==='all')return true;
      if(u.cohort==='cross')return this.val(row,'xirr')>0 && this.val(row,'today')<0;
      const v=this.val(row);
      return u.cohort==='up'?v>0:u.cohort==='down'?v<0:!Number.isFinite(v);
    });
    this.matchRows();
  }
  matchRows() {
    const words=this.ui.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    this.matches=words.length?this.filtered.filter(r=>enterSearch(this.searchText.get(r.isin),words)):this.filtered;
    this.matchIds=new Set(this.matches.map(r=>r.isin));
    this.classList.toggle('ph-searching',!!words.length);
  }
  refresh(newLayout) {
    if(!this.refs)return;
    const u=this.ui,ref=this.refs;
    const focused=this.contains(document.activeElement)?document.activeElement:null;
    const focusInfo=focused && Array.from(focused.attributes).find(a=>a.name.startsWith('data-') && !['data-security'].includes(a.name));
    if(newLayout)this.layout=null;
    this.filterRows();
    this.scale=heatScale(u.metric,u.period,this.combined);
    this.classList.toggle('ph-expanded',u.expanded);
    ref.method.textContent=method[u.metric];
    ref['head-actions'].innerHTML='<div class="ph-seg" aria-label="Heatmap view">'+
      btn('data-view="map"',svg('Grid2X2',15)+' Map',u.view==='map')+btn('data-view="names"','Name tiles',u.view==='names')+btn('data-view="matrix"',svg('List',15)+' Matrix',u.view==='matrix')+'</div>'+
      btn('class="ph-expand-btn" data-do="expand"',u.expanded?'Collapse':'Expand',u.expanded,u.expanded?'Exit expanded view':'Expand heatmap');
    const m=this.state.privateMode?extras.filter(([k])=>!cashModes.has(k)):extras;
    ref.top.innerHTML='<div class="ph-metric-row"><div class="ph-seg ph-metrics" aria-label="Map metric">'+
      modes.map(([k,n])=>btn('data-metric="'+k+'"',n,u.metric===k)).join('')+'</div><label class="ph-extra"><span class="sr-only">Additional metrics</span><select aria-label="Additional metrics" data-opt="extra">'+
      options([['','More metrics'],...m],m.some(([k])=>k===u.metric)?u.metric:'')+'</select></label></div>'+
      (u.metric==='period'?'<div class="ph-periods" aria-label="Market return horizon">'+periods.map(([k,n])=>btn('data-period="'+k+'"',n,u.period===k)).join('')+'</div>':'');
    ref.filters.hidden=!u.more;
    ref.filters.innerHTML=field('sector','Sector or fund type',[['','All sectors'],...this.groups.map(n=>[n,n])],u.sector)+
      field('group','Group by',[['sector','Sector / fund type'],['none','Ungrouped']],u.group)+field('size','Tile area',[['value','Market value'],['equal','Equal size']],u.size)+
      field('cohort','Show',cohorts,u.cohort)+
      field('palette','Color palette',[['emerald','Emerald / rust'],['blue','Blue / orange']],this.palette);
    this.drawSummary();
    ref['mapbar'].innerHTML='<div class="ph-scope"><div class="ph-asset"><select aria-label="Asset class" data-opt="asset">'+options(assets,u.asset)+'</select></div>'+
      (u.sector?btn('data-do="back" class="ph-crumb"',svg('ChevronLeft',13)+e(u.sector),null, 'Show all sectors'):'')+
      (u.cohort!=='all'?btn('data-do="reset-cohort" class="ph-crumb"',e(cohorts.find(c=>c[0]===u.cohort)?.[1])+' ×',null,'Clear cohort filter'):'')+
      '</div><div class="ph-tools"><label class="ph-search">'+svg('Search',15)+'<input type="search" data-hm-query aria-label="Find a holding" placeholder="Find a holding" value="'+e(u.query)+'"></label><div class="ph-suggestions" hidden></div>'+
      btn('data-do="reset"','Reset view')+
      btn('data-do="filters" aria-expanded="'+u.more+'"',svg('SlidersHorizontal',15)+' Filters')+
      (u.view==='map'?btn('data-do="rank" aria-expanded="'+u.rankOpen+'"',svg('List',15)+' Index'):'' )+'</div>';
    ref.grid.hidden=u.view!=='map';ref['map-foot'].hidden=u.view!=='map';
    ref.rail.hidden=!u.rankOpen;
    ref.grid.classList.toggle('ph-with-rail',u.rankOpen);
    ref.matrix.hidden=u.view!=='matrix';
    ref.scale.innerHTML=heatLegend(this.scale,this.palette);
    ref.bottom.innerHTML='<span>As of '+when(this.model.date)+'</span>';
    this.drawMap(true);
    this.drawRank();this.drawNames();this.drawSuggestions();
    this.drawMatrix();
    this.drawPin();
    if(focusInfo && !focused.isConnected) {
      const replacement=this.querySelector('['+focusInfo.name+'="'+CSS.escape(focusInfo.value)+'"]');
      if(replacement)replacement.focus({preventScroll:true});
    }
  }
  drawSummary() {
    const list=this.filtered,u=this.ui;
    let total=0,covered=0,up=0,down=0,flat=0;
    const vals=[];
    for(const row of list) {
      const value=row.value||0, n=this.val(row);
      total+=value;
      if(!Number.isFinite(n))continue;
      vals.push(n);
      const basis={xirr:'xirrValue',tradeXirr:'tradeXirrValue',gainPct:'coveredValue',openPnl:'coveredValue'};
      const sessionBased=u.metric==='today' || u.metric==='sessionPnl' || u.metric==='period' && u.period==='1D';
      const basisValue=sessionBased && row.asset==='Equity'?heatSessionObservation(row,this.model)?.value:row[basis[u.metric]];
      covered+=Math.min(value,Math.max(0,basisValue??value));
      if(n>0)up++;else if(n<0)down++;else flat++;
    }
    vals.sort((a,b)=>a-b);
    const mid=Math.floor(vals.length/2),median=vals.length?(vals[mid]+vals[(vals.length-1)>>1])/2:null;
    const summary=(label,value,note)=>'<div><span>'+label+'</span><strong>'+value+'</strong><small>'+note+'</small></div>';
    this.refs.summary.innerHTML=summary('Covered value',pct(total?100*covered/total:null,1),vals.length+' of '+list.length+' holdings')+
      summary('Median '+(u.metric==='period'?'return':heatMetricLabel(u.metric,u.period)),heatFormat(u.metric,median),'Across covered holdings')+
      summary('Market value',cash(total,{privateMode:this.state.privateMode}),pct(this.model.total?100*total/this.model.total:null,1)+' of portfolio')+
      (u.metric==='weight'?summary('Largest weight',heatFormat('weight',vals.at(-1)),'Within this selection'):
      '<div class="ph-breadth"><span>Direction</span><div><b class="positive">↑ '+up+'</b><b>→ '+flat+'</b><b class="negative">↓ '+down+'</b></div><small>Positive · Flat · Negative</small></div>');
  }
  drawMap(force=false) {
    const u=this.ui,ref=this.refs;
    if(!ref||u.view!=='map'||!this.isConnected)return;
    const width=ref.canvas.clientWidth,height=ref.canvas.clientHeight;
    if(!width||!height)return;
    if(!this.layout || this.layout.width!==width || this.layout.height!==height) {
      const layout=portfolioLayout(this.filtered,width,height,{size:u.size,grouped:u.group==='sector',sector:u.sector});
      this.layout={...layout,width,height};
      this.visibleTiles=new Map(layout.tiles.map(t=>[t.key,t]));
      force=true;
    }
    if(!force)return;
    const {groups,tiles}=this.layout;
    const focusKey=this.focusKey && this.visibleTiles.has(this.focusKey)?this.focusKey:tiles.find(t=>t.row)?.key ?? tiles[0]?.key;
    const groupsHTML=groups.filter(g=>g.header).map(g=>'<button type="button" class="ph-group" style="'+styleRect({...g,h:g.header})+'" data-sector="'+e(g.name)+'" aria-label="Zoom into '+e(g.name)+'" title="'+e(g.name)+'"><span>'+e(g.name)+'</span>'+svg('ChevronRight',11)+'</button>').join('');
    ref.canvas.innerHTML=tiles.length?groupsHTML+tiles.map(t=>this.tileHTML(t,focusKey)).join(''):empty('No holdings to map',this.filtered.length?'These positions have no positive market value. Choose Equal size or use the index.':'Change the asset class, sector or filter.');
    this.contextualPin();
    const unvalued=u.size==='value'?this.filtered.filter(r=>!(r.value>0)).length:0;
    ref['map-foot'].innerHTML='<span id="ph-map-help">Area by '+(u.size==='equal'?'holding count':'market value')+' · Select a holding to inspect it.'+
      (unvalued?' '+unvalued+' without positive values appear in Name tiles.':'')+'</span>';
  }
  tileHTML(t,focusKey) {
    const u=this.ui,row=t.row,primary=this.val(row);
    const color=heatPaint(this.scale,primary,this.palette),matches=this.matchIds.has(t.key);
    const compact=u.metric==='weight'?pct(primary,2):cashModes.has(u.metric)?cash(primary,{signed:true}):formatPart(primary);
    const title=this.names.get(t.key),symbol=this.symbols.get(t.key);
    const secondKey=u.metric==='today'?'xirr':'today';
    const second=(secondKey==='today'?'Today ':'XIRR ')+formatPart(this.val(row,secondKey));
    let label=labelPlan(t,title,symbol,compact,second,this.font);
    let condensed=false;
    if(!label.lines || label.symbolOnly){
      const alternate=labelPlan(t,title,symbol,compact,second,compactFace);
      if(alternate.lines && !alternate.symbolOnly){label=alternate;condensed=true;}
    }
    const titleText=nameOf(row)+' · '+(symbol?symbol+' · ':'')+heatMetricLabel(u.metric,u.period)+' '+heatFormat(u.metric,primary)+' · '+second;
    const clsName='ph-tile'+(condensed?' ph-condensed':'')+(color.missing?' hg-missing':'')+(u.selected===t.key?' ph-selected':'')+(matches?' ph-match':'');
    return '<button type="button" class="'+clsName+'" data-tile="'+e(t.key)+'" data-isin="'+e(row.isin)+'" style="'+styleRect(t)+
      '--tile-fill:'+color.fill+';--tile-ink:'+color.ink+';" tabindex="'+(t.key===focusKey?'0':'-1')+'" aria-pressed="'+(u.selected===t.key)+'" aria-label="'+e(titleText)+'" title="'+e(titleText)+'">'+
      (label.lines?'<b class="ph-name'+(label.symbolOnly?' ph-symbol-only':'')+'" style="font-size:'+label.titleSize+'px">'+label.lines.map(s=>'<span>'+e(s)+'</span>').join('')+'</b>':'')+
      (label.showSymbol?'<span class="ph-symbol">'+e(symbol)+'</span>':'')+
      (label.valueSize?'<strong class="ph-value" style="font-size:'+label.valueSize+'px">'+e(compact)+'</strong>':'')+
      (label.showSecondary?'<small class="ph-second">'+e(second)+'</small>':'')+'</button>';
  }
  contextualPin() {
    const u=this.ui, ref=this.refs.canvas;
    ref.querySelector('.ph-inspect-card')?.remove();
    if(u.view!=='map'||u.rankOpen||!u.selected)return;
    const t=this.visibleTiles?.get(u.selected),r=t?.row;
    if(!r)return;
    const card=document.createElement('section');card.className='ph-inspect-card';card.setAttribute('aria-label','Pinned holding summary');
    card.innerHTML='<div><span>'+e(this.symbols.get(r.isin)||r.navType)+' · '+e(segmentOf(r))+'</span>'+
      btn('data-do="unpin"',svg('X',14),null,'Clear pin')+'</div><b>'+e(nameOf(r))+'</b><dl>'+
      [...new Set([u.metric,'xirr','today','gainPct'])].slice(0,3).map(k=>'<div><dt>'+e(heatMetricLabel(k,u.period))+'</dt><dd>'+heatFormat(k,this.val(r,k))+'</dd></div>').join('')+
      '</dl><footer>'+btn('data-do="details"','Details')+btn('data-security="'+e(r.isin)+'"','Open research '+svg('ArrowUpRight',13))+'</footer>';
    ref.append(card);
    const x=Math.max(3,Math.min(t.x+t.w/2-card.offsetWidth/2,ref.clientWidth-card.offsetWidth-3));
    const y=t.y+t.h+card.offsetHeight+4<ref.clientHeight?t.y+t.h+3:Math.max(3,t.y-card.offsetHeight-3);
    Object.assign(card.style,{left:x+'px',top:y+'px'});
  }
  tooltip(button) {
    const ref=this.refs.canvas;
    ref.querySelector('.ph-tooltip')?.remove();
    if(!button || this.ui.selected===button.dataset.tile)return;
    const tile=this.visibleTiles?.get(button.dataset.tile);
    if(!tile)return;
    const r=tile.row, u=this.ui;
    const el=document.createElement('div');el.className='ph-tooltip';el.setAttribute('aria-hidden','true');
    const detail=[this.symbols.get(r.isin),segmentOf(r),heatMetricLabel(u.metric,u.period)+' '+heatFormat(u.metric,this.val(r))].filter(Boolean).join(' · ');
    el.innerHTML='<b>'+e(nameOf(r))+'</b><span>'+e(detail)+'</span>';
    ref.append(el);
    const x=Math.max(2,Math.min(tile.x,ref.clientWidth-el.offsetWidth-2));
    const y=tile.y+tile.h+el.offsetHeight+3<=ref.clientHeight?tile.y+tile.h+2:Math.max(2,tile.y-el.offsetHeight-2);
    Object.assign(el.style,{left:x+'px',top:y+'px'});
  }
  drawSuggestions() {
    const el=this.refs.mapbar.querySelector('.ph-suggestions');
    if(!el)return;
    const active=this.ui.query.trim() && this.ui.view==='map' && !this.ui.rankOpen && !this.dismissedSearch;
    el.hidden=!active;
    if(!active){el.replaceChildren();return;}
    el.innerHTML='<span>'+this.matches.length+' matching holdings</span>'+this.matches.slice(0,8).map(row=>
      btn('data-hm-pick="'+e(row.isin)+'"', '<b>'+e(this.names.get(row.isin))+'</b><small>'+e(this.symbols.get(row.isin)||segmentOf(row))+'</small>')
    ).join('');
  }
  drawRank() {
    const u=this.ui,ref=this.refs;
    if(!u.rankOpen||u.view!=='map')return;
    const sortKey=u.rank==='value'||u.rank==='name'?u.rank:u.metric;
    const rows=sortHeatRows(this.matches,sortKey,u.rank==='low'||u.rank==='name'?'asc':'desc',this.model,u.period);
    this.drawCompactPin();
    ref['rank-head'].innerHTML='<div><h3>Holdings index</h3><span>'+rows.length+'</span></div>'+
      '<select aria-label="Rank holdings" data-opt="rank">'+options([['value','Largest positions'],['high','Highest metric'],['low','Lowest metric'],['name','Company A–Z']],u.rank)+'</select>';
    const oldScroll=ref.list.scrollTop;
    ref.list.innerHTML=rows.length?rows.slice(0,u.rankLimit).map(r=>{
      const v=this.val(r), paint=heatPaint(this.scale,v,this.palette);
      return '<button type="button" class="ph-rank-item" data-hm-pick="'+e(r.isin)+'" aria-pressed="'+(u.selected===r.isin)+'" title="'+e(nameOf(r))+'"><i style="--swatch:'+paint.fill+'" class="'+(paint.missing?'hg-missing':'')+'"></i>'+
        '<span><b>'+e(this.names.get(r.isin))+'</b><small>'+e(this.symbols.get(r.isin)||segmentOf(r))+(u.rank==='value'?' · '+pct(r.weight,2):'')+'</small></span><strong>'+heatFormat(u.metric,v)+'</strong></button>';
    }).join('')+(rows.length>u.rankLimit?btn('data-do="more-ranks" class="ph-rank-more"','Show more holdings'):''):
      empty('No matches','Try the ticker or company name.');
    ref.list.scrollTop=oldScroll;
  }
  drawNames() {
    const u=this.ui,el=this.refs.names;
    el.hidden=u.view!=='names';
    if(el.hidden){el.replaceChildren();return;}
    const sorted=sortHeatRows(this.matches,'name','asc',this.model,u.period);
    const size=24,pages=Math.max(1,Math.ceil(sorted.length/size));
    u.namePage=Math.min(pages-1,Math.max(0,u.namePage||0));
    const start=u.namePage*size, rows=sorted.slice(start,start+size);
    const second=u.metric==='today'?'xirr':'today';
    el.innerHTML='<div class="ph-namebar"><span>Equal-area tiles · A–Z'+(rows.length?' · '+(start+1)+'–'+(start+rows.length)+' of '+sorted.length:'')+'</span><div>'+
      btn('data-name-page="'+(u.namePage-1)+'"'+(u.namePage===0?' disabled':''),'Previous')+
      btn('data-name-page="'+(u.namePage+1)+'"'+(u.namePage>=pages-1?' disabled':''),'Next')+'</div></div>'+
      (rows.length?'<div class="ph-namegrid">'+rows.map(row=>{
        const n=this.val(row),paint=heatPaint(this.scale,n,this.palette);
        return '<button type="button" class="ph-namecard'+(paint.missing?' hg-missing':'')+'" data-hm-pick="'+e(row.isin)+'" aria-pressed="'+(u.selected===row.isin)+'" style="--fill:'+paint.fill+';--ink-color:'+paint.ink+'">'+
          '<strong>'+e(nameOf(row))+'</strong><span>'+e([this.symbols.get(row.isin),segmentOf(row)].filter(Boolean).join(' · '))+'</span><div>'+
          '<b>'+e(heatFormat(u.metric,n))+'</b><small>'+heatMetricLabel(second,u.period)+' '+heatFormat(second,this.val(row,second))+'</small></div></button>';
      }).join('')+'</div>':empty('No matching holdings','Change the search or filters.'));
  }
  drawMatrix() {
    const u=this.ui;
    if(u.view!=='matrix'){this.refs.matrix.replaceChildren();return;}
    this.refs.matrix.innerHTML=heatMatrix(this.matches,{model:this.model,combinedModel:this.combined,metric:u.metric,period:u.period,palette:this.palette,
      privateMode:this.state.privateMode,sortKey:u.sortKey,sortDir:u.sortDir,page:u.page,selected:u.selected});
  }
  drawCompactPin() {
    const u=this.ui,r=this.rowsById.get(u.selected),el=this.refs['rail-pin'];
    el.hidden=!r;
    if(!r){el.replaceChildren();return;}
    el.innerHTML='<span>Pinned holding</span><b>'+e(nameOf(r))+'</b><span>'+e(heatMetricLabel(u.metric,u.period))+' '+heatFormat(u.metric,this.val(r))+'</span><div>'+
      btn('data-do="details"','Details')+' '+btn('data-security="'+e(r.isin)+'"','Open research')+'</div>';
  }
  drawPin() {
    const r=this.rowsById.get(this.ui.selected);
    if(!r){this.refs.pin.hidden=true;this.refs.pin.replaceChildren();return;}
    this.refs.pin.hidden=false;
    this.refs.pin.innerHTML='<div class="ph-pin-actions"><span>'+svg('Bookmark',15)+' Pinned holding</span>'+btn('data-do="unpin"','Clear pin')+'</div>'+
      heatInspector(r,{model:this.model,metric:this.ui.metric,period:this.ui.period,privateMode:this.state.privateMode});
    this.refs.pin.id='ph-pinned';
  }
  search(value) {
    const u=this.ui;this.dismissedSearch=false;u.query=value;u.page=0;u.namePage=0;u.rankLimit=40;
    this.matchRows();this.drawMap(true);this.drawRank();this.drawNames();this.drawSuggestions();this.drawMatrix();
    this.refs.live.textContent=value?this.matches.length+' matching holdings. Press Enter to reveal the first.':'Showing all holdings.';
  }
  select(isin,{reveal=false,showInspector=false}={}) {
    const u=this.ui, row=this.rowsById.get(isin);
    if(!row)return;
    u.selected=isin;this.dismissedSearch=true;this.drawSuggestions();
    if(reveal && u.view==='map' && (!this.visibleTiles?.has(isin) || this.visibleTiles.get(isin).w<54 || this.visibleTiles.get(isin).h<32)){
      u.sector=segmentOf(row);
      if(!(row.value>0))u.size='equal';
      this.refresh(true);
    }else {
      this.focusKey=isin;
      this.drawMap(true);this.drawRank();this.drawNames();this.drawMatrix();this.drawPin();
    }
    if(showInspector){
      const button=this.refs.pin.querySelector('[data-security],button');
      button?.focus({preventScroll:true});
      this.refs.pin.scrollIntoView({block:'nearest'});
    }else if(reveal){
      const target=this.refs.canvas.querySelector('[data-isin="'+CSS.escape(isin)+'"]');
      if(target){target.focus({preventScroll:true});target.scrollIntoView({block:'nearest'});}
    }
    this.refs.live.textContent=nameOf(row)+' pinned. Holding details follow the map.';
  }
  zoom(name) {
    Object.assign(this.ui,{sector:name,page:0});
    this.refresh(true);
    (this.refs.mapbar.querySelector('[data-do="back"]')||this.refs.canvas.querySelector('button'))?.focus({preventScroll:true});
  }
  change(ev) {
    const field=ev.target.closest('[data-opt]');
    if(!field)return;
    const {opt}=field.dataset,val=field.value,u=this.ui;
    if(opt==='palette'){
      setHeatPalette(val);return;
    }
    if(opt==='extra'){if(val)this.setMetric(val);return;}
    if(opt==='sector'){this.zoom(val);return;}
    u[opt]=val;u.page=0;u.namePage=0;
    if(opt==='rank'){this.drawRank();this.refs['rank-head'].querySelector('select')?.focus({preventScroll:true});return;}
    if(opt==='asset')Object.assign(u,{sector:'',selected:'',rankLimit:40});
    this.refresh(true);
  }
  setMetric(value) {
    const u=this.ui;
    if(this.state.privateMode && cashModes.has(value))return;
    const cohortChanges=['up','down','missing'].includes(u.cohort);
    u.metric=value;u.page=0;
    this.refresh(cohortChanges);
  }
  click(ev) {
    const b=ev.target.closest('button');
    if(!b){
      const row=ev.target.closest('tr[data-hm-pick]');
      if(row)this.select(row.dataset.hmPick,{showInspector:true});
      return;
    }
    if(!this.contains(b))return;
    const d=b.dataset,u=this.ui;
    if(d.hmPick){this.select(d.hmPick,{reveal:true,showInspector:u.view!=='map'});return;}
    if(d.namePage!==undefined){
      u.namePage=Number(d.namePage);this.drawNames();this.refs.names.querySelector('.ph-namecard')?.focus({preventScroll:true});return;
    }
    if(d.hmPage!==undefined){u.page=Number(d.hmPage);this.drawMatrix();this.refs.matrix.querySelector('[data-hm-page]:not([disabled])')?.focus({preventScroll:true});return;}
    if(d.hmSort){
      const {hmSort:key}=d;
      u.sortDir=u.sortKey===key?(u.sortDir==='asc'?'desc':'asc'):(key==='name'?'asc':'desc');
      u.sortKey=key;u.page=0;this.drawMatrix();
      this.refs.matrix.querySelector('[data-hm-sort="'+CSS.escape(key)+'"]')?.focus({preventScroll:true});return;
    }
    if(d.metric){this.setMetric(d.metric);return;}
    if(d.period){u.period=d.period;u.page=0;this.refresh(['up','down','missing'].includes(u.cohort));return;}
    if(d.sector!==undefined){this.zoom(d.sector);return;}
    if(d.tile){
      const tile=this.visibleTiles.get(d.tile);
      if(tile?.row){
        this.select(tile.key);
        this.refs.canvas.querySelector('[data-isin="'+CSS.escape(tile.key)+'"]')?.focus({preventScroll:true});
        return;
      }
      return;
    }
    if(d.view){u.view=d.view;this.refresh(false);return;}
    switch(d.do){
      case 'expand':u.expanded=!u.expanded;this.refresh(true);this.querySelector('[data-do="expand"]').focus({preventScroll:true});break;
      case 'filters':u.more=!u.more;this.refresh(false);break;
      case 'rank':u.rankOpen=!u.rankOpen;this.refresh(true);break;
      case 'back':this.zoom('');break;
      case 'reset-cohort':u.cohort='all';this.refresh(true);break;
      case 'more-ranks':u.rankLimit+=60;this.drawRank();this.refs.list.querySelectorAll('.ph-rank-item')[u.rankLimit-60]?.focus({preventScroll:true});break;
      case 'reset':
        Object.assign(u,{view:'map',metric:'xirr',period:'1Y',asset:'stocks',sector:'',size:'value',group:'sector',cohort:'all',query:'',rankOpen:false,
          rank:'value',rankLimit:40,more:false,selected:'',sortKey:'value',sortDir:'desc',page:0,namePage:0});
        this.dismissedSearch=false;this.refresh(true);this.refs.live.textContent='Restored the default portfolio map.';break;
      case 'details':this.refs.pin.scrollIntoView({block:'nearest'});this.refs.pin.querySelector('button')?.focus({preventScroll:true});break;
      case 'unpin':{
        const old=u.selected;u.selected='';this.drawMap(true);this.drawRank();this.drawNames();this.drawMatrix();this.drawPin();
        (this.querySelector('[data-isin="'+CSS.escape(old)+'"]')||this.querySelector('[data-hm-pick="'+CSS.escape(old)+'"]')||this.querySelector('[data-view]'))?.focus({preventScroll:true});
        break;
      }
    }
  }
  keys(ev) {
    const u=this.ui, target=ev.target;
    if(target.matches('[data-hm-query]') && ev.key==='Enter'){
      ev.preventDefault();const first=this.matches[0];if(first)this.select(first.isin,{reveal:true,showInspector:u.view!=='map'});return;
    }
    if(ev.key==='Escape'){
      if(target.matches('[data-hm-query]')&&u.query){target.value='';this.search('');}
      else if(u.expanded){u.expanded=false;this.refresh(true);this.querySelector('[data-do="expand"]')?.focus({preventScroll:true});}
      else if(u.sector)this.zoom('');
      else return;
      ev.preventDefault();ev.stopPropagation();return;
    }
    if(u.expanded && ev.key==='Tab'){
      const focusable=Array.from(this.querySelectorAll('button:not([disabled]),select,input,[tabindex="0"]')).filter(n=>n.tabIndex>=0 && n.getClientRects().length);
      const edge=ev.shiftKey?focusable[0]:focusable.at(-1);
      if(document.activeElement===edge){ev.preventDefault();(ev.shiftKey?focusable.at(-1):focusable[0])?.focus();}return;
    }
    const t=target.closest('[data-tile]');
    if(!t || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(ev.key))return;
    ev.preventDefault();
    const {tiles}=this.layout;
    const dest=ev.key==='Home'?tiles[0]:ev.key==='End'?tiles.at(-1):adjacentTile(tiles,t.dataset.tile,ev.key);
    const el=dest&&this.refs.canvas.querySelector('[data-tile="'+CSS.escape(dest.key)+'"]');
    if(!el)return;
    t.tabIndex=-1;el.tabIndex=0;this.focusKey=dest.key;el.focus({preventScroll:true});
  }
}
if(!customElements.get('atlas-portfolio-map'))customElements.define('atlas-portfolio-map',PortfolioHeatmap);

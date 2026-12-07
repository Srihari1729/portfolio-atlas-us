import {cash, escape as e, ink, num, pct, svg, titleCase, when} from './format.js';
import {heatScale, heatPaint, heatLegend, readHeatPalette, setHeatPalette} from './heat-color.js';

const quoteCache = new WeakMap();
const preferences = new Map();
const pageSize = 12;
const maxZoom = 128;
const namePageSize = 24;
const price = value => cash(value, {compact:false});
const dollars = value => Number.isFinite(value) ? cash(value) : '—';
const options = entries => entries.map(([value,label]) => `<option value="${e(value)}">${e(label)}</option>`).join('');
const field = (name,label,entries) => `<label class="mx-field"><span>${label}</span><select data-map="${name}">${options(entries)}</select></label>`;
const rankers = {
  turnover:(a,b)=>b.turnover-a.turnover, gainers:(a,b)=>b.move-a.move,
  decliners:(a,b)=>a.move-b.move, volume:(a,b)=>b.volume-a.volume, name:(a,b)=>a.symbol.localeCompare(b.symbol),
};
const metricLabels = {turnover:'Est. dollar volume',float:'Est. float cap',equal:'Equal area'};
const scopes = {all:'All shares',nifty:'S&P 500 by sector',held:'My holdings'};
const sectorShort = {'Financial Services':'Financials','Information Technology':'Technology','Oil Gas & Consumable Fuels':'Oil & gas','Fast Moving Consumer Goods':'FMCG','Automobile and Auto Components':'Automobiles','Capital Goods':'Capital goods','Consumer Services':'Consumer services','Consumer Durables':'Consumer durables','Construction Materials':'Construction materials','Metals & Mining':'Metals & mining','Telecommunication':'Telecom'};
const clamp = (value,min,max) => Math.min(max,Math.max(min,value));

function unpack(venue,issuerNames) {
  if (!quoteCache.has(venue)) {
    const rows = venue.stocks.map(values=>{
      const row=Object.fromEntries(venue.fields.map((field,index)=>[field,values[index]]));
      row.move=row.previous>0&&Number.isFinite(row.close)?100*(row.close/row.previous-1):null;
      const tapeName=row.name;
      row.name=issuerNames?.[row.isin]||tapeName;
      row.displayName=titleCase(row.name?.replace(/\s+(?:limited|ltd\.?)$/i,'').trim()||row.symbol);
      row.search=[row.symbol,row.name,tapeName,row.isin].join(' ').toLowerCase();
      return row;
    });
    quoteCache.set(venue,rows);
  }
  return quoteCache.get(venue);
}

// Return complete words when possible. The ellipsis explicitly marks an abbreviated label.
function wrapName(ctx, name, width, limit) {
  const words=name.split(/\s+/), lines=[];
  let word=0;
  while(word<words.length && lines.length<limit) {
    let line=words[word++];
    while(word<words.length&&ctx.measureText(line+' '+words[word]).width<=width)line+=' '+words[word++];
    if(ctx.measureText(line).width>width || (lines.length===limit-1 && word<words.length)) {
      while(line&&ctx.measureText(line+'…').width>width)line=line.slice(0,-1);
      lines.push(line.trimEnd()+'…');
      return {lines,complete:false};
    }
    lines.push(line);
  }
  return {lines,complete:word===words.length};
}

function paintLabel(ctx, row, box, ink) {
  const {left,top,width,height}=box, available=width-8;
  if(available<22||height<19)return;
  const cx=left+width/2,cy=top+height/2;
  const value=pct(row.move,2,true);
  const valueSize=height>84&&width>83?16:height>52&&width>57?14:12;
  ctx.font='560 '+valueSize+'px system-ui';
  const showMove=height>=32&&ctx.measureText(value).width<=available;
  const reserve=showMove?valueSize+3:0;
  const room=height-reserve-4, maxLines=height>=85?3:2;
  const fonts=width>=106&&height>=65?[24,21,18,16,14,12]:
    width>=69&&height>=40?[18,16,14,12]:[14,12];
  let size=12, result;
  for(const font of fonts) {
    const lines=Math.min(maxLines,Math.floor((room+2)/(font+2)));
    if(!lines)continue;
    ctx.font='650 '+font+'px system-ui';
    result=wrapName(ctx,row.displayName,available,lines);
    size=font;
    if(result.complete)break;
  }
  if(!result)return;
  let lines=result.lines;
  let primaryIsTicker=false;
  if(!result.complete&&lines.length===1&&lines[0].length<=5) {
    ctx.font='650 12px system-ui';
    if(ctx.measureText(row.symbol).width<=available) {size=12;lines=[row.symbol];primaryIsTicker=true;}
    else return;
  }
  const primaryHeight=lines.length*(size+2)-2;
  ctx.font='500 12px system-ui';
  const showTicker=!primaryIsTicker&&row.displayName.toUpperCase()!==row.symbol.toUpperCase()&&
    height>=60&&primaryHeight+reserve+19<=height&&ctx.measureText(row.symbol).width<=available;
  let y=cy-(primaryHeight+reserve+(showTicker?15:0))/2;
  ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=ink;
  ctx.font='650 '+size+'px system-ui';
  for(const line of lines){ctx.fillText(line,cx,y+size/2);y+=size+2;}
  y-=2;
  if(showTicker){y+=3;ctx.font='500 12px system-ui';ctx.fillText(row.symbol,cx,y+6);y+=12;}
  if(showMove){y+=3;ctx.font='560 '+valueSize+'px system-ui';ctx.fillText(value,cx,y+valueSize/2);}
}

// Bisect at the nearest cumulative area on the longest axis, keeping the order stable.
export function marketTiles(stocks,width,height,equal=false,capFor=null) {
  const totals=[0], tiles=[];
  for (const row of stocks) totals.push(totals.at(-1)+(equal?1:capFor?capFor(row):row.turnover));
  function split(start,end,x,y,w,h) {
    if (end-start===1) {tiles.push({stock:stocks[start],x,y,w,h});return;}
    const half=(totals[start]+totals[end])/2;
    let lo=start+1,hi=end-1;
    while(lo<hi) {
      const mid=(lo+hi)>>1;
      if(totals[mid]<half) lo=mid+1; else hi=mid;
    }
    const cut=lo>start+1 && half-totals[lo-1]<totals[lo]-half?lo-1:lo;
    const ratio=(totals[cut]-totals[start])/(totals[end]-totals[start]);
    if(w>=h) {split(start,cut,x,y,w*ratio,h);split(cut,end,x+w*ratio,y,w*(1-ratio),h);}
    else {split(start,cut,x,y,w,h*ratio);split(cut,end,x,y+h*ratio,w,h*(1-ratio));}
  }
  if(stocks.length && width>0 && height>0 && totals.at(-1)>0) split(0,stocks.length,0,0,width,height);
  return tiles;
}

export function sessionHeatmap(evidence) {
  const venues=Object.keys(evidence?.venues||{});
  if(!venues.length) return '';
  const members=evidence.sp500?.members;
  const sectors=[...new Set(Object.values(members||{}).map(row=>row[0]))].sort();
  const presets=Object.entries(scopes).filter(([key])=>key!=='nifty'||members);
  return `<section id="session-heatmap" class="ss-section card mx-section" tabindex="-1" aria-labelledby="session-heatmap-title">
    <atlas-market-map><div class="mx-workspace">
      <header class="mx-head"><div><h2 id="session-heatmap-title">Market heatmap</h2><p>Exchange close · ${e(when(evidence.date))}</p></div>
        <button type="button" data-mx="expand" aria-haspopup="dialog">Expand map <span aria-hidden="true">⤢</span></button></header>
      <div class="mx-controls"><div class="mx-presets" role="group" aria-label="Share universe">${presets.map(([key,label])=>`<button type="button" data-mx-scope="${key}" aria-pressed="false">${label}</button>`).join('')}</div>
        ${field('venue','Exchange',['All US listings',...venues].map(v=>[v,v]))}
        ${field('size','Tile area',[['turnover','Est. dollar volume'],['equal','Equal area']])}
        <div class="mx-sector-field" hidden>${field('industry','Sector',[['all','All sectors'],...sectors.map(s=>[s,s])])}</div>
        <label class="mx-field mx-search"><span>Find a share</span><input type="search" data-map="search" placeholder="Name or ticker" autocomplete="off"></label>
      </div>
      <div class="mx-grid"><div class="mx-map-column">
        <div class="mx-map-head"><div class="mx-heading"><h3 data-mx-title></h3><p data-map-count></p></div><div class="mx-zoom" role="group" aria-label="Map magnification">
          <button type="button" data-mx="out" aria-label="Zoom out">−</button><output data-mx-level aria-label="Magnification">1×</output>
          <button type="button" data-mx="in" aria-label="Zoom in">+</button><button type="button" data-mx="reset">Reset</button></div></div>
        <div class="mx-layout" role="group" aria-label="Heatmap layout"><button type="button" data-mx-layout="area" aria-pressed="true">Area map</button><button type="button" data-mx-layout="names" aria-pressed="false">Name tiles</button></div>
        <div class="mx-name-view" hidden><div class="mx-name-bar"><span data-name-page></span><div><button type="button" data-mx="name-prev" aria-label="Previous name tiles">Previous</button><button type="button" data-mx="name-next" aria-label="Next name tiles">Next</button></div></div><div class="mx-name-grid"></div></div>
        <div class="mx-stage"><canvas tabindex="0" role="slider" aria-label="Market heatmap. Arrow keys explore shares. Enter pins a share. Plus and minus zoom. Shift and arrow keys pan." aria-valuemin="1" aria-valuemax="1" aria-valuenow="1"></canvas><i class="mx-mark" hidden></i>
          <div class="mx-empty" hidden><strong>No matching shares</strong><span>Try a different ticker, sector or exchange.</span></div></div>
        <div class="mx-legend" data-mx-legend></div>
        <div class="mx-tools"><button type="button" class="mx-index" data-mx="index">Stock rankings ↓</button><label class="mx-held"><input type="checkbox" data-map="outline"><i aria-hidden="true"></i> Outline my holdings</label>
          <label class="mx-palette"><span>Palette</span><select data-map="palette">${options([['emerald','Emerald / rust'],['blue','Blue / orange']])}</select></label>
          <details class="mx-help"><summary>Map controls</summary><p>Hover to inspect. Click to pin. Double-click a point or use Ctrl/⌘ + wheel to zoom there. Drag to pan while zoomed. Use arrow keys to explore, Enter to pin, and Shift + arrows to pan. Select a sector heading to drill in.</p></details></div>
        </div>
        <aside class="mx-side"><div class="mx-quote-head"><h3>Share detail</h3><button type="button" data-mx="pin" aria-pressed="false">Pin quote</button></div><div class="mx-quote"></div></aside></div>
      <div class="mx-directory" tabindex="-1"><div class="mx-dir-head"><div><h3>Stock rankings</h3><p data-map-page></p></div>
        ${field('rank','Rank by',[['turnover','Est. dollar volume'],['gainers','Largest rise'],['decliners','Largest fall'],['volume','Share volume'],['name','Ticker A–Z']])}</div>
        <div class="mx-table-scroll"><table><thead><tr><th scope="col">Rank</th><th scope="col">Share</th><th scope="col">Close</th><th scope="col">Day change</th><th scope="col">Est. dollar volume</th><th scope="col">Volume</th></tr></thead><tbody></tbody></table></div>
        <div class="mx-pager"><button type="button" data-map-prev>Previous</button><button type="button" data-map-next>Next</button></div></div>
      <div class="map-leaders"></div><details class="map-method"><summary>Exchange coverage and sources</summary><p data-map-method></p></details>
    </div><dialog class="mx-dialog" aria-label="Expanded market heatmap"></dialog></atlas-market-map></section>`;
}

class MarketMap extends HTMLElement {
  $(selector) {return this.querySelector(selector);}
  bind(evidence,model) {
    if(!evidence?.venues || this.ready) return;
    this.ready=true;
    const individual=Object.values(evidence.venues);
    if(!individual.length)return;
    this.venues={'All US listings':{...individual[0],stocks:individual.flatMap(v=>v.stocks)},...evidence.venues};
    this.issuerNames=evidence.issuerNames;
    this.membership=evidence.sp500;
    this.held=new Set(model.equity.map(row=>row.isin));
    const key=model.date+'|'+model.scope;
    this.prefs=preferences.get(key)||{venue:Object.keys(this.venues)[0],scope:'all',size:'turnover',industry:'all',search:'',rank:'turnover',page:0,pin:'',outline:false,layout:'area',namePage:0};
    preferences.set(key,this.prefs);
    if(!this.venues[this.prefs.venue]) this.prefs.venue=Object.keys(this.venues)[0];
    this.canvas=this.$('canvas');
    this.stage=this.$('.mx-stage');
    this.dialog=this.$('dialog');
    this.workspace=this.$('.mx-workspace');
    this.scale=heatScale('today');
    this.palette=readHeatPalette();
    this.$('[data-map="palette"]').value=this.palette;
    this.$('[data-map="search"]').value=this.prefs.search;
    this.$('[data-map="rank"]').value=this.prefs.rank;
    this.$('[data-map="outline"]').checked=this.prefs.outline;
    this.zoom=1;this.viewX=0;this.viewY=0;
    this.paintCache=new Map();
    this.paletteChanged=()=>{
      this.palette=readHeatPalette();this.$('[data-map="palette"]').value=this.palette;
      this.paintCache.clear();this.renderLegend();this.renderNames();this.requestDraw();
    };
    window.addEventListener('atlas-heat-palette',this.paletteChanged);
    this.wireControls();
    this.wireCanvas();
    this.observer=new ResizeObserver(()=>this.requestDraw());
    this.observer.observe(this.stage);
    this.themeObserver=new MutationObserver(()=>this.requestDraw());
    this.themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-palette','data-contrast']});
    this.refresh();
  }
  disconnectedCallback() {
    this.observer?.disconnect();this.themeObserver?.disconnect();
    cancelAnimationFrame(this.frame);cancelAnimationFrame(this.hoverFrame);
    cancelAnimationFrame(this.searchFrame);window.removeEventListener('atlas-heat-palette',this.paletteChanged);
  }
  wireControls() {
    this.addEventListener('change',evt=>{
      const key=evt.target.dataset.map;
      if(!key || key==='search') return;
      if(key==='palette') {
        setHeatPalette(evt.target.value);return;
      }
      if(key==='outline') {this.prefs.outline=evt.target.checked;this.renderNames();this.requestDraw();return;}
      this.prefs[key]=evt.target.value;
      this.prefs.page=0;this.prefs.namePage=0;
      if(key==='rank') {this.rank();this.renderTable();this.renderNames();return;}
      this.resetView();this.refresh();
    });
    this.$('[data-map="search"]').addEventListener('input',evt=>{
      this.prefs.search=evt.target.value;
      this.prefs.page=0;this.prefs.namePage=0;
      if(!this.searchFrame)this.searchFrame=requestAnimationFrame(()=>{this.searchFrame=0;this.resetView();this.refresh();});
    });
    this.addEventListener('click',evt=>{
      const button=evt.target.closest('button');
      if(!button) return;
      const {mx,mxScope,mxLayout,mxName,mapStock}=button.dataset;
      if(mxLayout) {this.prefs.layout=mxLayout;this.prefs.namePage=0;this.resetView();this.refresh();return;}
      if(mx==='name-prev'||mx==='name-next') {this.prefs.namePage+=mx==='name-next'?1:-1;this.renderNames();return;}
      if(mxName) {const row=this.byIsin.get(mxName);if(row)this.pin(row);return;}
      if(mxScope) {
        this.prefs.scope=mxScope;this.prefs.industry='all';this.prefs.search='';this.prefs.page=0;this.prefs.namePage=0;
        this.prefs.size=mxScope==='nifty'?'float':'turnover';this.$('[data-map="search"]').value='';
        this.resetView();this.refresh();return;
      }
      if(button.hasAttribute('data-map-prev')) {this.prefs.page--;this.renderTable();}
      if(button.hasAttribute('data-map-next')) {this.prefs.page++;this.renderTable();}
      if(mapStock) {const row=this.byIsin.get(mapStock);if(row){this.pin(row);this.reveal(row);}}
      if(mx==='index') {this.$('.mx-directory').focus({preventScroll:true});this.$('.mx-directory').scrollIntoView({block:'center'});}
      if(mx==='expand') this.expand();
      if(mx==='in'||mx==='out') this.magnify(mx==='in'?2:.5);
      if(mx==='reset') {this.resetView();if(this.prefs.scope==='nifty'&&this.prefs.industry!=='all'){this.prefs.industry='all';this.prefs.page=0;this.refresh();}else this.requestDraw();}
      if(mx==='pin'&&this.active) this.pin(this.active,this.prefs.pin===this.active.isin);
    });
    this.$('.mx-name-grid').addEventListener('pointerover',evt=>{
      const item=evt.target.closest('[data-mx-name]');
      if(item&&!this.prefs.pin)this.select(this.byIsin.get(item.dataset.mxName));
    });
    this.$('.mx-name-grid').addEventListener('focusin',evt=>{
      const item=evt.target.closest('[data-mx-name]');
      if(item&&!this.prefs.pin)this.select(this.byIsin.get(item.dataset.mxName));
    });
    this.dialog.addEventListener('close',()=>{
      this.insertBefore(this.workspace,this.dialog);
      const btn=this.$('[data-mx="expand"]');btn.innerHTML='Expand map <span aria-hidden="true">⤢</span>';
      btn.setAttribute('aria-expanded','false');btn.focus({preventScroll:true});
      this.requestDraw();
    });
  }
  expand() {
    if(this.dialog.open) {this.dialog.close();return;}
    this.dialog.append(this.workspace);
    const btn=this.$('[data-mx="expand"]');btn.textContent='Close expanded map';btn.setAttribute('aria-expanded','true');
    this.dialog.showModal();btn.focus();this.requestDraw();
  }
  wireCanvas() {
    const pointer=evt=>{
      const rect=this.canvas.getBoundingClientRect();
      return {x:evt.clientX-rect.left,y:evt.clientY-rect.top};
    };
    this.canvas.addEventListener('pointerdown',evt=>{
      if(evt.button!==0 || this.zoom<=1) return;
      const pos=pointer(evt);
      this.drag={id:evt.pointerId,x:pos.x,y:pos.y,ox:this.viewX,oy:this.viewY,moved:false};
      this.canvas.setPointerCapture(evt.pointerId);
    });
    this.canvas.addEventListener('pointermove',evt=>{
      const pos=pointer(evt);
      if(this.drag) {
        const dx=this.drag.x-pos.x,dy=this.drag.y-pos.y;
        this.drag.moved ||= Math.abs(dx)+Math.abs(dy)>4;
        if(this.drag.moved){this.viewX=this.drag.ox+dx/this.zoom;this.viewY=this.drag.oy+dy/this.zoom;this.limitView();this.requestDraw();return;}
      }
      this.hoverPos=pos;
      if(this.hoverFrame) return;
      this.hoverFrame=requestAnimationFrame(()=>{
        this.hoverFrame=0;
        if(!this.hoverPos || this.drag?.moved) return;
        const target=this.hit(this.hoverPos);
        this.stage.dataset.hover=target?.sector?'sector':'share';
        if(target?.stock&&!this.prefs.pin) this.select(target.stock);
        if(target?.stock&&this.prefs.pin) this.canvas.title=target.stock.symbol+' · '+pct(target.stock.move,2,true);
        else if(target?.sector) this.canvas.title='Open '+target.sector;
        else this.canvas.removeAttribute('title');
      });
    });
    const release=evt=>{
      if(this.drag?.id!==evt.pointerId) return;
      this.dragged=this.drag.moved;this.drag=null;
      if(this.canvas.hasPointerCapture(evt.pointerId)) this.canvas.releasePointerCapture(evt.pointerId);
    };
    this.canvas.addEventListener('pointerup',release);
    this.canvas.addEventListener('pointercancel',release);
    this.canvas.addEventListener('pointerleave',()=>{this.hoverPos=null;});
    this.canvas.addEventListener('click',evt=>{
      if(this.dragged) {this.dragged=false;return;}
      const target=this.hit(pointer(evt));
      if(target?.sector) {this.prefs.industry=target.sector;this.prefs.page=0;this.resetView();this.refresh();return;}
      if(target?.stock) this.pin(target.stock);
    });
    this.canvas.addEventListener('dblclick',evt=>{evt.preventDefault();const pos=pointer(evt);this.magnify(2,pos.x,pos.y);});
    this.canvas.addEventListener('wheel',evt=>{
      if(!evt.ctrlKey&&!evt.metaKey) return;
      evt.preventDefault();const pos=pointer(evt);this.magnify(Math.exp(-clamp(evt.deltaY,-100,100)*.012),pos.x,pos.y);
    },{passive:false});
    this.canvas.addEventListener('keydown',evt=>{
      const deltas={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
      const dir=deltas[evt.key];
      if(dir&&evt.shiftKey) {
        evt.preventDefault();this.viewX+=dir[0]*this.width*.25/this.zoom;this.viewY+=dir[1]*this.height*.25/this.zoom;this.limitView();this.requestDraw();return;
      }
      if(dir&&this.active) {
        evt.preventDefault();
        const next=this.neighbor(dir);
        if(next) {if(this.prefs.pin) this.pin(next.stock);else this.select(next.stock);this.reveal(next.stock);}
      }
      if(evt.key==='Enter'||evt.key===' ') {evt.preventDefault();if(this.active)this.pin(this.active,this.prefs.pin===this.active.isin);}
      if(evt.key==='+'||evt.key==='='||evt.key==='-') {evt.preventDefault();this.magnify(evt.key==='-'?.5:2);}
      if(evt.key==='Home'||evt.key==='End') {
        evt.preventDefault();const row=evt.key==='Home'?this.visible[0]:this.visible.at(-1);
        if(row){if(this.prefs.pin)this.pin(row);else this.select(row);this.reveal(row);}
      }
      if(evt.key==='Escape'&&!this.dialog.open) {
        if(this.prefs.pin) this.pin(this.active,true);else {this.resetView();this.requestDraw();}
      }
    });
  }
  rank() {
    this.ranked=[...this.visible].sort(rankers[this.prefs.rank]);
  }
  refresh() {
    const p=this.prefs, venue=this.venues[p.venue],nifty=p.scope==='nifty'&&this.membership;
    const size=this.$('[data-map="size"]');
    const float=size.querySelector('[value="float"]');
    if(nifty&&!float)size.add(new Option('Est. float cap','float'));
    if(!nifty&&float)float.remove();
    if(!nifty&&p.size==='float')p.size='turnover';
    size.value=p.size;
    const nameView=p.layout==='names';
    size.disabled=nameView;
    size.parentElement.hidden=nameView;
    this.stage.hidden=nameView;
    this.$('.mx-name-view').hidden=!nameView;
    this.$('.mx-zoom').hidden=nameView;
    this.$('.mx-help').hidden=nameView;
    for(const button of this.querySelectorAll('[data-mx-layout]'))button.setAttribute('aria-pressed',String(button.dataset.mxLayout===p.layout));
    this.$('[data-map="venue"]').value=p.venue;
    const industry=this.$('[data-map="industry"]');
    industry.value=p.industry;industry.parentElement.parentElement.hidden=!nifty;
    for(const button of this.querySelectorAll('[data-mx-scope]')) button.setAttribute('aria-pressed',String(button.dataset.mxScope===p.scope));
    const universe=unpack(venue,this.issuerNames).filter(s=>(p.scope!=='held'||this.held.has(s.isin))&&(!nifty||this.membership.members[s.isin]));
    const sized=universe.filter(s=>nameView||p.size!=='float'||this.membership.members[s.isin][1]>0);
    const query=p.search.trim().toLowerCase();
    this.visible=sized.filter(s=>(!nifty||p.industry==='all'||this.membership.members[s.isin][0]===p.industry)&&(!query||s.search.includes(query)));
    this.byIsin=new Map(this.visible.map(row=>[row.isin,row]));
    this.indexOf=new Map(this.visible.map((row,i)=>[row,i]));
    this.rank();
    this.$('[data-mx-title]').textContent=nifty && p.industry!=='all'?p.industry:nifty?'S&P 500 sectors':p.venue+(p.scope==='held'?' · held stocks':'');
    const coverage=nifty?num(universe.length)+' quoted of '+num(Object.keys(this.membership.members).length)+' members':'of '+num(venue.stocks.length)+' listed shares';
    this.$('[data-map-count]').textContent=num(this.visible.length)+(nifty?' shown · ':' shown ')+coverage+(nifty&&!nameView&&p.size==='float'?' · '+num(sized.length)+' with est. float cap':'')+' · '+(nameView?'Equal-size name tiles':metricLabels[p.size]);
    this.renderSources(venue,nifty);
    this.renderLegend();
    this.$('.mx-empty').hidden=!!this.visible.length;
    this.canvas.setAttribute('aria-valuemax',Math.max(1,this.visible.length));
    this.canvas.setAttribute('aria-disabled',String(!this.visible.length));
    if(!this.byIsin.has(p.pin))p.pin='';
    const active=this.byIsin.get(p.pin||this.active?.isin)||this.visible[0];
    this.active=null;this.tileMap=null;this.layoutDirty=true;
    this.select(active);
    this.renderTable();this.renderLeaders();this.renderNames();this.requestDraw();
  }
  renderSources(venue,nifty) {
    let text=e(this.prefs.venue)+' primary listings with a dated close, previous close and positive volume. Dollar volume estimates closing price × reported shares traded. <a href="'+e(venue.source)+'" target="_blank" rel="noopener noreferrer">US stock screener ↗</a>';
    if(nifty) text+=' <a target="_blank" rel="noopener noreferrer" href="'+e(this.membership.constituentsSource)+'">S&amp;P 500 components ↗</a>. Sector labels follow the screener. Estimated free-float capitalization multiplies reported float shares by the session close. Missing float is available in equal-area or dollar-volume views.';
    this.$('[data-map-method]').innerHTML=text;
  }
  renderLegend() {
    this.$('[data-mx-legend]').innerHTML=heatLegend(this.scale,this.palette);
  }
  requestDraw() {
    if(this.frame) return;
    this.frame=requestAnimationFrame(()=>{this.frame=0;this.draw();});
  }
  weight(row) {
    return this.prefs.size==='float'?this.membership.members[row.isin][1]:this.prefs.size==='equal'?1:row.turnover;
  }
  layout() {
    const width=this.width,height=this.height;
    const weight=row=>this.weight(row);
    const rows=[...this.visible].sort((a,b)=>weight(b)-weight(a)||a.symbol.localeCompare(b.symbol));
    this.tiles=[];this.headers=[];
    if(this.prefs.scope==='nifty'&&this.prefs.industry==='all') {
      const groups=new Map();
      for(const row of rows) {
        const sector=this.membership.members[row.isin][0];
        if(!groups.has(sector)) groups.set(sector,{sector,rows:[],sum:0});
        const group=groups.get(sector);group.rows.push(row);group.sum+=weight(row);
      }
      const ordered=[...groups.values()].sort((a,b)=>b.sum-a.sum);
      for(const rect of marketTiles(ordered,width,height,false,g=>g.sum)) {
        const {x,y,w,h,stock:group}=rect;
        const gutter=Math.min(2,w*.015,h*.015);
        const head=h>46&&w>48?Math.min(22,h*.22):0;
        if(head) this.headers.push({x:x+gutter,y:y+gutter,w:w-2*gutter,h:head,sector:group.sector});
        const leaves=marketTiles(group.rows,w-2*gutter,h-head-2*gutter,false,weight);
        for(const t of leaves) {t.x+=x+gutter;t.y+=y+gutter+head;this.tiles.push(t);}
      }
    } else this.tiles=marketTiles(rows,width,height,false,weight);
    this.tileMap=new Map(this.tiles.map(t=>[t.stock,t]));
    // Base-coordinate buckets survive zoom and pan; hover costs scale with the local rectangle count.
    this.cells=new Map();
    for(const t of [...this.tiles,...this.headers]) {
      const x1=Math.floor(t.x/48),x2=Math.floor((t.x+t.w)/48),y1=Math.floor(t.y/48),y2=Math.floor((t.y+t.h)/48);
      for(let y=y1;y<=y2;y++)for(let x=x1;x<=x2;x++) {
        const key=y*4096+x;
        if(!this.cells.has(key))this.cells.set(key,[]);
        this.cells.get(key).push(t);
      }
    }
    this.layoutDirty=false;
  }
  hit(pos) {
    const x=this.viewX+pos.x/this.zoom,y=this.viewY+pos.y/this.zoom;
    const bucket=this.cells?.get(Math.floor(y/48)*4096+Math.floor(x/48));
    return bucket?.find(t=>x>=t.x&&x<t.x+t.w&&y>=t.y&&y<t.y+t.h);
  }
  neighbor([dx,dy]) {
    const start=this.tileMap?.get(this.active);
    if(!start)return null;
    const ax=start.x+start.w/2,ay=start.y+start.h/2;
    let best=null,min=Infinity;
    for(const t of this.tiles) {
      const rx=t.x+t.w/2-ax,ry=t.y+t.h/2-ay,along=rx*dx+ry*dy;
      if(along<=0) continue;
      const cross=Math.abs(dx?ry:rx);
      const sideGap=Math.max(0,cross-(dx?(start.h+t.h):(start.w+t.w))/2);
      const score=along+cross*.6+sideGap*4;
      if(score<min) {min=score;best=t;}
    }
    return best;
  }
  resetView() {this.zoom=1;this.viewX=0;this.viewY=0;}
  limitView() {
    this.viewX=clamp(this.viewX,0,this.width*(1-1/this.zoom));
    this.viewY=clamp(this.viewY,0,this.height*(1-1/this.zoom));
  }
  magnify(factor,x=this.width/2,y=this.height/2) {
    if(!this.width||!this.visible.length)return;
    const next=clamp(this.zoom*factor,1,maxZoom);
    this.viewX+=x*(1/this.zoom-1/next);this.viewY+=y*(1/this.zoom-1/next);
    this.zoom=next;this.limitView();this.requestDraw();
  }
  reveal(row) {
    const t=this.tileMap?.get(row);
    if(!t || this.zoom===1)return;
    const x=t.x+t.w/2,y=t.y+t.h/2;
    if(x>=this.viewX&&x<=this.viewX+this.width/this.zoom&&y>=this.viewY&&y<=this.viewY+this.height/this.zoom)return;
    this.viewX=x-this.width/this.zoom/2;this.viewY=y-this.height/this.zoom/2;
    this.limitView();this.requestDraw();
  }
  draw() {
    const rect=this.canvas.getBoundingClientRect(), w=rect.width,h=rect.height;
    if(!w||!h)return;
    const ratio=Math.min(window.devicePixelRatio||1,2);
    if(this.width!==w || this.height!==h) {
      if(this.width) {this.viewX*=w/this.width;this.viewY*=h/this.height;}
      this.width=w;this.height=h;this.layoutDirty=true;
    }
    const bw=Math.round(w*ratio),bh=Math.round(h*ratio);
    if(this.canvas.width!==bw||this.canvas.height!==bh) {this.canvas.width=bw;this.canvas.height=bh;}
    if(this.layoutDirty)this.layout();
    const ctx=this.canvas.getContext('2d');
    ctx.setTransform(bw/w,0,0,bh/h,0,0);
    const style=getComputedStyle(this.stage);
    ctx.fillStyle=style.backgroundColor;ctx.fillRect(0,0,w,h);
    const chrome=style.color;
    for(const tile of this.tiles) {
      const b=this.project(tile);if(!b)continue;
      const {left,top,width,height}=b;
      const row=tile.stock;
      if(!this.paintCache.has(row.move))this.paintCache.set(row.move,heatPaint(this.scale,row.move,this.palette));
      const paint=this.paintCache.get(row.move);
      const gap=Math.min(1.4,b.fullWidth*.06,b.fullHeight*.06);
      ctx.fillStyle=paint.fill;
      ctx.fillRect(b.x+gap/2,b.y+gap/2,b.fullWidth-gap,b.fullHeight-gap);
      if(this.prefs.outline&&this.held.has(row.isin)&&width>6&&height>6) {
        ctx.strokeStyle=paint.ink;ctx.lineWidth=1.55;ctx.setLineDash([3,2]);
        ctx.strokeRect(b.x+2,b.y+2,b.fullWidth-4,b.fullHeight-4);ctx.setLineDash([]);
      }
      paintLabel(ctx,row,b,paint.ink);
    }
    ctx.textAlign='left';ctx.textBaseline='middle';ctx.fillStyle=chrome;
    for(const head of this.headers) {
      const b=this.project(head);if(!b||b.width<36||b.height<15)continue;
      const size=clamp(Math.floor(b.height*.61),12,16);
      ctx.font='650 '+size+'px system-ui';
      const label=sectorShort[head.sector]||head.sector;
      const text=[label+' ›',label].find(s=>ctx.measureText(s).width<=b.width-9);
      if(text) ctx.fillText(text,b.left+5,b.top+b.height/2);
    }
    this.$('[data-mx-level]').textContent=num(Math.round(this.zoom*10)/10)+'×';
    this.$('[data-mx="out"]').disabled=this.zoom<=1;
    this.$('[data-mx="in"]').disabled=this.zoom>=maxZoom||!this.visible.length;
    this.$('[data-mx="reset"]').disabled=this.zoom<=1&&!(this.prefs.scope==='nifty'&&this.prefs.industry!=='all');
    this.stage.dataset.zoomed=String(this.zoom>1);
    this.mark();
  }
  project(t) {
    const z=this.zoom,x=(t.x-this.viewX)*z,y=(t.y-this.viewY)*z,fullWidth=t.w*z,fullHeight=t.h*z;
    const left=Math.max(0,x),top=Math.max(0,y);
    const width=Math.min(this.width,x+fullWidth)-left,height=Math.min(this.height,y+fullHeight)-top;
    return width>0&&height>0?{x,y,fullWidth,fullHeight,left,top,width,height}:null;
  }
  mark() {
    const mark=this.$('.mx-mark'),tile=this.tileMap?.get(this.active), b=tile&&this.project(tile);
    mark.hidden=!b;
    if(b)Object.assign(mark.style,{left:b.x+'px',top:b.y+'px',width:b.fullWidth+'px',height:b.fullHeight+'px'});
  }
  pin(row,clear=false) {
    if(!row)return;
    this.prefs.pin=clear?'':row.isin;
    this.select(row,true);
    for(const button of this.querySelectorAll('tbody [data-map-stock], [data-mx-name]'))button.setAttribute('aria-pressed',String((button.dataset.mapStock||button.dataset.mxName)===this.prefs.pin));
  }
  select(row,force=false) {
    if(row&&row===this.active&&!force)return;
    this.active=row;
    const btn=this.$('[data-mx="pin"]');
    const pinned=!!this.prefs.pin;
    btn.disabled=!row;btn.setAttribute('aria-pressed',String(pinned));btn.textContent=pinned?'Unpin quote':'Pin quote';
    this.canvas.setAttribute('aria-valuenow',row?this.indexOf.get(row)+1:1);
    this.canvas.setAttribute('aria-valuetext',row?[row.symbol,price(row.close),pct(row.move,2,true)].join(', '):'No matching shares');
    const host=this.$('.mx-quote');
    if(!row) {host.innerHTML='<p class="mx-noquote">No quote in this view.</p>';this.mark();return;}
    const member=this.membership?.members[row.isin],held=this.held.has(row.isin);
    const spread=row.high-row.low;
    const position=spread>0?clamp(100*(row.close-row.low)/spread,0,100):50;
    const fields=[['Previous close',price(row.previous)],['Open',price(row.open)],['Volume',num(row.volume)],['Est. dollar volume',dollars(row.turnover)],['Trades',num(row.trades)]];
    if(member)fields.push(['Est. float cap',dollars(member[1])]);
    host.innerHTML=`<div class="mx-venue">${e(this.prefs.venue)} · ${e(row.series)}${held?' <span>Held</span>':''}</div>
      <h4>${e(row.symbol)}</h4><p class="mx-name">${e(row.name)}</p>
      <div class="mx-price"><strong>${price(row.close)}</strong><span class="${ink(row.move)}">${pct(row.move,2,true)}</span></div>
      <div class="mx-range"><div><span>Day range</span><span>USD</span></div><i><b style="left:${position}%"></b></i><div><b>${price(row.low)}</b><b>${price(row.high)}</b></div></div>
      <dl>${fields.map(([label,value])=>`<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
      ${member?`<p class="mx-classification">S&P 500 · ${e(member[0])}</p>`:''}
      ${held?`<button type="button" class="mx-research" data-security="${e(row.isin)}">Open holding ${svg('ArrowUpRight',14)}</button>`:''}`;
    this.mark();
  }
  renderNames() {
    if(this.prefs.layout!=='names')return;
    const total=this.ranked?.length||0, last=Math.max(0,Math.ceil(total/namePageSize)-1);
    this.prefs.namePage=clamp(this.prefs.namePage||0,0,last);
    const start=this.prefs.namePage*namePageSize, rows=(this.ranked||[]).slice(start,start+namePageSize);
    const rank=this.$('[data-map="rank"]').selectedOptions[0]?.textContent||'Est. dollar volume';
    this.$('[data-name-page]').textContent=total?num(start+1)+'–'+num(start+rows.length)+' of '+num(total)+' · '+rank:'0 matching shares';
    this.$('[data-mx="name-prev"]').disabled=this.prefs.namePage===0;
    this.$('[data-mx="name-next"]').disabled=this.prefs.namePage===last;
    this.$('.mx-name-grid').innerHTML=rows.map(row=>{
      const paint=heatPaint(this.scale,row.move,this.palette);
      const outlined=this.prefs.outline&&this.held.has(row.isin);
      return '<button type="button" class="mx-name-tile'+(outlined?' mx-name-held':'')+'" style="--mx-fill:'+paint.fill+';--mx-ink:'+paint.ink+'" data-mx-name="'+e(row.isin)+'" aria-pressed="'+(this.prefs.pin===row.isin)+'"><strong>'+e(titleCase(row.name))+'</strong><span>'+e(row.symbol)+'</span><b>'+pct(row.move,2,true)+'</b></button>';
    }).join('')||'<p class="mx-noquote">No shares match these filters.</p>';
  }
  renderTable() {
    const total=this.ranked.length,last=Math.max(0,Math.ceil(total/pageSize)-1);
    this.prefs.page=clamp(this.prefs.page,0,last);
    const start=this.prefs.page*pageSize, rows=this.ranked.slice(start,start+pageSize);
    this.$('[data-map-page]').textContent=total?(start+1)+'–'+(start+rows.length)+' of '+num(total)+' shares':'0 matching shares';
    this.$('[data-map-prev]').disabled=this.prefs.page===0;this.$('[data-map-next]').disabled=this.prefs.page===last;
    this.$('tbody').innerHTML=rows.map((s,i)=>`<tr><td>${num(start+i+1)}</td><th scope="row"><button type="button" data-map-stock="${e(s.isin)}" aria-pressed="${s.isin===this.prefs.pin}">${e(s.symbol)}</button><span>${e(s.name)}</span></th><td>${price(s.close)}</td><td class="${ink(s.move)}">${pct(s.move,2,true)}</td><td>${dollars(s.turnover)}</td><td>${num(s.volume)}</td></tr>`).join('') || '<tr><td colspan="6">No matching shares.</td></tr>';
  }
  renderLeaders() {
    const host=this.$('.map-leaders');
    if(!this.visible.length){host.innerHTML='';return;}
    const liquid=this.visible.slice(0,100),byMove=[...liquid].sort(rankers.gainers);
    const groups=[['Most traded',liquid.slice(0,3),s=>dollars(s.turnover)],
      ['Largest rises',byMove.filter(s=>s.move>0).slice(0,3),s=>pct(s.move,2,true)],
      ['Largest falls',byMove.filter(s=>s.move<0).reverse().slice(0,3),s=>pct(s.move,2,true)]];
    host.innerHTML='<div class="map-leader-head"><h3>Trading leaders</h3><span>Among the '+num(liquid.length)+' most traded shares in view</span></div><div class="map-leader-grid">'+
      groups.map(([label,rows,value],i)=>'<div><h4>'+label+'</h4>'+rows.map(s=>'<button type="button" data-map-stock="'+e(s.isin)+'"><b>'+e(s.symbol)+'</b><span class="'+(i?ink(s.move):'')+'">'+value(s)+'</span></button>').join('')+(rows.length?'':'<small>No qualifying shares</small>')+'</div>').join('')+'</div>';
  }
}
if(!customElements.get('atlas-market-map'))customElements.define('atlas-market-map',MarketMap);

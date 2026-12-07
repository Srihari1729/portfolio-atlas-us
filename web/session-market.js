import {cash, escape as e, ink, num, pct, svg, when} from './format.js';

const decimal = new Intl.NumberFormat('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
const level = value => Number.isFinite(value) ? decimal.format(value) : '—';
const clock = minute => String(Math.floor(minute / 60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
const sourceLink = (url, label) => /^https:\/\//.test(url || '')
  ? '<a target="_blank" rel="noopener noreferrer" href="'+e(url)+'">'+e(label)+svg('ArrowUpRight',12)+'</a>' : e(label);

function marketRows(model, evidence) {
  const rows = new Map((model.indices || []).map(quote => [quote.name, {
    name:quote.name, level:quote.level, change:quote.chg_pct,
    points:quote.level > 0 && quote.prev_close > 0 ? quote.level - quote.prev_close : null,
  }]));
  for (const quote of evidence.indices || []) rows.set(quote.name,quote);
  return rows;
}

function benchmarkBoard(rows, data, markets, day, open) {
  const names = ['Nasdaq Composite','Dow Jones Industrial Average','Russell 2000','Cboe Volatility Index'];
  const available = names.map(name => rows.get(name)).filter(row => row?.level > 0);
  if (!available.length) return '';
  const yahoo = null;
  return '<article class="card smkt-board"><header><h3>Benchmark '+(open?'marks':'closes')+'</h3><p>US equities and implied volatility</p></header>'+
    '<dl>'+available.map(row => '<div><dt>'+e(row.name)+'</dt><dd>'+level(row.level)+'</dd><dd class="'+ink(row.change)+'">'+pct(row.change,2,true)+'</dd></div>').join('')+'</dl>'+
    '<footer>'+[data.indicesSource ? sourceLink(data.indicesSource,'US index quotes') : 'Saved index marks',
      yahoo ? sourceLink(yahoo,'Benchmark history') : ''].filter(Boolean).join(' · ')+'</footer></article>';
}

function chartMarkup(points, prior) {
  // Plot closing observations at the end of the exchange's five-minute intervals.
  const observations=points.map(([minute,price]) => [minute+5,price]);
  const [start] = observations[0], [end] = observations.at(-1);
  const values = observations.map(p => p[1]).concat(prior);
  const low = Math.min(...values), high = Math.max(...values);
  const padding = Math.max((high-low)*.12,1), min = low-padding, max = high+padding;
  const y = price => 100*(max-price)/(max-min);
  const xy = ([minute,price]) => [100*(minute-start)/(end-start),y(price)];
  const coords = observations.map(point => xy(point).map(v => v.toFixed(3)).join(','));
  const paths=[];
  observations.forEach(([minute],i) => {
    if (!i || minute-observations[i-1][0] > 5) paths.push([]);
    paths.at(-1).push(coords[i]);
  });
  const area=paths.map(path => {
    const firstX=path[0].split(',')[0], lastX=path.at(-1).split(',')[0];
    return '<polygon points="'+firstX+',100 '+path.join(' ')+' '+lastX+',100" fill="url(#smkt-fill)"/>';
  }).join('');
  const line=paths.map(path => '<polyline points="'+path.join(' ')+'" />').join('');
  const encoded = e(JSON.stringify(observations.map(([minute,price],i) => [minute,price,...coords[i].split(',').map(Number)])));
  const topLabel = level(max), bottomLabel = level(min);
  const ticks = [0, .5, 1].map(ratio => clock(Math.round(start + (end-start)*ratio)));
  return '<atlas-session-trace data-points="'+encoded+'" data-prior="'+prior+'">'+
    '<div class="smkt-chart-grid"><div class="smkt-plot" tabindex="0" role="slider" aria-label="Inspect S&P 500 observations" aria-valuemin="1" aria-valuemax="'+points.length+'" aria-valuenow="'+points.length+'">'+
    '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="smkt-fill" x2="0" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="var(--accent)" stop-opacity=".25"/><stop offset="1" stop-color="var(--accent)" stop-opacity=".015"/></linearGradient></defs>'+
    area+'<line class="smkt-reference" x1="0" x2="100" y1="'+y(prior)+'" y2="'+y(prior)+'"/>'+line+'</svg>'+
    '<i class="smkt-guide" hidden></i><i class="smkt-cross" hidden></i></div>'+
    '<div class="smkt-ylabels" aria-hidden="true"><span>'+topLabel+'</span><span>'+bottomLabel+'</span></div></div>'+
    '<div class="smkt-times" aria-hidden="true">'+ticks.map(t => '<span>'+t+'</span>').join('')+'</div>'+
    '<div class="smkt-legend"><span><i></i>Previous close '+level(prior)+'</span><output></output></div></atlas-session-trace>';
}

class SessionTrace extends HTMLElement {
  connectedCallback() {
    if (this.ready) return;
    this.ready=true;
    const points=JSON.parse(this.dataset.points);
    const plot=this.querySelector('.smkt-plot');
    const guide=this.querySelector('.smkt-guide'), dot=this.querySelector('.smkt-cross');
    const readout=this.querySelector('output');
    let index=points.length-1;
    const inspect=(i, show=true) => {
      index=Math.min(points.length-1,Math.max(0,i));
      const [time,price,x,y]=points[index];
      plot.setAttribute('aria-valuenow',index+1);
      plot.setAttribute('aria-valuetext',clock(time)+' ET, '+level(price)+' points');
      readout.textContent=clock(time)+' ET · '+level(price);
      dot.hidden=guide.hidden=!show;
      guide.style.left=dot.style.left=x+'%';
      dot.style.top=y+'%';
    };
    const pointer=event => {
      const bounds=plot.getBoundingClientRect();
      const x=100*(event.clientX-bounds.left)/bounds.width;
      let nearest=0;
      for (let i=1;i<points.length;i++) if(Math.abs(points[i][2]-x)<Math.abs(points[nearest][2]-x)) nearest=i;
      inspect(nearest);
    };
    inspect(index,false);
    plot.addEventListener('pointermove',pointer);
    plot.addEventListener('pointerdown',pointer);
    plot.addEventListener('pointerleave',() => inspect(points.length-1,false));
    plot.addEventListener('blur',() => inspect(points.length-1,false));
    plot.addEventListener('keydown',event => {
      const target = {ArrowLeft:index-1,ArrowDown:index-1,ArrowRight:index+1,ArrowUp:index+1,Home:0,End:points.length-1}[event.key];
      if (target!==undefined) {event.preventDefault();inspect(target);}
    });
  }
}
if (!customElements.get('atlas-session-trace')) customElements.define('atlas-session-trace',SessionTrace);

function niftyPanel(nifty, evidence, open) {
  if (!nifty?.level) return '';
  const prior=Number.isFinite(nifty.points) ? nifty.level-nifty.points : null;
  const trace=evidence.intraday?.length > 1 && prior>0 ? chartMarkup(evidence.intraday,prior) : '';
  const values=[['Open',nifty.open],['Day low',nifty.low],['Day high',nifty.high]].filter(([,v])=>v>0);
  return '<article class="card smkt-nifty"><header><div><h3>S&P 500</h3><p>'+(trace?'Five-minute closes · US Eastern time':open?'Saved intraday mark':'Session close')+'</p></div>'+
    '<div class="smkt-price"><b>'+level(nifty.level)+'</b><span class="'+ink(nifty.change)+'">'+pct(nifty.change,2,true)+'</span></div></header>'+trace+
    (values.length ? '<dl class="smkt-ohlc">'+values.map(([name,v])=>'<div><dt>'+name+'</dt><dd>'+level(v)+'</dd></div>').join('')+'</dl>' : '')+
    '<footer>'+[evidence.indicesSource ? sourceLink(evidence.indicesSource,'US index quotes') : 'Saved S&P 500 quote',
      trace ? sourceLink('https://finance.yahoo.com/quote/%5EGSPC/chart/','Yahoo Finance intraday') : ''].filter(Boolean).join(' · ')+'</footer></article>';
}

function breadthPanel(data) {
  const b=data.breadth;
  if (!b?.total) return '';
  const buckets=[['Advancing',b.up,'up'],['Flat',b.flat,'flat'],['Declining',b.down,'down']];
  const upShare=100*b.up/b.total;
  return '<article class="card smkt-breadth"><header><h3>Market breadth</h3><p>'+num(b.total)+' covered US-listed shares</p></header>'+
    '<div class="smkt-breadth-hero"><b>'+pct(upShare,1)+'</b><span>advanced</span></div>'+
    '<div class="smkt-meter" aria-hidden="true">'+buckets.map(([,n,cls])=>'<span class="'+cls+'" style="width:'+100*n/b.total+'%"></span>').join('')+'</div>'+
    '<dl class="smkt-buckets">'+buckets.map(([label,n,cls])=>'<div><dt><i class="'+cls+'"></i>'+label+'</dt><dd>'+num(n)+'</dd></div>').join('')+'</dl>'+
    '<div class="smkt-median"><span>Median stock return</span><b class="'+ink(b.median)+'">'+pct(b.median,2,true)+'</b></div>'+
    '<details><summary>Coverage and source</summary><p>US stocks and depositary receipts require a session-dated regular close, a previous close and positive volume. The universe covers Nasdaq, NYSE and NYSE American listings.</p>'+
    sourceLink(data.breadthSource,'US stock screener')+'</details></article>';
}

function sectorPanel(data) {
  const sectors=data.sectors || [];
  if (!sectors.length) return '';
  const max=Math.max(...sectors.map(s=>Math.abs(s.change)),.01);
  const chart=rows=>rows.map(s => {
    const label=s.name;
    return '<div class="smkt-sector-row"><span>'+e(label)+'</span><i aria-hidden="true"><b class="'+(s.change<0?'down':'up')+'" style="width:'+50*Math.abs(s.change)/max+'%"></b></i><strong class="'+ink(s.change)+'">'+pct(s.change,2,true)+'</strong></div>';
  }).join('');
  const top=sectors.slice(0,3), bottom=sectors.slice(Math.max(top.length,sectors.length-3));
  return '<article class="card smkt-sectors"><header><h3>Sector leadership</h3><p>Strongest and weakest of '+sectors.length+' Select Sector SPDR ETFs</p></header>'+
    '<div class="smkt-sector-ranks">'+chart(top)+(bottom.length?'<div class="smkt-rank-break" aria-hidden="true"></div>'+chart(bottom):'')+'</div>'+
    (top.length+bottom.length<sectors.length ? '<details><summary>See all '+sectors.length+' sector returns</summary><div class="smkt-sector-ranks">'+chart(sectors)+'</div></details>':'')+
    '<footer>'+sourceLink(data.indicesSource,'US sector ETF closes')+'</footer></article>';
}

function evidenceFor(model) {
  const open=model.selected.some(a=>a.meta.live.market==='open');
  return !open && model.marketSession?.date===model.date ? model.marketSession : {};
}

export function sessionFront(model) {
  const data=evidenceFor(model), b=data.breadth;
  const rows=marketRows(model,data);
  const index=rows.get('S&P 500');
  const open=model.selected.some(a=>a.meta.live.market==='open');
  const name='S&P 500 '+(index?.change>0?'rises':index?.change<0?'falls':'holds steady');
  const action=b?.down>b?.up?'declines outnumber gains':b?.up>b?.down?'gains outnumber declines':'breadth is even';
  const lead=index&&b ? name+' as '+action : open?'US markets in session':'The US market close';
  const sourcePhrase=index ? 'The S&P 500 '+(open?'stood at ':'closed at ')+level(index.level)+
    (Number.isFinite(index.points)&&index.points!==0?', '+(index.points>0?'up ':'down ')+level(Math.abs(index.points))+' points':'')+'.' : '';
  const sector=data.sectors?.[0];
  const summary=sourcePhrase+(b?' '+num(b.up)+' US-listed shares advanced and '+num(b.down)+' declined.':'')+
    (sector?' '+e(sector.name)+' led the tracked sectors at '+pct(sector.change,2,true)+'.':'');
  const tape=['S&P 500','Nasdaq Composite','Dow Jones Industrial Average','Russell 2000','Cboe Volatility Index'].map(name=>rows.get(name)).filter(Boolean);
  const stat=(label,value,detail)=>'<div><small>'+label+'</small><strong>'+value+'</strong><span>'+detail+'</span></div>';
  const breadth=b?stat('Advance / decline',b.down?num(b.up/b.down):'—',num(b.total)+' US-listed shares'):'';
  const turnover=Object.values(data.venues||{}).reduce((a,v)=>a+v.turnover,0);
  const volume=turnover?stat('Estimated dollar volume',cash(turnover),'Close × shares traded'):'';
  return '<section class="session-front" aria-labelledby="session-front-title"><div class="session-front-grid"><div><div class="front-dateline">'+svg('Clock',14)+
    e(when(model.date,{weekday:'long',day:'numeric',month:'long',year:'numeric'}))+' · United States</div><h2 id="session-front-title">'+lead+'</h2><p>'+summary+'</p></div>'+
    (breadth||volume?'<aside>'+breadth+volume+'</aside>':'')+'</div><div class="front-tape">'+tape.map(row=>
      '<div><small>'+e(row.name)+'</small><strong>'+level(row.level)+'</strong><span class="'+ink(row.change)+'">'+pct(row.change,2,true)+'</span></div>').join('')+'</div></section>';
}

function participation(data) {
  const venues=Object.entries(data.venues||{});
  if(!venues.length) return '';
  return '<article class="card smkt-activity"><header><h3>Exchange activity</h3><p>Share volume and breadth by primary listing exchange. Dollar volume uses closing price times shares traded.</p></header><div class="smkt-venue-grid">'+
    venues.map(([name,v])=>{
      const b=v.breadth;
      const delta=v.previousTurnover>0 ? (v.turnover/v.previousTurnover-1)*100 : null;
      return '<div><strong>'+e(name)+'</strong><b>'+cash(v.turnover)+'</b><small>Estimated dollar volume'+(delta==null?'':' · '+pct(delta,1,true)+' vs '+when(v.previousDate,{month:'short',day:'numeric'}))+'</small>'+
        '<dl><div><dt>Shares traded</dt><dd>'+num(v.volume/1e6)+' M</dd></div><div><dt>Advancing</dt><dd>'+num(b.up)+' / '+num(b.total)+'</dd></div><div><dt>Median move</dt><dd class="'+ink(b.median)+'">'+pct(b.median,2,true)+'</dd></div></dl>'+
        sourceLink(v.source,name+' listings · screener')+'</div>';
    }).join('')+'</div></article>';
}

function crossAssets(markets,day) {
  const entries=[];
  for(const [name,series] of Object.entries(markets||{})) {
    if(!['Gold','Silver','Bitcoin','Ethereum'].some(key=>name.toLowerCase().includes(key.toLowerCase()))) continue;
    const points=series.points||[];
    const i=points.findIndex(p=>p[0]===day);
    if(i===-1) continue;
    const prior=points[i-1];
    const change=prior?.[1]>0 ? 100*(points[i][1]/prior[1]-1) : null;
    const currency=series.currency||'USD';
    const isMetal=name==='Gold'||name==='Silver';
    const quote=currency==='USD'?cash(points[i][1],{compact:false}):num(points[i][1])+' '+e(currency);
    entries.push('<div><dt>'+e(name)+'</dt><dd>'+quote+'</dd><dd class="'+ink(change)+'">'+pct(change,2,true)+'</dd><small>'+
      (isMetal?'Futures close · ':'UTC daily close · ')+e(series.unit||currency)+
      (prior?' · vs '+when(prior[0],{day:'numeric',month:'short'}):'')+'</small></div>');
  }
  if(!entries.length) return '';
  return '<article class="card smkt-cross-assets"><header><h3>Across asset classes</h3><p>Saved observations dated '+when(day)+'. Each change uses the previous available observation.</p></header><dl>'+entries.join('')+
    '</dl><footer><a href="#overview">Market Pulse on Overview '+svg('ArrowUpRight',12)+'</a></footer></article>';
}

export function sessionMarket(model,markets) {
  const open=model.selected.some(account=>account.meta.live.market==='open');
  const data=evidenceFor(model);
  const rows=marketRows(model,data), nifty=rows.get('S&P 500');
  const board=benchmarkBoard(rows,data,markets,model.date,open);
  return '<section class="smkt ss-section" tabindex="-1" id="session-market" aria-labelledby="smkt-title"><header class="smkt-title"><h2 id="smkt-title">Indices &amp; market internals</h2><p>Intraday trading, sector leadership and participation across the exchanges.</p></header>'+
    '<div class="smkt-top">'+niftyPanel(nifty,data,open)+board+'</div><div class="smkt-bottom">'+breadthPanel(data)+sectorPanel(data)+'</div>'+
    '<div class="smkt-bottom smkt-context">'+participation(data)+crossAssets(markets,model.date)+'</div></section>';
}

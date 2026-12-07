import {cash, empty, escape as e, ink, pct, shortName, svg, ticker, when} from './format.js';
import {by, chartRanges, inRange, percent, sum} from './model.js';
import {pageHeader, tabs} from './views.js';
import {pairedMarks} from './diagnostics.js';
import {renderChart} from './chart.js';
import {sessionFront, sessionMarket} from './session-market.js';
import {sessionHeatmap} from './session-heatmap.js';
import {globalMarkets} from './session-global.js';
import {heatSessionObservation} from './heat-metrics.js';
import {sessionNews} from './session-news.js';

const signedCash = (state, value) => cash(value,{signed:true,privateMode:state.privateMode});
const jumpItems = [['heatmap','Market heatmap','Grid2X2'],['market','Indices & sectors','Landmark'],
  ['global','Global markets','ChartLine'],['news','Headlines','Newspaper'],['portfolio','My portfolio','Layers']];

// Date the contribution at position level before combining a security across accounts.
export function sessionObservations(model) {
  return model.equity.map(row=>heatSessionObservation(row,model)).filter(Boolean);
}

function distribution(observations) {
  const groups = [0,0,0,0,0,0,0];
  for (const {move} of observations) {
    const bin = move < -3 ? 0 : move < -1 ? 1 : move < 0 ? 2 : move === 0 ? 3 : move <= 1 ? 4 : move <= 3 ? 5 : 6;
    groups[bin]++;
  }
  const max = Math.max(...groups,1);
  const labels = ['< −3','−3 to −1','−1 to 0','Flat','0 to 1','1 to 3','> 3'];
  const bars = groups.map((count,i) => '<div class="return-bin '+(i<3?'is-down':i>3?'is-up':'is-flat')+'">'+
    '<div class="bin-space"><div style="--bin-height:'+100*count/max+'%"><b>'+count+'</b></div></div>'+
    '<small>'+e(labels[i])+'</small></div>').join('');
  return '<div class="ss-distribution"><h3>Distribution of stock returns</h3><p>Holdings by session move (%)</p>'+
    '<div class="ss-histogram">'+bars+'</div></div>';
}

function lead(state, model, observations) {
  const net = sum(observations,'impact');
  const rate = percent(net,sum(observations,'prior'));
  const nifty = model.indices.find(i=>i.name==='S&P 500');
  const peer = nifty?.prev_close > 0 ? (nifty.level / nifty.prev_close - 1) * 100 : null;
  const breadth = observations.filter(o=>o.impact>0).length;
  const losses = observations.filter(o=>o.impact<0);
  const grossLoss = sum(losses,'impact');
  const verb = rate < 0 ? 'fall' : rate > 0 ? 'rise' : 'finish flat';
  const peerVerb = peer < 0 ? 'falls' : peer > 0 ? 'rises' : 'holds steady';
  const together = Number.isFinite(peer) && rate*peer>0;
  const heading = rate == null ? 'Stock session coverage' : together
    ? 'Holdings and the S&P 500 '+(rate>0?'rise':'fall')+' together'
    : 'Holdings '+verb+(Number.isFinite(peer)?' as the S&P 500 '+peerVerb:'');
  const ranked=[...observations].sort((a,b)=>a.impact-b.impact);
  const best=ranked.at(-1), worst=ranked[0];
  const name = item=>'<button class="ss-inline-security" data-security="'+e(item.row.isin)+'">'+e(shortName(item.row))+'</button>';
  const takeaway = [best?.impact>0 && name(best)+' contributed the largest gain', worst?.impact<0 && name(worst)+' accounted for the largest loss'].filter(Boolean).join('. ');
  const metric = (label,amount)=>'<div><small>'+label+'</small><strong class="'+ink(amount)+'">'+signedCash(state,amount)+'</strong></div>';
  const scope = model.scope === 'all' ? 'Combined portfolio' : model.selected[0].label;
  return '<section class="ss-lead" aria-label="Session summary"><div class="ss-lead-main"><div class="ss-dateline">'+
    '<span>'+svg('Clock',14)+e(when(model.date,{weekday:'short',day:'numeric',month:'long',year:'numeric'}))+'</span> · '+e(scope)+'</div>'+
    '<h2>'+heading+'</h2><p>Quoted stocks <strong class="'+ink(rate)+'">'+pct(rate,2,true)+'</strong>'+
    (Number.isFinite(peer)?' &nbsp;·&nbsp; S&P 500 <strong class="'+ink(peer)+'">'+pct(peer,2,true)+'</strong>':'')+'</p>'+
    (takeaway?'<p class="ss-takeaway">'+takeaway+'.</p>':'')+
    '<div class="ss-lead-metrics">'+metric('Net equity P&L',observations.length?net:null)+metric('Gross gains',observations.length?net-grossLoss:null)+metric('Gross losses',observations.length?grossLoss:null)+'</div></div>'+
    '<div class="ss-lead-side">'+distribution(observations)+'<div class="ss-breadth-count"><span><i></i>'+breadth+' up</span><span><i></i>'+losses.length+
    ' down</span><span><i></i>'+(observations.length-breadth-losses.length)+' flat</span></div></div></section>';
}

function sectionIntro(title,description,controls='') {
  return '<header class="ss-section-head"><div><h2>'+title+'</h2><p>'+description+'</p></div>'+controls+'</header>';
}

function moverBoard(state,items) {
  const field = state.sessionSort==='price'?'move':'impact';
  const half = (up)=>{
    const ranked=items.filter(p=>up?p.impact>0:p.impact<0)
      .sort((a,b)=>up?b[field]-a[field]:a[field]-b[field]);
    const label=up?'Gainers':'Decliners';
    return '<article class="card ss-mover-card"><header><h3><span class="'+(up?'positive':'negative')+'">'+
      svg(up?'ArrowUpRight':'ArrowDownRight',20)+'</span>'+label+'</h3><span>'+ranked.length+' stocks</span></header>'+
      '<div class="ss-mover-cols"><span>Holding</span><span>Price move</span><span>P&L impact</span></div>'+
      (ranked.length ? '<div class="ss-rank-window" tabindex="0" role="region" aria-label="'+label+' ranked by '+(field==='move'?'price move':'P&L impact')+'">'+
        ranked.map(({row,impact,move})=>'<button class="ss-mover" data-security="'+e(row.isin)+'"><span class="ss-name"><b>'+e(shortName(row))+'</b><small>'+e(ticker(row))+
        '</small></span><span class="'+ink(move)+'">'+pct(move,2,true)+'</span><strong class="'+ink(impact)+'">'+signedCash(state,impact)+'</strong></button>').join('')+'</div>':
        empty('No '+label.toLowerCase()+' in this session'))+'</article>';
  };
  return sectionIntro('Portfolio movers','Rank every quoted stock by its effect on the portfolio or its own price change.',
    tabs('session-sort',[['impact','P&L impact'],['price','Price move']],state.sessionSort))+
    '<div class="ss-movers">'+half(true)+half(false)+'</div>';
}

function sectors(state,items) {
  const sectorRows=[...by(items,p=>p.row.sector||'Unclassified')].map(([label,rows])=>({label,impact:sum(rows,'impact')}));
  const ranked=sectorRows.sort((a,b)=>b.impact-a.impact);
  const shown=[...ranked.filter(p=>p.impact>0).slice(0,3),...ranked.filter(p=>p.impact<0).reverse().slice(0,3)];
  const max=Math.max(...shown.map(r=>Math.abs(r.impact)),1);
  return '<article class="card ss-sector-panel"><header class="card-head"><div><h2>Sector contributions</h2><p>Largest additions and deductions from quoted equity P&L</p></div></header>'+
    (shown.length ? '<div class="ss-sectors">'+shown.map(r=>'<button data-action="sector" data-value="'+e(r.label)+'">'+
      '<span>'+e(r.label)+'</span><b class="'+ink(r.impact)+'">'+signedCash(state,r.impact)+'</b><i aria-hidden="true"><i class="'+ink(r.impact)+'" style="width:'+Math.abs(r.impact)/max*50+'%"></i></i></button>').join('')+'</div>':empty('No sector contributions recorded'))+'</article>';
}

function comparisonSeries(model,markets,history,range) {
  const data=history?.scopes[model.scope];
  const index=markets['S&P 500'];
  if (!data?.risk?.length || !index?.points?.length) return [];
  // Start just before the requested chart window, then rebase at its first matched close.
  const points = data.points.filter(p=>p.date<=model.date);
  const {connected}=pairedMarks(points,data.risk,index,'',95);
  if(connected.at(-1)?.date!==model.date) return [];
  let level=100;
  const series=connected.map(p=>{
    level*=1+(p.daily??0);
    return [p.date,level,p.close];
  });
  return inRange(series,range);
}

function comparisonPanel(state,model,markets,history) {
  const points=comparisonSeries(model,markets,history,state.sessionRange);
  const first=points[0],last=points.at(-1);
  const legend=(label,field)=>{
    const change=100*(last[field]/first[field]-1);
    return '<span class="ss-legend-item"><i></i>'+label+' <b class="'+ink(change)+'">'+pct(change,2,true)+'</b></span>';
  };
  const content = points.length>1 ? '<div class="ss-legend">'+legend('Custody basket',1)+legend('S&P 500',2)+'</div>'+
    '<div class="chart ss-chart" id="session-comparison-chart"></div><footer class="card-foot"><span>'+when(first[0])+' – '+when(last[0])+'</span>'+
    '<span>Matched closing prices · minimum 95% value coverage</span></footer>' : empty(state.historyStatus==='loading'?'Loading closing prices…':'Comparable closing prices unavailable');
  return '<article class="card ss-chart-panel"><header class="card-head"><div><h2>Basket vs S&P 500</h2><p>Cumulative price return on the fixed custody basket, including funds</p></div>'+
    tabs('session-range',chartRanges.map(range=>[range,range]),state.sessionRange)+'</header>'+content+'</article>';
}

export function mountSessionChart(main,state,model,markets,history) {
  main.querySelector('atlas-market-map')?.bind(model.marketSession,model);
  const container=main.querySelector('#session-comparison-chart');
  if(!container) return ()=>{};
  const points=comparisonSeries(model,markets,history,state.sessionRange);
  return renderChart(container,{points,range:state.sessionRange,relativeTo:'Basket',comparison:points.map(p=>[p[0],p[2]]),mode:'return',
    name:'Fixed custody basket',measureKey:['session',model.scope,model.date,state.sessionRange],measureId:'session-measure'});
}

function coverage(model,items) {
  const navDates=[...new Set(model.funds.flatMap(r=>r.positions.map(p=>p.quoteDate).filter(Boolean)))].sort();
  const navText=navDates.length?' Fund marks are dated '+when(navDates[0])+(navDates.length>1?' through '+when(navDates.at(-1)):'')+'.':'';
  return '<aside class="ss-method"><span>'+svg('Info',17)+'</span><p><b>Session coverage.</b> '+items.length+' of '+model.equity.length+
    ' equities have a dated quote and a comparable previous close, covering '+pct(percent(sum(items,'value'),model.equityValue),2)+
    ' of equity value. Session P&L applies those price changes to saved custody quantities and excludes funds, cash flows and dividends.'+navText+'</p></aside>';
}

function portfolioContext(model,items) {
  const report=model.marketSession?.date===model.date ? model.marketSession : null;
  const index=report?.indices?.find(q=>q.name==='S&P 500');
  const fallback=model.indices.find(q=>q.name==='S&P 500');
  const benchmark=index?.change ?? fallback?.chg_pct;
  const rate=percent(sum(items,'impact'),sum(items,'prior'));
  const marketBreadth=report?.breadth;
  const share=percent(items.filter(s=>s.impact>0).length,items.length);
  const spread=Number.isFinite(benchmark)&&Number.isFinite(rate)?rate-benchmark:null;
  const metric=(name,value,detail,cls='')=>'<div><dt>'+name+'</dt><dd class="'+cls+'">'+value+'</dd><small>'+detail+'</small></div>';
  const pp=value=>Number.isFinite(value)?(value>0?'+':value<0?'−':'')+Math.abs(value).toFixed(2)+' pp':'—';
  return '<dl class="ss-relative">'+metric('Return vs S&P 500',pp(spread),'Quoted equity return less benchmark',ink(spread))+
    metric('Holdings advancing',pct(share,1),marketBreadth?'US listing universe '+pct(percent(marketBreadth.up,marketBreadth.total),1):items.length+' quoted holdings')+
    metric('Equity value covered',pct(percent(sum(items,'value'),model.equityValue),2),items.length+' of '+model.equity.length+' equity holdings')+'</dl>';
}

export function latestSession(state,model,markets,allModels,history) {
  const items=sessionObservations(model);
  const report=model.marketSession?.date===model.date && model.selected.every(a=>a.meta.live.market==='closed')?model.marketSession:null;
  const destinations=jumpItems.filter(([id])=>(id!=='heatmap'||report?.venues) && (id!=='global'||report?.globalMarkets));
  const mobileJump='<label class="ss-mobile-jump">In this session<select data-action="session-jump"><option value="">Jump to section</option>'+destinations.map(([id,label])=>'<option value="'+id+'">'+label+'</option>').join('')+'</select></label>';
  const jump=destinations.map(([id,label,icon])=>'<button data-action="session-jump" data-value="'+id+'">'+svg(icon,15)+label+'</button>').join('');
  const section=(id,label,contents)=>'<section tabindex="-1" id="session-'+id+'" aria-label="'+label+'" class="ss-section">'+contents+'</section>';
  return pageHeader(state,'US markets · '+(model.selected.every(a=>a.meta.live.market==='closed')?'closing report':'latest saved snapshot'))+
    '<div class="ss-page">'+sessionFront(model)+'<nav class="ss-nav" aria-label="In this session">'+jump+mobileJump+'</nav>'+
    sessionHeatmap(report)+sessionMarket(model,markets)+globalMarkets(report)+sessionNews(model)+
    section('portfolio','My portfolio this session',sectionIntro('My portfolio this session',
      (model.scope==='all'?'Combined holdings':e(model.selected[0].label))+' · Equity moves, contributors and performance against the market.')+
      lead(state,model,items)+portfolioContext(model,items))+
    section('movers','Portfolio movers',moverBoard(state,items))+
    section('attribution','Portfolio analysis','<div class="ss-analysis">'+comparisonPanel(state,model,markets,history)+sectors(state,items)+'</div>')+
    coverage(model,items)+'</div>';
}

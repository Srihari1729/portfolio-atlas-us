import {cash, empty, escape as e, fixed, ink, nameOf, num, pct, quantity, svg, ticker, when} from './format.js';
import {inRange, parseDate, percent, sum} from './model.js';
import {financials} from './financial.js';
import {fundComposition} from './etf.js';
import {marketXirr,openUnitCost} from './attribution.js';
import {matchesQuery, rowWindow, rowCount, searchField} from './rows.js';
import {alignBenchmark, seriesChange} from './chart.js';
import {ranges, stat, symbolMark, tabs} from './views.js';

const safe = url => typeof url === 'string' && /^https:\/\//.test(url) ? e(url) : '#';
const label = row => row.exchange || (row.asset==='Equity'?'US stock':row.navType || 'Fund');
const privateCash = (state,value,options={}) => cash(value,{privateMode:state.privateMode,...options});
const marketLink = row => 'https://finance.yahoo.com/quote/'+encodeURIComponent(row.symbol??row.isin)+'/';
const cashOpts = {compact:false};

function panel(state,row,active,body) {
  const identity = [row.symbol ? label(row)+' · '+ticker(row) : row.navType,row.asset==='Equity'&&row.sector].filter(Boolean).join(' / ');
  const title = nameOf(row);
  const converted=row.valuationUnitFactor!==1;
  const partial=Number.isFinite(row.averageBuy)&&row.averageCoverage<.99999;
  const shareLabel=row.asset==='Equity'?'Shares':'Units';
  const nav = row.asset==='Equity' ? [['chart','Chart'],['financials','Ratios & financials'],['news','News & filings'],['position','Position & lots']]
    : [['chart','Price / NAV history'],['composition','Fund holdings'],['news','News & filings'],['position','Position']];
  const marked = state.watch.has(row.isin);
  const covered = row.costCount === row.positions.length;
  const investedNote = !row.costCount ? 'Cost basis unavailable' : covered ? 'Recorded cost of open units' : row.costCount+' of '+row.positions.length+' account positions covered';
  const xirrCoverage = percent(row.xirrValue,row.value);
  const xirrNote = row.xirr==null ? 'Dated cost lots needed'
    : row.asset!=='Equity' ? 'Dated open lots'
    : row.inheritedBasis ? 'Estimate includes inherited cost or statement lots' : 'Lot-based annualized estimate';
  const detailLink = '<button class="metric-link" data-action="research-tab" data-value="position" aria-label="View XIRR calculation">'+
    e(xirrNote)+(xirrCoverage<99.99&&row.xirr!=null?' · '+pct(xirrCoverage,0)+' covered':'')+' '+svg('ChevronRight',11)+'</button>';
  const strip = '<div class="research-metrics position-strip">'+
    stat('Invested',privateCash(state,row.cost,{compact:false}),investedNote)+
    stat('Current position value',privateCash(state,row.value,{compact:false}),e(row.valuationBasis||'Saved price')+' · '+when(row.valuationMarkDate))+
    stat('Unrealized P&L',privateCash(state,row.gain,{signed:true,compact:false}),pct(row.gainPct,1,true)+(covered?'':' · known cost only'),ink(row.gain))+
    stat(row.inheritedBasis?'Lot-based XIRR':'My XIRR',pct(row.xirr,2,true),detailLink,ink(row.xirr))+'</div>';
  const venue=row.quoteSource==='Robinhood'?'Robinhood':'US market';
  const mainBasis=row.exchangePrice!=null?venue:row.valuationBasis;
  const quoteKind=row.exchangePrice!=null||row.navType==='ETF'?'Market price':row.asset==='Equity'?'Valuation mark':'Net asset value';
  const change=row.exchangePrice!=null?row.exchangeMove:row.navMove;
  const quoteChange=Number.isFinite(change)?'<span class="research-move '+(change<0?'down':change>0?'up':'flat')+'">'+pct(change,2,true)+'</span>':'';
  return '<div class="research-frame">'+
    '<div class="research-top"><span>'+svg('BookOpen',16)+' Security research</span><div><button class="secondary" data-action="save-security" aria-pressed="'+marked+'">'+svg(marked?'Check':'Bookmark',15)+(marked?'Saved':'Watch')+'</button>'+
    '<button class="icon" data-action="close-research" aria-label="Close research" autofocus>'+svg('X',19)+'</button></div></div>'+
    '<header class="research-title"><div class="research-security">'+symbolMark(row)+'<div><h1>'+e(title)+'</h1><p>'+e(identity)+'</p>'+
    '<dl class="research-position-facts"><div><dt>'+shareLabel+(converted?' equivalent':'')+'</dt><dd>'+(state.privateMode?'••':quantity(row.heldUnits))+'</dd></div>'+
    '<div><dt>Avg buy price</dt><dd>'+privateCash(state,row.averageBuy,{...cashOpts,maxDigits:4})+(partial?' †':'')+'</dd></div>'+
    (row.weight!=null?'<div><dt>Weight</dt><dd>'+pct(row.weight,2)+'</dd></div>':'')+'</dl></div></div>'+
    '<div class="research-price"><span class="research-quote-kind">'+quoteKind+'</span><div class="research-quote-line"><strong>'+cash(row.displayPrice,{...cashOpts,maxDigits:row.asset==='Equity'&&row.displayPrice>=10?2:4})+'</strong>'+quoteChange+'</div><span>'+e(mainBasis)+' · '+when(row.displayPriceDate)+'</span>'+
    (row.marketQuote && row.navType!=='ETF'?'<span>Saved NAV '+cash(row.valuationMark,{...cashOpts,maxDigits:4})+' · '+when(row.valuationMarkDate)+' · NAV move '+pct(row.navMove,2,true)+'</span>':'')+
    (row.sameDatePremium!=null?'<span>Same-date exchange premium / discount '+pct(row.sameDatePremium,2,true)+'</span>':'')+
    (row.valuationUnitFactor!==1?'<span>Valuation mark '+cash(row.valuationMark,cashOpts)+' per original custody share · '+num(row.valuationUnitFactor)+' current units per custody share</span>':'')+
    (row.quoteNote?'<span>'+e(row.valuationAction?.label??row.quoteNote)+'</span>':'')+'</div></header>'+
    strip+'<div class="research-nav">'+tabs('research-tab',nav,active)+(active==='composition'?'':'<a class="quiet" href="'+safe(marketLink(row))+'" target="_blank" rel="noopener noreferrer">Source '+svg('ExternalLink',14)+'</a>')+'</div>'+
    '<div class="research-body" id="research-body">'+body+'</div></div>';
}

export function drawResearch(state,row,research) {
  return panel(state,row,research.tab,drawResearchBody(state,row,research));
}

export function drawResearchBody(state,row,research) {
  const active = research.tab;
  const data = research.data[active];
  let body;
  if(active==='chart') body=chartBody(state,row,research,data);
  else if(active==='composition') body=fundComposition(state,row,research);
  else if(active==='financials') body=financials(row,data,research.financialView,requestState);
  else if(active==='news') body=news(research,data,row);
  else body=position(state,row,research.model,research);
  return body;
}

function requestState(data,label) {
  if (!data) return '<div class="research-loading" role="status"><i></i> Loading '+e(label)+'…</div>';
  if (data.error) return empty(label+' unavailable',data.error)+(data.offline?'':'<button class="secondary retry" data-action="retry">'+svg('RefreshCw',15)+' Retry</button>');
  return '';
}

export function researchPoints(research) {
  const data=research.data.chart;
  if (research.priceMode==='exchange') return data?.exchangePoints ?? [];
  const points=data?.points ?? [];
  const {valuationUnitFactor:factor, valuationMark, valuationMarkDate}=research.row;
  if (factor===1 || !factor) return points;
  const saved=points.findLast(point=>point[0]===valuationMarkDate);
  if (!saved || Math.abs(saved[1]-valuationMark)>.011) return points;
  research.normalizedChart ??= new WeakMap();
  if (!research.normalizedChart.has(data)) {
    research.normalizedChart.set(data,points.map(([date,close,adjusted,volume])=>
      [date,close/factor,adjusted==null?null:adjusted/factor,volume]));
  }
  return research.normalizedChart.get(data);
}

function breakList(row,data) {
  return [...(row.returnBreaks??[]),...(data?.discontinuity?[data.discontinuity]:[])];
}

function savedDate(data) {
  return data?.savedAt?new Date(data.savedAt*1000).toISOString().slice(0,10):null;
}

function chartBody(state,row,research,data) {
  const equity = row.asset==='Equity';
  const {range,priceMode} = research;
  const points=researchPoints(research);
  const field = priceMode==='adjusted'?2:1;
  const stats = seriesChange(points,range,field);
  const compare = priceMode==='compare' ? alignBenchmark(inRange(points,range),research.benchmarkPoints,field) : null;
  const benchmarkDates=compare?.points.length ? 'S&P 500 from '+when(compare.base[0])+' · both lines indexed to that shared date' :
    'S&P 500 has insufficient matching observations for this range.';
  const breaks=breakList(row,data);
  const crossed=breaks.find(event=>stats.first?.[0]<event[0] && stats.last?.[0]>=event[0]);
  const volume = points.at(-1)?.[3];
  const exchange = priceMode==='exchange';
  const quote = equity||exchange ? row.exchangeMove : row.navMove;
  const exchangeFund=row.navType==='ETF';
  const chartLabel=equity||exchange||exchangeFund?'Price history':'NAV history';
  const src=equity?data?.source??'Exchange and provider history':exchange?'US exchange closes':'US fund closing history';
  const lastAdjusted=equity ? when(points.findLast(p=>p[2]>0)?.[0]) : '';
  const through=equity ? 'Close through '+when(points.at(-1)?.[0])+' · Dividend-adjusted through '+lastAdjusted+
    (row.valuationUnitFactor!==1?' · Current-share equivalent prices':'') : '';
  return '<section class="card research-chart-card"><header class="card-head"><div><h2>'+chartLabel+'</h2><p>'+
    e(src)+(points.length&&through?' · '+through:'')+'</p></div>'+tabs('research-range',(equity?[...ranges,'10Y','All']:[...ranges,'All']).map(r=>[r,r==='All'?'All time':r]),range)+'</header>'+
    (equity||exchangeFund?'<div class="research-chart-tools">'+tabs('price-mode',[['close','Close'],['adjusted','Adjusted'],['compare','vs S&P 500']],priceMode)+
      (priceMode==='compare'?'<span class="compare-legend"><i></i> S&P 500 · price index</span>':'')+'</div>':
    (row.navType==='ETF'&&data?.exchangePoints?.length>1?'<div class="research-chart-tools">'+tabs('price-mode',[['close','NAV'],['exchange','Exchange price']],priceMode)+'</div>':''))+
    (crossed?'<p class="small-note">'+e(crossed[1])+' on '+when(crossed[0])+'. The price series crosses a change in what the security represents.</p>':'')+
    (stats.first&&stats.last?'<p class="chart-window"><span>Displayed dates</span><strong>'+when(stats.first[0])+' – '+when(stats.last[0])+'</strong>'+
      (compare?'<small>'+e(benchmarkDates)+'</small>':'')+'</p><div id="security-chart" class="chart research-chart"></div>':requestState(data,equity||exchangeFund?'Price history':'NAV history')||empty('Insufficient chart history'))+
    '<div class="card-foot"><span>'+(stats.last?'Calendar time · exact observation dates on hover':'Provider coverage varies by security')+'</span><span>'+
    (data?.cached?'Cached provider response.':equity?'Daily closes on the reported trading dates.':exchange?'Exchange observations begin with the archived tape.':exchangeFund?'ETF prices are regular-session market closes.':'NAV publications follow the fund’s schedule.')+'</span></div></section>'+(equity?xirrStrip(points,data,breaks):'')+
    '<div class="research-metrics">'+stat(range+' change',pct(crossed?null:stats.change,2,true),crossed?'Corporate action within range':'From selected series',ink(crossed?null:stats.change))+
    stat(range+' range',stats.low?cash(stats.low,cashOpts)+'–'+cash(stats.high,cashOpts):'—','Low to high')+
    stat(equity||exchange||exchangeFund?'Snapshot exchange move':'Snapshot NAV move',pct(quote,2,true),when(equity||exchange?row.exchangePriceDate:row.valuationMarkDate),ink(quote))+
    (equity?stat('Latest daily volume',num(volume),'Shares') : stat('Fund XIRR',pct(row.xirr,2,true),'Dated open lots where available'))+'</div>'+
    (equity?'<div class="research-metrics">'+stat('Trailing P/E',row.pe>0?fixed(row.pe,2)+'×':'—',row.peDate||row.fundamentalsDate?when(row.peDate??row.fundamentalsDate):'Saved observation')+
    stat('Market capitalization',cash(row.mcap),when(row.marketCapDate??row.fundamentalsDate))+
    stat('52-week high',cash(row.wk52_high,cashOpts),when(row.rangeDate??row.fundamentalsDate))+
    stat('52-week low',cash(row.wk52_low,cashOpts),when(row.rangeDate??row.fundamentalsDate))+'</div>':'')+
    (data?.dividends?.length?'<section class="card"><header class="card-head"><div><h2>Issuer distributions</h2><p>Published per-share dividends on their ex-dividend dates</p></div></header>'+
      '<div class="table-scroll"><table><thead><tr><th scope="col">Ex-dividend date</th><th scope="col">Amount per share</th></tr></thead><tbody>'+
      data.dividends.slice(-8).reverse().map(([day,amount])=>'<tr><td>'+when(day)+'</td><td>'+cash(amount,cashOpts)+'</td></tr>').join('')+
      '</tbody></table></div></section>':'');
}

function xirrStrip(points,data,breaks) {
  const rates=marketXirr(points,breaks.length?breaks:null);
  return '<section class="card horizon-strip" aria-label="Historical stock XIRR"><header class="card-head"><div><h2>Historical stock XIRR</h2>'+
    '<p>Annualized buy-and-hold from dividend-adjusted closes'+(rates.length?' · through '+when(rates[0].last):'')+'</p></div></header>'+
    '<div class="horizon-metrics">'+(rates.length?rates:['1Y','3Y','5Y','10Y','All time'].map(label=>({label,rate:null})))
      .map(({label,rate,first,last,reason})=>'<div><span>'+e(label)+'</span><strong class="'+ink(rate)+'">'+pct(rate,2,true)+'</strong>'+
        '<small title="'+e(rate==null?'':when(first)+' to '+when(last))+'">'+(rate==null?(reason??(data?'No comparable history':'Loading…')):'From '+when(first,{month:'short',year:'numeric'}))+'</small></div>').join('')+'</div></section>';
}

function table(headers, rows, session, key = '') {
  const searchable=key && rows.length>10;
  const query=session?.subQueries?.[key]??'';
  const matched=searchable?rows.filter(row=>matchesQuery(query,row.map(v=>String(v).replace(/<[^>]*>/g,'')))):rows;
  return (searchable?'<div class="filter-bar">'+searchField('research-record-'+key,query,'Search '+key)+'</div>':'')+
    (matched.length?'<div class="table-scroll" '+rowWindow('research-record-'+key,'Research table')+'><table class="record-table"><thead><tr>'+headers.map(cell=>'<th scope="col">'+e(cell)+'</th>').join('')+
    '</tr></thead><tbody>'+matched.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':empty('No matching records'))+
    (searchable?rowCount(matched.length,'records'):'');
}

function newsList(research,key,items,render,emptyContent) {
  if(!items.length)return emptyContent;
  const query=research.subQueries[key]??'';
  const matches=items.filter(item=>matchesQuery(query,[item.title,item.detail,item.source,item.tone,item.date]));
  return (items.length>10?'<div class="filter-bar">'+searchField('research-record-'+key,query,'Search '+key)+'</div>':'')+
    (matches.length?'<div '+rowWindow('research-record-'+key,key)+'>'+matches.map(render).join('')+'</div>':empty('No matching entries'))+
    (items.length>10?rowCount(matches.length,'entries'):'');
}
function news(research,data,row) {
  if (!data || data.error) return requestState(data,'Company news');
  const stories = data.stories || [];
  const filings = data.filings || [];
  const tone = ['Positive','Negative','Mixed','Unclear'];
  const count = Object.fromEntries(tone.map(key=>[key,stories.filter(item=>item.tone===key).length]));
  const important = research.newsFilter==='important';
  const press = important?stories.filter(story=>story.important):stories;
  const official = important?filings.filter(filing=>filing.important):filings;
  const card = item=>'<a class="news-item" href="'+safe(item.url)+'" target="_blank" rel="noopener noreferrer"><div><small>'+e(item.source)+' · '+when(item.date.replace(' ','T').slice(0,10))+'</small><b>'+e(item.title)+'</b>'+
    (item.detail?'<p>'+e(item.detail)+'</p>':'')+'<span class="news-tags">'+(item.important?'<span class="tag important">Key event</span>':'')+
    (item.tone?'<span class="tag '+(item.tone==='Positive'?'positive':item.tone==='Negative'?'negative':'')+'">'+item.tone+'</span>':'')+'</span></div>'+svg('ExternalLink',15)+'</a>';
  const fetched=savedDate(data);
  return '<section class="card news-summary"><header class="card-head"><div><h2>Headline tone</h2><p>'+stories.length+' press headlines · '+(fetched?'45-day window as of '+when(fetched):'Saved provider sample')+'</p></div>'+tabs('news-filter',[['all','All'],['important','Key events']],research.newsFilter)+'</header>'+
    '<div class="tone-grid">'+tone.map(key=>'<div><b class="'+(key==='Positive'?'positive':key==='Negative'?'negative':'')+'">'+count[key]+'</b><span>'+key+'</span></div>').join('')+'</div>'+
    '<p class="small-note">Keyword classification of headlines. Unclear is the default when direction is ambiguous.</p></section>'+
    '<div class="two-grid news-grid"><article class="card"><header class="card-head"><div><h2>SEC filings</h2><p>'+('SEC EDGAR disclosures')+'</p></div></header>'+
    newsList(research,'filings',official,card,empty(data.filingError?'SEC feed temporarily unavailable':'No matching recent SEC filings'))+'</article>'+
    '<article class="card"><header class="card-head"><div><h2>In the press</h2><p>Publishers via Google News</p></div></header>'+
    newsList(research,'headlines',press,card,empty(data.pressError?'Press feed temporarily unavailable':'No matching recent headlines'))+'</article></div>'+
    (data.cached?'<p class="small-note">Showing the last cached provider response.</p>':'');
}

function position(state,row,model,session) {
  const accounts = new Map(model.selected.map(account=>[account.number,account]));
  const converted=row.valuationUnitFactor!==1;
  const positions = row.positions.map(p=>[
    e(accounts.get(p.account)?.label||'Portfolio'),state.privateMode?'••':quantity(p.qty),
    ...(converted?[state.privateMode?'••':quantity(p.qty*row.valuationUnitFactor)]:[]),
    privateCash(state,Number.isFinite(p.cost_value)&&p.qty>0?openUnitCost(p)/(p.qty*row.valuationUnitFactor):null,{...cashOpts,maxDigits:4}),
    privateCash(state,p.cost_value,cashOpts),cash(p.cmp,{...cashOpts,maxDigits:4}),
    privateCash(state,p.cur_value),privateCash(state,p.gain,{signed:true}),
    pct(p.xirr,2,true),p.quoteDate?when(p.quoteDate):'—']);
  const lots = row.positions.flatMap(p=>(accounts.get(p.account).lots[row.isin] || []).map(lot=>({...lot,account:p.account})))
    .sort((a,b)=>(parseDate(b.date)||0)-(parseDate(a.date)||0));
  const trades = row.positions.flatMap(p=>accounts.get(p.account).trades.filter(t=>t.isin===row.isin).map(t=>({...t,account:p.account})))
    .sort((a,b)=>(parseDate(b.date)||0)-(parseDate(a.date)||0));
  return '<section class="card"><header class="card-head"><div><h2>Current positions</h2><p>Units from the custody snapshot · saved market marks</p></div></header>'+
    table(['Portfolio','Custody units',...(converted?['Current equivalent units']:[]),'Avg buy / current unit','Amount invested',row.asset==='Equity'||row.navType==='ETF'?'Market mark':'NAV','Market value','Open P&L','XIRR','Mark date'],positions)+
    (row.averageCoverage<.99999?'<p class="small-note">† Average buy price uses only units with a recorded cost.</p>':'')+
    row.positions.flatMap(p=>(p.costEvidence?.actions??[]).filter(action=>action.allocation!=null).map(action=>
      '<p class="small-note">Portfolio '+p.account+' uses '+num(action.allocation)+'% of the original recorded cost. '+
      '<a href="'+safe(action.source)+'" target="_blank" rel="noopener noreferrer">Issuer cost allocation</a></p>')).join('')+
    '</section>'+returnBasis(state,row,model,session)+
    (row.realizedRecords.length?'<section class="card"><header class="card-head"><div><h2>Reported realized P&L</h2><p>Broker reports · '+privateCash(state,row.reportedRealized,{signed:true})+'</p></div></header>'+
      table(['Portfolio','Sale date','Basis','Realized P&L'],row.realizedRecords.map(r=>[e(r.account),when(r.date),privateCash(state,r.basis),privateCash(state,r.gain,{signed:true})]),session,'security-gains')+'</section>':'')+
    (row.fundStatement?'<section class="card"><header class="card-head"><div><h2>Fund statement</h2><p>'+e(row.fundStatement.date?when(row.fundStatement.date):'Brokerage statement')+' · '+e(accounts.get(row.account)?.label||'Portfolio')+'</p></div></header>'+
      '<div class="research-metrics inner-metrics">'+stat('Invested',privateCash(state,row.fundStatement.invested))+
      stat('Statement value',privateCash(state,row.fundStatement.value))+stat('Reported XIRR',pct(row.fundStatement.xirr,2,true))+
      stat('Reported return',pct(row.fundStatement.absolute,1,true))+'</div></section>':'')+
    ('<section class="card"><header class="card-head"><div><h2>Open cost lots</h2><p>Dated brokerage records · '+lots.length+' lots</p></div></header>'+
    (lots.length?table(['Portfolio','Broker date','Units','Recorded rate','Recorded lot cost','Term','Event','Statement P&L'],lots.map(l=>[
      e(accounts.get(l.account)?.label||'Portfolio'),e(l.date),state.privateMode?'••':num(l.qty),privateCash(state,l.rate,{...cashOpts,maxDigits:4}),
      privateCash(state,l.rate*l.qty,cashOpts),e(l.term),e(l.corp),privateCash(state,l.gl,{signed:true})]),session,'tax-lots'):empty('No dated open cost lots in the available records'))+'</section>'+
    '<section class="card"><header class="card-head"><div><h2>Recorded trades</h2><p>Imported brokerage activity</p></div></header>'+
    (trades.length?table(['Portfolio','Date','Side','Units','Price','Amount'],trades.map(t=>[e(accounts.get(t.account)?.label||'Portfolio'),e(t.date),
      t.bs==='B'?'Buy':'Sell',state.privateMode?'••':num(t.qty),cash(t.rate,cashOpts),privateCash(state,t.value)]),session,'security-trades'):empty('No matching trades in the available activity'))+'</section>');
}


function returnBasis(state,row,model,session) {
  if (row.asset!=='Equity') return '';
  const details=row.positions.flatMap(p=>p.lotFlows.map(lot=>({...lot,account:p.account}))).sort((a,b)=>a.date-b.date);
  const covered = (value) => pct(percent(value,row.value),1)+' of position value';
  const metrics=stat('Lot-based XIRR',pct(row.xirr,2,true),row.xirr!=null?covered(row.xirrValue)+(row.inheritedBasis?' · includes statement lots':''):'No eligible positive-cost lots',ink(row.xirr))+
    stat('Trade-backed XIRR',pct(row.tradeXirr,2,true),row.tradeXirr!=null?covered(row.tradeXirrValue):'No reconciled dated exchange trades',ink(row.tradeXirr))+
    stat('Dated lot cost',privateCash(state,details.length?sum(details,'amount'):null,cashOpts),details.length+' cost lots')+
    stat('Terminal position value',privateCash(state,details.length?row.xirrValue:null,cashOpts),when(model.date));
  return '<section class="card"><header class="card-head"><div><h2>How XIRR is calculated</h2><p>Annualized using recorded cost dates and the portfolio snapshot</p></div></header>'+
    '<div class="research-metrics inner-metrics">'+metrics+'</div>'+
    '<p class="small-note">'+(row.inheritedBasis?'Inherited basis and other statement lots use broker-recorded reference dates. Those dates can differ from a cash purchase or the first trading date. ':'')+
    (row.stamped?'':'Some terminal marks use carried custody prices. ')+'The open-position estimate uses reconciled costs and saved terminal marks. It excludes dividends, sales and exited holdings.</p>'+
    (details.length?'<details class="return-lots"><summary>View dated inputs</summary>'+
      table(['Portfolio','Date','Lot event','Recorded cost'],details.map(lot=>['Portfolio '+lot.account,when(new Date(lot.date).toISOString().slice(0,10)),
        e(lot.event==='T'?'Exchange trade':lot.event||'Statement lot'),privateCash(state,lot.amount,cashOpts)]),session,'xirr-inputs')+'</details>':'')+'</section>';
}

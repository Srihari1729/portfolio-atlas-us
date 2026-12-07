import {cash, empty, escape as e, fixed, ink, nameOf, num, pct, quantity, shortName, svg, ticker, when} from './format.js';
import {annualize, chartRanges, grouped, parseDate, percent, sum} from './model.js';
import {seriesChange} from './chart.js';
import {monthsBefore, overviewReturns} from './attribution.js';
import {matchesQuery, rowWindow, rowCount, searchField} from './rows.js';
import {dailyBriefing,cashFlowReadiness} from './briefing.js';
import {valuationHero, largestHoldings} from './overview-glass.js';
import {estimateExposure,exposurePanel} from './portfolio-exposure.js';

const arrow = svg('ArrowUpRight',14);
export const ranges = chartRanges;
const mark = (s,k) => s === k ? 'true' : 'false';
const action = (id,label,icon='ArrowRight',cls='quiet') => '<button class="'+cls+'" data-action="'+id+'">'+e(label)+svg(icon,15)+'</button>';
export const tabs = (type,options,selected) => '<div class="seg" role="group" aria-label="'+e(type.replaceAll('-',' '))+'">'+options.map(([key,label]) =>
  '<button data-action="'+type+'" data-value="'+e(key)+'" aria-pressed="'+mark(selected,key)+'">'+e(label)+'</button>').join('')+'</div>';
export const stat = (label,value,note='',cls='') => '<div class="stat"><span>'+e(label)+'</span><strong class="'+cls+'">'+value+'</strong>'+(note?'<small>'+note+'</small>':'')+'</div>';
const head = (title,detail='',controls='') => '<header class="card-head"><div><h2>'+e(title)+'</h2>'+(detail?'<p>'+detail+'</p>':'')+'</div>'+controls+'</header>';
const openButton = (row,content,classes='') => '<button class="'+classes+'" data-security="'+e(row.isin)+'" aria-label="Research '+e(nameOf(row))+'">'+content+'</button>';
const valueText = (state,value,extra={}) => cash(value,{privateMode:state.privateMode,...extra});
export const symbolMark = row => '<span aria-hidden="true" class="symbol-mark '+(row.asset === 'Equity' ? 'stock-mark' : 'fund-mark')+'">'+e((row.symbol ? ticker(row) : (shortName(row)||'').split(/\s+/).slice(0,2).map(w=>w[0]).join('')).slice(0,3))+'</span>';

const PAGE = {
  overview:['Overview','Portfolio overview'],
  session:['Latest session','Latest session'],
  history:['History','Fixed-basket value history'],
  holdings:['Holdings','Holdings explorer'],
  compare:['Compare holdings','Security comparison'],
  stocks:['Stocks','Individual stocks'], funds:['Index funds & SIP','Index funds & recurring investments'],
  sectors:['Sector weights','Portfolio sector weights'],benchmarks:['Benchmark replay','Benchmark replay'],
  replay:['S&P 500 trade replay','S&P 500 trade replay'], income:['Cash & dividends','Cash interest & dividends'],
  pulse:['Market pulse','US Market Pulse'],etfs:['ETF explorer','ETF performance'],connection:['Connection','Robinhood connection'],
  index:['Holdings index','Holdings index'],
  heatmaps:['Heatmaps','Portfolio heatmaps'],
  allocation:['Allocation','Allocation & risk'],
  valuation:['Valuation','Equity valuation'],
  diagnostics:['Diagnostics','Portfolio diagnostics'],
  performance:['Performance','Portfolio performance'],
  activity:['Activity','Activity & tax records'],
  watchlist:['Watchlist','Research watchlist'],
  sources:['Data & methods','Data & methodology'],
};
export const title = page => PAGE[page][1];

export function nav(state, model) {
  const icons = {stocks:'Layers',funds:'ChartNoAxesCombined',sectors:'ChartPie',benchmarks:'ChartLine',replay:'ChartLine',income:'Landmark',pulse:'Activity',etfs:'Grid2X2',connection:'ShieldCheck',overview:'LayoutDashboard',session:'Newspaper',history:'ChartLine',holdings:'Layers',index:'List',compare:'ArrowUpRight',heatmaps:'Grid2X2',allocation:'ChartPie',
    performance:'ChartNoAxesCombined',diagnostics:'Activity',valuation:'Landmark',activity:'Activity',watchlist:'Bookmark',sources:'Database'};
  const item = key => '<button class="nav-item" data-action="page" data-value="'+key+'" '+(state.page===key?'aria-current="page"':'')+'>'+svg(icons[key])+e(PAGE[key][0])+(key==='watchlist'&&state.watch.size?'<span class="nav-count">'+state.watch.size+'</span>':'')+'</button>';
  return '<div class="brand"><span class="brand-logo" aria-hidden="true"><svg width="27" height="27" viewBox="0 0 32 32" fill="none"><path d="M4 23.5 15.9 5.8 28 23.5l-8.8-3.7-3.3-5.2-4.2 6.3L4 23.5Z" fill="currentColor"/><path d="m6.5 25.4 9.4-3.7 9.6 3.7" stroke="currentColor" opacity=".65" stroke-width="1.6" stroke-linecap="round"/></svg></span><div><strong>Portfolio Atlas</strong><span>Glass III · US</span></div><button class="icon drawer-close" data-action="close-menu" aria-label="Close navigation">'+svg('X')+'</button></div>'+
    '<nav aria-label="Workspace"><div class="nav-heading">Portfolio</div>'+['overview','session','holdings','stocks','funds','allocation','sectors','performance','history','benchmarks','replay'].map(item).join('')+
    '<div class="nav-heading">Research</div>'+['pulse','etfs','heatmaps','valuation','diagnostics','index','compare','watchlist'].map(item).join('')+
    '<div class="nav-heading">Records</div>'+['activity','income','sources','connection'].map(item).join('')+'</nav>'+
    '<div class="sidebar-foot"><span class="status-dot"></span><div><b>Local workspace</b><span>'+e(model.scopeLabel)+'</span></div>'+svg('ShieldCheck',17)+'</div>';
}

export function topbar(state, model) {
  return '<div class="breadcrumb"><button class="icon mobile-menu" data-action="menu" aria-label="Open navigation" aria-controls="sidebar" aria-expanded="'+state.menu+'">'+svg('Menu')+'</button><span>Workspace</span>'+svg('ChevronRight',12)+'<b>'+e(PAGE[state.page][0])+'</b></div>'+
    '<div class="global-tools"><button class="snapshot" data-action="page" data-value="sources" title="Valuation date in US Eastern time">'+svg('Clock',14)+'<span>'+when(model.date,{day:'numeric',month:'short'})+'</span></button>'+
    '<div class="tool-lens"><button class="global-search" aria-label="Search securities" data-action="search">'+svg('Search',16)+'<span>Search securities</span><kbd>⌘ K</kbd></button>'+
    '<span class="tool-separator" aria-hidden="true"></span><button class="icon" data-action="privacy" aria-label="'+(state.privateMode?'Show balances':'Hide balances')+'" aria-pressed="'+state.privateMode+'" title="Mask balances on screen and disable exports">'+svg(state.privateMode?'EyeOff':'Eye')+'</button>'+
    '<button class="icon appearance-trigger" data-action="appearance" aria-label="Dashboard appearance" title="Dashboard appearance">'+svg('Palette')+'<span>Appearance</span></button></div></div>';
}

export const accounts = state => tabs('scope',[['all','Combined'],['1','Stocks & other'],['2','Funds & ETFs']],state.scope);
export const pageHeader = (state,detail='') => '<header class="page-head"><div><h1>'+title(state.page)+'</h1>'+(detail?'<p>'+e(detail)+'</p>':'')+'</div>'+accounts(state)+'</header>';
const period = (actionId,selected,choices=ranges) => tabs(actionId,choices.map(r=>[r,r]),selected);

const groups = (state,rows) => '<div class="group-list">'+rows.map((row,i) => '<button class="group-row" data-action="sector" data-value="'+e(row.name)+'"><span class="group-key c'+(i%6)+'"></span><span class="group-name">'+e(row.name)+'</span><b>'+pct(row.weight,1)+'</b><span class="bar-track"><span class="c'+(i%6)+'" style="width:'+Math.min(100,(row.weight/(rows[0].weight||1))*100)+'%"></span></span></button>').join('')+'</div>';

const marketRanges = ['1D','1W','1M','3M','6M','1Y','3Y','5Y','10Y'];
const marketMonths = {'1M':1, '3M':3, '6M':6, '1Y':12, '3Y':36, '5Y':60, '10Y':120};

export function availableMarketRanges(market) {
  const points = market?.points ?? [];
  if (points.length < 2) return [];
  const first = points[0][0], last = points.at(-1)[0];
  const week = new Date(Date.parse(last+'T00:00:00Z') - 7 * 86400000).toISOString().slice(0,10);
  return marketRanges.filter(range => range === '1D' || first <= (range === '1W' ? week : monthsBefore(last,marketMonths[range])));
}

export function marketChartOptions(market) {
  return {
    currency:market?.currencySymbol ?? '', anchorStart:true,
    observationNote:() => market?.assetClass === 'Crypto' ? 'UTC daily close · USD' : '',
  };
}

const sourceLink = (url,label) => url?.startsWith('https://') ?
  '<a href="'+e(url)+'" target="_blank" rel="noopener noreferrer">'+e(label)+'</a>' : e(label);

function pulseSources(market, start, end) {
  const lastSource = market.officialCloses?.[end];
  const url = lastSource?.startsWith('https://') ? lastSource : market.sourceUrl;
  return sourceLink(url,market.source || 'Market provider')+(end ? ' · '+when(end)+' close' : '');

}

export function benchmark(state, markets) {
  const market = markets[state.benchmark] ?? {};
  const points = market.points ?? [];
  const last = points.at(-1);
  const stats = seriesChange(points,state.marketRange,1,true);
  const start = stats.first?.[0];
  const end = last?.[0];
  const currency = market.currencySymbol ?? '';
  const latest = end ? when(end)+(market.intraday ? ' intraday' : market.rateSession ? ' '+market.rateSession :
    market.assetClass === 'Crypto' ? ' UTC close' : ' close') : '';
  const firstLabel = start && market.dailyStart && start < market.dailyStart
    ? when(start,{month:'short',year:'numeric'})+' average' : when(start);
  const tiles = Object.entries(markets).map(([name,data]) => {
    const change = seriesChange(data.points ?? [],'1D').change;
    const label = name;
    return '<button data-action="benchmark" data-value="'+e(name)+'" aria-label="'+e(name)+' · one-day change '+pct(change,2,true)+'" aria-pressed="'+mark(state.benchmark,name)+'"><span>'+e(label)+'</span><b class="'+ink(change)+'">'+pct(change,2,true)+'</b></button>';
  }).join('');
  const title = e(state.benchmark);
  return '<article class="card benchmark-card">'+head('Market pulse','US markets · tiles show the latest one-session change')+
    '<div class="market-tabs" role="group" aria-label="Market instrument">'+tiles+'</div>'+
    '<div class="pulse-quote"><div><span class="pulse-instrument">'+title+'</span><div class="chart-headline"><b>'+e(currency)+num(last?.[1])+'</b><small>'+e(market.unit ?? 'index points')+'</small></div></div>'+
    '<div class="pulse-change"><strong class="'+ink(stats.change)+'">'+pct(stats.change,2,true)+'</strong><small>'+e(state.marketRange)+' change</small></div></div>'+
    '<div class="pulse-ranges">'+period('market-range',state.marketRange,availableMarketRanges(market))+'</div>'+
    '<div id="market-chart" class="chart market-chart">'+(!stats.last?empty('History unavailable for this range'):'')+'</div>'+
    '<footer class="card-foot pulse-foot"><span class="pulse-dates">'+e(start ? firstLabel+' → '+latest : latest)+'</span><span>'+pulseSources(market,start,end)+'</span></footer></article>';
}

function sectorList(state,model) {
  const rows=(model.us?.sectorRows??[]).slice(0,10);
  if (!rows.length) return empty('No sector weights available','Connect an account and refresh the market data.');
  const weight=row=>Number.isFinite(row.weight)?row.weight:row.invested_weight;
  const largest=Math.max(...rows.map(r=>weight(r)??0));
  return '<div class="group-list">'+rows.map((row,i)=>'<button class="group-row" data-action="page" data-value="sectors"><span class="group-key c'+i%6+'"></span><span class="group-name">'+e(row.sector)+'</span><b>'+pct(Number.isFinite(weight(row))?100*weight(row):null,1)+'</b><span class="bar-track"><span class="c'+i%6+'" style="width:'+(largest>0?Math.max(0,100*weight(row)/largest):0)+'%"></span></span></button>').join('')+'</div>';
}

function comparePortfolios(state,allModels) {
  const records=['1','2'].map(scope=>allModels[scope]);
  return '<article class="card compare-card">'+head('Investment groups','Current positions grouped by security type')+
    '<div class="table-scroll" tabindex="0" aria-label="Investment groups"><table><thead><tr><th>Group</th><th>Market value</th><th>Holdings</th><th>Funds & ETFs</th><th>Session change</th><th>Top 10 weight</th></tr></thead><tbody>'+
    records.map(m=>'<tr><th scope="row"><button class="plain-link" data-action="scope" data-value="'+m.scope+'">'+e(m.scopeLabel)+' '+arrow+'</button></th><td><b>'+
      valueText(state,m.total)+'</b></td><td>'+m.rows.length+'</td><td>'+pct(percent(m.fundValue,m.total),1)+'</td><td class="'+ink(m.sessionPct)+'">'+
      pct(m.sessionPct,2,true)+'</td><td>'+pct(m.top10,1)+'</td></tr>').join('')+'</tbody></table></div></article>';
}

function movers(state,model) {
  const winners=state.movers==='up';
  const rows=model.rows.filter(row=>winners?row.session>0:row.session<0)
    .sort((a,b)=>winners?b.session-a.session:a.session-b.session);
  return '<article class="card movers-card">'+head('Session contributors','Ranked by impact on portfolio value',tabs('movers',[['up','Leaders'],['down','Laggards']],state.movers))+
    '<div class="compact-rows" '+rowWindow('session-movers','Session contributors')+'>'+rows.map(row=>openButton(row,symbolMark(row)+'<span><b>'+e(shortName(row))+'</b><small>'+e(ticker(row))+'</small></span>'+
      '<span class="'+ink(row.session)+'"><b>'+valueText(state,row.session,{signed:true})+'</b><small>'+pct(row.move,2,true)+'</small></span>'+arrow,'compact-row')).join('')+'</div></article>';
}

export function overview(state,model,markets,allModels) {
  const meta=snapshotCoverage(state,model);
  const sourceStrip='<div class="overview-source-strip"><span>Positions · '+when(state.release?.custodyDate)+'</span>'+
    '<span>Fund prices · '+e(meta.navLabel)+'</span><button class="plain-link" data-action="data-issues">'+meta.carried+' carried equity marks '+arrow+'</button></div>';
  return pageHeader(state,model.us?.available ? model.scopeLabel+' · '+model.rows.length+' holdings.' : 'Connect Robinhood or import an activity report to view your holdings.')+
    valuationHero(state,model)+sourceStrip+
    '<section class="overview-grid">'+benchmark(state,markets)+largestHoldings(state,model)+'</section>'+
    dailyBriefing(state,model)+
    overviewReturns(state,model)+
    '<section class="overview-grid lower-grid">'+movers(state,model)+'<article class="card">'+head('Sector exposure','Direct holdings and fund allocations','<button class="quiet" data-action="page" data-value="sectors">Sector weights '+arrow+'</button>')+sectorList(state,model)+'</article></section>'+
    (model.scope==='all'?comparePortfolios(state,allModels):'')+
    '<section class="card overview-shortcuts">'+[['heatmaps','Grid2X2','Stock & fund heatmaps','See position size and performance together'],['holdings','Layers','Explore holdings','Search, filter, compare and export positions'],['performance','ChartLine','Review performance','See return coverage and snapshot comparisons']].map(([id,icon,label,detail])=>
      '<button data-action="page" data-value="'+id+'"><span class="shortcut-icon">'+svg(icon,20)+'</span><span><b>'+label+'</b><small>'+detail+'</small></span>'+arrow+'</button>').join('')+'</section>';
}

export const holdingFilters=(state,watch=false)=>watch?(state.watchFilters??state):state;

export function filtered(state,model,watch=false) {
  const settings=holdingFilters(state,watch);
  const overlap=settings.dataFilter==='shared'?new Set(estimateExposure(model).overlap.map(r=>r.isin)):new Set();
  const records=model.rows.filter(row=>(!watch||state.watch.has(row.isin))&&
    (settings.asset==='all'||row.asset===settings.asset)&&(settings.sector==='all'||(row.sector||'Unclassified')===settings.sector)&&
    (!settings.capFilter||(row.mcap_bucket||'Unclassified')===settings.capFilter)&&
    (!settings.fundFilter||row.navType===settings.fundFilter)&&
    (settings.peBand==='all'||(row.asset==='Equity'&&valuationBand(row)===settings.peBand))&&
    (settings.dataFilter==='all'||(settings.dataFilter==='shared'&&overlap.has(row.isin))||
      (settings.dataFilter==='with-xirr'&&Number.isFinite(row.xirr))||
      (settings.dataFilter==='no-xirr'&&!Number.isFinite(row.xirr))||
      (settings.dataFilter==='stale'&&row.asset==='Equity'&&row.positions.some(position=>position.quoteDate!==model.date))||
      (settings.dataFilter==='no-cost'&&row.costCount<row.positions.length)||
      (settings.dataFilter==='low-price'&&row.asset==='Equity'&&row.displayPrice>0&&row.displayPrice<10))&&
    matchesQuery(settings.query,[nameOf(row),row.name,ticker(row),row.isin,row.sector,row.industry]));
  const {key,dir}=settings.sort;
  return records.sort((a,b)=>{
    if(a[key]==null) return b[key]==null?0:1;
    if(b[key]==null) return -1;
    return dir*(typeof a[key]==='string'?a[key].localeCompare(b[key]):a[key]-b[key]);
  });
}
const select = (actionId, items, active, label) => '<label class="select-label"><span class="sr-only">'+e(label)+'</span><select data-action="'+actionId+'">'+items.map(([k,v])=>'<option value="'+e(k)+'" '+(active===k?'selected':'')+'>'+e(v)+'</option>').join('')+'</select></label>';
const tableHead = (cols,sort) => '<thead><tr>'+cols.map(([key,label,cls])=>'<th scope="col" class="'+cls+'" '+(sort.key===key?'aria-sort="'+(sort.dir===1?'ascending':'descending')+'"':'')+'><button data-action="sort" data-value="'+key+'">'+e(label)+(sort.key===key?'<span aria-hidden="true">'+(sort.dir===1?' ↑':' ↓')+'</span>':'')+'</button></th>').join('')+'</tr></thead>';
const metricNames={
  label:'Security', value:'Market value', displayPrice:'Price / NAV', averageBuy:'Avg buy price',
  heldUnits:'Shares / units', listedMove:'Day change', xirr:'XIRR', navMove:'NAV change',
  gainPct:'Open return', gain:'Open P&L', amountInvested:'Invested', pe:'Trailing P/E', weight:'Weight',
};
const desktopPresets=[
  ['summary','Summary',['listedMove','gainPct']],
  ['returns','Returns',['navMove','gain']],
  ['positions','Cost & units',['amountInvested','gain']],
  ['valuation','Valuation',['weight','pe']],
];
const mobileMetrics=['xirr','listedMove','gainPct','gain','amountInvested','weight','pe','navMove']
  .map(key=>[key,metricNames[key]]);
const coverageFilters=[['all','All coverage'],['with-xirr','XIRR available'],['no-xirr','XIRR unavailable'],
  ['shared','Also held through funds'],['stale','Carried equity marks'],['no-cost','Missing cost basis'],['low-price','Stocks below $10']];

export function holdingFilterSummary(state,watch) {
  const settings=holdingFilters(state,watch);
  const labels=[settings.query?'Search: '+settings.query:'',settings.asset==='Equity'?'Stocks':settings.asset==='MF/ETF'?'Funds & ETFs':'',
    settings.sector==='all'?'':settings.sector,settings.capFilter,settings.fundFilter,
    settings.peBand==='all'?'':bandLabels[settings.peBand],settings.dataFilter==='all'?'':coverageFilters.find(([key])=>key===settings.dataFilter)?.[1]].filter(Boolean);
  if(!labels.length) return '';
  return '<div class="filter-summary"><span>Filtered by</span>'+labels.map(label=>'<b>'+e(label)+'</b>').join('')+
    '<button class="quiet" data-action="clear-holding-filters">Clear filters '+svg('X',13)+'</button></div>';
}

function holdingValue(state,row,key) {
  const partial=Number.isFinite(row.averageCoverage)&&row.averageCoverage<.99999&&row.averageCost!==null;
  const partialNote=partial?' <sup title="Known-cost units only">†</sup>':'';
  const dateOptions={day:'numeric',month:'short'};
  if(key==='displayPrice'){
    const exchange=Number.isFinite(row.exchangePrice);
    const usesNav=row.navType==='Mutual fund';
    const converted=row.valuationUnitFactor>0&&row.valuationUnitFactor!==1;
    const quoteLabel=exchange?e(row.marketQuote?.exchange??'Market price')+' · '+when(row.exchangePriceDate,dateOptions):
      (usesNav?'NAV':'Valuation mark')+' · '+when(row.valuationMarkDate,dateOptions);
    const additional=exchange&&(usesNav||converted)?'<small class="quote-stamp">'+(usesNav?'NAV':'Per custody unit')+' '+cash(row.valuationMark,{compact:false,maxDigits:usesNav?4:2})+' · '+when(row.valuationMarkDate,dateOptions)+'</small>':'';
    return '<b>'+cash(row.displayPrice,{compact:false,maxDigits:usesNav||row.displayPrice<10?4:2})+'</b><small class="quote-stamp">'+quoteLabel+'</small>'+additional;
  }
  if(key==='listedMove'){
    const basis=Number.isFinite(row.exchangePrice)?'Exchange':row.navType==='Mutual fund'?'NAV':'Exchange';
    return '<span class="'+ink(row.listedMove)+'">'+pct(row.listedMove,2,true)+'</span><small class="quote-stamp">'+basis+'</small>';
  }
  if(key==='amountInvested')return '<b>'+valueText(state,row.amountInvested)+'</b>'+partialNote;
  if(key==='heldUnits'){
    const converted=row.valuationUnitFactor!==1;
    return '<b>'+(state.privateMode?'••':quantity(row.heldUnits))+'</b>'+
      (converted?'<small class="quote-stamp">'+(state.privateMode?'••':quantity(row.qty))+' custody</small>':'');
  }
  if(key==='averageBuy'){
    const precise=valueText(state,row.averageBuy,{compact:false,maxDigits:4});
    const figure=valueText(state,row.averageBuy,{compact:false,maxDigits:row.averageBuy<10||row.asset!=='Equity'?4:2});
    return '<b title="'+e(precise)+'">'+figure+'</b>'+partialNote+
      (row.valuationUnitFactor!==1?'<small class="quote-stamp">Per current share</small>':'');
  }
  if(key==='gain')return '<span class="'+ink(row.gain)+'">'+valueText(state,row.gain,{signed:true})+'</span>'+partialNote;
  if(key==='value')return '<b>'+valueText(state,row.value)+'</b><small class="quote-stamp">'+pct(row.weight,2)+' weight</small>';
  if(key==='weight')return pct(row.weight,2);
  if(key==='pe')return row.pe>0?fixed(row.pe,1)+'×':'—';
  if(key==='xirr'){
    if(!Number.isFinite(row.xirr)) return '<span class="holding-missing" aria-label="XIRR unavailable">—</span>';
    const statement=row.positions.find(position=>Number.isFinite(position.mf_xirr))?.fundStatement;
    const basis=row.asset==='Equity'?(row.inheritedBasis?'Inherited basis':'Dated lots'):
      'Dated purchases';
    const coverage=percent(row.xirrValue,row.value);
    return '<b class="'+ink(row.xirr)+'">'+pct(row.xirr,2,true)+'</b><small class="quote-stamp">'+
      basis+(coverage!=null&&coverage<99.99?' · '+pct(coverage,0)+' covered':'')+'</small>';
  }
  return '<span class="'+ink(row[key])+'">'+pct(row[key],2,true)+'</span>'+
    (key==='gainPct'&&Number.isFinite(row.gain)?'<small class="quote-stamp">'+valueText(state,row.gain,{signed:true})+partialNote+'</small>':
      key==='navMove'&&Number.isFinite(row[key])?'<small class="quote-stamp">'+when(row.valuationMarkDate,dateOptions)+'</small>':'');
}

function holdingsTotals(state,model,rows) {
  const total=rows.every(r=>Number.isFinite(r.value))?sum(rows,'value'):null;
  const covered=rows.filter(r=>Number.isFinite(r.xirr));
  const coverage=percent(sum(covered,'xirrValue'),total);
  let equityXirr=model.xirr;
  if(rows.length!==model.rows.length){
    const equityLots=rows.flatMap(row=>row.positions.filter(p=>p.lotFlows.length&&Number.isFinite(p.xirr)));
    equityXirr=annualize(equityLots.flatMap(p=>p.lotFlows),parseDate(model.date),sum(equityLots,'cur_value'));
  }
  return '<div class="holding-totals" role="group" aria-label="Filtered holdings totals">'+
    '<div><span>Holdings in view</span><strong>'+rows.length+'</strong><small>'+rows.filter(r=>r.asset==='Equity').length+' stocks · '+
      rows.filter(r=>r.asset!=='Equity').length+' funds & ETFs</small></div>'+
    '<div><span>Market value</span><strong>'+valueText(state,total)+'</strong><small>'+pct(percent(total,model.total),2)+' of portfolio</small></div>'+
    '<div><span>Open-lot XIRR</span><strong class="'+ink(equityXirr)+'">'+pct(equityXirr,2,true)+'</strong><small>Open lots with dated costs</small></div>'+
    '<div><span>XIRR coverage</span><strong>'+pct(coverage,1)+'</strong><small>By value · '+covered.length+' holdings</small></div></div>';
}

export function holdingRows(state,model,watch) {
  const settings=holdingFilters(state,watch);
  const rows=filtered(state,model,watch);
  const preset=desktopPresets.find(([key])=>key===state.holdingsPreset)??desktopPresets[0];
  const mobile=mobileMetrics.find(([key])=>key===state.mobileMetric)??mobileMetrics[0];
  const columns=[['label','Security','security-col'],['value','Market value','required-col'],
    ['displayPrice',metricNames.displayPrice,'quote-col'],['averageBuy',metricNames.averageBuy,'buy-col'],
    ['heldUnits',metricNames.heldUnits,'units-col'],...preset[2].map(key=>[key,metricNames[key],'desktop-col']),
    ['xirr','XIRR','desktop-col'],[...mobile,'mobile-col']];
  const sortKey=settings.sort.key;
  const ascending=settings.sort.dir===1;
  const sortBar='<div class="holding-compact-sort">'+select('sort',Object.entries(metricNames),sortKey,'Sort by')+
    '<button class="secondary" data-action="sort" data-value="'+e(sortKey)+'" aria-label="Reverse sort, currently '+
    (ascending?'ascending':'descending')+'">'+(ascending?'↑ Ascending':'↓ Descending')+'</button></div>';
  const body=sortBar+'<div class="table-scroll holding-table" '+rowWindow('holdings','Holdings table')+' data-visible-rows="16"><table>'+
    tableHead(columns,settings.sort)+'<tbody>'+rows.map((row,i)=>{
    const carried=row.asset==='Equity'&&row.positions.some(position=>position.quoteDate!==model.date);
    return '<tr data-row="'+e(row.isin)+'"><th scope="row" class="security-col"><div class="security-rank"><span aria-label="Rank '+(i+1)+'">'+(i+1)+'</span>'+
      openButton(row,symbolMark(row)+'<span><b title="'+e(nameOf(row))+'">'+e(shortName(row))+'</b><small>'+
      e(row.asset==='Equity'?ticker(row)+' · '+(row.sector||'Unclassified'):row.navType)+(carried?' <span class="old-quote">· carried</span>':'')+
      '</small></span>','security-cell')+'</div></th>'+
      columns.slice(1).map(([key,label,cls])=>'<td class="'+cls+'" data-label="'+e(label)+'">'+holdingValue(state,row,key)+'</td>').join('')+'</tr>';
  }).join('')+'</tbody></table></div>';
  const watched=watch&&state.watch.size;
  const noRows=watch
    ? (watched?empty('No saved securities match this view','Clear the filters or select Combined to search all saved holdings.'):'<div class="empty"><span>'+svg('Bookmark',22)+'</span><strong>No saved securities</strong><p>Open a security and choose Watch to save it here.</p><button class="secondary empty-action" data-action="search">'+svg('Search',15)+' Find a security</button></div>')
    : empty('No matching securities','Sync holdings, clear the filters or try another search.');
  return rows.length?holdingsTotals(state,model,rows)+body:noRows;
}

export function holdings(state,model,watch=false) {
  const settings=holdingFilters(state,watch);
  return pageHeader(state,watch?'Research list for the selected account.':'Search holdings by company, ticker or sector.')+
    '<article class="card table-card holdings-ledger"><div class="holding-toolbar"><div class="holding-command">'+
    searchField('holding-query',settings.query,'Filter holdings','Name, ticker or sector')+
    '<div class="holding-actions"><button class="secondary" data-action="page" data-value="compare">'+svg('ArrowUpRight',15)+' Compare</button>'+
    (watch?'<button class="secondary" data-action="watchlist-import">Import watchlist</button>'+
      '<button class="secondary" data-action="watchlist-export" '+(state.privateMode||!state.watch.size?'disabled':'')+'>Export watchlist</button>'+
      '<input type="file" id="watchlist-file" accept="application/json,.json" aria-label="Watchlist file" hidden>':'')+
    '<button class="secondary export" data-action="export" '+(state.privateMode?'disabled':'')+'>'+svg('Download',16)+' CSV</button></div></div>'+
    '<div class="holding-filter-grid"><div class="holding-asset"><span>Asset class</span>'+tabs('asset-filter',[['all','All assets'],['Equity','Stocks'],['MF/ETF','Funds & ETFs']],settings.asset)+'</div>'+
    select('sector-filter',[['all','All sectors'],...model.sector.map(g=>[g.name,g.name])],settings.sector,'Sector')+
    select('data-filter',coverageFilters,settings.dataFilter,'Coverage and holdings')+
    '<div class="holdings-preset">'+select('holding-preset',desktopPresets.map(([key,label])=>[key,label]),state.holdingsPreset,'Table columns')+'</div>'+
    '<div class="holdings-mobile-metric">'+select('mobile-metric',mobileMetrics,state.mobileMetric,'Holding metric')+'</div></div></div>'+
    '<div id="holding-filters-active">'+holdingFilterSummary(state,watch)+'</div>'+
    '<div id="holding-rows" tabindex="-1">'+holdingRows(state,model,watch)+'</div>'+
    '<footer class="card-foot holding-method"><details><summary>How to read these figures</summary>'+
    '<p>Position XIRR annualizes matched dated purchases through the latest marked value. A dash indicates insufficient records.</p>'+
    '<p>Weight uses the selected group. Open returns use recorded costs, and † identifies partial cost coverage. ETFs use exchange prices and mutual funds use reported NAVs. Average buy price divides recorded cost by shares with a known basis.</p></details></footer></article>';
}

function rankBars(state, rows, key, windowId, percentage=false) {
  const max=Math.max(1,...rows.map(r=>Math.abs(r[key])));
  if(!rows.length) return empty('No matching holdings');
  return '<div class="rank-bars" '+rowWindow(windowId,'Ranked holdings')+'>'+rows.map(row=>openButton(row,
    '<span><b>'+e(shortName(row))+(key==='off52'&&row.rangeDate?'<small class="range-date">'+
      (row.off52>0&&row.quoteDate>row.rangeDate?'New high since ':'Saved range · ')+when(row.rangeDate)+'</small>':'')+
      '</b><b class="'+ink(row[key])+'">'+(percentage?pct(row[key],2,true):valueText(state,row[key],{signed:true}))+'</b></span>'+
    '<i><i class="'+ink(row[key])+'" style="width:'+Math.abs(row[key])/max*100+'%"></i></i>','rank-bar')).join('')+'</div>';
}

const allocationColors = [
  'var(--accent)','var(--blue)','#bba475','#b989a5','#72ac99','#a0a9e1',
  '#ca9277','#92b47c','#7aa5ad','#caacbb','#98949a','#9fabbe',
];

function allocationDonut(state, model, rows, title, detail, id, controls='') {
  const ranked=rows.filter(row=>row.value>0);
  const total=sum(ranked,'value');
  let acc=0;
  const slices=ranked.map((row,i)=>{
    const weight=row.value/total*100;
    const slice={...row,weight,from:acc,to:acc+weight,color:allocationColors[i%allocationColors.length]};
    acc+=weight;
    return slice;
  });
  const gradient=slices.map(({color,from,to})=>color+' '+from+'% '+to+'%').join(',');
  return '<article class="card allocation-breakdown allocation-'+id+'">'+head(title,detail,controls)+
    (slices.length?'<div class="allocation-composition"><div class="allocation-ring" style="--allocation-slices:'+gradient+'" role="img" aria-label="'+
      e(title+' by value. '+slices.slice(0,3).map(r=>r.name+' '+pct(r.weight,1)).join(', '))+'"><div><span>'+e(id==='asset'?'Total value':'Covered value')+'</span><strong>'+
      valueText(state,total)+'</strong></div></div>'+
    '<div class="allocation-list" '+rowWindow('allocation-'+id,title+' breakdown')+'>'+slices.map(r=>
      '<button data-action="'+r.action+'" data-value="'+e(r.key??r.name)+'" class="allocation-line"><i style="--slice-color:'+r.color+'"></i>'+
      '<span><b>'+e(r.name)+'</b><small>'+(r.name==='Cash'?'Cash balance':r.count+' '+(r.count===1?'holding':'holdings'))+'</small></span>'+
      '<span><b>'+pct(r.weight,1)+'</b><small>'+valueText(state,r.value)+'</small></span>'+arrow+'</button>').join('')+'</div></div>':
    empty('No positive-value holdings in this view'))+
    (id==='asset'?'':'<footer class="card-foot"><span>'+pct(percent(total,model.total),1)+' of portfolio value</span><span>Choose a segment to view its holdings</span></footer>')+'</article>';
}

function allocationPositions(state,model) {
  const matches=model.rows.map((row,i)=>({row,rank:i+1})).filter(({row})=>
    matchesQuery(state.allocationQuery,[row.label,ticker(row),row.isin,row.sector,row.navType]));
  return '<article class="card allocation-positions">'+head('Positions by weight','Ranked by share of portfolio value')+
    '<div class="filter-bar">'+searchField('allocation-query',state.allocationQuery,'Search allocation positions','Name, ticker or sector')+'</div>'+
    (matches.length?'<div class="table-scroll" '+rowWindow('allocation-positions','Positions by weight')+'><table><thead><tr>'+
      '<th scope="col">Security</th><th scope="col">Market value</th><th scope="col">Weight</th></tr></thead><tbody>'+matches.map(({row,rank})=>
      '<tr data-row="'+e(row.isin)+'"><th scope="row"><div class="security-rank"><span>'+rank+'</span>'+
      openButton(row,'<span><b>'+e(shortName(row))+'</b><small>'+e(row.sector||row.navType)+'</small></span>','security-cell')+'</div></th>'+
      '<td>'+valueText(state,row.value)+'</td><td>'+pct(row.weight,2)+'</td></tr>').join('')+'</tbody></table></div>':empty('No matching positions'))+
    rowCount(matches.length,'positions')+'</article>';
}

function sectorContributions(state,model) {
  const rows=(model.us?.sectorRows??[]).filter(row=>row.direct>0||row.fund>0);
  if(!rows.length) return '<article class="card">'+head('Sector exposure across holdings')+
    empty('Sector exposure is unavailable','Refresh market data after syncing your holdings.')+'</article>';
  const max=Math.max(...rows.map(row=>row.direct+row.fund));
  const funds=model.us?.fundSectors??[];
  return '<article class="card">'+head('Sector exposure across holdings','Direct stock value plus your share of each fund’s underlying sector allocation')+
    '<div class="allocation-sector-legend"><span><i class="groupdot"></i>Direct stocks</span><span><i class="groupdot fundcolor"></i>Through funds</span></div>'+
    '<div class="table-scroll"><table><thead><tr>'+['Sector','Exposure','Direct stocks','Through funds','Combined'].map(h=>'<th scope="col">'+h+'</th>').join('')+
    '</tr></thead><tbody>'+rows.map(row=>{
      const direct=row.direct/max*100, indirect=row.fund/max*100;
      const contributors=funds.flatMap(fund=>fund.parts.filter(part=>part.sector===row.sector&&part.value>0)
        .map(part=>({fund,value:part.value}))).sort((a,b)=>b.value-a.value);
      const details=contributors.length?'<details class="exposure-sources"><summary>'+contributors.length+' fund contribution'+
        (contributors.length===1?'':'s')+'</summary><ul>'+contributors.map(({fund,value})=>
        '<li><span>'+sourceLink(fund.source,fund.symbol)+' · '+(fund.asof?'as of '+when(fund.asof):
          fund.observed?'retrieved '+when(fund.observed):'coverage unavailable')+'</span><b>'+valueText(state,value)+'</b></li>').join('')+'</ul></details>':'';
      return '<tr><th scope="row">'+e(row.sector)+details+'</th><td><svg viewBox="0 0 100 9" class="sectorbar" aria-hidden="true">'+
        '<rect x="0" width="'+direct+'" height="9" fill="#176b65"/><rect x="'+direct+'" width="'+indirect+'" height="9" fill="#557dad"/></svg></td>'+
        '<td>'+valueText(state,row.direct)+'</td><td>'+valueText(state,row.fund)+'</td><td>'+valueText(state,row.direct+row.fund)+'</td></tr>';
    }).join('')+'</tbody></table></div><footer class="card-foot"><span>Unclassified includes exposure without a usable sector breakdown. Fixed income and fund-held cash appear when disclosed.</span></footer></article>';
}

export function allocation(state,model) {
  const curve=[1,5,10,20,50,100].filter(n=>n<model.rows.length);
  const sector=(model.us?.sectorRows??[]).find(row=>row.sector===state.scenarioSector);
  const shock=state.scenarioShock/100;
  const affected=sector?.value ?? model.us?.invested ?? null;
  const impact=Number.isFinite(affected)?affected*shock:null;
  const top=model.rows[0];
  const shared=estimateExposure(model).overlap.sort((a,b)=>b.indirect-a.indirect);
  const sharedValue=shared.length?sum(shared,'indirect'):null;
  const assets=[
    {name:'Stocks & other',value:model.equityValue,count:model.equity.length,action:'asset',key:'Equity'},
    {name:'Mutual funds & ETFs',value:model.fundValue,count:model.funds.length,action:'asset',key:'MF/ETF'},
  ];
  if (Number.isFinite(model.us?.cash) && model.us.cash>0) assets.push({name:'Cash',value:model.us.cash,count:1,action:'page',key:'connection'});
  const equitySectors=grouped(model.equity.filter(row=>row.usAssetType==='stock'||row.sleeve==='stocks'),'sector');
  const breakdown = {
    cap:['Market capitalization','Share of equity value',model.cap,'allocation-cap'],
    funds:['Fund types','Share of fund and ETF value',model.fundTypes,'allocation-fund'],
  };
  const selected=state.allocationBy==='funds'?'funds':'cap';
  const [title,detail,groups,drill]=breakdown[selected];
  const concentration='<article class="card">'+head('Cumulative concentration','Share of portfolio value held in the largest positions')+
    '<div class="concentration-bars">'+curve.map(n=>{const weight=sum(model.rows.slice(0,n),'weight');return '<div><span>Top '+n+'</span><i><i style="width:'+weight+'%"></i></i><b>'+pct(weight,1)+'</b></div>';}).join('')+'</div></article>';
  return pageHeader(state)+
    '<div class="summary-grid">'+stat('Top 10 weight',pct(model.top10,1),model.rows.length+' distinct holdings')+
    stat('Largest position',pct(top?.weight,2),e(shortName(top)))+stat('Effective holdings',fixed(model.effective,1),'Inverse of squared portfolio weights')+
    stat('Equity P/E',fixed(model.pe,1)+'×',pct(model.peCoverage,0)+' of equity value covered')+'</div>'+
    '<div class="allocation-panels">'+allocationDonut(state,model,assets,'Asset mix','Share of total portfolio value','asset')+concentration+'</div>'+
    allocationDonut(state,model,equitySectors.map(group=>({...group,action:'sector'})),
      'Direct equity sectors','Share of directly held individual equity value','equity-sectors')+
    sectorContributions(state,model)+
    allocationDonut(state,model,groups.map(group=>({...group,action:drill})),title,detail,'segments',
      tabs('allocation-by',[['cap','Market cap'],['funds','Fund type']],selected))+
    '<article class="card scenario">'+head('Stress test','Immediate price shock on direct and fund exposures')+
      '<div class="scenario-tools">'+select('scenario-sector',[['all','Invested positions'],...(model.us?.sectorRows??[]).filter(r=>r.sector!=='Cash').map(r=>[r.sector,r.sector])],state.scenarioSector,'Sector to stress')+
      '<output id="scenario-shock" for="shock">'+pct(state.scenarioShock,0,true)+'</output></div>'+
      '<input id="shock" aria-label="Price shock in percent" type="range" min="-40" max="40" step="1" value="'+state.scenarioShock+'">'+
      '<div class="scenario-results"><div><small>Value impact</small><b id="scenario-impact" class="'+ink(impact)+'">'+valueText(state,impact,{signed:true})+'</b></div>'+
      '<div><small>Simulated value</small><b id="scenario-value">'+valueText(state,Number.isFinite(model.total)&&Number.isFinite(impact)?model.total+impact:null)+'</b></div></div>'+
      '<p class="small-note">Applies the shock to current exposure at fixed quantities.</p></article>'+
    '<div class="allocation-panels allocation-lower">'+allocationPositions(state,model)+
    (model.scope==='all'?'<article class="card overlap-card">'+head('Shared positions',shared.length+' direct holdings also identified inside funds')+
      '<div class="shared-summary"><div><span>Via funds</span><b>'+valueText(state,sharedValue)+'</b></div>'+
      '<div><span>Portfolio weight</span><b>'+pct(percent(sharedValue,model.total),1)+'</b></div></div>'+
      '<div class="compact-rows" '+rowWindow('shared-positions','Shared positions')+'>'+shared.map(item=>{const row=item.direct;return openButton(row,
        symbolMark(row)+'<span><b>'+e(shortName(row))+'</b><small>'+e(ticker(row))+'</small></span>'+
        '<span><b>'+valueText(state,item.indirect)+'</b><small>'+pct(percent(item.indirect,model.total),2)+' via funds</small></span>'+arrow,'compact-row')}).join('')+'</div>'+
      '<footer class="card-foot"><span>Ranked by indirect exposure</span>'+action('shared','Browse shared holdings','ArrowUpRight')+'</footer></article>':'')+'</div>'+exposurePanel(state,model);
}

const bandLabels = {under15:'Below 15×',between15:'15× to 30×',between30:'30× to 50×',above50:'50× and above',missing:'No positive P/E'};
function valuationBand(row) {
  if (!(row.pe>0)) return 'missing';
  if (row.pe<15) return 'under15';
  if (row.pe<30) return 'between15';
  if (row.pe<50) return 'between30';
  return 'above50';
}

function peRanks(shown,id) {
  const max=Math.max(1,...shown.map(row=>row.pe));
  return shown.length?'<div class="valuation-bars" '+rowWindow(id,'Valuation ranking')+'>'+shown.map(row=>openButton(row,
    '<span class="valuation-name" title="'+e(nameOf(row))+'">'+e(shortName(row))+'</span><span class="valuation-track"><i style="width:'+100*row.pe/max+'%"></i></span>'+
    '<b>'+fixed(row.pe,1)+'×</b>','valuation-row')).join('')+'</div>':empty('No positive P/E values in scope');
}

export function valuation(state,model) {
  const rated=model.equity.filter(row=>row.pe>0&&row.value>0);
  const missing=model.equity.filter(row=>!(row.pe>0));
  const bands=Object.entries(bandLabels).map(([key,label])=>{
    const rows=model.equity.filter(row=>valuationBand(row)===key);
    return {key,label,value:sum(rows,'value'),count:rows.length};
  }).sort((a,b)=>b.value-a.value);
  const max=Math.max(1,...bands.map(b=>b.value));
  return pageHeader(state,'Trailing price-to-earnings ratios across the selected portfolio.')+
    '<div class="summary-grid">'+stat('Covered equity P/E',fixed(model.pe,1)+'×','Aggregate market value ÷ implied earnings')+
      stat('P/E coverage',pct(model.peCoverage,1),'Share of equity market value')+
      stat('Positive P/E',rated.length,'Valued holdings with a positive ratio')+
      stat('Without positive P/E',missing.length,valueText(state,sum(missing,'value'))+' of equity value')+'</div>'+
    '<div class="two-grid valuation-grid"><article class="card">'+head('P/E bands','Market value by trailing P/E · select a band to filter holdings')+
      '<div class="valuation-bars">'+bands.map(band=>'<button class="valuation-row" data-action="pe-band" data-value="'+band.key+'"><span class="valuation-name">'+
        e(band.label)+'<small>'+band.count+' securities · '+pct(percent(band.value,model.equityValue),1)+'</small></span><span class="valuation-track"><i style="width:'+
        band.value/max*100+'%"></i></span><b>'+valueText(state,band.value)+'</b></button>').join('')+'</div></article>'+
      '<article class="card">'+head('Missing valuation data',missing.length+' equities without a positive trailing P/E',
        '<button class="quiet" data-action="pe-band" data-value="missing">View all '+arrow+'</button>')+
        (missing.length?'<div class="compact-rows" '+rowWindow('no-pe','Holdings without positive P/E')+'>'+missing.map(row=>openButton(row,symbolMark(row)+'<span><b>'+e(shortName(row))+'</b><small>'+e(row.sector||'Unclassified')+
          '</small></span><span><b>'+valueText(state,row.value)+'</b><small>'+(row.pe!=null&&row.pe<=0?'Non-positive P/E':'P/E unavailable')+'</small></span>'+arrow,'compact-row')).join('')+'</div>':empty(model.equity.length?'All equities have a positive P/E':'No equities in this group'))+
        '</article>'+
    '<article class="card">'+head('Highest P/E holdings','Highest reported positive ratios')+peRanks(rated.slice().sort((a,b)=>b.pe-a.pe),'pe-high')+'</article>'+
      '<article class="card">'+head('Lowest positive P/E holdings','Lowest reported positive ratios')+peRanks(rated.slice().sort((a,b)=>a.pe-b.pe),'pe-low')+'</article>'+
    '</div>';
}

function sessionComparison(state,model) {
  const peers=[{name:'Covered positions',chg_pct:model.sessionPct},...model.indices.map(index=>({...index,chg_pct:Number.isFinite(index.chg_pct)?index.chg_pct:index.date===model.date&&index.level>0&&index.prev_close>0?100*(index.level/index.prev_close-1):null}))];
  const sectors=model.sector.filter(g=>Number.isFinite(g.session)&&g.session!==0).slice().sort((a,b)=>Math.abs(b.session)-Math.abs(a.session)).slice(0,6);
  return '<div class="two-grid"><article class="card">'+head('Session versus benchmarks','Snapshot move · prior close to saved marks')+
    '<div class="line-list">'+peers.map((item,index)=>'<div><span>'+e(item.name)+'</span><b class="'+ink(item.chg_pct)+'">'+pct(item.chg_pct,2,true)+'</b><small>'+
      (index?'Index':'Holdings')+'</small></div>').join('')+'</div><p class="small-note">Holdings return covers positions with a prior close. Benchmark moves are shown separately.</p></article>'+
    '<article class="card">'+head('Sector contribution','Largest drivers of covered session P&L')+
    '<div class="line-list">'+sectors.map(item=>'<div><span>'+e(item.name)+'</span><b class="'+ink(item.session)+'">'+valueText(state,item.session,{signed:true})+
      '</b><small>'+fixed(percent(item.session,model.previous),2)+' pp</small></div>').join('')+'</div></article></div>';
}

export function performance(state,model) {
  const positive=model.rows.filter(row=>row.gain>0).sort((a,b)=>b.gain-a.gain);
  const negative=model.rows.filter(row=>row.gain<0).sort((a,b)=>a.gain-b.gain);
  const ranges = model.equity.filter(row=>row.live && row.wk52_low>0 && row.wk52_high>row.wk52_low && row.cmp>0 &&
    (row.valuationUnitFactor??1)===1)
    .map(row=>({...row, off52:100*(row.cmp/row.wk52_high-1)}));
  const latest=model.total;
  const observations=(model.us?.actualHistory??[]).filter(row=>Number.isFinite(row.value));
  const checkpoints=[...(observations.length?[observations[0]]:[]),...(model.us?.available?[{date:model.date,value:latest}]:[])].filter((r,i,a)=>r.date&&Number.isFinite(r.value)&&a.findIndex(x=>x.date===r.date)===i);
  const matched=model.rows.filter(r=>r.costCount>0);
  const buckets=[['Below 0%',r=>r.xirr<0],['0% to 10%',r=>r.xirr>=0&&r.xirr<10],['10% to 20%',r=>r.xirr>=10&&r.xirr<20],
    ['20% to 35%',r=>r.xirr>=20&&r.xirr<35],['35% and above',r=>r.xirr>=35]];
  const eligible=model.rows.filter(r=>r.xirr!=null);
  return pageHeader(state,'Unrealized gains, dated-lot returns and range positioning.')+
    '<div class="summary-grid">'+stat('Unrealized P&L',valueText(state,model.gain,{signed:true}),pct(model.gainPct,2,true)+' on known basis',ink(model.gain))+
    stat('Known basis',pct(percent(model.knownValue,model.total),1),matched.length+' securities with some cost basis')+
    stat('Open-lot XIRR',pct(model.xirr,1,true),pct(model.xirrCoverage,1)+' of total market value covered',ink(model.xirr))+
    stat('Session change',pct(model.sessionPct,2,true),pct(percent(model.quoteValue,model.total),1)+' of total market value covered',ink(model.sessionPct))+'</div>'+sessionComparison(state,model)+
    '<div class="two-grid"><article class="card">'+head('Largest open gains','Covered cost only')+rankBars(state,positive,'gain','open-gains')+'</article>'+
      '<article class="card">'+head('Largest open losses','Covered cost only')+rankBars(state,negative,'gain','open-losses')+'</article></div>'+
    '<div class="two-grid"><article class="card">'+head('Portfolio values','Recorded valuation points')+
    '<div class="valuation-points">'+checkpoints.map(({date,value})=>
      '<div><span>'+when(date)+'</span><b>'+valueText(state,value)+'</b>'+
      (state.privateMode?'':'<i aria-hidden="true"><i style="width:'+percent(value,Math.max(...checkpoints.map(r=>r.value),1))+'%"></i></i>')+'</div>').join('')+'</div>'+
    '<p class="small-note">History uses account values supported by the local records. Account-level returns require dated cash flows.</p></article>'+
    '<article class="card">'+head('XIRR distribution','Annualized returns on reconciled dated purchases')+
    '<div class="line-list">'+buckets.map(([label,test])=>{const rows=eligible.filter(test);return '<div><span>'+label+'</span><b>'+valueText(state,sum(rows,'xirrValue'))+'</b><small>'+rows.length+'</small></div>';}).join('')+'</div>'+
    '<p class="small-note">Trade-backed equity XIRR '+pct(model.tradeXirr,2,true)+' · '+pct(model.tradeXirrCoverage,1)+' of total value covered.</p></article></div>'+
    '<div class="two-grid"><article class="card">'+head('Near or above the 52-week high','Gap versus the saved 52-week high')+
    rankBars(state,ranges.slice().sort((a,b)=>b.off52-a.off52),'off52','near-high',true)+'</article>'+
    '<article class="card">'+head('Furthest below the 52-week high','Gap versus the saved 52-week high')+
    rankBars(state,ranges.slice().sort((a,b)=>a.off52-b.off52),'off52','below-high',true)+'</article></div>';
}

function archiveRows(headers,rows,id) {
  return '<div class="table-scroll" '+rowWindow('record-'+id,'Statement records')+'><table class="record-table"><thead><tr>'+headers.map(h=>'<th scope="col">'+e(h)+'</th>').join('')+
    '</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.join('')+'</tr>').join('')+'</tbody></table></div>';
}

const record = (value,html=e(value),search=value) => ({value,html,search});
const recordText = value => record(value);
const recordMoney = (state,value,options={}) => record(value,valueText(state,value,options),valueText(state,value,options));
const recordUnits = (state,value) => record(value,state.privateMode?'••':e(num(Number(value))),state.privateMode?'':num(Number(value)));
const recordSection = (id,title,detail,headers,rows) => ({id,title,detail,headers,rows});

export function activitySections(state,model) {
  const data=model.selected;
  if(state.activity==='trades'){
    const rows=data.flatMap(a=>a.trades.map(t=>({...t,account:a.label})))
      .filter(t=>state.tradeSide==='all'||t.bs===state.tradeSide)
      .sort((a,b)=>(parseDate(b.date)||0)-(parseDate(a.date)||0));
    return [recordSection('trades','Broker trade ledger',''+rows.length+' recorded trades',
      ['Security','Group','Date','Side','Shares','Price (USD)','Amount (USD)'],
      rows.map(r=>[recordText(r.scrip),recordText(r.account),recordText(r.date),recordText(r.bs==='B'?'Buy':'Sell'),
        recordUnits(state,r.qty),record(r.rate,cash(r.rate,{compact:false}),cash(r.rate,{compact:false})),recordMoney(state,r.value,{compact:false})]))];
  }
  if(state.activity==='tax') {
    const summary=data.flatMap(a=>['lt','st'].flatMap((k,i)=>{
      const entry=a.cg?.realized?.[k];
      if (!entry?.some(Number.isFinite)) return [];
      const [buy,sell,gain,taxable]=entry;
      return [[recordText(a.label),recordText(i?'Short-term':'Long-term'),recordMoney(state,buy),recordMoney(state,sell),recordMoney(state,gain,{signed:true}),recordMoney(state,taxable)]];
    }));
    const reported=data.filter(a=>Object.values(a.cg?.open??{}).some(Number.isFinite)).map(a=>[recordText(a.label),...['LT','ST','GRAND'].map(k=>recordMoney(state,a.cg.open[k],{signed:true}))]);
    const realized=model.realizedRecords.map(r=>[recordText(r.symbol),recordText(r.isin),recordText(r.account),record(r.date,e(when(r.date)),when(r.date)),recordMoney(state,r.basis),recordMoney(state,r.gain,{signed:true})]);
    return [
      recordSection('tax-summary','Reported realized gains','Broker-reported amounts when available',['Group','Term','Acquisition value (USD)','Sale value (USD)','Realized (USD)','Reported taxable amount (USD)'],summary),
      recordSection('open-summary','Reported open gains','Broker-reported open gains by holding period',['Group','Long-term (USD)','Short-term (USD)','Total (USD)'],reported),
      recordSection('realized','Realized gain by security','Recorded sales with reported cost basis',['Security','Ticker','Group','Sale date','Basis (USD)','Realized P&L (USD)'],realized),
    ];
  }
  if(state.activity==='actions') {
    const lookup=new Map(model.rows.map(row=>[row.isin,row]));
    const rows=data.flatMap(a=>Object.entries(a.lots).flatMap(([isin,lots])=>lots
      .filter(lot=>lot.corp&&!['T','OpeningStk','Offmarket'].includes(lot.corp)).map(lot=>({...lot,isin,account:a.label}))));
    return [recordSection('actions','Corporate actions in tax lots',rows.length+' dated local records',
      ['Security','Group','Date','Action','Units'],rows.map(r=>{
        const row=lookup.get(r.isin);
        const name=row?shortName(row):r.isin;
        return [record(name,row?openButton(row,e(name),'plain-link'):e(name)),recordText(r.account),recordText(r.date),recordText(r.corp),recordUnits(state,r.qty)];
      }))];
  }
  return [recordSection('reconciliation','Holdings reconciliation','Compare local activity records with the brokerage snapshot',
    ['Change','Security','Group','Asset','Units','Statement value (USD)'],
    data.flatMap(a=>a.archive.reconciliation.map(r=>[recordText(r.change),recordText(r.name),recordText(a.label),recordText(r.asset),
      recordUnits(state,r.qty),recordMoney(state,r.value ?? null)])))];
}

export function matchingActivityRows(state,section) {
  return section.rows.filter(row=>matchesQuery(state.recordQuery?.[section.id],row.flatMap(cell=>[cell.value,cell.search])));
}

export function activity(state,model) {
  const sections=activitySections(state,model);
  const content=sections.map(section=>{
    const rows=matchingActivityRows(state,section);
    const scope=model.scopeLabel;
    const controls='<div class="record-actions">'+(section.id==='trades'?tabs('trade-side',[['all','All'],['B','Buys'],['S','Sells']],state.tradeSide):'')+
      '<button class="secondary" data-action="export-records" data-value="'+e(section.id)+'" title="'+e('Export '+rows.length+' filtered records · '+scope)+'" '+
      (state.privateMode||!rows.length?'disabled':'')+'>'+svg('Download',16)+' Export CSV</button></div>';
    return head(section.title,e(section.detail),controls)+
      (section.rows.length>10?'<div class="filter-bar">'+searchField('record-'+section.id,state.recordQuery?.[section.id],'Search '+section.id+' records')+'</div>':'')+
      (rows.length?archiveRows(section.headers,rows.map(row=>row.map((cell,i)=>i===0?'<th scope="row">'+cell.html+'</th>':'<td>'+cell.html+'</td>')),section.id):empty('No matching records',state.activity==='tax'?'Realized gains require reported tax lots or a realized gain statement.':'Only records supplied for this scope are shown.'))+
      rowCount(rows.length,rows.length===1?'record':'records');
  }).join('');
  return pageHeader(state,'Local trade, tax-lot and reconciliation records by investment group.')+
    '<article class="card table-card activity-card"><div class="filter-bar">'+tabs('activity',[['trades','Trades'],['tax','Capital gains'],['actions','Corporate actions'],['recon','Reconciliation']],state.activity)+
    '</div>'+content+'</article>';
}

function snapshotCoverage(state,model) {
  const refreshed=model.equity.filter(row=>row.positions.every(position=>position.quoteDate===model.date));
  const dates=[...new Set(model.funds.flatMap(row=>row.positions.map(position=>position.quoteDate).filter(Boolean)))].sort();
  const navLabel=dates.length===0?'Unavailable':dates.length===1?when(dates[0],{day:'numeric',month:'short'}):
    when(dates[0],{day:'numeric',month:'short'})+' – '+when(dates.at(-1),{day:'numeric',month:'short'});
  return {refreshed:refreshed.length,refreshedValue:percent(sum(refreshed,'value'),model.equityValue),
    carried:model.equity.length-refreshed.length,navLabel,navCount:model.funds.filter(row=>row.positions.every(position=>position.quoteDate)).length};
}

export function sources(state,model,_markets,_models,history) {
  const coverage=snapshotCoverage(state,model);
  const release=state.release;
  const checks=[
    ['Position quantities','Robinhood supplies the selected account’s current shares. Activity reports can also reconstruct positions when their records cover the account history.'],
    ['Valuations','Stocks and ETFs use available US dollar prices. Mutual funds use published NAVs. The date beside each holding identifies its valuation.'],
    ['Sector weights','Direct holdings use security classifications. Fund market value is multiplied by each available sector allocation. Cash, other assets and unclassified exposures stay visible.'],
    ['Session P&L','The change compares current marks with prior closes for the same positions. The denominator is the prior value of the covered positions.'],
    ['Unrealized P&L','Computed from positions with both a current value and recorded cost. Cost coverage shows the portion represented.'],
    ['Returns','Position XIRR uses reconciled dated purchases and the current value. Account XIRR needs external cash flows and reconciled valuation. The benchmark replay uses the same dated cash movements for each alternative.'],
    ['Historical prices','Price return compares saved closes on available dates. Adjusted-close return reflects the provider’s adjustments for splits and distributions.'],
    ['Valuation ratios','Portfolio P/E divides the value of positions with positive P/E by their implied earnings. Coverage identifies how much equity value contributed.'],
    ['History and risk','Fixed-basket history reprices the current positions on earlier dates. Diagnostics calculate returns for matched observations at the selected coverage threshold.'],
    ['Market pulse','US stock indices and market indicators report dated closes. Public ETF performance is independent of your positions.'],
    ['Local storage','The local dashboard reads the selected brokerage snapshot from your computer. Balance masking hides financial amounts on screen and disables portfolio exports.'],
  ];
  return pageHeader(state,'Snapshot provenance, coverage and calculation rules.')+
    '<div class="summary-grid">'+stat('Equity quote coverage',coverage.refreshed+' / '+model.equity.length,pct(coverage.refreshedValue,2)+' by equity value')+
      stat('Fund marks',coverage.navLabel,coverage.navCount+' / '+model.funds.length+' dated fund marks')+
      stat('Cost coverage',pct(percent(model.knownValue,model.total),1),'Share of total market value')+
      stat('Dated-lot XIRR coverage',pct(model.xirrCoverage,1),'Share of total market value')+'</div>'+
    '<article class="card">'+head('Snapshot and release','Source dates in US Eastern time',
      '<div class="record-actions"><button class="quiet" data-action="data-issues">'+coverage.carried+' carried equity marks '+arrow+'</button>'+
      '<button class="secondary" data-action="offline-download" '+(state.offline||state.privateMode?'disabled':'')+'>'+svg('Download',15)+' Offline copy</button>'+'</div>')+
      '<div class="line-list"><div><span>Brokerage positions</span><b>'+when(release?.custodyDate)+'</b></div><div><span>Valuation date</span><b>'+when(model.date)+'</b></div>'+
      model.selected.map(a=>'<div><span>'+e(a.label)+'</span><b>'+e(a.meta.live.asof)+'</b><small>'+a.holdings.length+' positions</small></div>').join('')+
      (release?.id?'<div><span>'+e(state.offline?'Offline release':'Local release')+'</span><b>'+e(release.id)+'</b></div>':'')+
      (release?.research?'<div><span>Saved research</span><b>'+e(release.research.chart)+' charts · '+e(release.research.financials)+' financials · '+e(release.research.news)+' news</b></div>':'')+
      '</div></article>'+cashFlowReadiness(state,model,history)+
    '<article class="card methods-card">'+head('Methods & sources')+checks.map(([label,detail])=>'<details><summary>'+e(label)+svg('ChevronDown',16)+'</summary><p>'+e(detail)+'</p></details>').join('')+'</article>';
}

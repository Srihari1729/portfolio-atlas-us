import {setUSData, usPage, isUSPage, downloadPrivateCopy} from './us-pages.js';
import {stored,persist} from './preferences.js';
import {buildModel} from './model.js';
import {latestSession, mountSessionChart} from './latest-session.js';
import {renderChart} from './chart.js';
import {cash, empty, escape as e, nameOf, pct, shortName, svg, ticker, when} from './format.js';
import {activity, activitySections, matchingActivityRows, allocation, availableMarketRanges, benchmark, marketChartOptions, filtered, holdingFilters, holdingFilterSummary, holdingRows, holdings, nav, overview, performance, sources, symbolMark, topbar, valuation} from './views.js';
import {drawResearch,drawResearchBody,researchPoints} from './research.js';
import {buildHoldingIndex, holdingIndex, holdingIndexResults, lookup} from './holding-index.js';
import {attachAnalytics} from './attribution.js';
import {diagnostics, diagnosticWindow, renderRiskChart} from './diagnostics.js';
import {heatmaps,mountHeatmaps} from './heatmaps.js';
import {matchesQuery, rowWindow, rowCount, watchRowWindows, rowScrollPositions, restoreRowScroll} from './rows.js';
import {closingRows, historyPage, renderHistoryChart} from './history.js';
import {comparePage,mountComparison} from './comparison.js';
import {mountExposure} from './portfolio-exposure.js';
import {connectAppearance,initialAppearance} from './appearance.js';

const $ = selector => document.querySelector(selector);
const main = $('#main');
const researchDialog = $('#research');
const searchDialog = $('#search-dialog');
const appearanceDialog = $('#appearance-dialog');
const pages = {stocks:usPage,funds:usPage,sectors:usPage,benchmarks:usPage,replay:usPage,income:usPage,pulse:usPage,etfs:usPage,connection:usPage,overview,session:latestSession,history:historyPage,holdings:(s,m)=>holdings(s,m),index:holdingIndex,heatmaps,allocation,valuation,performance,diagnostics,activity,watchlist:(s,m)=>holdings(s,m,true),compare:comparePage,sources};
const embedded = document.querySelector('#atlas-data');
const fallbackPage = embedded?.dataset.start || 'heatmaps';
const releaseId=document.querySelector('meta[name=atlas-release]')?.content;
const blankFilters=()=>({query:'',asset:'all',sector:'all',peBand:'all',dataFilter:'all',capFilter:null,fundFilter:null,sort:{key:'value',dir:-1}});
const locationPage=()=>location.hash.slice(1).split('?')[0];
const routeParams=()=>new URLSearchParams(location.hash.split('?')[1]??'');
const locationScope=()=>routeParams().get('portfolio')??'all';
const locationSection=()=>locationPage()==='session' && routeParams().get('section')==='heatmap'?'heatmap':'';
let pendingSection=locationSection();
const initialPage=locationPage();
const state = {
  page:Object.hasOwn(pages,initialPage)?initialPage:fallbackPage,scope:['1','2'].includes(locationScope())?locationScope():'all',
  ...initialAppearance(stored),privateMode:stored('private',false),watch:new Set(stored('watch',[])),
  benchmark:'S&P 500',marketRange:'1Y',movers:'up',sessionSort:'impact',sessionRange:'1M',...blankFilters(),watchFilters:blankFilters(),holdingsPreset:'summary',mobileMetric:'xirr',
  indexPage:1,
  riskRange:'1',riskBenchmark:'S&P 500',riskHurdle:6,riskCoverage:95,riskChart:'growth',recordQuery:{},
  indexQuery:'',indexAsset:'all',indexLetter:'all',
  historyRange:'all',historyCalendar:'sessions',historyDate:null,historyActivity:'all',
  activity:'trades',tradeSide:'all',allocationBy:'sector',allocationQuery:'',scenarioSector:'all',scenarioShock:-10,menu:false,
};
let models, markets={}, diagnosticsMarkets={}, historyData, session;
let historyTask,fundTask,marketSessionTask;
let savedCharts=new Set();
const chartReads=new Map();
const requests=new Map();
const shellMarkup=new WeakMap();
let chartCleanup=()=>{}, researchCleanup=()=>{};
let pageRowsCleanup=()=>{}, researchRowsCleanup=()=>{}, searchRowsCleanup=()=>{};
let researchReturn, searchReturn, toastTimer;
const memory=new Map();

async function get(url,{refresh=false}={}) {
  if(embedded) {
    // The app starts as soon as the core data is parsed. On a deep link, the
    // HTML parser may still be reading the deferred session or research blocks.
    const id='atlas:'+url;
    if(!document.getElementById(id) && document.readyState==='loading')
      await new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true}));
    const block=document.getElementById(id);
    if(!block) return {error:'No saved research in this offline file.',offline:true};
    const encoded=block.textContent;
    const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(encoded):Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    const data=await new Response(stream).json();
    if(url.startsWith('/api/research/')) data.offline=true;
    return data;
  }
  const pinned=new URL(url,location.origin);
  if(releaseId) pinned.searchParams.set('release',releaseId);
  if(refresh) pinned.searchParams.set('refresh','1');
  const key=pinned.href;
  if(requests.has(key)) return requests.get(key);
  const request=(async()=>{
    const headers={'X-Atlas-Session':sessionStorage.getItem('atlas-session')||'', 'X-Atlas-Account':document.documentElement.dataset.account};
    const response=await fetch(pinned,{headers,signal:AbortSignal.timeout(url.startsWith('/api/research/')?70000:60000)});
    if(response.status===409) location.reload();
    if(!response.ok) throw new Error('Local API returned '+response.status);
    return response.json();
  })();
  requests.set(key,request);
  try{return await request;}
  finally{requests.delete(key);}
}

function getHistory() {
  return historyTask??=(async()=>{
    try{
      const data=await get('/api/history');
      if(data.asof!==state.closeDate) throw new Error('History and snapshot use different closes');
      historyData=data;
      state.historyStatus='ready';
    }catch{
      state.historyStatus='unavailable';
    }
    if(['history','diagnostics','sources'].includes(state.page) || (state.page==='session' && state.marketSessionStatus!=='loading')) render();
  })();
}

function getFundHoldings() {
  return fundTask??=(async()=>{
    const data=await Promise.allSettled([get('/api/etfs'),get('/data/fund-holdings.json')]);
    const holdings=Object.assign({},...data.filter(item=>item.status==='fulfilled').map(item=>item.value));
    for(const model of Object.values(models)){
      model.fundHoldings=holdings;
      model.fundHoldingsStatus=data.every(item=>item.status==='fulfilled')?'ready':'partial';
    }
    if(['allocation','compare'].includes(state.page)) render();
    if(session?.tab==='composition') renderResearch();
  })();
}

function getSessionMarket() {
  return marketSessionTask??=(async()=>{
    try {
      const market=await get('/api/session-market');
      if(market.date!==state.closeDate) throw new Error('Market session and snapshot use different closes');
      for(const model of Object.values(models)) model.marketSession=market;
      state.marketSessionStatus='ready';
    } catch {
      state.marketSessionStatus='unavailable';
    }
    if(state.page==='session') render();
  })();
}

function loadPageData() {
  if(state.page==='session') getSessionMarket();
  if(['history','diagnostics','sources','session'].includes(state.page)) getHistory();
  if(['allocation','compare','holdings','watchlist'].includes(state.page)) getFundHoldings();
}

function entryState() {
  return {atlas:{page:state.page,scope:state.scope,holdings:Object.fromEntries(Object.keys(blankFilters()).map(key=>[key,state[key]])),watchlist:{...state.watchFilters}}};
}

function writeLocation(method='replaceState') {
  const params=new URLSearchParams();
  if(state.scope!=='all') params.set('portfolio',state.scope);
  if(state.page==='session' && locationSection()) params.set('section',locationSection());
  const hash='#'+state.page+(params.size?'?'+params:'');
  try{history[method](entryState(),'',hash);}
  catch{if(method==='pushState') location.hash=hash;}
}

function restoreLocationFilters(entry) {
  if(entry?.holdings) Object.assign(state,entry.holdings);
  if(entry?.watchlist) Object.assign(state.watchFilters,entry.watchlist);
}

restoreLocationFilters(history.state?.atlas);

function searchSelection(input) {
  return input?.id?[input.id,input.selectionStart,input.selectionEnd,input.selectionDirection]:null;
}

function restoreSearch(saved) {
  if(!saved) return;
  const [id,start,end,direction]=saved;
  const field=document.getElementById(id);
  field?.focus({preventScroll:true});
  if(start!==null&&end!==null) field?.setSelectionRange(start,end,direction);
}

function syncMarkup(element,markup) {
  if(shellMarkup.get(element)===markup) return;
  element.innerHTML=markup;
  shellMarkup.set(element,markup);
}

function chartPoints(label,extended=false) {
  const model=models[state.scope];
  const benchmark=markets[label];
  return (extended?(benchmark?.extendedPoints??benchmark?.points??[]):(benchmark?.points??[])).filter(p=>p[0]<model.date||p[0]===model.date&&model.selected.every(a=>a.meta.live.market==='closed'));
}

// Market Pulse follows each instrument's most recent completed session independently of account imports.
function pulseMarkets() {
  return markets;
}

function ensureMarketRange(market) {
  const ranges=availableMarketRanges(market);
  if(!ranges.includes(state.marketRange) && ranges.length) state.marketRange=ranges.at(-1);
}

function mountMarketChart(market) {
  const host=$('#market-chart');
  if(!host) return ()=>{};
  return renderChart(host,{
    points:market?.points ?? [],range:state.marketRange,name:state.benchmark,
    ...marketChartOptions(market),
    measureKey:['market',state.scope,state.benchmark,state.marketRange],measureId:'market-measure',
  });
}

function updateMarket(action,value) {
  const card=main.querySelector('.benchmark-card');
  if(!card) return;
  if(action==='benchmark') state.benchmark=value;
  else state.marketRange=value;
  const shown=pulseMarkets(models[state.scope]);
  const market=shown[state.benchmark];
  ensureMarketRange(market);
  chartCleanup();
  card.outerHTML=benchmark(state,shown);
  chartCleanup=mountMarketChart(market);
  main.querySelector('.benchmark-card [data-action="'+action+'"][data-value="'+CSS.escape(value)+'"]')?.focus({preventScroll:true});
}

const scrollOrigin = $('#scroll-origin');
const scrollEdge = new IntersectionObserver(([entry])=>{
  $('#topbar').classList.toggle('over-content',!entry.isIntersecting);
});
scrollEdge.observe(scrollOrigin);

const compactNavigation = matchMedia('(max-width: 820px)');

function syncDrawer() {
  const open = state.menu && compactNavigation.matches;
  const sidebar = $('#sidebar');
  sidebar.classList.toggle('mobile-open',open);
  sidebar.inert = compactNavigation.matches && !open;
  if(open) {
    sidebar.setAttribute('role','dialog');
    sidebar.setAttribute('aria-modal','true');
  } else {
    sidebar.removeAttribute('role');
    sidebar.removeAttribute('aria-modal');
  }
  $('.workspace').inert = open;
  $('.skip').inert = open;
  $('#nav-scrim').hidden = !open;
  $('[data-action=menu]')?.setAttribute('aria-expanded',String(open));
}

function setDrawer(open) {
  state.menu = open && compactNavigation.matches;
  syncDrawer();
  const target = state.menu ? $('#sidebar [aria-current=page]') : $('[data-action=menu]');
  target?.focus({preventScroll:true});
}

$('#nav-scrim').addEventListener('click',()=>setDrawer(false));
compactNavigation.addEventListener('change',()=>{
  const hadDrawerFocus = $('#sidebar').contains(document.activeElement);
  state.menu = false;
  syncDrawer();
  if(hadDrawerFocus && compactNavigation.matches) $('[data-action=menu]')?.focus();
});

function render({preserveRows=true}={}) {
  chartCleanup();
  pageRowsCleanup();
  const rowScroll=preserveRows?rowScrollPositions(main):new Map();
  const model=models[state.scope];
  const active=document.activeElement?.closest('button[data-action]');
  const focus=active ? [active.dataset.action,active.dataset.value,active.className] : null;
  const activeSelect=document.activeElement?.matches('select[data-action]')?document.activeElement.dataset.action:null;
  const editing=document.activeElement?.matches('input[type=search]')?document.activeElement:null;
  const editingFocus=searchSelection(editing);
  const risk = state.page==='diagnostics' ? diagnosticWindow(historyData,markets[state.riskBenchmark],state.scope,state.riskRange,state.riskHurdle,state.riskCoverage) : null;
  syncMarkup($('#sidebar'),nav(state,model));
  syncMarkup($('#topbar'),topbar(state,model));
  syncDrawer();
  const shownMarkets=['overview','pulse'].includes(state.page) ? pulseMarkets(model) : markets;
  const activeMarket=shownMarkets[state.benchmark];
  if(['overview','pulse'].includes(state.page)) ensureMarketRange(activeMarket);
  if(state.page==='index') model.holdingIndex??=buildHoldingIndex(model);
  const waiting=['history','diagnostics'].includes(state.page)&&state.historyStatus==='loading';
  main.innerHTML=state.page==='session' && state.marketSessionStatus==='loading'?'<div class="loading" role="status">Opening the market session…</div>':waiting?'<div class="loading" role="status">Loading saved closing history…</div>':
    state.page==='history' ? historyPage(state,model,historyData) :
    state.page==='diagnostics' ? diagnostics(state,model,diagnosticsMarkets,risk) : pages[state.page](state,model,shownMarkets,models,historyData);
  document.title=(document.querySelector('main h1')?.textContent||'Portfolio Atlas')+' · Glass III US';
  if(state.page==='pulse')main.querySelector('.us-page .page-head')?.insertAdjacentHTML('afterend',benchmark(state,shownMarkets));
  if(!model.rows.length && !isUSPage(state.page) && !state.offline && !models.all.rows.length) {
    const intro=document.createElement('div');
    intro.className='setup-strip';
    intro.innerHTML='<span>Connect your brokerage account or import its activity to populate this workspace.</span><button class="secondary" data-action="page" data-value="connection">Set up portfolio</button>';
    const head=main.querySelector('.page-head');
    if(head)head.after(intro);else main.prepend(intro);
  }
  if(state.page==='session' && state.marketSessionStatus!=='loading') chartCleanup=mountSessionChart(main,state,model,markets,historyData);
  if(state.page==='heatmaps') chartCleanup=mountHeatmaps(main,state,model,models)??(()=>{});
  if(state.page==='allocation') mountExposure(main,state,model);
  if(state.page==='compare') chartCleanup=mountComparison(main,state,model,isin=>get('/api/research/'+isin+'/chart'))??(()=>{});
  if(risk&&$('#risk-chart')) chartCleanup=renderRiskChart($('#risk-chart'),risk,state.riskChart,state.riskBenchmark);
  if(['overview','pulse'].includes(state.page)) chartCleanup=mountMarketChart(activeMarket);
  if(state.page==='history' && $('#portfolio-chart')) chartCleanup=renderHistoryChart($('#portfolio-chart'),state,historyData,model.scope,(date,showDetails)=>{
    state.historyDate=date;
    render();
    if(showDetails) focusHistoryDetails();
    else $('#portfolio-chart canvas')?.focus({preventScroll:true});
  });
  if(pendingSection && state.page==='session' && state.marketSessionStatus==='ready') {
    const selector='#session-'+pendingSection;
    pendingSection='';
    requestAnimationFrame(()=>main.querySelector(selector)?.scrollIntoView({block:'start',behavior:'instant'}));
  }
  pageRowsCleanup=watchRowWindows(main);
  restoreRowScroll(main,rowScroll);
  restoreSearch(editingFocus);
  if(activeSelect) main.querySelector('select[data-action="'+activeSelect+'"]')?.focus({preventScroll:true});
  if(focus){
    const buttons=[...document.querySelectorAll('button[data-action]')].filter(el=>el.dataset.action===focus[0]&&!el.disabled);
    const target=buttons.find(el=>el.dataset.value===focus[1]&&el.className===focus[2])??
      buttons.find(el=>el.getAttribute('aria-current')==='page');
    target?.focus({preventScroll:true});
  }
}

function focusHistoryDetails() {
  const detail=$('#history-detail');
  detail?.focus({preventScroll:true});
  detail?.scrollIntoView({block:'start'});
}

function navigate(page) {
  if(!Object.hasOwn(pages,page)) return;
  const changed=state.page!==page;
  state.page=page;
  state.menu=false;
  writeLocation(changed?'pushState':'replaceState');
  render({preserveRows:false});
  loadPageData();
  window.scrollTo({top:0,behavior:'instant'});
  main.focus({preventScroll:true});
}

function filters(watch=false) {
  Object.assign(holdingFilters(state,watch),blankFilters());
}

function holdingUpdate(update,{resultsOnly=false}={}) {
  const watch=state.page==='watchlist';
  const current=holdingFilters(state,watch);
  Object.assign(current,update);
  writeLocation();
  if(!resultsOnly){render({preserveRows:false});return;}
  const model=models[state.scope];
  pageRowsCleanup();
  $('#holding-rows').innerHTML=holdingRows(state,model,watch);
  $('#holding-filters-active').innerHTML=holdingFilterSummary(state,watch);
  pageRowsCleanup=watchRowWindows(main);
}
function notify(text) {
  const toast=$('#toast');
  toast.textContent=text;toast.classList.add('show');
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.classList.remove('show'),2200);
}

const showAppearance = connectAppearance(appearanceDialog,state,persist,() => {
  if (!models) return;
  if (main.querySelector('canvas')) render();
  if (researchDialog.open && researchDialog.querySelector('canvas')) renderResearch();
});

function showSearch() {
  searchReturn=document.activeElement;
  $('#search-content').innerHTML='<header>'+svg('Search',20)+'<input id="global-query" type="search" aria-label="Find a security" placeholder="Company or ticker"><button class="icon" data-action="close-search" aria-label="Close search">'+svg('X',17)+'</button></header><div id="global-results"></div><footer class="search-index-link"><button class="quiet" data-action="open-index">Open holdings index '+svg('ArrowRight',14)+'</button></footer>';
  searchDialog.showModal();

  searchResults('');
  $('#global-query').focus();
}
function searchResults(value) {
  const model=models[state.scope];
  const q=value.trim();
  const rows=q?lookup(model.holdingIndex??=buildHoldingIndex(model),q):model.rows;
  searchRowsCleanup();
  const results=$('#global-results');
  const shown=rows.slice(0,36);
  results.innerHTML=rows.length?'<div class="search-caption">'+(q?'Matches':'Holdings by market value')+'</div><div class="search-results-window" '+rowWindow('global','Security search results')+'>'+shown.map(r=>
    '<button data-security="'+e(r.isin)+'" class="search-result">'+symbolMark(r)+'<span><b>'+e(shortName(r))+'</b><small>'+e(r.asset==='Equity'?ticker(r)+' · '+(r.sector||'Unclassified'):r.navType)+'</small></span>'+svg('ArrowUpRight',16)+'</button>').join('')+'</div>'+
    rowCount(shown.length,shown.length<rows.length?'shown of '+rows.length+' securities':'securities'):empty('No matching holdings in this scope');
  searchRowsCleanup=watchRowWindows(results);
}
searchDialog.addEventListener('close',()=>{
  searchRowsCleanup();
  $('#search-content').replaceChildren();
  if(!researchDialog.open && document.activeElement?.id!=='index-query' && searchReturn?.isConnected) searchReturn.focus();
});

function readChart(isin) {
  const key=isin+':chart';
  if(memory.has(key)) return Promise.resolve(memory.get(key));
  if(!chartReads.has(isin)){
    const task=get('/api/research/'+isin+'/chart').then(data=>{
      if(!data.error){
        memory.set(key,data);
        if(memory.size>64) memory.delete(memory.keys().next().value);
      }
      return data;
    }).finally(()=>chartReads.delete(isin));
    chartReads.set(isin,task);
  }
  return chartReads.get(isin);
}

// Retrieve only a release's saved chart when the user points to a holding.
// A click or touch on the same security reuses that read.
function warmChart(event) {
  const row=event.target.closest?.('[data-security],[data-row]');
  if(!row || row.contains(event.relatedTarget)) return;
  const isin=row.dataset.security || row.dataset.row;
  if(savedCharts.has(isin)) readChart(isin).catch(()=>{});
}
document.addEventListener('pointerover',warmChart,{passive:true});
document.addEventListener('focusin',warmChart);
function openResearch(isin,from) {
  const model=models[state.scope];
  const row=model.rows.find(r=>r.isin===isin);
  if(!row) return;
  if(searchDialog.open) {researchReturn=searchReturn;searchDialog.close();}
  else researchReturn=from;
  session={row,model,tab:'chart',range:'1Y',priceMode:'close',financialView:'ratios',newsFilter:'all',fundQuery:'',subQueries:{},benchmarkPoints:chartPoints('S&P 500',true),data:{}};
  const current=session;
  let presented=false;
  const show=()=>{
    presented=true;
    renderResearch({preserveRows:false,opening:true});
    researchDialog.scrollTop=0;
  };
  const cached=memory.get(isin+':chart');
  if(cached) {
    current.data.chart=cached;
    show();
    return;
  }
  // A local shard often decodes before the next paint. Avoid building a loading
  // view only to replace it within that same frame. Slower reads show the shell.
  const openingFrame=requestAnimationFrame(()=>{if(session===current) show();});
  readChart(isin).catch(()=>({error:'The saved price history could not be opened.'})).then(data=>{
    cancelAnimationFrame(openingFrame);
    if(session!==current) return;
    current.data.chart=data;
    if(!presented) show();
    else if(researchDialog.open && current.tab==='chart') renderResearch({bodyOnly:true});
  });
}

function renderResearch({preserveRows=true,bodyOnly=false,opening=false}={}) {
  if(!session || (!researchDialog.open && !opening)) return;
  researchCleanup();
  const active=document.activeElement?.closest('#research button[data-action]');
  const input=searchSelection(document.activeElement?.closest('#research input[type=search]'));
  const focus=active?[active.dataset.action,active.dataset.value]:null;
  const container=$('#research-content');
  const scroll=researchDialog.scrollTop;
  const rowScroll=preserveRows?rowScrollPositions(container):new Map();
  researchRowsCleanup();
  const body=bodyOnly && container.querySelector('#research-body');
  if(body) body.innerHTML=drawResearchBody(state,session.row,session);
  else container.innerHTML=drawResearch(state,session.row,session);
  if(!researchDialog.open) researchDialog.showModal();
  researchRowsCleanup=watchRowWindows(container);
  restoreRowScroll(container,rowScroll);
  researchDialog.scrollTop=scroll;
  restoreSearch(input);
  if(focus && !active?.isConnected) [...container.querySelectorAll('button[data-action]')].find(el=>el.dataset.action===focus[0]&&el.dataset.value===focus[1])?.focus({preventScroll:true});
  const plot=$('#security-chart'), data=session.data.chart;
  if(plot&&data?.points?.length) researchCleanup=renderChart(plot,{
    points:researchPoints(session),range:session.range,discontinuity:[
      ...(session.row.returnBreaks??[]),...(Array.isArray(data.discontinuity?.[0])?data.discontinuity:data.discontinuity?[data.discontinuity]:[]),
    ],field:session.priceMode==='adjusted'?2:1,
    mode:session.priceMode==='compare'?'return':'level',
    comparison:session.priceMode==='compare'?session.benchmarkPoints:[],
    currency:'$',name:nameOf(session.row),volume:session.row.asset==='Equity',
    measureKey:['security',state.scope,session.row.isin,session.priceMode,session.range], measureId:'security-measure',
  });
}

async function loadResearch(kind,force=false) {
  if(!session||kind==='position') return;
  if(kind==='composition'){getFundHoldings();return;}
  const current=session;
  const id=current.row.isin+':'+kind;
  const cached=memory.get(id);
  if(force) {
    delete current.data[kind];
    renderResearch();
  }
  if(current.data[kind] && !force) return;
  if(cached && !force) {
    current.data[kind]=cached;
    renderResearch({bodyOnly:true});
    return;
  }
  try {
    const data=kind==='chart' && !force ? await readChart(current.row.isin) : await get('/api/research/'+current.row.isin+'/'+kind,{refresh:force});
    current.data[kind]=data;
    if(!data.error && (kind!=='chart' || force)) memory.set(id,data);
  } catch {
    current.data[kind]={error:'The local research endpoint did not respond.'};
  }
  if(session===current && current.tab===kind) renderResearch({bodyOnly:true});
}

researchDialog.addEventListener('close',()=>{
  researchCleanup();researchRowsCleanup();session=null;$('#research-content').replaceChildren();
  if(researchReturn?.isConnected) researchReturn.focus({preventScroll:true});
  else main.focus({preventScroll:true});
});

function download(file,contents,type) {
  const url=URL.createObjectURL(new Blob([contents],{type}));
  const a=document.createElement('a');
  a.href=url;a.download=file;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}

function exportCSV(file,headers,rows) {
  const cell=value=>{
    const text=String(value??'');
    const escaped=typeof value==='string'&&/^[=+\-@\t\r]/.test(text)?"'"+text:text;
    return '"'+escaped.replaceAll('"','""')+'"';
  };
  const csv='\uFEFF'+[headers,...rows].map(row=>row.map(cell).join(',')).join('\r\n');
  download(file,csv,'text/csv;charset=utf-8');
  notify('CSV exported');
}

async function importWatchlist(input) {
  const file=input.files?.[0];
  if(!file) return;
  try{
    if(file.size>262144) throw new Error('File is too large');
    const data=JSON.parse(await file.text());
    if(data.version!==1||!Array.isArray(data.securities)||!data.securities.every(isin=>typeof isin==='string'&&/^[A-Z0-9][A-Z0-9.\-]{0,15}$/.test(isin))){
      throw new Error('Invalid watchlist file');
    }
    const holdings=new Set(models.all.rows.map(row=>row.isin));
    const oldSize=state.watch.size;
    for(const isin of data.securities) if(holdings.has(isin)) state.watch.add(isin);
    persist('watch',[...state.watch]);
    render();
    notify((state.watch.size-oldSize)+' saved holdings added');
  }catch{
    notify('Could not read a Portfolio Atlas watchlist file');
  }finally{
    input.value='';
  }
}

const holdingsExport=(model)=>{
  const fields=[
    ['isin','Security ID'],['label','Security'],['symbol','Ticker'],['asset','Asset'],['sector','Sector'],['qty','Units'],
    ['displayPrice','CMP / NAV USD'],['displayPriceDate','CMP / NAV date'],['heldUnits','Shares / fund units on quoted basis'],
    ['averageBuy','Average buy price per current share or fund unit USD'],['exchangePrice','Raw exchange quote USD'],['exchangePriceDate','Exchange quote date'],['exchangeMove','Exchange quote move %'],
    ['valuationMark','Valuation mark USD'],['valuationMarkDate','Valuation mark date'],['valuationBasis','Valuation basis'],
    ['valuationUnitFactor','Current units per custody unit'],['equivalentUnits','Equivalent current units'],
    ['averageCost','Average recorded cost per custody unit with known cost USD'],['amountInvested','Amount invested in known-cost open units USD'],['value','Market value USD'],['weight','Weight %'],
    ['gain','Unrealized USD'],['gainPct','Open return %'],['xirr','Lot-based or reported XIRR %'],['tradeXirr','Trade-backed XIRR %'],
    ['move','Covered session move %'],['navMove','NAV change %'],['pe','Trailing P/E'],['costCount','Positions with cost'],
    ['peDate','P/E observation date'],['marketCapDate','Market capitalization date'],['rangeDate','52-week range date'],
    ['fundamentalsDate','Prior fundamentals date'],
  ];
  exportCSV('portfolio-atlas-'+state.scope+'-'+model.date+'.csv',fields.map(f=>f[1]),
    filtered(state,model,state.page==='watchlist').map(r=>fields.map(f=>r[f[0]])));
};
function recordsExport(model,id) {
  const section=activitySections(state,model).find(item=>item.id===id);
  if (!section) return;
  const rows=matchingActivityRows(state,section);
  if (!rows.length) return;
  exportCSV('atlas-'+section.id+'-'+model.scope+'.csv',section.headers,rows.map(row=>row.map(cell=>cell.value)));
}

const handlers={
  'offline-download':downloadPrivateCopy,page:navigate,allocation:()=>navigate('allocation'),valuation:()=>navigate('valuation'),search:showSearch,
  appearance:showAppearance,'close-appearance':()=>appearanceDialog.close(),
  'close-search':()=>searchDialog.close(),
  'open-index':()=>{
    state.indexQuery=$('#global-query')?.value??'';
    state.indexLetter='all';
    state.indexAsset='all';
    state.indexPage=1;

    searchDialog.close();
    navigate('index');
    $('#index-query').focus();
  },
  'index-asset':value=>{state.indexAsset=value;state.indexLetter='all';state.indexPage=1;render({preserveRows:false});},
  'index-letter':value=>{state.indexLetter=value;state.indexPage=1;render({preserveRows:false});},
  'index-page':value=>{state.indexPage=Number(value);render({preserveRows:false});$('#index-results')?.focus({preventScroll:true});},

  'close-research':()=>researchDialog.close(),
  menu:()=>setDrawer(!state.menu),
  'close-menu':()=>setDrawer(false),
  'data-issues':()=>{filters();state.asset='Equity';state.dataFilter='stale';navigate('holdings');},
  privacy:()=>{state.privateMode=!state.privateMode;persist('private',state.privateMode);render();notify(state.privateMode?'Balances hidden':'Balances visible');},
  scope:value=>{
    if(value===state.scope||!models[value]) return;
    state.scope=value;
    for(const current of [state,state.watchFilters]){
      Object.assign(current,{capFilter:null,fundFilter:null,sector:'all'});
      if(value!=='all'&&current.dataFilter==='shared') current.dataFilter='all';
    }
    Object.assign(state,{indexLetter:'all',indexPage:1,historyDate:null,scenarioSector:'all'});
    writeLocation('pushState');
    render({preserveRows:false});
  },
  benchmark:value=>updateMarket('benchmark',value),
  'market-range':value=>updateMarket('market-range',value),
  'history-range':value=>{
    state.historyRange=value;

    state.historyDate=value==='ledger'?historyData.scopes[state.scope].events.findLast(row=>row.kind==='buy'||row.kind==='sell')?.date:null;
    render();
  },
  'history-calendar':value=>{state.historyCalendar=value;render({preserveRows:false});},
  'history-activity':value=>{state.historyActivity=value;render({preserveRows:false});},
  'history-detail':focusHistoryDetails,
  'history-inspect':value=>{
    const fromLedger=document.activeElement?.closest('.history-close');
    state.historyDate=value;render();
    if(fromLedger) {
      $('.history-inspector')?.focus({preventScroll:true});
      $('.history-inspector')?.scrollIntoView({block:'nearest'});
    }
  },
  'history-export':()=>{
    if(state.privateMode) return;
    const points=historyData.scopes[state.scope].points;
    const previous=new Map(points.slice(1).map((p,i)=>[p.date,points[i].value]));
    const query=state.recordQuery['history-closes']??'';
    const rows=closingRows(historyData,state.scope,state.historyCalendar).filter(p=>matchesQuery(query,[p.date,when(p.date)])).map(p=>[
      p.date,p.value,previous.has(p.date)?Number((p.value-previous.get(p.date)).toFixed(2)):'',p.equity,p.funds,p.coverage,p.missing,p.fallback,
    ]);
    exportCSV('portfolio-atlas-closes-'+state.scope+'-'+historyData.asof+'.csv',
      ['Trading date (New York)','Estimated close (USD)','Change from previous close (USD)','Equity (USD)','Funds and ETFs (USD)',
        'Price coverage (%)','Positions without market price','Custody fallback (USD)'],rows);
  },
  'session-sort':value=>{state.sessionSort=value;render();},
  'session-range':value=>{state.sessionRange=value;render();},
  'session-jump':value=>{
    const section=document.getElementById('session-'+value);
    const select=main.querySelector('.ss-mobile-jump select');
    if(select) select.value='';
    section?.focus({preventScroll:true});
    section?.scrollIntoView({block:'start'});
  },
  movers:value=>{state.movers=value;render();},
  shared:()=>{filters();state.dataFilter='shared';navigate('holdings');},
  asset:value=>{filters();state.asset=value;navigate('holdings');},
  sector:value=>{filters();state.sector=value;state.asset='Equity';navigate('holdings');},
  'asset-filter':value=>holdingUpdate({asset:value,sector:'all',capFilter:null,fundFilter:null,...(value==='MF/ETF'?{peBand:'all'}:{})}),
  'pe-band':value=>{filters();state.asset='Equity';state.peBand=value;navigate('holdings');},
  'clear-pe-band':()=>holdingUpdate({peBand:'all'}),
  'sector-filter':value=>holdingUpdate({sector:value}),
  'data-filter':value=>holdingUpdate({dataFilter:value}),
  'clear-holding-filters':()=>holdingUpdate(blankFilters()),
  'holding-preset':value=>{state.holdingsPreset=value;render({preserveRows:false});},
  'mobile-metric':value=>{state.mobileMetric=value;render({preserveRows:true});},
  sort:value=>{
    const current=holdingFilters(state,state.page==='watchlist').sort;
    holdingUpdate({sort:{key:value,dir:current.key===value?-current.dir:value==='label'?1:-1}});
  },

  'risk-range':value=>{state.riskRange=value;render();},
  'risk-benchmark':value=>{state.riskBenchmark=value;render();},
  'risk-hurdle':value=>{state.riskHurdle=Number(value);render();},
  'risk-coverage':value=>{state.riskCoverage=Number(value);render();},
  'risk-chart':value=>{state.riskChart=value;render();},
  'risk-export':()=>{
    if(state.privateMode)return;
    const metrics=diagnosticWindow(historyData,markets[state.riskBenchmark],state.scope,state.riskRange,state.riskHurdle,state.riskCoverage);
    if(!metrics)return;
    exportCSV('atlas-diagnostics-'+state.scope+'-'+metrics.last+'.csv',
      ['Date','Estimated closing value USD',state.riskBenchmark+(markets[state.riskBenchmark]?.unit?' bullion rate':' price index'),'Matched price coverage %','Basket growth of 100',
       'Benchmark growth of 100','Basket drawdown %','Benchmark drawdown %','Basket interval return %','Benchmark interval return %','Maximum carried NAV exposure %','Minimum eligible holdings','Corporate actions'],
      metrics.combined.map((p,i)=>[p.date,p.value,p.close,p.coverage,p.growth,p.peerGrowth,p.drawdown,p.peerDrawdown,
        i?100*metrics.portfolio[i-1]:null,i?100*metrics.index[i-1]:null,p.carried,p.count,p.actions?.join(', ')]));
  },
  activity:value=>{state.activity=value;render();},
  'trade-side':value=>{state.tradeSide=value;render({preserveRows:false});},

  'allocation-by':value=>{state.allocationBy=value;render({preserveRows:false});},
  'allocation-cap':value=>{filters();state.asset='Equity';state.capFilter=value;navigate('holdings');},
  'allocation-fund':value=>{filters();state.asset='MF/ETF';state.fundFilter=value;navigate('holdings');},
  'clear-allocation-filter':()=>holdingUpdate({capFilter:null,fundFilter:null}),
  'scenario-sector':value=>{state.scenarioSector=value;render();},
  'watchlist-import':()=>$('#watchlist-file')?.click(),
  'watchlist-export':()=>{
    if(state.privateMode) return;
    download('portfolio-atlas-watchlist.json',JSON.stringify({version:1,securities:[...state.watch]},null,2)+'\n','application/json;charset=utf-8');
    notify('Watchlist downloaded');
  },
  export:()=>{if(!state.privateMode)holdingsExport(models[state.scope]);},
  'export-records':id=>{if(!state.privateMode)recordsExport(models[state.scope],id);},
  'research-tab':value=>{session.tab=value;renderResearch();loadResearch(value);},
  'research-range':value=>{session.range=value;renderResearch();},
  'price-mode':value=>{session.priceMode=value;renderResearch();},
  'financial-view':value=>{session.financialView=value;renderResearch();},
  'news-filter':value=>{session.newsFilter=value;renderResearch();},
  retry:()=>loadResearch(session.tab,true),
  'save-security':()=>{
    const isin=session.row.isin;
    if(state.watch.has(isin)){state.watch.delete(isin);notify('Removed from watchlist');}
    else{state.watch.add(isin);notify('Added to watchlist');}
    persist('watch',[...state.watch]);render();renderResearch();
  },
};

main.addEventListener('blur',()=>main.classList.remove('skip-target'));
document.addEventListener('click',event=>{
  if(event.target.closest?.('a.skip')){
    event.preventDefault();
    main.classList.add('skip-target');
    main.focus({preventScroll:true});
    main.scrollIntoView({block:'start'});
    return;
  }
  if(!models) return;
  if(event.target===researchDialog){researchDialog.close();return;}
  if(event.target===searchDialog){searchDialog.close();return;}
  if(event.target===appearanceDialog){appearanceDialog.close();return;}
  const button=event.target.closest('button[data-action]');
  if(button){
    const {action,value}=button.dataset;
    handlers[action]?.(value);
    return;
  }
  const security=event.target.closest('[data-security],[data-row]');
  if(security)openResearch(security.dataset.security||security.dataset.row,security);
});
document.addEventListener('change',event=>{
  if(event.target.id==='watchlist-file'){importWatchlist(event.target);return;}
  const field=event.target.closest('select[data-action]');
  if(field)handlers[field.dataset.action]?.(field.value);
});
function handleInput(event){
  if(event.isComposing||!models) return;
  const field=event.target;
  if(field.id==='holding-query') holdingUpdate({query:field.value},{resultsOnly:true});
  if(field.id==='global-query'){searchResults(field.value);}
  if(field.id==='fund-holdings-query'&&session){session.fundQuery=field.value;renderResearch({preserveRows:false});}
  if(field.id.startsWith('record-')){
    const key=field.id.slice(7);
    state.recordQuery[key]=field.value;render({preserveRows:false});
  }
  if(field.id.startsWith('research-record-')&&session){
    const key=field.id.slice(16);
    session.subQueries[key]=field.value;renderResearch({preserveRows:false});
  }
  if(field.id==='index-query'){
    state.indexQuery=field.value;
    state.indexPage=1;
    $('#index-results').innerHTML=holdingIndexResults(state,models[state.scope]);
  }
  if(field.id==='allocation-query'){state.allocationQuery=field.value;render({preserveRows:false});}
  if(field.id==='shock'){
    state.scenarioShock=Number(field.value);
    const model=models[state.scope];
    const basis=state.scenarioSector==='all' ? model.us?.invested : model.us?.sectorRows.find(r=>r.sector===state.scenarioSector)?.value;
    const impact=Number.isFinite(basis)?basis*state.scenarioShock/100:null;
    $('#scenario-shock').textContent=pct(state.scenarioShock,0,true);
    $('#scenario-impact').textContent=cash(impact,{signed:true,privateMode:state.privateMode});
    $('#scenario-impact').className=impact<0?'negative':impact>0?'positive':'';
    $('#scenario-value').textContent=cash(Number.isFinite(model.total)&&impact!=null?model.total+impact:null,{privateMode:state.privateMode});
  }
}
document.addEventListener('input',handleInput);
document.addEventListener('compositionend',handleInput);
document.addEventListener('keydown',event=>{
  if(!models)return;
  if(event.key==='Escape'&&searchDialog.open){event.preventDefault();searchDialog.close();return;}
  if(event.key==='Escape'&&appearanceDialog.open){event.preventDefault();appearanceDialog.close();return;}
  if(state.menu) {
    if(event.key==='Escape') { event.preventDefault(); setDrawer(false); return; }
    if(event.key==='Tab') {
      const buttons=$('#sidebar').querySelectorAll('button');
      const first=buttons[0], last=buttons[buttons.length-1];
      if(event.shiftKey && document.activeElement===first) {event.preventDefault();last.focus();}
      if(!event.shiftKey && document.activeElement===last) {event.preventDefault();first.focus();}
    }
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k') setDrawer(false);
  }
  if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k'){
    event.preventDefault();if(!searchDialog.open&&!researchDialog.open&&!appearanceDialog.open)showSearch();
  }
  if(event.target.id==='index-query' && event.key==='ArrowDown'){
    event.preventDefault();
    $('#index-results [data-security]')?.focus();
  }
  if(searchDialog.open&&event.target.id==='global-query'){
    if(event.key==='Enter'){event.preventDefault();$('#global-results [data-security]')?.click();}
    if(event.key==='ArrowDown'){event.preventDefault();$('#global-results [data-security]')?.focus();}
  }
  if(searchDialog.open && event.target.classList.contains('search-result')){
    if(event.key==='ArrowDown'){event.preventDefault();event.target.nextElementSibling?.focus();}
    if(event.key==='ArrowUp'){event.preventDefault();const previous=event.target.previousElementSibling;if(previous?.matches('button'))previous.focus();else $('#global-query').focus();}
  }
});
function showLocation(){
  if(!models||locationPage()==='main') return;
  const route=locationPage();
  const next=Object.hasOwn(pages,route)?route:fallbackPage;
  const nextScope=models[locationScope()]?locationScope():'all';
  pendingSection=locationSection();
  const changed=next!==state.page||nextScope!==state.scope;
  if(!changed) {
    if(pendingSection && state.marketSessionStatus==='ready') {
      document.getElementById('session-'+pendingSection)?.scrollIntoView({block:'start'});
      pendingSection='';
    }
    return;
  }
  restoreLocationFilters(history.state?.atlas);
  state.page=next;
  state.scope=nextScope;
  state.menu=false;
  render({preserveRows:false});
  loadPageData();
  window.scrollTo(0,0);
  main.focus({preventScroll:true});
}
window.addEventListener('popstate',showLocation);
window.addEventListener('hashchange',showLocation);

(async()=>{
  try{
    const [source,benchmarkData,analytics,release,usState]=await Promise.all([
      get('/api/snapshot'),get('/api/benchmarks'),get('/api/analytics'),get('/api/release'),window.atlasStartState||get('/api/state'),
    ]);
    if(releaseId&&release.id!==releaseId) throw new Error('Manifest does not match the loaded release');
    setUSData(usState,()=>render({preserveRows:true}),!!embedded);
    models=buildModel(source);
    markets=benchmarkData;
    diagnosticsMarkets=Object.fromEntries(Object.entries(markets).filter(([,market])=>!market.pulseOnly));
    state.release=release;
    savedCharts=new Set(release.savedCharts || []);
    state.closeDate=source.accounts[0].meta.closeDate??models.all.date;
    state.historyStatus='loading';
    state.marketSessionStatus='loading';
    state.offline=!!embedded;
    for(const model of Object.values(models)){
      model.fundHoldingsStatus='loading';
      attachAnalytics(model,analytics);
    }
    writeLocation();
    render();
    loadPageData();
  }catch(error){
    console.error(error);
    main.innerHTML=empty('Portfolio release could not load','Reload the dashboard or reopen it from the launcher.');
  }
})();

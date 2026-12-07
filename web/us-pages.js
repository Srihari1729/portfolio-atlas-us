import {chartRanges, inRange} from './model.js';

const main = document.querySelector('main');
const toast = document.querySelector('#toast');
const pages = {
  stocks: ['Portfolio','Individual stocks'],
  funds: ['Portfolio','Index funds & SIP'], sectors: ['Portfolio','Sector allocation'],
  benchmarks: ['Portfolio','Benchmark comparison'], pulse: ['Markets','US Market Pulse'],
  replay: ['Portfolio','S&P 500 trade replay'], income: ['Account','Cash interest & dividends'],
  etfs: ['Markets','ETF performance'], connection: ['Account','Data & connection']
};
const names = {stocks:'Individual stocks',index_funds:'Index funds',other:'Other holdings'};
const moneyFormat = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2});
const numberFormat = new Intl.NumberFormat('en-US',{maximumFractionDigits:6});
const money = n => hideBalances?'••':Number.isFinite(n) ? moneyFormat.format(n) : '—';
const num = n => Number.isFinite(n) ? numberFormat.format(n) : '—';
const pct = n => Number.isFinite(n) ? (100*n).toFixed(1)+'%' : '—';
const daily = n => Number.isFinite(n) ? (n>0?'+':'')+n.toFixed(2)+'%' : '—';
const when = x => x ? new Date(x.slice(0,10)+'T12:00:00Z').toLocaleDateString('en-US',{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}) : '—';
const esc = s => String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let glassRedraw, hideBalances=false, offline=false;
let model, timer, busyCheck, tab='connection', method='flows', etfSearch='', etfGroup='', etfSort='1Y';
const chartWindows = {benchmarks:'All',replay:'All'};
const marketHorizons = [...chartRanges.slice(0,4),'YTD',...chartRanges.slice(4)];
let hiddenSeries = new Set();
let displayedSeries = [];
function scrubValues(i) {
 const label = displayedSeries[0]?.points[i]?.[0];
 const rows = displayedSeries.map(s=>s.name+' '+money(s.points[i]?.[1]));
 return when(label)+' · '+rows.join('   /   ');
}
const pal = {PORTFOLIO:'#527fa7',ACTUAL:'#527fa7',SPY:'#19816b',QQQ:'#7768a1',VTI:'#446fa8',DIA:'#ab6a36',NET:'#a07934'};
const $ = s => main.querySelector(s);
function announce(message){toast.classList.add('show');toast.textContent=message;clearTimeout(timer);timer=setTimeout(()=>{toast.textContent='';toast.classList.remove('show');},6000);}
async function api(path,body){
  const options={method:body?'POST':'GET',headers:{'X-Atlas-Session':sessionStorage.getItem('atlas-session')||''}};
  if(body){options.headers['Content-Type']='application/json';options.body=JSON.stringify({...body,account_key:model?.account_key});}
  const response=await fetch('/api/'+path,options), data=await response.json();
  if(!response.ok) throw Error(data.error||'The local app could not complete this action.');
  return data;
}
function issues(list=[]){return list?.length?`<div class="notice"><ul>${list.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:'';}
function go(id,label){return `<a class="plain-link" href="#${id}">${esc(label)} &rarr;</a>`;}
function panel(title,content,subtitle='',more=''){return `<section class="card"><div class="card-head"><div><h2>${esc(title)}</h2>${subtitle?`<p>${esc(subtitle)}</p>`:''}</div>${more}</div>${content}</section>`;}
function title(sub,action=''){return `<div class="page-head"><div><h1>${pages[tab][1]}</h1><p>${esc(sub)}</p></div>${action}</div>`;}
function empty(s){return `<p class="empty">${esc(s)}</p>`;}
function table(head,rows,klass=''){return `<div class="table-scroll ${klass}"><table><thead><tr>${head.map(x=>`<th scope="col">${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;}
function changeCell(v){return `<span class="${v>0?'up':v<0?'down':''}">${daily(v)}</span>`;}
function quoteRefresh(label='Refresh market data'){if(offline)return '';return `<button class="secondary" data-us="market" ${model.jobs.market.busy?'disabled':''}>${model.jobs.market.busy?'Refreshing prices…':esc(label)}</button>`;}
function quoteNote(){return `<p class="note">${model.market.as_of?'Latest market session '+esc(when(model.market.as_of))+'.':'Refresh market data to load closing prices.'} Public market requests include ticker symbols and the requested date range.</p>${issues(model.market.errors)}`;}
function launchButton(){return `<button class="secondary" data-us="broker" ${model.jobs.broker.busy?'disabled':''}>${model.jobs.broker.busy?'Connecting to Robinhood…':model.broker?'Sync Robinhood':'Connect Robinhood'}</button>`;}
function weightLabel(){return model.analysis.total!=null?'Tracked weight':'Invested weight';}
function holderTable(rows,stockDetails=false){
 if(!rows.length) return empty(model.analysis.coverage.holdings_available?'No positions in this group.':'Holdings appear after a Robinhood sync or a complete activity import.');
 return table(['Security',...(stockDetails?['Sector','Trailing P/E']:[]),'Shares','Price','Market value',weightLabel(),'Group'],rows.map(p=>{
   const opts=[['auto','Automatic'],...Object.entries(names)].map(([v,n])=>`<option value="${v}" ${(model.overrides[p.symbol]||'auto')===v?'selected':''}>${n}</option>`).join('');
   const publicData=stockDetails?`<td>${esc(p.sector||'Unclassified')}</td><td>${p.pe>0?num(p.pe)+'×':'—'}</td>`:'';
   return `<tr><td><span class="symbol">${esc(p.symbol)}</span><span class="company">${esc(p.name)}</span></td>${publicData}<td>${hideBalances?'••':num(p.quantity)}</td><td>${money(p.price)}<span class="company">${esc(p.price_source||'')} ${p.price_as_of?when(p.price_as_of):''}</span></td><td>${money(p.market_value)}</td><td>${pct(p.weight??p.invested_weight)}</td><td><select data-sleeve="${esc(p.symbol)}" aria-label="Holding group for ${esc(p.symbol)}">${opts}</select></td></tr>`;
 }));
}
function stocks(){
 const p=model.analysis.positions;
 return title('Direct stock positions and holdings awaiting classification.')+panel('Individual stocks',holderTable(p.filter(r=>r.sleeve==='stocks'),true))+panel('Other holdings',holderTable(p.filter(r=>r.sleeve==='other')),'Includes active funds and securities with an unknown type. Use Group to correct a classification.');
}
function funds(){
 const a=model.analysis, plans=Object.entries(model.plans), fills=(model.broker?.fills||[]).filter(f=>f.side==='buy'&&(a.positions.some(p=>p.symbol===f.symbol&&p.sleeve==='index_funds')||model.plans[f.symbol])).sort((x,y)=>y.date.localeCompare(x.date));
 const planned=plans.length?table(['Index fund','Amount','Frequency',''],plans.map(([s,p])=>`<tr><td class="symbol">${esc(s)}</td><td>${money(p.amount)}</td><td>${esc(p.frequency)}</td><td><button data-remove="${esc(s)}" aria-label="Remove ${esc(s)} from plan">Remove</button></td></tr>`)):empty('Add the first planned contribution below.');
 const form=`<form id="plan" class="formgrid"><label>Fund ticker<input name="symbol" placeholder="e.g. VOO" pattern="[A-Za-z][A-Za-z0-9.\\-]{0,14}" maxlength="15" required></label><label>Amount (USD)<input name="amount" type="number" step=".01" min=".01" max="10000000" placeholder="0.00" required></label><label>Frequency<select name="frequency"><option>Monthly</option><option>Every two weeks</option><option>Weekly</option></select></label><button class="secondary">Save contribution</button></form>`;
 return title('Index holdings and planned recurring contributions.')+panel('Index fund positions',holderTable(a.positions.filter(p=>p.sleeve==='index_funds')))+panel('Recurring investment plan',planned+form,'Saved on this computer. Set up or change actual purchases in Robinhood.')+panel('Recurring purchases',fills.length?table(['Date','Fund','Shares','Execution price','Amount'],fills.map(f=>`<tr><td>${when(f.date)}</td><td>${esc(f.symbol)}</td><td>${hideBalances?'••':num(f.quantity)}</td><td>${money(f.price)}</td><td>${money(f.quantity*f.price)}</td></tr>`)):empty('No broker-tagged recurring buys for the current index holdings or planned funds.'),'Executions explicitly marked recurring by Robinhood.');
}
function sectorTable(rows,full){
 return table(full?['Sector','Direct stocks','Through funds','Other / cash','Total',weightLabel()]:['Sector','Exposure',weightLabel()],rows.map(s=>`<tr><td>${esc(s.sector)}</td>${full?`<td>${money(s.direct)}</td><td>${money(s.fund)}</td><td>${money(s.other+s.cash)}</td>`:''}<td>${money(s.value)}</td><td>${pct(s.weight??s.invested_weight)}</td></tr>`));
}
function sectors(){
 const a=model.analysis, base=a.total??a.coverage.invested_value, max=Math.max(0,...a.sectors.map(s=>s.value));
 const bars=a.sectors.map(s=>`<tr><td>${esc(s.sector)}</td><td><svg viewBox="0 0 100 9" class="sectorbar" aria-hidden="true">${[s.direct,s.fund,s.other,s.cash].reduce((o,v,i)=>{const w=Math.max(0,v)/max*100;return {x:o.x+w,html:o.html+`<rect x="${o.x}" y="0" width="${w||0}" height="9" fill="${['#176b65','#557dad','#9a7147','#77878b'][i]}"/>`};},{x:0,html:''}).html}</svg></td><td>${pct(s.weight??s.invested_weight)}</td></tr>`);
 const meta=a.positions.filter(x=>Object.keys(x.sector_weights||{}).length).map(p=>`<div class="fundmeta"><strong>${esc(p.symbol)}</strong> · ${p.sector_source?.startsWith('https://') ? `<a href="${esc(p.sector_source)}" target="_blank" rel="noreferrer">Allocation source</a>` : esc(p.sector_source||'Market data provider')} · ${when(p.sector_as_of)}</div>`).join('');
 return title('Direct stock exposure and underlying fund allocations, weighted by market value.')+panel('Combined allocation',a.sectors.length?table(['Sector','Relative exposure',weightLabel()],bars)+`<div class="legend"><span><i class="groupdot"></i>Direct stocks</span><span><i class="groupdot fundcolor"></i>Through funds</span><span><i class="groupdot othercolor"></i>Other</span><span>Cash in gray</span></div>`:empty('Connect or import holdings and refresh market data to see sector weights.'),base!=null?`Weight base · ${money(base)} ${a.total!=null?'including brokerage cash':'in invested holdings'}.`:'Weights require complete pricing.')+panel('Exposure by source',a.sectors.length?sectorTable(a.sectors,true):empty('Sector contributions will appear here.'),'Unclassified includes the portion of a fund without a verified sector allocation.')+panel('Fund allocation dates',meta||empty('No dated fund sector allocations loaded.'),'Valuation uses the portfolio snapshot or report date. Fund composition uses the separate disclosures dated below.');
}
function chart(data){
 const range=chartWindows[tab];
 const all=(data.series||[]).map(s=>({...s,points:inRange(s.points||[],range)}));
 const shown=all.filter(s=>!hiddenSeries.has(s.symbol)&&s.points.length);
 if(hideBalances)return empty('Balances are hidden. Use the toolbar to show the chart.');
 if(!all.length)return empty('A chart will appear when this account has the required history and benchmark prices.');
 const controls=`<div class="seg" role="group" aria-label="Chart period">${[...chartRanges,'All'].map(value=>`<button type="button" data-chart-period="${value}" aria-pressed="${value===range}">${value==='All'?'All time':value}</button>`).join('')}</div>`;
 displayedSeries=shown;
 const toggles=`<div class="legend">${all.map(s=>`<label><input type="checkbox" data-series="${esc(s.symbol)}" ${hiddenSeries.has(s.symbol)?'':'checked'}><svg width="15" height="10" aria-hidden="true"><line x1="0" x2="15" y1="5" y2="5" stroke="${pal[s.symbol]||'#555'}" stroke-width="3"/></svg> ${esc(s.name)}</label>`).join('')}</div>`;
 if(!shown.length)return controls+toggles+empty('Select a series with data in this period.');
 const points=shown.flatMap(s=>s.points), xdate=v=>Date.parse(v+'T12:00:00Z');
 let lo=Infinity,hi=-Infinity,left=Infinity,right=-Infinity;
 points.forEach(([d,v])=>{lo=Math.min(lo,v);hi=Math.max(hi,v);left=Math.min(left,xdate(d));right=Math.max(right,xdate(d));});
 const margin=Math.max((hi-lo)*.08,Math.abs(hi)*.015,1);lo=lo<0?lo-margin:Math.max(0,lo-margin);hi+=margin;
 const x=d=>left===right?482:85+(xdate(d)-left)/(right-left)*795, y=v=>205-(v-lo)/(hi-lo||1)*185;
 const labels=Array.from({length:5},(_,i)=>{const v=lo+(hi-lo)*i/4;return `<line x1="85" y1="${y(v)}" x2="880" y2="${y(v)}" class="chartgrid"/><text x="78" y="${y(v)+4}" text-anchor="end" class="charttext">${new Intl.NumberFormat('en-US',{notation:'compact',style:'currency',currency:'USD'}).format(v)}</text>`;}).join('');
 const lines=shown.map(s=>{const stride=Math.max(1,Math.ceil(s.points.length/1100));const reduced=s.points.filter((p,i)=>i%stride===0||i===s.points.length-1);return `<polyline class="chartline" stroke="${pal[s.symbol]||'#555'}" points="${reduced.map(([d,v])=>x(d).toFixed(1)+','+y(v).toFixed(1)).join(' ')}"/><circle cx="${x(reduced.at(-1)[0])}" cy="${y(reduced.at(-1)[1])}" r="3" fill="${pal[s.symbol]||'#555'}"/>`;}).join('');
 const dates=shown[0].points, summary=table(['Series','First close','Latest close','Value at latest close'],shown.map(s=>`<tr><td><strong>${esc(s.name)}</strong></td><td>${when(s.points[0][0])}</td><td>${when(s.points.at(-1)[0])}</td><td>${money(s.points.at(-1)[1])}</td></tr>`));
 return controls+toggles+`<svg class="comparisonchart" viewBox="0 0 900 240" role="img" aria-label="Historical value of selected series in US dollars">${labels}${lines}<text x="85" y="231" class="charttext">${when(dates[0][0])}</text><text x="880" y="231" class="charttext" text-anchor="end">${when(dates.at(-1)[0])}</text></svg><label class="scrubber">Inspect a session<input id="scrub" type="range" min="0" max="${dates.length-1}" step="1" value="${dates.length-1}"></label><output class="chartfoot" id="chartvalues" for="scrub">${esc(scrubValues(dates.length-1))}</output>`+summary;
}
function benchmark(){
 const alt=method==='buys', selected=alt?model.purchase:model.analysis.comparison;
 const select=`<div class="seg"><button data-method="flows" aria-pressed="${!alt}">Deposits &amp; withdrawals</button><button data-method="buys" aria-pressed="${alt}">Broker purchases</button></div>`;
 return title('What if the same dollars had gone into a US index fund?',quoteRefresh())+panel('Historical comparison',select+issues(selected.issues)+chart(selected),alt?'Replay each buy at the trade-date close or next available close. Includes reinvested dividends, excludes fees and requires buy-only history.':'Invest each external deposit and redeem each withdrawal at the first available session close.')+panel('How to read the chart',`<p>SPY tracks the S&amp;P 500, QQQ tracks the Nasdaq-100, VTI tracks the broad US equity market, and DIA tracks the Dow Jones Industrial Average.</p><p class="us-help">Benchmark values use dividend-adjusted closes and fractional shares. Each line is a separate hypothetical investment in USD before personal taxes. The deposits view can include your reconstructed stock, fund and cash balance when reported holdings reconcile.</p>${go('connection','Manage activity history')}`);
}
function replay(){
 const result=model.trade_replay||{series:[],issues:[]};
 const actualSeries=result.series.find(s=>s.symbol==='ACTUAL');
 const actual=actualSeries?.points.at(-1);
 const spy=result.series.find(s=>s.symbol==='SPY')?.points.at(-1);
 const difference=actual&&spy?spy[1]-actual[1]:null;
 const summary=spy?`<div class="marketgrid"><div><span>${esc(actualSeries?.name||'Actual traded holdings')}</span><div class="metric">${money(actual?.[1])}</div></div><div><span>Hypothetical SPY</span><div class="metric">${money(spy[1])}</div></div><div><span>SPY minus actual holdings</span><div class="metric">${money(difference)}</div></div></div>`:'';
 const opening=result.opening_positions?`<p class="note">Robinhood’s execution history implies ${result.opening_positions} opening position${result.opening_positions===1?'':'s'} with ${money(result.opening_value)} in starting value. The replay assumes those shares were present on the first matched close and starts SPY with the same dollar value.</p>`:'';
 const shortfall=result.shortfall>0?`<p class="note">Modeled funding shortfall from sales ${money(result.shortfall)}. The SPY balance includes this debit.</p>`:'';
 return title('Replay your Robinhood stock and ETF buys and sells as trades in SPY.',quoteRefresh())+
   panel('Actual holdings vs. S&P 500',summary+opening+issues(result.issues)+chart(result)+shortfall,
     spy?`${result.trades} executions matched through ${when(spy[0])}.`:'')+
   panel('How the replay works',`<p>Each buy invests the same dollars in SPY and each sell withdraws its net proceeds. Atlas uses fractional shares, reported execution fees, and the trade-date adjusted close or next available close. Adjusted SPY prices include distributions.</p><p class="note">The actual line values holdings reconstructed from executions. Brokerage cash, deposits, taxes, and separately paid dividends and interest are outside this trade comparison. If a sale exhausts SPY holdings, the remaining withdrawal is tracked as an unfunded debit.</p>`);
}

function income(){
 const data=model.income||{entries:[],totals:{}};
 const apy=Number.isFinite(data.apy)?numberFormat.format(data.apy)+'%':'Unavailable';
 const summary=`<div class="marketgrid"><div><span>Brokerage cash</span><div class="metric">${money(model.analysis.cash)}</div></div><div><span>Cash APY</span><div class="metric">${esc(apy)}</div>${data.rate_observed?`<p class="note">Entered locally · ${when(data.rate_observed)}</p>`:''}</div><div><span>Recorded interest</span><div class="metric">${money(data.totals.interest)}</div></div><div><span>Recorded dividends</span><div class="metric">${money(data.totals.dividend)}</div></div></div>`;
 const forms=hideBalances||offline?'':`<form class="toolbar" id="income-rate"><label>Robinhood cash APY (%)<input type="number" name="rate" min="0" max="100" step=".0001" value="${data.apy??''}"></label><button class="secondary">Save APY</button></form><form class="toolbar" id="income-payment"><label>Payment type<select name="kind"><option value="interest">Cash interest</option><option value="dividend">Dividend</option></select></label><label>Payment date<input type="date" name="date" required></label><label>Amount (USD)<input type="number" min=".01" step=".01" name="amount" required></label><label>Dividend ticker<input type="text" name="symbol" maxlength="15" placeholder="Optional"></label><button class="secondary">Record payment</button></form>`;
 const entries=data.entries.map(row=>`<tr><td>${when(row.date)}</td><td>${row.kind==='interest'?'Cash interest':'Dividend'}</td><td>${esc(row.symbol||'—')}</td><td>${money(row.amount)}</td><td>${esc(row.covered_by_report?'Entered locally · matched to report':row.source)}</td><td>${row.id&&!hideBalances&&!offline?`<button type="button" class="secondary" data-income-remove="${esc(row.id)}" aria-label="Remove payment dated ${esc(row.date)}">Remove</button>`:''}</td></tr>`);
 return title('Cash yield and payments for the selected brokerage account.')+
   panel('Brokerage income',summary+`<p class="note">Robinhood’s external brokerage API supplies the cash balance. Its response omits your personal APY and brokerage dividend and interest payment history. You can enter the amounts shown in Robinhood here.</p>`+forms)+
   panel('Payment history',entries.length?table(['Date','Type','Ticker','Amount','Source',''],entries):empty('No confirmed payments recorded for this account.'));
}

function spark(values){
 const a=(values||[]).filter(Number.isFinite);if(a.length<2)return '';
 const lo=Math.min(...a),hi=Math.max(...a),points=a.map((v,i)=>(1+198*i/(a.length-1)).toFixed(2)+','+(44-(v-lo)/(hi-lo||1)*40).toFixed(2)).join(' ');
 return `<svg viewBox="0 0 200 46" preserveAspectRatio="none" class="spark" aria-hidden="true"><polyline points="${points}" class="trend" vector-effect="non-scaling-stroke"/></svg>`;
}
function pulse(){
 const rows=model.market.pulse||[];
 return title('US indices, volatility, gold and silver futures, Bitcoin and Ethereum.',quoteRefresh())+`<div class="marketgrid">${rows.map(r=>`<section class="card"><div class="kicker">${esc(r.symbol)}</div><h2>${esc(r.name)}</h2><div class="metric">${(Number.isFinite(r.price)?(r.symbol.startsWith('^')?num(r.price):moneyFormat.format(r.price)):'—')}</div><div>${changeCell(r.returns?.['1D'])} <span class="us-help">daily change</span></div>${spark(r.sparkline)}<p class="note">${r.date?when(r.date)+' · '+esc(r.unit||'points')+' · '+esc(r.source||'Market provider'):'Awaiting prices'}</p></section>`).join('')}</div>`+panel('Market performance',table(['Instrument',...marketHorizons],rows.map(r=>`<tr><td>${esc(r.name)}</td>${marketHorizons.map(k=>`<td>${changeCell(r.returns?.[k])}</td>`).join('')}</tr>`))+quoteNote(),'Each instrument uses its own latest completed session. Crypto uses UTC daily closes.');
}
function etfRows(){
 const rows=(model.market.etfs||[]).filter(r=>(!etfGroup||r.category===etfGroup)&&[r.name,r.symbol,r.category].join(' ').toLowerCase().includes(etfSearch.toLowerCase())).sort((a,b)=>(b.returns?.[etfSort]??-Infinity)-(a.returns?.[etfSort]??-Infinity)||a.symbol.localeCompare(b.symbol));
 return `<p class="researchcount">${rows.length} funds</p>`+(rows.length?table(['ETF','Category','Close',...marketHorizons,'Close date'],rows.map(r=>`<tr><td><span class="symbol">${esc(r.symbol)}</span><span class="company">${esc(r.name)}</span></td><td>${esc(r.category)}</td><td>${money(r.price)}</td>${marketHorizons.map(k=>`<td>${changeCell(r.returns?.[k])}</td>`).join('')}<td>${when(r.date)}</td></tr>`),'scrolltable'):empty('No funds match this search.'));
}
function etfs(){
 const groups=[...new Set((model.market.etfs||[]).map(x=>x.category))].sort();
 const controls=`<div class="toolbar"><label>Search funds<input id="etfsearch" type="search" placeholder="Ticker, fund or category" value="${esc(etfSearch)}"></label><label>Category<select id="etfgroup" aria-label="Category"><option value="">All categories</option>${groups.map(g=>`<option ${g===etfGroup?'selected':''}>${esc(g)}</option>`).join('')}</select></label><label>Rank by return<select id="etfsort" aria-label="Rank by return">${marketHorizons.map(k=>`<option ${k===etfSort?'selected':''}>${k}</option>`).join('')}</select></label></div>`;
 return title('Explore listed ETFs independently of your portfolio.',quoteRefresh())+panel('ETF return table',controls+`<div id="fundtable">${etfRows()}</div>`+quoteNote(),'Cumulative returns use adjusted closes, including distributions. A dash indicates insufficient history.');
}
function connection(){
 const r=model.report,b=model.broker,j=model.jobs;
 const accounts=model.accounts||[];
 const selector=accounts.length>1?`<div class="toolbar"><label>Brokerage account<select id="broker-account">${accounts.map(a=>`<option value="${esc(a.key)}" ${a.key===model.account_key?'selected':''}>${esc(a.label)}</option>`).join('')}</select></label></div>`:'';
 const source='https://robinhood.com/us/en/support/articles/finding-your-reports-and-statements/';
 const link=`<a href="${source}" rel="noreferrer" target="_blank">Robinhood report instructions</a>`;
 return title('Connect your brokerage accounts and manage their local data.')+panel('Robinhood brokerage',`<p>Sign in on Robinhood’s website, then choose an account or enter all in the launcher terminal. Atlas only calls read operations. Robinhood may ask you to enable its external-agent account and grant a broader permission during enrollment.</p><div class="actions">${launchButton()}<button class="secondary" data-us="reload">Reload local snapshot</button></div>${selector}<p class="note">${b?`Account ${esc(b.account)} · synced ${when(b.as_of)}.`:'No brokerage account connected.'} ${esc(j.broker.message||'')}</p>${issues(b?.warnings)}`)+panel('Account activity report',`<p>Generate a CSV for this one account from its opening date through the report end date. Each import replaces the previous report for this account. ${link}</p><form class="reportform" id="report"><label class="fieldlabel" for="csv">Robinhood activity CSV</label><input id="csv" name="file" type="file" accept=".csv,text/csv" required><div class="toolbar"><label>Report end date<input type="date" name="through" required></label></div><label class="check"><input type="checkbox" name="complete">This report covers ${b?'the selected Robinhood account '+esc(b.account):'one brokerage account'} from opening through the date above.</label><button class="secondary">Import on this computer</button></form><p class="note">${r.count?`${r.count} activity records · ${when(r.from)} to ${when(r.to)} · report through ${when(r.through)} · ${r.complete?'full history confirmed':'partial history'}.`:'No activity report imported.'}</p>${issues(r.issues)}`)+panel('Prices and sector data',`<p>Refresh the US indices, ETF library, and securities across your synced accounts. Market providers receive public tickers and date ranges. Your balances, account number and transaction amounts stay on this computer.</p>${quoteRefresh()}${quoteNote()}`)+panel('Local storage',`<p>Atlas saves snapshots, parsed activity and plan settings under <code>~/.portfolio-atlas-us</code> in your user profile. Files are separate from the downloaded code. Anyone with access to your OS login can read them. Use your device’s disk encryption for protection at rest.</p><p class="us-help">Close the launcher terminal to stop the dashboard. Robinhood credentials stay in memory during a sync.</p>${hideBalances?'':'<button class="secondary" data-action="offline-download">Download private offline copy</button>'}`);
}
const views={stocks,funds,sectors,benchmarks:benchmark,replay,income,pulse,etfs,connection};
export function isUSPage(id){return Object.hasOwn(views,id);}
export function usPage(state){
 if(tab!==state.page)hiddenSeries.clear();
 tab=state.page;
 hideBalances=state.privateMode;
 let html=views[tab]();
 if(offline){
   html=html.replace(/<form[\s\S]*?<\/form>/g,'').replace(/<button[^>]*data-(?:us|remove)[^>]*>[\s\S]*?<\/button>/g,'').replace(/<select data-sleeve=/g,'<select disabled data-sleeve=');
   if(tab==='connection')html=title('Offline account snapshot.')+panel('Local copy',empty('Open the live dashboard from the launcher to connect, import or refresh.'));
 }
 return '<div class="us-page">'+html+'</div>';
}
export function setUSData(data,redraw,isOffline){
 model=data;glassRedraw=redraw;offline=isOffline;
 if(!offline && Object.values(model.jobs).some(j=>j.busy))busyCheck=setTimeout(()=>load().catch(e=>announce(e.message)),1600);
}
function render(){if(isUSPage(location.hash.slice(1).split('?')[0]))glassRedraw();}
export async function downloadPrivateCopy(){
 try{
   announce('Preparing your private offline file…');
   const r=await fetch('/api/offline',{headers:{'X-Atlas-Session':sessionStorage.getItem('atlas-session')||'', 'X-Atlas-Account':model.account_key}});
   if(r.status===409) throw Error('The active account changed. Reload the page.');
   if(!r.ok)throw Error('The local offline file could not be generated.');
   const url=URL.createObjectURL(await r.blob()), link=document.createElement('a');
   link.href=url;link.download='Portfolio Atlas - Glass III US.html';link.click();
   setTimeout(()=>URL.revokeObjectURL(url),10000);announce('Private offline copy downloaded.');
 }catch(e){announce(e.message);}
}
async function load(){
 const before=model?.jobs, oldKey=model?.account_key;
 model=await api('state');
 if(oldKey!==model.account_key||Object.keys(model.jobs).some(k=>before?.[k]?.busy&&!model.jobs[k].busy)){location.reload();return;}
 render();clearTimeout(busyCheck);
 if(before)Object.keys(model.jobs).forEach(k=>{if(before[k]?.busy&&!model.jobs[k].busy)announce(model.jobs[k].message);});
 if(Object.values(model.jobs).some(j=>j.busy))busyCheck=setTimeout(()=>load().catch(e=>announce(e.message)),2000);
}
async function save(action,body,message){
 try{await api(action,body);if(['account','activity','income','sleeve'].includes(action)){location.reload();return;}await load();if(message)announce(message);}
 catch(e){announce(e.message);}
}
main.addEventListener('click',async e=>{
 const btn=e.target.closest('button');if(!btn)return;
 if(btn.dataset.us==='reload'){location.reload();return;}
 if(['broker','market'].includes(btn.dataset.us)){btn.disabled=true;await save(btn.dataset.us,{},btn.dataset.us==='broker'?'Follow the sign-in and account selection in your launcher terminal.':'Refreshing market data.');btn.disabled=false;}
 if(btn.dataset.remove)await save('plan',{symbol:btn.dataset.remove,remove:true},'Contribution removed.');
 if(btn.dataset.incomeRemove){btn.disabled=true;await save('income',{action:'remove',id:btn.dataset.incomeRemove},'Payment removed.');btn.disabled=false;}
 if(btn.dataset.chartPeriod){chartWindows[tab]=btn.dataset.chartPeriod;render();main.querySelector(`[data-chart-period="${btn.dataset.chartPeriod}"]`)?.focus();}
 if(btn.dataset.method){method=btn.dataset.method;hiddenSeries.clear();render();}
});
main.addEventListener('change',async e=>{
 const t=e.target;
 if(t.id==='broker-account'){
   const selected=t.value;
   t.value=model.account_key;
   t.disabled=true;
   await save('account',{selected_account:selected});
   t.disabled=false;
 }
 if(t.dataset.sleeve)await save('sleeve',{symbol:t.dataset.sleeve,sleeve:t.value},'Holding group updated.');
 if(t.dataset.series){t.checked?hiddenSeries.delete(t.dataset.series):hiddenSeries.add(t.dataset.series);render();}
 if(t.id==='etfgroup'||t.id==='etfsort'){if(t.id==='etfgroup')etfGroup=t.value;else etfSort=t.value;$('#fundtable').innerHTML=etfRows();}
});
main.addEventListener('input',e=>{if(e.target.id==='scrub')$('#chartvalues').textContent=scrubValues(Number(e.target.value));if(e.target.id==='etfsearch'){etfSearch=e.target.value;$('#fundtable').innerHTML=etfRows();}});
main.addEventListener('submit',async e=>{
 e.preventDefault();const form=e.target,fd=new FormData(form);
 if(form.id==='income-rate')return save('income',{action:'rate',rate:fd.get('rate')===''?null:Number(fd.get('rate'))},'Cash APY saved.');
 if(form.id==='income-payment')return save('income',{action:'payment',kind:fd.get('kind'),date:fd.get('date'),amount:Number(fd.get('amount')),symbol:fd.get('symbol')},'Payment saved.');
 if(form.id==='plan')return save('plan',{symbol:fd.get('symbol'),amount:Number(fd.get('amount')),frequency:fd.get('frequency')},'Contribution saved locally.');
 if(form.id==='report'){const f=fd.get('file');if(!f||f.size>18*1024*1024){announce('Choose a CSV smaller than 18 MB.');return;}const btn=form.querySelector('button');btn.disabled=true;try{await save('activity',{csv:await f.text(),through:fd.get('through'),complete:fd.has('complete')},'Activity imported. Refresh market data to load price history.');}finally{btn.disabled=false;}}
});

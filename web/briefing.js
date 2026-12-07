import {cash, escape as e, ink, nameOf, pct, shortName, svg, when} from './format.js';

const value = (state, amount) => cash(amount, {signed:true, privateMode:state.privateMode});
const link = (label, page) => '<button class="quiet" data-action="page" data-value="'+e(page)+'">'+e(label)+svg('ArrowUpRight',14)+'</button>';
const box = (label, content, linkHtml) => '<div class="briefing-unit"><h3>'+e(label)+'</h3>'+content+(linkHtml||'')+'</div>';

export function dailyBriefing(state, model) {
  const movers = model.rows.filter(row => Number.isFinite(row.session) && row.session!==0)
    .sort((left,right) => Math.abs(right.session)-Math.abs(left.session));
  const carry = model.equity.filter(row => row.positions.some(p => p.quoteDate!==model.date));
  const carriedValue = carry.reduce((total,row) => total + (row.value ?? 0),0);
  const navDates = [...new Set(model.funds.flatMap(row => row.positions.map(p => p.quoteDate).filter(Boolean)))].sort();
  const newHighs = model.equity.filter(row => row.rangeDate && row.quoteDate > row.rangeDate &&
    row.cmp > row.wk52_high && row.wk52_high > 0 && (row.valuationUnitFactor ?? 1)===1);
  const highs = newHighs.sort((a,b) => (b.cmp/b.wk52_high)-(a.cmp/a.wk52_high)).slice(0,2);
  const recentActions = model.equity.filter(row => row.valuationAction?.date && row.valuationAction.date<=model.date)
    .sort((a,b)=>b.valuationAction.date.localeCompare(a.valuationAction.date));
  const latestAction = recentActions[0];
  const list = (rows, render) => '<ul>'+rows.map(render).join('')+'</ul>';
  const security = row => '<button class="plain-link" data-security="'+e(row.isin)+'" aria-label="Research '+e(nameOf(row))+'">'+e(shortName(row))+'</button>';
  const status = '<p><b>'+carry.length+' carried '+(carry.length===1?'equity mark':'equity marks')+'</b>'+
    (model.equityValue>0?' · '+pct(100*carriedValue/model.equityValue,2)+' of equity value':'')+'</p>'+
    '<p>Fund price'+(navDates.length===1?' dated '+when(navDates[0]):navDates.length?'s dated '+when(navDates[0])+' – '+when(navDates.at(-1)):' dates unavailable')+'</p>'+
    (latestAction?'<p>'+e(latestAction.valuationAction.label)+' · '+when(latestAction.valuationAction.date)+'</p>':'');
  return '<section class="card revised-panel briefing" aria-labelledby="daily-briefing-title">'+
    '<header class="card-head"><div><h2 id="daily-briefing-title">What changed</h2>'+
    '<p>'+when(model.date)+' · saved session observations</p></div></header><div class="briefing-grid">'+
    box('Largest session contributions',movers.length?list(movers.slice(0,3),row=>'<li>'+security(row)+
      '<b class="'+ink(row.session)+'">'+value(state,row.session)+'</b></li>'):'<p>No comparable moves for this session.</p>',
      link('Read latest session','session'))+
    box('Price coverage',status,'<button class="quiet" data-action="data-issues">Review price dates'+svg('ArrowUpRight',14)+'</button>')+
    box('New highs since saved range',highs.length?list(highs,row=>'<li>'+security(row)+
      '<b class="positive">'+pct(100*(row.cmp/row.wk52_high-1),1,true)+'</b></li>')+
      (newHighs.length>highs.length?'<p>'+newHighs.length+' stocks above their last verified high</p>':''):
      '<p>No new high identified in the available range data.</p>',link('Review performance','performance'))+
    '</div></section>';
}

const spanDates = dates => dates?.length === 2 ? when(dates[0])+' – '+when(dates[1]) : 'No dated archive available';

export function cashFlowReadiness(state,model,history) {
  const dividends = model.dividendStatements ?? [];
  const noDividends = model.selected.filter(account => !dividends.some(d => Number(d.account)===Number(account.number)));
  const note = (label, detail, extra='') => '<div><span>'+e(label)+'</span><p>'+detail+'</p>'+
    (extra?'<small>'+extra+'</small>':'')+'</div>';
  return '<section class="card revised-panel" aria-labelledby="cash-readiness-title">'+
    '<header class="card-head"><div><h2 id="cash-readiness-title">Cash-flow records for account returns</h2>'+
    '<p>Portfolio XIRR and account total return need complete dated cash flows and closing balances.</p></div></header>'+
    '<div class="readiness-grid">'+
    note('Broker trades',spanDates(history?.tradeCoverage),'Saved trade statement window')+
    note('Bank deposits and withdrawals',spanDates(history?.cashCoverage),'Saved cash archive window. Account-level completeness is unverified.')+
    note('Dividend receipts',dividends.length?dividends.map(d=>e(d.account===2?'Funds & ETFs':d.account===1?'Stocks & other':'Unassigned issuer')+' · '+when(d.from)+' – '+when(d.through)+
      '<br><b>'+cash(d.total,{privateMode:state.privateMode,compact:false})+'</b> · '+e(d.count)+' dividend records').join('<br>'):'No verified dividend records in this scope',
      noDividends.length?e(noDividends.map(a=>a.label).join(' and '))+' has no verified dividend archive.':'Partial records')+
    note('Closing balances',Number.isFinite(model.us?.cash)?cash(model.us.cash,{privateMode:state.privateMode,compact:false})+' available cash':'Cash balance unavailable for this view','The account snapshot establishes current share quantities.')+
    '</div><footer class="card-foot"><span>Statement windows describe saved coverage and can contain gaps.</span>'+
    link('Open activity','activity')+'</footer></section>';
}

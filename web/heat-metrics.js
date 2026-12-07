import {cash, escape as e, nameOf, pct, quantity, svg, ticker, when} from './format.js';

export const heatHorizons = ['1W','1M','3M','6M','1Y','3Y','5Y','all'];
const labels = {
  xirr:'Position XIRR', today:'Today', gainPct:'Open return', weight:'Portfolio weight',
  sessionPnl:'Session P&L', openPnl:'Unrealized P&L', tradeXirr:'Trade-backed XIRR',
};
const sessionCache = new WeakMap();
const percentFormats = new Map();
const numberOrNull = value => Number.isFinite(value) ? value : null;
export const isHeatAmount = key => key === 'sessionPnl' || key === 'openPnl';
const periodName = key => key === 'all' ? 'All time' : key;

export function heatMetricLabel(key,period) {
  if (key === 'period') return period === '1D' ? '1D market return' : periodName(period)+' market return';
  return labels[key] ?? periodName(key);
}

// Only positions with a comparable, dated equity close enter the session attribution.
export function heatSessionObservation(row,model) {
  if (row.navType === 'Mutual fund') return null;
  const cached = sessionCache.get(row);
  if (cached && cached.date === model.date) return cached.observation;
  const quotes = row.positions.filter(p => p.quoteDate === model.date && p.previousClose > 0 &&
    Number.isFinite(p.day_chg) && Number.isFinite(p.cur_value));
  const impact = quotes.reduce((total,p) => total+p.day_chg,0);
  const value = quotes.reduce((total,p) => total+p.cur_value,0);
  const prior = value-impact;
  const observation = quotes.length && prior>0 ? {row,impact,value,prior,move:100*impact/prior,count:quotes.length} : null;
  sessionCache.set(row,{date:model.date,observation});
  return observation;
}

export function heatMetric(row,key,period,model) {
  if (key === 'period') key = period;
  if (key === '1D' || key === 'today') {
    return row.navType !== 'Mutual fund' ? heatSessionObservation(row,model)?.move ?? null : numberOrNull(row.navMove);
  }
  if (heatHorizons.includes(key)) return numberOrNull(model.periods?.[row.isin]?.[key]?.[0]);
  if (key === 'sessionPnl') return heatSessionObservation(row,model)?.impact ?? null;
  if (key === 'openPnl') return numberOrNull(row.gain);
  if (key === 'weight' && !Number.isFinite(row.value)) return null;
  return numberOrNull(row[key]);
}

export function heatFormat(key,value) {
  if (!Number.isFinite(value)) return '—';
  if (isHeatAmount(key)) return cash(value,{signed:true,compact:false});
  const magnitude = Math.abs(value);
  const digits = magnitude > 0 && magnitude < .005 ? Math.min(8,Math.ceil(-Math.log10(magnitude))) : 2;
  if (!percentFormats.has(digits)) percentFormats.set(digits,new Intl.NumberFormat('en-US',{
    minimumFractionDigits:digits,maximumFractionDigits:digits,
  }));
  const sign = value<0 ? '−' : value>0 && key!=='weight' ? '+' : '';
  return sign+percentFormats.get(digits).format(magnitude)+'%';
}

const dates = (first,last) => [first,last].filter(Boolean).map(day=>when(day)).join(' – ');
const coverage = (amount,total) => total > 0 && Number.isFinite(amount) ? pct(100*amount/total,1) : '—';
const accountCount = (eligible,total) => eligible+' of '+total+' account position'+(total===1?'':'s');
const fund = row => row.asset !== 'Equity';

export function heatBasis(row,key,period,model) {
  if (key === 'period') key = period;
  if (heatHorizons.includes(key)) {
    const observation = model.periods?.[row.isin]?.[key];
    if (!observation) return 'No comparable archived observations';
    const [,first,last,basis] = observation;
    const description = basis==='Price return' ? 'Cumulative price return, excluding dividends'
      : basis==='NAV return' ? 'Cumulative NAV return' : basis;
    return [description,dates(first,last)].filter(Boolean).join(' · ');
  }
  if (key === 'today' || key === '1D') {
    if (row.navType==='Mutual fund') return Number.isFinite(row.navMove)
      ? 'Latest published NAV change · '+dates(row.previousNavDate,row.valuationMarkDate)
      : 'Prior published NAV unavailable';
    const obs = heatSessionObservation(row,model);
    if (!obs) return 'No comparable exchange close on '+when(model.date)+(row.displayPriceDate?' · last mark '+when(row.displayPriceDate):'');
    return 'Exchange close vs previous close · '+when(model.date)+(obs.count<row.positions.length?' · '+accountCount(obs.count,row.positions.length):'');
  }
  if (key === 'sessionPnl') {
    if (row.navType==='Mutual fund') return 'A comparable exchange session is unavailable for this fund.';
    return heatBasis(row,'today',period,model);
  }
  if (key === 'xirr') {
    if (!Number.isFinite(row.xirr)) return 'Eligible dated purchases unavailable';
    return (row.inheritedBasis?'Dated lots include inherited or statement cost':'Dated open lots')+' · through '+when(model.date);
  }
  if (key === 'tradeXirr') return Number.isFinite(row.tradeXirr)
    ? 'Reconciled exchange purchases · through '+when(model.date)
    : 'No eligible reconciled exchange purchases';
  if (key === 'gainPct' || key === 'openPnl') {
    if (!row.costCount) return 'Recorded open cost unavailable';
    if (key === 'gainPct' && !row.cost) return 'Return undefined on zero recorded cost';
    return 'Open cost basis · '+accountCount(row.costCount,row.positions.length);
  }
  return 'Share of the selected portfolio’s marked value · '+when(model.date);
}

const fact = (term,value) => '<div><dt>'+e(term)+'</dt><dd>'+e(value)+'</dd></div>';
const detail = (title,content,expanded=false) => '<details class="hm-ins-detail"'+(expanded?' open':'')+'><summary>'+e(title)+
  svg('ChevronDown',14)+'</summary>'+content+'</details>';

export function heatInspector(row,{model,metric,period,privateMode=false}) {
  if (!row) return '<section class="hm-inspector hm-ins-empty"><h3>Security details</h3><p>Select a security to inspect its position and returns.</p></section>';
  const active = privateMode && isHeatAmount(metric) ? 'xirr' : metric;
  const value = heatMetric(row,active,period,model);
  const amount = (v,options={}) => cash(v,{compact:false,privateMode,...options});
  const units = v => privateMode ? '••' : quantity(v);
  const equity = !fund(row);
  const fundNav = row.navType==='Mutual fund';
  const converted = equity && row.valuationUnitFactor > 0 && row.valuationUnitFactor !== 1;
  const unitName = equity ? 'Shares' : 'Fund units';
  const quoteLabel = row.exchangePrice!=null ? 'Market price' : fundNav ? 'NAV' : 'Position mark';
  const price = v => cash(v,{compact:false,maxDigits:equity && v>=10 ? 2 : 4});
  const sector = equity ? row.sector || 'Unclassified' : row.navType;
  const identity = [ticker(row),sector].filter(Boolean).join(' · ');
  const badge = (key,label) => '<div><dt>'+e(label)+'</dt><dd>'+e(heatFormat(key,heatMetric(row,key,period,model)))+'</dd></div>';
  const unitRows = fact(converted?'Current equivalent shares':unitName,units(row.heldUnits))+
    (converted?fact('Custody shares',units(row.qty)):'');
  const positionFacts = unitRows+
    fact(quoteLabel,price(row.displayPrice))+
    fact(row.marketQuote?'Exchange close date':'Mark date',when(row.displayPriceDate))+
    (fundNav?fact('Position NAV',price(row.valuationMark)+' · '+when(row.valuationMarkDate)):'')+
    fact('Average buy / '+(equity?'share':'unit'),amount(row.averageBuy,{maxDigits:4}))+
    fact('Recorded open cost',amount(row.amountInvested))+
    fact('Cost source',row.costSource || 'Unavailable')+
    fact('Market value',amount(row.value))+fact('Portfolio weight',heatFormat('weight',heatMetric(row,'weight',period,model)))+
    fact('Session P&L',amount(heatMetric(row,'sessionPnl',period,model),{signed:true}))+
    fact('Unrealized P&L',amount(heatMetric(row,'openPnl',period,model),{signed:true}));
  const notes = [];
  if (row.displayPriceDate && row.displayPriceDate < model.date) {
    notes.push((fundNav?'Latest published NAV':'Carried valuation mark')+' dated '+when(row.displayPriceDate)+'.');
  }
  if (converted) notes.push(quantity(row.valuationUnitFactor)+' current shares per custody share'+(row.valuationAction?.date?' from '+when(row.valuationAction.date):'')+'.');
  if (row.averageCoverage < .99999) notes.push('Average buy uses the '+pct(100*row.averageCoverage,1)+' of units with a recorded cost.');
  if (fund(row) && Number.isFinite(row.navMove)) notes.push(heatBasis(row,'today',period,model)+'.');
  const xirrDate = model.date;
  const coverageFacts =
    fact('Cost coverage by value',coverage(row.coveredValue,row.value))+
    fact('Cost-covered positions',accountCount(row.costCount,row.positions.length))+
    fact('XIRR coverage by value',coverage(row.xirrValue,row.value))+
    fact('Lot valuation date',when(xirrDate))+
    fact('Trade-backed XIRR',heatFormat('tradeXirr',row.tradeXirr))+
    fact('Trade XIRR coverage',coverage(row.tradeXirrValue,row.value));
  const evidence = '<dl class="hm-ins-facts">'+coverageFacts+'</dl><p>'+e(heatBasis(row,'xirr',period,model))+'.</p>';
  const breaks = (row.returnBreaks??[]).map(([day,event])=>'<li>'+e(when(day))+' · '+e(event)+'</li>').join('');
  return '<section class="hm-inspector" aria-label="Selected security details" data-hm-inspected="'+e(row.isin)+'">'+
    '<header><h3>'+e(nameOf(row))+'</h3><p>'+e(identity)+'</p></header>'+
    '<div class="hm-ins-reading"><span>'+e(heatMetricLabel(active,period))+'</span><strong>'+e(heatFormat(active,value))+'</strong>'+
    '<small>'+e(heatBasis(row,active,period,model))+'</small></div>'+
    '<button type="button" class="hm-ins-research" data-security="'+e(row.isin)+'">'+svg('BookOpen',15)+' Open research '+svg('ChevronRight',14)+'</button>'+
    '<dl class="hm-ins-strip">'+badge('xirr','XIRR')+badge('today',fundNav?'NAV change':'Session change')+badge('gainPct','Open return')+'</dl>'+
    detail('Position','<dl class="hm-ins-facts">'+positionFacts+'</dl>'+notes.map(n=>'<p>'+e(n)+'</p>').join(''),true)+
    detail('Return evidence',evidence)+
    (breaks?detail('Corporate-action breaks','<p>Market returns spanning these events are unavailable.</p><ul>'+breaks+'</ul>',true):'')+
    '</section>';
}

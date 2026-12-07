import {cash, escape as e, ink, pct, when} from './format.js';
import {by} from './model.js';

const dayMs = 86400000;
const isoTime = value => Date.parse(value+'T00:00:00Z');

export function monthsBefore(value, months) {
  const date = new Date(isoTime(value));
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth()-months);
  const last = new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
  date.setUTCDate(Math.min(day,last));
  return date.toISOString().slice(0,10);
}

export function openUnitCost(position) {
  if(!Number.isFinite(position.cost_value) || !(position.qty>0)) return null;
  // Brokers round the total to cents. A reconciled lot amount may retain more precision.
  const lots=position.lotFlows;
  const lotCost=lots?.length?lots.reduce((total,lot)=>total+lot.amount,0):null;
  return lotCost!=null && Math.abs(lotCost-position.cost_value)<=.0050001 ? lotCost : position.cost_value;
}

export function attachAnalytics(model, analytics) {
  const reports = analytics?.realized ?? {};
  const records = model.selected.flatMap(a=>(reports[a.number]??[]).map(record=>({...record,account:a.label})));
  const byIsin = by(records,'isin');
  model.dividendStatements=model.selected.flatMap(a=>analytics?.dividends?.[a.number]?[{...analytics.dividends[a.number],account:a.number}]:[]);
  if (model.scope==='all' && analytics?.dividends?.[0]) model.dividendStatements.push({...analytics.dividends[0],account:0});
  model.realizedRecords = records;
  const realizedAmounts = records.map(r=>r.gain).filter(Number.isFinite);
  model.reportedRealized = model.us?.reportedRealized ?? (model.us?.realizedComplete && realizedAmounts.length ? realizedAmounts.reduce((total,n)=>total+n,0) : null);
  model.periods = analytics?.closeDate === (model.selected[0]?.meta?.closeDate ?? model.date) ? analytics?.periods ?? {} : {};
  for(const row of model.rows){
    const basisPositions = row.positions.filter(p=>Number.isFinite(p.cost_value)&&p.qty>0);
    const costUnits = basisPositions.reduce((total,p)=>total+p.qty,0);
    row.amountInvested = costUnits > 0 ? basisPositions.reduce((total,p)=>total+p.cost_value,0) : null;
    row.averageCost = costUnits > 0 ? row.amountInvested/costUnits : null;
    row.averageCoverage = costUnits / row.qty;
    row.realizedRecords = byIsin.get(row.isin) ?? [];
    row.reportedRealized = row.realizedRecords.length ? row.realizedRecords.reduce((total,p)=>total+p.gain,0) : null;
    const quote=analytics?.etfQuotes?.[row.isin];
    row.marketQuote=quote?.date===model.date?quote:null;
    const listed = row.navType !== 'Mutual fund';
    const action = analytics?.unitActions?.[row.isin];
    const factor = action && row.quoteDate >= action.date ? action.factor : row.valuationUnitFactor ?? 1;
    row.valuationUnitFactor = factor;
    row.valuationAction = action ?? null;
    row.returnBreaks = analytics?.returnBreaks?.[row.isin] ?? [];
    row.valuationMark = row.cmp;
    row.valuationMarkDate = row.quoteDate;
    row.valuationBasis = listed ? 'Market price in USD' : 'Fund NAV in USD';
    row.exchangePrice = listed && row.cmp > 0
      ? Number((row.cmp / factor).toFixed(4)) : row.marketQuote?.price ?? null;
    row.exchangePriceDate = row.exchangePrice == null ? null : row.quoteDate ?? row.marketQuote?.date ?? null;
    row.exchangeMove = row.exchangePrice != null ? row.move ?? row.marketQuote?.move ?? null : null;
    row.sameDatePremium = row.navType==='ETF' && row.nav != null && row.marketQuote && row.exchangePriceDate === row.valuationMarkDate && row.valuationMark > 0
      ? 100 * (row.exchangePrice / row.nav - 1) : null;
    row.equivalentUnits = listed ? row.qty * factor : null;
    // Put cost and quantity on the same unit basis as the displayed quote.
    row.heldUnits = row.equivalentUnits ?? row.qty;
    const totalUnitCost=basisPositions.reduce((total,p)=>total+openUnitCost(p),0);
    row.averageBuy = costUnits>0 ? totalUnitCost/(costUnits*factor) : null;
    row.displayPrice = row.exchangePrice ?? row.valuationMark;
    row.displayPriceDate = row.exchangePriceDate ?? row.valuationMarkDate;
    row.listedMove = row.exchangePrice != null ? row.exchangeMove : listed ? null : row.navMove;
    row.sessionReturn = listed ? row.move : row.navMove;
  }
}

export function marketXirr(points, discontinuity) {
  const series = points.filter(p=>Number.isFinite(p[2]) && p[2]>0);
  if(series.length<2) return [];
  const last = series.at(-1);
  return [['1Y',12],['3Y',36],['5Y',60],['10Y',120],['All time',null]].map(([label,months])=>{
    const target = months===null ? '' : monthsBefore(last[0],months);
    const first = months===null ? series[0] : series.findLast(p=>p[0]<=target);
    const gap = first&&target ? (isoTime(target)-isoTime(first[0]))/dayMs : 0;
    const years = first ? (isoTime(last[0])-isoTime(first[0]))/(365*dayMs) : 0;
    const breaks=Array.isArray(discontinuity?.[0]) ? discontinuity : discontinuity ? [discontinuity] : [];
    const affected=breaks.find(event=>first?.[0]<event[0] && last[0]>=event[0]);
    const rate = !affected && years>0 && gap<=35 ? Math.expm1(Math.log(last[2]/first[2])/years)*100 : null;
    return {label,first:first?.[0],last:last[0],rate,reason:affected?.[1]??null};
  });
}

export function overviewReturns(state,model) {
  const covered = pct(model.xirrCoverage,1);
  const returnCoverage = model.total > 0 ? pct(model.knownValue/model.total*100,1) : '—';
  const receipts=model.dividendStatements ?? [];
  const cashDividend=receipts.length?receipts.reduce((total,r)=>total+r.total,0):null;
  const note=receipts.length===1?
    receipts[0].count+ ' dividend records · '+when(receipts[0].from,{month:'short',year:'numeric'})+'–'+when(receipts[0].through,{month:'short',year:'numeric'}):
    receipts.length?receipts.reduce((total,r)=>total+r.count,0)+' dividend records in imported activity':'Cash dividend ledger required';
  const cashReturns = [
    ['Dividend receipts',cash(cashDividend,{compact:false,privateMode:state.privateMode}),note,cashDividend===null?'':'positive'],
    ['Reported realized P&L',cash(model.reportedRealized,{signed:true,privateMode:state.privateMode}),Number.isFinite(model.reportedRealized)?'Realized equity P&L reported by Robinhood':'Realized gain records unavailable',ink(model.reportedRealized)],
  ];
  return '<section class="card return-panel" aria-labelledby="return-title"><header class="card-head"><div><h2 id="return-title">Investment returns</h2>'+
    '<p>Open positions and verified statement records</p></div><button class="quiet" data-action="page" data-value="diagnostics">View diagnostics ↗</button></header>'+
    '<div class="return-bands"><div class="return-cards">'+cashReturns.map(([label,value,note,cls])=>'<div><span>'+label+'</span><strong class="'+cls+'">'+value+'</strong><small>'+e(note)+'</small></div>').join('')+
    '<div><span>Account XIRR</span><strong>'+pct(model.us?.accountXirr,2,true)+'</strong><small>Dated account cash flows and reconciled valuations.</small><button class="quiet" data-action="page" data-value="sources">Check records</button></div></div>'+
    '<div class="return-observed">'+[
      ['Open-lot XIRR',pct(model.xirr,2,true),covered+' of portfolio value · may include inherited costs',ink(model.xirr)],
      ['Trade-backed XIRR',pct(model.tradeXirr,2,true),pct(model.tradeXirrCoverage,1)+' of portfolio value · dated exchange trades',ink(model.tradeXirr)],
      ['Unrealized return',pct(model.gainPct,2,true),returnCoverage+' of portfolio value · known cost',ink(model.gainPct)],
    ].map(([label,value,note,cls])=>'<div><span>'+e(label)+'</span><strong class="'+cls+'">'+value+'</strong><small>'+e(note)+'</small></div>').join('')+'</div></div></section>';
}

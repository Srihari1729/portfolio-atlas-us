import {cash, escape as e, ink, nameOf, pct, shortName, svg, ticker, when} from './format.js';
import {percent} from './model.js';

function assetMix(model) {
  const equity = percent(model.equityValue, model.total);
  const funds = percent(model.fundValue, model.total);
  const cashPct = percent(model.us?.cash, model.total);
  const ring = cashPct>0 && equity>=0 && funds>=0 ? ' style="background:conic-gradient(from -60deg,var(--foam) 0 '+equity+'%,#f2f6ff '+equity+'% '+(equity+funds)+'%,#ccb68b '+(equity+funds)+'% 100%)"' : '';
  const legend = (type, label, weight, color) =>
    '<button class="mix-key" data-action="asset" data-value="'+type+'"><i class="'+color+'"></i><span>'+label+'</span><b>'+pct(weight,1)+'</b>'+svg('ChevronRight',12)+'</button>';
  return '<div class="folio-mix"><div class="mix-dial" aria-hidden="true" style="--equities:'+(equity ?? 0)+'%">'+
    '<span class="mix-ticks"></span><span class="mix-ring"'+ring+'></span><span class="mix-center"><b>'+model.rows.length+'</b><small>holdings</small></span></div>'+
    '<div class="mix-legend"><button class="mix-heading" data-action="allocation">Asset allocation '+svg('ArrowUpRight',14)+'</button>'+
    legend('Equity','Stocks & other',equity,'mix-equity')+legend('MF/ETF','Funds & ETFs',funds,'mix-funds')+(cashPct>0?'<button class="mix-key" data-action="page" data-value="sectors"><i style="background:#ccb68b"></i><span>Cash</span><b>'+pct(cashPct,1)+'</b>'+svg('ChevronRight',12)+'</button>':'')+'</div></div>';
}

export function valuationHero(state, model) {
  const money = (amount,options={}) => cash(amount,{...options,privateMode:state.privateMode});
  const intraday = model.selected.some(account => account.meta?.live?.market === 'open');
  const heroAmount = money(model.total).replace(/([KMB])$/,'<span class="folio-unit">$1</span>');
  const asOf = intraday ? 'Intraday · '+e(model.snapshotTime[0]) : model.us?.available && model.date ? 'Valued '+when(model.date)+' · ET' : 'Connect Robinhood or import a report';
  const metric = (label,value,note,tone='') =>
    '<div class="folio-metric"><span>'+label+'</span><strong class="'+tone+'">'+value+'</strong><small>'+note+'</small></div>';
  return '<section class="folio-summary" aria-label="Portfolio metrics"><div class="folio-banner">'+
    '<div class="folio-position"><span class="folio-label">Portfolio value</span><strong class="folio-value" title="'+money(model.total,{compact:false})+'">'+heroAmount+'</strong>'+
    '<span class="folio-date">'+asOf+'</span><button class="folio-history" data-action="page" data-value="history">'+svg('ChartLine',15)+'Fixed-basket history'+svg('ChevronRight',13)+'</button></div>'+
    assetMix(model)+'</div><div class="folio-metrics">'+
    metric('Session P&L',money(model.session,{signed:true}),pct(model.sessionPct,2,true)+' on comparable marks',ink(model.session))+
    metric('Unrealized P&L',money(model.gain,{signed:true}),pct(model.gainPct,2,true)+' on known cost',ink(model.gain))+
    metric('Cost basis',money(model.cost),pct(percent(model.knownValue,model.total),0)+' of market value covered')+
    '</div></section>';
}

export function largestHoldings(state, model) {
  const rows=model.rows.filter(row=>row.value>0).slice(0,5);
  const rowHtml = rows.map((row,i) => '<button class="leader-row" data-security="'+e(row.isin)+'" aria-label="Research '+e(nameOf(row))+'">'+
    '<span class="leader-rank">'+String(i+1).padStart(2,'0')+'</span><span class="leader-security"><b>'+e(shortName(row))+'</b><small>'+e(ticker(row))+'</small></span>'+
    '<span class="leader-weight"><b>'+pct(row.weight,1)+'</b><i><i style="width:'+(rows[0].weight>0?row.weight/rows[0].weight*100:0)+'%"></i></i></span>'+
    '</button>').join('');
  return '<article class="card overview-holdings"><header class="card-head"><div><h2>Largest holdings</h2><p>Ranked by share of market value</p></div>'+
    '<button class="quiet" data-action="page" data-value="holdings">View all '+svg('ArrowUpRight',14)+'</button></header>'+
    '<div class="leader-list">'+(rowHtml||'<p>No valued positions in this portfolio.</p>')+'</div>'+
    '<footer class="card-foot"><span>Top 10 positions</span><b>'+pct(model.top10,1)+' of portfolio</b></footer></article>';
}

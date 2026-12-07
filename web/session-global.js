import {escape as e, ink, num, pct, svg, when} from './format.js';

function sparkline(points) {
  const values=points.map(p=>p[1]);
  const lo=Math.min(...values), span=Math.max(...values)-lo || 1;
  const coordinates=values.map((v,i)=>(2+68*i/(values.length-1)).toFixed(1)+','+(23-20*(v-lo)/span).toFixed(1));
  return '<svg viewBox="0 0 72 26" class="world-spark" aria-hidden="true"><polyline fill="none" vector-effect="non-scaling-stroke" stroke="currentColor" stroke-width="1.5" points="'+coordinates.join(' ')+'"/></svg>';
}

function quoteRow(row) {
  const points=row.points;
  const [date,last]=points.at(-1);
  const [priorDay,prior]=points.at(-2);
  const yieldQuote=row.unit==='yield';
  const diff=yieldQuote?(last-prior)*100:(last/prior-1)*100;
  const move=yieldQuote?(diff>0?'+':'')+diff.toFixed(1)+' bp':pct(diff,2,true);
  const level=(row.unit==='USD'?'$':'')+num(last)+(yieldQuote?'%':'');
  const hint=e(when(priorDay)+' to '+when(date)+' · view price history');
  return '<a href="'+e(row.source)+'" target="_blank" rel="noopener noreferrer" title="'+hint+'" class="global-quote">'+
    '<span class="global-identity"><b>'+e(row.name)+'</b><small>'+e(row.description)+'</small></span>'+
    sparkline(points)+'<span class="global-numbers"><b>'+level+'</b><span class="'+ink(diff)+'">'+move+'</span></span></a>';
}

function flows(data) {
  if(!data?.rows?.length) return '<div class="institutional-flows"><header><h3>US fund flows</h3><a class="quiet" href="https://www.ici.org/research/stats/combined_flows" target="_blank" rel="noopener noreferrer">ICI weekly release '+svg('ArrowUpRight',13)+'</a></header><p class="small-note">Weekly estimates are unavailable in this snapshot.</p></div>';
  const dollars=value=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',notation:'compact'}).format(Math.abs(value));
  return '<div class="institutional-flows"><header><h3>US fund flows</h3><a class="quiet" href="'+e(data.source)+'" target="_blank" rel="noopener noreferrer">Investment Company Institute '+svg('ArrowUpRight',13)+'</a></header>'+
    data.rows.map(row=>'<div><span><b>'+e(row.category)+'</b><small>Net fund flows and ETF issuance · period ended '+when(data.date)+'</small></span><strong class="'+ink(row.netValue)+'">'+(row.netValue>0?'Inflow ':row.netValue<0?'Outflow ':'Net ')+dollars(row.netValue)+'</strong></div>').join('')+'</div>';
}

export function globalMarkets(session) {
  const rows=session?.globalMarkets?.rows;
  const cashFlows=session?.globalMarkets?flows(session?.institutionalFlows):'';
  if(!rows?.length && !cashFlows) return '';
  const regions=[['Asia','Local exchange closes'],['Europe','Local exchange closes'],['United States','Local exchange closes'],['Rates & commodities','Local daily observations']];
  return '<article class="card global-board ss-section" id="session-global" tabindex="-1"><header class="card-head"><div><h2>Global markets</h2><p>Local closes for '+when(session.date)+' · daily changes versus the preceding observation</p></div></header>'+
    '<div class="global-regions">'+regions.map(([region,timing])=>{
      const quotes=(rows??[]).filter(r=>r.region===region);
      return quotes.length?'<section class="global-region"><header><h3>'+e(region)+'</h3><small>'+timing+'</small></header>'+quotes.map(quoteRow).join('')+'</section>':'';
    }).join('')+'</div>'+cashFlows+
    '<footer class="card-foot"><span>Lines show the last 21 reported closes. Select an instrument for its source history.</span></footer></article>';
}

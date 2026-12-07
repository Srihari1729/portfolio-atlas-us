import {empty, escape as e, fixed, ink, pct, svg, when} from './format.js';
import {attachChartMeasure} from './chart-measure.js';
import {monthsBefore} from './attribution.js';
import {by} from './model.js';
import {pageHeader, tabs} from './views.js';

const average = values => values.reduce((a,b)=>a+b,0)/values.length;
const moment = (a,b) => {
  const ma=average(a), mb=average(b);
  return a.reduce((s,v,i)=>s+(v-ma)*(b[i]-mb),0)/(a.length-1);
};
const ratio = (a,b) => b>1e-12 ? a/b : null;
const msDay = 86400000;
const periods = [['.25','3M'],['.5','6M'],['1','1Y'],['3','3Y'],['5','5Y']];

export function pairedMarks(points, risk, benchmark, start, minimum) {
  const available = new Map(benchmark.points.filter(p=>p[1]>0).map(p=>[p[0],p[1]]));
  const links = new Map(risk.map(link=>[link[0], link]));
  let connected = [], previous = null, earliest = null, skipped = 0;
  let factor = 1, coverage = 100, carried = 0, count = Infinity, actions = [], valid = true;
  for (const point of points) {
    if (point.date < start) continue;
    if (previous) {
      const [,rate, matched, carry, eligible, excluded] = links.get(point.date) ?? [];
      valid &&= Number.isFinite(rate) && matched >= minimum;
      if (valid) {
        factor *= 1 + rate;
        coverage = Math.min(coverage, matched);
        carried = Math.max(carried, carry);
        count = Math.min(count, eligible);
        actions.push(...excluded);
      }
    }
    if (!available.has(point.date)) continue;
    earliest ??= point.date;
    const close = available.get(point.date);
    if (!previous || !valid) {
      if (previous) skipped++;
      connected = [{date:point.date, value:point.value, close, coverage:null, carried:null, count:null, actions:[]}];
    } else {
      connected.push({date:point.date, value:point.value, close, coverage, carried, count,
        actions:[...new Set(actions)], daily:factor - 1, peerDaily:close / previous.close - 1});
    }
    previous = {close};
    factor = 1;
    coverage = 100;
    carried = 0;
    count = Infinity;
    actions = [];
    valid = true;
  }
  return {connected, earliest, skipped};
}

export function diagnosticWindow(history, benchmark, scope, range, hurdle, minimumCoverage = 95) {
  const data = history?.scopes?.[scope];
  if (!data?.risk?.length || !benchmark?.points?.length) return null;
  const points = data.points;
  const target = !benchmark.unit && periods.some(([item])=>item===range) ? range : null;
  const requestedStart = target ? monthsBefore(points.at(-1).date,Number(target)*12) : null;
  const {connected:combined, earliest, skipped} = pairedMarks(points, data.risk, benchmark, requestedStart ?? '', minimumCoverage);
  if(combined.length<31) return null;
  const intervals=combined.slice(1);
  const portfolio=intervals.map(row=>row.daily);
  const index=intervals.map(row=>row.peerDaily);
  const active=portfolio.map((value,i)=>value-index[i]);
  const first=combined[0].date, last=combined.at(-1).date;
  const days=(Date.parse(last)-Date.parse(first))/msDay;
  const annual=benchmark.unit ? intervals.length*365/days : 252;
  const rf=Math.expm1(Math.log1p(hurdle/100)/annual);
  const mu=average(portfolio), peer=average(index);
  const sigma=Math.sqrt(moment(portfolio,portfolio));
  const peerSigma=Math.sqrt(moment(index,index));
  const covariance=moment(portfolio,index);
  const beta=ratio(covariance,peerSigma**2);
  const corr=ratio(covariance,sigma*peerSigma);
  const downside=Math.sqrt(average(portfolio.map(r=>Math.min(0,r-rf)**2)));
  const tracking=Math.sqrt(moment(active,active));
  let level=100;
  for (const row of combined) {
    if (Number.isFinite(row.daily)) level *= 1+row.daily;
    row.growth=level;
    row.peerGrowth=100*row.close/combined[0].close;
  }
  const ret=combined.at(-1).growth/100-1;
  const peerRet=combined.at(-1).peerGrowth/100-1;
  const cagr=Math.expm1(Math.log1p(ret)*365/days);
  const peerCagr=Math.expm1(Math.log1p(peerRet)*365/days);
  let high=combined[0], peerHigh=high, maxDD=0, peerDD=0, peak=high, trough=high;
  for(const row of combined) {
    if(row.growth>=high.growth) high=row;
    if(row.close>=peerHigh.close) peerHigh=row;
    row.drawdown=100*(row.growth/high.growth-1);
    row.peerDrawdown=100*(row.close/peerHigh.close-1);
    if(row.drawdown<maxDD){maxDD=row.drawdown;peak=high;trough=row;}
    peerDD=Math.min(peerDD,row.peerDrawdown);
  }
  const recovered=maxDD<0?combined.find(row=>row.date>trough.date&&row.growth>=peak.growth):null;
  const rollingLength=63;
  for(let i=rollingLength;i<combined.length;i++){
    const basket=portfolio.slice(i-rollingLength,i);
    const bench=index.slice(i-rollingLength,i);
    combined[i].rollingPortfolioVol=100*Math.sqrt(moment(basket,basket)*annual);
    combined[i].rollingBenchmarkVol=100*Math.sqrt(moment(bench,bench)*annual);
    combined[i].rollingBeta=ratio(moment(basket,bench),moment(bench,bench));
  }
  const sorted=[...portfolio].sort((a,b)=>a-b);
  const tailN=Math.ceil(sorted.length*.05);
  const conditional=-average(sorted.slice(0,tailN))*100;
  const months = [...by(combined,p=>p.date.slice(0,7)).values()].map(group=>group.at(-1));
  const monthly = months.slice(1).map((row,i)=>({date:row.date,p:row.growth/months[i].growth-1,b:row.close/months[i].close-1}));
  const completeMonths=monthly.filter(row=>row.date.slice(0,7)!==combined.at(-1).date.slice(0,7));
  const capture = direction => {
    const selected=completeMonths.filter(p=>direction*p.b>0);
    const comp=key=>selected.reduce((value,p)=>value*(1+p[key]),1)**(1/selected.length)-1;
    return selected.length>=3 ? ((ratio(comp('p'),Math.abs(comp('b')))??NaN)*100*direction) : null;
  };
  return {scope,range,minimumCoverage,combined,portfolio,index,monthly,first,last,days,requestedStart,skipped,annual,
    benchmarkLimited:requestedStart!==null && Date.parse(earliest)-Date.parse(requestedStart)>5*msDay,
    coverageLimited:first>earliest, coverage:Math.min(...intervals.map(p=>p.coverage)),
    carried:Math.max(...intervals.map(p=>p.carried)), actions:[...new Set(intervals.flatMap(p=>p.actions))],
    ret:100*ret,peerRet:100*peerRet,cagr:100*cagr,peerCagr:100*peerCagr,
    vol:100*sigma*Math.sqrt(annual),downVol:100*downside*Math.sqrt(annual),
    sharpe:ratio((mu-rf)*Math.sqrt(annual),sigma),sortino:ratio((mu-rf)*Math.sqrt(annual),downside),
    beta,alpha:beta===null?null:100*annual*(mu-rf-beta*(peer-rf)),corr,rSquared:corr===null?null:100*corr**2,
    tracking:100*tracking*Math.sqrt(annual), ir:ratio(average(active)*Math.sqrt(annual),tracking),
    win:100*portfolio.filter(r=>r>0).length/portfolio.length,maxDD,peerDD,peak:peak.date,trough:trough.date,recovered:recovered?.date,
    calmar:ratio(cagr,-maxDD/100), currentDD:combined.at(-1).drawdown,
    var95:Math.max(0,-sorted[tailN-1]*100), es95:Math.max(0,conditional),
    best:100*sorted.at(-1),worst:100*sorted[0], upCapture:capture(1),downCapture:capture(-1)};
}

const percent = value=>pct(value,2,true);
const multiple = value=>Number.isFinite(value)?fixed(value,2)+'×':'—';
const score = (label,value,note,cls='') => '<div class="risk-cell"><span>'+e(label)+'</span><strong class="'+cls+'">'+value+'</strong><small>'+e(note)+'</small></div>';
const group = (title,detail,items) => '<article class="card risk-block"><header class="card-head"><div><h2>'+title+'</h2><p>'+detail+'</p></div></header><div class="risk-metrics">'+items.join('')+'</div></article>';

function monthlyGrid(metrics) {
  const years = by(metrics.monthly,r=>r.date.slice(0,4));
  const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return '<article class="card calendar-risk"><header class="card-head"><div><h2>Monthly return calendar</h2><p>Fixed basket changes · current month shown through the last matched close</p></div></header>'+
    '<div class="table-scroll" tabindex="0" aria-label="Monthly basket returns"><table><thead><tr><th scope="col">Year</th>'+names.map(m=>'<th scope="col">'+m+'</th>').join('')+'</tr></thead><tbody>'+
    [...years].reverse().map(([year,rows])=>{
      const lookup=new Map(rows.map(r=>[Number(r.date.slice(5,7)),r]));
      return '<tr><th scope="row">'+year+'</th>'+names.map((_,i)=>{
        const row=lookup.get(i+1);
        const val=row?.p*100;
        const strength=Math.min(38,Math.abs(val||0)*3.5);
        return '<td title="'+(row?'Benchmark '+percent(row.b*100)+' through '+when(row.date):'No paired month end')+'" class="'+ink(val)+'"'+
          (row?' style="--risk-cell:color-mix(in srgb,var(--'+(val<0?'loss':'gain')+') '+strength+'%,transparent)"':'')+'>'+percent(val)+'</td>';
      }).join('')+'</tr>';
    }).join('')+'</tbody></table></div></article>';
}

export function diagnostics(state,model,benchmarks,metrics) {
  const heading=pageHeader(state);
  const bench=state.riskBenchmark;
  const bullion=benchmarks[bench]?.unit;
  const horizon=periods.some(([item])=>item===state.riskRange)?state.riskRange:'1';
  const controls='<div class="risk-controls">'+(bullion?'<span class="risk-input">Available bullion history</span>':tabs('risk-range',periods,horizon))+
    '<label class="risk-input"><span>Benchmark</span><select data-action="risk-benchmark">'+Object.keys(benchmarks).map(name=>'<option '+(name===bench?'selected':'')+'>'+e(name)+'</option>').join('')+'</select></label>'+
    '<label class="risk-input"><span>Annual hurdle</span><select data-action="risk-hurdle">'+[0,2,4,6,8,10,12].map(n=>'<option value="'+n+'" '+(n===state.riskHurdle?'selected':'')+'>'+n+'%</option>').join('')+'</select></label>'+
    '<label class="risk-input"><span>Min. coverage</span><select data-action="risk-coverage">'+[90,95,98,99].map(n=>'<option value="'+n+'" '+(n===state.riskCoverage?'selected':'')+'>'+n+'%</option>').join('')+'</select></label></div>';
  const intro='<section class="card risk-banner"><div><h2>Fixed-basket risk</h2><p>Linked returns for the current holdings in this view. Each interval uses the same eligible holdings at both ends.</p>'+
    (bullion?'<p>Commodity observations matched on US equity sessions · latest publication '+e(benchmarks[bench].rateSession??'session not reported')+' ET.</p>':'')+'</div>'+controls+'</section>';
  if(!metrics) return heading+intro+empty('Insufficient paired observations','At least 31 paired observations in a continuous run at the selected matched-coverage threshold are required.');
  const m=metrics;
  const interval=bullion?'paired observations':'paired session returns';
  const benchType=bullion?'Bullion rate · '+bullion:'Benchmark price index';
  const windowNote=(m.coverageLimited?' · shortened for matched coverage':'')+(m.benchmarkLimited?' · archive starts after the requested window':'');
  return heading+intro+
    '<div class="risk-highlight">'+score('Sortino ratio',multiple(m.sortino),'Excess return / downside deviation')+
    score('Beta',fixed(m.beta,2),'Paired-period sensitivity to '+bench)+
    score('Jensen alpha',percent(m.alpha),'Annualized regression intercept',ink(m.alpha))+
    score('Maximum drawdown',percent(m.maxDD),when(m.peak)+' → '+when(m.trough),ink(m.maxDD))+'</div>'+
    '<article class="card risk-chart-card"><header class="card-head"><div><h2>'+ ({growth:'Growth of 100',drawdown:'Drawdown from peak',volatility:'Rolling volatility'}[state.riskChart])+'</h2><p>'+when(m.first)+' – '+when(m.last)+' · '+m.portfolio.length+' '+interval+(state.riskChart==='volatility'?' · 63-observation annualized window':'')+windowNote+'</p></div>'+
    '<div class="risk-chart-actions">'+tabs('risk-chart',[['growth','Growth'],['drawdown','Drawdown'],['volatility','Volatility']],state.riskChart)+
    '<button class="quiet" data-action="risk-export" '+(state.privateMode?'disabled':'')+'>'+svg('Download',14)+' CSV</button></div></header>'+
    '<div class="risk-chart-key"><span><i></i> Fixed basket</span><span><i></i> '+e(bench)+'</span></div>'+
    (state.riskChart==='volatility'&&m.combined.length<=63?empty('Insufficient history for a 63-session window'):
      '<div id="risk-chart" class="risk-chart"></div>')+'<footer class="card-foot"><span>Minimum matched coverage '+pct(m.coverage,2)+' · at most '+pct(m.carried,2)+' carried NAV</span><span>'+e(benchType)+'</span></footer>'+
      (m.actions.length?'<p class="small-note">Affected holdings excluded from the interval across '+e(m.actions.join(', '))+'.</p>':'')+'</article>'+
    '<div class="risk-grid">'+
    group('Return profile','Listed securities and funds in the fixed basket',[
      score('Cumulative change',percent(m.ret),'Benchmark '+percent(m.peerRet),ink(m.ret)),
      score('Annualized change',percent(m.cagr),'Benchmark '+percent(m.peerCagr),ink(m.cagr)),
      score('Positive sessions',pct(m.win,1),'Share of paired sessions'),
      score('Best / worst period',percent(m.best)+' / '+percent(m.worst),'Observed extremes')])+
    group('Risk & tail behavior','Historical paired observations',[
      score('Annualized volatility',pct(m.vol,2),'Sample standard deviation'),
      score('Downside deviation',pct(m.downVol,2),'Below the '+state.riskHurdle+'% hurdle'),
      score('Period VaR · 95%',pct(m.var95,2),'Historical 5th-percentile loss'),
      score('Expected shortfall · 95%',pct(m.es95,2),'Mean loss in worst 5% of periods')])+
    group('Benchmark relationship',e(bench)+' · '+e(benchType),[
      score('Correlation',fixed(m.corr,2),'Pearson correlation'),
      score('R²',pct(m.rSquared,1),'Share of daily variance explained'),
      score('Tracking error',pct(m.tracking,2),'Annualized active volatility'),
      score('Rolling beta',fixed(m.combined.at(-1).rollingBeta,2),'Latest 63 paired sessions')])+
    group('Active return and capture',e(bench)+' · matched observations',[
      score('Cumulative active return',fixed(m.ret-m.peerRet,2)+' pp','Basket minus benchmark, percentage points',ink(m.ret-m.peerRet)),
      score('Information ratio',multiple(m.ir),'Active return / tracking error'),
      score('Upside capture',pct(m.upCapture,1),'Geometric up-month capture'),
      score('Downside capture',pct(m.downCapture,1),'Geometric down-month capture')])+
    group('Risk-adjusted performance','Annual hurdle '+state.riskHurdle+'%',[
      score('Sharpe ratio',multiple(m.sharpe),'Excess return / volatility'),
      score('Calmar ratio',multiple(m.calmar),'Annualized growth / maximum drawdown'),
      score('Current drawdown',percent(m.currentDD),'From the basket’s high',ink(m.currentDD)),
      score('Drawdown recovery',m.maxDD===0?'—':m.recovered?when(m.recovered):'Open',m.recovered?'Worst episode · regained peak':'Benchmark worst drawdown '+percent(m.peerDD))])+
    group('Concentration','Current positions · snapshot weights',[
      score('Top 10 weight',pct(model.top10,1),'Largest positions'),
      score('Effective holdings',fixed(model.effective,1),'Inverse of squared-weight sum'),
      score('Largest holding',pct(model.rows[0]?.weight,1),model.rows[0]?.label??'—'),
      score('Largest equity sector',pct(model.sector[0]?.weight,1),model.sector[0]?.name??'—')])+
    '</div>'+monthlyGrid(m)+
    '<details class="card risk-method"><summary>Method and coverage</summary><p>Each equity link requires observations on both sessions. Only intervals with sufficient matched prices enter the series. Linked returns use the same holdings and quantities at both endpoints. The minimum matched coverage is weighted by saved position value. The latest continuous run is displayed. '+m.skipped+' paired intervals failed the selected coverage rule in the requested window. Links between benchmark dates are compounded.</p><p>Annualized moments assume '+fixed(m.annual,0)+' observations per year'+(bullion?' from the observed bullion sampling cadence':'')+'. Distributions, cash, fees and changes in account holdings are outside the fixed-basket series. Portfolio XIRR and account total return require complete external cash flows, dated valuations and cash balances.</p></details>';
}

export function renderRiskChart(container, metrics, mode, benchmark) {
  const canvas=document.createElement('canvas');
  const tooltip=document.createElement('div');
  tooltip.className='chart-tooltip';
  tooltip.hidden=true;
  canvas.tabIndex=0;
  canvas.setAttribute('aria-label',({growth:'Growth of 100',drawdown:'Drawdown',volatility:'Rolling 63-session annualized volatility'}[mode])+' for fixed basket and '+benchmark+'. Use arrow keys to inspect dates.');
  container.replaceChildren(canvas,tooltip);
  const ctx=canvas.getContext('2d');
  const key={growth:'growth',drawdown:'drawdown',volatility:'rollingPortfolioVol'}[mode];
  const peer={growth:'peerGrowth',drawdown:'peerDrawdown',volatility:'rollingBenchmarkVol'}[mode];
  const points=metrics.combined.filter(point=>Number.isFinite(point[key]));
  const options=getComputedStyle(document.documentElement);
  const color=name=>options.getPropertyValue('--'+name).trim();
  const values=points.flatMap(p=>[p[key],p[peer]]);
  const lo=Math.min(...values), hi=Math.max(...values);
  const span=Math.max(hi-lo,1);
  let active=null, width=0, pad=0, measure;
  const x=index=>points.length===1 ? (pad+width-16)/2 : pad+(width-pad-16)*index/(points.length-1);
  const label=value=>mode==='growth'?fixed(value,0):pct(value,1);
  function paint(){
    width=container.clientWidth;
    const h=container.clientHeight;
    if(!width||!h)return;
    const dpr=devicePixelRatio||1;
    canvas.width=width*dpr;canvas.height=h*dpr;
    canvas.style.width=width+'px';canvas.style.height=h+'px';
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const top=12,bottom=h-31;
    pad=width<450?48:59;
    const y=value=>bottom-(bottom-top)*(value-lo)/span;
    ctx.font='11px "DM Sans", sans-serif';
    for(let i=0;i<=4;i++){
      const value=lo+span*i/4, line=y(value);
      ctx.strokeStyle=color('line');ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(pad,line);ctx.lineTo(width-16,line);ctx.stroke();
      ctx.fillStyle=color('muted');ctx.textAlign='right';ctx.fillText(label(value),pad-8,line+4);
    }
    for(const field of [peer,key]){
      ctx.strokeStyle=color(field===key?'accent':'blue');
      ctx.lineWidth=field===key?2:1.5;
      ctx.setLineDash(field===key?[]:[4,4]);
      ctx.beginPath();
      points.forEach((p,i)=>i?ctx.lineTo(x(i),y(p[field])):ctx.moveTo(x(i),y(p[field])));
      ctx.stroke();
      if(points.length===1){
        ctx.beginPath();ctx.arc(x(0),y(points[0][field]),field===key?3:4.5,0,Math.PI*2);
        ctx.fillStyle=color(field===key?'accent':'blue');ctx.fill();
      }
    }
    ctx.setLineDash([]);
    ctx.fillStyle=color('muted');
    const intervals=Math.min(points.length-1,width<450?2:5);
    for(let i=0;i<=intervals;i++){
      const j=intervals ? Math.round(i*(points.length-1)/intervals) : 0;
      ctx.textAlign=intervals===0?'center':i===intervals?'right':i===0?'left':'center';
      ctx.fillText(when(points[j].date,{month:'short',year:'2-digit'}),x(j),h-8);
    }
    measure?.paint(ctx);
    tooltip.hidden=active===null;
    if(active===null)return;
    const point=points[active], px=x(active);
    ctx.strokeStyle=color('quiet');ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke();
    tooltip.innerHTML='<b>'+when(point.date)+'</b><span>Fixed basket '+label(point[key])+'</span><span>'+e(benchmark)+' '+label(point[peer])+'</span>';
    tooltip.style.left=Math.max(0,Math.min(px+9,width-150))+'px';tooltip.style.top='20px';
  }
  canvas.addEventListener('pointermove',event=>{
    const x=event.clientX-canvas.getBoundingClientRect().left;
    active=Math.max(0,Math.min(points.length-1,Math.round((x-pad)/(width-pad-16)*(points.length-1))));paint();
  });
  canvas.addEventListener('pointerleave',()=>{active=null;paint();});
  canvas.addEventListener('blur',()=>{active=null;paint();});
  canvas.addEventListener('keydown',event=>{
    if(!['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return;
    event.preventDefault();
    active=event.key==='Home'?0:event.key==='End'?points.length-1:
      Math.min(points.length-1,Math.max(0,(active??points.length-1)+(event.key==='ArrowRight'?1:-1)));
    paint();
    canvas.setAttribute('aria-label',tooltip.innerText.replaceAll('\n','. '));
  });
  const riskMeasure=(first,last,field,growthField,series)=>{
    const start=points[first],end=points[last];
    const change=start[growthField]>0 ? 100*(end[growthField]/start[growthField]-1) : null;
    const growthChange=pct(change,2,true);
    if(mode==='growth')return {label:series,change:growthChange,tone:ink(change),
      detail:'Index level '+fixed(start[field],2)+' → '+fixed(end[field],2)};
    // Drawdowns can start at zero or below it. Both risk series are already in percent.
    const delta=end[field]-start[field];
    const relativeVol=mode==='volatility' && start[field]>0
      ? ' · relative volatility change '+pct(100*delta/start[field],2,true) : '';
    return {label:series+(mode==='drawdown'?' drawdown':' volatility'),
      change:pct(delta,2,true).replace('%',' pp'),tone:mode==='drawdown'?ink(delta):'',
      detail:pct(start[field],2)+' → '+pct(end[field],2)+relativeVol+' · underlying index change '+growthChange};
  };
  measure=attachChartMeasure({
    canvas,after:container,key:JSON.stringify(['diagnostics',metrics.scope,benchmark,mode,metrics.range,metrics.minimumCoverage]),
    dates:points.map(point=>point.date),xForIndex:x,
    bounds:()=>({top:12,bottom:container.clientHeight-31}),currentIndex:()=>active,
    describe:(first,last)=>[
      riskMeasure(first,last,key,'growth','Fixed basket'),
      riskMeasure(first,last,peer,'peerGrowth',benchmark),
    ],
    redraw:paint,
  });
  const observer=new ResizeObserver(paint);
  observer.observe(container);paint();
  return ()=>{observer.disconnect();measure.destroy();};
}

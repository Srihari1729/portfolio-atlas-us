import {cash, empty, escape as e, ink, nameOf, num, pct, svg, ticker, when} from './format.js';
import {monthsBefore} from './attribution.js';
import {matchesQuery} from './rows.js';
import {pageHeader} from './views.js';
import {researchPoints} from './research.js';
import {attachChartMeasure} from './chart-measure.js';

const horizons = [['day','1D'],['1','1M'],['3','3M'],['6','6M'],['12','1Y'],['36','3Y'],['60','5Y'],['all','Available history']];
const and = (dates, label) => dates.map(date => when(date)).join(label);
const palette = ['#b9dc9c','#84bdec','#fab885'];
const lightPalette = ['#416e35','#365d96','#a55221'];

export function comparePage(state) {
  return pageHeader(state,'Compare up to three holdings on the same observed dates.')+
    '<section class="card revised-panel" data-comparison aria-label="Security comparison">'+
    '<header class="card-head"><div><h2>Choose holdings</h2><p>Search by name or ticker in this portfolio scope.</p></div></header>'+
    '<div class="filter-bar revised-filters"><label class="field-search">'+svg('Search',16)+
    '<input type="search" data-compare-query aria-label="Find a holding to compare" placeholder="Company or ticker"></label>'+
    '<label class="revised-control">Range <select data-compare-range aria-label="Comparison range">'+
    horizons.map(([value,label])=>'<option value="'+value+'" '+(value==='12'?'selected':'')+'>'+label+'</option>').join('')+'</select></label>'+
    '<label class="revised-control">Price basis <select data-compare-basis aria-label="Comparison price basis">'+
    '<option value="nav">Daily closing prices</option><option value="exchange">Adjusted closes where available</option></select></label></div>'+
    '<div data-compare-selected class="compare-selected" aria-label="Selected securities"></div>'+
    '<div data-compare-results class="compare-results"></div></section>'+
    '<section class="card revised-panel" data-compare-history aria-label="Shared-date performance"></section><div data-compare-metrics></div>';
}

function comparisonPositions(state, model, rows) {
  if (!rows.length) return '';
  const amount = (value, options={}) => cash(value,{privateMode:state.privateMode,...options});
  function metrics(row) {
    const fundMatches = model.funds.filter(fund => model.fundHoldings?.[fund.isin]?.holdings?.some(holding => holding.isin===row.isin));
    const fundDetail = fundMatches.length ? e(fundMatches.map(nameOf).join(', ')) : '—';
    return [
      e(ticker(row)),amount(row.amountInvested,{compact:false}),amount(row.value),pct(row.weight,2),
      pct(row.gainPct,1,true),(row.navType==='Mutual fund'?'NAV ':'Price ')+when(row.quoteDate),
      row.asset==='Equity'?fundDetail:model.fundHoldings?.[row.isin]?.holdings?.length?'See Allocation for constituent exposure':'—',
    ];
  }
  const matrix = rows.map(metrics);
  const labels = ['Ticker','Recorded cost','Market value','Portfolio weight','Open return','Valuation date','Fund overlap'];
  return '<section class="card revised-panel compare-metrics"><header class="card-head"><div><h2>Positions</h2>'+
    '<p>Saved holdings and valuation basis for each selected security.</p></div></header>'+
    '<div class="table-scroll revised-table" tabindex="0" role="region" aria-label="Selected positions comparison">'+
    '<table><thead><tr><th scope="col">Measure</th>'+rows.map(row=>'<th scope="col"><button class="plain-link" data-security="'+e(row.isin)+'">'+
    e(nameOf(row))+'</button></th>').join('')+'</tr></thead><tbody>'+labels.map((label,i)=>'<tr><th scope="row">'+label+
    '</th>'+matrix.map(row=>'<td>'+row[i]+'</td>').join('')+'</tr>').join('')+'</tbody></table></div></section>';
}

function sourceSeries(row, data, basis) {
  const adjusted = basis==='exchange';
  const unavailableExchange = adjusted && !(data?.points ?? []).some(p=>p[2]>0);
  const series = researchPoints({row,data:{chart:data},priceMode:'close'});
  const points = adjusted ? series.filter(p=>p[2]>0).map(([date,,price])=>[date,price]) : series;
  const discontinuities = data?.discontinuity;
  const dataBreaks = Array.isArray(discontinuities?.[0]) ? discontinuities : discontinuities ? [discontinuities] : [];
  const breakDates = [...dataBreaks,...(row.returnBreaks??[])].map(event=>event[0]).filter(Boolean);
  return {row, points:unavailableExchange?[]:points, breakDates, currency:data?.currency||'USD',
    basis:adjusted?'Adjusted close':'Closing price',
    reason:unavailableExchange?'Adjusted closes unavailable':data?.error};
}

export function matchObservedDates(series, requested, through) {
  if (!series.length) return {points:[], action:false, start:null};
  const maps = series.map(item => new Map(item.points.filter(point => point[0] <= through && Number.isFinite(point[1]) && point[1] > 0)
    .map(point => [point[0],point[1]])));
  const availableThrough = maps.map(map=>[...map.keys()].sort().at(-1)).filter(Boolean).sort()[0] ?? through;
  const requestedStart = ['all','day'].includes(requested) ? '' : monthsBefore(availableThrough,Number(requested));
  const latestBreak = series.flatMap(item=>item.breakDates??[]).filter(day=>day<=availableThrough).sort().at(-1) ?? '';
  const start = requestedStart>latestBreak?requestedStart:latestBreak;
  let shared = [...maps[0].keys()].filter(day=>day>=start && day<=availableThrough &&
    maps.every(map=>map.has(day))).sort();
  if(requested==='day') shared=shared.slice(-2);
  const first = maps.map(map=>map.get(shared[0]));
  return {points:shared.map(day=>{
    const prices = maps.map(map=>map.get(day));
    return {day, prices, values:prices.map((price,i)=>100*price/first[i])};
  }),
    action:Boolean(latestBreak && latestBreak>requestedStart), start:requestedStart};
}

function renderComparisonPlot(container, state, series, matched, preferences) {
  const points = matched.points;
  const first = points[0], last = points.at(-1);
  const realized = and([first.day,last.day],' – ');
  container.innerHTML = '<header class="card-head"><div><h2>Shared-date performance</h2><p>'+realized+' · '+num(points.length)+
    ' matched observations · first shared date = 100</p></div></header>'+
    '<div class="compare-legend">'+series.map((item,index)=>'<span><i data-series="'+index+'"></i>'+e(ticker(item.row))+' · '+e(item.basis)+
    ' <b class="'+ink(last.values[index]-100)+'">'+pct(last.values[index]-100,2,true)+'</b></span>').join('')+'</div>'+
    '<canvas class="compare-chart" tabindex="0" role="img" aria-label="Price or NAV series rebased to 100 on '+when(first.day)+' and ending '+when(last.day)+'"></canvas>'+
    (matched.action ? '<p class="small-note">The comparison starts after a saved corporate-action discontinuity.</p>' : '')+
    '<details class="revised-disclosure"><summary>Values on the final shared date</summary><ul>'+
    series.map((item,i)=>'<li>'+e(nameOf(item.row))+' · '+num(last.values[i])+' · '+pct(last.values[i]-100,2,true)+'</li>').join('')+
    '</ul></details><footer class="card-foot"><span>Price and NAV series use saved observations. Adjusted closes include provider distribution adjustments. Account cash flows are excluded.</span></footer>';
  const canvas = container.querySelector('canvas');
  const context = canvas.getContext('2d');
  if (!context) return () => {};
  const css = getComputedStyle(document.documentElement);
  const colors = state.theme==='light'?lightPalette:palette;
  const values = points.flatMap(point=>point.values);
  const min = Math.floor(Math.min(95,...values)/5)*5;
  const max = Math.ceil(Math.max(105,...values)/5)*5;
  const times = points.map(point=>Date.parse(point.day));
  const duration = times.at(-1)-times[0];
  const left = 46, right = 20, top = 12, bottom = 30;
  const fractions = times.map(time=>(time-times[0])/duration);
  let plotWidth = 0;
  const x = index => left + plotWidth*fractions[index];
  const quoteFormats = series.map(item=>new Intl.NumberFormat('en-US',{
    style:'currency',currency:/^[A-Z]{3}$/.test(item.currency)?item.currency:'USD',
    minimumFractionDigits:2,maximumFractionDigits:item.basis==='NAV'?4:2,
  }));
  function measurementRows(startIndex,endIndex) {
    const from=points[startIndex], to=points[endIndex];
    return series.map((item,i)=>{
      const label = item.row.symbol || item.row.marketQuote?.symbol ? ticker(item.row) : nameOf(item.row);
      const crossing = item.breakDates.find(day=>day>from.day && day<=to.day);
      if(crossing)return {label,change:'Unavailable',detail:'Corporate action on '+when(crossing),tone:''};
      const startPrice=from.prices[i],endPrice=to.prices[i];
      const change=100*(endPrice/startPrice-1);
      return {label,change:pct(change,2,true),tone:ink(change),
        detail:item.basis+' · '+quoteFormats[i].format(startPrice)+' → '+quoteFormats[i].format(endPrice)};
    });
  }
  const drawing = () => {
    const w = canvas.clientWidth, h = canvas.clientHeight, scale = devicePixelRatio || 1;
    if (!w || !h) return;
    plotWidth = Math.max(1,w-left-right);
    const pixelWidth=Math.round(w*scale), pixelHeight=Math.round(h*scale);
    if(canvas.width!==pixelWidth||canvas.height!==pixelHeight){
      canvas.width=pixelWidth; canvas.height=pixelHeight;
    }
    context.setTransform(scale,0,0,scale,0,0);
    context.clearRect(0,0,w,h);
    context.setLineDash([]);
    context.lineWidth=1;
    context.textAlign='left';
    const y = value => top + (h-top-bottom)*(max-value)/(max-min);
    context.strokeStyle = css.getPropertyValue('--line');
    context.fillStyle = css.getPropertyValue('--muted');
    context.font = '11px system-ui';
    for (let i=0; i<=4; i++) {
      const level = min+(max-min)*i/4;
      const py = y(level);
      context.beginPath();
      context.moveTo(46,py);
      context.lineTo(w-20,py);
      context.stroke();
      context.fillText(String(Math.round(level)),10,py+4);
    }
    context.fillText(when(first.day,{month:'short',year:'2-digit'}),46,h-8);
    context.textAlign = 'right';
    context.fillText(when(last.day,{month:'short',year:'2-digit'}),w-20,h-8);
    series.forEach((item,i) => {
      context.strokeStyle = colors[i];
      context.lineWidth = 2;
      context.setLineDash(i===0?[]:i===1?[5,3]:[2,3]);
      context.beginPath();
      points.forEach((point,index) => index===0 ? context.moveTo(x(index),y(point.values[i])) : context.lineTo(x(index),y(point.values[i])));
      context.stroke();
    });
    context.setLineDash([]);
    measure.paint(context);
  };
  const measure = attachChartMeasure({
    canvas, after:canvas, dates:points.map(point=>point.day),
    key:['comparison',state.scope,preferences.basis,preferences.range,...series.map(item=>item.row.isin)].join('|'),
    xForIndex:x, bounds:()=>({top,bottom:canvas.clientHeight-bottom}),
    describe:measurementRows, redraw:drawing,
  });
  const observer = new ResizeObserver(drawing);
  observer.observe(canvas);
  drawing();
  return () => {observer.disconnect();measure.destroy();};
}

export function mountComparison(root,state,model,getResearch) {
  const controls = root.querySelector('[data-comparison]');
  if (!controls) return () => {};
  const history = root.querySelector('[data-compare-history]');
  const rows = new Map(model.rows.map(row=>[row.isin,row]));
  const preferences = (state.comparison ??= {})[model.scope] ??= {chosen:[],query:'',range:'12',basis:'nav'};
  let chartCleanup = () => {};
  let revision = 0;
  const input = controls.querySelector('[data-compare-query]');
  input.value = preferences.query;
  controls.querySelector('[data-compare-range]').value = preferences.range;
  controls.querySelector('[data-compare-basis]').value = preferences.basis;
  const results = () => {
    const query = preferences.query.trim();
    const eligible = model.rows.filter(row=>!preferences.chosen.includes(row.isin));
    const matches = query ? eligible.filter(row=>matchesQuery(query,[nameOf(row),ticker(row),row.isin])) : eligible;
    const buttons = matches.slice(0,8).map(row=>'<button class="secondary" data-compare-pick="'+e(row.isin)+'">'+
      e(ticker(row))+' <span>'+e(nameOf(row))+'</span>'+svg('Plus',14)+'</button>').join('');
    controls.querySelector('[data-compare-results]').innerHTML = preferences.chosen.length>=3
      ? '<p class="small-note">Remove a selected holding to add another.</p>'
      : '<div class="compare-choices">'+(buttons||'<p class="small-note">No remaining holdings match your search.</p>')+'</div>';
  };
  const update = async () => {
    const current = ++revision;
    chartCleanup();
    const selected = preferences.chosen.map(isin=>rows.get(isin)).filter(Boolean);
    controls.querySelector('[data-compare-selected]').innerHTML = selected.map(row=>'<button class="secondary" data-compare-remove="'+
      e(row.isin)+'" aria-label="Remove '+e(nameOf(row))+' from comparison">'+e(nameOf(row))+' '+svg('X',14)+'</button>').join('');
    root.querySelector('[data-compare-metrics]').innerHTML = comparisonPositions(state,model,selected);
    results();
    if (selected.length<2) {
      history.innerHTML = empty('Choose two or three securities to compare their performance');
      return;
    }
    history.innerHTML = '<div role="status">'+empty('Loading saved price and NAV history')+'</div>';
    const series = await Promise.all(selected.map(async row=>{
      try { return sourceSeries(row,await getResearch(row.isin),preferences.basis); }
      catch { return sourceSeries(row,{error:'Chart data unavailable'},preferences.basis); }
    }));
    if (revision!==current || !history.isConnected) return;
    const unavailable = series.filter(item=>!item.points.length);
    if (unavailable.length) {
      history.innerHTML = empty('Saved observations are missing for this comparison',unavailable.map(item=>
        nameOf(item.row)+': '+(item.reason ?? 'No matching series')).join(' · '));
      return;
    }
    const matched = matchObservedDates(series,preferences.range,model.date);
    if (matched.points.length<2) {
      history.innerHTML = empty('Fewer than two dates are shared','Try a longer range or a different group of securities.');
      return;
    }
    chartCleanup = renderComparisonPlot(history,state,series,matched,preferences);
  };
  controls.addEventListener('input',event=>{
    if (event.target===input) {preferences.query=input.value;results();}
    if (event.target.matches('[data-compare-range]')) {preferences.range=event.target.value;update();}
    if (event.target.matches('[data-compare-basis]')) {preferences.basis=event.target.value;update();}
  });
  controls.addEventListener('click',event=>{
    const pick = event.target.closest('[data-compare-pick]')?.dataset.comparePick;
    const remove = event.target.closest('[data-compare-remove]')?.dataset.compareRemove;
    if (pick && preferences.chosen.length<3) {
      preferences.chosen.push(pick);
      input.value = preferences.query = '';
    } else if (remove) {
      preferences.chosen = preferences.chosen.filter(isin=>isin!==remove);
    } else return;
    update();
    input.focus({preventScroll:true});
  });
  update();
  return () => {revision++;chartCleanup();};
}

import {attachChartMeasure} from './chart-measure.js';
import {inRange} from './model.js';
import {pct, when} from './format.js';

export function renderChart(container, {points, range, field=1, comparison=[], mode='level', currency='', name='', relativeTo='Security', volume=false, accent, measureKey, measureId, discontinuity, observationNote, anchorStart=false}) {
  const active = inRange(points,range,anchorStart).filter(p => p[field] > 0);
  if (active.length < 2 || active[0][0] === active.at(-1)[0]) return () => {};
  const aligned = mode==='return' ? alignBenchmark(active,comparison,field) : null;
  const indexed = Boolean(aligned?.points.length);
  const base = indexed ? aligned.base[field] : active[0][field];
  const plot = active.map(p => ({
    date:p[0], price:p[field], peerPrice:indexed?aligned.byDate.get(p[0]):null,
    y:indexed ? (p[field] / base - 1)*100 : p[field],
    volume:p[3],
  }));
  const peerPlot = indexed ? aligned.points.map(([date,value])=>({
    time:Date.parse(date+'T00:00:00Z'), y:(value/aligned.points[0][1]-1)*100,
  })) : [];
  container.replaceChildren();
  const canvas = document.createElement('canvas');
  canvas.tabIndex = 0;
  const breaks=Array.isArray(discontinuity?.[0]) ? discontinuity : discontinuity?.length ? [discontinuity] : [];
  const crossed=(from,to)=>breaks.find(event=>from<event[0] && to>=event[0]);
  const breakInRange=crossed(active[0][0],active.at(-1)[0]);
  const changeNote=breakInRange?'Includes '+breakInRange[1]:range+' change '+pct((active.at(-1)[field]/active[0][field]-1)*100,2,true);
  canvas.setAttribute('aria-label', name + ' chart from ' + when(active[0][0]) + ' through ' + when(active.at(-1)[0]) + '. ' + changeNote + '. Use left and right arrow keys to inspect dates.');
  const tooltip = document.createElement('div');
  tooltip.className = 'chart-tooltip';
  tooltip.hidden = true;
  container.append(canvas,tooltip);
  const ctx = canvas.getContext('2d');
  const background=document.createElement('canvas');
  let geometry;
  canvas.setAttribute('role','slider');
  canvas.setAttribute('aria-valuemin','1');
  canvas.setAttribute('aria-valuemax',String(plot.length));
  canvas.setAttribute('aria-valuenow',String(plot.length));
  let selection = null;
  const timestamps=plot.map(p=>Date.parse(p.date+'T00:00:00Z'));
  const values = [...plot.map(p=>p.y),...peerPlot.map(p=>p.y)];
  const min = Math.min(...values), max = Math.max(...values);
  const maxVolume = volume ? Math.max(...plot.map(p=>p.volume || 0)) : 0;
  const fromTime=timestamps[0], timeSpan=timestamps.at(-1)-fromTime;
  let plotBounds;
  const priceLabel = new Intl.NumberFormat('en-IN',{maximumFractionDigits:currency ? 4 : 2});
  const priceText = value => currency + priceLabel.format(value);
  const label = value => indexed ? pct(value,1,true) : priceText(value);
  function pointDescription(point) {
    const note=observationNote?.(point.date);
    return when(point.date)+' · '+label(point.y)+(point.peerPrice==null?'':' · S&P 500 '+pct((point.peerPrice/aligned.points[0][1]-1)*100,1,true))+(note?' · '+note:'');
  }
  canvas.setAttribute('aria-valuetext',pointDescription(plot.at(-1)));
  function measurementRows(first,last) {
    const from=plot[first], to=plot[last];
    const action=crossed(from.date,to.date);
    const change=(to.price/from.price-1)*100;
    const delta=to.price-from.price;
    const tone=value=>value>0?'positive':value<0?'negative':'';
    const rows=[{
      label:name, change:action?'Unavailable':pct(change,2,true), tone:action?'':tone(change),
      detail:action?action[1]+' on '+when(action[0]):priceText(from.price)+' → '+priceText(to.price)+
        ' · '+(delta<0?'−':delta>0?'+':'')+priceText(Math.abs(delta)),
    }];
    if(observationNote) {
      const basis=[...new Set([observationNote(from.date),observationNote(to.date)].filter(Boolean))].join(' → ');
      if(basis) rows[0].detail+=' · '+basis;
    }
    if(indexed) {
      const observed=from.peerPrice>0 && to.peerPrice>0;
      const peer=observed?(to.peerPrice/from.peerPrice-1)*100:null;
      rows.push({label:'S&P 500', change:pct(peer,2,true),tone:tone(peer),
        detail:observed?numPrice(from.peerPrice)+' → '+numPrice(to.peerPrice):'Benchmark lacks an observation on a selected date.'});
      if(observed && !action) rows.push({label:'Relative change',change:(change-peer>0?'+':'')+(change-peer).toFixed(2)+' pp',
        detail:relativeTo+' return minus benchmark return',tone:tone(change-peer)});
    }
    return rows;
  }
  const numPrice=value=>priceLabel.format(value);
  const measure=attachChartMeasure({
    canvas, after:container, key:measureKey, id:measureId, dates:plot.map(point=>point.date),
    xForIndex:i=>plotBounds?plotBounds[0]+(timestamps[i]-fromTime)/timeSpan*plotBounds[1]:NaN,
    bounds:()=>plotBounds?{top:14,bottom:container.clientHeight-27}:null,
    currentIndex:()=>selection,describe:measurementRows,redraw:draw,
  });
  function pointAt(event) {
    const [left,width] = plotBounds;
    const x = event.clientX - canvas.getBoundingClientRect().left;
    const time=fromTime+Math.max(0,Math.min(1,(x-left)/width))*timeSpan;
    let lo=0,hi=timestamps.length-1;
    while(lo<hi){
      const mid=(lo+hi)>>1;
      if(timestamps[mid]<time)lo=mid+1;
      else hi=mid;
    }
    return lo>0&&time-timestamps[lo-1]<=timestamps[lo]-time?lo-1:lo;
  }
  canvas.addEventListener('pointermove',event => {
    if(!plotBounds || measure.active) return;
    const next=pointAt(event);
    if(selection===next) return;
    selection=next;
    draw();
  });
  canvas.addEventListener('pointerleave',() => {selection=null;draw();});
  canvas.addEventListener('blur',() => {selection=null;draw();});
  canvas.addEventListener('keydown',event => {
    if (!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const prior=selection ?? plot.length-1;
    if (event.key==='Home') selection=0;
    else if (event.key==='End') selection=plot.length-1;
    else selection=Math.max(0,Math.min(plot.length-1,prior+(['ArrowRight','ArrowUp'].includes(event.key)?1:-1)));
    draw();
  });
  // Rasterize the price history once per size. Pointer and keyboard inspection
  // then redraw only the cursor and measurement on top of the saved chart.
  function drawBackground(width,height,scale) {
    background.width=canvas.width;
    background.height=canvas.height;
    const ctx=background.getContext('2d');
    ctx.setTransform(scale,0,0,scale,0,0);
    const css = getComputedStyle(container);
    const line = accent ?? css.getPropertyValue('--accent').trim();
    const grid = css.getPropertyValue('--line').trim();
    const muted = css.getPropertyValue('--muted').trim();
    const panel = css.getPropertyValue('--surface').trim();
    const peer = css.getPropertyValue('--blue').trim();
    const font = '11px "DM Sans", sans-serif';
    ctx.font = font;
    const margin = (max-min)*.08 || Math.max(Math.abs(max)*.02, .05);
    const rough = (max-min+margin*2)/4;
    const magnitude = 10 ** Math.floor(Math.log10(rough));
    const step = ([1,2,2.5,5,10].find(n => n >= rough/magnitude) ?? 10) * magnitude;
    const low = Math.max(indexed ? -100 : 0,min-margin);
    const high = Math.max(max+margin,low+.01);
    const firstTick = Math.floor(high/step)*step;
    const left = Math.ceil(ctx.measureText(label(high)).width) + 13;
    const right = width-10;
    const top = 14, bottom = height-27;
    const xAt = time => left+(time-fromTime)/timeSpan*(right-left);
    const x = i => xAt(timestamps[i]);
    const y = value => top+(high-value)/(high-low)*(bottom-top);
    plotBounds = [left,right-left];
    ctx.textBaseline = 'middle';
    for (let level=firstTick; level>=low; level-=step) {
      const heightAtLevel = y(level);
      ctx.strokeStyle = grid;
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(left,heightAtLevel); ctx.lineTo(right,heightAtLevel); ctx.stroke();
      ctx.fillStyle = muted;
      ctx.textAlign = 'right';
      ctx.fillText(label(level),left-10,heightAtLevel);
    }
    for (const tick of timeTicks(fromTime,timestamps.at(-1),width)){
      const position=left+(tick.time-fromTime)/timeSpan*(right-left);
      ctx.textAlign=tick.align;
      ctx.fillStyle=muted;
      ctx.fillText(tick.label,position,height-10);
    }
    if (maxVolume) {
        ctx.fillStyle = line;
        ctx.globalAlpha = .25;
        const barWidth = Math.max(1,(right-left)/plot.length*.6);
        plot.forEach((p,i) => {const size=(p.volume || 0)/maxVolume*(bottom-top)*.23;ctx.fillRect(x(i)-barWidth/2,bottom-size,barWidth,size);});
        ctx.globalAlpha = 1;
    }
    ctx.beginPath();
    plot.forEach((p,i) => i === 0 ? ctx.moveTo(x(i),y(p.y)) : ctx.lineTo(x(i),y(p.y)));
    const gradient = ctx.createLinearGradient(0,top,0,bottom);
    gradient.addColorStop(0,line);
    gradient.addColorStop(1,panel);
    ctx.lineTo(right,bottom);ctx.lineTo(left,bottom);ctx.closePath();
    ctx.globalAlpha = .20;ctx.fillStyle = gradient;ctx.fill();ctx.globalAlpha=1;
    if(peerPlot.length){
      const baseline=peerPlot[0].time;
      if(baseline>fromTime){
        const start=xAt(baseline);
        ctx.beginPath();ctx.moveTo(start,top);ctx.lineTo(start,bottom);
        ctx.strokeStyle=muted;ctx.lineWidth=1;ctx.globalAlpha=.6;
        ctx.setLineDash([2,3]);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1;
      }
      ctx.beginPath();
      peerPlot.forEach((p,i)=>i?ctx.lineTo(xAt(p.time),y(p.y)):ctx.moveTo(xAt(p.time),y(p.y)));
      ctx.setLineDash([4,3]);ctx.strokeStyle=peer;ctx.lineWidth=1.4;ctx.stroke();ctx.setLineDash([]);
    }
    ctx.beginPath();
    plot.forEach((p,i)=>i?ctx.lineTo(x(i),y(p.y)):ctx.moveTo(x(i),y(p.y)));
    ctx.strokeStyle=line;ctx.lineWidth=2;ctx.stroke();
    return {x,y,top,bottom,line,muted,panel};
  }
  function draw() {
    const width=container.clientWidth, height=container.clientHeight;
    if (!container.isConnected || !width || !height) return;
    const scale=window.devicePixelRatio || 1;
    const pixelWidth=Math.round(width*scale), pixelHeight=Math.round(height*scale);
    if(!geometry || canvas.width!==pixelWidth || canvas.height!==pixelHeight) {
      canvas.width=pixelWidth;
      canvas.height=pixelHeight;
      geometry=drawBackground(width,height,scale);
    }
    const {x,y,top,bottom,line,muted,panel}=geometry;
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,pixelWidth,pixelHeight);
    ctx.drawImage(background,0,0);
    ctx.setTransform(scale,0,0,scale,0,0);
    measure.paint(ctx);
    if (selection === null || measure.active) {tooltip.hidden=true;return;}
    const point=plot[selection], px=x(selection), py=y(point.y);
    ctx.strokeStyle=muted;ctx.lineWidth=1;ctx.setLineDash([4,4]);ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke();ctx.setLineDash([]);
    ctx.beginPath();ctx.arc(px,py,4.5,0,2*Math.PI);ctx.fillStyle=line;ctx.fill();ctx.strokeStyle=panel;ctx.lineWidth=2;ctx.stroke();
    tooltip.hidden=false;
    tooltip.textContent=pointDescription(point);
    canvas.setAttribute('aria-valuenow',String(selection+1));
    canvas.setAttribute('aria-valuetext',tooltip.textContent);
    tooltip.style.left=Math.max(3,Math.min(px+10,width-tooltip.offsetWidth-4))+'px';
    tooltip.style.top=Math.max(2,Math.min(py-34,height-55))+'px';
  }
  const observer = new ResizeObserver(draw);
  observer.observe(container);
  draw();
  return () => {observer.disconnect();measure.destroy();};
}

export function alignBenchmark(active, comparison, field=1) {
  const first = active[0]?.[0], last = active.at(-1)?.[0];
  const eligible = comparison.filter(p=>p[1]>0&&p[0]>=first&&p[0]<=last);
  const dates = new Set(eligible.map(p=>p[0]));
  const base = active.find(p=>p[field]>0&&dates.has(p[0]));
  const points = base ? eligible.filter(p=>p[0]>=base[0]) : [];
  return {base, points:points.length>=2?points:[], byDate:new Map(points)};
}

export function seriesChange(points, range, field=1, anchorStart=false) {
  const active=inRange(points,range,anchorStart).filter(p => p[field]>0);
  if(active.length<2) return {change:null,last:null};
  return {change:(active.at(-1)[field]/active[0][field]-1)*100,first:active[0],last:active.at(-1),high:Math.max(...active.map(p=>p[field])),low:Math.min(...active.map(p=>p[field]))};
}

const DAY = 86400000;

export function timeTicks(start,end,width) {
  const days=(end-start)/DAY;
  const count=width<460?3:5;
  const interval=days/count;
  const years=days>=365*4;
  const months=days>=145;
  const format=years?{year:'numeric'}:months?{month:'short',year:'2-digit'}:{day:'numeric',month:'short'};
  const step=years?Math.max(1,[1,2,3,5,10,15,20,25,50].find(n=>n*365>=interval)??Math.ceil(interval/365)):
    months?Math.max(1,Math.ceil(interval/30.44)):Math.max(1,Math.ceil(interval/7)*7);
  const label=time=>when(new Date(time).toISOString().slice(0,10),format);
  const ticks=[{time:start,label:label(start),align:'left'}];
  const date=new Date(start);
  let next;
  if(years)next=Date.UTC(Math.ceil((date.getUTCFullYear()+1)/step)*step,0,1);
  else if(months)next=Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+step,1);
  else next=(Math.floor(start/(step*DAY))+1)*step*DAY;
  const gap=(end-start)*(width<460 ? .17 : .10);
  while(next<end){
    if(next-start>gap&&end-next>gap)ticks.push({time:next,label:label(next),align:'center'});
    const point=new Date(next);
    if(years)next=Date.UTC(point.getUTCFullYear()+step,0,1);
    else if(months)next=Date.UTC(point.getUTCFullYear(),point.getUTCMonth()+step,1);
    else next+=step*DAY;
  }
  if(label(end)!==ticks.at(-1).label)ticks.push({time:end,label:label(end),align:'right'});
  return ticks;
}

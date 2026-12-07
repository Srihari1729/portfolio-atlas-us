import {persist, stored} from './preferences.js';
import {heatMetric} from './heat-metrics.js';

const sources = new WeakMap();
const fixed = new Map();
const titles = {
  today:'Session move', xirr:'Annualized position XIRR', tradeXirr:'Trade-backed annualized XIRR',
  gainPct:'Open return', period:'Market return', weight:'Portfolio weight',
  sessionPnl:'Session P&L', openPnl:'Unrealized P&L',
};
const palettes = {
  emerald:{negative:['#e9ebe6','#e9c4b7','#cf8a70','#ad593e','#87361f'],positive:['#e9ebe6','#b7dace','#7eb69d','#388167','#155b48'],weight:['#e9ebe6','#c3ded4','#93c6b7','#4a9382','#165b50']},
  blue:{negative:['#e9ebe6','#efd0a6','#da9e52','#b26a21','#864612'],positive:['#e9ebe6','#bfd8eb','#83b4d5','#447da8','#1e517b'],weight:['#e9ebe6','#caddeb','#9fbfd9','#5a93bb','#285773']},
};
const missing = Object.freeze({fill:'#d7dce1',ink:'#172730',missing:true});
let palette = stored('heat-palette','emerald') === 'blue' ? 'blue' : 'emerald';
export const readHeatPalette = () => palette;
export function setHeatPalette(key) {
  if (!Object.hasOwn(palettes,key) || palette === key) return;
  palette = key;
  persist('heat-palette',key);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('atlas-heat-palette',{detail:key}));
}

const toChannels = hex => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
function paintColor(stops, n) {
  const step = Math.min(stops.length-2,Math.floor(n*(stops.length-1)));
  const f = n*(stops.length-1)-step;
  const channels = stops[step].map((a,i)=>Math.round(a+(stops[step+1][i]-a)*f));
  const linear = channels.map(v=>v<=10 ? v/255/12.92 : ((v/255+.055)/1.055)**2.4);
  const lum = linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
  // Choose type against the actual solid tile. Pure black covers the narrow middle
  // range in which neither white nor the usual deep ink reaches 4.5:1.
  const ink = (lum+.05)/.0637>=4.5 ? '#142022' : 1.05/(lum+.05)>=4.5 ? '#ffffff' : '#000000';
  return Object.freeze({fill:'#'+channels.map(v=>v.toString(16).padStart(2,'0')).join(''),ink,missing:false});
}
const ramps = Object.fromEntries(Object.entries(palettes).map(([key,colors])=>[key,
  Object.fromEntries(Object.entries(colors).map(([side,stops])=>{
    const channels=stops.map(toChannels);
    return [side,Array.from({length:257},(_,i)=>paintColor(channels,i/256))];
  }))]));
const clamp = x=>Math.max(0,Math.min(1,x));
function stopsFor(value,steps) {
  const a=Math.abs(value);
  for(let i=1;i<steps.length;i++) {
    if(a<=steps[i])return (i-1+(a-steps[i-1])/(steps[i]-steps[i-1]))/(steps.length-1);
  }
  return 1;
}
function roundedCeiling(v) {
  const n=10**Math.floor(Math.log10(v));
  return ([1,1.25,1.5,2,2.5,3,4,5,6,8,10].find(k=>k>=v/n)??10)*n;
}
function referenceCap(metric,period,model) {
  const values = [];
  for(const row of model?.rows??[]) {
    const v=heatMetric(row,metric,period,model);
    if(Number.isFinite(v)) values.push(Math.abs(v));
  }
  values.sort((a,b)=>a-b);
  const ref=values[Math.max(0,Math.ceil(.95*values.length)-1)];
  return roundedCeiling(ref>0 ? ref : metric==='period'?25:100000);
}
const compact = new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const moneyLabel = n => n>=1e9 ? compact.format(n/1e9)+'B' : n>=1e6 ? compact.format(n/1e6)+'M' :
  n>=1000 ? compact.format(n/1000)+'k' : compact.format(n);
function tickLabel(v,money,oneSided) {
  const sign=v<0?'−':v>0&&!oneSided?'+':'';
  return sign+(money?'$'+moneyLabel(Math.abs(v)):compact.format(Math.abs(v))+'%');
}
export function heatScale(metric='today',period='1D',combinedModel) {
  const key=metric+'|'+period;
  let cache=fixed;
  if(combinedModel && typeof combinedModel==='object') {
    if(!sources.has(combinedModel)) sources.set(combinedModel,new Map());
    cache=sources.get(combinedModel);
  }
  if(cache.has(key)) return cache.get(key);
  const oneSided=metric==='weight', wealth=metric==='gainPct', money=['openPnl','sessionPnl'].includes(metric);
  let steps;
  if(metric==='xirr'||metric==='tradeXirr')steps=[0,5,10,20,40,80];
  else if(metric==='today'||(metric==='period'&&period==='1D'))steps=[0,.5,1,2,4];
  else if(oneSided)steps=[0,.1,.5,1,2,5,10];
  else if(!wealth) {
    const cap=referenceCap(metric,period,combinedModel);
    steps=[0,cap/8,cap/4,cap/2,cap];
  }
  const position=wealth ? value=>Math.max(-1,Math.min(1,Math.log2(Math.max(1/16,1+value/100))/4)) :
    value=>oneSided ? stopsFor(Math.max(0,value),steps) : Math.sign(value)*stopsFor(value,steps);
  const values=wealth?[-93.75,-75,-50,0,100,300,1500]:
    oneSided?steps:[...steps.slice(1).reverse().map(n=>-n),...steps];
  const ticks=values.map(v=>({value:v,label:tickLabel(v,money,oneSided),at:oneSided?position(v):(1+position(v))/2}));
  const title=(titles[metric]??titles.today)+(metric==='period'?' · '+(period==='all'?'All time':period):'');
  const scale=Object.freeze({metric,period,title,oneSided,money,position,ticks});
  cache.set(key,scale);
  return scale;
}
function lookup(scale,t,key) {
  const ramp=ramps[key]??ramps.emerald;
  return ramp[scale.oneSided?'weight':t<0?'negative':'positive'][Math.round(clamp(Math.abs(t))*256)];
}
export function heatPaint(scale,value,key=readHeatPalette()) {
  return Number.isFinite(value)?lookup(scale,scale.position(value),key):missing;
}
export function heatLegend(scale,key=readHeatPalette()) {
  const gradient = Array.from({length:17},(_,i)=>lookup(scale,scale.oneSided?i/16:i/8-1,key).fill).join(',');
  const labels=scale.ticks.map((t,i)=>'<span class="hg-stop" style="--hg-x:'+t.at*100+'%;--hg-shift:'+(i===0?'0%':i===scale.ticks.length-1?'-100%':'-50%')+'">'+t.label+'</span>').join('');
  return '<div class="hg-legend" role="group" aria-label="'+scale.title+' color scale"><div class="hg-scale-caption"><b>'+scale.title+'</b><span><i class="hg-missing"></i>No data</span></div>'+
    '<div class="hg-ramp" style="background:linear-gradient(90deg,'+gradient+')"></div><div class="hg-stops">'+labels+'</div></div>';
}

import {when} from './format.js';

// A rerender can replace a canvas while leaving its data and displayed range intact.
const sessions = new Map();
let controlId = 0;
const unchanged = (a,b) => a === b || (a != null && b != null && a[0] === b[0] && a[1] === b[1]);

export function attachChartMeasure({canvas,after,key,dates,xForIndex,bounds,currentIndex,describe,redraw,id}) {
  if(dates.length < 2) return {paint(){},destroy(){},active:false};
  const identity = JSON.stringify([key,dates[0],dates.at(-1)]);
  const state = sessions.get(identity) ?? {range:null,undo:[]};
  sessions.delete(identity);
  sessions.set(identity,state);
  if(sessions.size > 96) sessions.delete(sessions.keys().next().value);
  const index = new Map(dates.map((day,i)=>[day,i]));
  const indices = pair => pair && pair.every(day=>index.has(day)) ? pair.map(day=>index.get(day)) : null;
  if(!indices(state.range)) state.range = null;
  state.undo = state.undo.filter(range=>range===null || indices(range));
  const controller = new AbortController();
  const capture = {capture:true,signal:controller.signal};
  const listen = (node,type,callback) => node.addEventListener(type,callback,capture);
  const bar = document.createElement('section');
  bar.className = 'chart-measure';
  bar.dataset.chartMeasurement = '';
  bar.setAttribute('aria-label','Chart measurement');
  if(id) bar.id = id;
  const helpId = 'measure-help-'+(++controlId);
  const previousDescription = canvas.getAttribute('aria-describedby');
  bar.innerHTML =
    '<div class="measure-main"><div class="measure-result" data-measure-result></div>'+
    '<div class="measure-actions"><button type="button" data-measure-pick aria-pressed="false">Pick points</button>'+
    '<button type="button" data-measure-undo hidden>Undo</button>'+
    '<button type="button" data-measure-clear hidden>Clear measurement</button></div></div>'+
    '<details class="measure-help"><summary>How to measure</summary><p id="'+helpId+'">Drag left or right, or choose Pick points and tap two dates. Change runs from the earlier observation to the later one. Shift + left or right arrow selects a range. Esc clears it. Undo or Ctrl/⌘ + Z restores the previous selection.</p></details>'+
    '<span class="sr-only" data-measure-live role="status" aria-live="polite"></span>';
  after.after(bar);
  canvas.classList.add('measure-chart');
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-describedby',[previousDescription,helpId].filter(Boolean).join(' '));
  const result = bar.querySelector('[data-measure-result]');
  const pickingButton = bar.querySelector('[data-measure-pick]');
  const clearButton = bar.querySelector('[data-measure-clear]');
  const undoButton = bar.querySelector('[data-measure-undo]');
  const live = bar.querySelector('[data-measure-live]');
  let pointer = null, preview = null, picking = false, pickStart = null;
  let cursor = null, keyAnchor = null, keyCheckpoint = false, suppressClick = false;
  let displayed = null;
  let frame = 0;
  const range = () => preview ?? indices(state.range);
  const sorted = (a,b) => a < b ? [a,b] : [b,a];

  function update(announce=false) {
    const pair = range();
    const identity = JSON.stringify([pair,picking,pickStart,state.undo.length,state.range!==null]);
    if(displayed!==identity) {
      displayed=identity;
      result.replaceChildren();
      if(picking) {
        result.textContent = pickStart===null ? 'Choose the first point on the chart.' : when(dates[pickStart])+' selected. Choose the second point.';
      } else if(pair) {
        const [first,last] = pair;
        const header = document.createElement('b');
        header.dataset.measureDates = '';
        header.dataset.start = dates[first]; header.dataset.end = dates[last];
        header.textContent = when(dates[first])+' → '+when(dates[last]);
        result.append(header);
        for(const item of describe(first,last)) {
          const row = document.createElement('div');
          row.dataset.measureSeries = '';
          const label = document.createElement('span');
          label.textContent=item.label;
          const change=document.createElement('strong');
          change.textContent=item.change;
          if(item.tone) change.className=item.tone;
          row.append(label,change);
          if(item.detail) {
            const detail=document.createElement('small');
            detail.textContent=item.detail;
            row.append(detail);
          }
          result.append(row);
        }
      } else {
        result.textContent = 'Drag between two points to measure change.';
      }
      clearButton.hidden = !state.range;
      undoButton.hidden = !state.undo.length;
      pickingButton.setAttribute('aria-pressed',String(picking));
      pickingButton.textContent = picking ? 'Cancel' : 'Pick points';
    }
    if(announce) live.textContent = result.innerText;
  }
  function cancelGesture() {
    if(pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
    pointer = null; preview = null; picking = false; pickStart = null; keyAnchor = null;
  }
  function commit(next,remember=true) {
    if(!unchanged(state.range,next)) {
      if(remember) {
        state.undo.push(state.range);
        if(state.undo.length>24) state.undo.shift();
      }
      state.range = next;
    }
    preview = null;
    update(true);
    redraw();
  }
  function nearest(x) {
    let low=0, high=dates.length-1;
    while(low<high) {
      const mid=(low+high)>>>1;
      if(xForIndex(mid)<x) low=mid+1;
      else high=mid;
    }
    return low>0 && x-xForIndex(low-1)<=xForIndex(low)-x ? low-1 : low;
  }
  function hit(event,start=false) {
    const box=canvas.getBoundingClientRect();
    const x=event.clientX-box.left, y=event.clientY-box.top;
    const plot=bounds();
    if(!plot || !Number.isFinite(xForIndex(0))) return null;
    // The price axis is a natural starting point on phones. Clamp horizontally
    // to the nearest observation, and leave separate activity lanes to the chart.
    if(start && (y<plot.top || y>plot.bottom)) return null;
    return nearest(x);
  }
  function paint(context) {
    const pair=range();
    if(!pair && pickStart===null) return;
    const plot=bounds();
    if(!plot) return;
    const endpoints=pair ?? [pickStart];
    const accent=getComputedStyle(canvas).getPropertyValue('--accent').trim();
    context.save();
    context.fillStyle=accent;
    context.strokeStyle=accent;
    context.setLineDash([]);
    if(pair) {
      context.globalAlpha=.16;
      context.fillRect(xForIndex(pair[0]),plot.top,xForIndex(pair[1])-xForIndex(pair[0]),plot.bottom-plot.top);
    }
    context.globalAlpha=1;
    context.lineWidth=1.5;
    for(const i of endpoints) {
      const x=xForIndex(i);
      context.beginPath();
      context.moveTo(x,plot.top); context.lineTo(x,plot.bottom); context.stroke();
      context.beginPath(); context.arc(x,plot.top+3,3,0,2*Math.PI); context.fill();
    }
    context.restore();
  }
  function clear() {
    cancelGesture();
    cursor=null;
    canvas.focus({preventScroll:true});
    commit(null);
  }
  function undo() {
    cancelGesture();
    canvas.focus({preventScroll:true});
    if(state.undo.length) commit(state.undo.pop(),false);
    else { update(); redraw(); }
  }
  function redrawPreview() {
    if(frame) return;
    frame=requestAnimationFrame(()=>{frame=0;update();redraw();});
  }
  listen(pickingButton,'click',()=>{
    const enable=!picking;
    cancelGesture();picking=enable;
    canvas.focus({preventScroll:true});update(true);redraw();
  });
  listen(undoButton,'click',undo);
  listen(clearButton,'click',clear);
  listen(canvas,'pointerdown',event=>{
    if(!event.isPrimary || event.button!==0) return;
    suppressClick=false;
    const first=hit(event,true);
    if(first===null) return;
    pointer={id:event.pointerId,first,x:event.clientX,moved:false};
    keyAnchor=null;
    canvas.setPointerCapture(event.pointerId);
    canvas.focus({preventScroll:true});
  });
  listen(canvas,'pointermove',event=>{
    if(!pointer) {cursor=null;return;}
    if(event.pointerId!==pointer.id) return;
    if(!pointer.moved && Math.abs(event.clientX-pointer.x)<4) return;
    const last=hit(event);
    if(last===null) return;
    pointer.moved=true; picking=false; pickStart=null;
    preview=sorted(pointer.first,last);
    event.stopImmediatePropagation();
    redrawPreview();
  });
  listen(canvas,'pointerup',event=>{
    if(!pointer || event.pointerId!==pointer.id) return;
    const {first,moved}=pointer;
    const last=hit(event);
    pointer=null;
    if(canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if(last===null) { preview=null;update();redraw();return; }
    cursor=last;
    if(moved) {
      suppressClick=true;
      if(last!==first) commit(sorted(first,last).map(i=>dates[i]));
      else { preview=null;update();redraw(); }
    } else if(picking) {
      suppressClick=true;
      if(pickStart===null || last===pickStart) {
        pickStart=last;update(true);redraw();
      } else {
        const pair=sorted(pickStart,last);
        picking=false;pickStart=null;commit(pair.map(i=>dates[i]));
      }
    }
  });
  const abortPointer=event=>{
    if(pointer?.id!==event.pointerId) return;
    pointer=null; preview=null; update();redraw();
  };
  listen(canvas,'pointercancel',abortPointer);
  listen(canvas,'lostpointercapture',abortPointer);
  listen(canvas,'click',event=>{
    if(suppressClick) {suppressClick=false;event.preventDefault();event.stopImmediatePropagation();}
  });
  function onKey(event) {
    const key=event.key;
    if(key==='Escape' && (picking||pointer||state.range)) {
      event.preventDefault();event.stopImmediatePropagation();
      if(picking || pointer) {cancelGesture();update(true);redraw();}
      else clear();
      return;
    }
    if((event.ctrlKey || event.metaKey) && !event.shiftKey && key.toLowerCase()==='z' && state.undo.length) {
      event.preventDefault();event.stopImmediatePropagation();undo();return;
    }
    if(event.target!==canvas || !['Home','End','ArrowLeft','ArrowRight'].includes(key) || event.ctrlKey || event.metaKey || event.altKey) return;
    const current=cursor ?? currentIndex?.() ?? dates.length-1;
    const prior=Math.min(dates.length-1,Math.max(0,current));
    const next=key==='Home'?0:key==='End'?dates.length-1:Math.max(0,Math.min(dates.length-1,prior+(key==='ArrowRight'?1:-1)));
    if(!event.shiftKey) {
      keyAnchor=null;
      cursor=currentIndex ? null : next;
      return;
    }
    cursor=next;
    event.preventDefault();event.stopImmediatePropagation();
    if(next===prior) return;
    if(keyAnchor===null) {keyAnchor=prior;keyCheckpoint=true;}
    picking=false;pickStart=null;
    const pair=next===keyAnchor?null:sorted(next,keyAnchor).map(i=>dates[i]);
    const remember=keyCheckpoint && !unchanged(pair,state.range);
    if(remember) keyCheckpoint=false;
    commit(pair,remember);
  }
  listen(canvas,'keydown',onKey);
  listen(bar,'keydown',onKey);
  listen(canvas,'keyup',event=>{if(event.key==='Shift')keyAnchor=null;});
  listen(canvas,'blur',()=>{keyAnchor=null;});
  update();
  return {
    paint,
    get active(){return Boolean(range() || picking);},
    destroy(){
      controller.abort();
      if(frame) cancelAnimationFrame(frame);
      if(pointer && canvas.hasPointerCapture(pointer.id)) canvas.releasePointerCapture(pointer.id);
      if(previousDescription) canvas.setAttribute('aria-describedby',previousDescription);
      else canvas.removeAttribute('aria-describedby');
      bar.remove();
    },
  };
}

import {escape as e, svg} from './format.js';

const visibleRows = node => Number(node.dataset.visibleRows) || 10;

export const rowWindow = (id, label) => 'data-row-window="'+e(id)+'" tabindex="0" role="region" aria-label="'+e(label)+'"';

export const rowCount = (count, noun) => '<footer class="table-foot row-count" role="status">'+count+' '+e(noun)+'</footer>';

export function paginate(rows,requested,size,action,noun) {
  const total=rows.length;
  const last=Math.max(1,Math.ceil(total/size));
  const page=Math.min(last,Math.max(1,requested||1));
  const start=(page-1)*size;
  const button=(label,target,disabled)=>'<button class="secondary" data-action="'+e(action)+'" data-value="'+target+'" '+(disabled?'disabled':'')+'>'+label+'</button>';
  const controls=last>1?'<div class="page-buttons" aria-label="'+e(noun)+' pages">'+
    button('Previous',page-1,page===1)+button('Next',page+1,page===last)+'</div>':'';
  return {start,rows:rows.slice(start,start+size),footer:'<div class="table-foot row-count paginated-count"><span role="status">'+
    (last>1?(start+1)+'–'+Math.min(total,start+size)+' of ':'')+total+' '+e(noun)+'</span>'+controls+'</div>'};
}

export function watchRowWindows(container) {
  const observer = new ResizeObserver(entries=>{
    const windows=new Set(entries.map(entry=>entry.target.closest('[data-row-window]')));
    for(const window of windows) fit(window);
  });
  function fit(window) {
    if(!window?.isConnected || !window.clientWidth)return;
    const rows=window.querySelectorAll(':scope > table > tbody > tr, :scope > button, :scope > li, :scope > a');
    if(rows.length<=visibleRows(window)){
      window.style.removeProperty('--row-window-height');
      return;
    }
    const last=rows[visibleRows(window)-1].getBoundingClientRect();
    const top=window.getBoundingClientRect().top;
    const extras=window.offsetHeight-window.clientHeight;
    const height=Math.ceil(last.bottom-top+window.scrollTop+extras);
    window.style.setProperty('--row-window-height',height+'px');
  }
  for(const window of container.querySelectorAll('[data-row-window]')){
    const rows=window.querySelectorAll(':scope > table > tbody > tr, :scope > button, :scope > li, :scope > a');
    fit(window);
    if(rows.length<=visibleRows(window))continue;
    const header=window.querySelector(':scope > table > thead');
    if(header)observer.observe(header);
    for(const row of [...rows].slice(0,visibleRows(window)))observer.observe(row);
  }
  return ()=>observer.disconnect();
}

export function rowScrollPositions(container) {
  return new Map([...container.querySelectorAll('[data-row-window]')].map(node=>[node.dataset.rowWindow,[node.scrollLeft,node.scrollTop]]));
}

export function restoreRowScroll(container,positions) {
  for(const node of container.querySelectorAll('[data-row-window]')){
    const position=positions.get(node.dataset.rowWindow);
    if(position)node.scrollTo(...position);
  }
}

export function searchField(id, value, label, placeholder = 'Search records') {
  return '<label class="field-search">'+svg('Search',16)+'<input id="'+e(id)+'" type="search" aria-label="'+e(label)+
    '" placeholder="'+e(placeholder)+'" value="'+e(value??'')+'"></label>';
}

export const matchesQuery = (query, row) => String(query??'').toLowerCase().trim().split(/\s+/)
  .every(word=>row.some(value=>String(value??'').toLowerCase().includes(word)));

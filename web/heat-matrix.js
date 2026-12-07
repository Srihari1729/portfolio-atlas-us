import {cash, empty, escape as e, nameOf, shortName, svg, ticker} from './format.js';
import {heatBasis, heatFormat, heatHorizons, heatMetric, heatMetricLabel, isHeatAmount} from './heat-metrics.js';
import {heatPaint, heatScale} from './heat-color.js';

export const HEAT_MATRIX_PAGE_SIZE = 24;
const collator = new Intl.Collator('en-IN',{numeric:true,sensitivity:'base'});
const pinned = ['name','xirr','today','gainPct'];
const titles = {name:'Security',xirr:'XIRR',today:'Today',gainPct:'Open return',value:'Market value',tradeXirr:'Trade XIRR',openPnl:'Open P&L',weight:'Weight'};

function columnKey(key,period) {
  if (key === 'period') return period === '1D' ? 'today' : period;
  if (key === 'label') return 'name';
  return key === '1D' ? 'today' : key;
}

export function sortHeatRows(rows,sortKey,sortDir,model,period) {
  const key = columnKey(sortKey,period);
  const direction = sortDir === 'asc' ? 1 : -1;
  if (key === 'name') return [...rows].sort((a,b)=>direction*collator.compare(nameOf(a),nameOf(b)) || a.isin.localeCompare(b.isin));
  // Decorate once. Sort on source precision, retaining missing observations at the end in either direction.
  return rows.map(row=>({row,value:heatMetric(row,key,period,model)})).sort((a,b)=>{
    if (a.value === null && b.value !== null) return 1;
    if (a.value !== null && b.value === null) return -1;
    return direction*(a.value-b.value) || a.row.isin.localeCompare(b.row.isin);
  }).map(item=>item.row);
}

function columnTitle(key) {
  return titles[key] ?? heatMetricLabel(key);
}

function columnSet(sort,active) {
  // Keep the sort and active metric beside the fixed identity / return columns, including deep horizons.
  return [...new Set([...pinned,sort,active,...heatHorizons])];
}

function tableHeader(key,index,sort,sortDir,active) {
  const sorted = key === sort;
  const order = sortDir === 'asc' ? 'ascending' : 'descending';
  const next = sorted && sortDir === 'desc' || !sorted && key==='name' ? 'ascending' : 'descending';
  const text = columnTitle(key);
  const cls = (index < 4 ? ' hm-pin hm-pin-'+index : sorted ? ' hm-pin-sort' : '')+(key === active?' hm-active-col':'');
  return '<th class="'+cls+'" scope="col"'+(sorted?' aria-sort="'+order+'"':'')+'><button type="button" data-hm-sort="'+e(key)+
    '" aria-label="Sort '+e(text)+' '+next+'">'+e(text)+'<span aria-hidden="true" class="hm-sort-direction">'+(sorted?(sortDir==='asc'?'↑':'↓'):'↕')+'</span></button></th>';
}

function securityCell(row,selected) {
  const metadata = [row.symbol || row.marketQuote?.symbol ? ticker(row) : null,row.asset==='Equity' ? row.sector || 'Unclassified' : row.navType].filter(Boolean).join(' · ');
  return '<th scope="row" class="hm-pin hm-pin-0"><button type="button" class="hm-matrix-security" data-hm-pick="'+e(row.isin)+
    '" title="'+e(nameOf(row))+'" aria-label="Inspect '+e(nameOf(row))+'" aria-pressed="'+selected+'"><strong>'+e(shortName(row))+'</strong><small>'+e(metadata)+'</small></button></th>';
}

export function heatMatrix(rows,{model,combinedModel,metric='xirr',period='1D',palette='emerald',privateMode=false,sortKey='xirr',sortDir='desc',page=0,selected=null}) {
  const safeKey = key => privateMode && isHeatAmount(key) ? 'xirr' : privateMode && key==='value' ? 'weight' : columnKey(key,period);
  const active = safeKey(metric);
  const sort = safeKey(sortKey);
  const sorted = sortHeatRows(rows,sort,sortDir,model,period);
  if (!sorted.length) return '<section class="hm-matrix">'+empty('No matching securities','Adjust the heatmap filters or search.')+'</section>';
  const pages = Math.ceil(sorted.length/HEAT_MATRIX_PAGE_SIZE);
  const pageIndex = Math.min(pages-1,Math.max(0,Math.trunc(Number(page))||0));
  const offset = pageIndex*HEAT_MATRIX_PAGE_SIZE;
  const columns = columnSet(sort,active);
  const scales = new Map(columns.filter(key=>key!=='name'&&key!=='value').map(key=>[
    key,heatScale(heatHorizons.includes(key)?'period':key,heatHorizons.includes(key)?key:period,combinedModel??model)
  ]));
  const header = columns.map((key,i)=>tableHeader(key,i,sort,sortDir,active)).join('');
  const body = sorted.slice(offset,offset+HEAT_MATRIX_PAGE_SIZE).map(row=>{
    const chosen = row.isin===selected;
    const cells = columns.map((key,index)=>{
      if (key==='name') return securityCell(row,chosen);
      const value = heatMetric(row,key,period,model);
      const classes = [index<4?'hm-pin hm-pin-'+index:key===sort?'hm-pin-sort':'',key===active?'hm-active-col':''].join(' ');
      if (key==='value') return '<td class="'+classes+'"><span class="hm-matrix-plain">'+e(cash(value))+'</span></td>';
      const {fill,ink,missing} = heatPaint(scales.get(key),value,palette);
      const basis = heatBasis(row,key,period,model);
      const label = heatFormat(key,value);
      return '<td class="'+classes+'" title="'+e(basis)+'"><span class="hm-matrix-number'+(missing?' hm-matrix-na':'')+
        '" style="--cell-bg:'+fill+';--cell-ink:'+ink+'">'+e(label)+'</span><span class="sr-only">'+(missing?'Unavailable. ':'')+e(basis)+'</span></td>';
    }).join('');
    return '<tr data-hm-pick="'+e(row.isin)+'"'+(chosen?' class="hm-current"':'')+'>'+cells+'</tr>';
  }).join('');
  const nextControl = (to,label,glyph,disabled) => '<button type="button" class="hm-page-button" data-hm-page="'+to+'" aria-label="'+label+'"'+
    (disabled?' disabled':'')+'>'+svg(glyph,15)+'</button>';
  return '<section class="hm-matrix" aria-label="Security return matrix"><header><div><h3>Return matrix</h3>'+
    '<p>Position XIRR and open return use your cost records. Market horizons use closing prices or NAVs. Today uses the latest published NAV for funds and ETFs.</p></div></header>'+
    '<div class="hm-matrix-scroll" tabindex="0" role="region" aria-label="Scrollable return matrix"><table><caption class="sr-only">Security returns. Choose a column to sort or a security to inspect.</caption>'+
    '<colgroup>'+columns.map((key,i)=>'<col class="'+(i===0?'hm-col-identity':i<4?'hm-col-core':isHeatAmount(key)||key==='value'?'hm-col-cash':'hm-col-number')+'">').join('')+'</colgroup>'+
    '<thead><tr>'+header+'</tr></thead><tbody>'+body+'</tbody></table></div>'+
    '<footer><span>'+String(offset+1)+'–'+Math.min(offset+HEAT_MATRIX_PAGE_SIZE,sorted.length)+' of '+sorted.length+' securities</span><div>'+
    nextControl(Math.max(0,pageIndex-1),'Previous page','ChevronLeft',pageIndex===0)+'<span>Page '+(pageIndex+1)+' of '+pages+'</span>'+
    nextControl(Math.min(pages-1,pageIndex+1),'Next page','ChevronRight',pageIndex===pages-1)+'</div></footer></section>';
}

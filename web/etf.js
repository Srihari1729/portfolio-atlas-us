import {cash, empty, escape as e, num, pct, svg, when} from './format.js';
import {matchesQuery, rowWindow, rowCount, searchField} from './rows.js';

function displayWeight(weight) {
  if(Math.abs(weight)>0&&Math.abs(weight)<.001)return (weight<0?'−':'')+'<0.001%';
  return pct(weight,Math.abs(weight)>0&&Math.abs(weight)<.1?3:2);
}

export function fundComposition(state,row,session) {
  const fund=session.model.fundHoldings?.[row.isin];
  if(!fund?.holdings?.length)return '<section class="card"><header class="card-head"><div><h2>Fund holdings</h2></div></header>'+
    empty('No verified portfolio disclosure is saved for this fund','Fund holdings come from the fund manager’s published portfolio statement.')+'</section>';
  const {holdings,asof,source,sourceLabel,sourceNote}=fund;
  const rows=holdings.filter(r=>matchesQuery(session.fundQuery,[r.name,r.isin,r.sector]));
  const direct = new Set(session.model.equity.map(r=>r.isin));
  const overlap = holdings.filter(h=>direct.has(h.isin));
  const top=holdings[0];
  const scaled=weight=>cash(Number.isFinite(row.value)?row.value*weight/100:null,{privateMode:state.privateMode});
  const disclosure=typeof source==='string'&&source.startsWith('https://')?'<a class="quiet" href="'+e(source)+'" target="_blank" rel="noopener noreferrer">'+(sourceLabel?'Source':'Disclosure')+' '+svg('ExternalLink',14)+'</a>':'';
  return '<article class="card etf-composition"><header class="card-head"><div><h2>Fund holdings</h2><p>'+e(sourceLabel??'Fund manager’s disclosure')+' as of '+when(asof)+'</p></div>'+disclosure+'</header>'+
    '<div class="etf-summary"><div><span>'+(sourceLabel?'Listed positions':'Disclosed positions')+'</span><strong>'+holdings.length+'</strong></div><div><span>Largest position</span><strong>'+e(displayWeight(top.weight))+'</strong><small>'+e(top.name)+'</small></div>'+
    '<div><span>Also held directly</span><strong>'+new Set(overlap.map(h=>h.isin)).size+'</strong><small>'+e(displayWeight(overlap.reduce((total,h)=>total+h.weight,0)))+' of fund net assets</small></div></div>'+
    '<div class="filter-bar">'+searchField('fund-holdings-query',session.fundQuery,'Search fund holdings','Name, ticker or industry')+'</div>'+
    (rows.length?'<div class="table-scroll" '+rowWindow('fund-holdings','Fund holdings table')+'><table><thead><tr><th scope="col">Instrument</th><th scope="col">Weight in fund</th><th scope="col">Industry / type</th><th scope="col">Quantity held by fund</th><th scope="col">Your est. exposure</th></tr></thead><tbody>'+
    rows.map(h=>'<tr><th scope="row"><span class="etf-name"><b>'+e(h.name)+'</b><small>'+e(h.isin??'')+(direct.has(h.isin)?' <span class="overlap-label">Direct position</span>':'')+'</small></span></th>'+
      '<td><span class="etf-weight"><i style="--constituent:'+Math.max(0,h.weight)/Math.max(top.weight,1)*100+'%"></i><b>'+e(displayWeight(h.weight))+'</b></span></td>'+
      '<td>'+e(h.sector)+'</td><td>'+num(h.quantity)+'</td><td>'+scaled(h.weight)+'</td></tr>').join('')+'</tbody></table></div>':empty('No matching holdings'))+
    rowCount(rows.length,sourceLabel?'positions':'disclosed positions')+'<footer class="card-foot"><span>'+e(sourceNote?sourceNote+' ':'')+'Estimated exposure is your saved position value multiplied by the listed weight.</span></footer></article>';
}

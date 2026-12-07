import {cash, empty, escape as e, nameOf, num, pct, svg, when} from './format.js';
import {matchesQuery} from './rows.js';

const formatValue = (state, value) => cash(value, {privateMode:state.privateMode});
const percentage = (value, total) => total > 0 ? 100 * value / total : null;

export function estimateExposure(model) {
  const direct = new Map(model.equity.map(row => [row.isin, row]));
  const mapped = new Map();
  const disclosures = [];
  let covered = 0;
  let identified = 0;
  let unidentified = 0;
  for (const fund of model.funds) {
    const disclosure = model.fundHoldings?.[fund.isin];
    if (!disclosure?.holdings?.length || !(fund.value > 0)) continue;
    covered += fund.value;
    disclosures.push({fund, ...disclosure});
    for (const item of disclosure.holdings) {
      if (!Number.isFinite(item.weight)) continue;
      const value = item.weight * fund.value / 100;
      const isin = String(item.symbol || item.isin || '').trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9.-]{0,15}$/.test(isin)) {
        unidentified += value;
        continue;
      }
      identified += value;
      if (!mapped.has(isin)) mapped.set(isin, {
        isin, name:item.name || isin, direct:direct.get(isin), indirect:0, funds:new Map(),
      });
      const exposure = mapped.get(isin);
      exposure.indirect += value;
      exposure.funds.set(fund.isin, (exposure.funds.get(fund.isin) ?? 0) + value);
    }
  }
  const rows = [...mapped.values()].map(row => ({...row, combined:(row.direct?.value ?? 0) + row.indirect}));
  const overlap = rows.filter(row => row.direct && row.indirect > 0);
  return {rows, overlap, disclosures, covered, identified, unidentified,
    missing:Math.max(0, model.fundValue - covered),
    residual:covered - identified - unidentified,
    overlapValue:overlap.reduce((total,row) => total + row.indirect, 0)};
}

const heading = (label, value, note) => '<div><span>'+e(label)+'</span><strong>'+value+
  '</strong><small>'+note+'</small></div>';

export function exposurePanel(state, model) {
  const result = estimateExposure(model);
  const dates = [...new Set(result.disclosures.map(d => d.asof).filter(Boolean))].sort();
  const period = dates.length > 1 ? when(dates[0])+' – '+when(dates.at(-1)) : when(dates[0]);
  const sourceLinks = result.disclosures.map(({fund, asof, source, sourceLabel}) => {
    const text = e(nameOf(fund))+' · '+when(asof)+(sourceLabel?' · '+e(sourceLabel):'');
    return typeof source==='string' && source.startsWith('https://')
      ? '<li><a href="'+e(source)+'" target="_blank" rel="noopener noreferrer">'+text+' '+svg('ExternalLink',12)+'</a></li>'
      : '<li>'+text+'</li>';
  }).join('');
  return '<section class="card revised-panel" id="portfolio-exposure" aria-labelledby="exposure-title">'+
    '<header class="card-head"><div><h2 id="exposure-title">Direct and indirect exposure</h2>'+
    '<p>Positions inside the funds you hold'+(dates.length?' · disclosures '+period:'')+'</p></div></header>'+
    (result.disclosures.length ? '<div class="etf-summary revised-summary">'+
      heading('Also held directly',num(result.overlap.length),pct(percentage(result.overlapValue,model.fundValue),1)+' of fund value through these holdings')+
      heading('Value with disclosures',pct(percentage(result.covered,model.fundValue),1),result.disclosures.length+' of '+model.funds.length+' funds and ETFs')+
      heading('Exposure with a ticker',pct(percentage(result.identified,model.fundValue),1),'Share of fund value mapped to instruments')+'</div>'+
      '<div class="filter-bar revised-filters"><label class="field-search">'+svg('Search',16)+
      '<input type="search" data-exposure-query aria-label="Search underlying holdings" placeholder="Company or ticker"></label>'+
      '<label class="revised-control">Show <select data-exposure-filter aria-label="Exposure filter">'+
      '<option value="direct">Direct overlap</option><option value="funds">Held through multiple funds</option><option value="all">All identified instruments</option></select></label>'+
      '<label class="revised-control">Sort by <select data-exposure-sort aria-label="Exposure sort">'+
      '<option value="combined">Total exposure</option><option value="indirect">Indirect exposure</option><option value="direct">Direct exposure</option></select></label></div>'+
      '<div data-exposure-results>'+exposureResults(state,model,result,'direct','combined','',25)+'</div>'+
      '<details class="revised-disclosure"><summary>Disclosure dates and coverage</summary><p>'+
      formatValue(state,result.unidentified)+' in listed instruments or cash without a mapped ticker. '+
      formatValue(state,result.missing)+' in funds without a saved disclosure. Listed weights are used as published and can include rounding or cash adjustments.</p>'+
      '<ul>'+sourceLinks+'</ul></details>'+
      '<footer class="card-foot"><span>Estimates apply disclosed weights to the saved fund market value. Direct and indirect positions match by ticker.</span></footer>'
      : empty('No fund disclosures available in this view','The section will show aggregate exposure when saved disclosures are available.'))+'</section>';
}

function exposureResults(state, model, result, filter, sort, query, limit) {
  const value = row => sort==='direct' ? row.direct?.value ?? 0 : row[sort];
  const funds = new Map(result.disclosures.map(disclosure=>[disclosure.fund.isin,disclosure]));
  const rows = result.rows.filter(row => (filter==='all'||(filter==='direct'?row.direct&&row.indirect>0:row.funds.size>1)) &&
    matchesQuery(query,[row.direct ? nameOf(row.direct) : row.name,row.isin]))
    .sort((a,b) => value(b) - value(a) || a.name.localeCompare(b.name));
  return (rows.length ? '<div class="table-scroll revised-table" role="region" tabindex="0" aria-label="Underlying exposure results"><table>'+
    '<thead><tr><th scope="col">Underlying security</th><th scope="col">Direct</th><th scope="col">Via funds</th><th scope="col">Total</th><th scope="col">Portfolio weight</th></tr></thead><tbody>'+
    rows.slice(0,limit).map(row => {
      const name = row.direct ? nameOf(row.direct) : row.name;
      const breakdown = [...row.funds].sort((a,b)=>b[1]-a[1]).map(([isin, value])=>{
        const disclosure = funds.get(isin);
        return '<li><span>'+e(nameOf(disclosure.fund))+' · '+when(disclosure.asof)+'</span><b>'+formatValue(state,value)+'</b></li>';
      }).join('');
      return '<tr><th scope="row">'+(row.direct?'<button class="plain-link" data-security="'+e(row.isin)+'">'+e(name)+'</button>':e(name))+
        '<small class="quote-stamp">'+e(row.isin)+'</small><details class="exposure-sources"><summary>'+
        row.funds.size+(row.funds.size===1?' fund':' funds')+'</summary><ul>'+breakdown+'</ul></details></th>'+
        '<td>'+formatValue(state,row.direct?.value)+'</td><td>'+formatValue(state,row.indirect)+'</td>'+
        '<td><b>'+formatValue(state,row.combined)+'</b></td><td>'+pct(percentage(row.combined,model.total),2)+'</td></tr>';
    }).join('')+'</tbody></table></div>' : empty('No underlying instruments match'))+
    '<footer class="card-foot revised-results-foot"><span role="status">'+Math.min(limit,rows.length)+' of '+rows.length+' underlying instruments</span>'+
    (rows.length>limit?'<button class="secondary" type="button" data-exposure-more>Show more</button>':'')+'</footer>';
}

export function mountExposure(root, state, model) {
  const panel = root.querySelector('#portfolio-exposure');
  const output = panel?.querySelector('[data-exposure-results]');
  if (!output) return;
  const result = estimateExposure(model);
  let limit = 25;
  const refresh = () => {
    output.innerHTML = exposureResults(state,model,result,panel.querySelector('[data-exposure-filter]').value,
      panel.querySelector('[data-exposure-sort]').value,panel.querySelector('[data-exposure-query]').value,limit);
  };
  panel.addEventListener('input', event => {
    if (!event.target.matches('[data-exposure-query],[data-exposure-filter],[data-exposure-sort]')) return;
    limit = 25;
    refresh();
  });
  panel.addEventListener('click',event => {
    if (!event.target.closest('[data-exposure-more]')) return;
    const prior = limit;
    limit += 25;
    refresh();
    const next = output.querySelectorAll('tbody tr')[prior];
    next?.setAttribute('tabindex','-1');
    next?.focus();
  });
}

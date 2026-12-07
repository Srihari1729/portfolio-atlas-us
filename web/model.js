export const sum = (rows, key) => rows.reduce((total, row) => total + (typeof key === 'function' ? key(row) : row[key] ?? 0), 0);
export const div = (a, b) => Number.isFinite(a) && b ? a / b : null;
export const percent = (a, b) => Number.isFinite(a) && b ? 100 * a / b : null;
export function by(rows, key) {
  const groupFor = typeof key === 'function' ? key : row => row[key];
  const groups = new Map();
  for (const row of rows) {
    const group = groupFor(row);
    if (groups.has(group)) groups.get(group).push(row);
    else groups.set(group, [row]);
  }
  return groups;
}

export function parseDate(value) {
  if (!value) return null;
  const parts = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const ts = parts ? Date.UTC(+parts[3], +parts[1] - 1, +parts[2]) : Date.parse(value.replace(/^(\d{1,2})[ -]([a-z]{3})[ -](\d{4}).*$/i, '$1 $2 $3 UTC'));
  return Number.isFinite(ts) ? ts : null;
}

const day = 86400000;
export function annualize(flows, date, terminal) {
  if (!flows.length || !Number.isFinite(date) || !Number.isFinite(terminal) || terminal <= 0) return null;
  const terms = flows.map(f => [f.amount, (date - f.date) / (365 * day)]);
  const valueAt = rate => sum(terms, ([amount, years]) => amount * Math.exp(rate * years));
  let low = -20;
  let high = 20;
  if (valueAt(low) >= terminal || valueAt(high) <= terminal) return null;
  for (let i = 0; i < 68; i++) {
    const mid = (low + high) / 2;
    if (valueAt(mid) < terminal) low = mid;
    else high = mid;
  }
  return Math.expm1((low + high) / 2) * 100;
}

function enrich(account) {
  const end = parseDate(account.meta.date);
  for (const row of account.holdings) {
    row.valuationDate = account.meta.date;
    const datedLots = (account.lots[row.isin] ?? []).flatMap(lot => {
      const date = parseDate(lot.date);
      return date !== null && date < end && lot.rate > 0 && lot.qty > 0
        ? [{amount: lot.rate * lot.qty, date, event: lot.corp}] : [];
    });
    const equity = row.asset === 'Equity';
    const evidence = row.costEvidence;
    const reconciledFlows = evidence?.flows
      ? evidence.flows.map(lot => ({...lot,date:parseDate(lot.date)}))
        .filter(lot => lot.date != null && lot.date < end && lot.amount > 0)
      : datedLots;
    const flowCost = sum(reconciledFlows,'amount');
    const reconciled = row.cost_value > 0 && Math.abs(flowCost - row.cost_value) <= Math.max(.02,.01 * row.cost_value);
    row.lotFlows = row.cur_value > 0 && reconciled ? reconciledFlows : [];
    const purchases = row.lotFlows.filter(lot => lot.event === 'T');
    const outlay = sum(purchases, 'amount');
    const matches = row.cost_value > 0 && Math.abs(outlay - row.cost_value) <= Math.max(.02, .01 * row.cost_value);
    row.tradeFlows = matches && row.live && !evidence?.actions?.length ? purchases : [];
    row.xirr = annualize(row.lotFlows, end, row.cur_value) ?? row.mf_xirr ?? null;
    row.tradeXirr = annualize(row.tradeFlows, end, row.cur_value);
    row.navType = row.usFundType || row.navType || (equity ? (row.usAssetType === 'other' ? 'Other security' : 'Stock') : /\bETF\b/i.test(row.name ?? '') ? 'ETF' : 'Fund');
    row.label = row.fundStatement?.scheme ?? row.fund?.name ?? row.name;
  }
}

function aggregate(positions, total, end) {
  const latest = positions.slice().sort((a,b) => Number(b.live) - Number(a.live) || (b.snapshotAt || '').localeCompare(a.snapshotAt || '') || a.account - b.account)[0];
  const valued = positions.filter(p => p.cur_value != null);
  const covered = positions.filter(p => p.cost_value != null && p.cur_value != null);
  const quotes = positions.filter(p => Number.isFinite(p.day_chg) && Number.isFinite(p.cur_value) && p.previousClose > 0 && p.quoteDate === latest.valuationDate);
  const gains = sum(covered, p => p.cur_value - p.cost_value);
  const value = valued.length ? sum(valued,'cur_value') : null;
  const cost = covered.length ? sum(covered,'cost_value') : null;
  const session = quotes.length ? sum(quotes,'day_chg') : null;
  const previousValue = sum(quotes,p => p.cur_value - p.day_chg);
  const lotRows = positions.filter(p => p.xirr != null && p.lotFlows.length);
  const tradeRows = positions.filter(p => p.tradeXirr != null);
  const lotValue = sum(lotRows,'cur_value');
  const tradeValue = sum(tradeRows,'cur_value');
  const reported = positions.filter(p => p.xirr != null);
  const sameDatePosition = positions.length===1 && parseDate(latest.valuationDate)===end;
  const xirr = sameDatePosition ? latest.xirr : latest.asset === 'Equity'
    ? annualize(lotRows.flatMap(p => p.lotFlows), end, lotValue)
    : reported.length === 1 ? reported[0].xirr : null;
  return {
    ...latest, positions, value, cost, session, previousValue, xirr,
    xirrValue: latest.asset === 'Equity' ? lotValue : reported.length === 1 ? reported[0].cur_value : 0,
    tradeXirr: sameDatePosition ? latest.tradeXirr : annualize(tradeRows.flatMap(p => p.tradeFlows), end, tradeValue),
    tradeXirrValue: tradeValue,
    transferLots: lotRows.some(p => p.lotFlows.some(lot => lot.event === 'Offmarket')),
    inheritedBasis: lotRows.some(p => p.lotFlows.some(lot => lot.event !== 'T')),
    gain: covered.length ? gains : null, gainPct: percent(gains,cost),
    weight: percent(value,total), move: session == null ? null : percent(session,previousValue),
    coveredValue: sum(covered,'cur_value'), quoteValue: sum(quotes,'cur_value'),
    valued: valued.length, costCount: covered.length, qty: sum(positions,'qty'),
    stamped: positions.every(p => p.live), pinned: false,
  };
}

export function buildModel(source) {
  const accounts = source.accounts ?? [];
  accounts.forEach(enrich);
  const result = {};
  for (const scope of ['all','1','2']) {
    const selected = accounts.filter(account => scope === 'all' || String(account.number) === scope);
    const positions = selected.flatMap(account => account.holdings);
    const us=source.usScopes?.[scope];
    const total=us ? us.total : positions.length && positions.every(p=>Number.isFinite(p.cur_value)) ? sum(positions,'cur_value') : null;
    const scopeLabel=scope==='all'?'Combined portfolio':scope==='1'?'Stocks & other':'Funds & ETFs';
    const end = Math.max(...selected.map(account => parseDate(account.meta.date)));
    const rows = [...by(positions,'isin').values()].map(group => aggregate(group,total,end))
      .sort((a,b) => (b.value ?? -1) - (a.value ?? -1));
    const equity = rows.filter(row => row.asset === 'Equity');
    const funds = rows.filter(row => row.asset !== 'Equity');
    const valuation = equity.filter(row => row.pe > 0 && row.value > 0);
    const xirrPositions = positions.filter(p => p.xirr != null && p.lotFlows.length);
    const tradeXirrPositions = positions.filter(p => p.tradeXirr != null);
    const gain = rows.some(r=>Number.isFinite(r.gain)) ? sum(rows,'gain') : null;
    const cost = rows.some(r=>Number.isFinite(r.cost)) ? sum(rows,'cost') : null;
    const session = rows.some(r=>Number.isFinite(r.session)) ? sum(rows,'session') : null;
    const knownValue = sum(rows,'coveredValue');
    const previous = sum(rows,'previousValue');
    const hhi = sum(rows, row => ((row.weight ?? 0) / 100) ** 2);
    result[scope] = {
      scope, scopeLabel, us, selected, rows, positions, equity, funds, total, cost, gain, knownValue,
      gainPct: percent(gain,cost), session, previous, sessionPct: percent(session,previous),
      equityValue: sum(equity,'value'), fundValue: sum(funds,'value'),
      quoteValue: sum(rows,'quoteValue'), top10: rows.length && total>0 ? sum(rows.slice(0,10),'weight') : null,
      matched: sum(rows,'costCount'), priced: rows.filter(row => row.stamped).length,
      shared: rows.filter(row => row.positions.length > 1),
      date: selected[0]?.meta?.date ?? null, indices: selected.at(-1)?.indices ?? [],
      pe: div(sum(valuation,'value'),sum(valuation,row => row.value / row.pe)),
      peCoverage: percent(sum(valuation,'value'),sum(equity,'value')),
      xirr: annualize(xirrPositions.flatMap(row => row.lotFlows),end,sum(xirrPositions,'cur_value')),
      xirrCoverage: percent(sum(xirrPositions,'cur_value'),total),
      tradeXirr: annualize(tradeXirrPositions.flatMap(row => row.tradeFlows),end,sum(tradeXirrPositions,'cur_value')),
      tradeXirrCoverage: percent(sum(tradeXirrPositions,'cur_value'),total),
      hhi: total>0 ? hhi : null, effective: total>0 ? div(1,hhi) : null,
      sector: grouped(equity,'sector'), cap: grouped(equity,'mcap_bucket'), fundTypes: grouped(funds,'navType'),
      snapshotTime: selected.map(a => a.meta?.live?.asof),
    };
  }
  return result;
}

export function grouped(rows,key) {
  return [...by(rows,row => row[key] || 'Unclassified')].map(([name, holdings]) => ({
    name, holdings, value: sum(holdings,'value'), weight: sum(holdings,'weight'),
    session: sum(holdings,'session'), count: holdings.length,
  })).sort((a,b) => b.value - a.value);
}

export function treemap(items, width, height) {
  const positive = items.filter(item => item.value > 0).slice().sort((a,b) => b.value - a.value);
  const scale = width * height / sum(positive,'value');
  const pending = positive.map(item => ({ item, area: item.value * scale }));
  const bounds = {x:0,y:0,w:width,h:height};
  const rectangles = [];
  const score = (row, edge) => {
    if (!row.length) return Infinity;
    const area = sum(row,'area');
    return Math.max(edge ** 2 * row[0].area / area ** 2, area ** 2 / (edge ** 2 * row.at(-1).area));
  };
  while (pending.length) {
    const row = [pending.shift()];
    const edge = Math.min(bounds.w,bounds.h);
    while (pending.length && score([...row,pending[0]],edge) <= score(row,edge)) row.push(pending.shift());
    const area = sum(row,'area');
    const strip = area / edge;
    const vertical = bounds.w >= bounds.h;
    let offset = 0;
    for (const node of row) {
      const length = node.area / strip;
      rectangles.push({...node.item, x:bounds.x + (vertical ? 0 : offset), y:bounds.y + (vertical ? offset : 0),
        w:vertical ? strip : length, h:vertical ? length : strip});
      offset += length;
    }
    if (vertical) { bounds.x += strip; bounds.w -= strip; }
    else { bounds.y += strip; bounds.h -= strip; }
  }
  return rectangles;
}

export const chartRanges = ['1D','1M','3M','6M','1Y','3Y','5Y'];

export function inRange(points, range, anchorStart=false) {
  if (!points.length || range === 'All') return points;
  if (range === '1D') return points.slice(-2);
  const date = new Date(points.at(-1)[0] + 'T00:00:00Z');
  if (range === '1W') {
    date.setUTCDate(date.getUTCDate() - 7);
    const boundary = date.toISOString().slice(0,10);
    const start = points.findLastIndex(point => point[0] <= boundary);
    return start >= 0 ? points.slice(start) : [];
  }
  const months = {'1M':1,'3M':3,'6M':6,'1Y':12,'3Y':36,'5Y':60,'10Y':120}[range];
  if(!months)return points;
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  date.setUTCDate(Math.min(day,new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate()));
  const boundary = date.toISOString().slice(0,10);
  if(anchorStart) {
    const start=points.findLastIndex(point=>point[0]<=boundary);
    return start>=0 ? points.slice(start) : [];
  }
  return points.filter(point => point[0] >= boundary);
}

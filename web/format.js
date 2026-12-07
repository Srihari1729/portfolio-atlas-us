import icons from './icons.js';

const decimal = new Intl.NumberFormat('en-US', {maximumFractionDigits:2});
const units = new Intl.NumberFormat('en-US', {maximumFractionDigits:6});
export const quantity = value => Number.isFinite(value) ? units.format(value) : '—';
const two = new Intl.NumberFormat('en-US', {minimumFractionDigits:2,maximumFractionDigits:2});
export const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export const num = value => Number.isFinite(value) ? decimal.format(value) : '—';
export const fixed = (value, digits=2) => Number.isFinite(value) ? value.toFixed(digits) : '—';
export const sign = value => value < 0 ? '−' : value > 0 ? '+' : '';
export const pct = (value, digits=2, signed=false) => Number.isFinite(value)
  ? (value < 0 ? '−' : signed ? sign(value) : '') + Math.abs(value).toFixed(digits) + '%'
  : '—';
export const ink = value => value < 0 ? 'negative' : value > 0 ? 'positive' : '';
const dateOptions = {day:'numeric',month:'short',year:'numeric'};
const dateFormatters = new Map();
const formattedDates = new Map();
export function when(value, options=dateOptions) {
  if (!value) return '—';
  const key=JSON.stringify(options);
  const cacheKey=key+value;
  if (formattedDates.has(cacheKey)) return formattedDates.get(cacheKey);
  if (!dateFormatters.has(key)) dateFormatters.set(key,new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',...options}));
  const date=new Date(typeof value==='string'&&value.length===10 ? value+'T12:00:00Z' : value);
  if (!Number.isFinite(date.getTime())) return '—';
  const formatted=dateFormatters.get(key).format(date);
  if (formattedDates.size>=12000) formattedDates.clear();
  formattedDates.set(cacheKey,formatted);
  return formatted;
}
const lotRate = new Intl.NumberFormat('en-US', {maximumFractionDigits:4});
export const cash = (value, {compact=true, signed=false, privateMode=false, maxDigits=2}={}) => {
  if (!Number.isFinite(value)) return '—';
  if (privateMode) return '$••••';
  const prefix = (value < 0 ? '−' : signed ? sign(value) : '') + '$';
  const magnitude = Math.abs(value);
  if (compact && magnitude >= 1e9) return prefix + two.format(magnitude / 1e9) + 'B';
  if (compact && magnitude >= 1e6) return prefix + two.format(magnitude / 1e6) + 'M';
  if (compact && magnitude >= 1e3) return prefix + two.format(magnitude / 1e3) + 'K';
  return prefix + (maxDigits===4 ? lotRate : two).format(magnitude);
};
export const svg = (name, size=18) => '<svg aria-hidden="true" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+(icons[name] ?? '')+'</svg>';
export const titleCase = value => value && value === value.toUpperCase()
  ? value.toLowerCase().replace(/\b[a-z]/g, match => match.toUpperCase()).replace(/\b(US|USA|ETF|ETN|ADR|REIT|S&P|SPDR|MSCI|NYSE|LLC)\b/gi, match => match.toUpperCase())
  : value;
export const ticker = row => row.marketQuote?.symbol || row.symbol || row.isin || '';
export const nameOf = row => row?.label || row?.name || row?.symbol || '';
export function shortName(row) {
  const name = nameOf(row);
  return name?.replace(/\bMutual Fund\b/gi,'').replace(/\s+Limited\.?$/i,'').replace(/\bOpen Ended\b/gi,'').replace(/\s+/g,' ').trim();
}
export const empty = (title, detail='') => '<div class="empty"><span>'+svg('Info',19)+'</span><strong>'+escape(title)+'</strong>'+(detail?'<p>'+escape(detail)+'</p>':'')+'</div>';

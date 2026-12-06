/* Bilingual EN/ES formatting, dynamic date helpers, and lazy Google Font loading */
import { CAT_ES, FONTS } from './constants.js';

let LANG = 'en';
let LOC = 'en-US';
let money = null;
let money0 = null;
const loadedFonts = new Set(['classic']);

export function getLang() { return LANG; }
export function getLoc() { return LOC; }

export function L(en, es) {
  return LANG === 'es' ? es : en;
}

export function tc(c) {
  return LANG === 'es' && CAT_ES[c] ? CAT_ES[c] : c;
}

export function cap(s) {
  return s ? s[0].toLocaleUpperCase(LOC) + s.slice(1) : s;
}

export function nf(nloc, c, o = {}) {
  try {
    return new Intl.NumberFormat(nloc, { style: 'currency', currency: c, currencyDisplay: 'narrowSymbol', useGrouping: 'always', ...o });
  } catch {
    return new Intl.NumberFormat(nloc, { style: 'currency', currency: c, ...o });
  }
}

export function setLocale(settings) {
  const s = settings || {};
  LANG = s.lang === 'es' ? 'es' : 'en';
  LOC = LANG === 'es' ? 'es-ES' : 'en-US';
  const c = s.currency === 'EUR' ? 'EUR' : 'USD';
  const nloc = LANG === 'es' ? (c === 'EUR' ? 'es-ES' : 'es-US') : 'en-US';
  money = nf(nloc, c, {});
  money0 = nf(nloc, c, { maximumFractionDigits: 0, minimumFractionDigits: 0 });
  if (typeof document !== 'undefined') document.documentElement.lang = LANG;
}

setLocale({ lang: 'en', currency: 'USD' });

/* Lazy-loads optional font pairings only when selected */
export function ensureFontLoaded(fontKey) {
  if (typeof document === 'undefined' || loadedFonts.has(fontKey)) return;
  const spec = FONTS[fontKey];
  if (!spec || !spec[3]) { loadedFonts.add(fontKey); return; }
  loadedFonts.add(fontKey);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = spec[3];
  document.head.appendChild(link);
}

export const r2 = (n) => Math.round((+n || 0) * 100) / 100;
export const fm = (n) => money.format(r2(n));
export const fm0 = (n) => money0.format(Math.round(+n || 0));
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uid = () => Math.random().toString(36).slice(2, 10);

/* Pure UTC date helpers */
export const pd = (s) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3]) : null;
};
export const ds = (t) => new Date(t).toISOString().slice(0, 10);
export const mk = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;
export const kp = (k) => {
  const [y, m] = k.split('-').map(Number);
  return [y, m - 1];
};
export const dim = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
export const addM = (k, n) => {
  let [y, m] = kp(k);
  m += n;
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  return mk(y, m);
};
export const mdiff = (a, b) => {
  const [ay, am] = kp(a);
  const [by, bm] = kp(b);
  return (ay - by) * 12 + (am - bm);
};
export const addMonthsDate = (t, n) => {
  const d = new Date(t);
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth() + n;
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  return Date.UTC(y, m, Math.min(d.getUTCDate(), dim(y, m)));
};

/* Dynamic local "today" helpers — never frozen across midnight in installed PWAs */
export const getToday = () => new Date();
export const getTodayUTC = (now = getToday()) => Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
export const getTodayStr = (now = getToday()) => ds(getTodayUTC(now));
export const getCurrentMonthKey = (now = getToday()) => mk(now.getFullYear(), now.getMonth());

/* Localized date labels */
export const mName = (i) => cap(new Date(Date.UTC(2000, i, 1)).toLocaleDateString(LOC, { timeZone: 'UTC', month: 'long' }));
export const mShort = (i) => cap(new Date(Date.UTC(2000, i, 1)).toLocaleDateString(LOC, { timeZone: 'UTC', month: 'short' }).replace('.', ''));
export const wk0 = () => (LANG === 'es' ? 1 : 0);
export const wdShort = () => {
  const o = [];
  for (let i = 0; i < 7; i++) {
    const d = (i + wk0()) % 7;
    o.push(cap(new Date(Date.UTC(2023, 0, 1 + d)).toLocaleDateString(LOC, { timeZone: 'UTC', weekday: 'short' }).replace('.', '')));
  }
  return o;
};
export const kLabel = (k) => { const [y, m] = kp(k); return `${mName(m)} ${y}`; };
export const kShort = (k) => { const [y, m] = kp(k); return `${mShort(m)} ${y}`; };
export const dfmt = (t, o) => new Date(t).toLocaleDateString(LOC, { timeZone: 'UTC', ...o });
export const sDate = (t) => dfmt(t, { month: 'short', day: 'numeric' });
export const wDate = (t) => dfmt(t, { weekday: 'short', month: 'short', day: 'numeric' });
export const lDate = (t) => dfmt(t, { month: 'short', day: 'numeric', year: 'numeric' });
export const fDate = (t) => cap(dfmt(t, { weekday: 'long', month: 'long', day: 'numeric' }));
export const wkday = (t) => dfmt(t, { weekday: 'long' });
export const ord = (n) => {
  n = +n;
  if (LANG === 'es') return String(n);
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
export const plural = (n, en1, enN, es1, esN) => (n === 1 ? L(en1, es1) : L(enN, esN));
export const moN = (n) => L(`${n} month${n > 1 ? 's' : ''}`, `${n} mes${n > 1 ? 'es' : ''}`);
export const rcN = (n) => `${n} ${plural(n, 'receipt', 'receipts', 'recibo', 'recibos')}`;

export const fqInc = () => ({
  biweekly: L('Every 2 weeks', 'Cada 2 semanas'),
  weekly: L('Weekly', 'Semanal'),
  twice_monthly: L('Twice a month', 'Dos veces al mes'),
  monthly: L('Monthly', 'Mensual'),
  one_time: L('One-time / bonus', 'Única vez / bono'),
});

export const fqExp = () => ({
  monthly: L('Monthly', 'Mensual'),
  twice_monthly: L('Twice a month', 'Dos veces al mes'),
  biweekly: L('Every 2 weeks', 'Cada 2 semanas'),
  weekly: L('Weekly', 'Semanal'),
  every_n_months: L('Every few months (save monthly)', 'Cada varios meses (ahorrar cada mes)'),
  one_time: L('One-time', 'Única vez'),
});

export const shortF = () => ({
  monthly: L('Monthly', 'Mensual'),
  twice_monthly: L('Twice a month', 'Dos veces al mes'),
  biweekly: L('Every 2 weeks', 'Cada 2 semanas'),
  weekly: L('Weekly', 'Semanal'),
  one_time: L('One-time', 'Única vez'),
});

export const numOrNull = (v) => (v === '' || v == null ? null : (isFinite(+v) ? +v : null));
export const opts = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}"${k === v ? ' selected' : ''}>${esc(l)}</option>`).join('');
export const catOpt = (c, sel) => `<option value="${esc(c)}"${c === sel ? ' selected' : ''}>${esc(tc(c))}</option>`;

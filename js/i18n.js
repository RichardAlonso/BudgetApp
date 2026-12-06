/* Multi-language (EN/ES/RU/FR/PT) formatting, 12 currencies, Russian-aware plurals, dynamic date helpers */
import { CAT_NAMES, CURRENCY_CODES, FONTS, LANGUAGES } from './constants.js';
import { FR } from './locales/fr.js';
import { PT } from './locales/pt.js';
import { RU } from './locales/ru.js';

const DICTS = { ru: RU, fr: FR, pt: PT };

let LANG = 'en';
let LOC = 'en-US';
let CUR_CODE = 'USD';
let money = null;
let money0 = null;
let moneyC = null;
const loadedFonts = new Set(['classic']);

export function getLang() { return LANG; }
export function getLoc() { return LOC; }
export function getCurrency() { return CUR_CODE; }

export function L(en, es, vars) {
  let out;
  if (LANG === 'es') out = es;
  else if (LANG === 'en') out = en;
  else out = DICTS[LANG]?.[en] ?? en;
  if (vars && out) {
    out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  }
  return out;
}

export function tc(c) {
  return CAT_NAMES[LANG]?.[c] || c;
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

export function currencyLocale(lang, c) {
  if (lang === 'ru') return 'ru-RU';
  if (lang === 'fr') return c === 'CAD' ? 'fr-CA' : c === 'CHF' ? 'fr-CH' : 'fr-FR';
  if (lang === 'pt') return c === 'EUR' ? 'pt-PT' : 'pt-BR';
  if (lang === 'es') return c === 'EUR' ? 'es-ES' : c === 'MXN' ? 'es-MX' : c === 'ARS' ? 'es-AR' : c === 'COP' ? 'es-CO' : 'es-US';
  return c === 'GBP' ? 'en-GB' : c === 'CAD' ? 'en-CA' : 'en-US';
}

export function setLocale(settings) {
  const s = settings || {};
  LANG = LANGUAGES[s.lang] ? s.lang : 'en';
  LOC = LANGUAGES[LANG].loc;
  const c = CURRENCY_CODES.includes(s.currency) ? s.currency : 'USD';
  CUR_CODE = c;
  const nloc = currencyLocale(LANG, c);
  money = nf(nloc, c, {});
  money0 = nf(nloc, c, { maximumFractionDigits: 0, minimumFractionDigits: 0 });
  try {
    moneyC = new Intl.NumberFormat(nloc, { style: 'currency', currency: c, currencyDisplay: 'narrowSymbol', notation: 'compact', maximumFractionDigits: 1 });
  } catch {
    moneyC = money0;
  }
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
export const fmCompact = (n) => {
  const v = +n || 0;
  return Math.abs(v) >= 1000 ? moneyC.format(v) : money0.format(Math.round(v));
};
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uid = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 12) : Math.random().toString(36).slice(2, 10));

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
export const wk0 = () => LANGUAGES[LANG]?.weekStart ?? 0;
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
export const sDate = (t) => dfmt(t, { month: 'short', day: 'numeric' }).replace(/\.$/, '');
export const wDate = (t) => dfmt(t, { weekday: 'short', month: 'short', day: 'numeric' }).replace(/\.$/, '');
export const lDate = (t) => dfmt(t, { month: 'short', day: 'numeric', year: 'numeric' });
export const fDate = (t) => cap(dfmt(t, { weekday: 'long', month: 'long', day: 'numeric' }));
export const wkday = (t) => dfmt(t, { weekday: 'long' });

export const ord = (n) => {
  n = +n;
  if (LANG === 'fr') return n === 1 ? '1er' : String(n);
  if (LANG === 'ru') return `${n}-е`;
  if (LANG !== 'en') return String(n);
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

/* Russian 3-form Slavic plural rule (1 / 2-4 / 5+) */
function ruPick(n, one, few, many) {
  const a = Math.abs(Math.trunc(+n || 0));
  const m10 = a % 10;
  const m100 = a % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const PLURALS = {
  month: { en: ['month', 'months'], es: ['mes', 'meses'], ru: ['месяц', 'месяца', 'месяцев'], fr: ['mois', 'mois'], pt: ['mês', 'meses'] },
  day: { en: ['day', 'days'], es: ['día', 'días'], ru: ['день', 'дня', 'дней'], fr: ['jour', 'jours'], pt: ['dia', 'dias'] },
  receipt: { en: ['receipt', 'receipts'], es: ['recibo', 'recibos'], ru: ['чек', 'чека', 'чеков'], fr: ['reçu', 'reçus'], pt: ['recibo', 'recibos'] },
  entry: { en: ['entry', 'entries'], es: ['gasto', 'gastos'], ru: ['запись', 'записи', 'записей'], fr: ['dépense', 'dépenses'], pt: ['registro', 'registros'] },
  item: { en: ['item', 'items'], es: ['partida', 'partidas'], ru: ['пункт', 'пункта', 'пунктов'], fr: ['poste', 'postes'], pt: ['item', 'itens'] },
  paycheck: { en: ['paycheck', 'paychecks'], es: ['cobro', 'cobros'], ru: ['выплата', 'выплаты', 'выплат'], fr: ['paie', 'paies'], pt: ['pagamento', 'pagamentos'] },
  expense: { en: ['expense', 'expenses'], es: ['gasto', 'gastos'], ru: ['расход', 'расхода', 'расходов'], fr: ['dépense', 'dépenses'], pt: ['despesa', 'despesas'] },
  Expense: { en: ['Expense', 'Expenses'], es: ['Gasto', 'Gastos'], ru: ['Расход', 'Расхода', 'Расходов'], fr: ['Dépense', 'Dépenses'], pt: ['Despesa', 'Despesas'] },
  debt: { en: ['debt', 'debts'], es: ['deuda', 'deudas'], ru: ['долг', 'долга', 'долгов'], fr: ['dette', 'dettes'], pt: ['dívida', 'dívidas'] },
  bill: { en: ['bill', 'bills'], es: ['pago', 'pagos'], ru: ['счёт', 'счёта', 'счетов'], fr: ['facture', 'factures'], pt: ['conta', 'contas'] },
  account: { en: ['account', 'accounts'], es: ['cuenta', 'cuentas'], ru: ['счёт', 'счёта', 'счетов'], fr: ['compte', 'comptes'], pt: ['conta', 'contas'] },
  subscription: { en: ['subscription', 'subscriptions'], es: ['suscripción', 'suscripciones'], ru: ['подписка', 'подписки', 'подписок'], fr: ['abonnement', 'abonnements'], pt: ['assinatura', 'assinaturas'] },
};

export function pluralWord(n, key) {
  const row = PLURALS[key];
  if (!row) return key;
  const forms = row[LANG] || row.en;
  if (LANG === 'ru' && forms.length === 3) return ruPick(n, forms[0], forms[1], forms[2]);
  return Math.abs(n) === 1 ? forms[0] : forms[1];
}

export const plural = (n, en1, enN, es1, esN) => {
  if (PLURALS[en1]) return pluralWord(n, en1);
  return n === 1 ? L(en1, es1) : L(enN, esN);
};

export const moN = (n) => `${n} ${pluralWord(n, 'month')}`;
export const dayN = (n) => `${n} ${pluralWord(n, 'day')}`;
export const rcN = (n) => `${n} ${pluralWord(n, 'receipt')}`;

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

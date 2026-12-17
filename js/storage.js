/* Sync-ready StorageAdapter boundary + LocalStorageAdapter + app Store singleton */
import {
  CURRENCY_CODES, DCAT_DEF, DEF_CATS, FONTS, FORECAST_SUBS, HUB_KEYS, LANGUAGES, LEGACY_TAB_MAP,
  PALETTES, PLAN_SUBS, SHAPES, STORAGE_KEY,
} from './constants.js';
import { getCurrentMonthKey, L, setLocale } from './i18n.js';
import { hasAny, keepMonth } from './math.js';

const stripT = (o) => JSON.stringify(o, (k, v) => (k === '_t' ? undefined : v));

/* Extracts sync-ready per-document snapshots ("settings" + "m-YYYY-MM") for future cloud adapters */
export function localDocs(S) {
  const o = {
    settings: { kind: 'settings', _t: S._t || 0, settings: S.settings, example: !!S.example, seeded: !!S.seeded },
  };
  for (const k in S.months) {
    if (keepMonth(S.months[k])) {
      o['m-' + k] = { kind: 'month', k, _t: S.months[k]._t || 0, month: S.months[k] };
    }
  }
  return o;
}

export function normalizeState(d) {
  d = d && typeof d === 'object' ? d : {};
  d.settings = Object.assign({
    theme: 'auto',
    rollover: false,
    hub: 'home',
    planSub: 'expenses',
    forecastSub: 'cashflow',
    categories: [...DEF_CATS],
    lang: 'en',
    currency: 'USD',
    palette: 'ledger',
    font: 'classic',
    shape: 'soft',
    goals: [],
    name: '',
    goalMilestones: {},
    onboarded: false,
    obStep: 0,
    dailyLine: null,
    catColors: {},
    calHeat: true,
    lastCat: 'groceries',
    favs: [],
    privacy: false,
    lastBackupAt: null,
    backupSnoozeUntil: null,
    catBuckets: {},
    accounts: [],
    netWorthHistory: {},
    lastCatchUpAt: null,
    catchUpSnoozeUntil: null,
  }, d.settings || {});

  const st = d.settings;
  if (!LANGUAGES[st.lang]) st.lang = 'en';
  if (!CURRENCY_CODES.includes(st.currency)) st.currency = 'USD';
  // Migrate legacy v1 flat `settings.tab` into v2 `hub` + sub-tab
  if (st.tab && !d.settings._v2Nav) {
    const mapped = LEGACY_TAB_MAP[st.tab];
    if (mapped) {
      st.hub = mapped.hub;
      if (mapped.hub === 'plan' && mapped.sub) st.planSub = mapped.sub;
      if (mapped.hub === 'forecast' && mapped.sub) st.forecastSub = mapped.sub;
    }
    st._v2Nav = true;
  }
  if (!HUB_KEYS.includes(st.hub)) st.hub = 'home';
  if (!PLAN_SUBS.includes(st.planSub)) st.planSub = 'expenses';
  if (!FORECAST_SUBS.includes(st.forecastSub)) st.forecastSub = 'cashflow';

  const HEX_RE = /^#[0-9a-f]{3,8}$/i;
  if (!Array.isArray(st.categories) || !st.categories.length) st.categories = [...DEF_CATS];
  if (!Array.isArray(st.dcats) || !st.dcats.length) {
    st.dcats = DCAT_DEF.map((x) => ({ id: x.id, emoji: x.emoji, color: x.color, name: null, link: null }));
  } else {
    for (const dc of st.dcats) {
      if (dc && (!dc.color || !HEX_RE.test(dc.color))) dc.color = '#7d8790';
    }
  }
  if (!PALETTES[st.palette]) st.palette = 'ledger';
  if (!FONTS[st.font]) st.font = 'classic';
  if (!SHAPES[st.shape]) st.shape = 'soft';
  if (!Array.isArray(st.goals)) st.goals = [];
  if (!st.goalMilestones || typeof st.goalMilestones !== 'object' || Array.isArray(st.goalMilestones)) st.goalMilestones = {};
  st.name = typeof st.name === 'string' ? st.name.trim().slice(0, 40) : '';
  st.obStep = Number.isInteger(st.obStep) && st.obStep > 0 && st.obStep < 5 ? st.obStep : 0;
  if (!Array.isArray(st.favs)) st.favs = [];
  if (!st.catColors || typeof st.catColors !== 'object') {
    st.catColors = {};
  } else {
    for (const [k, v] of Object.entries(st.catColors)) {
      if (typeof v !== 'string' || !HEX_RE.test(v)) delete st.catColors[k];
    }
  }
  if (!st.catBuckets || typeof st.catBuckets !== 'object') st.catBuckets = {};
  if (!Array.isArray(st.accounts)) st.accounts = [];
  if (!st.netWorthHistory || typeof st.netWorthHistory !== 'object') st.netWorthHistory = {};
  if (!Array.isArray(st.merchantRules)) {
    st.merchantRules = [];
  } else {
    st.merchantRules = st.merchantRules
      .filter((r) => r && typeof r.match === 'string' && r.match.trim() && typeof r.cat === 'string')
      .map((r) => ({ id: String(r.id || 'r' + Math.random().toString(36).slice(2, 8)), match: r.match.trim().slice(0, 60), cat: r.cat }));
  }
  if (!st.fxRates || typeof st.fxRates !== 'object') {
    st.fxRates = {};
  } else {
    for (const [k, v] of Object.entries(st.fxRates)) {
      if (typeof v !== 'number' || !isFinite(v) || !(v > 0)) delete st.fxRates[k];
    }
  }
  if (st.pinLock && (typeof st.pinLock !== 'object' || typeof st.pinLock.salt !== 'string' || typeof st.pinLock.hash !== 'string')) {
    st.pinLock = null;
  }

  d.months = d.months && typeof d.months === 'object' ? d.months : {};
  for (const k of Object.keys(d.months)) {
    if (!/^\d{4}-\d{2}$/.test(k)) { delete d.months[k]; continue; }
    const m = d.months[k];
    m.incomes = m.incomes || [];
    m.expenses = m.expenses || [];
    m.alloc = m.alloc || {};
    m.over = m.over || {};
    m.daily = Array.isArray(m.daily) ? m.daily : [];
    for (const e of m.expenses) {
      if (!Array.isArray(e.tags)) e.tags = [];
      if (e.paidDates && !Array.isArray(e.paidDates)) delete e.paidDates;
      for (const c of [e.cat, ...e.tags]) if (c && !st.categories.includes(c)) st.categories.push(c);
    }
  }
  // Someone who already has their own budget (older versions, or a setup that was interrupted
  // after they started adding data) must never be pushed back through the setup wizard.
  if (!st.onboarded && !d.example && Object.values(d.months).some(hasAny)) {
    st.onboarded = true;
    st.obStep = 0;
  }
  return d;
}

/* First launch only: pick the language and currency the device is set to, so most people never have to choose */
const REGION_CURRENCY = {
  US: 'USD', PR: 'USD', EC: 'USD', SV: 'USD', PA: 'USD', MX: 'MXN', BR: 'BRL', GB: 'GBP', RU: 'RUB', CA: 'CAD', CH: 'CHF',
  PL: 'PLN', UA: 'UAH', CO: 'COP', AR: 'ARS', ES: 'EUR', FR: 'EUR', PT: 'EUR', DE: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR',
  AT: 'EUR', IE: 'EUR', FI: 'EUR', GR: 'EUR', LU: 'EUR', SK: 'EUR', SI: 'EUR', EE: 'EUR', LV: 'EUR', LT: 'EUR', HR: 'EUR',
};
export function guessLocale(st, langs = typeof navigator !== 'undefined' ? navigator.languages || [navigator.language] : []) {
  for (const tag of langs) {
    if (!tag) continue;
    const [lang, region] = String(tag).split('-');
    if (LANGUAGES[lang.toLowerCase()]) st.lang = lang.toLowerCase();
    const cur = region && REGION_CURRENCY[region.toUpperCase()];
    if (cur && CURRENCY_CODES.includes(cur)) st.currency = cur;
    if (LANGUAGES[lang.toLowerCase()]) break;
  }
  return st;
}

/* Sync-ready LocalStorageAdapter: tracks per-doc timestamps & tombstones and reports quota errors */
export class LocalStorageAdapter {
  constructor(key = STORAGE_KEY) {
    this.key = key;
    this.sent = {};
    this.available = this._probe();
  }

  _probe() {
    try {
      localStorage.setItem(this.key + '-test', '1');
      localStorage.removeItem(this.key + '-test');
      return true;
    } catch {
      return false;
    }
  }

  load() {
    try {
      const raw = localStorage.getItem(this.key);
      const parsed = raw ? JSON.parse(raw) : null;
      const state = normalizeState(parsed);
      if (!parsed) guessLocale(state.settings); // first launch: start in the phone's language and currency
      this.baseline(state);
      return state;
    } catch {
      const state = normalizeState(null);
      this.baseline(state);
      return state;
    }
  }

  baseline(state) {
    this.sent = {};
    const docs = localDocs(state);
    for (const k in docs) this.sent[k] = stripT(docs[k]);
  }

  stampChanges(state) {
    const docs = localDocs(state);
    const now = Date.now();
    const dirty = [];
    for (const key in docs) {
      const s = stripT(docs[key]);
      if (s !== this.sent[key]) {
        this.sent[key] = s;
        if (key === 'settings') state._t = now;
        else state.months[key.slice(2)]._t = now;
        dirty.push(key);
      }
    }
    for (const key in this.sent) {
      if (!(key in docs)) {
        delete this.sent[key];
        state.tomb = state.tomb || {};
        state.tomb[key] = now;
        dirty.push(key);
      }
    }
    return dirty;
  }

  save(state) {
    this.stampChanges(state);
    try {
      localStorage.setItem(this.key, JSON.stringify(state));
      return { ok: true, quota: false };
    } catch (err) {
      const quota = err && (err.name === 'QuotaExceededError' || err.code === 22 || err.code === 1014);
      return { ok: false, quota: !!quota, error: err };
    }
  }
}

/* Central app store */
export const adapter = new LocalStorageAdapter();

const listeners = new Set();
let toastHandler = null;

export const Store = {
  S: adapter.load(),
  cur: getCurrentMonthKey(),
  memo: {},
  cfMemo: {},
  undoStack: [],
  redoStack: [],
  storageError: null, // null | 'quota' | 'nosave'
  swUpdateReady: false,

  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  onToast(fn) {
    toastHandler = fn;
  },

  toast(msg, opts) {
    if (toastHandler) toastHandler(msg, opts);
  },

  notify(reason = 'render') {
    this.memo = {};
    this.cfMemo = {};
    for (const fn of listeners) fn(reason);
  },

  savedHooks: [],
  onSaved(fn) {
    this.savedHooks.push(fn);
  },

  save() {
    const res = adapter.save(this.S);
    for (const fn of this.savedHooks) { try { fn(res); } catch {} }
    if (!res.ok) {
      this.storageError = res.quota ? 'quota' : 'nosave';
    } else if (this.storageError) {
      this.storageError = null;
    }
    return res;
  },

  canUndo() {
    return this.undoStack.length > 0;
  },

  canRedo() {
    return this.redoStack.length > 0;
  },

  checkpoint() {
    this.memo = {};
    this.undoStack.push(JSON.stringify(this.S));
    if (this.undoStack.length > 30) this.undoStack.shift();
    this.redoStack = [];
  },

  undo() {
    const snap = this.undoStack.pop();
    if (!snap) return false;
    this.redoStack.push(JSON.stringify(this.S));
    if (this.redoStack.length > 30) this.redoStack.shift();
    this.S = normalizeState(JSON.parse(snap));
    setLocale(this.S.settings);
    this.commit();
    this.toast(L('Undone', 'Deshecho'));
    return true;
  },

  redo() {
    const snap = this.redoStack.pop();
    if (!snap) return false;
    this.undoStack.push(JSON.stringify(this.S));
    if (this.undoStack.length > 30) this.undoStack.shift();
    this.S = normalizeState(JSON.parse(snap));
    setLocale(this.S.settings);
    this.commit();
    this.toast(L('Redone', 'Rehecho'));
    return true;
  },

  commit(reason = 'render') {
    this.save();
    this.notify(reason);
  },

  go(k) {
    this.cur = k;
    this.notify('month');
  },

  setHub(hub, sub) {
    if (HUB_KEYS.includes(hub)) this.S.settings.hub = hub;
    if (hub === 'plan' && PLAN_SUBS.includes(sub)) this.S.settings.planSub = sub;
    if (hub === 'forecast' && FORECAST_SUBS.includes(sub)) this.S.settings.forecastSub = sub;
    this.save();
    this.notify('nav');
  },

  routeLegacy(target) {
    const mapped = LEGACY_TAB_MAP[target];
    if (mapped) this.setHub(mapped.hub, mapped.sub);
  },

  laterMonths(k = this.cur) {
    return Object.keys(this.S.months).filter((x) => x > k).sort();
  },

  prevWithData(k = this.cur) {
    return Object.keys(this.S.months)
      .filter((x) => x < k && (this.S.months[x].incomes.length > 0 || this.S.months[x].expenses.length > 0))
      .sort()
      .pop();
  },

  laterHas(sid, list) {
    return this.laterMonths(this.cur).some((x) => this.S.months[x][list].some((i) => i.sid === sid));
  },

  propagate(list, obj, fields) {
    for (const x of this.laterMonths(this.cur)) {
      const it = this.S.months[x][list].find((i) => i.sid === obj.sid);
      if (it) fields.forEach((f) => (it[f] = obj[f]));
    }
  },
};

setLocale(Store.S.settings);
if (!adapter.available) Store.storageError = 'nosave';
try {
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) navigator.storage.persist();
} catch {}

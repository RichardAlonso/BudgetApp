/* Pure cloud-sync logic (no network, no DOM) so it can be unit-tested in Node.
   The budget is synced as documents, matching how it is stored offline:
     "settings"     shared budget settings (categories, currency, accounts…)
     "m-YYYY-MM"    one month (incomes, expenses, paycheck assignments, daily spending)
   Personal preferences follow the person (their profile), and device-only settings never leave the device. */
import { keepMonth } from './math.js';
import { mergeMonth, mergeSharedSettings } from './merge.js';

/* Follow the person to every device they sign in on (not shared with a partner) */
export const PERSONAL_KEYS = ['name', 'lang', 'theme', 'palette', 'font', 'shape', 'calHeat', 'onboarded'];

/* Stay on this device only */
export const DEVICE_KEYS = [
  'hub', 'planSub', 'forecastSub', 'privacy', 'pinLock', 'lastBackupAt', 'backupSnoozeUntil', 'obStep',
  'installHintDismissed', 'recapSeen', 'goalMilestones', 'goalMilestonesInit', 'lastCatchUpAt', 'catchUpSnoozeUntil', 'welcomeDone', 'acctNudgeOff',
];

const NOT_SHARED = new Set([...PERSONAL_KEYS, ...DEVICE_KEYS]);

/* JSON with sorted keys and no `_t` stamps, so the same content always gives the same text */
export function stableStringify(v) {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : stableStringify(x))).join(',')}]`;
  const keys = Object.keys(v).filter((k) => k !== '_t' && v[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
}

/* Short, fast fingerprint of a document's content (FNV-1a over the stable JSON) */
export function docHash(data) {
  const s = stableStringify(data);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(36)}.${s.length.toString(36)}`;
}

const clone = (x) => JSON.parse(JSON.stringify(x));

export function sharedSettings(st = {}) {
  const out = {};
  for (const k of Object.keys(st)) if (!NOT_SHARED.has(k) && !k.startsWith('_')) out[k] = st[k];
  return out;
}

export function personalSettings(st = {}) {
  const out = {};
  for (const k of PERSONAL_KEYS) if (st[k] !== undefined) out[k] = st[k];
  return out;
}

/* The documents this device would store in the cloud right now */
export function cloudDocs(S) {
  const docs = { settings: { kind: 'settings', data: { settings: sharedSettings(S.settings) } } };
  for (const k of Object.keys(S.months || {})) {
    if (keepMonth(S.months[k])) docs[`m-${k}`] = { kind: 'month', data: S.months[k] };
  }
  return docs;
}

/* What needs uploading: documents whose content differs from what was last synced, and removed months */
export function diffDocs(S, synced = {}) {
  if (S.example) return { changed: [], removed: [] }; // never upload example numbers
  const docs = cloudDocs(S);
  const changed = [];
  for (const [key, d] of Object.entries(docs)) {
    const h = docHash(d.data);
    if (synced[key] !== h) changed.push({ key, kind: d.kind, data: d.data, hash: h });
  }
  const removed = Object.keys(synced).filter((key) => key.startsWith('m-') && !(key in docs));
  return { changed, removed };
}

/* Has this device changed a document since it was last synced? */
export function isLocalDirty(S, key, synced = {}) {
  const docs = cloudDocs(S);
  if (!(key in docs)) return key in synced; // removed locally but not uploaded yet
  return docHash(docs[key].data) !== synced[key];
}

/* Apply one cloud row to the local state. Returns { changed, hash } where hash is what the cloud now
   holds for that key (so a merged result that differs from it gets uploaded on the next push). */
export function applyRow(S, row, synced = {}) {
  const key = row.doc_key;
  const remoteHash = row.deleted ? null : docHash(row.data);
  if (remoteHash && synced[key] === remoteHash) return { changed: false, hash: remoteHash }; // already have it
  const dirty = isLocalDirty(S, key, synced);

  if (key === 'settings') {
    if (row.deleted || !row.data) return { changed: false, hash: synced[key] };
    const remote = row.data.settings || {};
    if (!dirty) {
      for (const k of Object.keys(S.settings)) if (!NOT_SHARED.has(k) && !(k in remote) && !k.startsWith('_')) delete S.settings[k];
      Object.assign(S.settings, clone(remote));
    } else {
      // Both sides changed settings: merge all shared collections without losing remote accounts, categories, favorites, rules, FX rates, or net worth history
      mergeSharedSettings(S.settings, remote);
    }
    return { changed: true, hash: remoteHash };
  }

  const k = key.slice(2);
  if (row.deleted) {
    if (dirty && S.months[k] && keepMonth(S.months[k])) return { changed: false, hash: null }; // edited here: keep it, it will be re-uploaded
    if (!S.months[k]) return { changed: false, hash: null };
    delete S.months[k];
    return { changed: true, hash: null };
  }
  const remoteM = clone(row.data);
  if (dirty && S.months[k] && keepMonth(S.months[k])) {
    S.months[k] = mergeMonth(S.months[k], remoteM); // both changed: combine without losing either side
  } else {
    S.months[k] = remoteM;
  }
  return { changed: true, hash: remoteHash };
}

/* Apply a personal profile from the cloud (name, language, look) */
export function applyProfile(S, data = {}) {
  let changed = false;
  for (const k of PERSONAL_KEYS) {
    if (data[k] !== undefined && stableStringify(S.settings[k]) !== stableStringify(data[k])) {
      S.settings[k] = clone(data[k]);
      changed = true;
    }
  }
  return changed;
}

/* Does this device hold a real budget worth keeping (not empty, not example numbers)? */
export function hasRealData(S) {
  return !S.example && Object.values(S.months || {}).some((m) => keepMonth(m));
}

/* Human-readable diff between current month data and an older cloud snapshot before restoring */
export function diffMonthSnapshots(currentM, snapM) {
  const cur = currentM || {};
  const snap = snapM || {};
  const bySid = (arr) => new Map((arr || []).map((e) => [e.sid, e]));
  const curE = bySid(cur.expenses);
  const snapE = bySid(snap.expenses);
  const addedExp = [];
  const removedExp = [];
  const changedExp = [];

  for (const [sid, se] of snapE) {
    const ce = curE.get(sid);
    if (!ce) addedExp.push(se.name || sid);
    else if (+ce.amount !== +se.amount || !!ce.paid !== !!se.paid || (ce.actual ?? null) !== (se.actual ?? null)) {
      changedExp.push({ name: se.name || ce.name || sid, from: +ce.amount || 0, to: +se.amount || 0, paidChanged: !!ce.paid !== !!se.paid });
    }
  }
  for (const [sid, ce] of curE) {
    if (!snapE.has(sid)) removedExp.push(ce.name || sid);
  }

  const netDaily = (m) => Math.round(((m.daily || []).reduce((s, x) => s + (x.refund ? -1 : 1) * (+x.amt || 0), 0)) * 100) / 100;
  const curD = (cur.daily || []).length;
  const snapD = (snap.daily || []).length;
  const curI = (cur.incomes || []).length;
  const snapI = (snap.incomes || []).length;

  return {
    addedExp,
    removedExp,
    changedExp,
    dailyCountDelta: snapD - curD,
    dailyAmtDelta: Math.round((netDaily(snap) - netDaily(cur)) * 100) / 100,
    incomeCountDelta: snapI - curI,
    same: !addedExp.length && !removedExp.length && !changedExp.length && snapD === curD && snapI === curI && Math.abs(netDaily(snap) - netDaily(cur)) < 0.005,
  };
}


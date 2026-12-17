/* Cloud sync engine for Supabase: offline-first, then sync.
   - Every change still saves on this device first, so the app works with no connection.
   - Changed documents are uploaded in one batch a moment later (debounced), or when the connection returns.
   - Changes from other devices / a partner arrive live via Supabase Realtime, with a pull on focus as backup.
   - If both sides changed the same month, the two are merged instead of one overwriting the other. */
import { CLOUD_ENABLED } from './constants.js';
import { CloudAPI } from './cloud-api.js';
import { L, setLocale } from './i18n.js';
import { normalizeState, Store } from './storage.js';
import { applyProfile, applyRow, cloudDocs, diffDocs, docHash, hasRealData, personalSettings } from './sync-core.js';

const META_KEY = 'mbp-cloud-v1';
const PUSH_DELAY = 1500;
const PULL_EVERY = 60000;

const listeners = new Set();

export const Cloud = {
  enabled: CLOUD_ENABLED,
  status: CLOUD_ENABLED ? 'signed-out' : 'off', // off | signed-out | connecting | syncing | synced | offline | error
  user: null,
  household: null,
  members: [],
  role: null,
  lastSyncAt: null,
  error: '',
};

/* ---------- Small helpers ---------- */
function loadMeta() {
  try { return JSON.parse(localStorage.getItem(META_KEY) || 'null') || {}; } catch { return {}; }
}
function saveMeta() {
  try { localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch {}
}
let meta = typeof localStorage !== 'undefined' ? loadMeta() : {};

function setStatus(status, error = '') {
  Cloud.status = status;
  Cloud.error = error;
  for (const fn of listeners) { try { fn(Cloud); } catch {} }
}

export function onCloudChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
const friendly = (err) => (err && err.message) || L('Something went wrong. Try again.', 'Algo salió mal. Inténtalo de nuevo.');

/* One cloud job at a time, so pushes and pulls never overlap */
let chain = Promise.resolve();
function queue(job) {
  const run = chain.then(job, job);
  chain = run.catch(() => {});
  return run;
}

/* ---------- Applying cloud data locally ---------- */
let applying = false;

function commitRemote() {
  applying = true;
  try {
    Store.S = normalizeState(Store.S);
    setLocale(Store.S.settings);
    Store.commit('sync');
  } finally {
    applying = false;
  }
}

function applyRows(rows) {
  if (!rows || !rows.length) return false;
  meta.synced = meta.synced || {};
  let changed = false;
  for (const row of rows) {
    const res = applyRow(Store.S, row, meta.synced);
    if (res.hash) meta.synced[row.doc_key] = res.hash;
    else delete meta.synced[row.doc_key];
    if (res.changed) changed = true;
    if (row.updated_at && (!meta.lastPull || row.updated_at > meta.lastPull)) meta.lastPull = row.updated_at;
  }
  if (changed) {
    Store.S.example = false;
    commitRemote();
  }
  saveMeta();
  return changed;
}

/* ---------- Push / pull ---------- */
async function pushNow() {
  if (!Cloud.household || !Cloud.user || !online()) return;
  meta.synced = meta.synced || {};
  const { changed, removed } = diffDocs(Store.S, meta.synced);
  const now = Date.now();
  const hid = Cloud.household.id;
  const rows = [
    ...changed.map((d) => ({ household_id: hid, doc_key: d.key, kind: d.kind, data: d.data, deleted: false, client_t: now })),
    ...removed.map((key) => ({ household_id: hid, doc_key: key, kind: 'month', data: null, deleted: true, client_t: now })),
  ];
  const prof = personalSettings(Store.S.settings);
  const profHash = docHash(prof);
  if (!rows.length && profHash === meta.profileHash) return;
  setStatus('syncing');
  if (rows.length) await CloudAPI.pushDocs(rows);
  for (const d of changed) meta.synced[d.key] = d.hash;
  for (const key of removed) delete meta.synced[key];
  if (profHash !== meta.profileHash) {
    await CloudAPI.putProfile(Cloud.user.id, prof);
    meta.profileHash = profHash;
    const mine = Cloud.members.find((m) => m.user_id === Cloud.user.id);
    if (mine && (mine.display_name || '') !== (prof.name || '')) {
      await CloudAPI.setDisplayName(hid, Cloud.user.id, prof.name);
      mine.display_name = prof.name || null;
    }
  }
  saveMeta();
}

async function pullNow() {
  if (!Cloud.household || !online()) return;
  // Overlap by a few seconds so a change saved at the same moment as the last pull is never missed
  const since = meta.lastPull ? new Date(new Date(meta.lastPull).getTime() - 5000).toISOString() : null;
  const rows = await CloudAPI.pullDocs(Cloud.household.id, since);
  applyRows(rows);
}

export function syncNow() {
  if (!Cloud.household) return Promise.resolve();
  if (!online()) { setStatus('offline'); return Promise.resolve(); }
  return queue(async () => {
    try {
      setStatus('syncing');
      await pullNow();
      await pushNow();
      Cloud.lastSyncAt = Date.now();
      meta.lastSyncAt = Cloud.lastSyncAt;
      saveMeta();
      setStatus('synced');
    } catch (err) {
      setStatus(online() ? 'error' : 'offline', friendly(err));
    }
  });
}

let pushTimer = null;
function schedulePush() {
  if (applying || !Cloud.household) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    if (!online()) { setStatus('offline'); return; }
    queue(async () => {
      try {
        await pushNow();
        Cloud.lastSyncAt = Date.now();
        setStatus('synced');
      } catch (err) {
        setStatus(online() ? 'error' : 'offline', friendly(err));
      }
    });
  }, PUSH_DELAY);
}

/* ---------- Connecting a signed-in person to their household ---------- */
let unsubscribe = null;
let pullTimer = null;

async function loadHousehold() {
  const h = await CloudAPI.myHousehold(Cloud.user.id);
  Cloud.household = h ? h.household : null;
  Cloud.members = h ? h.members : [];
  Cloud.role = h ? h.role : null;
  return h;
}

/* First sync on this device: combine what is here with what is in the cloud */
async function firstSync() {
  const rows = await CloudAPI.pullDocs(Cloud.household.id, null);
  const S = Store.S;
  if (!rows.length) {
    // Empty household: this device's budget becomes the cloud copy (example numbers are never uploaded)
    meta.synced = {};
  } else if (hasRealData(S) && meta.hid !== Cloud.household.id) {
    // Both have data: merge every month, then upload the combined result
    meta.synced = {};
    applyRows(rows);
    for (const key of Object.keys(meta.synced)) if (key !== 'settings') meta.synced[key] = 'merge-pending';
  } else {
    // Nothing worth keeping here (new device, or example numbers): take the cloud copy
    if (S.example || !hasRealData(S)) {
      Store.S.months = {};
      Store.S.example = false;
    }
    // Treat this device's default settings as unchanged so the cloud's settings win
    meta.synced = { settings: docHash(cloudDocs(Store.S).settings.data) };
    applyRows(rows);
  }
  meta.lastPull = rows.length ? rows[rows.length - 1].updated_at : null;
  // Personal profile: bring name, language and look to this device, or save them for the first time
  const prof = await CloudAPI.getProfile(Cloud.user.id);
  if (prof && prof.data && Object.keys(prof.data).length) {
    if (applyProfile(Store.S, prof.data)) commitRemote();
    meta.profileHash = docHash(prof.data);
  }
  // Someone who already set up a budget elsewhere skips the setup questions on this device
  if (rows.length || (prof && prof.data && prof.data.onboarded) || hasRealData(Store.S)) Store.S.settings.onboarded = true;
  meta.hid = Cloud.household.id;
  meta.uid = Cloud.user.id;
  saveMeta();
  await pushNow();
  Store.commit('sync');
}

async function connect(user) {
  Cloud.user = user;
  setStatus('connecting');
  let h = await loadHousehold();
  if (!h) {
    await CloudAPI.createHousehold(L('Our budget', 'Nuestro presupuesto'), Store.S.settings.name);
    h = await loadHousehold();
  }
  if (!Cloud.household) throw new Error(L('Could not open your cloud budget.', 'No se pudo abrir tu presupuesto en la nube.'));
  await queue(async () => {
    if (meta.hid !== Cloud.household.id || meta.uid !== user.id || !meta.synced) await firstSync();
    else { await pullNow(); await pushNow(); }
  });
  if (unsubscribe) unsubscribe();
  unsubscribe = await CloudAPI.subscribe(Cloud.household.id, (row) => {
    if (row.updated_by && row.updated_by === Cloud.user?.id && meta.synced?.[row.doc_key] === docHash(row.data)) return;
    queue(async () => { applyRows([row]); setStatus('synced'); });
  });
  clearInterval(pullTimer);
  pullTimer = setInterval(() => { if (!document.hidden) syncNow(); }, PULL_EVERY);
  Cloud.lastSyncAt = Date.now();
  setStatus('synced');
}

function disconnect() {
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
  clearInterval(pullTimer);
  clearTimeout(pushTimer);
  Cloud.user = null;
  Cloud.household = null;
  Cloud.members = [];
  Cloud.role = null;
}

/* ---------- Public actions for the UI ---------- */
export async function sendSignInCode(email) {
  await CloudAPI.sendCode(email.trim().toLowerCase());
}

export async function verifySignInCode(email, code) {
  setStatus('connecting');
  try {
    const user = await CloudAPI.verifyCode(email.trim().toLowerCase(), code.replace(/\s+/g, ''));
    await connect(user);
    return user;
  } catch (err) {
    setStatus('signed-out', friendly(err));
    throw err;
  }
}

export async function joinPartner(code) {
  await queue(async () => { await pushNow(); }).catch(() => {}); // save anything pending first
  await CloudAPI.joinHousehold(code.trim(), Store.S.settings.name);
  meta.hid = null; // forces a first sync that merges this device's budget into the shared one
  saveMeta();
  await connect(Cloud.user);
}

export async function rotateInviteCode() {
  const code = await CloudAPI.newInviteCode();
  if (Cloud.household) Cloud.household.invite_code = code;
  setStatus(Cloud.status);
  return code;
}

export async function leaveShared() {
  await CloudAPI.leaveHousehold();
  meta.hid = null;
  saveMeta();
  await connect(Cloud.user); // creates a fresh personal household and uploads this device's copy
}

export async function signOutCloud() {
  try { await queue(async () => { await pushNow(); }); } catch {}
  try { await CloudAPI.signOut(); } catch {}
  disconnect();
  meta = {};
  saveMeta();
  setStatus('signed-out');
}

export async function deleteCloudData() {
  await CloudAPI.deleteMyCloudData();
  try { await CloudAPI.signOut(); } catch {}
  disconnect();
  meta = {};
  saveMeta();
  setStatus('signed-out');
}

/* Who added a daily entry (shown when a budget is shared) */
export function authorTag() {
  return Cloud.user ? Cloud.user.id.slice(0, 8) : null;
}
export function memberName(tag) {
  if (!tag) return '';
  const m = Cloud.members.find((x) => x.user_id.startsWith(tag));
  return m ? m.display_name || L('Partner', 'Pareja') : '';
}
export const isShared = () => Cloud.members.length > 1;

/* ---------- Start-up ---------- */
export async function initCloud() {
  if (!CLOUD_ENABLED) return;
  Store.onSaved(() => schedulePush());
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => syncNow());
    window.addEventListener('offline', () => setStatus('offline'));
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Cloud.household) syncNow(); });
  }
  // Only load the Supabase library for people who have signed in before (or arrive from an email link)
  const fromLink = typeof location !== 'undefined' && /access_token|code=|token_hash/.test(location.hash + location.search);
  if (!meta.uid && !fromLink) return;
  try {
    setStatus('connecting');
    const user = await CloudAPI.currentUser();
    if (!user) { meta = {}; saveMeta(); setStatus('signed-out'); return; }
    await connect(user);
  } catch (err) {
    setStatus(online() ? 'error' : 'offline', friendly(err));
  }
}

export { cloudDocs };

/* Cloud sync engine for Supabase: offline-first, then sync.
   - Every change still saves on this device first, so the app works with no connection.
   - Changed documents are uploaded in one batch a moment later (debounced), or when the connection returns.
   - Changes from other devices / a partner arrive live via Supabase Realtime, with a pull on focus as backup.
   - If both sides changed the same month, the two are merged instead of one overwriting the other. */
import { CLOUD_ENABLED } from './constants.js';
import { CloudAPI } from './cloud-api.js';
import { diffSummaries } from './reports-core.js';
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
  for (const fn of [...listeners]) { try { fn(Cloud); } catch {} } // copy: a listener may re-register itself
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
  meta.ver = meta.ver || {};
  for (const row of rows) {
    // A late echo of something already seen (versions only go up)
    if (row.version && meta.ver[row.doc_key] && row.version <= meta.ver[row.doc_key] && row.doc_key in meta.synced) continue;
    if (row.version) meta.ver[row.doc_key] = row.version;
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
  meta.ver = meta.ver || {};
  const hid = Cloud.household.id;
  // Up to 3 rounds: if a partner saved the same month a moment earlier, merge theirs in and send again
  for (let round = 0; round < 3; round++) {
    const { changed, removed } = diffDocs(Store.S, meta.synced);
    if (!changed.length && !removed.length) break;
    const now = Date.now();
    const base = (key) => meta.ver[key] ?? null;
    const rows = [
      ...changed.map((d) => ({ doc_key: d.key, kind: d.kind, data: d.data, deleted: false, client_t: now, base: base(d.key) })),
      ...removed.map((key) => ({ doc_key: key, kind: 'month', data: null, deleted: true, client_t: now, base: base(key) })),
    ];
    setStatus('syncing');
    const res = await CloudAPI.pushDocs(hid, rows);
    const hashes = Object.fromEntries(changed.map((d) => [d.key, d.hash]));
    for (const a of res.applied || []) {
      meta.ver[a.doc_key] = a.version;
      if (a.doc_key in hashes) meta.synced[a.doc_key] = hashes[a.doc_key];
      else delete meta.synced[a.doc_key];
      if (a.updated_at && (!meta.lastPull || a.updated_at > meta.lastPull)) meta.lastPull = a.updated_at;
    }
    saveMeta();
    if (!res.conflicts || !res.conflicts.length) break;
    for (const c of res.conflicts) delete meta.ver[c.doc_key]; // always take the newer copy into the merge
    applyRows(res.conflicts);
  }
  await pushSummaries(hid);
  const prof = personalSettings(Store.S.settings);
  const profHash = docHash(prof);
  if (profHash !== meta.profileHash) {
    setStatus('syncing');
    await CloudAPI.putProfile(Cloud.user.id, prof);
    meta.profileHash = profHash;
    const mine = Cloud.members.find((m) => m.user_id === Cloud.user.id);
    if (mine && (mine.display_name || '') !== (prof.name || '')) {
      await CloudAPI.setDisplayName(hid, Cloud.user.id, prof.name);
      mine.display_name = prof.name || null;
    }
    saveMeta();
  }
}

/* Month totals for the cloud Trends report. Every member uploads what they see, which after syncing is the same budget. */
async function pushSummaries(hid) {
  meta.sums = meta.sums || {};
  const { put, drop, hashes } = diffSummaries(Store.S, meta.sums);
  if (!put.length && !drop.length) return;
  try {
    await CloudAPI.putSummaries(hid, put);
    await CloudAPI.dropSummaries(hid, drop);
    meta.sums = hashes;
    saveMeta();
  } catch (err) {
    console.warn('Could not save report summaries', err); // reports can wait; the budget itself is saved
  }
}

async function pullNow() {
  if (!Cloud.household || !online()) return;
  // Overlap by a few seconds so a change saved at the same moment as the last pull is never missed
  const since = meta.lastPull ? new Date(new Date(meta.lastPull).getTime() - 5000).toISOString() : null;
  const rows = await CloudAPI.pullDocs(Cloud.household.id, since);
  applyRows(rows);
}

let retryTimer = null;
let retryAttempts = 0;
function clearRetry() {
  clearTimeout(retryTimer);
  retryTimer = null;
  retryAttempts = 0;
}
function scheduleRetry() {
  if (!online() || !Cloud.household || retryAttempts >= 3) return;
  const delay = [5000, 15000, 45000][retryAttempts++];
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    if (online() && Cloud.household && Cloud.status === 'error') syncNow();
  }, delay);
}

export function syncNow() {
  if (!Cloud.household) return Promise.resolve();
  if (!online()) { setStatus('offline'); return Promise.resolve(); }
  return queue(async () => {
    try {
      setStatus('syncing');
      await loadHousehold();
      await pullNow();
      await pushNow();
      Cloud.lastSyncAt = Date.now();
      meta.lastSyncAt = Cloud.lastSyncAt;
      saveMeta();
      clearRetry();
      setStatus('synced');
    } catch (err) {
      setStatus(online() ? 'error' : 'offline', friendly(err));
      scheduleRetry();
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
        clearRetry();
        setStatus('synced');
      } catch (err) {
        setStatus(online() ? 'error' : 'offline', friendly(err));
        scheduleRetry();
      }
    });
  }, PUSH_DELAY);
}

/* ---------- Connecting a signed-in person to their household ---------- */
let unsubscribe = null;
let pullTimer = null;

let loadSeq = 0;
async function loadHousehold() {
  const seq = ++loadSeq;
  const h = await CloudAPI.myHousehold(Cloud.user.id);
  if (seq !== loadSeq) return h; // a newer lookup started meanwhile (e.g. right after joining): it wins
  Cloud.household = h ? h.household : null;
  Cloud.members = h ? h.members : [];
  Cloud.role = h ? h.role : null;
  return h;
}

/* First sync on this device: combine what is here with what is in the cloud */
async function firstSync() {
  meta.ver = {};
  meta.sums = {};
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
    queue(async () => {
      // Someone new joined and is already adding things: refresh the member list for names
      if (row.updated_by && !Cloud.members.some((m) => m.user_id === row.updated_by)) await loadHousehold().catch(() => {});
      applyRows([row]);
      setStatus('synced');
    });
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

const normEmail = (e) => (e || '').trim().toLowerCase();
const looksLikeEmail = (v) => /@/.test(v || '');

async function signedIn(getUser) {
  setStatus('connecting');
  try {
    const user = await getUser();
    await connect(user);
    return user;
  } catch (err) {
    setStatus('signed-out', friendly(err));
    throw err;
  }
}

/* New account with email + password (+ optional username). Returns { exists, needsCode }. */
export async function createAccount(email, password, username) {
  const r = await CloudAPI.signUp(normEmail(email), password, (username || '').trim().toLowerCase() || undefined);
  if (r.exists) return { exists: true, needsCode: false };
  if (r.session && r.user) { await signedIn(async () => r.user); return { exists: false, needsCode: false }; }
  return { exists: false, needsCode: true };
}

/* Sign in with an email or a username, and a password */
export async function signInWithPassword(identifier, password) {
  const id = (identifier || '').trim();
  let email = normEmail(id);
  if (!looksLikeEmail(id)) {
    email = await CloudAPI.emailForUsername(id.toLowerCase(), password);
    if (!email) throw Object.assign(new Error('Invalid login credentials'), { code: 'invalid_credentials' });
  }
  return signedIn(() => CloudAPI.signInPassword(email, password));
}

export const confirmSignupCode = (email, code) => signedIn(() => CloudAPI.verifyTyped(normEmail(email), code.replace(/\s+/g, ''), 'signup'));
export const resendSignupCode = (email) => CloudAPI.resendSignup(normEmail(email));
export const sendResetCode = (email) => CloudAPI.sendReset(normEmail(email));
export const verifyResetCode = (email, code) => signedIn(() => CloudAPI.verifyTyped(normEmail(email), code.replace(/\s+/g, ''), 'recovery'));
export const setNewPassword = (password) => CloudAPI.setPassword(password);
export const usernameAvailable = (u) => CloudAPI.usernameAvailable((u || '').trim().toLowerCase());
export const getMyUsername = () => CloudAPI.myUsername();
export const setMyUsername = (u) => CloudAPI.claimUsername((u || '').trim().toLowerCase());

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

/* ---------- Reports and history (cloud only) ---------- */
const reportCache = new Map();
export async function loadReport(months = 12) {
  if (!Cloud.household) return null;
  const key = `${Cloud.household.id}:${months}`;
  const hit = reportCache.get(key);
  if (hit && Date.now() - hit.at < 60000 && hit.syncAt === Cloud.lastSyncAt) return hit.data;
  const data = await CloudAPI.report(months);
  reportCache.set(key, { at: Date.now(), syncAt: Cloud.lastSyncAt, data });
  return data;
}
export function cachedReport(months = 12) {
  const hit = Cloud.household && reportCache.get(`${Cloud.household.id}:${months}`);
  if (!hit) return { data: null, fresh: false };
  return { data: hit.data, fresh: Date.now() - hit.at < 60000 && hit.syncAt === Cloud.lastSyncAt };
}

export async function loadActivity(limit = 30) {
  if (!Cloud.household) return [];
  return CloudAPI.activity(limit);
}

export async function monthVersions(k) {
  if (!Cloud.household) return [];
  return CloudAPI.docVersions(Cloud.household.id, `m-${k}`);
}

/* Puts an older copy of a month back. It counts as a new change, so partners get it too, and it can itself be undone. */
export function restoreMonth(k, data) {
  Store.checkpoint();
  if (data) Store.S.months[k] = JSON.parse(JSON.stringify(data));
  else delete Store.S.months[k];
  Store.S = normalizeState(Store.S);
  Store.commit();
}

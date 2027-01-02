/* Cloud sync engine for Supabase: offline-first, then sync.
   - Every change still saves on this device first, so the app works with no connection.
   - Changed documents are uploaded in one batch a moment later (debounced), or when the connection returns.
   - Changes from other devices / a partner arrive live via Supabase Realtime, with a pull on focus as backup.
   - If both sides changed the same month, the two are merged instead of one overwriting the other. */
import { CLOUD_ENABLED } from './constants.js';
import { CloudAPI } from './cloud-api.js';
import {
  decryptBinary, decryptSyncDoc, deriveSyncKey, encryptBinary, encryptSyncDoc,
  exportSyncKey, generateSyncSalt, importSyncKey, isEncryptedBinary, isEncryptedDoc, supportsCrypto,
} from './crypto.js';
import { diffSummaries } from './reports-core.js';
import { L, setLocale } from './i18n.js';
import { normalizeState, Store } from './storage.js';
import { applyProfile, applyRow, cloudDocs, diffDocs, docHash, hasRealData, personalSettings } from './sync-core.js';

const META_KEY = 'mbp-cloud-v1';
const E2EE_PREFIX = 'mbp-e2ee-';
const PUSH_DELAY = 1500;
const PULL_EVERY = 60000;

const listeners = new Set();

export const Cloud = {
  enabled: CLOUD_ENABLED,
  status: CLOUD_ENABLED ? 'signed-out' : 'off', // off | signed-out | connecting | syncing | synced | offline | locked | error
  user: null,
  household: null,
  members: [],
  role: null,
  lastSyncAt: null,
  error: '',
  e2ee: false,
  e2eeLocked: false,
  e2eeSalt: '',
};

let e2eeKey = null;

function e2eeStorageKey(hid) {
  return `${E2EE_PREFIX}${hid}`;
}
async function loadSavedE2EEKey(hid) {
  if (!hid || typeof localStorage === 'undefined' || !supportsCrypto()) return null;
  try {
    const raw = JSON.parse(localStorage.getItem(e2eeStorageKey(hid)) || 'null');
    if (!raw || !raw.jwk || !raw.salt) return null;
    const key = await importSyncKey(raw.jwk);
    e2eeKey = key;
    Cloud.e2ee = true;
    Cloud.e2eeSalt = raw.salt;
    Cloud.e2eeLocked = false;
    return key;
  } catch {
    return null;
  }
}
async function saveE2EEKey(hid, key, salt) {
  e2eeKey = key;
  Cloud.e2ee = true;
  Cloud.e2eeSalt = salt;
  Cloud.e2eeLocked = false;
  if (!hid || typeof localStorage === 'undefined') return;
  try {
    const jwk = await exportSyncKey(key);
    localStorage.setItem(e2eeStorageKey(hid), JSON.stringify({ salt, jwk }));
  } catch {}
}
function clearSavedE2EEKey(hid) {
  e2eeKey = null;
  Cloud.e2ee = false;
  Cloud.e2eeLocked = false;
  Cloud.e2eeSalt = '';
  if (hid && typeof localStorage !== 'undefined') {
    try { localStorage.removeItem(e2eeStorageKey(hid)); } catch {}
  }
}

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

async function decryptRows(rows) {
  if (!rows || !rows.length) return [];
  const out = [];
  for (const row of rows) {
    if (!row.deleted && isEncryptedDoc(row.data)) {
      Cloud.e2ee = true;
      Cloud.e2eeSalt = row.data.salt;
      if (!e2eeKey && Cloud.household) await loadSavedE2EEKey(Cloud.household.id);
      if (!e2eeKey) {
        Cloud.e2eeLocked = true;
        setStatus('locked');
        return null;
      }
      try {
        const plain = await decryptSyncDoc(row.data, e2eeKey);
        out.push({ ...row, data: plain });
      } catch {
        clearSavedE2EEKey(Cloud.household?.id);
        Cloud.e2ee = true;
        Cloud.e2eeSalt = row.data.salt;
        Cloud.e2eeLocked = true;
        setStatus('locked');
        return null;
      }
    } else {
      out.push(row);
    }
  }
  return out;
}

async function applyRows(rows) {
  if (!rows || !rows.length) return false;
  const plainRows = await decryptRows(rows);
  if (!plainRows) return false;
  meta.synced = meta.synced || {};
  let changed = false;
  meta.ver = meta.ver || {};
  for (const row of plainRows) {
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
  if (!Cloud.household || !Cloud.user || !online() || Cloud.e2eeLocked) return;
  meta.synced = meta.synced || {};
  meta.ver = meta.ver || {};
  const hid = Cloud.household.id;
  // Up to 3 rounds: if a partner saved the same month a moment earlier, merge theirs in and send again
  for (let round = 0; round < 3; round++) {
    const { changed, removed } = diffDocs(Store.S, meta.synced);
    if (!changed.length && !removed.length) break;
    const now = Date.now();
    const base = (key) => meta.ver[key] ?? null;
    const encRows = await Promise.all(changed.map(async (d) => ({
      doc_key: d.key,
      kind: d.kind,
      data: Cloud.e2ee && e2eeKey && Cloud.e2eeSalt ? await encryptSyncDoc(d.data, e2eeKey, Cloud.e2eeSalt) : d.data,
      deleted: false,
      client_t: now,
      base: base(d.key),
    })));
    const rows = [
      ...encRows,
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
    await applyRows(res.conflicts);
    if (Cloud.e2eeLocked) return;
  }
  if (!Cloud.e2ee) await pushSummaries(hid);
  await flushPendingReceipts(hid);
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
  await applyRows(rows);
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
      if (Cloud.e2eeLocked) { setStatus('locked'); return; }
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
function runScheduledPush() {
  clearTimeout(pushTimer);
  pushTimer = null;
  if (!Cloud.household || Cloud.e2eeLocked) return;
  if (!online()) { setStatus('offline'); return; }
  queue(async () => {
    try {
      await pushNow();
      Cloud.lastSyncAt = Date.now();
      clearRetry();
      setStatus(Cloud.e2eeLocked ? 'locked' : 'synced');
    } catch (err) {
      setStatus(online() ? 'error' : 'offline', friendly(err));
      scheduleRetry();
    }
  });
}
function schedulePush() {
  if (applying || !Cloud.household || Cloud.e2eeLocked) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(runScheduledPush, PUSH_DELAY);
}
function flushPendingPush() {
  if (pushTimer) runScheduledPush();
}

/* ---------- Connecting a signed-in person to their household ---------- */
let unsubscribe = null;
let pullTimer = null;
let authListenerWired = false;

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
  await loadSavedE2EEKey(Cloud.household.id);
  const rows = await CloudAPI.pullDocs(Cloud.household.id, null);
  const S = Store.S;
  if (!rows.length) {
    // Empty household: this device's budget becomes the cloud copy (example numbers are never uploaded)
    meta.synced = {};
  } else if (hasRealData(S) && meta.hid !== Cloud.household.id) {
    // Both have data: merge every month, then upload the combined result
    meta.synced = {};
    await applyRows(rows);
    if (Cloud.e2eeLocked) { meta.hid = Cloud.household.id; meta.uid = Cloud.user.id; saveMeta(); return; }
    for (const key of Object.keys(meta.synced)) if (key !== 'settings') meta.synced[key] = 'merge-pending';
  } else {
    // Nothing worth keeping here (new device, or example numbers): take the cloud copy
    if (S.example || !hasRealData(S)) {
      Store.S.months = {};
      Store.S.example = false;
    }
    // Treat this device's default settings as unchanged so the cloud's settings win
    meta.synced = { settings: docHash(cloudDocs(Store.S).settings.data) };
    await applyRows(rows);
    if (Cloud.e2eeLocked) { meta.hid = Cloud.household.id; meta.uid = Cloud.user.id; saveMeta(); return; }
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

function wireAuthChangeOnce() {
  if (authListenerWired) return;
  authListenerWired = true;
  CloudAPI.onAuthChange((user) => {
    if (!user && Cloud.user) {
      const oldHid = Cloud.household?.id;
      disconnect(oldHid);
      meta = {};
      saveMeta();
      setStatus('signed-out');
      Store.toast(L('Your session expired. Sign in again to keep syncing.', 'Tu sesión expiró. Inicia sesión de nuevo para seguir sincronizando.'));
    }
  }).catch(() => { authListenerWired = false; });
}

async function connect(user) {
  Cloud.user = user;
  setStatus('connecting');
  wireAuthChangeOnce();
  let h = await loadHousehold();
  if (!h) {
    await CloudAPI.createHousehold(L('Our budget', 'Nuestro presupuesto'), Store.S.settings.name);
    h = await loadHousehold();
  }
  if (!Cloud.household) throw new Error(L('Could not open your cloud budget.', 'No se pudo abrir tu presupuesto en la nube.'));
  await loadSavedE2EEKey(Cloud.household.id);
  await queue(async () => {
    if (meta.hid !== Cloud.household.id || meta.uid !== user.id || !meta.synced) await firstSync();
    else { await pullNow(); if (!Cloud.e2eeLocked) await pushNow(); }
  });
  if (unsubscribe) unsubscribe();
  unsubscribe = await CloudAPI.subscribe(Cloud.household.id, (row) => {
    if (!isEncryptedDoc(row.data) && row.updated_by && row.updated_by === Cloud.user?.id && meta.synced?.[row.doc_key] === docHash(row.data)) return;
    queue(async () => {
      // Someone new joined and is already adding things: refresh the member list for names
      if (row.updated_by && !Cloud.members.some((m) => m.user_id === row.updated_by)) await loadHousehold().catch(() => {});
      await applyRows([row]);
      setStatus(Cloud.e2eeLocked ? 'locked' : 'synced');
    });
  });
  clearInterval(pullTimer);
  pullTimer = setInterval(() => { if (!document.hidden && !Cloud.e2eeLocked) syncNow(); }, PULL_EVERY);
  Cloud.lastSyncAt = Date.now();
  setStatus(Cloud.e2eeLocked ? 'locked' : 'synced');
}

function disconnect(wipeHid = null) {
  if (unsubscribe) unsubscribe();
  unsubscribe = null;
  clearInterval(pullTimer);
  clearTimeout(pushTimer);
  pushTimer = null;
  clearRetry();
  reportCache.clear();
  if (wipeHid) clearSavedE2EEKey(wipeHid);
  else {
    e2eeKey = null;
    Cloud.e2ee = false;
    Cloud.e2eeLocked = false;
    Cloud.e2eeSalt = '';
  }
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
export const verifySignInCode = (email, code) => signedIn(() => CloudAPI.verifyCode(normEmail(email), code.replace(/\s+/g, '')));

export async function renameHousehold(name) {
  if (!Cloud.household) return '';
  const clean = await CloudAPI.renameHousehold(Cloud.household.id, name);
  Cloud.household.name = clean;
  setStatus(Cloud.status);
  return clean;
}

export async function joinPartner(code) {
  const oldHid = Cloud.household?.id;
  await queue(async () => { await pushNow(); }).catch(() => {}); // save anything pending first
  await CloudAPI.joinHousehold(code.trim(), Store.S.settings.name);
  clearSavedE2EEKey(oldHid);
  reportCache.clear();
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
  const oldHid = Cloud.household?.id;
  await CloudAPI.leaveHousehold();
  clearSavedE2EEKey(oldHid);
  reportCache.clear();
  meta.hid = null;
  saveMeta();
  await connect(Cloud.user); // creates a fresh personal household and uploads this device's copy
}

export async function signOutCloud() {
  const oldHid = Cloud.household?.id;
  try { await queue(async () => { await pushNow(); }); } catch {}
  try { await CloudAPI.signOut(); } catch {}
  disconnect(oldHid);
  meta = {};
  saveMeta();
  setStatus('signed-out');
}

export async function deleteCloudData() {
  const oldHid = Cloud.household?.id;
  await CloudAPI.deleteMyCloudData();
  try { await CloudAPI.signOut(); } catch {}
  disconnect(oldHid);
  meta = {};
  saveMeta();
  setStatus('signed-out');
}

/* ---------- Opt-in zero-knowledge E2EE controls ---------- */
export async function enableE2EE(passphrase) {
  if (!Cloud.household) throw new Error(L('Sign in first.', 'Inicia sesión primero.'));
  if (!supportsCrypto()) throw new Error(L('Encryption is not supported in this browser.', 'El cifrado no es compatible con este navegador.'));
  const salt = generateSyncSalt();
  const key = await deriveSyncKey(passphrase, salt, true);
  await saveE2EEKey(Cloud.household.id, key, salt);
  // Drop plaintext cloud summaries so no unencrypted amounts remain in Supabase
  const months = Object.keys(Store.S.months || {});
  if (months.length) await CloudAPI.dropSummaries(Cloud.household.id, months).catch(() => {});
  meta.synced = {};
  meta.sums = {};
  saveMeta();
  await queue(async () => { await pushNow(); });
  setStatus('synced');
}

export async function unlockE2EE(passphrase) {
  if (!Cloud.household) throw new Error(L('Sign in first.', 'Inicia sesión primero.'));
  const rows = await CloudAPI.pullDocs(Cloud.household.id, null);
  const encRow = rows.find((r) => !r.deleted && isEncryptedDoc(r.data));
  const salt = encRow?.data?.salt || Cloud.e2eeSalt;
  if (!salt) {
    Cloud.e2eeLocked = false;
    setStatus('synced');
    return;
  }
  const key = await deriveSyncKey(passphrase, salt, true);
  if (encRow) {
    try {
      await decryptSyncDoc(encRow.data, key);
    } catch {
      throw new Error(L('Wrong passphrase. Try again.', 'Contraseña incorrecta. Intenta de nuevo.'));
    }
  }
  await saveE2EEKey(Cloud.household.id, key, salt);
  await queue(async () => {
    meta.ver = {};
    meta.synced = {};
    await applyRows(rows);
    await pushNow();
  });
  Cloud.lastSyncAt = Date.now();
  setStatus('synced');
}

export async function disableE2EE() {
  if (!Cloud.household) return;
  clearSavedE2EEKey(Cloud.household.id);
  meta.synced = {};
  meta.sums = {};
  saveMeta();
  await queue(async () => { await pushNow(); });
  setStatus('synced');
}

/* ---------- Cloud receipt sync (Supabase Storage, E2EE-aware) ---------- */
function dataUrlToBytes(u) {
  const [h, b] = u.split(',');
  const type = (/data:([^;]+)/.exec(h) || [])[1] || 'application/octet-stream';
  const s = atob(b);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return { bytes: a, type };
}
function bytesToDataUrl(bytes, type) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return `data:${type};base64,${btoa(bin)}`;
}

function queuePendingReceipt(id) {
  meta.pendingRc = Array.isArray(meta.pendingRc) ? meta.pendingRc : [];
  if (!meta.pendingRc.includes(id)) {
    meta.pendingRc.push(id);
    if (meta.pendingRc.length > 50) meta.pendingRc = meta.pendingRc.slice(-50);
    saveMeta();
  }
}

export async function syncUploadReceipt(id, record) {
  if (!Cloud.household || Cloud.e2eeLocked || !record?.data) return false;
  if (!online()) { queuePendingReceipt(id); return false; }
  try {
    const { bytes, type } = dataUrlToBytes(record.data);
    let blob;
    if (Cloud.e2ee && e2eeKey && Cloud.e2eeSalt) {
      const enc = await encryptBinary(bytes, e2eeKey, Cloud.e2eeSalt, type);
      blob = new Blob([enc], { type: 'application/octet-stream' });
    } else {
      blob = new Blob([bytes], { type });
    }
    await CloudAPI.uploadReceipt(Cloud.household.id, id, blob);
    if (Array.isArray(meta.pendingRc)) {
      meta.pendingRc = meta.pendingRc.filter((x) => x !== id);
      saveMeta();
    }
    return true;
  } catch (err) {
    // If Storage bucket isn't provisioned on an older project, degrade quietly without infinite retries
    if (!/bucket|not found/i.test(err?.message || '')) queuePendingReceipt(id);
    return false;
  }
}

export async function syncDownloadReceipt(id) {
  if (!Cloud.household || Cloud.e2eeLocked || !online()) return null;
  try {
    const blob = await CloudAPI.downloadReceipt(Cloud.household.id, id);
    if (!blob) return null;
    const raw = new Uint8Array(await blob.arrayBuffer());
    let bytes = raw;
    let type = blob.type || 'image/jpeg';
    if (isEncryptedBinary(raw)) {
      if (!e2eeKey) await loadSavedE2EEKey(Cloud.household.id);
      if (!e2eeKey) return null;
      const dec = await decryptBinary(raw, e2eeKey);
      bytes = dec.bytes;
      if (dec.mime) type = dec.mime;
    }
    if (!/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(type)) type = 'image/jpeg';
    return { id, type, data: bytesToDataUrl(bytes, type), at: Date.now() };
  } catch {
    return null;
  }
}

export async function syncDeleteReceipt(id) {
  if (!Cloud.household || !online()) return;
  try { await CloudAPI.deleteReceipt(Cloud.household.id, id); } catch {}
}

async function flushPendingReceipts(hid) {
  if (!hid || !Array.isArray(meta.pendingRc) || !meta.pendingRc.length || Cloud.e2eeLocked || !online()) return;
  const ids = [...meta.pendingRc];
  try {
    const { rcGet } = await import('./receipts.js');
    for (const id of ids) {
      const rec = await rcGet(id, { skipCloud: true });
      if (!rec) {
        meta.pendingRc = meta.pendingRc.filter((x) => x !== id);
        saveMeta();
        continue;
      }
      await syncUploadReceipt(id, rec);
    }
  } catch {}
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
    window.addEventListener('pagehide', () => flushPendingPush());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) flushPendingPush();
      else if (Cloud.household && !Cloud.e2eeLocked) syncNow();
    });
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
  if (!Cloud.household || Cloud.e2ee) return null;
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
  const rows = await CloudAPI.docVersions(Cloud.household.id, `m-${k}`);
  if (!rows.length) return rows;
  return Promise.all(rows.map(async (v) => {
    if (!v.deleted && isEncryptedDoc(v.data) && e2eeKey) {
      try { return { ...v, data: await decryptSyncDoc(v.data, e2eeKey) }; } catch { return { ...v, locked: true }; }
    }
    return v;
  }));
}

/* Puts an older copy of a month back. It counts as a new change, so partners get it too, and it can itself be undone. */
export function restoreMonth(k, data) {
  Store.checkpoint();
  if (data) Store.S.months[k] = JSON.parse(JSON.stringify(data));
  else delete Store.S.months[k];
  Store.S = normalizeState(Store.S);
  Store.commit();
}

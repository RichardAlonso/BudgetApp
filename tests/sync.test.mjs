/* Tests for the pure cloud-sync logic: what syncs, change detection, and conflict handling */
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeState } from '../js/storage.js';
import {
  applyProfile, applyRow, cloudDocs, diffDocs, docHash, hasRealData, personalSettings, sharedSettings, stableStringify,
} from '../js/sync-core.js';

const month = (o = {}) => ({ incomes: [], expenses: [], alloc: {}, over: {}, daily: [], ...o });
const entry = (id, date, amt) => ({ id, date, amt, cat: 'groceries', note: '' });
const state = (months = {}, settings = {}) => normalizeState({ settings: { onboarded: true, ...settings }, months });
const syncedOf = (S) => Object.fromEntries(Object.entries(cloudDocs(S)).map(([k, d]) => [k, docHash(d.data)]));

test('stable hashing ignores key order and _t stamps', () => {
  assert.equal(stableStringify({ b: 1, a: [1, { d: 2, c: 3 }], _t: 5 }), stableStringify({ a: [1, { c: 3, d: 2 }], b: 1 }));
  assert.equal(docHash({ x: 1, _t: 1 }), docHash({ x: 1, _t: 99 }));
  assert.notEqual(docHash({ x: 1 }), docHash({ x: 2 }));
});

test('settings split: shared budget settings vs personal vs device-only', () => {
  const st = state({}, { name: 'Ana', lang: 'es', palette: 'ocean', currency: 'EUR', hub: 'plan', pinLock: { h: 'x' }, privacy: true }).settings;
  const shared = sharedSettings(st);
  assert.equal(shared.currency, 'EUR');
  for (const k of ['name', 'lang', 'palette', 'hub', 'pinLock', 'privacy', 'obStep']) assert.equal(k in shared, false, k);
  assert.deepEqual(Object.keys(personalSettings(st)).sort(), ['calHeat', 'font', 'lang', 'name', 'onboarded', 'palette', 'shape', 'theme']);
});

test('diff finds changed months, removed months, and never uploads example data', () => {
  const S = state({ '2026-11': month({ daily: [entry('a', '2026-11-02', 5)] }), '2026-12': month({ daily: [entry('b', '2026-12-01', 7)] }) });
  const synced = syncedOf(S);
  assert.deepEqual(diffDocs(S, synced), { changed: [], removed: [] });
  S.months['2026-12'].daily.push(entry('c', '2026-12-02', 3));
  S.settings.hub = 'daily'; // device-only: must not count as a change
  delete S.months['2026-11'];
  const d = diffDocs(S, synced);
  assert.deepEqual(d.changed.map((x) => x.key), ['m-2026-12']);
  assert.deepEqual(d.removed, ['m-2026-11']);
  S.example = true;
  assert.deepEqual(diffDocs(S, {}), { changed: [], removed: [] });
});

test('remote change is applied when this device has not edited that month', () => {
  const S = state({ '2026-12': month({ daily: [entry('a', '2026-12-01', 5)] }) });
  const synced = syncedOf(S);
  const remote = month({ daily: [entry('a', '2026-12-01', 5), entry('p', '2026-12-03', 20)] });
  const r = applyRow(S, { doc_key: 'm-2026-12', data: remote, deleted: false }, synced);
  assert.equal(r.changed, true);
  assert.equal(S.months['2026-12'].daily.length, 2);
  assert.equal(r.hash, docHash(remote));
  // Same row again is a no-op
  assert.equal(applyRow(S, { doc_key: 'm-2026-12', data: remote, deleted: false }, { 'm-2026-12': r.hash }).changed, false);
});

test('both sides changed the same month: entries from both are kept', () => {
  const S = state({ '2026-12': month({ daily: [entry('a', '2026-12-01', 5)] }) });
  const synced = syncedOf(S);
  S.months['2026-12'].daily.push(entry('mine', '2026-12-04', 9)); // local edit not yet uploaded
  const remote = month({ daily: [entry('a', '2026-12-01', 5), entry('partner', '2026-12-03', 20)] });
  applyRow(S, { doc_key: 'm-2026-12', data: remote, deleted: false }, synced);
  assert.deepEqual(S.months['2026-12'].daily.map((x) => x.id).sort(), ['a', 'mine', 'partner']);
});

test('remote deletion removes an untouched month but keeps one edited here', () => {
  const S = state({ '2026-11': month({ daily: [entry('a', '2026-11-01', 5)] }), '2026-12': month({ daily: [entry('b', '2026-12-01', 5)] }) });
  const synced = syncedOf(S);
  assert.equal(applyRow(S, { doc_key: 'm-2026-11', deleted: true }, synced).changed, true);
  assert.equal('2026-11' in S.months, false);
  S.months['2026-12'].daily.push(entry('new', '2026-12-02', 1));
  applyRow(S, { doc_key: 'm-2026-12', deleted: true }, synced);
  assert.equal(S.months['2026-12'].daily.length, 2);
});

test('shared settings: remote wins when untouched here; categories are never lost on conflict', () => {
  const S = state({}, { currency: 'USD' });
  const synced = syncedOf(S);
  const remote = { settings: { ...sharedSettings(S.settings), currency: 'EUR', categories: [...S.settings.categories, 'Pets'] } };
  applyRow(S, { doc_key: 'settings', data: remote, deleted: false }, synced);
  assert.equal(S.settings.currency, 'EUR');
  assert.ok(S.settings.categories.includes('Pets'));

  const S2 = state({}, {
    currency: 'USD',
    accounts: [{ id: 'a1', name: 'Checking', type: 'checking', balance: 1000 }],
    favs: [{ id: 'f1', label: 'Coffee', amt: 5, cat: 'coffee', note: 'Cafe' }],
    merchantRules: [{ id: 'r1', match: 'uber', cat: 'transport' }],
    fxRates: { EUR: 1.08 },
    netWorthHistory: { '2026-01': 1000 },
  });
  const synced2 = syncedOf(S2);
  S2.settings.categories.push('Kids'); // edited locally too
  const remote2 = {
    ...sharedSettings(S2.settings),
    categories: ['Fixed', 'Garden'],
    dcats: [...S2.settings.dcats, { id: 'pets', emoji: '🐾', color: '#8b5cf6', name: 'Pets', link: null }],
    accounts: [...S2.settings.accounts, { id: 'a2', name: 'Savings', type: 'savings', balance: 2500 }],
    favs: [...S2.settings.favs, { id: 'f2', label: 'Bus', amt: 3, cat: 'transport', note: 'Metro' }],
    merchantRules: [...S2.settings.merchantRules, { id: 'r2', match: 'costco', cat: 'groceries' }],
    fxRates: { EUR: 1.25, GBP: 1.27 },
    netWorthHistory: { '2026-01': 999, '2026-02': 3500 },
  };
  applyRow(S2, { doc_key: 'settings', data: { settings: remote2 }, deleted: false }, synced2);
  assert.ok(S2.settings.categories.includes('Kids') && S2.settings.categories.includes('Garden'));
  assert.ok(S2.settings.dcats.some((d) => d.id === 'pets'), 'remote daily category preserved');
  assert.ok(S2.settings.accounts.some((a) => a.id === 'a1') && S2.settings.accounts.some((a) => a.id === 'a2'), 'both accounts preserved');
  assert.ok(S2.settings.favs.some((f) => f.id === 'f1') && S2.settings.favs.some((f) => f.id === 'f2'), 'both favorites preserved');
  assert.ok(S2.settings.merchantRules.some((r) => r.match === 'uber') && S2.settings.merchantRules.some((r) => r.match === 'costco'), 'both merchant rules preserved');
  assert.equal(S2.settings.fxRates.EUR, 1.08, 'local FX rate kept');
  assert.equal(S2.settings.fxRates.GBP, 1.27, 'remote FX rate added');
  assert.equal(S2.settings.netWorthHistory['2026-02'], 3500, 'remote Net Worth snapshot preserved');
});

test('profile brings name, language and look to a new device', () => {
  const S = state({}, { lang: 'en', name: '' });
  assert.equal(applyProfile(S, { name: 'Ana', lang: 'es', palette: 'plum', hub: 'plan' }), true);
  assert.equal(S.settings.name, 'Ana');
  assert.equal(S.settings.lang, 'es');
  assert.equal(S.settings.hub, 'home'); // not a personal key
  assert.equal(applyProfile(S, { name: 'Ana', lang: 'es', palette: 'plum' }), false);
});

test('hasRealData ignores example and empty budgets', () => {
  assert.equal(hasRealData(state()), false);
  const S = state({ '2026-12': month({ daily: [entry('a', '2026-12-01', 5)] }) });
  assert.equal(hasRealData(S), true);
  S.example = true;
  assert.equal(hasRealData(S), false);
});

test('feedback goes to Supabase with a real answer, and rejected notes are not retried', async () => {
  const { postFeedbackToSupabase, submitFeedback } = await import('../js/feedback.js');
  const calls = [];
  const ok = async (url, init) => { calls.push([url, init]); return { ok: true, status: 201 }; };
  const r = await postFeedbackToSupabase({ type: 'bug', message: 'Hi', lang: 'en', version: '4.0', device: 'x' }, { url: 'https://abc.supabase.co/', key: 'anon', fetchImpl: ok });
  assert.equal(r.ok, true);
  assert.equal(calls[0][0], 'https://abc.supabase.co/rest/v1/feedback');
  assert.equal(calls[0][1].headers.apikey, 'anon');
  assert.equal(JSON.parse(calls[0][1].body).message, 'Hi');

  const tooMany = async () => ({ ok: false, status: 400, json: async () => ({ message: 'Too many messages, please try again later' }) });
  const r2 = await postFeedbackToSupabase({ message: 'x' }, { url: 'https://abc.supabase.co', key: 'k', fetchImpl: tooMany });
  assert.equal(r2.reason, 'rejected');

  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
  const rej = await submitFeedback({ message: 'Hello' }, { storage, send: async () => ({ ok: false, reason: 'rejected', message: 'Too many' }) });
  assert.equal(rej.reason, 'rejected');
  assert.equal(mem.size, 0, 'a rejected message is not queued');
  const q = await submitFeedback({ message: 'Hello' }, { storage, send: async () => ({ ok: false, reason: 'network' }) });
  assert.equal(q.queued, true);
});

test('month summaries match the budget and only changed months are re-sent', async () => {
  const { monthSummary, diffSummaries } = await import('../js/reports-core.js');
  const { normalizeState } = await import('../js/storage.js');
  const S = normalizeState(null);
  S.settings.onboarded = true;
  S.months['2026-11'] = {
    incomes: [{ id: 'i1', name: 'Pay', amount: 3000, freq: 'monthly', date: '2026-11-01' }],
    expenses: [{ id: 'e1', name: 'Rent', amount: 1200, cat: 'Housing', freq: 'monthly', date: '2026-11-03', tags: [] }],
    alloc: {}, over: {},
    daily: [
      { id: 'd1', date: '2026-11-04', amt: 12, cat: 'groceries', note: 'Market', by: 'aaaa1111' },
      { id: 'd2', date: '2026-11-05', amt: 8, cat: 'groceries', note: ' market ', by: 'bbbb2222' },
      { id: 'd3', date: '2026-11-06', amt: 5, cat: 'groceries', note: 'Market', refund: true },
    ],
  };
  const sum = monthSummary(S, '2026-11');
  assert.equal(sum.month, '2026-11-01');
  assert.ok(sum.income > 0, 'income counted');
  assert.equal(sum.by_category.Housing, 1200);
  assert.equal(sum.daily_spent, 15, 'refund subtracts');
  assert.equal(sum.entries, 3);
  assert.deepEqual(sum.by_member, { aaaa1111: 12, bbbb2222: 8, '': -5 });
  assert.deepEqual(sum.merchants.market, { n: 2, amt: 20 }, 'same place, different spelling, refunds left out');

  const first = diffSummaries(S, {});
  assert.equal(first.put.length, 1);
  const again = diffSummaries(S, first.hashes);
  assert.equal(again.put.length, 0, 'nothing changed, nothing sent');
  S.months['2026-11'].daily.push({ id: 'd4', date: '2026-11-07', amt: 3, cat: 'coffee', note: 'Cafe' });
  assert.equal(diffSummaries(S, first.hashes).put.length, 1, 'a new entry re-sends that month');
  delete S.months['2026-11'];
  assert.deepEqual(diffSummaries(S, first.hashes).drop, ['2026-11'], 'removed month is dropped');
  S.example = true;
  assert.equal(diffSummaries(S, {}).put.length, 0, 'example numbers are never reported');
});

test('first launch picks the device language and currency', async () => {
  const { guessLocale } = await import('../js/storage.js');
  const st = () => ({ lang: 'en', currency: 'USD' });
  assert.deepEqual(guessLocale(st(), ['es-MX', 'en-US']), { lang: 'es', currency: 'MXN' });
  assert.deepEqual(guessLocale(st(), ['pt-BR']), { lang: 'pt', currency: 'BRL' });
  assert.deepEqual(guessLocale(st(), ['fr-FR']), { lang: 'fr', currency: 'EUR' });
  assert.deepEqual(guessLocale(st(), ['de-DE', 'en-GB']), { lang: 'en', currency: 'GBP' }, 'unsupported language falls through to the next');
  assert.deepEqual(guessLocale(st(), ['ja-JP']), { lang: 'en', currency: 'USD' }, 'nothing known: keep defaults');
  assert.deepEqual(guessLocale(st(), ['es']), { lang: 'es', currency: 'USD' }, 'no region: keep currency');
});

test('v4.3 E2EE: encryptSyncDoc/decryptSyncDoc & encryptBinary/decryptBinary round-trip and reject wrong passphrase', async () => {
  const {
    decryptBinary, decryptSyncDoc, deriveSyncKey, encryptBinary, encryptSyncDoc,
    generateSyncSalt, isEncryptedBinary, isEncryptedDoc,
  } = await import('../js/crypto.js');
  const salt = generateSyncSalt();
  const key = await deriveSyncKey('family-secret-42', salt);
  const wrongKey = await deriveSyncKey('wrong-pass', salt);

  const doc = { incomes: [{ sid: 'i1', amount: 4200 }], daily: [{ id: 'd1', amt: 14.5 }] };
  const enc = await encryptSyncDoc(doc, key, salt);
  assert.equal(isEncryptedDoc(enc), true);
  assert.equal(JSON.stringify(enc).includes('4200'), false, 'ciphertext hides plaintext amounts');
  assert.deepEqual(await decryptSyncDoc(enc, key), doc);
  await assert.rejects(() => decryptSyncDoc(enc, wrongKey), /WRONG_PASSPHRASE/);

  const rawBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);
  const encBin = await encryptBinary(rawBytes, key, salt, 'image/jpeg');
  assert.equal(isEncryptedBinary(encBin), true);
  const decBin = await decryptBinary(encBin, key);
  assert.equal(decBin.mime, 'image/jpeg');
  assert.deepEqual([...decBin.bytes], [...rawBytes]);
  await assert.rejects(() => decryptBinary(encBin, wrongKey), /WRONG_PASSPHRASE/);
});

test('v4.3 diffMonthSnapshots(): detects added/removed/edited bills and daily spending deltas', async () => {
  const { diffMonthSnapshots } = await import('../js/sync-core.js');
  const cur = {
    incomes: [{ sid: 'i1', amount: 3000 }],
    expenses: [
      { sid: 'e1', name: 'Rent', amount: 1500, paid: true },
      { sid: 'e2', name: 'Gym', amount: 40, paid: false },
    ],
    daily: [{ id: 'd1', amt: 25 }],
  };
  const snap = {
    incomes: [{ sid: 'i1', amount: 3000 }],
    expenses: [
      { sid: 'e1', name: 'Rent', amount: 1400, paid: false },
      { sid: 'e3', name: 'Internet', amount: 60, paid: true },
    ],
    daily: [{ id: 'd1', amt: 25 }, { id: 'd2', amt: 45 }],
  };
  const df = diffMonthSnapshots(cur, snap);
  assert.equal(df.same, false);
  assert.deepEqual(df.addedExp, ['Internet']);
  assert.deepEqual(df.removedExp, ['Gym']);
  assert.equal(df.changedExp.length, 1);
  assert.equal(df.changedExp[0].name, 'Rent');
  assert.equal(df.dailyCountDelta, 1);
  assert.equal(df.dailyAmtDelta, 45);
  assert.equal(diffMonthSnapshots(cur, cur).same, true);
});


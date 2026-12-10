/* Tests for the saved profile (name + setup progress) and the daily logging streak */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loggingStreak } from '../js/math.js';
import { normalizeState } from '../js/storage.js';

const month = (extra = {}) => ({ incomes: [], expenses: [], alloc: {}, over: {}, daily: [], ...extra });

test('profile: name and setup step are kept and cleaned', () => {
  const S = normalizeState({ settings: { name: '  Ana María  ', obStep: 3, onboarded: false } });
  assert.equal(S.settings.name, 'Ana María');
  assert.equal(S.settings.obStep, 3);
  assert.equal(S.settings.onboarded, false);

  const bad = normalizeState({ settings: { name: 42, obStep: 99 } });
  assert.equal(bad.settings.name, '');
  assert.equal(bad.settings.obStep, 0);
  assert.equal(normalizeState({ settings: { name: 'x'.repeat(80) } }).settings.name.length, 40);
});

test('profile: someone with their own budget is never sent back through setup', () => {
  const S = normalizeState({
    settings: { onboarded: false, obStep: 2 },
    months: { '2026-12': month({ daily: [{ id: 'a', date: '2026-12-01', amt: 5, cat: 'coffee' }] }) },
  });
  assert.equal(S.settings.onboarded, true);
  assert.equal(S.settings.obStep, 0);

  // Example data alone does not count as finishing setup
  const ex = normalizeState({ example: true, settings: { onboarded: false }, months: { '2026-12': month({ incomes: [{ sid: 'i', name: 'Job', amount: 100 }] }) } });
  assert.equal(ex.settings.onboarded, false);

  // A brand-new device still gets setup
  assert.equal(normalizeState(null).settings.onboarded, false);
});

test('logging streak counts consecutive days ending today or yesterday', () => {
  const d = (date) => ({ id: date, date, amt: 1, cat: 'coffee' });
  const S = { months: {
    '2026-11': month({ daily: [d('2026-11-29'), d('2026-11-30')] }),
    '2026-12': month({ daily: [d('2026-12-01'), d('2026-12-02'), d('2026-12-02')] }),
  } };
  assert.deepEqual(loggingStreak(S, new Date(2026, 11, 2, 9)), { days: 4, today: true });
  assert.deepEqual(loggingStreak(S, new Date(2026, 11, 3, 9)), { days: 4, today: false });
  assert.deepEqual(loggingStreak(S, new Date(2026, 11, 5, 9)), { days: 0, today: false });
  assert.deepEqual(loggingStreak({ months: {} }, new Date(2026, 11, 5)), { days: 0, today: false });
});

/* Tests for savings goal milestones, the app badge count and the weekly recap */
import test from 'node:test';
import assert from 'node:assert/strict';
import { billsDueNow, newMilestones, savingsGoals, totals, weeklyRecap } from '../js/math.js';
import { normalizeState } from '../js/storage.js';

const exp = (o) => ({ sid: o.name, cat: 'Savings', freq: 'monthly', amount: 0, tags: [], date: '', day1: null, day2: null, term: null, recurring: true, actual: null, paid: false, log: [], ...o });
const month = (o = {}) => ({ incomes: [], expenses: [], alloc: {}, over: {}, daily: [], ...o });

test('savings goals: progress, months to go and milestones', () => {
  const S = normalizeState({ settings: { onboarded: true }, months: { '2026-12': month({ expenses: [
    exp({ name: 'Trip', amount: 100, goalTarget: 1000, goalSaved: 500, goalAsOf: '2026-12' }),
    exp({ name: 'Car', amount: 0, goalTarget: 2000, goalSaved: 0, goalAsOf: '2026-12' }),
    exp({ name: 'Rent', cat: 'Fixed', amount: 900 }),
  ] }) } });
  const g = savingsGoals(S, '2026-12');
  assert.equal(g.length, 2);
  const trip = g.find((x) => x.name === 'Trip');
  assert.equal(trip.saved, 600);
  assert.equal(Math.round(trip.pct), 60);
  assert.equal(trip.monthsLeft, 4);
  assert.equal(g.find((x) => x.name === 'Car').monthsLeft, null);

  assert.deepEqual(newMilestones(g, {}), [{ sid: 'Trip', name: 'Trip', m: 50 }]);
  assert.deepEqual(newMilestones(g, { Trip: 50 }), []);
  assert.deepEqual(newMilestones([{ sid: 'a', name: 'A', pct: 100 }], { a: 75 }), [{ sid: 'a', name: 'A', m: 100 }]);
});

test('app badge counts unpaid bills due today or overdue', () => {
  const S = normalizeState({ settings: { onboarded: true }, months: { '2026-12': month({ expenses: [
    exp({ name: 'Rent', cat: 'Fixed', amount: 900, freq: 'monthly', day1: 1 }),
    exp({ name: 'Phone', cat: 'Fixed', amount: 50, freq: 'monthly', day1: 10, paid: true }),
    exp({ name: 'Gym', cat: 'Fixed', amount: 30, freq: 'monthly', day1: 20 }),
  ] }) } });
  const T = totals(S, '2026-12');
  assert.equal(billsDueNow(T, new Date(2026, 11, 15, 9)), 1); // Rent overdue; Phone paid; Gym later
  assert.equal(billsDueNow(T, new Date(2026, 11, 25, 9)), 2);
});

test('weekly recap covers the 7 days ending yesterday and compares with the week before', () => {
  const d = (date, amt, cat = 'groceries') => ({ id: date + amt, date, amt, cat, note: '' });
  const S = normalizeState({ settings: { onboarded: true }, months: {
    '2026-11': month({ daily: [d('2026-11-30', 40)] }),
    '2026-12': month({ daily: [d('2026-12-01', 20), d('2026-12-07', 30, 'coffee'), d('2026-12-08', 10), d('2026-12-13', 15), d('2026-12-14', 99)] }),
  } });
  const R = weeklyRecap(S, new Date(2026, 11, 14, 9)); // Monday Dec 14 → Dec 7..13
  assert.equal(R.id, '2026-12-07');
  assert.equal(R.spent, 55);
  assert.equal(R.prev, 60);
  assert.equal(R.change, -8);
  assert.equal(R.daysLogged, 3);
  assert.equal(R.topCat, 'coffee');
  assert.equal(weeklyRecap(normalizeState({ months: {} }), new Date(2026, 11, 14)), null);
});

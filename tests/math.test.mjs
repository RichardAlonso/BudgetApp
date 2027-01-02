import test from 'node:test';
import assert from 'node:assert/strict';

import {
  accountSpendMap, avgActualForExpense, blankMonth, calcStartBalFromToday, cashflow, cashGapRescue, catAvgCompare, catColor, dailyMap,
  dailyStatus, daysSinceLastDaily, debtPlan, debtStart, dueRecurringFavs, emergencyRunway, envelopeCarry, evalAmountExpr, extraChecks,
  fund, fundStart, goalProgress, logSum, monthPace, needsWantsSplit, netWorthSummary, occ, partnerSplit, payoff, planned,
  safeToSpend, sankeyData, simulateCashflow, subscriptionRadar, suggestCore, suggestMerchants, totals,
} from '../js/math.js';
import { decryptBackup, encryptBackup, hashPin, isEncryptedBackup, verifyPin } from '../js/crypto.js';
import { detectDelimiter, fromCSV, guessDailyCategory, isPlannerCSV, normDate, parseBankCSV, toCSV } from '../js/csv.js';
import { isOFX, isQIF, parseOFX, parseQIF } from '../js/ofx.js';
import { annualSummaryBody, sanitizeBackupState } from '../js/backup.js';
import { buildBillsICS } from '../js/ics.js';
import { buildFeedbackPayload, flushFeedbackQueue, submitFeedback } from '../js/feedback.js';
import { mergeStates } from '../js/merge.js';
import { normalizeState, Store } from '../js/storage.js';
import { parseVoiceExpense } from '../js/voice.js';
import { ds, fmCompact, setLocale } from '../js/i18n.js';
import { DEF_CATS, DCAT_DEF } from '../js/constants.js';

function baseState() {
  return {
    settings: {
      theme: 'auto',
      rollover: false,
      hub: 'home',
      planSub: 'expenses',
      forecastSub: 'cashflow',
      categories: [...DEF_CATS],
      dcats: DCAT_DEF.map((x) => ({ id: x.id, emoji: x.emoji, color: x.color, name: null, link: null })),
      lang: 'en',
      currency: 'USD',
      dailyLine: null,
      catColors: {},
      favs: [],
    },
    months: {},
  };
}

test('occ(): monthly clamps day 31 to Feb 28 and leap-year Feb 29', () => {
  const nonLeap = occ({ freq: 'monthly', day1: 31 }, '2026-02');
  assert.deepEqual(nonLeap.map(ds), ['2026-02-28']);

  const leap = occ({ freq: 'monthly', day1: 31 }, '2028-02');
  assert.deepEqual(leap.map(ds), ['2028-02-29']);
});

test('occ() & extraChecks(): biweekly finds 3-paycheck months accurately', () => {
  const S = baseState();
  S.months['2026-05'] = {
    ...blankMonth(),
    incomes: [{ sid: 'inc1', name: 'Job', amount: 1800, freq: 'biweekly', date: '2026-05-01', recurring: true }],
  };
  const may = occ(S.months['2026-05'].incomes[0], '2026-05');
  assert.deepEqual(may.map(ds), ['2026-05-01', '2026-05-15', '2026-05-29']);

  const extras = extraChecks(S, '2026-05', 1);
  assert.equal(extras.length, 1);
  assert.equal(extras[0].c, 3);
  assert.equal(extras[0].extra, 1800);
});

test('fund(), fundStart(), planned(): sinking fund catch-up math & post-due reset', () => {
  const S = baseState();
  const bill = {
    sid: 'ins', name: 'Car insurance', cat: 'Fixed', amount: 600,
    freq: 'every_n_months', term: 6, date: '2026-06-15',
    fundBal: 100, fundAsOf: '2026-04', recurring: true, actual: null, paid: false, log: [],
  };
  S.months['2026-04'] = { ...blankMonth(), expenses: [bill] };
  S.months['2026-05'] = { ...blankMonth(), expenses: [{ ...bill }] };
  S.months['2026-06'] = { ...blankMonth(), expenses: [{ ...bill }] };
  S.months['2026-07'] = { ...blankMonth(), expenses: [{ ...bill }] };

  const fApr = fund(bill, '2026-04');
  assert.equal(fApr.left, 2); // Apr, May, Jun => 3 months left incl. Apr
  // Need 600 - 100 = 500 across 3 months => 166.67
  assert.equal(planned(S, bill, '2026-04'), 166.67);
  // In May, fundStart = 100 + 166.67 = 266.67
  assert.equal(fundStart(S, bill, '2026-05'), 266.67);
  // In July (after June due month paid $600), fund resets to ~0
  assert.equal(fundStart(S, bill, '2026-07'), 0);
});

test('debtStart() & payoff(): rolls balance forward with interest and catches underpayment', () => {
  const S = baseState();
  const debt = {
    sid: 'cc', name: 'Card', cat: 'Debt', amount: 200, freq: 'monthly',
    debtBal: 1000, debtApr: 12, debtAsOf: '2026-01', actual: 200, paid: true, log: [],
  };
  S.months['2026-01'] = { ...blankMonth(), expenses: [debt] };
  S.months['2026-02'] = { ...blankMonth(), expenses: [{ ...debt, actual: null, paid: false }] };

  // After Jan: 1000 * 1.01 - 200 = 810
  assert.equal(debtStart(S, debt, '2026-02'), 810);

  // Underpayment (interest is $10/mo, paying $5/mo => never pays off)
  assert.equal(payoff(1000, 12, 5), null);

  // Normal payoff
  const po = payoff(1000, 12, 200);
  assert.ok(po && po.n > 0 && po.n <= 6);
  assert.ok(po.int > 0);
});

test('goalProgress(): respects goalAsOf so updating saved balance later never double-counts', () => {
  const S = baseState();
  const jan = { sid: 'sav', name: 'Emergency', cat: 'Savings', amount: 200, freq: 'monthly', goalTarget: 5000, goalSaved: 1000, goalAsOf: '2026-01', actual: 200, log: [] };
  const feb = { ...jan, actual: 200 };
  // In March, user updates baseline before March to $1,500 (goalAsOf = '2026-03')
  const mar = { ...jan, goalSaved: 1500, goalAsOf: '2026-03', actual: 250 };
  S.months['2026-01'] = { ...blankMonth(), expenses: [jan] };
  S.months['2026-02'] = { ...blankMonth(), expenses: [feb] };
  S.months['2026-03'] = { ...blankMonth(), expenses: [mar] };

  // Jan: 1000 + 200 = 1200
  assert.equal(goalProgress(S, jan, '2026-01'), 1200);
  // March with goalAsOf = 2026-03: 1500 + 250 = 1750 (NOT 1500 + 200 + 200 + 250 = 2150!)
  assert.equal(goalProgress(S, mar, '2026-03'), 1750);
});

test('suggestCore() & cashflow(): assigns bills before due dates and detects overdraft dip', () => {
  const S = baseState();
  S.months['2026-05'] = {
    ...blankMonth(),
    startBal: 100,
    incomes: [{ sid: 'inc1', name: 'Job', amount: 1500, freq: 'twice_monthly', day1: 1, day2: 15, recurring: true }],
    expenses: [
      { sid: 'rent', name: 'Rent', cat: 'Fixed', amount: 1200, freq: 'monthly', day1: 5, recurring: true, actual: null, paid: false, log: [] },
      { sid: 'util', name: 'Utilities', cat: 'Fixed', amount: 400, freq: 'monthly', day1: 20, recurring: true, actual: null, paid: false, log: [] },
    ],
    daily: [{ id: 'd1', date: '2026-05-03', amt: 500, cat: 'groceries', note: 'Big shop' }],
  };

  const count = suggestCore(S, '2026-05');
  assert.equal(count, 2);
  // Rent (due May 5) should be assigned to May 1 paycheck (inc1#1)
  assert.equal(S.months['2026-05'].alloc.rent['inc1#1'], 1200);
  // Utilities (due May 20) should be assigned to May 15 paycheck (inc1#2)
  assert.equal(S.months['2026-05'].alloc.util['inc1#2'], 400);

  const cf = cashflow(S, '2026-05', 100);
  // May 1: 100 + 1500 = 1600; May 3: -500 = 1100; May 5: -1200 = -100 (overdraft!)
  assert.equal(cf.low.v, -100);
  assert.equal(ds(cf.low.t), '2026-05-05');
  // End of month: -100 + 1500 (May 15) - 400 (May 20) = 1000
  assert.equal(cf.end, 1000);
});

test('evalAmountExpr(): evaluates safe math expressions and rejects invalid inputs', () => {
  assert.deepEqual(evalAmountExpr('48.50 / 2'), { ok: true, value: 24.25, isExpr: true });
  assert.deepEqual(evalAmountExpr('(10 + 5.5) * 2'), { ok: true, value: 31, isExpr: true });
  assert.deepEqual(evalAmountExpr('12,50'), { ok: true, value: 12.5, isExpr: false });
  assert.deepEqual(evalAmountExpr('$19.99 + 5'), { ok: true, value: 24.99, isExpr: true });
  assert.equal(evalAmountExpr('10 / 0').ok, false);
  assert.equal(evalAmountExpr('alert(1)').ok, false);
  assert.equal(evalAmountExpr('').ok, false);
});

test('CSV round-trip + European semicolon & DD/MM/YYYY import + formula injection escaping', () => {
  const S = baseState();
  S.months['2026-05'] = {
    ...blankMonth(),
    startBal: 500,
    incomes: [{ sid: 'i1', name: '=HYPERLINK("bad")', amount: 2000, freq: 'monthly', day1: 1, date: '', recurring: true, notes: '' }],
    expenses: [{ sid: 'e1', name: 'Rent', cat: 'Fixed', amount: 1100, freq: 'monthly', day1: 1, date: '', recurring: true, actual: 1100, paid: true, goalTarget: null, goalSaved: null, goalAsOf: null, tags: ['Home'], log: [{ id: 'l1', date: '2026-05-01', amt: 1100, note: 'Wire' }], notes: '' }],
    daily: [{ id: 'd1', date: '2026-05-14', amt: 15.75, cat: 'eating', note: 'Lunch' }],
  };

  const csv = toCSV(S, ['2026-05']);
  assert.ok(csv.includes("'=HYPERLINK")); // formula injection escaped on export
  const back = fromCSV(csv);
  assert.equal(back.months['2026-05'].incomes[0].name, '=HYPERLINK("bad")'); // unescaped cleanly on import
  assert.equal(back.months['2026-05'].expenses[0].log[0].amt, 1100);
  assert.equal(back.months['2026-05'].daily[0].date, '2026-05-14');

  // European semicolon-delimited CSV with DD/MM/YYYY dates & decimal comma
  const euCsv = [
    'record;month;id;name;category;frequency;amount;spend_date;value;notes',
    'daily;05/05/2026;coffee;Café;;; ;25/05/2026;4,50;Desayuno',
  ].join('\r\n');
  assert.equal(detectDelimiter(euCsv), ';');
  const parsedEu = fromCSV(euCsv, { lang: 'es' });
  assert.ok(parsedEu.months['2026-05']);
  assert.equal(parsedEu.months['2026-05'].daily[0].date, '2026-05-25');
  assert.equal(parsedEu.months['2026-05'].daily[0].amt, 4.5);
  assert.equal(normDate('25/05/2026', true), '2026-05-25');
});

test('debtPlan(): Avalanche saves more interest than Snowball and cascades freed payments', () => {
  const debts = [
    { sid: 'd1', name: 'Small Low APR', balance: 800, apr: 5, minPay: 50 },
    { sid: 'd2', name: 'Big High APR', balance: 4000, apr: 24, minPay: 120 },
  ];
  const base = debtPlan(debts, 'none', 0);
  const av = debtPlan(debts, 'avalanche', 100);
  const sn = debtPlan(debts, 'snowball', 100);

  assert.equal(av.stalled, false);
  assert.equal(sn.stalled, false);
  assert.ok(av.interest < sn.interest, `Expected Avalanche (${av.interest}) < Snowball (${sn.interest})`);
  assert.ok(av.months < base.months, 'Rollover + extra should beat minimums-only baseline');
  assert.equal(sn.order[0].sid, 'd1', 'Snowball clears smallest balance first');
});

test('parseBankCSV(): auto-detects columns, categorizes merchants (incl. learned & RU), and flags duplicates', () => {
  const S = baseState();
  S.months['2026-05'] = blankMonth();
  S.months['2026-05'].daily.push({ id: 'old1', date: '2026-05-10', amt: 15.5, cat: 'coffee', note: 'Blue Bottle' });

  const bankCsv = [
    'Date,Description,Amount',
    '2026-05-10,BLUE BOTTLE ROASTERS,-15.50',
    '2026-05-11,TRADER JOES #104,-62.40',
    '2026-05-12,PAYROLL DEPOSIT,2500.00',
    '2026-05-13,UBER TRIP,-18.00',
  ].join('\n');

  assert.equal(isPlannerCSV(bankCsv), false);
  const parsed = parseBankCSV(bankCsv, { S });
  assert.equal(parsed.items.length, 3, 'Skips positive income row when expenses are negative');
  const dupRow = parsed.items.find((x) => x.date === '2026-05-10');
  assert.equal(dupRow.dup, true);
  assert.equal(dupRow.selected, false);
  assert.equal(dupRow.cat, 'coffee', 'Learned merchant category from past daily note');
  const grocRow = parsed.items.find((x) => x.date === '2026-05-11');
  assert.equal(grocRow.cat, 'groceries');
  const transRow = parsed.items.find((x) => x.date === '2026-05-13');
  assert.equal(transRow.cat, 'transport');

  // Russian semicolon + DD.MM.YYYY bank export
  const ruBank = 'Дата;Описание;Сумма\n15.05.2026;Пятёрочка;-1 250,50\n16.05.2026;Аптека 36.6;-420,00';
  const parsedRu = parseBankCSV(ruBank, { lang: 'ru', S });
  assert.equal(parsedRu.items.length, 2);
  assert.equal(parsedRu.items[1].date, '2026-05-15');
  assert.equal(parsedRu.items[1].amt, 1250.5);
  assert.equal(parsedRu.items[1].cat, 'groceries');
  assert.equal(parsedRu.items[0].cat, 'health');
});

test('safeToSpend() & cashGapRescue(): protects upcoming bills before next payday and flags triggering bills', () => {
  const S = baseState();
  S.months['2026-05'] = {
    ...blankMonth(),
    startBal: 1000,
    incomes: [{ sid: 'i1', name: 'Job', amount: 2000, freq: 'twice_monthly', day1: 1, day2: 15, recurring: true }],
    expenses: [
      { sid: 'rent', name: 'Rent', cat: 'Fixed', amount: 1500, freq: 'monthly', day1: 5, recurring: true, actual: null, paid: false, log: [] },
      { sid: 'elec', name: 'Electric', cat: 'Fixed', amount: 120, freq: 'monthly', day1: 10, recurring: true, actual: null, paid: false, log: [] },
    ],
    daily: [],
  };
  // On May 3 (2026-05-03): balance is 3000; before May 15 payday, Rent (-1500) + Electric (-120) leave 1380 safe over 12 days => 115/day
  const sts = safeToSpend(S, '2026-05', new Date(2026, 4, 3));
  assert.equal(sts.source, 'cashflow');
  assert.equal(sts.daysToPay, 12);
  assert.equal(sts.safeTotal, 1380);
  assert.equal(sts.perDay, 115);

  // Trigger a dip with low startBal (-500 on May 5)
  const rescue = cashGapRescue(S, '2026-05', -1000);
  assert.ok(rescue);
  assert.equal(ds(rescue.dipDate), '2026-05-05');
  assert.equal(rescue.culprits[0].sid, 'rent');
});

test('calcStartBalFromToday() & daysSinceLastDaily(): Guilt-Free Catch-Up math', () => {
  const S = baseState();
  S.months['2026-05'] = {
    ...blankMonth(),
    incomes: [{ sid: 'i1', name: 'Job', amount: 2000, freq: 'monthly', day1: 1, recurring: true }],
    expenses: [{ sid: 'e1', name: 'Rent', cat: 'Fixed', amount: 1200, freq: 'monthly', day1: 5, recurring: true, paid: true, actual: 1200, log: [] }],
    daily: [{ id: 'd1', date: '2026-05-02', amt: 50, cat: 'groceries', note: 'Market' }],
  };
  // By May 10, delta since start = +2000 - 50 - 1200 = +750. If bank says 1000 today, startBal on May 1 was 250.
  const start = calcStartBalFromToday(S, '2026-05', 1000, new Date(2026, 4, 10));
  assert.equal(start, 250);
  assert.equal(daysSinceLastDaily(S, new Date(2026, 4, 15)), 13);
});

test('needsWantsSplit() & subscriptionRadar(): 50/30/20 buckets and annualized subscription renewals', () => {
  const S = baseState();
  S.months['2026-05'] = {
    ...blankMonth(),
    incomes: [{ sid: 'i1', name: 'Job', amount: 4000, freq: 'monthly', day1: 1, recurring: true }],
    expenses: [
      { sid: 'e1', name: 'Rent', cat: 'Fixed', amount: 2000, freq: 'monthly', day1: 1, recurring: true, log: [] },
      { sid: 'e2', name: 'Spotify', cat: 'Subscriptions', amount: 15, freq: 'monthly', day1: 12, recurring: true, log: [] },
      { sid: 'e3', name: 'Car Insurance', cat: 'Fixed', tags: ['Subscriptions'], amount: 600, freq: 'every_n_months', term: 6, date: '2026-06-01', recurring: true, log: [] },
      { sid: 'e4', name: 'Emergency Fund', cat: 'Savings', amount: 800, freq: 'monthly', day1: 1, recurring: true, log: [] },
    ],
    daily: [{ id: 'd1', date: '2026-05-04', amt: 185, cat: 'eating', note: 'Dinner' }],
  };
  const sp = needsWantsSplit(S, ['2026-05']);
  // Needs: 2000 + 100 (car ins monthly) = 2100; Wants: 15 + 185 = 200; Save: 800
  assert.equal(sp.need, 2100);
  assert.equal(sp.want, 200);
  assert.equal(sp.save, 800);

  const radar = subscriptionRadar(S, '2026-05', new Date(2026, 4, 10));
  assert.equal(radar.items.length, 2);
  assert.equal(radar.monthlyTotal, 115);
  assert.equal(radar.annualTotal, 1380);
  assert.equal(radar.upcomingCount, 1, 'Car Insurance renews within 45 days');
});

test('netWorthSummary(): calculates net worth and detects credit card float risk', () => {
  const S = baseState();
  S.settings.accounts = [
    { id: 'a1', name: 'Checking', type: 'checking', balance: 800 },
    { id: 'a2', name: 'Savings', type: 'savings', balance: 5000 },
    { id: 'a3', name: 'Visa', type: 'credit', balance: 1200 },
  ];
  const nw = netWorthSummary(S);
  assert.equal(nw.assets, 5800);
  assert.equal(nw.liabilities, 1200);
  assert.equal(nw.net, 4600);
  assert.equal(nw.creditFloatRisk, true, 'Visa (1200) exceeds checking+cash (800)');
});

test('parseVoiceExpense(): parses English, Spanish, and Russian voice transcripts', () => {
  const S = baseState();
  const en = parseVoiceExpense('14.50 coffee Starbucks', S, 'en');
  assert.equal(en.amt, 14.5);
  assert.equal(en.cat, 'coffee');
  assert.ok(en.note.toLowerCase().includes('starbucks'));

  const ru = parseVoiceExpense('кофе 350 старбакс', S, 'ru');
  assert.equal(ru.amt, 350);
  assert.equal(ru.cat, 'coffee');

  const es = parseVoiceExpense('gasté 24,50 euros en supermercado Mercadona', S, 'es');
  assert.equal(es.amt, 24.5);
  assert.equal(es.cat, 'groceries');
});

test('buildBillsICS(): generates valid RFC 5545 calendar events with 2-day VALARM', () => {
  const S = baseState();
  S.months['2026-05'] = {
    ...blankMonth(),
    expenses: [
      { sid: 'rent', name: 'Rent', cat: 'Fixed', amount: 1500, freq: 'monthly', day1: 1, recurring: true },
      { sid: 'net', name: 'Internet', cat: 'Subscriptions', amount: 60, freq: 'monthly', day1: 15, recurring: true },
    ],
  };
  const { text, count } = buildBillsICS(S, '2026-05', 2, 2);
  assert.equal(count, 4);
  assert.ok(text.includes('BEGIN:VCALENDAR'));
  assert.ok(text.includes('TRIGGER:-P2D'));
  assert.ok(text.includes('DTSTART;VALUE=DATE:20260501'));
  assert.ok(text.includes('DTSTART;VALUE=DATE:20260615'));
});

test('mergeStates(): Smart Partner Merge unions daily entries, bills, and accounts without overwriting', () => {
  const local = baseState();
  local.months['2026-05'] = {
    ...blankMonth(),
    _t: 1000,
    daily: [{ id: 'd1', date: '2026-05-03', amt: 12, cat: 'coffee', note: 'Latte' }],
    expenses: [{ sid: 'rent', name: 'Rent', cat: 'Fixed', amount: 1500, freq: 'monthly', day1: 1, paid: false, log: [] }],
  };
  local.settings.accounts = [{ id: 'a1', name: 'My Checking', type: 'checking', balance: 1000, updatedAt: 500 }];

  const partner = baseState();
  partner.months['2026-05'] = {
    ...blankMonth(),
    _t: 2000,
    daily: [
      { id: 'd1', date: '2026-05-03', amt: 12, cat: 'coffee', note: 'Latte' },
      { id: 'd2', date: '2026-05-04', amt: 65, cat: 'groceries', note: 'Trader Joes' },
    ],
    expenses: [
      { sid: 'rent', name: 'Rent', cat: 'Fixed', amount: 1500, freq: 'monthly', day1: 1, paid: true, log: [] },
      { sid: 'gym', name: 'Gym', cat: 'Subscriptions', amount: 40, freq: 'monthly', day1: 10, paid: false, log: [] },
    ],
  };
  partner.months['2026-06'] = {
    ...blankMonth(),
    _t: 2500,
    daily: [{ id: 'd3', date: '2026-06-01', amt: 20, cat: 'transport', note: 'Metro' }],
  };
  partner.settings.accounts = [{ id: 'a2', name: 'Partner Savings', type: 'savings', balance: 3000, updatedAt: 800 }];

  const { merged, stats } = mergeStates(local, partner);
  assert.equal(merged.months['2026-05'].daily.length, 2);
  assert.equal(merged.months['2026-05'].expenses.length, 2);
  assert.equal(merged.months['2026-05'].expenses.find((e) => e.sid === 'rent').paid, true);
  assert.ok(merged.months['2026-06']);
  assert.equal(merged.settings.accounts.length, 2);
  assert.equal(stats.dailyAdded, 2);
  assert.equal(stats.monthsAdded, 1);
});

test('fmCompact(): formats high-denomination amounts compactly for mobile', () => {
  setLocale({ lang: 'en', currency: 'USD' });
  assert.ok(fmCompact(12500).length <= 8);
  setLocale({ lang: 'ru', currency: 'RUB' });
  assert.ok(fmCompact(125000).length <= 12);
  setLocale({ lang: 'en', currency: 'USD' });
});

test('feedback module: builds clean payloads, posts to endpoint, and queues/flushes offline submissions', async () => {
  const p = buildFeedbackPayload({ type: 'bug', rating: 5, message: '  Love Safe to Spend!  ', contact: 'user@example.com', lang: 'en' });
  assert.equal(p.type, 'bug');
  assert.equal(p.rating, 5);
  assert.equal(p.message, 'Love Safe to Spend!');

  // Unconfigured endpoint returns reason: 'unconfigured'
  const unconf = await submitFeedback({ message: 'Hello' }, { endpoint: '' });
  assert.equal(unconf.ok, false);
  assert.equal(unconf.reason, 'unconfigured');

  // Offline/failed network queues locally, then flushes when network returns
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  };
  const failFetch = async () => { throw new Error('offline'); };
  const queued = await submitFeedback(
    { type: 'idea', rating: 4, message: 'Add dark OLED mode' },
    { endpoint: 'https://script.google.com/macros/s/test/exec', fetchImpl: failFetch, storage: mockStorage }
  );
  assert.equal(queued.ok, true);
  assert.equal(queued.queued, true);

  const sentBodies = [];
  const okFetch = async (url, opts) => { sentBodies.push({ url, body: JSON.parse(opts.body) }); return {}; };
  const flushed = await flushFeedbackQueue({
    endpoint: 'https://script.google.com/macros/s/test/exec',
    fetchImpl: okFetch,
    storage: mockStorage,
  });
  assert.equal(flushed, 1);
  assert.equal(sentBodies[0].body.message, 'Add dark OLED mode');
  assert.equal(mem.size, 0, 'Queue cleared after successful flush');
});

test('v3.4 security: normalizeState() and catColor() reject non-hex CSS/HTML injection payloads', () => {
  const dirty = normalizeState({
    settings: {
      catColors: { Fixed: '#123456', Bad: 'red" onmouseover="alert(1)' },
      dcats: [{ id: 'coffee', emoji: '☕', color: 'url(javascript:alert(1))' }],
    },
  });
  assert.equal(dirty.settings.catColors.Fixed, '#123456');
  assert.equal(dirty.settings.catColors.Bad, undefined);
  assert.equal(dirty.settings.dcats[0].color, '#7d8790');

  // Defense-in-depth directly inside catColor() even if state wasn't normalized
  const raw = baseState();
  raw.settings.catColors.Fixed = 'red"><img src=x>';
  assert.match(catColor(raw, 'Fixed'), /^#[0-9a-f]{6}$/i);
});

test('v3.4 voice & math: strips Cyrillic/accented filler & currency words and evaluates multi-currency expressions', () => {
  const S = baseState();
  const ru = parseVoiceExpense('потратил 350 рублей на кофе старбакс', S, 'ru');
  assert.equal(ru.amt, 350);
  assert.equal(ru.cat, 'coffee');
  assert.equal(ru.note.toLowerCase(), 'кофе старбакс');

  const es = parseVoiceExpense('gasté 12 dólares en café', S, 'es');
  assert.equal(es.amt, 12);
  assert.equal(es.cat, 'coffee');
  assert.equal(es.note.toLowerCase(), 'café');

  const fr = parseVoiceExpense('dépensé 15 euros pour café', S, 'fr');
  assert.equal(fr.amt, 15);
  assert.equal(fr.cat, 'coffee');
  assert.equal(fr.note.toLowerCase(), 'café');

  assert.deepEqual(evalAmountExpr('₽1250 + 250'), { ok: true, value: 1500, isExpr: true });
  assert.deepEqual(evalAmountExpr('£48.50 / 2'), { ok: true, value: 24.25, isExpr: true });
  assert.deepEqual(evalAmountExpr('MX$300 - 50'), { ok: true, value: 250, isExpr: true });
  assert.deepEqual(evalAmountExpr('R$99.90'), { ok: true, value: 99.9, isExpr: false });
});

test('v3.4 safeToSpend(): protects early-next-month bills due before next month’s first paycheck', () => {
  const S = baseState();
  S.months['2026-05'] = {
    ...blankMonth(),
    startBal: 2000,
    incomes: [{ sid: 'i1', name: 'Job', amount: 2500, freq: 'monthly', day1: 5, recurring: true }],
    expenses: [
      { sid: 'rent', name: 'Rent', cat: 'Fixed', amount: 1500, freq: 'monthly', day1: 1, recurring: true, actual: 1500, paid: true, log: [] },
    ],
    daily: [],
  };
  // End of May balance: 2000 - 1500 (May 1) + 2500 (May 5) = 3000.
  // On May 25, next payday is June 5, and recurring Rent ($1,500) is due June 1 -> safeTotal must be 3000 - 1500 = 1500!
  const sts = safeToSpend(S, '2026-05', new Date(2026, 4, 25));
  assert.equal(sts.source, 'cashflow');
  assert.equal(ds(sts.nextPayDate), '2026-06-05');
  assert.equal(sts.safeTotal, 1500);
});

test('v3.4 refunds: daily & log refunds reduce net spend, increase cashflow, and round-trip through CSV & merge', () => {
  const S = baseState();
  S.months['2026-05'] = {
    ...blankMonth(),
    startBal: 1000,
    incomes: [{ sid: 'i1', name: 'Job', amount: 2000, freq: 'monthly', day1: 1, recurring: true }],
    expenses: [
      {
        sid: 'shop', name: 'Shopping', cat: 'Variable', amount: 200, freq: 'monthly', recurring: true, actual: null, paid: false,
        log: [
          { id: 'l1', date: '2026-05-03', amt: 120, note: 'Jacket' },
          { id: 'l2', date: '2026-05-05', amt: 40, note: 'Return', refund: true },
        ],
      },
    ],
    daily: [
      { id: 'd1', date: '2026-05-04', amt: 100, cat: 'eating', note: 'Group dinner' },
      { id: 'd2', date: '2026-05-04', amt: 60, cat: 'eating', note: 'Group dinner', refund: true },
    ],
  };

  assert.equal(logSum(S.months['2026-05'].expenses[0]), 80);
  const D = dailyMap(S, '2026-05');
  assert.equal(D.total, 40);
  assert.equal(D.byCat.eating.sum, 40);

  const cf = cashflow(S, '2026-05', 1000);
  // 1000 + 2000 (May 1) - 120 (May 3) - 100 + 60 (May 4) + 40 (May 5) - 120 (remaining still-to-spend on May 1) = 2760
  const may5Evs = cf.days.find((d) => d.d === 5).evs;
  assert.ok(may5Evs.some((e) => e.amt === 40 && e.kind === 'in'), 'Refund log entry appears as cash inflow');

  const sp = needsWantsSplit(S, ['2026-05']);
  assert.equal(sp.want, 120); // 80 from Variable log + 40 net loose eating

  // CSV round-trip preserves refund flag
  const csv = toCSV(S, ['2026-05']);
  const back = fromCSV(csv);
  const refDaily = back.months['2026-05'].daily.find((x) => x.refund);
  assert.ok(refDaily && refDaily.amt === 60);
  const refLog = back.months['2026-05'].expenses[0].log.find((x) => x.refund);
  assert.ok(refLog && refLog.amt === 40);

  // Merge does not deduplicate a refund against a same-day same-amount expense
  const local = baseState();
  local.months['2026-05'] = { ...blankMonth(), daily: [{ id: 'a1', date: '2026-05-04', amt: 50, cat: 'shopping', note: 'Shoes' }] };
  const partner = baseState();
  partner.months['2026-05'] = { ...blankMonth(), daily: [{ id: 'a2', date: '2026-05-04', amt: 50, cat: 'shopping', note: 'Shoes', refund: true }] };
  const { merged } = mergeStates(local, partner);
  assert.equal(merged.months['2026-05'].daily.length, 2);
});

test('v3.4 pace, merchant autocomplete, Sankey flow, and Loan accounts in Net Worth', () => {
  const pace = monthPace('2026-05', new Date(2026, 4, 15));
  assert.deepEqual(pace, { day: 15, totalDays: 31, pct: 48, isNow: true });
  assert.equal(monthPace('2026-04', new Date(2026, 4, 15)), null);

  const S = baseState();
  S.months['2026-05'] = {
    ...blankMonth(),
    incomes: [
      { sid: 'i1', name: 'Job', amount: 3000, freq: 'monthly', day1: 1, recurring: true },
      { sid: 'i2', name: 'Freelance', amount: 500, freq: 'one_time', date: '2026-05-10' },
    ],
    expenses: [
      { sid: 'e1', name: 'Rent', cat: 'Fixed', amount: 1500, freq: 'monthly', day1: 1, actual: 1500, log: [] },
      { sid: 'e2', name: 'Car Loan', cat: 'Debt', amount: 300, freq: 'monthly', day1: 10, debtBal: 6000, debtApr: 5, debtAsOf: '2026-05', log: [] },
    ],
    daily: [
      { id: 'd1', date: '2026-05-01', amt: 5.5, cat: 'coffee', note: 'Blue Bottle' },
      { id: 'd2', date: '2026-05-05', amt: 6.25, cat: 'coffee', note: 'Blue Bottle' },
      { id: 'd3', date: '2026-05-06', amt: 45, cat: 'groceries', note: 'Trader Joes' },
    ],
  };

  const merch = suggestMerchants(S);
  assert.equal(merch[0].note, 'Blue Bottle');
  assert.equal(merch[0].cat, 'coffee');
  assert.equal(merch[0].amt, 6.25);
  assert.equal(merch[0].count, 2);

  const sk = sankeyData(S, ['2026-05']);
  assert.equal(sk.totalIncome, 3500);
  assert.equal(sk.sources.length, 2);
  assert.ok(sk.targets.some((t) => t.isSurplus && t.value > 0));

  S.settings.accounts = [
    { id: 'a1', name: 'Checking', type: 'checking', balance: 2000 },
    { id: 'a2', name: 'Visa', type: 'credit', balance: 500 },
    { id: 'a3', name: 'Auto loan', type: 'loan', balance: 4000 },
  ];
  const nw = netWorthSummary(S, '2026-05');
  assert.equal(nw.credit, 500);
  assert.equal(nw.loans, 4000);
  assert.equal(nw.liabilities, 4500);
  assert.equal(nw.creditFloatRisk, false, 'Loans should not trigger credit card float risk');
  assert.equal(nw.trackedDebts, 6000);
  assert.equal(nw.netWithTrackedDebts, -8500);
});

test('v3.4 crypto: encryptBackup() and decryptBackup() round-trip with AES-GCM-256 and reject wrong password', async () => {
  const payload = {
    app: 'monthly-budget-planner',
    v: 3,
    savedAt: Date.now(),
    data: { settings: { name: 'Ana', currency: 'EUR' }, months: { '2026-05': blankMonth() } },
    receipts: { r1: { type: 'image/jpeg', data: 'data:image/jpeg;base64,AAAA', at: 1 } },
  };
  const env = await encryptBackup(payload, 'correct-horse-battery');
  assert.equal(isEncryptedBackup(env), true);
  assert.equal(env.alg, 'AES-GCM-256');
  assert.ok(!JSON.stringify(env).includes('Ana'), 'Ciphertext does not leak plaintext');

  const decrypted = await decryptBackup(env, 'correct-horse-battery');
  assert.deepEqual(decrypted.data.settings, payload.data.settings);
  assert.equal(decrypted.receipts.r1.data, payload.receipts.r1.data);

  await assert.rejects(() => decryptBackup(env, 'wrong-password'), /WRONG_PASSPHRASE/);
});

test('v3.5 envelopeCarry(): accumulates unspent per-line rollover across months and includes it in dailyStatus', () => {
  const S = baseState();
  S.settings.dailyLine = 'groc';
  S.months['2026-01'] = {
    ...blankMonth(),
    expenses: [{ sid: 'groc', name: 'Groceries', cat: 'Variable', amount: 400, freq: 'monthly', rollover: true, actual: 320 }],
  };
  S.months['2026-02'] = {
    ...blankMonth(),
    expenses: [{ sid: 'groc', name: 'Groceries', cat: 'Variable', amount: 400, freq: 'monthly', rollover: true, actual: 450 }],
  };
  S.months['2026-03'] = {
    ...blankMonth(),
    expenses: [{ sid: 'groc', name: 'Groceries', cat: 'Variable', amount: 400, freq: 'monthly', rollover: true, actual: null }],
  };
  // Jan: 400 - 320 = +80 carry into Feb
  assert.equal(envelopeCarry(S, S.months['2026-02'].expenses[0], '2026-02'), 80);
  // Feb: 80 + 400 - 450 = +30 carry into Mar
  assert.equal(envelopeCarry(S, S.months['2026-03'].expenses[0], '2026-03'), 30);
  // dailyStatus includes the +30 carried balance
  const st = dailyStatus(S, '2026-03', new Date(2026, 2, 10));
  assert.equal(st.plan, 430);
});

test('v3.5 avgActualForExpense(), catAvgCompare(), and emergencyRunway()', () => {
  const S = baseState();
  S.months['2026-01'] = {
    ...blankMonth(),
    expenses: [{ sid: 'e1', name: 'Groceries', cat: 'Variable', amount: 400, freq: 'monthly', actual: 420 }],
  };
  S.months['2026-02'] = {
    ...blankMonth(),
    expenses: [{ sid: 'e1', name: 'Groceries', cat: 'Variable', amount: 400, freq: 'monthly', actual: 480 }],
  };
  S.months['2026-03'] = {
    ...blankMonth(),
    expenses: [
      { sid: 'e1', name: 'Groceries', cat: 'Variable', amount: 400, freq: 'monthly', actual: 540 },
      { sid: 'e2', name: 'Rent', cat: 'Fixed', amount: 1500, freq: 'monthly', actual: 1500 },
    ],
  };
  S.settings.accounts = [
    { id: 'a1', name: 'Checking', type: 'checking', balance: 2000 },
    { id: 'a2', name: 'Savings', type: 'savings', balance: 4000 },
    { id: 'a3', name: 'Brokerage', type: 'investment', balance: 10000 },
  ];
  const avg = avgActualForExpense(S, S.months['2026-03'].expenses[0], '2026-03', 3);
  assert.equal(avg.avg, 450);
  assert.equal(avg.count, 2);

  const cmp = catAvgCompare(S, '2026-03', 3);
  assert.equal(cmp.monthsUsed, 2);
  const varRow = cmp.rows.find((r) => r.cat === 'Variable');
  assert.equal(varRow.current, 540);
  assert.equal(varRow.avg, 450);
  assert.equal(varRow.delta, 90);
  assert.equal(varRow.pct, 20);

  const rw = emergencyRunway(S, '2026-03');
  assert.equal(rw.liquid, 6000);
  assert.equal(rw.essential, 1500);
  assert.equal(rw.months, 4);
});

test('v3.5 OFX/QFX & QIF parsing with FITID deduplication and custom merchantRules priority', () => {
  const S = baseState();
  S.settings.merchantRules = [{ id: 'r1', match: 'blue bottle', cat: 'coffee' }];
  S.months['2026-04'] = {
    ...blankMonth(),
    daily: [{ id: 'd1', date: '2026-04-02', amt: 15, cat: 'eating', note: 'Existing', fitid: 'TX100' }],
  };

  assert.equal(guessDailyCategory('BLUE BOTTLE ROASTERS SF', S), 'coffee');

  const ofx = `OFXHEADER:100
<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260402120000
<TRNAMT>-15.00
<FITID>TX100
<NAME>DUPLICATE LUNCH
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20260405120000
<TRNAMT>-6.75
<FITID>TX101
<NAME>BLUE BOTTLE &amp; CO
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20260406120000
<TRNAMT>12.00
<FITID>TX102
<NAME>STORE REFUND
</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;

  assert.equal(isOFX(ofx), true);
  const parsed = parseOFX(ofx, { S, includeRefunds: true });
  assert.equal(parsed.items.length, 3);
  const dup = parsed.items.find((x) => x.fitid === 'TX100');
  const coffee = parsed.items.find((x) => x.fitid === 'TX101');
  const ref = parsed.items.find((x) => x.fitid === 'TX102');
  assert.equal(dup.dup, true);
  assert.equal(dup.selected, false);
  assert.equal(coffee.cat, 'coffee');
  assert.equal(coffee.note, 'BLUE BOTTLE & CO');
  assert.equal(ref.refund, true);
  assert.equal(ref.amt, 12);

  const qif = `!Type:Bank\nD04/08/2026\nT-24.50\nPBlue Bottle Roasters\n^\n`;
  assert.equal(isQIF(qif), true);
  const qp = parseQIF(qif, { S });
  assert.equal(qp.items.length, 1);
  assert.equal(qp.items[0].date, '2026-04-08');
  assert.equal(qp.items[0].amt, 24.5);
  assert.equal(qp.items[0].cat, 'coffee');
});

test('v3.5 crypto PIN lock: hashPin() and verifyPin() validate PINs with PBKDF2-SHA256', async () => {
  await assert.rejects(() => hashPin('12'), /at least 4/);
  const lock = await hashPin('2468');
  assert.ok(lock.salt && lock.hash && lock.autoLock === true);
  assert.equal(await verifyPin('2468', lock), true);
  assert.equal(await verifyPin('9999', lock), false);
});

test('v3.5 Store undo() and redo() maintain multi-step history and clear redo on new checkpoint', () => {
  const prevS = Store.S;
  const prevUndo = Store.undoStack;
  const prevRedo = Store.redoStack;
  try {
    Store.S = normalizeState(baseState());
    Store.undoStack = [];
    Store.redoStack = [];
    Store.S.settings.name = 'Alpha';
    Store.checkpoint();
    Store.S.settings.name = 'Beta';
    Store.checkpoint();
    Store.S.settings.name = 'Gamma';

    assert.equal(Store.canUndo(), true);
    assert.equal(Store.canRedo(), false);
    assert.equal(Store.undo(), true);
    assert.equal(Store.S.settings.name, 'Beta');
    assert.equal(Store.canRedo(), true);
    assert.equal(Store.undo(), true);
    assert.equal(Store.S.settings.name, 'Alpha');
    assert.equal(Store.redo(), true);
    assert.equal(Store.S.settings.name, 'Beta');

    Store.checkpoint();
    Store.S.settings.name = 'Delta';
    assert.equal(Store.canRedo(), false);
  } finally {
    Store.S = prevS;
    Store.undoStack = prevUndo;
    Store.redoStack = prevRedo;
  }
});

test('hardening: sanitizeBackupState() strips device-local pinLock & tomb; mergeStates() merges merchantRules, fxRates, FITIDs and preserves local pinLock', () => {
  const local = normalizeState(baseState());
  local.tomb = { '2026-01': 123 };
  local.settings.pinLock = { salt: 'LOCAL_SALT', hash: 'LOCAL_HASH', iter: 150000, autoLock: true };
  local.settings.merchantRules = [{ id: 'r1', match: 'uber', cat: 'transport' }];
  local.settings.fxRates = { EUR: 1.09 };
  local.months['2026-05'] = {
    ...blankMonth(),
    daily: [{ id: 'd1', date: '2026-05-03', amt: 18, cat: 'eating', note: 'Lunch', fitid: 'BANK-999' }],
  };

  const sanitized = sanitizeBackupState(local);
  assert.equal(sanitized.tomb, undefined);
  assert.equal(sanitized.settings.pinLock, undefined);
  assert.equal(local.settings.pinLock.hash, 'LOCAL_HASH', 'Original state untouched');

  const incoming = normalizeState(baseState());
  incoming.settings.pinLock = { salt: 'FOREIGN_SALT', hash: 'FOREIGN_HASH', iter: 150000, autoLock: true };
  incoming.settings.merchantRules = [
    { id: 'r2', match: 'UBER', cat: 'other' }, // duplicate match (case-insensitive) -> keep local
    { id: 'r3', match: 'trader joe', cat: 'groceries' }, // new rule -> merge
  ];
  incoming.settings.fxRates = { EUR: 1.25, GBP: 1.27 };
  incoming.months['2026-05'] = {
    ...blankMonth(),
    daily: [
      { id: 'd_dup', date: '2026-05-03', amt: 18, cat: 'eating', note: 'Different note same FITID', fitid: 'BANK-999' },
      { id: 'd_new', date: '2026-05-04', amt: 22, cat: 'groceries', note: 'Trader Joe', fitid: 'BANK-1000' },
    ],
  };

  const { merged, stats } = mergeStates(local, incoming);
  assert.equal(merged.settings.pinLock.hash, 'LOCAL_HASH', 'Local PIN lock is preserved');
  assert.equal(merged.settings.merchantRules.length, 2);
  assert.equal(merged.settings.merchantRules[0].cat, 'transport');
  assert.equal(merged.settings.merchantRules[1].match, 'trader joe');
  assert.equal(merged.settings.fxRates.EUR, 1.09, 'Local FX rate kept');
  assert.equal(merged.settings.fxRates.GBP, 1.27, 'Incoming FX rate added');
  assert.equal(stats.dailyAdded, 1, 'FITID duplicate skipped, new FITID added');
  assert.equal(merged.months['2026-05'].daily.length, 2);
});

test('hardening: CSV round-trips per-line envelope rollover, daily fitid, merchantRules, and fxRates', () => {
  const S = normalizeState(baseState());
  S.settings.merchantRules = [{ id: 'r1', match: 'costco', cat: 'groceries' }];
  S.settings.fxRates = { EUR: 1.08, MXN: 0.058 };
  S.months['2026-06'] = {
    ...blankMonth(),
    expenses: [
      { sid: 'e1', name: 'Groceries', cat: 'Variable', amount: 450, freq: 'monthly', recurring: true, rollover: true, log: [] },
    ],
    daily: [
      { id: 'd1', date: '2026-06-02', amt: 64.25, cat: 'groceries', note: 'Costco run', fitid: 'OFX-42' },
    ],
  };

  const csv = toCSV(S, ['2026-06']);
  const parsed = fromCSV(csv, { lang: 'en' });
  assert.equal(parsed.months['2026-06'].expenses[0].rollover, true);
  assert.equal(parsed.months['2026-06'].daily[0].fitid, 'OFX-42');
  assert.equal(parsed.merchantRules.length, 1);
  assert.equal(parsed.merchantRules[0].match, 'costco');
  assert.equal(parsed.merchantRules[0].cat, 'groceries');
  assert.equal(parsed.fxRates.EUR, 1.08);
  assert.equal(parsed.fxRates.MXN, 0.058);
});

test('v4.2 annualSummaryBody(): aggregates multi-month income, spending, savings rate, tagged items, daily totals, and receipts', () => {
  setLocale('en', 'USD');
  const S = normalizeState(baseState());
  S.months['2026-01'] = {
    ...blankMonth(),
    incomes: [{ sid: 'i1', name: 'Salary', amount: 4000, freq: 'monthly', day1: 1, recurring: true }],
    expenses: [
      { sid: 'e1', name: 'Rent', cat: 'Fixed', amount: 1500, freq: 'monthly', day1: 1, actual: 1500, paid: true, tags: ['Tax-Deductible'], rc: ['r1'], log: [] },
      { sid: 'e2', name: 'Emergency Fund', cat: 'Savings', amount: 800, freq: 'monthly', day1: 5, actual: 800, paid: true, log: [] },
    ],
    daily: [{ id: 'd1', date: '2026-01-10', amt: 100, cat: 'groceries', note: 'Market', rc: ['r2'] }],
  };
  S.months['2026-02'] = {
    ...blankMonth(),
    incomes: [{ sid: 'i1', name: 'Salary', amount: 4000, freq: 'monthly', day1: 1, recurring: true }],
    expenses: [
      { sid: 'e1', name: 'Rent', cat: 'Fixed', amount: 1500, freq: 'monthly', day1: 1, actual: 1500, paid: true, tags: ['Tax-Deductible'], log: [] },
      { sid: 'e2', name: 'Emergency Fund', cat: 'Savings', amount: 800, freq: 'monthly', day1: 5, actual: 800, paid: true, log: [] },
    ],
    daily: [{ id: 'd2', date: '2026-02-12', amt: 150, cat: 'groceries', note: 'Supermarket' }],
  };
  // Another year should be ignored
  S.months['2025-12'] = {
    ...blankMonth(),
    incomes: [{ sid: 'i9', name: 'Old', amount: 9999, freq: 'monthly', day1: 1, recurring: true }],
  };

  const html = annualSummaryBody(S, '2026');
  assert.ok(html.includes('2026'), 'includes requested year');
  assert.ok(html.includes('2 months with data'), 'counts only active months in 2026');
  assert.ok(html.includes('2 receipts'), 'counts receipts across expenses and daily entries');
  assert.ok(html.includes('$8,000'), 'sums total earned across Jan + Feb');
  assert.ok(html.includes('$4,850'), 'sums total spent (3000 Fixed + 1600 Savings + 250 daily)');
  assert.ok(html.includes('20%'), 'computes savings rate (1600 / 8000 = 20%)');
  assert.ok(html.includes('Tax-Deductible') && html.includes('$3,000'), 'aggregates tagged/deductible items');
  assert.ok(html.includes('Groceries') && html.includes('$250'), 'aggregates daily spending by category');
  assert.ok(!html.includes('$9,999'), 'excludes other years');
});

test('v4.3 partnerSplit(): calculates 50/50 and custom ratio couples settlement accurately', () => {
  const S = normalizeState(baseState());
  S.months['2026-06'] = {
    ...blankMonth(),
    daily: [
      { id: 'd1', date: '2026-06-02', amt: 620, cat: 'groceries', by: 'alice001' },
      { id: 'd2', date: '2026-06-03', amt: 410, cat: 'eating', by: 'bob00002' },
      { id: 'd3', date: '2026-06-04', amt: 30, cat: 'groceries', refund: true, by: 'alice001' },
    ],
  };
  // Net: Alice = 590, Bob = 410, Total = 1000
  const eq = partnerSplit(S, '2026-06', 50, 'alice001');
  assert.equal(eq.mine, 590);
  assert.equal(eq.theirs, 410);
  assert.equal(eq.total, 1000);
  assert.equal(eq.direction, 'to_me');
  assert.equal(eq.owed, 90);

  // 60/40 split: Alice target = 600, spent 590 => Alice owes Bob 10
  const custom = partnerSplit(S, '2026-06', 60, 'alice001');
  assert.equal(custom.direction, 'to_partner');
  assert.equal(custom.owed, 10);
});

test('v4.3 simulateCashflow(): simulates income/expense/one-time scenarios without mutating state', () => {
  const S = normalizeState(baseState());
  S.months['2026-05'] = {
    ...blankMonth(),
    startBal: 600,
    incomes: [{ sid: 'i1', name: 'Job', amount: 2000, freq: 'monthly', day1: 1, recurring: true }],
    expenses: [{ sid: 'e1', name: 'Rent', cat: 'Fixed', amount: 1500, freq: 'monthly', day1: 5, recurring: true, log: [] }],
  };
  const beforeJson = JSON.stringify(S);
  const res = simulateCashflow(S, '2026-05', 600, { incomeDelta: -500, expenseDelta: 200, oneTimeAmt: 500, oneTimeDay: 10 });
  assert.equal(JSON.stringify(S), beforeJson, 'state must not be mutated');
  assert.equal(res.hasChange, true);
  assert.equal(res.base.end, 1100);
  assert.equal(res.sim.end, -100);
  assert.equal(res.endDelta, -1200);
  assert.ok(res.sim.low.v < 0);
});

test('v4.3 accountSpendMap() & CSV round-trip: tracks monthly spend per account and preserves acc column', () => {
  const S = normalizeState(baseState());
  S.settings.accounts = [{ id: 'acc_visa', name: 'Visa', type: 'credit', balance: 400 }];
  S.months['2026-06'] = {
    ...blankMonth(),
    expenses: [{ sid: 'e1', name: 'Phone', cat: 'Fixed', amount: 65, actual: 65, paid: true, freq: 'monthly', acc: 'acc_visa', log: [] }],
    daily: [
      { id: 'd1', date: '2026-06-02', amt: 50, cat: 'groceries', note: 'Shop', acc: 'acc_visa' },
      { id: 'd2', date: '2026-06-03', amt: 10, cat: 'groceries', note: 'Return', refund: true, acc: 'acc_visa' },
    ],
  };
  const map = accountSpendMap(S, '2026-06');
  assert.equal(map.acc_visa.sum, 105);
  assert.equal(map.acc_visa.n, 3);

  const csv = toCSV(S, ['2026-06']);
  const back = fromCSV(csv, { lang: 'en' });
  assert.equal(back.months['2026-06'].expenses[0].acc, 'acc_visa');
  assert.equal(back.months['2026-06'].daily[0].acc, 'acc_visa');
});

test('v4.3 dueRecurringFavs(): surfaces due monthly & weekly recurring favorites and skips logged ones', () => {
  const S = normalizeState(baseState());
  S.settings.favs = [
    { id: 'f_mo', cat: 'transport', amt: 45, note: 'Metro pass', recurFreq: 'monthly', recurDay: 5 },
    { id: 'f_wk', cat: 'coffee', amt: 6, note: 'Monday latte', recurFreq: 'weekly', recurDay: 1 },
    { id: 'f_fut', cat: 'fun', amt: 20, note: 'Future', recurFreq: 'monthly', recurDay: 25 },
  ];
  S.months['2026-06'] = blankMonth();
  // June 10, 2026 is a Wednesday -> monthly day 5 (2026-06-05) & most recent Monday (2026-06-08) are due; day 25 is future
  const now = new Date(2026, 5, 10);
  const due = dueRecurringFavs(S, '2026-06', now);
  assert.deepEqual(due.map((d) => [d.fav.id, d.date]), [['f_mo', '2026-06-05'], ['f_wk', '2026-06-08']]);

  // Once logged, it disappears from due list
  S.months['2026-06'].daily.push({ id: 'd1', date: '2026-06-05', amt: 45, cat: 'transport', note: 'Metro pass', favId: 'f_mo' });
  const due2 = dueRecurringFavs(S, '2026-06', now);
  assert.deepEqual(due2.map((d) => d.fav.id), ['f_wk']);
});









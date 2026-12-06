import test from 'node:test';
import assert from 'node:assert/strict';

import {
  blankMonth, calcStartBalFromToday, cashflow, cashGapRescue, daysSinceLastDaily, debtPlan, debtStart,
  evalAmountExpr, extraChecks, fund, fundStart, goalProgress, needsWantsSplit, netWorthSummary,
  occ, payoff, planned, safeToSpend, subscriptionRadar, suggestCore, totals,
} from '../js/math.js';
import { detectDelimiter, fromCSV, isPlannerCSV, normDate, parseBankCSV, toCSV } from '../js/csv.js';
import { buildBillsICS } from '../js/ics.js';
import { buildFeedbackPayload, flushFeedbackQueue, submitFeedback } from '../js/feedback.js';
import { mergeStates } from '../js/merge.js';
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




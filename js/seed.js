/* Example dataset seeder (localized EN/ES, uses dynamic current date) */
import { addMonthsDate, dim, ds, getCurrentMonthKey, getToday, getTodayUTC, kp, L, r2, uid } from './i18n.js';
import { ensureMonth, expDates, planned, suggestCore } from './math.js';
import { Store } from './storage.js';

export function newDailyLine(k, amount) {
  const e = {
    sid: uid(),
    name: L('Daily spending', 'Gastos diarios'),
    cat: 'Variable',
    amount: r2(amount),
    freq: 'monthly',
    tags: [],
    date: '',
    day1: null,
    day2: null,
    term: null,
    recurring: true,
    actual: null,
    paid: false,
    goalTarget: null,
    goalSaved: null,
    goalAsOf: null,
    notes: L('Filled in from the Calendar', 'Se llena desde el Calendario'),
    log: [],
  };
  ensureMonth(Store.S, k).expenses.push(e);
  return e;
}

export function seed() {
  const S = Store.S;
  const cur = Store.cur;
  const now = getToday();
  const [y, m] = kp(cur);
  let f = 1;
  while (new Date(Date.UTC(y, m, f)).getUTCDay() !== 5) f++;
  const mo = ensureMonth(S, cur);
  mo.incomes = [
    { sid: uid(), name: L('Main job', 'Trabajo principal'), amount: 1850, freq: 'biweekly', date: ds(Date.UTC(y, m, f)), day1: 1, day2: 15, recurring: true, notes: L('Every other Friday', 'Un viernes sí y otro no') },
    { sid: uid(), name: L('Second income', 'Segundo ingreso'), amount: 600, freq: 'monthly', date: '', day1: 1, day2: 15, recurring: true, notes: '' },
  ];
  const E = (name, cat, amount, freq, x = {}) => Object.assign({
    sid: uid(), name, cat, amount, freq, tags: [], date: '', day1: null, day2: null, term: null,
    recurring: true, actual: null, paid: false, goalTarget: null, goalSaved: null, goalAsOf: null, notes: '', log: [],
  }, x);
  mo.expenses = [
    E(L('Rent', 'Alquiler'), 'Fixed', 1400, 'monthly', { day1: 1 }),
    E(L('Phone', 'Teléfono'), 'Fixed', 65, 'monthly', { day1: 18 }),
    E(L('Car insurance', 'Seguro del auto'), 'Fixed', 720, 'every_n_months', { tags: ['Car'], term: 6, date: ds(addMonthsDate(Date.UTC(y, m, 15), 3)) }),
    E(L('Car payment', 'Cuota del auto'), 'Debt', 210, 'twice_monthly', { tags: ['Car'], day1: 5, day2: 20, debtBal: 9800, debtApr: 6.9, debtAsOf: cur }),
    E(L('Credit card', 'Tarjeta de crédito'), 'Debt', 150, 'monthly', { day1: 25, debtBal: 2400, debtApr: 24.99, debtAsOf: cur }),
    E(L('Groceries', 'Supermercado'), 'Variable', 450, 'monthly'),
    E(L('Daily spending', 'Gastos diarios'), 'Variable', 380, 'monthly', { notes: L('Filled in from Daily', 'Se llena desde Diario') }),
    E(L('Gas', 'Gasolina'), 'Variable', 160, 'monthly', { tags: ['Car'] }),
    E(L('Streaming', 'Streaming'), 'Subscriptions', 15.49, 'monthly', { day1: 9 }),
    E(L('Emergency fund', 'Fondo de emergencia'), 'Savings', 200, 'monthly', { goalTarget: 5000, goalSaved: 1200, goalAsOf: cur }),
    E(L('Gifts & extras', 'Regalos y extras'), 'Miscellaneous', 120, 'monthly'),
  ];
  mo.startBal = 850;
  if (!S.settings.categories.includes('Car')) S.settings.categories.push('Car');
  const t0 = getTodayUTC(now);
  for (const e of mo.expenses) {
    const d = expDates(e, cur);
    if (d.length && d.every((x) => x != null && x < t0)) {
      e.paid = true;
      e.actual = planned(S, e, cur, Store.memo);
    }
  }
  const g = mo.expenses.find((e) => e.cat === 'Variable' && e.amount === 450);
  const dl = mo.expenses.find((e) => e.amount === 380);
  S.settings.dailyLine = dl.sid;
  const gc = S.settings.dcats.find((x) => x.id === 'groceries');
  if (gc) gc.link = g.sid;

  const last = cur === getCurrentMonthKey(now) ? now.getDate() : dim(y, m);
  const P = [
    ['coffee', 4.5, L('Latte', 'Café con leche')],
    ['eating', 13.8, L('Lunch with Ana', 'Comida con Ana')],
    ['transport', 2.75, L('Bus', 'Autobús')],
    ['groceries', 38.4, L('Market', 'Mercado')],
    ['coffee', 3.2, L('Croissant', 'Cruasán')],
    ['fun', 18, L('Movie night', 'Cine')],
    ['shopping', 24.99, L('T-shirt', 'Camiseta')],
    ['eating', 27.5, L('Tacos', 'Tacos')],
    ['health', 9.6, L('Pharmacy', 'Farmacia')],
    ['transport', 35, L('Fuel top-up', 'Gasolina')],
    ['home', 16.3, L('Cleaning stuff', 'Limpieza')],
    ['groceries', 64.2, L('Weekly shop', 'Compra semanal')],
  ];
  let s = 7;
  const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  for (let d = 1; d <= last; d++) {
    const n = rnd() < 0.25 ? 0 : rnd() < 0.6 ? 1 : 2;
    for (let i = 0; i < n; i++) {
      const p = P[Math.floor(rnd() * P.length)];
      mo.daily.push({ id: uid(), date: ds(Date.UTC(y, m, d)), amt: r2(p[1] * (0.7 + rnd() * 0.6)), cat: p[0], note: p[2] });
    }
  }
  const ci = mo.expenses.find((e) => e.freq === 'every_n_months');
  if (ci) { ci.fundBal = 180; ci.fundAsOf = cur; }
  if (!S.settings.favs.length) {
    S.settings.favs = [
      { id: uid(), cat: 'coffee', amt: 3.5, note: L('Usual coffee', 'Café de siempre') },
      { id: uid(), cat: 'transport', amt: 2.75, note: L('Bus', 'Autobús') },
      { id: uid(), cat: 'eating', amt: 12, note: L('Lunch', 'Menú del día') },
    ];
  }
  for (const [id, l] of [['coffee', 40], ['eating', 150], ['fun', 60]]) {
    const dc = S.settings.dcats.find((x) => x.id === id);
    if (dc && !(+dc.limit > 0)) dc.limit = l;
  }
  Store.memo = {};
  suggestCore(S, cur, Store.memo);
  S.example = true;
  S.seeded = true;
  Store.save();
}

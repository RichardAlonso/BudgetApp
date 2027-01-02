/* Pure financial math engine — zero DOM dependencies so it can be unit-tested directly in Node */
import { ACCOUNT_TYPES, CAT_COL, DAY, DCAT_BUCKETS, DCAT_DEF, DEFAULT_BUCKETS } from './constants.js';
import { addM, addMonthsDate, dim, ds, getCurrentMonthKey, getToday, getTodayStr, getTodayUTC, kp, mdiff, mk, pd, r2, wDate, kShort, L } from './i18n.js';

export const blankMonth = () => ({ incomes: [], expenses: [], alloc: {}, over: {}, daily: [] });
export const getMonth = (S, k) => S.months[k] || blankMonth();
export const ensureMonth = (S, k) => S.months[k] || (S.months[k] = blankMonth());
export const hasData = (m) => !!m && (m.incomes.length > 0 || m.expenses.length > 0);
export const hasAny = (m) => !!m && (hasData(m) || (m.daily || []).length > 0);
export const keepMonth = (m) => !!m && (hasAny(m) || m.startBal != null || Object.keys(m.alloc || {}).length > 0 || Object.keys(m.over || {}).length > 0);

export const dcDef = (id) => DCAT_DEF.find((x) => x.id === id);
export const dcOf = (S, id) => S.settings.dcats.find((d) => d.id === id) || S.settings.dcats.find((d) => d.id === 'other') || S.settings.dcats[0];
export const dcName = (dc, lang = 'en') => (dc ? (dc.name || (dcDef(dc.id) ? (dcDef(dc.id)[lang] || dcDef(dc.id).en) : dc.id)) : L('Other', 'Otros'));
export const isOccurrencePaid = (e, dateStr) => !!e && (!!e.paid || (Array.isArray(e.paidDates) && !!dateStr && e.paidDates.includes(dateStr)));

const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/i;

export function catColor(S, c) {
  const custom = S.settings.catColors && S.settings.catColors[c];
  if (typeof custom === 'string' && HEX_COLOR_RE.test(custom)) return custom;
  const i = S.settings.categories.indexOf(c);
  return CAT_COL[(i < 0 ? 5 : i) % CAT_COL.length];
}

export const signedAmt = (x) => (x && x.refund ? -Math.abs(+x.amt || 0) : (+x.amt || 0));

/* Safe recursive-descent arithmetic expression parser (supports +, -, *, /, parentheses, decimals).
   Returns { ok: true, value, isExpr } or { ok: false, value: null, isExpr } */
export function evalAmountExpr(raw) {
  const str = String(raw ?? '')
    .trim()
    .replace(/(?:MX|CA|US|CO|AR|R)\$/gi, '')
    .replace(/[$€₽£₴\u00A0\s]/g, '');
  if (!str) return { ok: false, value: null, isExpr: false };
  // Normalize comma decimal if no dot is present and comma looks like decimal (e.g. "12,50")
  const norm = /^\d+,\d{1,2}$/.test(str) ? str.replace(',', '.') : str.replace(/,/g, '');
  const isExpr = /[+\-*/()]/.test(norm);
  if (!/^[0-9.+\-*/()]+$/.test(norm)) return { ok: false, value: null, isExpr };

  let i = 0;
  const peek = () => norm[i];
  const parseExpr = () => {
    let val = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = norm[i++];
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  };
  const parseTerm = () => {
    let val = parseFactor();
    while (peek() === '*' || peek() === '/') {
      const op = norm[i++];
      const rhs = parseFactor();
      if (op === '/' && Math.abs(rhs) < 1e-12) throw new Error('div0');
      val = op === '*' ? val * rhs : val / rhs;
    }
    return val;
  };
  const parseFactor = () => {
    if (peek() === '+') { i++; return parseFactor(); }
    if (peek() === '-') { i++; return -parseFactor(); }
    if (peek() === '(') {
      i++;
      const val = parseExpr();
      if (norm[i] !== ')') throw new Error('paren');
      i++;
      return val;
    }
    const start = i;
    let dots = 0;
    while (i < norm.length && ((norm[i] >= '0' && norm[i] <= '9') || norm[i] === '.')) {
      if (norm[i] === '.') dots++;
      i++;
    }
    if (i === start || dots > 1) throw new Error('num');
    const n = Number(norm.slice(start, i));
    if (!Number.isFinite(n)) throw new Error('nan');
    return n;
  };

  try {
    const val = parseExpr();
    if (i !== norm.length || !Number.isFinite(val)) return { ok: false, value: null, isExpr };
    return { ok: true, value: r2(val), isExpr };
  } catch {
    return { ok: false, value: null, isExpr };
  }
}

export const logSum = (e) => r2((e.log || []).reduce((s, x) => s + signedAmt(x), 0));

export function linkSid(S, k, catId) {
  const dc = dcOf(S, catId);
  const sid = (dc && dc.link) || S.settings.dailyLine;
  if (!sid) return null;
  return getMonth(S, k).expenses.some((e) => e.sid === sid) ? sid : null;
}

export function dailyMap(S, k, memo = {}) {
  const mkKey = 'd:' + k;
  if (mkKey in memo) return memo[mkKey];
  const o = { bySid: {}, byCat: {}, byDay: {}, loose: 0, looseN: 0, total: 0, n: 0 };
  for (const x of getMonth(S, k).daily || []) {
    const a = signedAmt(x);
    const sid = linkSid(S, k, x.cat);
    o.total += a;
    o.n++;
    if (sid) {
      const b = o.bySid[sid] || (o.bySid[sid] = { sum: 0, n: 0 });
      b.sum += a;
      b.n++;
    } else {
      o.loose += a;
      o.looseN++;
    }
    const c = o.byCat[x.cat] || (o.byCat[x.cat] = { sum: 0, n: 0 });
    c.sum += a;
    c.n++;
    const d = o.byDay[x.date] || (o.byDay[x.date] = { sum: 0, n: 0, cats: {}, items: [] });
    d.sum += a;
    d.n++;
    d.cats[x.cat] = r2((d.cats[x.cat] || 0) + a);
    d.items.push(x);
  }
  for (const v of Object.values(o.bySid)) v.sum = r2(v.sum);
  for (const v of Object.values(o.byCat)) v.sum = r2(v.sum);
  for (const v of Object.values(o.byDay)) v.sum = r2(v.sum);
  o.loose = r2(o.loose);
  o.total = r2(o.total);
  return (memo[mkKey] = o);
}

export function dailyOf(S, e, k, memo = {}) {
  return k ? dailyMap(S, k, memo).bySid[e.sid] || null : null;
}

export function actv(S, e, k, memo = {}) {
  const d = dailyOf(S, e, k, memo);
  const hl = e.log && e.log.length;
  if (hl || d) return r2((hl ? logSum(e) : 0) + (d ? d.sum : 0));
  return e.actual == null || e.actual === '' ? null : +e.actual;
}

export function nEntries(S, e, k, memo = {}) {
  return (e.log || []).length + (dailyOf(S, e, k, memo)?.n || 0);
}

export function lineName(S, k, sid) {
  const e = getMonth(S, k).expenses.find((x) => x.sid === sid);
  return e ? e.name : null;
}

export function dailyLines(S, k) {
  const s = new Set();
  for (const dc of S.settings.dcats) {
    const sid = linkSid(S, k, dc.id);
    if (sid) s.add(sid);
  }
  return [...s].map((sid) => getMonth(S, k).expenses.find((e) => e.sid === sid)).filter(Boolean);
}

/* Schedule occurrences within month k */
export function occ(it, k) {
  const [y, m] = kp(k);
  const n = dim(y, m);
  const s = Date.UTC(y, m, 1);
  const e = Date.UTC(y, m, n);
  const cl = (d) => Date.UTC(y, m, Math.min(Math.max(1, Math.round(+d) || 1), n));
  switch (it.freq) {
    case 'biweekly':
    case 'weekly': {
      const a = pd(it.date);
      if (a == null) return [];
      const st = (it.freq === 'weekly' ? 7 : 14) * DAY;
      const out = [];
      for (let t = a + Math.max(0, Math.ceil((s - a) / st)) * st; t <= e; t += st) out.push(t);
      return out;
    }
    case 'twice_monthly': {
      const a = cl(it.day1 || 1);
      const b = cl(it.day2 || 15);
      return a === b ? [a] : [a, b].sort((x, z) => x - z);
    }
    case 'monthly':
      return [cl(it.day1 || 1)];
    case 'one_time': {
      const t = pd(it.date);
      return [t != null && t >= s && t <= e ? t : s];
    }
  }
  return [];
}

export function fund(e, k) {
  const term = Math.max(1, Math.round(+e.term) || 1);
  let due = pd(e.date);
  if (due == null) return null;
  let dk = ds(due).slice(0, 7);
  let g = 0;
  while (mdiff(dk, k) < 0 && g++ < 600) {
    due = addMonthsDate(due, term);
    dk = ds(due).slice(0, 7);
  }
  const left = mdiff(dk, k);
  const step = Math.min(term, Math.max(1, term - left));
  const per = (+e.amount || 0) / term;
  return { due, left, term, step, per, saved: r2(per * step), total: +e.amount || 0 };
}

export function expDates(e, k) {
  switch (e.freq) {
    case 'monthly': return e.day1 ? occ({ freq: 'monthly', day1: e.day1 }, k) : [null];
    case 'twice_monthly': return occ(e, k);
    case 'biweekly':
    case 'weekly': return occ(e, k);
    case 'every_n_months': {
      const f = fund(e, k);
      return [f && f.left === 0 ? f.due : null];
    }
    case 'one_time': return [pd(e.date)];
  }
  return [null];
}

export function fundStart(S, e, k, memo = {}) {
  if (e.fundBal == null) return null;
  const as = e.fundAsOf || k;
  if (k <= as) return r2(+e.fundBal);
  const mkKey = `f:${e.sid}:${k}`;
  if (mkKey in memo) return memo[mkKey];
  let B = +e.fundBal;
  let g = 0;
  for (let x = as; x < k && g++ < 600; x = addM(x, 1)) {
    const it = S.months[x]?.expenses.find((i) => i.sid === e.sid) || e;
    B += actv(S, it, x, memo) ?? planned(S, it, x, memo);
    const f = fund(it, x);
    if (f && f.left === 0) B -= +it.amount || 0;
  }
  return (memo[mkKey] = r2(Math.max(0, B)));
}

export function planned(S, e, k, memo = {}) {
  const a = +e.amount || 0;
  switch (e.freq) {
    case 'twice_monthly':
    case 'biweekly':
    case 'weekly':
      return r2(a * expDates(e, k).length);
    case 'every_n_months': {
      if (e.fundBal != null) {
        const f = fund(e, k);
        const B = fundStart(S, e, k, memo);
        if (f && B != null) return r2(Math.max(0, f.total - B) / (f.left + 1));
      }
      return r2(a / Math.max(1, Math.round(+e.term) || 1));
    }
  }
  return r2(a);
}

export const isAhead = (e) => !!e.ahead && e.freq === 'monthly';

export function items(S, k, memo = {}) {
  const m = getMonth(S, k);
  const out = [];
  for (const e of m.expenses) {
    if (isAhead(e)) out.push({ e, key: e.sid, plan: 0, act: null, covered: true, dates: expDates(e, k) });
    else out.push({ e, key: e.sid, plan: planned(S, e, k, memo), act: actv(S, e, k, memo), dates: expDates(e, k) });
  }
  const nk = addM(k, 1);
  const nm = S.months[nk];
  const src = hasData(nm) ? nm.expenses.filter(isAhead) : m.expenses.filter((e) => isAhead(e) && e.recurring);
  for (const e of src) {
    out.push({
      e,
      key: 'next:' + e.sid,
      plan: planned(S, e, nk, memo),
      act: hasData(nm) ? actv(S, e, nk, memo) : null,
      dates: expDates(e, nk),
      virtual: true,
      nk,
    });
  }
  return out;
}

export function carryIn(S, k, memo = {}) {
  if (!S.settings.rollover) return 0;
  const p = addM(k, -1);
  if (!hasData(S.months[p])) return 0;
  const ck = 'c:' + p;
  if (ck in memo) return memo[ck];
  memo[ck] = 0;
  const inc = paychecks(S, p, memo).reduce((s, x) => s + x.amount, 0);
  const spent = items(S, p, memo).reduce((s, it) => s + (it.act ?? it.plan), 0) + dailyMap(S, p, memo).loose;
  return (memo[ck] = r2(inc - spent));
}

export function paychecks(S, k, memo = {}) {
  const m = getMonth(S, k);
  const out = [];
  for (const inc of m.incomes) {
    occ(inc, k).forEach((t, i) => {
      const key = `${inc.sid}#${i + 1}`;
      const o = m.over[key];
      out.push({ key, inc, t, n: i + 1, base: +inc.amount || 0, amount: o != null ? +o : (+inc.amount || 0), over: o != null });
    });
  }
  out.sort((a, b) => a.t - b.t);
  const c = carryIn(S, k, memo);
  if (Math.abs(c) > 0.004) {
    out.unshift({
      key: 'carry',
      carry: true,
      t: null,
      amount: c,
      base: c,
      inc: {
        name: c > 0
          ? L('Left over from ', 'Sobrante de ') + kShort(addM(k, -1))
          : L('Overspent in ', 'Gasto de más en ') + kShort(addM(k, -1)),
      },
    });
  }
  return out;
}

export const pcName = (p) => (p.carry ? L('Carryover', 'Arrastre') : wDate(p.t));

export function asgOf(m, sid, keys) {
  const a = m.alloc[sid];
  if (!a) return 0;
  let s = 0;
  for (const key in a) if (keys.has(key)) s += +a[key] || 0;
  return r2(s);
}

export function lateInfo(it, T) {
  if (it.virtual || it.covered) return null;
  const d = it.dates.filter((x) => x != null);
  if (!d.length) return null;
  const al = T.m.alloc[it.key] || {};
  const pcs = T.pcs.filter((p) => +al[p.key] > 0);
  if (!pcs.length) return null;
  const first = d[0];
  const last = d[d.length - 1];
  const early = pcs.some((p) => p.t == null || p.t <= first);
  const late = pcs.filter((p) => p.t != null && p.t > last);
  if (early && !late.length) return null;
  const bad = late.length ? late[0] : pcs.find((p) => p.t > first);
  const hasEarlier = T.pcs.some((p) => p.amount > 0 && (p.t == null || p.t <= first));
  return { due: late.length ? last : first, pc: bad, hasEarlier };
}

export function totals(S, k, memo = {}) {
  const m = getMonth(S, k);
  const pcs = paychecks(S, k, memo);
  const keys = new Set(pcs.map((p) => p.key));
  const income = r2(pcs.reduce((s, p) => s + p.amount, 0));
  let plan = 0;
  let act = 0;
  let nAct = 0;
  let assigned = 0;
  const byCat = {};
  const used = {};
  const its = items(S, k, memo);
  for (const p of pcs) used[p.key] = 0;
  for (const it of its) {
    const p = it.plan;
    const a = it.act;
    plan += p;
    if (a != null) { act += a; nAct++; }
    assigned += asgOf(m, it.key, keys);
    const c = byCat[it.e.cat] || (byCat[it.e.cat] = { plan: 0, act: 0, n: 0 });
    c.plan += p;
    if (a != null) c.act += a;
    c.n++;
    const al = m.alloc[it.key];
    if (al) for (const key in al) if (key in used) used[key] += +al[key] || 0;
  }
  for (const key in used) used[key] = r2(used[key]);
  const D = dailyMap(S, k, memo);
  const T = {
    m, pcs, keys, its, D, loose: D.loose, income,
    plan: r2(plan), act: r2(act), nAct, assigned: r2(assigned),
    left: r2(income - plan), unassigned: r2(plan - assigned), byCat, used,
  };
  T.late = its.map((it) => ({ it, l: lateInfo(it, T) })).filter((x) => x.l);
  return T;
}

export function monthlyAvg(e) {
  const a = +e.amount || 0;
  switch (e.freq) {
    case 'twice_monthly': return a * 2;
    case 'biweekly': return (a * 26) / 12;
    case 'weekly': return (a * 52) / 12;
    case 'every_n_months': return a / Math.max(1, +e.term || 1);
  }
  return a;
}

export function debtStart(S, e, k, memo = {}) {
  let B = +e.debtBal || 0;
  const r = (+e.debtApr || 0) / 1200;
  const as = e.debtAsOf || k;
  if (k <= as) return r2(B);
  let g = 0;
  for (let x = as; x < k && g++ < 600; x = addM(x, 1)) {
    const it = S.months[x]?.expenses.find((i) => i.sid === e.sid);
    const pay = it ? (actv(S, it, x, memo) ?? planned(S, it, x, memo)) : monthlyAvg(e);
    B = Math.max(0, B * (1 + r) - pay);
  }
  return r2(B);
}

export function payoff(B, apr, P) {
  const r = (+apr || 0) / 1200;
  if (B <= 0.005) return { n: 0, int: 0 };
  if (P <= B * r + 0.005) return null;
  let n = 0;
  let int = 0;
  while (B > 0.005 && n < 1200) {
    const i = B * r;
    int += i;
    B = B + i - P;
    n++;
  }
  return { n, int: r2(int) };
}

/* Portfolio-level debt payoff simulator (Avalanche = highest APR, Snowball = lowest balance, none = minimums only) */
export function debtPlan(debts, strategy = 'avalanche', extraMonthly = 0) {
  const extra = Math.max(0, +extraMonthly || 0);
  const state = debts
    .filter((d) => (+d.balance || 0) > 0.005)
    .map((d) => ({
      sid: d.sid,
      name: d.name,
      bal: +d.balance || 0,
      apr: +d.apr || 0,
      minPay: Math.max(0, +d.minPay || 0),
      paidMonth: null,
      intPaid: 0,
    }));

  if (!state.length) return { months: 0, interest: 0, order: [], stalled: false };

  const orderBy = (arr) => {
    const active = arr.filter((d) => d.bal > 0.005);
    if (strategy === 'snowball') {
      active.sort((a, b) => a.bal - b.bal || b.apr - a.apr);
    } else {
      active.sort((a, b) => b.apr - a.apr || a.bal - b.bal);
    }
    return active;
  };

  let months = 0;
  let totalInt = 0;
  let stalled = false;
  const maxMonths = 600;

  while (state.some((d) => d.bal > 0.005) && months < maxMonths) {
    months++;
    let totalInterestThisMonth = 0;
    let totalPaidThisMonth = 0;
    let freedPool = strategy === 'none' ? 0 : extra;

    // 1. Accrue monthly interest
    for (const d of state) {
      if (d.bal <= 0.005) {
        if (strategy !== 'none') freedPool += d.minPay;
        continue;
      }
      const interest = d.bal * (d.apr / 1200);
      d.bal += interest;
      d.intPaid += interest;
      totalInt += interest;
      totalInterestThisMonth += interest;
    }

    // 2. Pay minimums on all active debts; unused minimum spills into pool when rolling over
    for (const d of state) {
      if (d.bal <= 0.005) continue;
      const pay = Math.min(d.bal, d.minPay);
      d.bal -= pay;
      totalPaidThisMonth += pay;
      if (strategy !== 'none' && d.minPay > pay + 0.005) {
        freedPool += d.minPay - pay;
      }
      if (d.bal <= 0.005) {
        d.bal = 0;
        if (d.paidMonth == null) d.paidMonth = months;
      }
    }

    // 3. Apply extra + rolled-over payments in strategy order
    if (strategy !== 'none' && freedPool > 0.005) {
      for (const d of orderBy(state)) {
        if (freedPool <= 0.005) break;
        const pay = Math.min(d.bal, freedPool);
        d.bal -= pay;
        freedPool -= pay;
        totalPaidThisMonth += pay;
        if (d.bal <= 0.005) {
          d.bal = 0;
          if (d.paidMonth == null) d.paidMonth = months;
        }
      }
    }

    if (totalPaidThisMonth <= totalInterestThisMonth + 0.005 && state.some((d) => d.bal > 0.005)) {
      stalled = true;
      break;
    }
  }

  if (state.some((d) => d.bal > 0.005)) stalled = true;
  const order = [...state].sort((a, b) => (a.paidMonth ?? 9999) - (b.paidMonth ?? 9999));
  return {
    months: stalled ? null : months,
    interest: r2(totalInt),
    order: order.map((d) => ({ sid: d.sid, name: d.name, apr: d.apr, paidMonth: d.paidMonth, intPaid: r2(d.intPaid) })),
    stalled,
  };
}

/* Fixed: respects e.goalAsOf so updating goalSaved in a later month never double-counts prior months */
export function goalProgress(S, e, k, memo = {}) {
  let s = +e.goalSaved || 0;
  const as = e.goalAsOf || null;
  const months = Object.keys(S.months)
    .filter((x) => x <= k && (!as || x >= as))
    .sort();
  for (const x of months) {
    const it = S.months[x].expenses.find((i) => i.sid === e.sid);
    if (it) s += actv(S, it, x, memo) ?? planned(S, it, x, memo);
  }
  return r2(s);
}

export function suggestCore(S, k, memo = {}) {
  const m = ensureMonth(S, k);
  const T = totals(S, k, memo);
  const pcs = T.pcs.filter((p) => p.amount > 0);
  const rem = {};
  pcs.forEach((p) => (rem[p.key] = r2(p.amount - T.used[p.key])));
  const units = [];
  for (const it of T.its) {
    const p = it.plan;
    const g = asgOf(m, it.key, T.keys);
    if (p - g < 0.005) continue;
    const dates = it.virtual ? [null] : it.dates;
    if (g === 0 && dates.length > 1 && dates.every((d) => d != null)) {
      dates.forEach((d) => units.push({ e: { sid: it.key }, need: +it.e.amount || 0, due: d }));
    } else {
      units.push({
        e: { sid: it.key },
        need: r2(p - g),
        due: it.virtual ? Infinity : (dates.filter((d) => d != null).pop() ?? null),
        virt: it.virtual,
      });
    }
  }
  units.sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity));
  let n = 0;
  const add = (e, p, v) => {
    v = r2(v);
    if (v <= 0) return;
    const a = m.alloc[e.sid] || (m.alloc[e.sid] = {});
    a[p.key] = r2((+a[p.key] || 0) + v);
    rem[p.key] = r2(rem[p.key] - v);
  };
  for (const u of units) {
    let need = u.need;
    let order;
    if (u.due == null) {
      order = [...pcs].sort((a, b) => rem[b.key] - rem[a.key]);
    } else {
      const before = pcs.filter((p) => p.t == null || p.t <= u.due).reverse();
      const after = pcs.filter((p) => p.t != null && p.t > u.due);
      order = [...before, ...after];
    }
    const one = order.find((p) => rem[p.key] >= need - 0.004);
    if (one) { add(u.e, one, need); n++; continue; }
    for (const p of order) {
      const take = Math.min(rem[p.key], need);
      if (take > 0.004) { add(u.e, p, take); need = r2(need - take); }
      if (need < 0.005) break;
    }
    n++;
  }
  return n;
}

export function cfStart(S, k, memo = {}, cfMemo = {}) {
  const m = getMonth(S, k);
  if (m.startBal != null) return { v: +m.startBal, est: false };
  if (k in cfMemo) return cfMemo[k];
  cfMemo[k] = null;
  const p = addM(k, -1);
  if (hasData(S.months[p])) {
    const s = cfStart(S, p, memo, cfMemo);
    if (s) return (cfMemo[k] = { v: cashflow(S, p, s.v, memo).end, est: true, from: p });
  }
  return (cfMemo[k] = null);
}

export function cashflow(S, k, start, memo = {}) {
  const T = totals(S, k, memo);
  const m = T.m;
  const [y, mo] = kp(k);
  const first = Date.UTC(y, mo, 1);
  const n = dim(y, mo);
  const last = Date.UTC(y, mo, n);
  const ev = [];
  let reserved = 0;
  const lang = S.settings?.lang || 'en';
  const inM = (t) => (t != null && t >= first && t <= last ? t : first);

  for (const p of T.pcs) if (!p.carry && p.amount) ev.push({ t: p.t, name: p.inc.name, amt: p.amount, kind: 'in' });

  const onPcs = (it, total, label) => {
    const al = m.alloc[it.key] || {};
    let used = 0;
    for (const p of T.pcs) {
      const v = +al[p.key] || 0;
      if (v > 0 && used < total - 0.004) {
        const x = r2(Math.min(v, total - used));
        ev.push({ t: p.t ?? first, name: label, amt: -x, kind: 'out' });
        used += x;
      }
    }
    const rest = r2(total - used);
    if (rest > 0.004) ev.push({ t: first, name: label, amt: -rest, kind: 'out', loose: true });
  };

  for (const x of m.daily || []) {
    const dc = dcOf(S, x.cat);
    const a = signedAmt(x);
    ev.push({ t: inM(pd(x.date)), name: `${dc.emoji} ${x.note || dcName(dc, lang)}`, amt: r2(-a), kind: a < 0 ? 'in' : 'out' });
  }

  for (const it of T.its) {
    const e = it.e;
    if (it.virtual) { reserved += it.plan; continue; }
    if (e.freq === 'every_n_months') {
      if (it.plan > 0) onPcs(it, it.plan, L('To fund: {name}', 'Al fondo: {name}', { name: e.name }));
      continue;
    }
    const hasLog = nEntries(S, e, k, memo);
    const amt = it.act ?? (it.covered ? planned(S, e, k, memo) : it.plan);
    if (!(amt > 0) && !hasLog) continue;
    const d = it.dates.filter((x) => x != null);
    if (hasLog) {
      for (const x of e.log || []) {
        const a = signedAmt(x);
        ev.push({ t: inM(pd(x.date)), name: e.name + (x.note ? ' · ' + x.note : ''), amt: r2(-a), kind: a < 0 ? 'in' : 'out' });
      }
      const rest = r2(it.plan - (actv(S, e, k, memo) || 0));
      if (rest > 0.004) onPcs(it, rest, L('{name} (still to spend)', '{name} (por gastar)', { name: e.name }));
      continue;
    }
    if (d.length) {
      const per = r2(amt / d.length);
      d.forEach((t) => ev.push({ t, name: e.name, amt: -per, kind: 'bill', paid: isOccurrencePaid(e, ds(t)) }));
    } else if (it.covered) {
      ev.push({ t: first, name: e.name, amt: -amt, kind: 'bill', paid: e.paid });
    } else {
      onPcs(it, amt, e.name);
    }
  }

  ev.sort((a, b) => a.t - b.t || b.amt - a.amt);
  let bal = start;
  let low = { v: start, t: first };
  const days = [];
  for (let d = 1; d <= n; d++) {
    const t = Date.UTC(y, mo, d);
    const evs = ev.filter((x) => x.t === t);
    for (const x of evs) bal = r2(bal + x.amt);
    days.push({ t, d, evs, end: bal });
    if (bal < low.v - 0.004) low = { v: bal, t };
  }
  return { days, end: r2(bal), low, reserved: r2(reserved), start, loose: ev.filter((x) => x.loose).length };
}

export function extraChecks(S, k, n) {
  const out = [];
  const incs = getMonth(S, k).incomes.filter((i) => i.recurring && (i.freq === 'biweekly' || i.freq === 'weekly'));
  for (let j = 0; j < n; j++) {
    const x = addM(k, j);
    for (const i of incs) {
      const c = occ(i, x).length;
      const norm = i.freq === 'weekly' ? 4 : 2;
      if (c > norm) out.push({ x, i, c, extra: r2((c - norm) * i.amount) });
    }
  }
  return out;
}

export function dailyStatus(S, k, now = getToday(), memo = {}) {
  const lines = dailyLines(S, k);
  const D = dailyMap(S, k, memo);
  let plan = 0;
  let spent = 0;
  for (const e of lines) {
    plan += planned(S, e, k, memo) + envelopeCarry(S, e, k, memo);
    spent += actv(S, e, k, memo) || 0;
  }
  const [y, m] = kp(k);
  const curM = mk(now.getFullYear(), now.getMonth());
  const isNow = k === curM;
  const n = dim(y, m);
  const daysLeft = isNow ? n - now.getDate() + 1 : k > curM ? n : 0;
  const left = r2(plan - spent);
  return { lines, D, plan: r2(plan), spent: r2(spent), left, daysLeft, perDay: daysLeft && left > 0 ? r2(left / daysLeft) : 0, n, isNow };
}

export function limitState(S, k, id, memo = {}) {
  const dc = dcOf(S, id);
  if (!dc || !(+dc.limit > 0)) return null;
  const sp = r2(dailyMap(S, k, memo).byCat[id]?.sum || 0);
  const lim = +dc.limit;
  const pct = (sp / lim) * 100;
  return { dc, sp, lim, pct, lvl: sp > lim + 0.004 ? 'over' : pct >= 80 ? 'warn' : 'ok' };
}

export function limitAlerts(S, k, memo = {}) {
  return S.settings.dcats
    .map((dc) => limitState(S, k, dc.id, memo))
    .filter((x) => x && x.lvl !== 'ok')
    .sort((a, b) => b.pct - a.pct);
}

/* ---------- v3.0 Financial Intelligence Engine ---------- */

/* Computes Safe-to-Spend total & per-day until next payday (using Cash Flow when startBal is known,
   or falling back gracefully to remaining Daily/Monthly budget). */
export function safeToSpend(S, k, now = getToday(), memo = {}, cfMemo = {}) {
  const curM = getCurrentMonthKey(now);
  const t0 = getTodayUTC(now);
  const [y, mo] = kp(k);
  const lastDayT = Date.UTC(y, mo, dim(y, mo));
  const isNow = k === curM;
  const refT = isNow ? t0 : Date.UTC(y, mo, 1);

  const T = totals(S, k, memo);
  const nextMonthKey = addM(k, 1);
  const futurePcs = [
    ...T.pcs.filter((p) => !p.carry && p.t != null && p.t > refT),
  ];

  // Look into next month's recurring incomes if no more paychecks remain this month
  if (!futurePcs.length) {
    const nm = S.months[nextMonthKey];
    const srcIncs = nm && nm.incomes?.length
      ? nm.incomes
      : T.m.incomes.filter((i) => i.recurring && i.freq !== 'one_time');
    for (const inc of srcIncs) {
      for (const t of occ(inc, nextMonthKey)) {
        if (t > refT) futurePcs.push({ key: `${inc.sid}#next`, inc, t, amount: +inc.amount || 0 });
      }
    }
    futurePcs.sort((a, b) => a.t - b.t);
  }

  const nextPay = futurePcs[0] || null;
  const horizonT = nextPay ? Math.min(nextPay.t - DAY, lastDayT) : lastDayT;
  const daysToPay = nextPay ? Math.max(1, Math.round((nextPay.t - refT) / DAY)) : Math.max(1, Math.round((lastDayT - refT) / DAY) + 1);

  const st = cfStart(S, k, memo, cfMemo);
  if (st != null) {
    const C = cashflow(S, k, st.v, memo);
    const windowDays = C.days.filter((d) => d.t >= refT && d.t <= horizonT);
    let minBal = windowDays.length
      ? Math.min(...windowDays.map((d) => d.end))
      : C.end;

    // Cross-month protection: if next payday lands in next month, also protect bills due before it
    if (nextPay && nextPay.t > lastDayT) {
      if (hasData(S.months[nextMonthKey])) {
        const Cnext = cashflow(S, nextMonthKey, C.end, memo);
        for (const d of Cnext.days) {
          if (d.t < nextPay.t) minBal = Math.min(minBal, d.end);
        }
      } else {
        const earlyBills = [];
        for (const e of T.m.expenses || []) {
          if (!e.recurring || e.freq === 'one_time' || e.freq === 'every_n_months') continue;
          const dts = expDates(e, nextMonthKey).filter((t) => t != null && t < nextPay.t);
          if (!dts.length) continue;
          const per = ['twice_monthly', 'biweekly', 'weekly'].includes(e.freq)
            ? (+e.amount || 0)
            : planned(S, e, nextMonthKey, memo) / Math.max(1, expDates(e, nextMonthKey).filter((t) => t != null).length);
          for (const t of dts) earlyBills.push({ t, amt: r2(per) });
        }
        if (earlyBills.length) {
          earlyBills.sort((a, b) => a.t - b.t);
          let bal = C.end;
          for (const b of earlyBills) {
            bal = r2(bal - b.amt);
            minBal = Math.min(minBal, bal);
          }
        }
      }
    }

    const todayBal = (C.days.find((d) => d.t === refT) || C.days[0])?.end ?? st.v;
    const safeTotal = r2(minBal);
    return {
      source: 'cashflow',
      safeTotal,
      perDay: safeTotal > 0 ? r2(safeTotal / daysToPay) : 0,
      daysToPay,
      nextPayDate: nextPay ? nextPay.t : null,
      nextPayName: nextPay ? nextPay.inc.name : null,
      todayBal: r2(todayBal),
      shortfall: safeTotal < -0.004 ? r2(-safeTotal) : 0,
      isNow,
    };
  }

  // Fallback when no checking balance is entered yet: use daily budget or unspent budget
  const dsInfo = dailyStatus(S, k, now, memo);
  const baseLeft = dsInfo.lines.length ? dsInfo.left : r2(T.income - (T.act + T.loose));
  return {
    source: dsInfo.lines.length ? 'daily' : 'budget',
    safeTotal: r2(baseLeft),
    perDay: baseLeft > 0 ? r2(baseLeft / daysToPay) : 0,
    daysToPay,
    nextPayDate: nextPay ? nextPay.t : null,
    nextPayName: nextPay ? nextPay.inc.name : null,
    todayBal: null,
    shortfall: baseLeft < -0.004 ? r2(-baseLeft) : 0,
    isNow,
  };
}

/* Analyzes a Cash Flow overdraft dip and identifies the triggering bills & actionable rescue options */
export function cashGapRescue(S, k, start, memo = {}) {
  const C = cashflow(S, k, start, memo);
  const dipDay = C.low.v < -0.004 ? C.days.find((d) => d.end < -0.004) : null;
  if (!dipDay) return null;

  const T = totals(S, k, memo);
  const deficit = r2(Math.abs(C.low.v));
  const nextPay = T.pcs.find((p) => !p.carry && p.t != null && p.t > dipDay.t) || null;

  // Match bills on or shortly before dipDay
  const culprits = [];
  for (const it of T.its) {
    if (it.virtual || it.covered) continue;
    const dts = it.dates.filter((t) => t != null && t <= dipDay.t && t >= dipDay.t - 3 * DAY);
    if (dts.length && !it.e.paid) {
      culprits.push({
        sid: it.e.sid,
        key: it.key,
        name: it.e.name,
        amt: r2(it.act ?? it.plan),
        due: dts[dts.length - 1],
        canAhead: it.e.freq === 'monthly' && !T.pcs.some((p) => !p.carry && p.t != null && p.t <= dts[0]),
      });
    }
  }
  culprits.sort((a, b) => b.amt - a.amt);

  return {
    dipDate: dipDay.t,
    lowDate: C.low.t,
    deficit,
    nextPay,
    culprits: culprits.slice(0, 3),
  };
}

/* Calculates days since most recent daily spending log (for Guilt-Free Catch-Up prompt) */
export function daysSinceLastDaily(S, now = getToday()) {
  const t0 = getTodayUTC(now);
  let latest = null;
  for (const m of Object.values(S.months || {})) {
    for (const x of m.daily || []) {
      const t = pd(x.date);
      if (t != null && t <= t0 && (latest == null || t > latest)) latest = t;
    }
  }
  if (latest == null) return null;
  return Math.max(0, Math.round((t0 - latest) / DAY));
}

/* Back-calculates the 1st-of-month startBal so that projected checking balance TODAY equals `currentBal` */
export function calcStartBalFromToday(S, k, currentBal, now = getToday(), memo = {}) {
  const C0 = cashflow(S, k, 0, memo);
  const t0 = getTodayUTC(now);
  const todayDay = C0.days.find((d) => d.t === t0) || C0.days[C0.days.length - 1];
  const deltaToToday = todayDay ? todayDay.end : 0;
  return r2((+currentBal || 0) - deltaToToday);
}

/* 50/30/20 Needs vs. Wants vs. Savings/Debt bucket helper */
export function catBucket(S, catName) {
  const custom = S.settings?.catBuckets?.[catName];
  if (custom === 'need' || custom === 'want' || custom === 'save') return custom;
  return DEFAULT_BUCKETS[catName] || 'want';
}

export function needsWantsSplit(S, ks, memo = {}) {
  const months = Array.isArray(ks) ? ks : [ks];
  let need = 0;
  let want = 0;
  let save = 0;
  let income = 0;

  for (const k of months) {
    const T = totals(S, k, memo);
    income += T.income;
    for (const it of T.its) {
      const v = it.act ?? it.plan;
      if (Math.abs(v) < 0.004) continue;
      const b = catBucket(S, it.e.cat);
      if (b === 'need') need += v;
      else if (b === 'save') save += v;
      else want += v;
    }
    // Attribute unbudgeted (loose) daily entries by daily category bucket (refunds reduce net spend)
    const m = T.m;
    for (const x of m.daily || []) {
      if (linkSid(S, k, x.cat)) continue;
      const v = signedAmt(x);
      if (Math.abs(v) < 0.004) continue;
      const b = DCAT_BUCKETS[x.cat] || 'want';
      if (b === 'need') need += v;
      else want += v;
    }
  }

  need = r2(Math.max(0, need));
  want = r2(Math.max(0, want));
  save = r2(Math.max(0, save));
  const total = r2(need + want + save);
  const base = total > 0 ? total : 1;
  return {
    need,
    want,
    save,
    total,
    income: r2(income),
    pctNeed: total > 0 ? Math.round((need / base) * 100) : 0,
    pctWant: total > 0 ? Math.round((want / base) * 100) : 0,
    pctSave: total > 0 ? Math.round((save / base) * 100) : 0,
  };
}

/* Subscription & Recurring Renewal Radar: finds subscriptions & multi-month renewals with annualized cost */
export function subscriptionRadar(S, k, now = getToday(), memo = {}) {
  const m = getMonth(S, k);
  const t0 = getTodayUTC(now);
  const rows = [];

  for (const e of m.expenses || []) {
    const isSub = e.cat === 'Subscriptions'
      || (e.tags || []).includes('Subscriptions')
      || e.freq === 'every_n_months';
    if (!isSub) continue;

    const monthly = r2(monthlyAvg(e));
    const annual = r2(monthly * 12);
    let nextDate = null;
    if (e.freq === 'every_n_months') {
      const f = fund(e, k);
      nextDate = f ? f.due : null;
    } else {
      const dts = expDates(e, k).filter((t) => t != null);
      nextDate = dts.find((t) => t >= t0) ?? dts[0] ?? null;
    }
    const daysAway = nextDate != null ? Math.round((nextDate - t0) / DAY) : null;
    const renewingSoon = e.freq === 'every_n_months' && daysAway != null && daysAway >= 0 && daysAway <= 45;

    rows.push({
      sid: e.sid,
      name: e.name,
      cat: e.cat,
      freq: e.freq,
      term: e.term || null,
      perBill: r2(+e.amount || 0),
      monthly,
      annual,
      nextDate,
      daysAway,
      renewingSoon,
    });
  }

  rows.sort((a, b) => (b.renewingSoon - a.renewingSoon) || (b.annual - a.annual));
  return {
    items: rows,
    monthlyTotal: r2(rows.reduce((s, r) => s + r.monthly, 0)),
    annualTotal: r2(rows.reduce((s, r) => s + r.annual, 0)),
    upcomingCount: rows.filter((r) => r.renewingSoon).length,
  };
}

/* Multi-Account & Net Worth summary (with Credit Card Float detection & Loan/Debt accounts) */
export function netWorthSummary(S, k = null, memo = {}) {
  const accounts = S.settings?.accounts || [];
  let assets = 0;
  let liabilities = 0;
  let checking = 0;
  let savings = 0;
  let cash = 0;
  let investments = 0;
  let credit = 0;
  let loans = 0;

  for (const a of accounts) {
    const bal = r2(+a.balance || 0);
    const meta = ACCOUNT_TYPES.find((t) => t.id === a.type);
    if (meta?.liability || a.type === 'credit' || a.type === 'loan') {
      const owed = Math.abs(bal);
      liabilities += owed;
      if (a.type === 'credit') credit += owed;
      else loans += owed;
    } else {
      assets += bal;
      if (a.type === 'checking') checking += bal;
      else if (a.type === 'savings') savings += bal;
      else if (a.type === 'cash') cash += bal;
      else if (a.type === 'investment') investments += bal;
    }
  }

  // Also summarize tracked debts from Forecast -> Debts (exposed separately to avoid double-counting)
  let trackedDebts = 0;
  if (k) {
    const m = getMonth(S, k);
    for (const e of m.expenses || []) {
      if (e.debtBal != null) trackedDebts += debtStart(S, e, k, memo);
    }
  }

  const liquidCash = r2(checking + cash);
  const creditFloatRisk = credit > 0.005 && credit > liquidCash + 0.005;

  return {
    accounts,
    assets: r2(assets),
    liabilities: r2(liabilities),
    net: r2(assets - liabilities),
    checking: r2(checking),
    savings: r2(savings),
    cash: r2(cash),
    investments: r2(investments),
    credit: r2(credit),
    loans: r2(loans),
    liquidCash,
    creditFloatRisk,
    trackedDebts: r2(trackedDebts),
    netWithTrackedDebts: r2(assets - liabilities - trackedDebts),
  };
}

export function snapshotNetWorth(S, k = getCurrentMonthKey()) {
  const sum = netWorthSummary(S);
  if (!sum.accounts.length) return;
  S.settings.netWorthHistory = S.settings.netWorthHistory || {};
  S.settings.netWorthHistory[k] = {
    assets: sum.assets,
    liabilities: sum.liabilities,
    net: sum.net,
    at: Date.now(),
  };
}

/* Daily logging streak: consecutive days (ending today, or yesterday if nothing is logged yet today)
   with at least one Daily entry. Returns { days, today } where today says whether today is already logged. */
export function loggingStreak(S, now = getToday()) {
  const logged = new Set();
  for (const m of Object.values(S.months || {})) for (const x of m.daily || []) if (x && x.date) logged.add(x.date);
  const t0 = getTodayUTC(now);
  const today = logged.has(ds(t0));
  let t = today ? t0 : t0 - DAY;
  let days = 0;
  while (logged.has(ds(t))) { days++; t -= DAY; }
  return { days, today };
}

/* ---------- v3.4 Pure Intelligence Helpers ---------- */

/* Current-month time pace (percentage of month elapsed) for Spending Pace markers on progress bars */
export function monthPace(k, now = getToday()) {
  if (k !== getCurrentMonthKey(now)) return null;
  const [y, m] = kp(k);
  const totalDays = dim(y, m);
  const day = Math.min(totalDays, Math.max(1, now.getDate()));
  return { day, totalDays, pct: Math.round((day / totalDays) * 100), isNow: true };
}

/* Aggregates past Daily notes into ranked merchant suggestions for instant autocomplete & auto-categorization */
export function suggestMerchants(S, limit = 30) {
  const map = new Map();
  for (const m of Object.values(S?.months || {})) {
    for (const x of m.daily || []) {
      const note = String(x?.note || '').trim();
      if (note.length < 2) continue;
      const key = note.toLowerCase();
      let rec = map.get(key);
      if (!rec) {
        rec = { note, count: 0, lastDate: '', lastAmt: 0, cats: {} };
        map.set(key, rec);
      }
      rec.count++;
      if (!x.refund && (+x.amt || 0) > 0 && (!rec.lastDate || (x.date || '') >= rec.lastDate)) {
        rec.lastDate = x.date || '';
        rec.lastAmt = r2(x.amt);
        rec.note = note;
      }
      if (x.cat) rec.cats[x.cat] = (rec.cats[x.cat] || 0) + 1;
    }
  }
  const out = [...map.values()].map((r) => {
    const topCat = Object.entries(r.cats).sort((a, b) => b[1] - a[1])[0]?.[0] || 'other';
    return { note: r.note, cat: topCat, amt: r.lastAmt, count: r.count, lastDate: r.lastDate };
  });
  out.sort((a, b) => b.count - a.count || b.lastDate.localeCompare(a.lastDate));
  return out.slice(0, limit);
}

/* Builds normalized 3-column flow data (Income sources -> Budget -> Categories & Leftover) for the SVG Sankey chart */
export function sankeyData(S, ks, memo = {}) {
  const months = Array.isArray(ks) ? ks : [ks];
  const incMap = new Map();
  const catMap = new Map();
  let totalIncome = 0;
  let totalSpent = 0;

  for (const k of months) {
    const T = totals(S, k, memo);
    for (const p of T.pcs) {
      if (!(p.amount > 0)) continue;
      const name = p.carry ? L('Carryover', 'Arrastre') : (p.inc?.name || L('Income', 'Ingreso'));
      const key = p.carry ? '__carry' : (p.inc?.sid || name);
      const cur = incMap.get(key) || { id: key, label: name, value: 0, color: '#0b5d63' };
      cur.value = r2(cur.value + p.amount);
      incMap.set(key, cur);
      totalIncome = r2(totalIncome + p.amount);
    }
    for (const it of T.its) {
      const v = it.act ?? it.plan;
      if (!(v > 0.004)) continue;
      const c = it.e.cat;
      const cur = catMap.get(c) || { id: c, cat: c, label: c, value: 0, color: catColor(S, c) };
      cur.value = r2(cur.value + v);
      catMap.set(c, cur);
      totalSpent = r2(totalSpent + v);
    }
    if (T.loose > 0.004) {
      const cur = catMap.get('__daily') || { id: '__daily', cat: '__daily', label: L('Unbudgeted daily', 'Diario sin partida'), value: 0, color: '#7d8790' };
      cur.value = r2(cur.value + T.loose);
      catMap.set('__daily', cur);
      totalSpent = r2(totalSpent + T.loose);
    }
  }

  const sources = [...incMap.values()].filter((x) => x.value > 0.004).sort((a, b) => b.value - a.value);
  const targets = [...catMap.values()].filter((x) => x.value > 0.004).sort((a, b) => b.value - a.value);
  const surplus = r2(totalIncome - totalSpent);

  if (surplus > 0.004) {
    targets.push({ id: '__leftover', cat: null, label: L('Unspent / Surplus', 'Sobrante'), value: surplus, color: '#2f8f83', isSurplus: true });
  } else if (surplus < -0.004) {
    sources.push({ id: '__deficit', label: L('Over income / Savings', 'Sobre ingresos'), value: r2(-surplus), color: '#a3242f', isDeficit: true });
  }

  const totalFlow = r2(Math.max(totalIncome, totalSpent));
  return { sources, targets, totalIncome, totalSpent, surplus, totalFlow };
}

/* Per-line envelope rollover: accumulates unspent (planned - actual, clamped >= 0) across prior consecutive months with rollover enabled */
export function envelopeCarry(S, e, k, memo = {}) {
  if (!e || !e.rollover || !e.sid || e.freq === 'every_n_months') return 0;
  const mkKey = `env:${e.sid}:${k}`;
  if (mkKey in memo) return memo[mkKey];
  const prevKeys = Object.keys(S?.months || {}).filter((x) => x < k).sort();
  let carry = 0;
  for (const pk of prevKeys) {
    const pe = S.months[pk]?.expenses?.find((x) => x.sid === e.sid);
    if (!pe || !pe.rollover) {
      carry = 0;
      continue;
    }
    const pl = planned(S, pe, pk, memo);
    const ac = actv(S, pe, pk, memo) ?? 0;
    carry = r2(Math.max(0, carry + pl - ac));
  }
  return (memo[mkKey] = carry);
}

/* 3-month average actual spending for an expense line (prior months strictly before k) */
export function avgActualForExpense(S, e, k, monthsBack = 3, memo = {}) {
  if (!e) return null;
  const vals = [];
  for (let i = 1; i <= monthsBack; i++) {
    const pk = addM(k, -i);
    const pm = S?.months?.[pk];
    if (!pm || !hasData(pm)) continue;
    const match = (pm.expenses || []).find((x) => x.sid === e.sid)
      || (pm.expenses || []).find((x) => x.name?.toLowerCase() === e.name?.toLowerCase() && x.cat === e.cat);
    if (!match) continue;
    const ac = actv(S, match, pk, memo);
    if (ac != null && ac > 0.004) vals.push(ac);
  }
  if (!vals.length) return null;
  const avg = r2(vals.reduce((s, v) => s + v, 0) / vals.length);
  return { avg, count: vals.length };
}

/* Category-level comparison of current month actuals vs. average of up to 3 prior months with data */
export function catAvgCompare(S, k, monthsBack = 3, memo = {}) {
  const priorKeys = [];
  for (let i = 1; i <= monthsBack * 2 && priorKeys.length < monthsBack; i++) {
    const pk = addM(k, -i);
    const pm = S?.months?.[pk];
    if (pm && (hasData(pm) || (pm.daily && pm.daily.length))) priorKeys.push(pk);
  }
  if (!priorKeys.length) return { monthsUsed: 0, rows: [] };
  const curT = totals(S, k, memo);
  const priorT = priorKeys.map((pk) => totals(S, pk, memo));
  const cats = new Set([
    ...Object.keys(curT.byCat),
    ...priorT.flatMap((t) => Object.keys(t.byCat)),
  ]);
  const rows = [];
  for (const c of cats) {
    const current = r2(curT.byCat[c]?.act || 0);
    const histVals = priorT.map((t) => r2(t.byCat[c]?.act || 0));
    const avg = r2(histVals.reduce((s, v) => s + v, 0) / priorKeys.length);
    if (current < 0.005 && avg < 0.005) continue;
    const delta = r2(current - avg);
    const pct = avg > 0.005 ? Math.round((delta / avg) * 100) : (current > 0 ? 100 : 0);
    rows.push({ cat: c, current, avg, delta, pct });
  }
  rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  return { monthsUsed: priorKeys.length, rows };
}

/* Emergency fund runway: liquid cash/checking/savings divided by monthly essential ("need") burn */
export function emergencyRunway(S, k, memo = {}) {
  const nw = netWorthSummary(S, k, memo);
  const liquid = r2(nw.accounts
    .filter((a) => ['checking', 'savings', 'cash'].includes(a.type))
    .reduce((s, a) => s + Math.max(0, +a.balance || 0), 0));
  const split = needsWantsSplit(S, k, memo);
  const T = totals(S, k, memo);
  const essential = split.need > 0.005 ? split.need : (T.plan > 0.005 ? T.plan : T.act);
  const months = essential > 0.005 ? Math.round((liquid / essential) * 10) / 10 : null;
  return { liquid, essential: r2(essential), months };
}


/* Savings goals (expenses with a goal amount) with progress, monthly pace and months to go */
export const GOAL_MILESTONES = [25, 50, 75, 100];

export function savingsGoals(S, k, memo = {}) {
  const m = S.months[k];
  if (!m) return [];
  return m.expenses
    .filter((e) => +e.goalTarget > 0)
    .map((e) => {
      const target = +e.goalTarget;
      const saved = goalProgress(S, e, k, memo);
      const monthly = planned(S, e, k, memo);
      const rest = r2(target - saved);
      return {
        sid: e.sid,
        name: e.name,
        cat: e.cat,
        target,
        saved,
        pct: Math.max(0, Math.min(100, (saved / target) * 100)),
        monthly,
        monthsLeft: rest <= 0 ? 0 : monthly > 0 ? Math.ceil(rest / monthly) : null,
      };
    });
}

/* Milestones newly reached since last time: returns [{ sid, name, m }] using the highest one crossed */
export function newMilestones(goals, seen = {}) {
  const out = [];
  for (const g of goals) {
    const hit = GOAL_MILESTONES.filter((x) => g.pct >= x - 1e-9).pop() || 0;
    if (hit > (+seen[g.sid] || 0)) out.push({ sid: g.sid, name: g.name, m: hit });
  }
  return out;
}

/* Unpaid bill occurrences that are due today or overdue in month k (for the app icon badge) */
export function billsDueNow(T, now = getToday()) {
  const t0 = getTodayUTC(now);
  let n = 0;
  for (const it of T.its) {
    if (it.virtual || it.e.paid) continue;
    for (const d of it.dates) if (d != null && d <= t0 && !isOccurrencePaid(it.e, ds(d))) n++;
  }
  return n;
}

/* Weekly recap for the 7 days ending yesterday, compared with the 7 days before.
   Returns null when there is nothing to report. id identifies the week (its first day). */
export function weeklyRecap(S, now = getToday()) {
  const t0 = getTodayUTC(now);
  const start = t0 - 7 * DAY;
  const prevStart = start - 7 * DAY;
  const inRange = (d, a, b) => d >= ds(a) && d < ds(b);
  let spent = 0;
  let prev = 0;
  const days = new Set();
  const byCat = {};
  for (const m of Object.values(S.months || {})) {
    for (const x of m.daily || []) {
      if (!x || !x.date) continue;
      const amt = +x.amt || 0;
      if (inRange(x.date, start, t0)) {
        spent += amt;
        days.add(x.date);
        byCat[x.cat] = (byCat[x.cat] || 0) + amt;
      } else if (inRange(x.date, prevStart, start)) prev += amt;
    }
  }
  let billsPaid = 0;
  const keys = new Set([ds(start).slice(0, 7), ds(t0 - DAY).slice(0, 7)]);
  for (const k of keys) {
    if (!S.months[k]) continue;
    for (const it of totals(S, k, {}).its) {
      if (it.virtual) continue;
      for (const d of it.dates) if (d != null && d >= start && d < t0 && isOccurrencePaid(it.e, ds(d))) billsPaid++;
    }
  }
  if (!days.size && !billsPaid) return null;
  const top = Object.entries(byCat).sort((a, b) => b[1] - a[1])[0] || null;
  return {
    id: ds(start),
    from: start,
    to: t0 - DAY,
    spent: r2(spent),
    prev: r2(prev),
    change: prev > 0 ? Math.round(((spent - prev) / prev) * 100) : null,
    daysLogged: days.size,
    topCat: top ? top[0] : null,
    topAmt: top ? r2(top[1]) : 0,
    billsPaid,
  };
}

/* ---------- v4.3: Couples split settlement, What-If cashflow simulator, account spend & recurring quick-logs ---------- */
export function partnerSplit(S, k, mySharePct = 50, meTag = null) {
  const m = getMonth(S, k);
  const by = {};
  for (const x of m.daily || []) {
    if (!x.by) continue;
    by[x.by] = r2((by[x.by] || 0) + signedAmt(x));
  }
  const tags = Object.keys(by).filter((t) => Math.abs(by[t]) > 0.004);
  if (!tags.length) return null;
  const pct = Math.max(0, Math.min(100, +mySharePct || 50));
  const primary = meTag && (meTag in by || tags.length === 1) ? meTag : tags[0];
  const partner = tags.find((t) => t !== primary) || null;
  const mine = r2(by[primary] || 0);
  const theirs = r2(tags.filter((t) => t !== primary).reduce((s, t) => s + by[t], 0));
  const total = r2(mine + theirs);
  const myTarget = r2((total * pct) / 100);
  const diff = r2(mine - myTarget); // > 0 => partner owes primary; < 0 => primary owes partner
  return {
    primary,
    partner,
    tags,
    by,
    mine,
    theirs,
    total,
    mySharePct: pct,
    myTarget,
    owed: r2(Math.abs(diff)),
    direction: Math.abs(diff) < 0.01 ? 'even' : diff > 0 ? 'to_me' : 'to_partner',
  };
}

/* Non-mutating Cash Flow "What-If" simulator */
export function simulateCashflow(S, k, start, scenario = {}, memo = {}) {
  const base = cashflow(S, k, start, memo);
  const incD = r2(+scenario.incomeDelta || 0);
  const expD = r2(+scenario.expenseDelta || 0);
  const oneAmt = r2(Math.max(0, +scenario.oneTimeAmt || 0));
  const [y, mo] = kp(k);
  const lastDay = dim(y, mo);
  const oneDay = Math.max(1, Math.min(lastDay, Math.round(+scenario.oneTimeDay || 15)));
  const hasChange = Math.abs(incD) > 0.004 || Math.abs(expD) > 0.004 || oneAmt > 0.004;
  if (!hasChange) {
    return { base, sim: base, lowDelta: 0, endDelta: 0, hasChange: false };
  }
  const cloneS = {
    settings: S.settings,
    months: {
      ...S.months,
      [k]: JSON.parse(JSON.stringify(getMonth(S, k))),
    },
  };
  const m = cloneS.months[k];
  if (Math.abs(incD) > 0.004) {
    const firstInc = m.incomes.find((i) => +i.amount > 0);
    if (firstInc) {
      // Scale total monthly income cleanly by adding a synthetic adjustment on the 1st (or first paycheck day)
      const day = Math.min(lastDay, Math.max(1, +firstInc.day1 || (pd(firstInc.date) ? new Date(pd(firstInc.date)).getUTCDate() : 1)));
      if (incD > 0) {
        m.incomes.push({ sid: '__wf_inc', name: 'What-if income', amount: incD, freq: 'one_time', date: ds(Date.UTC(y, mo, day)), recurring: false });
      } else {
        m.daily.push({ id: '__wf_inc_cut', date: ds(Date.UTC(y, mo, day)), amt: -incD, cat: 'other', note: 'What-if income cut' });
      }
    } else if (incD > 0) {
      m.incomes.push({ sid: '__wf_inc', name: 'What-if income', amount: incD, freq: 'one_time', date: ds(Date.UTC(y, mo, 1)), recurring: false });
    } else {
      m.daily.push({ id: '__wf_inc_cut', date: ds(Date.UTC(y, mo, 1)), amt: -incD, cat: 'other', note: 'What-if income cut' });
    }
  }
  if (Math.abs(expD) > 0.004) {
    if (expD > 0) {
      m.daily.push({ id: '__wf_exp', date: ds(Date.UTC(y, mo, 1)), amt: expD, cat: 'other', note: 'What-if expense' });
    } else {
      m.daily.push({ id: '__wf_exp_save', date: ds(Date.UTC(y, mo, 1)), amt: -expD, cat: 'other', refund: true, note: 'What-if savings' });
    }
  }
  if (oneAmt > 0.004) {
    m.daily.push({ id: '__wf_once', date: ds(Date.UTC(y, mo, oneDay)), amt: oneAmt, cat: 'other', note: 'What-if one-time' });
  }
  const sim = cashflow(cloneS, k, start, {});
  return {
    base,
    sim,
    lowDelta: r2(sim.low.v - base.low.v),
    endDelta: r2(sim.end - base.end),
    hasChange: true,
  };
}

/* Current month's spending tagged per account (daily + expenses) */
export function accountSpendMap(S, k, memo = {}) {
  const out = {};
  const add = (accId, amt) => {
    if (!accId) return;
    const cur = out[accId] || (out[accId] = { sum: 0, n: 0 });
    cur.sum = r2(cur.sum + amt);
    cur.n += 1;
  };
  const m = getMonth(S, k);
  for (const x of m.daily || []) {
    if (x.acc) add(x.acc, signedAmt(x));
  }
  for (const e of m.expenses || []) {
    if (!e.acc) continue;
    const v = actv(S, e, k, memo);
    if (v != null && Math.abs(v) > 0.004) add(e.acc, v);
  }
  return out;
}

/* Scheduled recurring daily favorites that are due on or before today and not yet logged for this occurrence */
export function dueRecurringFavs(S, k, now = getToday()) {
  const favs = (S.settings?.favs || []).filter((f) => f && (f.recurFreq === 'monthly' || f.recurFreq === 'weekly') && +f.amt > 0);
  if (!favs.length) return [];
  const [y, mo] = kp(k);
  const lastDay = dim(y, mo);
  const todayStr = getTodayStr(now);
  if (todayStr.slice(0, 7) < k) return []; // future month
  const capDay = todayStr.slice(0, 7) === k ? now.getDate() : lastDay;
  const daily = getMonth(S, k).daily || [];
  const out = [];

  for (const f of favs) {
    let targetDate = null;
    if (f.recurFreq === 'monthly') {
      const d = Math.max(1, Math.min(lastDay, Math.round(+f.recurDay || 1)));
      if (d > capDay) continue;
      targetDate = ds(Date.UTC(y, mo, d));
    } else if (f.recurFreq === 'weekly') {
      const wd = Math.max(0, Math.min(6, Math.round(+f.recurDay || 0)));
      // Most recent occurrence of weekday `wd` on or before capDay in this month
      for (let d = capDay; d >= 1; d--) {
        if (new Date(Date.UTC(y, mo, d)).getUTCDay() === wd) {
          targetDate = ds(Date.UTC(y, mo, d));
          break;
        }
      }
      if (!targetDate) continue;
    }
    const already = daily.some((x) => {
      if (x.favId && x.favId === f.id && x.date === targetDate) return true;
      const sameAmt = Math.abs((+x.amt || 0) - (+f.amt || 0)) < 0.01;
      const sameCat = x.cat === f.cat;
      const sameNote = (x.note || '').trim().toLowerCase() === (f.note || f.label || '').trim().toLowerCase();
      if (f.recurFreq === 'monthly') return sameAmt && sameCat && sameNote;
      return x.date === targetDate && sameAmt && sameCat;
    });
    if (!already) out.push({ fav: f, date: targetDate });
  }
  return out;
}


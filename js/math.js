/* Pure financial math engine — zero DOM dependencies so it can be unit-tested directly in Node */
import { CAT_COL, DAY, DCAT_DEF } from './constants.js';
import { addM, addMonthsDate, dim, ds, getToday, kp, mdiff, mk, pd, r2, wDate, kShort, L } from './i18n.js';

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

export function catColor(S, c) {
  if (S.settings.catColors && S.settings.catColors[c]) return S.settings.catColors[c];
  const i = S.settings.categories.indexOf(c);
  return CAT_COL[(i < 0 ? 5 : i) % CAT_COL.length];
}

/* Safe recursive-descent arithmetic expression parser (supports +, -, *, /, parentheses, decimals).
   Returns { ok: true, value, isExpr } or { ok: false, value: null, isExpr } */
export function evalAmountExpr(raw) {
  const str = String(raw ?? '').trim().replace(/[$€\s]/g, '');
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

export const logSum = (e) => r2((e.log || []).reduce((s, x) => s + (+x.amt || 0), 0));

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
    const a = +x.amt || 0;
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
    d.cats[x.cat] = (d.cats[x.cat] || 0) + a;
    d.items.push(x);
  }
  for (const v of Object.values(o.bySid)) v.sum = r2(v.sum);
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
    ev.push({ t: inM(pd(x.date)), name: `${dc.emoji} ${x.note || dcName(dc, lang)}`, amt: -(+x.amt || 0), kind: 'out' });
  }

  for (const it of T.its) {
    const e = it.e;
    if (it.virtual) { reserved += it.plan; continue; }
    if (e.freq === 'every_n_months') {
      if (it.plan > 0) onPcs(it, it.plan, L('To fund: {name}', 'Al fondo: {name}', { name: e.name }));
      continue;
    }
    const amt = it.act ?? (it.covered ? planned(S, e, k, memo) : it.plan);
    if (!(amt > 0)) continue;
    const d = it.dates.filter((x) => x != null);
    if (nEntries(S, e, k, memo)) {
      for (const x of e.log || []) ev.push({ t: inM(pd(x.date)), name: e.name + (x.note ? ' · ' + x.note : ''), amt: -x.amt, kind: 'out' });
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
    plan += planned(S, e, k, memo);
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

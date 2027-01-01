/* Pure Smart Partner Merge engine for zero-server couples / multi-device backup merging */
import { r2 } from './i18n.js';

const clone = (x) => JSON.parse(JSON.stringify(x));

function dailySig(x) {
  return `${x.date || ''}|${x.refund ? 'R' : 'E'}|${r2(x.amt)}|${x.cat || ''}|${(x.note || '').trim().toLowerCase()}`;
}

function mergeLogs(a = [], b = []) {
  const byId = new Map();
  for (const x of a) if (x && x.id) byId.set(x.id, clone(x));
  for (const x of b) {
    if (!x || !x.id) continue;
    if (!byId.has(x.id)) byId.set(x.id, clone(x));
  }
  return [...byId.values()].sort((x, y) => (x.date || '').localeCompare(y.date || ''));
}

export function mergeMonth(localM, incM, stats = { dailyAdded: 0, expensesAdded: 0, incomesAdded: 0 }) {
  const out = clone(localM);
  const incNewer = (+incM._t || 0) > (+localM._t || 0);
  out._t = Math.max(+localM._t || 0, +incM._t || 0, Date.now());

  // 1. Merge daily expenses non-destructively (union by id + FITID + near-duplicate signature guard)
  out.daily = Array.isArray(out.daily) ? out.daily : [];
  const dailyIds = new Set(out.daily.map((x) => x.id));
  const dailyFitids = new Set(out.daily.map((x) => x.fitid).filter(Boolean));
  const dailySigs = new Set(out.daily.map(dailySig));
  for (const x of incM.daily || []) {
    if (!x) continue;
    if (dailyIds.has(x.id)) {
      if (incNewer) {
        const idx = out.daily.findIndex((d) => d.id === x.id);
        if (idx >= 0) out.daily[idx] = clone(x);
      }
      continue;
    }
    if (x.fitid && dailyFitids.has(x.fitid)) continue;
    const sig = dailySig(x);
    if (dailySigs.has(sig)) continue;
    out.daily.push(clone(x));
    dailyIds.add(x.id);
    if (x.fitid) dailyFitids.add(x.fitid);
    dailySigs.add(sig);
    stats.dailyAdded++;
  }
  out.daily.sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  // 2. Merge incomes by sid
  out.incomes = Array.isArray(out.incomes) ? out.incomes : [];
  const incBySid = new Map(out.incomes.map((i) => [i.sid, i]));
  for (const i of incM.incomes || []) {
    if (!i || !i.sid) continue;
    if (!incBySid.has(i.sid)) {
      const copy = clone(i);
      out.incomes.push(copy);
      incBySid.set(copy.sid, copy);
      stats.incomesAdded++;
    } else if (incNewer) {
      Object.assign(incBySid.get(i.sid), clone(i));
    }
  }

  // 3. Merge expenses by sid (preserve logs, paidDates, receipts, and newer metadata)
  out.expenses = Array.isArray(out.expenses) ? out.expenses : [];
  const expBySid = new Map(out.expenses.map((e) => [e.sid, e]));
  for (const e of incM.expenses || []) {
    if (!e || !e.sid) continue;
    if (!expBySid.has(e.sid)) {
      const copy = clone(e);
      out.expenses.push(copy);
      expBySid.set(copy.sid, copy);
      stats.expensesAdded++;
    } else {
      const cur = expBySid.get(e.sid);
      const mergedLogs = mergeLogs(cur.log, e.log);
      const mergedPaidDates = [...new Set([...(cur.paidDates || []), ...(e.paidDates || [])])].sort();
      const mergedRc = [...new Set([...(cur.rc || []), ...(e.rc || [])])].slice(0, 3);
      const mergedPaid = !!(cur.paid || e.paid);
      if (incNewer) {
        Object.assign(cur, clone(e));
      } else if (cur.actual == null && e.actual != null) {
        cur.actual = e.actual;
      }
      cur.log = mergedLogs;
      cur.paid = mergedPaid;
      if (mergedPaidDates.length) cur.paidDates = mergedPaidDates;
      if (mergedRc.length) cur.rc = mergedRc;
    }
  }

  // 4. Merge alloc, over, startBal
  out.alloc = out.alloc || {};
  for (const [sid, map] of Object.entries(incM.alloc || {})) {
    if (!out.alloc[sid] || incNewer) out.alloc[sid] = clone(map);
  }
  out.over = out.over || {};
  for (const [k, v] of Object.entries(incM.over || {})) {
    if (!(k in out.over) || incNewer) out.over[k] = v;
  }
  if (out.startBal == null && incM.startBal != null) out.startBal = incM.startBal;
  else if (incNewer && incM.startBal != null) out.startBal = incM.startBal;

  return out;
}

/* Losslessly merges shared budget settings (categories, daily categories, favorites, accounts, merchant rules, FX rates, Net Worth history) */
export function mergeSharedSettings(localSt = {}, remoteSt = {}, stats = null) {
  localSt.categories = Array.isArray(localSt.categories) ? localSt.categories : [];
  for (const c of remoteSt.categories || []) {
    if (c && !localSt.categories.includes(c)) localSt.categories.push(c);
  }
  localSt.catColors = { ...(remoteSt.catColors || {}), ...(localSt.catColors || {}) };
  localSt.catBuckets = { ...(remoteSt.catBuckets || {}), ...(localSt.catBuckets || {}) };

  localSt.dcats = Array.isArray(localSt.dcats) ? localSt.dcats : [];
  for (const dc of remoteSt.dcats || []) {
    if (dc && dc.id && !localSt.dcats.some((x) => x.id === dc.id)) {
      localSt.dcats.push(clone(dc));
    }
  }

  localSt.favs = Array.isArray(localSt.favs) ? localSt.favs : [];
  for (const f of remoteSt.favs || []) {
    if (!f) continue;
    const exists = localSt.favs.some(
      (v) => v.cat === f.cat && Math.abs((+v.amt || 0) - (+f.amt || 0)) < 0.005 && (v.note || '') === (f.note || '')
    );
    if (!exists && localSt.favs.length < 12) localSt.favs.push(clone(f));
  }

  localSt.accounts = Array.isArray(localSt.accounts) ? localSt.accounts : [];
  const accMap = new Map(localSt.accounts.map((a) => [a.id, a]));
  for (const a of remoteSt.accounts || []) {
    if (!a || !a.id) continue;
    const cur = accMap.get(a.id);
    if (!cur) {
      const copy = clone(a);
      localSt.accounts.push(copy);
      accMap.set(copy.id, copy);
      if (stats) stats.accountsMerged++;
    } else if ((+a.updatedAt || 0) > (+cur.updatedAt || 0)) {
      Object.assign(cur, clone(a));
      if (stats) stats.accountsMerged++;
    }
  }

  localSt.merchantRules = Array.isArray(localSt.merchantRules) ? localSt.merchantRules : [];
  const seenMatches = new Set(localSt.merchantRules.map((r) => String(r?.match || '').trim().toLowerCase()));
  for (const r of remoteSt.merchantRules || []) {
    const key = String(r?.match || '').trim().toLowerCase();
    if (key && r.cat && !seenMatches.has(key)) {
      localSt.merchantRules.push(clone(r));
      seenMatches.add(key);
    }
  }

  localSt.fxRates = { ...(remoteSt.fxRates || {}), ...(localSt.fxRates || {}) };

  localSt.netWorthHistory = localSt.netWorthHistory && typeof localSt.netWorthHistory === 'object' ? localSt.netWorthHistory : {};
  for (const [k, snap] of Object.entries(remoteSt.netWorthHistory || {})) {
    const cur = localSt.netWorthHistory[k];
    if (!cur || (+snap.at || 0) > (+cur.at || 0)) {
      localSt.netWorthHistory[k] = clone(snap);
    }
  }
  return localSt;
}

/* Merges an incoming backup state into the local state non-destructively.
   Keeps local display preferences (lang, currency, theme, palette) while combining financial records. */
export function mergeStates(localState, incomingState) {
  const merged = clone(localState || {});
  const inc = incomingState || {};
  merged.settings = merged.settings || {};
  merged.months = merged.months || {};

  const stats = {
    monthsAdded: 0,
    monthsMerged: 0,
    dailyAdded: 0,
    expensesAdded: 0,
    incomesAdded: 0,
    accountsMerged: 0,
  };

  // Merge months
  for (const [k, incM] of Object.entries(inc.months || {})) {
    if (!/^\d{4}-\d{2}$/.test(k) || !incM) continue;
    if (!merged.months[k]) {
      merged.months[k] = clone(incM);
      stats.monthsAdded++;
      stats.dailyAdded += (incM.daily || []).length;
      stats.expensesAdded += (incM.expenses || []).length;
      stats.incomesAdded += (incM.incomes || []).length;
    } else {
      merged.months[k] = mergeMonth(merged.months[k], incM, stats);
      stats.monthsMerged++;
    }
  }

  // Merge shared settings non-destructively (categories, daily categories, favorites, accounts, rules, FX, net worth history)
  mergeSharedSettings(merged.settings, inc.settings || {}, stats);

  // Never overwrite this device's local PIN lock from an incoming backup
  merged.settings.pinLock = localState?.settings?.pinLock ? clone(localState.settings.pinLock) : null;

  merged.example = false;
  merged._t = Date.now();
  return { merged, stats };
}

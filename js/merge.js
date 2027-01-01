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

  // Merge categories, buckets, colors
  const incSt = inc.settings || {};
  merged.settings.categories = merged.settings.categories || [];
  for (const c of incSt.categories || []) {
    if (c && !merged.settings.categories.includes(c)) merged.settings.categories.push(c);
  }
  merged.settings.catColors = { ...(incSt.catColors || {}), ...(merged.settings.catColors || {}) };
  merged.settings.catBuckets = { ...(incSt.catBuckets || {}), ...(merged.settings.catBuckets || {}) };

  // Merge daily categories
  merged.settings.dcats = merged.settings.dcats || [];
  for (const dc of incSt.dcats || []) {
    if (dc && dc.id && !merged.settings.dcats.some((x) => x.id === dc.id)) {
      merged.settings.dcats.push(clone(dc));
    }
  }

  // Merge favorites (dedupe by cat + amt + note)
  merged.settings.favs = merged.settings.favs || [];
  for (const f of incSt.favs || []) {
    if (!f) continue;
    const exists = merged.settings.favs.some(
      (v) => v.cat === f.cat && Math.abs((+v.amt || 0) - (+f.amt || 0)) < 0.005 && (v.note || '') === (f.note || '')
    );
    if (!exists && merged.settings.favs.length < 12) merged.settings.favs.push(clone(f));
  }

  // Merge accounts by id (newest updatedAt wins)
  merged.settings.accounts = merged.settings.accounts || [];
  const accMap = new Map(merged.settings.accounts.map((a) => [a.id, a]));
  for (const a of incSt.accounts || []) {
    if (!a || !a.id) continue;
    const cur = accMap.get(a.id);
    if (!cur) {
      const copy = clone(a);
      merged.settings.accounts.push(copy);
      accMap.set(copy.id, copy);
      stats.accountsMerged++;
    } else if ((+a.updatedAt || 0) > (+cur.updatedAt || 0)) {
      Object.assign(cur, clone(a));
      stats.accountsMerged++;
    }
  }

  // Merge merchant auto-category rules (dedupe by lowercased match)
  merged.settings.merchantRules = Array.isArray(merged.settings.merchantRules) ? merged.settings.merchantRules : [];
  const seenMatches = new Set(merged.settings.merchantRules.map((r) => String(r?.match || '').trim().toLowerCase()));
  for (const r of incSt.merchantRules || []) {
    const key = String(r?.match || '').trim().toLowerCase();
    if (key && r.cat && !seenMatches.has(key)) {
      merged.settings.merchantRules.push(clone(r));
      seenMatches.add(key);
    }
  }

  // Merge remembered FX rates (keep local overrides, fill missing currencies from incoming)
  merged.settings.fxRates = { ...(incSt.fxRates || {}), ...(merged.settings.fxRates || {}) };

  // Merge netWorthHistory
  merged.settings.netWorthHistory = merged.settings.netWorthHistory || {};
  for (const [k, snap] of Object.entries(incSt.netWorthHistory || {})) {
    const cur = merged.settings.netWorthHistory[k];
    if (!cur || (+snap.at || 0) > (+cur.at || 0)) {
      merged.settings.netWorthHistory[k] = clone(snap);
    }
  }

  // Never overwrite this device's local PIN lock from an incoming backup
  merged.settings.pinLock = localState?.settings?.pinLock ? clone(localState.settings.pinLock) : null;

  merged.example = false;
  merged._t = Date.now();
  return { merged, stats };
}

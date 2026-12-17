/* Month summaries for cloud reports: a few totals per month, worked out with the same rules as the
   Insights screen, so the database can report across every month, device and partner. Pure: no network, no DOM. */
import { hasAny, signedAmt, totals } from './math.js';
import { r2 } from './i18n.js';
import { docHash } from './sync-core.js';

const DAILY_UNBUDGETED = '__daily';

export function monthSummary(S, k, memo = {}) {
  const T = totals(S, k, memo);
  let spent = 0;
  let saved = 0;
  const byCat = {};
  for (const it of T.its) {
    const v = it.act ?? it.plan;
    spent += v;
    byCat[it.e.cat] = (byCat[it.e.cat] || 0) + v;
    if (it.e.cat === 'Savings') saved += v;
  }
  if (T.loose > 0.004) { spent += T.loose; byCat[DAILY_UNBUDGETED] = T.loose; }
  const byMember = {};
  const merchants = {};
  const daily = S.months[k]?.daily || [];
  for (const x of daily) {
    const a = signedAmt(x);
    const who = x.by || '';
    byMember[who] = (byMember[who] || 0) + a;
    const name = String(x.note || '').trim().toLowerCase().slice(0, 40);
    if (name && !x.refund) {
      const m = merchants[name] || (merchants[name] = { n: 0, amt: 0 });
      m.n++;
      m.amt = r2(m.amt + a);
    }
  }
  // Keep the busiest 25 places per month so a summary stays small
  const topMerchants = Object.fromEntries(Object.entries(merchants).sort((a, b) => b[1].amt - a[1].amt).slice(0, 25));
  const round = (o) => Object.fromEntries(Object.entries(o).map(([key, v]) => [key, r2(v)]).filter(([, v]) => v !== 0));
  const nw = S.settings.netWorthHistory?.[k];
  return {
    month: `${k}-01`,
    income: r2(T.income),
    planned: r2(T.plan),
    spent: r2(spent),
    daily_spent: r2(T.D.total),
    saved: r2(saved),
    net_worth: nw && typeof nw.net === 'number' ? r2(nw.net) : null,
    entries: daily.length,
    by_category: round(byCat),
    by_member: round(byMember),
    merchants: topMerchants,
    currency: S.settings.currency || null,
  };
}

/* Summaries that changed since the last upload: { put: [summary], drop: [month] } */
export function diffSummaries(S, sent = {}) {
  if (S.example) return { put: [], drop: [], hashes: {} };
  const memo = {};
  const put = [];
  const hashes = {};
  const live = new Set();
  for (const k of Object.keys(S.months).sort()) {
    if (!hasAny(S.months[k])) continue;
    live.add(k);
    const s = monthSummary(S, k, memo);
    hashes[k] = docHash(s);
    if (sent[k] !== hashes[k]) put.push(s);
  }
  const drop = Object.keys(sent).filter((k) => !live.has(k));
  return { put, drop, hashes };
}


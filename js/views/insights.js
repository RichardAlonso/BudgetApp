/* Hub 5: Insights — 50/30/20 Needs vs Wants, Subscription Radar, Net Worth Trend, Year-in-Review, Multi-month Reports */
import {
  addM, catOpt, dayN, esc, fm, getLang, getToday, kLabel, kShort, L, lDate, moN, pd, plural, pluralWord, r2, sDate, shortF, tc,
} from '../i18n.js';
import {
  catAvgCompare, catColor, dailyMap, dcName, dcOf, debtStart, emergencyRunway, fund, fundStart, getMonth, goalProgress,
  hasAny, linkSid, monthlyAvg, needsWantsSplit, netWorthSummary, partnerSplit, payoff, subscriptionRadar, totals,
} from '../math.js';
import { Store } from '../storage.js';
import { authorTag, isShared, memberName } from '../sync.js';
import { emptyCard } from './home.js';
import { cloudTrendsSection } from '../ui/cloud-reports.js';

export const InsightsUI = {
  repN: 6,
  repCat: '',
};

const UNB = '__daily';
const catLabel = (c) => (c === UNB ? L('Daily, no budget line', 'Diario sin partida') : tc(c));
const catCol2 = (S, c) => (c === UNB ? '#7d8790' : catColor(S, c));

function partnerSplitCard(cur) {
  const S = Store.S;
  const pct = S.settings.partnerSplit ?? 50;
  const sp = partnerSplit(S, cur, pct, authorTag());
  if (!sp || (!isShared() && sp.tags.length < 2)) return '';
  const meTag = authorTag();
  const myName = sp.primary === meTag ? L('You', 'Tú') : (memberName(sp.primary) || L('You', 'Tú'));
  const pName = sp.partner ? (memberName(sp.partner) || L('Partner', 'Pareja')) : L('Partner', 'Pareja');
  const verdict = sp.direction === 'even'
    ? `<span class="ok">✓ ${L('All settled for {m}!', '¡Cuentas saldadas en {m}!', { m: esc(kLabel(cur)) })}</span>`
    : sp.direction === 'to_me'
      ? `<b>${esc(pName)}</b> ${L('owes', 'le debe a')} <b>${esc(myName)}</b> <b class="ok mv">${fm(sp.owed)}</b>`
      : `<b>${esc(myName)}</b> ${L('owes', 'le debe a')} <b>${esc(pName)}</b> <b class="warn mv">${fm(sp.owed)}</b>`;
  return `<section class="sect card-panel" id="partnerSplitCard">
    <div class="secthead">
      <h2>🤝 ${L('Shared split settlement', 'Liquidación compartida')} · ${esc(kLabel(cur))}</h2>
      <span class="mute">${L('Split ratio', 'Reparto')}: <b>${sp.mySharePct}% / ${100 - sp.mySharePct}%</b></span>
    </div>
    <div class="figs cf3">
      <div class="fig"><b>${fm(sp.mine)}</b><span>${esc(myName)} (${sp.mySharePct}% ${L('share', 'parte')}: ${fm(sp.myTarget)})</span></div>
      <div class="fig"><b>${fm(sp.theirs)}</b><span>${esc(pName)} (${100 - sp.mySharePct}% ${L('share', 'parte')}: ${fm(r2(sp.total - sp.myTarget))})</span></div>
      <div class="fig"><b class="${sp.direction === 'even' ? 'ok' : ''}">${fm(sp.owed)}</b><span>${verdict}</span></div>
    </div>
    <label style="display:flex;align-items:center;gap:12px;margin-top:12px;font-size:13.5px">
      <span class="mute">${esc(myName)} ${sp.mySharePct}%</span>
      <input type="range" min="0" max="100" step="5" value="${sp.mySharePct}" data-psplit="1" aria-label="${L('Your share percentage', 'Tu porcentaje de reparto')}" style="flex:1">
      <span class="mute">${esc(pName)} ${100 - sp.mySharePct}%</span>
    </label>
  </section>`;
}

function needsWantsCard(ks) {
  const S = Store.S;
  const sp = needsWantsSplit(S, ks, Store.memo);
  if (!(sp.total > 0)) return '';
  const items = [
    { k: 'need', label: L('Needs', 'Necesidades'), target: 50, amt: sp.need, pct: sp.pctNeed, col: 'var(--acc)' },
    { k: 'want', label: L('Wants', 'Deseos'), target: 30, amt: sp.want, pct: sp.pctWant, col: '#c08a2b' },
    { k: 'save', label: L('Savings & debt', 'Ahorro y deudas'), target: 20, amt: sp.save, pct: sp.pctSave, col: '#2f8f83' },
  ];
  return `<section class="card-panel nw5030">
    <div class="secthead">
      <h2>⚖️ ${L('Needs vs. Wants (50/30/20)', 'Necesidades vs. Deseos (50/30/20)')}</h2>
      <button class="btn small ghost" data-act="settings-budget">${L('Customize', 'Personalizar')}</button>
    </div>
    <div class="split5030-bar" role="img" aria-label="${items.map((x) => `${x.label} ${x.pct}%`).join(', ')}">
      ${items.map((x) => x.pct > 0 ? `<i style="flex:${x.pct} 1 0;background:${x.col}" title="${esc(x.label)}: ${x.pct}%"></i>` : '').join('')}
    </div>
    <div class="split5030-grid">
      ${items.map((x) => `<div class="s5030-cell">
        <span><i class="dot" style="background:${x.col}"></i> ${esc(x.label)}</span>
        <b>${x.pct}% <small class="mute">/ ${x.target}%</small></b>
        <span class="mute mv">${fm(x.amt)}</span>
      </div>`).join('')}
    </div>
  </section>`;
}

function subRadarCard(cur) {
  const S = Store.S;
  const radar = subscriptionRadar(S, cur, getToday(), Store.memo);
  if (!radar.items.length) {
    return `<section class="card-panel subradar">
      <div class="secthead"><h2>🔁 ${L('Subscription & renewal radar', 'Radar de suscripciones y renovaciones')}</h2><button class="btn small" data-act="add-exp" data-cat="Subscriptions">+ ${L('Add', 'Añadir')}</button></div>
      <p class="mute" style="margin:0">${L('Add recurring items in the Subscriptions category (or multi-month renewals) to see their true annual cost and upcoming renewal dates.', 'Añade pagos recurrentes en Suscripciones (o renovaciones cada varios meses) para ver su coste anual real y próximas fechas.')}</p>
    </section>`;
  }
  return `<section class="card-panel subradar">
    <div class="secthead">
      <h2>🔁 ${L('Subscription & renewal radar', 'Radar de suscripciones y renovaciones')}</h2>
      <span class="mute">${radar.items.length} ${pluralWord(radar.items.length, 'subscription')}</span>
    </div>
    <div class="figs" style="margin-bottom:14px">
      <div class="fig"><b>${fm(radar.monthlyTotal)}</b><span>${L('Per month', 'Al mes')}</span></div>
      <div class="fig"><b class="${radar.annualTotal > 0 ? 'warn' : ''}">${fm(radar.annualTotal)}</b><span>${L('Annualized cost', 'Coste anualizado')}</span></div>
    </div>
    <ul class="sub-list">${radar.items.map((r) => `<li>
      <div>
        <button class="link" data-act="edit-exp" data-id="${esc(r.sid)}">${esc(r.name)}</button>
        <span class="mute" style="font-size:13px;display:block">${r.freq === 'every_n_months' ? L('Every {n} months', 'Cada {n} meses', { n: r.term }) : shortF()[r.freq] || ''}${r.nextDate ? ` · ${L('next', 'próximo')} ${sDate(r.nextDate)}` : ''}${r.renewingSoon ? ` <span class="badge warn">${L('renews in {days}', 'renueva en {days}', { days: dayN(r.daysAway) })}</span>` : ''}</span>
      </div>
      <div class="num"><b>${fm(r.monthly)}/${L('mo', 'mes')}</b><span class="mute" style="display:block;font-size:12px">${fm(r.annual)}/${L('yr', 'año')}</span></div>
    </li>`).join('')}</ul>
  </section>`;
}

function netWorthCard(cur) {
  const S = Store.S;
  const nw = netWorthSummary(S, cur, Store.memo);
  const rw = emergencyRunway(S, cur, Store.memo);
  const hist = Object.entries(S.settings.netWorthHistory || {}).sort((a, b) => a[0].localeCompare(b[0])).slice(-12);
  if (!nw.accounts.length && !hist.length) {
    return `<section class="card-panel">
      <div class="secthead"><h2>🏦 ${L('Net worth over time', 'Patrimonio en el tiempo')}</h2><button class="btn small" data-tab="forecast" data-sub="accounts">+ ${L('Add accounts', 'Añadir cuentas')}</button></div>
      <p class="mute" style="margin:0">${L('Track your checking, savings, cash, and credit cards in Forecast → Accounts to watch your net worth grow month by month.', 'Registra tus cuentas, ahorros, efectivo y tarjetas en Pronóstico → Cuentas para ver crecer tu patrimonio mes a mes.')}</p>
    </section>`;
  }
  const rwCls = rw.months == null ? '' : rw.months >= 3 ? 'ok' : rw.months >= 1 ? 'warn' : 'bad';
  const rwFig = rw.months != null
    ? `<div class="fig"><b class="${rwCls}">${rw.months} ${L('mo', 'mes')}</b><span>🛡️ ${L('Emergency runway', 'Colchón de emergencia')}</span></div>`
    : '';
  return `<section class="card-panel">
    <div class="secthead"><h2>🏦 ${L('Net worth over time', 'Patrimonio en el tiempo')}</h2><button class="btn small" data-tab="forecast" data-sub="accounts">${L('Manage', 'Gestionar')}</button></div>
    <div class="figs" style="margin-bottom:12px">
      <div class="fig"><b class="${nw.net < 0 ? 'bad' : 'ok'}">${fm(nw.net)}</b><span>${L('Current net worth', 'Patrimonio actual')}</span></div>
      <div class="fig"><b>${fm(nw.assets)}</b><span>${L('Assets', 'Activos')} · ${L('Liabilities', 'Pasivos')} ${fm(nw.liabilities)}</span></div>
      ${rwFig}
    </div>
    ${hist.length ? `<div class="chart-readout" id="nwReadout"></div><div class="nw-chart-wrap" role="img" aria-label="${L('Net worth trend chart', 'Gráfico de evolución del patrimonio')}"><svg id="nwSvg"></svg></div>` : ''}
  </section>`;
}

function avgDriftCard(cur) {
  const S = Store.S;
  const cmp = catAvgCompare(S, cur, 3, Store.memo);
  if (!cmp.monthsUsed || !cmp.rows.length) return '';
  const items = cmp.rows.slice(0, 6);
  return `<section class="sect card-panel">
    <div class="secthead">
      <h2>📊 ${L('This month vs. 3-month average', 'Este mes vs. media de 3 meses')}</h2>
      <span class="mute">${kLabel(cur)} · ${L('based on {n} mo', 'según {n} mes(es)', { n: cmp.monthsUsed })}</span>
    </div>
    <div class="drift-grid">${items.map((r) => {
      const up = r.delta > 0.5;
      const dn = r.delta < -0.5;
      const cls = up ? 'warn' : dn ? 'ok' : 'mute';
      const sign = r.delta > 0 ? '+' : '';
      return `<div class="drift-row">
        <span><i class="dot" style="background:${catColor(S, r.cat)}"></i> <b>${esc(tc(r.cat))}</b></span>
        <span class="mute">${fm(r.current)} <small>${L('vs.', 'vs.')} ${fm(r.avg)}</small></span>
        <span class="badge ${cls}">${sign}${r.pct}% (${sign}${fm(r.delta)})</span>
      </div>`;
    }).join('')}</div>
  </section>`;
}

function dailyReport(ks) {
  const S = Store.S;
  const lang = getLang();
  const per = ks.map((x) => ({ x, D: dailyMap(S, x, Store.memo) }));
  if (!per.some((p) => p.D.n)) return '';
  const ids = S.settings.dcats.map((d) => d.id).filter((id) => per.some((p) => p.D.byCat[id]));
  for (const p of per) for (const id in p.D.byCat) if (!ids.includes(id)) ids.push(id);
  const tot = (id) => per.reduce((s, p) => s + (p.D.byCat[id]?.sum || 0), 0);
  const all = per.reduce((s, p) => s + p.D.total, 0);
  ids.sort((a, b) => tot(b) - tot(a));
  const mx = Math.max(1, ...ids.map(tot));
  const nTot = per.reduce((s, p) => s + p.D.n, 0);
  return `<section class="sect"><div class="secthead"><h2>📅 ${L('Daily spending by category', 'Gastos diarios por categoría')}</h2><span class="mute">${fm(all)} ${L('in', 'en')} ${nTot} ${pluralWord(nTot, 'entry')}</span></div>
    <div class="bars">${ids.map((id) => { const dc = dcOf(S, id); const v = tot(id); return `<div class="brow"><span><span aria-hidden="true">${esc(dc.emoji)}</span> ${esc(dcName(dc, lang))}</span><div class="track"><i style="width:${(v / mx) * 100}%;background:${esc(dc.color)}"></i></div><small>${fm(v)} · ${all ? Math.round((v / all) * 100) : 0}%</small></div>`; }).join('')}</div>
    ${ks.length > 1 ? `<div class="scroll" style="margin-top:18px"><table class="rtab"><thead><tr><th>${L('Daily category', 'Categoría diaria')}</th>${ks.map((x) => `<th class="num">${esc(kShort(x))}</th>`).join('')}<th class="num">${L('Average', 'Promedio')}</th></tr></thead><tbody>
    ${ids.map((id) => { const dc = dcOf(S, id); return `<tr><td><span aria-hidden="true">${esc(dc.emoji)}</span> ${esc(dcName(dc, lang))}</td>${per.map((p) => `<td class="num">${p.D.byCat[id] ? fm(p.D.byCat[id].sum) : '<span class="mute">—</span>'}</td>`).join('')}<td class="num"><b>${fm(tot(id) / ks.length)}</b></td></tr>`; }).join('')}
    <tr class="tot"><td>${L('Total', 'Total')}</td>${per.map((p) => `<td class="num">${fm(p.D.total)}</td>`).join('')}<td class="num">${fm(all / ks.length)}</td></tr></tbody></table></div>` : ''}</section>`;
}

function catDetail(ks) {
  const S = Store.S;
  const lang = getLang();
  const per = ks.map((x) => ({ x, T: totals(S, x, Store.memo) }));
  const tagUse = new Set();
  const all = new Set();
  for (const { T } of per) {
    for (const it of T.its) {
      all.add(it.e.cat);
      (it.e.tags || []).forEach((t) => { all.add(t); tagUse.add(t); });
    }
  }
  const cats = S.settings.categories.filter((c) => all.has(c)).concat([...all].filter((c) => !S.settings.categories.includes(c)));
  if (!cats.length) return '';
  if (!InsightsUI.repCat || !cats.includes(InsightsUI.repCat)) InsightsUI.repCat = cats.find((c) => tagUse.has(c)) || cats[0];
  const C = InsightsUI.repCat;
  const has = (e) => e.cat === C || (e.tags || []).includes(C);

  const items = {};
  const months = [];
  const buys = [];
  let total = 0;
  let spendAll = 0;
  let incAll = 0;

  for (const { x, T } of per) {
    let mp = 0; let ma = 0; let mt = 0;
    incAll += T.income;
    for (const it of T.its) {
      const v = it.act ?? it.plan;
      spendAll += v;
      if (!has(it.e)) continue;
      const key = (it.virtual ? 'next:' : '') + it.e.sid;
      const row = items[key] || (items[key] = { it, name: it.virtual ? it.e.name + L(' (set aside early)', ' (apartado antes)') : it.e.name, months: {}, total: 0 });
      row.it = it;
      row.months[x] = { v, plan: it.plan, act: it.act, paid: it.e.paid, est: it.act == null };
      row.total += v;
      mp += it.plan;
      if (it.act != null) ma += it.act;
      mt += v;
      if (!it.virtual) {
        for (const b of it.e.log || []) buys.push({ x, d: pd(b.date), name: it.e.name, note: b.note, amt: +b.amt || 0 });
        for (const b of S.months[x]?.daily || []) {
          if (linkSid(S, x, b.cat) === it.e.sid) {
            const dc = dcOf(S, b.cat);
            buys.push({ x, d: pd(b.date), name: `${dc.emoji} ${dcName(dc, lang)}`, note: b.note, amt: +b.amt || 0 });
          }
        }
      }
    }
    months.push({ x, plan: r2(mp), act: r2(ma), tot: r2(mt) });
    total += mt;
  }

  total = r2(total);
  const avg = r2(total / ks.length);
  const share = spendAll > 0 ? Math.round((total / spendAll) * 100) : 0;
  const ofInc = incAll > 0 ? Math.round((total / incAll) * 100) : 0;
  const rows = Object.values(items).sort((a, b) => b.total - a.total);
  const mx = Math.max(1, ...months.map((m) => Math.max(m.plan, m.tot)));
  const sel = `<select data-repcat="1" aria-label="${L('Category', 'Categoría')}">${cats.map((c) => catOpt(c, C)).join('')}</select>`;

  const detail = (it) => {
    const e = it.e;
    const k = ks[ks.length - 1];
    const bits = [];
    bits.push(e.freq === 'every_n_months' ? L('every {n} months', 'cada {n} meses', { n: e.term }) : shortF()[e.freq].toLowerCase());
    const d = it.dates.filter((x) => x != null);
    if (d.length) bits.push(L('due ', 'vence ') + d.map(sDate).join(L(' & ', ' y ')));
    if (e.freq === 'every_n_months') {
      const f = fund(e, k);
      if (f) bits.push(L('next due ', 'próximo pago ') + lDate(f.due));
      if (e.fundBal != null) bits.push(L('fund has ', 'el fondo tiene ') + fm(fundStart(S, e, k, Store.memo)));
    }
    if (e.debtBal != null) {
      const B = debtStart(S, e, k, Store.memo);
      const po = payoff(B, e.debtApr, monthlyAvg(e));
      bits.push(L('owe {amt} at {apr}%', 'debes {amt} al {apr}%', { amt: fm(B), apr: +e.debtApr || 0 }));
      if (po) bits.push(L('paid off ', 'pagada en ') + kShort(addM(k, Math.max(0, po.n - 1))));
    }
    if (e.goalTarget > 0) bits.push(L('goal {cur} of {target}', 'meta {cur} de {target}', { cur: fm(goalProgress(S, e, k, Store.memo)), target: fm(e.goalTarget) }));
    if (e.cat !== C) bits.push(L('main category ', 'categoría principal ') + tc(e.cat));
    const other = (e.tags || []).filter((t) => t !== C);
    if (other.length) bits.push(L('also ', 'también ') + other.map(tc).join(', '));
    return esc(bits.join(' · '));
  };

  const tbl = rows.length
    ? `<div class="scroll"><table class="rtab cd"><thead><tr><th>${L('Expense', 'Gasto')}</th>${ks.map((x) => `<th class="num">${esc(kShort(x))}</th>`).join('')}<th class="num">${L('Total', 'Total')}</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td><b>${esc(r.name)}</b><div class="mute cdx">${detail(r.it)}</div></td>${ks.map((x) => { const c = r.months[x]; return `<td class="num">${c ? `${c.est ? `<span class="mute">${fm(c.v)}</span>` : fm(c.v)}${c.paid ? `<div class="cdp ok">${L('paid', 'pagado')}</div>` : ''}` : '<span class="mute">—</span>'}</td>`; }).join('')}<td class="num"><b>${fm(r.total)}</b></td></tr>`).join('')}
      <tr class="tot"><td>${L('Total', 'Total')}</td>${months.map((m) => `<td class="num">${fm(m.tot)}</td>`).join('')}<td class="num">${fm(total)}</td></tr></tbody></table></div>
      <p class="mute" style="font-size:13px">${L('Grey amounts are planned. Dark amounts are what you actually spent.', 'Los montos en gris son previstos. Los oscuros son lo que gastaste de verdad.')}</p>`
    : `<p class="emptyline">${L('Nothing in this category in these months.', 'Nada en esta categoría en estos meses.')}</p>`;

  buys.sort((a, b) => (b.d ?? 0) - (a.d ?? 0));
  const bl = buys.length
    ? `<h3 class="cdh">${L('Logged purchases', 'Compras registradas')} <span class="mute">${buys.length} · ${fm(buys.reduce((s, b) => s + b.amt, 0))}</span></h3><ul class="dated">${buys.slice(0, 50).map((b) => `<li><span class="mute">${b.d != null ? sDate(b.d) : esc(kShort(b.x))}</span><span>${esc(b.name)}${b.note ? ` <span class="mute">· ${esc(b.note)}</span>` : ''}</span><span class="num">${fm(b.amt)}</span></li>`).join('')}</ul>${buys.length > 50 ? `<p class="mute" style="font-size:13px">${L('Showing the 50 most recent.', 'Mostrando las 50 más recientes.')}</p>` : ''}`
    : '';

  return `<section class="sect cdsec" id="catdetail"><div class="secthead"><h2>${L('Category details', 'Detalle por categoría')}</h2><label class="cdsel">${L('Show', 'Ver')} ${sel}</label></div>
    <div class="figs cf3 f4"><div class="fig"><b>${fm(total)}</b><span>${esc(tc(C))} · ${moN(ks.length)}</span></div><div class="fig"><b>${fm(avg)}</b><span>${L('Average per month', 'Promedio por mes')}</span></div><div class="fig"><b>${share}%</b><span>${L('Of your spending · {pct}% of income', 'De tu gasto · {pct}% del ingreso', { pct: ofInc })}</span></div><div class="fig"><b>${rows.length}</b><span>${plural(rows.length, 'Expense', 'Expenses', 'Gasto', 'Gastos')} ${L('in', 'en')} ${esc(tc(C))}</span></div></div>
    ${ks.length > 1 ? `<div class="bars" style="margin-top:20px">${months.map((m) => `<div class="brow"><span>${esc(kShort(m.x))}</span><div class="track"><i class="plan" style="width:${(m.plan / mx) * 100}%;background:${catColor(S, C)}"></i><i style="width:${(m.tot / mx) * 100}%;background:${catColor(S, C)}"></i></div><small>${fm(m.tot)}${m.plan !== m.tot ? ` · ${L('planned', 'previsto')} ${fm(m.plan)}` : ''}</small></div>`).join('')}</div>` : ''}
    <div style="margin-top:20px">${tbl}</div>${bl}</section>`;
}

export function vInsights() {
  const S = Store.S;
  const cur = Store.cur;
  const ks = [];
  for (let j = InsightsUI.repN - 1; j >= 0; j--) {
    const x = addM(cur, -j);
    if (hasAny(S.months[x])) ks.push(x);
  }
  const nav = `<div class="row"><div class="fchips" role="group">${[3, 6, 12].map((n) => `<button class="fchip" data-rep="${n}" aria-pressed="${InsightsUI.repN === n}">${n === 12 ? L('Year (12m)', 'Año (12m)') : moN(n)}</button>`).join('')}</div><button class="btn small" data-act="summary">🖨 ${L('One-page summary', 'Resumen PDF')}</button></div>`;
  if (!ks.length) return `<div class="secthead"><h2>${L('Insights', 'Informes')}</h2>${nav}</div>${emptyCard()}${cloudTrendsSection()}`;

  const rows = ks.map((x) => {
    const T = totals(S, x, Store.memo);
    let spent = 0; let saved = 0; let est = 0;
    const cat = {};
    for (const it of T.its) {
      const v = it.act ?? it.plan;
      spent += v;
      if (it.act == null && it.plan > 0) est++;
      cat[it.e.cat] = (cat[it.e.cat] || 0) + v;
      if (it.e.cat === 'Savings') saved += v;
    }
    if (T.loose > 0.004) { spent += T.loose; cat[UNB] = T.loose; }
    return { x, inc: T.income, plan: T.plan, spent: r2(spent), saved: r2(saved), net: r2(T.income - spent), cat, est };
  });

  const mx = Math.max(1, ...rows.map((r) => Math.max(r.inc, r.spent, r.plan)));
  const cols = rows.map((r) => `<button type="button" class="rcol" data-rcol="1" data-label="${esc(kLabel(r.x))}" data-inc="${r.inc}" data-plan="${r.plan}" data-spent="${r.spent}" aria-pressed="false"><div class="rbars"><i class="ri" style="height:${(r.inc / mx) * 100}%"></i><i class="rp" style="height:${(r.plan / mx) * 100}%"></i><i class="rs${r.spent > r.inc ? ' over' : ''}" style="height:${(r.spent / mx) * 100}%"></i></div><span>${esc(kShort(r.x).replace(' 20', ' ’'))}</span></button>`).join('');
  const cats = [...new Set(rows.flatMap((r) => Object.keys(r.cat)))].sort((a, b) => (a === UNB ? 999 : S.settings.categories.indexOf(a)) - (b === UNB ? 999 : S.settings.categories.indexOf(b)));
  const avg = (c) => r2(rows.reduce((s, r) => s + (r.cat[c] || 0), 0) / rows.length);

  const tbl = `<div class="scroll"><table class="rtab"><thead><tr><th>${L('Category', 'Categoría')}</th>${rows.map((r) => `<th class="num">${esc(kShort(r.x))}</th>`).join('')}<th class="num">${L('Average', 'Promedio')}</th></tr></thead><tbody>
    ${cats.map((c) => `<tr><td><i class="dot" style="background:${catCol2(S, c)}"></i> ${esc(catLabel(c))}</td>${rows.map((r) => `<td class="num">${r.cat[c] ? fm(r.cat[c]) : '<span class="mute">—</span>'}</td>`).join('')}<td class="num"><b>${fm(avg(c))}</b></td></tr>`).join('')}
    <tr class="tot"><td>${L('Total spent', 'Total gastado')}</td>${rows.map((r) => `<td class="num">${fm(r.spent)}</td>`).join('')}<td class="num">${fm(r2(rows.reduce((s, r) => s + r.spent, 0) / rows.length))}</td></tr>
    <tr class="tot"><td>${L('Income', 'Ingresos')}</td>${rows.map((r) => `<td class="num">${fm(r.inc)}</td>`).join('')}<td class="num">${fm(r2(rows.reduce((s, r) => s + r.inc, 0) / rows.length))}</td></tr>
    <tr class="tot"><td>${L('Left over', 'Sobrante')}</td>${rows.map((r) => { const v = r2(r.inc - r.spent); return `<td class="num ${v < 0 ? 'bad' : ''}">${fm(v)}</td>`; }).join('')}<td class="num">${fm(r2(rows.reduce((s, r) => s + r.inc - r.spent, 0) / rows.length))}</td></tr></tbody></table></div>`;

  let cum = 0;
  const sv = rows.map((r) => ({ x: r.x, v: (cum = r2(cum + r.saved)) }));
  const smx = Math.max(1, ...sv.map((r) => r.v));
  const goals = getMonth(S, cur).expenses.filter((e) => e.goalTarget > 0).map((e) => {
    const g = goalProgress(S, e, cur, Store.memo);
    const pc = Math.min(100, (g / e.goalTarget) * 100);
    return `<div class="brow"><span>${esc(e.name)}</span><div class="track"><i style="width:${pc}%;background:${catColor(S, 'Savings')}"></i></div><small>${fm(g)} ${L('of', 'de')} ${fm(e.goalTarget)}</small></div>`;
  }).join('');
  const totSpent = r2(rows.reduce((s, r) => s + r.spent, 0));
  const totInc = r2(rows.reduce((s, r) => s + r.inc, 0));
  const totSaved = r2(rows.reduce((s, r) => s + r.saved, 0));
  const netCash = r2(totInc - totSpent);
  const rate = totInc > 0 ? Math.round((totSaved / totInc) * 100) : 0;
  const topCat = cats.filter((c) => c !== 'Savings').sort((a, b) => avg(b) - avg(a))[0];
  const bestMonth = [...rows].sort((a, b) => (b.saved + b.net) - (a.saved + a.net))[0];
  const estN = rows.reduce((s, r) => s + r.est, 0);

  const yearReviewBanner = InsightsUI.repN === 12
    ? `<section class="yir-card rise">
        <p class="kicker">✨ ${L('Year-in-review summary', 'Resumen anual')} · ${moN(ks.length)}</p>
        <div class="figs cf3 f4">
          <div class="fig"><b>${fm(totInc)}</b><span>${L('Total earned', 'Total ingresado')}</span></div>
          <div class="fig"><b>${fm(totSpent)}</b><span>${L('Total spent', 'Total gastado')}</span></div>
          <div class="fig"><b class="${netCash < 0 ? 'bad' : 'ok'}">${fm(netCash)}</b><span>${L('Net cash surplus', 'Excedente neto')}</span></div>
          <div class="fig"><b>${bestMonth ? esc(kShort(bestMonth.x)) : '—'}</b><span>${L('Strongest month', 'Mejor mes')}</span></div>
        </div>
      </section>`
    : '';

  return `<div class="secthead"><h2>${L('Insights', 'Informes')} · ${ks.length === 1 ? kLabel(ks[0]) : `${kShort(ks[0])} – ${kShort(ks[ks.length - 1])}`}</h2>${nav}</div>
    ${yearReviewBanner}
    ${partnerSplitCard(cur)}
    ${cloudTrendsSection()}
    <div class="figs cf3 f4"><div class="fig"><b>${fm(totInc / rows.length)}</b><span>${L('Average income', 'Ingreso promedio')}</span></div><div class="fig"><b>${fm(totSpent / rows.length)}</b><span>${L('Average spent', 'Gasto promedio')}</span></div><div class="fig"><b>${rate}%</b><span>${L('Of income saved', 'Del ingreso ahorrado')}</span></div><div class="fig"><b>${topCat ? esc(catLabel(topCat)) : '—'}</b><span>${L('Biggest spending category', 'Mayor categoría de gasto')}</span></div></div>
    <div class="grid2 sect">${needsWantsCard(ks)}${subRadarCard(cur)}</div>
    <section class="sect card-panel sankey-card">
      <div class="secthead">
        <h2>🌊 ${L('Money flow (Sankey)', 'Flujo del dinero (Sankey)')}</h2>
        <button type="button" class="btn small" id="sankeyDl">⬇ ${L('Download SVG', 'Descargar SVG')}</button>
      </div>
      <div class="chart-readout" id="sankeyReadout"></div>
      <div class="sankey-wrap" role="img" aria-label="${L('Money flow from income to categories', 'Flujo del dinero desde ingresos a categorías')}"><svg id="sankeySvg" data-months="${esc(ks.join(','))}"></svg></div>
    </section>
    <section class="sect"><div class="secthead"><h2>${L('Income, planned and spent', 'Ingresos, previsto y gastado')}</h2><ul class="legend" style="margin:0"><li><i class="dot" style="background:var(--acc)"></i>${L('Income', 'Ingresos')}</li><li><i class="dot" style="background:var(--panel2);outline:1px solid var(--rule)"></i>${L('Planned', 'Previsto')}</li><li><i class="dot" style="background:#c08a2b"></i>${L('Spent', 'Gastado')}</li></ul></div>
      <div class="rchart">${cols}</div>
      <div class="chart-readout" id="repReadout"></div>
    </section>
    <section class="sect"><div class="secthead"><h2>${L('Spending by category', 'Gasto por categoría')}</h2></div>${tbl}<p class="mute" style="font-size:13px">${L('Uses what you actually spent where you entered it, and the planned amount otherwise', 'Usa lo que gastaste de verdad donde lo anotaste, y lo previsto en el resto')}${estN ? L(' ({n} {word} still on planned amounts)', ' ({n} {word} aún con lo previsto)', { n: estN, word: pluralWord(estN, 'item') }) : ''}.</p></section>
    ${avgDriftCard(cur)}
    ${dailyReport(ks)}
    ${catDetail(ks)}
    ${(() => {
      const tagged = new Set();
      const tot = {};
      for (const x of ks) for (const it of totals(S, x, Store.memo).its) { const v = it.act ?? it.plan; for (const c of new Set([it.e.cat, ...(it.e.tags || [])])) { tot[c] = (tot[c] || 0) + v; if (c !== it.e.cat) tagged.add(c); } }
      if (!tagged.size) return '';
      const list = Object.entries(tot).sort((a, b) => b[1] - a[1]);
      const mx2 = Math.max(1, ...list.map((x) => x[1]));
      return `<section class="sect"><div class="secthead"><h2>${L('Including extra categories', 'Incluyendo categorías extra')}</h2><span class="mute">${L('average per month', 'promedio por mes')}</span></div><div class="bars">${list.map(([c, v]) => `<div class="brow"><span>${esc(tc(c))}</span><div class="track"><i style="width:${(v / mx2) * 100}%;background:${catColor(S, c)}"></i></div><small>${fm(v / ks.length)}${tagged.has(c) ? ' · ' + L('includes tagged items', 'incluye etiquetados') : ''}</small></div>`).join('')}</div><p class="mute" style="font-size:13px">${L('Each expense counts toward its main category and every extra category it’s tagged with, so these add up to more than you spent.', 'Cada gasto cuenta para su categoría principal y para cada categoría extra con la que está etiquetado, así que suman más de lo gastado.')}</p></section>`;
    })()}
    <div class="grid2 sect">${netWorthCard(cur)}
    <section class="card-panel"><div class="secthead"><h2>${L('Savings & goals', 'Ahorro y metas')}</h2></div><div class="bars">${sv.map((r) => `<div class="brow"><span>${esc(kShort(r.x))}</span><div class="track"><i style="width:${(r.v / smx) * 100}%;background:${catColor(S, 'Savings')}"></i></div><small>${fm(r.v)} ${L('total', 'total')}</small></div>`).join('')}</div>${goals ? `<h3 class="cdh">${L('Goals', 'Metas')}</h3><div class="bars">${goals}</div>` : `<p class="mute" style="margin:12px 0 0;font-size:13px">${L('Set a goal on a Savings item to track it here.', 'Fija una meta en una partida de Ahorro para verla aquí.')}</p>`}</section></div>`;
}

/* Hub 1: Home (Overview) + Safe-to-Spend spotlight + Guilt-Free Catch-Up + shared view components */
import { CLOUD_ENABLED, DAY, GOALS } from '../constants.js';
import {
  dayN, ds, esc, fm, fmCompact, getCurrentMonthKey, getLang, getToday, getTodayStr, getTodayUTC,
  kLabel, L, moN, plural, pluralWord, r2, sDate, tc,
} from '../i18n.js';
import {
  catColor, dailyStatus, daysSinceLastDaily, dcName, dcOf, debtStart, envelopeCarry, extraChecks, goalProgress, hasData,
  isOccurrencePaid, limitAlerts, loggingStreak, monthPace, netWorthSummary, pcName, planned, safeToSpend, savingsGoals, totals, weeklyRecap,
} from '../math.js';
import { Store } from '../storage.js';
import { Cloud } from '../sync.js';
import { limitMsg } from '../ui/forms.js';

export const editIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg>`;

const EMERGENCY_RE = /emerg|резерв|подушк|urgence|rainy|colch[oó]n|reserva/i;

export function emptyCard() {
  const cur = Store.cur;
  const prev = Store.prevWithData(cur);
  return `<div class="empty">
    <h2>${L('Nothing planned for {m} yet', 'Aún no hay nada planificado para {m}', { m: kLabel(cur) })}</h2>
    <p>${prev
      ? L('Kick off {cur} by reviewing {prev} and bringing over your recurring income and bills.', 'Prepara {cur} revisando {prev} y trayendo tus ingresos y pagos recurrentes.', { cur: kLabel(cur), prev: kLabel(prev) })
      : L('Start with your income, then add your bills.', 'Empieza con tus ingresos y luego añade tus pagos.')}</p>
    <div class="row">
      ${prev ? `<button class="btn primary" data-act="wrap-up">✨ ${L('Kick off {m}', 'Preparar {m}', { m: kLabel(cur) })}</button><button class="btn" data-act="carry">${L('Quick carry over', 'Copia rápida')}</button>` : ''}
      <button class="btn${prev ? '' : ' primary'}" data-act="add-inc">${L('Add income', 'Añadir ingreso')}</button>
      <button class="btn" data-act="add-exp">${L('Add expense', 'Añadir gasto')}</button>
    </div>
  </div>`;
}

export function limitBox(k) {
  const a = limitAlerts(Store.S, k, Store.memo);
  if (!a.length) return '';
  return `<div class="limits" role="status">${a.map((x) => `<span class="lim ${x.lvl}"><b aria-hidden="true">${x.lvl === 'over' ? '⛔' : '⚠'}</b> ${esc(limitMsg(x))}</span>`).join('')}</div>`;
}

export function lateBox(T) {
  if (!T.late.length) return '';
  const n = T.late.length;
  const heading = n === 1
    ? L('1 bill is paid by a paycheck that arrives after the due date', '1 pago se paga con un cobro que llega después del vencimiento')
    : L('{n} bills are paid by a paycheck that arrives after the due date', '{n} pagos se pagan con un cobro que llega después del vencimiento', { n });
  return `<div class="alert"><b>${heading}</b><ul>${T.late.map(({ it, l }) => `<li><button class="link" data-act="assign" data-id="${esc(it.key)}">${esc(it.e.name)}</button>: ${L('due', 'vence')} ${sDate(l.due)}, ${L('paid from', 'pagado con')} ${sDate(l.pc.t)}.${l.hasEarlier ? '' : it.e.freq === 'monthly' ? ' ' + L('No paycheck lands before it, so consider paying it from last month’s paychecks.', 'No hay cobros antes, así que considera pagarlo con los ingresos del mes anterior.') : ''}</li>`).join('')}</ul></div>`;
}

function catchUpCard() {
  const S = Store.S;
  if (S.example) return '';
  const now = getToday();
  if (Store.cur !== getCurrentMonthKey(now)) return '';
  const st = S.settings;
  if (st.catchUpSnoozeUntil && st.catchUpSnoozeUntil > Date.now()) return '';
  if (st.lastCatchUpAt && Date.now() - st.lastCatchUpAt < 10 * DAY) return '';
  const gap = daysSinceLastDaily(S, now);
  if (gap == null || gap < 10) return '';
  return `<section class="catchup-card rise" role="status">
    <div>
      <b>🌿 ${L('Welcome back — {days} since your last log', '¡Hola de nuevo! {days} desde tu último registro', { days: dayN(gap) })}</b>
      <p class="mute">${L('No guilt and no back-logging needed. Enter your current checking balance and resume fresh from today.', 'Sin culpas ni recibos atrasados. Escribe tu saldo actual y retoma al día desde hoy.')}</p>
    </div>
    <div class="row">
      <button class="btn small ghost" data-act="catch-up-snooze">${L('Later', 'Más tarde')}</button>
      <button class="btn small primary" data-act="catch-up">${L('Catch up from today', 'Ponerse al día')}</button>
    </div>
  </section>`;
}

function safeToSpendCard() {
  const S = Store.S;
  const cur = Store.cur;
  const now = getToday();
  const sts = safeToSpend(S, cur, now, Store.memo, Store.cfMemo);
  const nw = netWorthSummary(S, cur, Store.memo);

  const countdown = sts.nextPayDate
    ? L('{days} to payday · {date}', '{days} para el próximo cobro · {date}', { days: dayN(sts.daysToPay), date: sDate(sts.nextPayDate) })
    : L('{days} left in {m}', 'Quedan {days} en {m}', { days: dayN(sts.daysToPay), m: kLabel(cur) });

  const mainVal = sts.shortfall > 0
    ? `<div class="sts-num bad">−${fm(sts.shortfall)}</div>`
    : `<div class="sts-num">${fm(sts.perDay)}<small>/${L('day', 'día')}</small></div>`;

  const subText = sts.shortfall > 0
    ? L('Projected cash gap before next payday. Open Forecast to rescue it.', 'Faltante proyectado antes del próximo cobro. Abre Pronóstico para resolverlo.')
    : sts.source === 'cashflow'
      ? L('{tot} safe until payday after upcoming bills are protected.', '{tot} libres hasta el cobro con tus próximos pagos protegidos.', { tot: `<b class="mv">${fm(sts.safeTotal)}</b>` })
      : L('{tot} remaining in your budget · set your checking balance in Forecast for exact cash-flow safety.', '{tot} disponibles en tu presupuesto · añade tu saldo en Pronóstico para un cálculo exacto.', { tot: `<b class="mv">${fm(sts.safeTotal)}</b>` });

  const nwPill = nw.accounts.length
    ? `<button class="sts-nwpill" data-tab="forecast" data-sub="accounts"><span>${L('Net worth', 'Patrimonio')}</span><b class="mv">${fmCompact(nw.net)}</b></button>`
    : '';

  return `<section class="sts-card${sts.shortfall > 0 ? ' alert-tone' : ''} rise">
    <div class="sts-top">
      <div>
        <p class="kicker">${sts.shortfall > 0 ? '🛟 ' + L('Cash gap ahead', 'Faltante próximo') : '✨ ' + L('Safe to spend', 'Seguro para gastar')}</p>
        ${mainVal}
      </div>
      <div class="sts-meta">
        <span class="sts-pill">${esc(countdown)}</span>
        ${nwPill}
      </div>
    </div>
    <p class="sts-sub">${subText}</p>
    <div class="sts-actions">
      <button class="btn small primary" data-act="quick-add">+ ${L('Log expense', 'Registrar gasto')}</button>
      <button class="btn small" data-tab="forecast" data-sub="cashflow">${sts.source === 'cashflow' ? L('Cash flow', 'Flujo de caja') : L('Set balance', 'Fijar saldo')} →</button>
      ${sts.isNow ? `<button class="btn small ghost" data-act="catch-up">🌿 ${L('Catch up', 'Al día')}</button>` : ''}
    </div>
  </section>`;
}

/* Personal greeting: "Good morning, Ana 👋" plus a one-line read of the day (bills due, logging streak) */
export function greetingCard(T) {
  const S = Store.S;
  const name = (S.settings.name || '').trim();
  const now = getToday();
  const h = now.getHours();
  const hello = h < 5 || h >= 18
    ? (name ? L('Good evening, {name}', 'Buenas noches, {name}', { name: esc(name) }) : L('Good evening', 'Buenas noches'))
    : h < 12
      ? (name ? L('Good morning, {name}', 'Buenos días, {name}', { name: esc(name) }) : L('Good morning', 'Buenos días'))
      : (name ? L('Good afternoon, {name}', 'Buenas tardes, {name}', { name: esc(name) }) : L('Good afternoon', 'Buenas tardes'));
  const bits = [];
  if (T && Store.cur === getCurrentMonthKey(now)) {
    const n = dueSoonList(T).length;
    bits.push(n
      ? (n === 1 ? L('1 bill due this week', '1 pago esta semana') : L('{n} bills due this week', '{n} pagos esta semana', { n }))
      : L('No bills due this week', 'Sin pagos esta semana'));
  }
  const sk = loggingStreak(S, now);
  const streak = sk.days >= 2
    ? `<span class="streak" title="${L('Days in a row with spending logged', 'Días seguidos registrando gastos')}">🔥 ${L('{n}-day logging streak', 'Racha de {n} días', { n: sk.days })}</span>`
    : '';
  const nudge = !sk.today && !S.example
    ? `<button class="link" data-act="quick-add">${sk.days >= 1 ? L('Log today to keep your streak', 'Registra hoy para mantener tu racha') : L('Log today’s first expense', 'Registra tu primer gasto de hoy')} →</button>`
    : '';
  if (!name && !streak && !nudge && !bits.length) return '';
  return `<section class="greet rise">
    <h2>${hello} <span aria-hidden="true">👋</span></h2>
    <p class="mute">${[...bits.map(esc), streak, nudge].filter(Boolean).join('<span class="dotsep" aria-hidden="true"> · </span>')}</p>
  </section>`;
}

function dueSoonList(T) {
  const now = getToday();
  if (Store.cur !== getCurrentMonthKey(now)) return [];
  const t0 = getTodayUTC(now);
  const t7 = t0 + 7 * DAY;
  const list = [];
  for (const it of T.its) {
    if (it.virtual || it.e.paid) continue;
    const e = it.e;
    const validDates = it.dates.filter((d) => d != null);
    const multi = validDates.length > 1;
    const per = ['twice_monthly', 'biweekly', 'weekly', 'every_n_months'].includes(e.freq) ? e.amount : planned(Store.S, e, Store.cur, Store.memo);
    for (const d of validDates) {
      const dStr = ds(d);
      if (d <= t7 && !isOccurrencePaid(e, dStr)) {
        list.push({ d, dStr, e, per, over: d < t0, multi });
      }
    }
  }
  list.sort((a, b) => a.d - b.d);
  return list;
}

function dueSoon(T) {
  const now = getToday();
  if (Store.cur !== getCurrentMonthKey(now)) return '';
  const t7 = getTodayUTC(now) + 7 * DAY;
  const list = dueSoonList(T);
  return `<section class="soon"><div class="secthead"><h2>${L('Coming up this week', 'Esta semana')}</h2><span class="mute">${L('unpaid bills due by', 'pagos pendientes hasta el')} ${sDate(t7)}</span></div>${list.length
    ? `<ul class="dated">${list.map((x) => `<li class="soonrow"><span class="sr-when ${x.over ? 'bad' : 'mute'}">${x.over ? L('Overdue', 'Vencido') : sDate(x.d)}</span><span class="sr-name">${esc(x.e.name)}${x.over ? ` <span class="mute">· ${L('was due', 'vencía el')} ${sDate(x.d)}</span>` : ''}</span><span class="sr-amt num">${fm(x.per)}</span><button class="btn small sr-btn" data-act="mark-paid" data-id="${esc(x.e.sid)}"${x.multi ? ` data-date="${x.dStr}"` : ''}>${L('Mark paid', 'Marcar pagado')}</button></li>`).join('')}</ul>`
    : `<p class="mute" style="margin:0">${L('Nothing unpaid is due in the next 7 days.', 'No hay pagos pendientes en los próximos 7 días.')}</p>`}</section>`;
}

function goalsCard(T) {
  const S = Store.S;
  const cur = Store.cur;
  const g = S.settings.goals;
  if (!g.length) return '';
  const now = getToday();
  const st = dailyStatus(S, cur, now, Store.memo);
  const m = T.m;
  const hasBothSaveGoals = g.includes('save') && g.includes('emergency');
  const row = (k, txt, btn) => `<li><span class="gi" aria-hidden="true">${GOALS[k][0]}</span><div><b>${L(GOALS[k][1], GOALS[k][2])}</b><span class="mute">${txt}</span></div>${btn || ''}</li>`;
  const out = g.map((k) => {
    switch (k) {
      case 'daily':
        return row(
          k,
          st.lines.length
            ? (st.left >= 0
              ? L('{left} left of {plan}', '{left} disponibles de {plan}', { left: fm(st.left), plan: fm(st.plan) }) + (st.perDay ? L(' · about {amt} a day', ' · unos {amt} al día', { amt: fm(st.perDay) }) : '')
              : `<span class="bad">${L('{amt} over your daily budget', '{amt} por encima de tu presupuesto diario', { amt: fm(-st.left) })}</span>`)
            : L('{amt} logged this month', '{amt} registrados este mes', { amt: fm(st.D.total) }),
          `<button class="btn small" data-tab="daily">${L('Daily', 'Diario')}</button>`
        );
      case 'save':
      case 'emergency': {
        const allGs = m.expenses.filter((e) => e.goalTarget > 0);
        const gs = hasBothSaveGoals
          ? allGs.filter((e) => (k === 'emergency' ? EMERGENCY_RE.test(e.name) : !EMERGENCY_RE.test(e.name)))
          : allGs;
        if (gs.length) return ''; // shown with progress rings in the Savings goals card
        if (!gs.length) {
          const emptyHint = k === 'emergency'
            ? L('Add a Savings item named “Emergency fund” with a goal amount to track it here.', 'Añade un ahorro llamado “Fondo de emergencia” con una meta para seguirlo aquí.')
            : L('Add a Savings item with a goal amount to track it.', 'Añade un ahorro con una meta para seguirlo.');
          return row(k, emptyHint, `<button class="btn small" data-act="add-exp" data-cat="Savings">+ ${L('Goal', 'Meta')}</button>`);
        }
        return row(k, gs.map((e) => { const p = goalProgress(S, e, cur, Store.memo); return `${esc(e.name)}: ${Math.min(100, Math.round((p / e.goalTarget) * 100))}% · ${fm(p)} ${L('of', 'de')} ${fm(e.goalTarget)}`; }).join('<br>'));
      }
      case 'debt': {
        const ds_ = m.expenses.filter((e) => e.debtBal != null);
        if (!ds_.length) return row(k, L('Track a debt’s balance to see your payoff date.', 'Sigue el saldo de una deuda para ver cuándo la terminas.'), `<button class="btn small" data-act="add-exp" data-cat="Debt">+ ${L('Debt', 'Deuda')}</button>`);
        const tot = ds_.reduce((s, e) => s + debtStart(S, e, cur, Store.memo), 0);
        return row(k, L('{amt} owed across {n} {word}', '{amt} en {n} {word}', { amt: fm(tot), n: ds_.length, word: pluralWord(ds_.length, 'debt') }), `<button class="btn small" data-tab="forecast" data-sub="debts">${L('Plan', 'Plan')}</button>`);
      }
      case 'bills': {
        const t0 = getTodayUTC(now);
        let n = 0;
        for (const it of T.its) {
          if (it.virtual || it.e.paid) continue;
          for (const d of it.dates) {
            if (d != null && d <= t0 + 7 * DAY && !isOccurrencePaid(it.e, ds(d))) n++;
          }
        }
        return row(k, n ? `<span class="warn">${L('{n} unpaid {word} due within a week', '{n} {word} pendiente esta semana', { n, word: pluralWord(n, 'bill') })}</span>` : L('Nothing unpaid due this week.', 'Nada pendiente esta semana.'));
      }
      case 'live': {
        const sp = r2(T.act + T.loose);
        return row(k, T.income ? (sp <= T.income ? L('Spent {sp} of {inc} income so far', 'Has gastado {sp} de {inc} de ingresos', { sp: fm(sp), inc: fm(T.income) }) : `<span class="bad">${L('Spent {amt} more than you earned', 'Gastaste {amt} más de lo que ganaste', { amt: fm(sp - T.income) })}</span>`) : L('Add your income to compare.', 'Añade tus ingresos para comparar.'));
      }
    }
    return '';
  }).join('');
  if (!out) return '';
  return `<section class="goals"><div class="secthead"><h2>${L('Your goals', 'Tus metas')}</h2><button class="btn small ghost" data-act="settings-budget">${L('Change', 'Cambiar')}</button></div><ul>${out}</ul></section>`;
}

/* Weekly recap: shown Sunday and Monday for the 7 days ending yesterday; dismissible per week */
export function weeklyRecapCard() {
  const S = Store.S;
  if (S.example) return '';
  const now = getToday();
  if (![0, 1].includes(now.getDay())) return '';
  const R = weeklyRecap(S, now);
  if (!R || S.settings.recapSeen === R.id) return '';
  const sk = loggingStreak(S, now);
  const dc = R.topCat ? dcOf(S, R.topCat) : null;
  const change = R.change == null ? ''
    : R.change <= -1 ? `<span class="ok">▼ ${L('{pct}% less than the week before', '{pct}% menos que la semana anterior', { pct: Math.abs(R.change) })}</span>`
      : R.change >= 1 ? `<span class="warn">▲ ${L('{pct}% more than the week before', '{pct}% más que la semana anterior', { pct: R.change })}</span>`
        : `<span class="mute">${L('About the same as the week before', 'Casi igual que la semana anterior')}</span>`;
  const stats = [
    `<div><b>${fm(R.spent)}</b><span>${L('spent', 'gastado')}</span></div>`,
    `<div><b>${R.daysLogged}/7</b><span>${L('days logged', 'días registrados')}</span></div>`,
    `<div><b>${R.billsPaid}</b><span>${R.billsPaid === 1 ? L('bill paid', 'pago hecho') : L('bills paid', 'pagos hechos')}</span></div>`,
    sk.days >= 2 ? `<div><b>🔥 ${sk.days}</b><span>${L('day streak', 'días de racha')}</span></div>` : '',
  ].join('');
  return `<section class="recap rise" aria-label="${L('Your week', 'Tu semana')}">
    <div class="secthead"><h2>📅 ${L('Your week', 'Tu semana')} <span class="mute">${sDate(R.from)} – ${sDate(R.to)}</span></h2><button class="btn small ghost" data-act="recap-dismiss" data-id="${esc(R.id)}">${L('Dismiss', 'Cerrar')}</button></div>
    <div class="recap-stats">${stats}</div>
    <p class="mute">${[change, dc ? L('Most went to {cat} ({amt})', 'Lo que más: {cat} ({amt})', { cat: `${esc(dc.emoji)} ${esc(dcName(dc, getLang()))}`, amt: fm(R.topAmt) }) : ''].filter(Boolean).join(' · ')}</p>
  </section>`;
}

/* Savings goals with progress rings and months to go */
function ring(pct, color) {
  const r = 26;
  const c = 2 * Math.PI * r;
  return `<svg class="gring" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="${r}" class="gring-bg"/><circle cx="32" cy="32" r="${r}" class="gring-fg" style="stroke:${color};stroke-dasharray:${((pct / 100) * c).toFixed(2)} ${c.toFixed(2)}"/></svg><span class="gring-pct">${Math.round(pct)}%</span>`;
}

export function savingsGoalsCard() {
  const S = Store.S;
  const goals = savingsGoals(S, Store.cur, Store.memo);
  if (!goals.length) return '';
  return `<section class="sgoals rise" aria-label="${L('Savings goals', 'Metas de ahorro')}">
    <div class="secthead"><h2>🎯 ${L('Savings goals', 'Metas de ahorro')}</h2><button class="btn small ghost" data-act="add-exp" data-cat="Savings">+ ${L('Goal', 'Meta')}</button></div>
    <ul>${goals.map((g) => `<li>
      <div class="gring-wrap">${ring(g.pct, catColor(S, g.cat))}</div>
      <div class="sg-txt"><b>${esc(g.name)}</b><span class="mute">${fm(g.saved)} ${L('of', 'de')} ${fm(g.target)}</span>
        <span class="sg-eta${g.monthsLeft === 0 ? ' ok' : ''}">${g.monthsLeft === 0 ? '🎉 ' + L('Goal reached!', '¡Meta lograda!') : g.monthsLeft == null ? L('Set a monthly amount to see when you’ll get there', 'Pon un monto mensual para ver cuándo lo lograrás') : L('About {m} to go at {amt}/month', 'Unos {m} más a {amt}/mes', { m: moN(g.monthsLeft), amt: fm(g.monthly) })}</span></div>
      <button class="btn small" data-act="edit-exp" data-id="${esc(g.sid)}">${L('Edit', 'Editar')}</button>
    </li>`).join('')}</ul>
  </section>`;
}

function dailyCard() {
  const S = Store.S;
  const cur = Store.cur;
  const lang = getLang();
  const now = getToday();
  const todayStr = getTodayStr(now);
  const st = dailyStatus(S, cur, now, Store.memo);
  const D = st.D;
  const cats = Object.entries(D.byCat).sort((a, b) => b[1].sum - a[1].sum).slice(0, 4);
  const mx = Math.max(1, ...cats.map((c) => c[1].sum));
  const td = D.byDay[todayStr];
  return `<section class="dcard2"><div class="secthead"><h2>📅 ${L('Daily spending', 'Gastos diarios')}</h2><button class="btn small" data-tab="daily">${L('Open Daily', 'Abrir Diario')}</button></div>
    <div class="figs"><div class="fig"><b>${fm(D.total)}</b><span>${L('{n} {word} this month', '{n} {word} este mes', { n: D.n, word: pluralWord(D.n, 'entry') })}</span></div>
    <div class="fig">${st.lines.length ? `<b class="${st.left < 0 ? 'bad' : ''}">${fm(Math.abs(st.left))}</b><span>${st.left < 0 ? L('over the daily budget', 'por encima del presupuesto diario') : st.perDay ? L('left · {amt}/day', 'disponible · {amt}/día', { amt: fm(st.perDay) }) : L('left in the daily budget', 'disponible en el presupuesto diario')}</span>` : `<b>${fm(td ? td.sum : 0)}</b><span>${L('today', 'hoy')}</span>`}</div></div>
    ${cats.length ? `<div class="bars" style="margin-top:14px">${cats.map(([id, v]) => { const dc = dcOf(S, id); return `<div class="brow"><span><span aria-hidden="true">${esc(dc.emoji)}</span> ${esc(dcName(dc, lang))}</span><div class="track"><i style="width:${Math.max(0, (v.sum / mx) * 100)}%;background:${esc(dc.color)}"></i></div><small>${fm(v.sum)}</small></div>`; }).join('')}</div>` : `<p class="mute" style="margin:12px 0 0">${L('Nothing logged yet. Tap + to add today’s first expense.', 'Nada registrado aún. Toca + para añadir el primer gasto de hoy.')}</p>`}
    ${limitBox(cur)}
    ${D.loose > 0.004 ? `<p class="mute" style="font-size:13px;margin:10px 0 0">${L('{amt} isn’t counted toward a budget line.', '{amt} no cuentan para ninguna partida.', { amt: fm(D.loose) })} <button class="link" data-act="settings-daily" style="color:var(--acc)">${L('Link it', 'Vincular')}</button></p>` : ''}</section>`;
}

function zeroBasedPraise(currency) {
  if (currency === 'EUR') return L('Every euro has a job this month.', 'Cada euro tiene una tarea este mes.');
  if (currency === 'USD' || currency === 'CAD') return L('Every dollar has a job this month.', 'Cada dólar tiene una tarea este mes.');
  if (currency === 'RUB') return L('Every ruble has a job this month.', 'Cada rublo tiene una tarea este mes.');
  return L('All of your income has a job this month.', 'Todo tu ingreso tiene una tarea este mes.');
}

/* For people using the app without an account: one gentle, dismissible invitation */
function accountInvite() {
  const st = Store.S.settings;
  if (!CLOUD_ENABLED || Cloud.user || Cloud.status === 'connecting' || Store.S.example || st.acctNudgeOff || !st.onboarded) return '';
  return `<div class="acct-invite"><span class="ai-ic" aria-hidden="true">☁️</span><p><b>${L('Keep your budget safe on every device', 'Ten tu presupuesto seguro en todos tus dispositivos')}</b>${L('Create a free account in under a minute. You can share it with a partner too.', 'Crea una cuenta gratis en menos de un minuto. También puedes compartirla con tu pareja.')}</p><button class="btn small primary" data-act="acct-create">${L('Create account', 'Crear cuenta')}</button><button class="ai-x" data-act="acct-later" aria-label="${L('Not now', 'Ahora no')}">×</button></div>`;
}

export function vHome() {
  const S = Store.S;
  const cur = Store.cur;
  const T = totals(S, cur, Store.memo);
  const m = T.m;
  if (!hasData(m)) return greetingCard(null) + accountInvite() + emptyCard() + (m.daily && m.daily.length ? dailyCard() : '');

  const L_ = T.left;
  const say = Math.abs(L_) < 0.005
    ? zeroBasedPraise(S.settings.currency)
    : L_ > 0
      ? L('still needs a job. Put it toward savings, debt or a goal so it doesn’t drift away.', 'aún no tiene destino. Ponlo en ahorro, deudas o una meta para que no se te escape.')
      : L('more planned than you’ll bring in. Trim an expense or add income.', 'más previsto de lo que vas a ingresar. Recorta un gasto o añade ingresos.');

  const base = Math.max(T.income, T.plan, 1);
  const segs = S.settings.categories.map((c) => ({ c, v: T.byCat[c]?.plan || 0 })).filter((s) => s.v > 0);
  for (const c in T.byCat) if (!S.settings.categories.includes(c) && T.byCat[c].plan > 0) segs.push({ c, v: T.byCat[c].plan });

  const pctOfInc = (v) => (T.income > 0 ? Math.round((v / T.income) * 100) : Math.round((v / base) * 100));
  const bar = segs.map((s) => `<button type="button" class="seg" data-mseg="${esc(s.c)}" data-amt="${s.v}" data-pct="${pctOfInc(s.v)}" aria-pressed="false" style="width:${(s.v / base) * 100}%;background:${catColor(S, s.c)}" aria-label="${esc(tc(s.c))}: ${fm(s.v)}"></button>`).join('')
    + (L_ > 0.005 ? `<button type="button" class="seg free" data-mseg="__free" data-amt="${L_}" data-pct="${pctOfInc(L_)}" aria-pressed="false" style="width:${(L_ / base) * 100}%" aria-label="${L('Left to assign', 'Por asignar')}: ${fm(L_)}"></button>` : '')
    + (L_ < -0.005 && T.income > 0 ? `<div class="line" style="left:${(T.income / base) * 100}%" title="${L('Income', 'Ingresos')} ${fm(T.income)}"></div>` : '');

  const legend = segs.map((s) => `<li><button type="button" data-mseg="${esc(s.c)}" data-amt="${s.v}" data-pct="${pctOfInc(s.v)}" aria-pressed="false"><i class="dot" style="background:${catColor(S, s.c)}"></i>${esc(tc(s.c))} <span class="mute">${fm(s.v)}</span></button></li>`).join('')
    + (L_ > 0.005 ? `<li><button type="button" data-mseg="__free" data-amt="${L_}" data-pct="${pctOfInc(L_)}" aria-pressed="false"><i class="dot" style="background:repeating-linear-gradient(135deg,var(--acc) 0 2px,var(--soft) 2px 5px)"></i>${L('Left to assign', 'Por asignar')} <span class="mute">${fm(L_)}</span></button></li>` : '')
    + (L_ < -0.005 ? `<li><i class="dot" style="background:var(--ink);width:3px"></i>${L('Your income', 'Tus ingresos')} <span class="mute">${fm(T.income)}</span></li>` : '');

  const pace = monthPace(cur);
  const paceTitle = pace ? L('Month pace: day {d} of {n} ({pct}%)', 'Ritmo del mes: día {d} de {n} ({pct}%)', { d: pace.day, n: pace.totalDays, pct: pace.pct }) : '';
  const carryByCat = {};
  for (const it of T.its) {
    if (it.virtual || !it.e.rollover) continue;
    const c = envelopeCarry(S, it.e, cur, Store.memo);
    if (c > 0) carryByCat[it.e.cat] = r2((carryByCat[it.e.cat] || 0) + c);
  }
  const cats = Object.entries(T.byCat).filter(([c, v]) => v.plan > 0 || v.act > 0 || (carryByCat[c] || 0) > 0);
  const mx = Math.max(1, ...cats.map(([c, v]) => Math.max(r2(v.plan + (carryByCat[c] || 0)), v.act)));
  const pva = cats.map(([c, v]) => {
    const carry = carryByCat[c] || 0;
    const avail = r2(v.plan + carry);
    const over = v.act > avail + 0.004;
    const planW = Math.max(0, (avail / mx) * 100);
    const actW = Math.max(0, (v.act / mx) * 100);
    const paceMark = pace && avail > 0 && planW >= 6
      ? `<em class="pace-mark" style="left:${(planW * pace.pct) / 100}%" title="${esc(paceTitle)}" aria-hidden="true"></em>`
      : '';
    return `<div class="brow"><span>${esc(tc(c))}</span><div class="track" role="img" aria-label="${esc(tc(c))}: ${fm(v.act)} / ${fm(avail)}"><i class="plan" style="width:${planW}%;background:${catColor(S, c)}"></i><i style="width:${actW}%;background:${over ? 'var(--bad)' : catColor(S, c)}"></i>${paceMark}</div><small>${fm(v.act)} ${L('of', 'de')} ${fm(avail)}${carry > 0 ? ` <span class="mute">(+${fm(carry)} 🔄)</span>` : ''}${over ? ` · <span class="bad">${L('over', 'de más')}</span>` : ''}</small></div>`;
  }).join('');

  const pcRows = T.pcs.filter((p) => p.amount > 0).map((p) => {
    const u = T.used[p.key];
    const lft = r2(p.amount - u);
    const pct = Math.min(100, (u / p.amount) * 100);
    return `<div class="brow"><span>${esc(pcName(p))}</span><div class="track"><i style="width:${pct}%;background:${lft < -0.004 ? 'var(--bad)' : 'var(--acc)'}"></i></div><small>${lft < -0.004 ? `<span class="bad">${fm(-lft)} ${L('over', 'de más')}</span>` : `${fm(lft)} ${L('left of', 'libres de')} ${fm(p.amount)}`}</small></div>`;
  }).join('') || `<p class="mute">${L('No paychecks this month.', 'No hay cobros este mes.')}</p>`;

  const dated = [];
  for (const it of T.its) {
    if (it.virtual) continue;
    const e = it.e;
    it.dates.forEach((t) => {
      if (t != null) dated.push({ t, done: isOccurrencePaid(e, ds(t)), e, amt: ['every_n_months', 'twice_monthly', 'biweekly', 'weekly'].includes(e.freq) ? e.amount : planned(S, e, cur, Store.memo) });
    });
  }
  dated.sort((a, b) => a.t - b.t);
  const dl = dated.map((x) => `<li class="${x.done ? 'done' : ''}"><span class="mute">${sDate(x.t)}</span><span>${esc(x.e.name)}${x.e.freq === 'every_n_months' ? ` <span class="badge acc">${L('from fund', 'del fondo')}</span>` : ''}</span><span class="num">${fm(x.amt)}</span></li>`).join('')
    || `<li class="mute" style="display:block">${L('No bills have due dates this month.', 'Ningún pago tiene fecha este mes.')}</li>`;
  const npc = T.pcs.filter((p) => !p.carry).length;

  return `${greetingCard(T)}${accountInvite()}${weeklyRecapCard()}${catchUpCard()}
    ${safeToSpendCard()}
    ${savingsGoalsCard()}
    <section class="hero rise">
      <div><p class="kicker">${L_ < -0.005 ? L('Over plan', 'Por encima del plan') : L('Left to assign', 'Por asignar')} · ${kLabel(cur)}</p><div class="big${L_ < -0.005 ? ' neg' : ''}">${fm(Math.abs(L_))}</div><p class="say">${Math.abs(L_) < 0.005 ? say : `<b class="mv">${fm(Math.abs(L_))}</b> ${say}`}</p>${L_ > 0.005 ? `<button type="button" class="btn small primary" data-act="assign-leftover" style="margin-top:10px">🎯 ${L('Give {amt} a job', 'Asignar {amt}', { amt: fm(L_) })} →</button>` : ''}</div>
      <div class="figs">
        <div class="fig"><b>${fm(T.income)}</b><span>${L('Income', 'Ingresos')} · ${npc} ${plural(npc, 'paycheck', 'paychecks', 'cobro', 'cobros')}</span></div>
        <div class="fig"><b>${fm(T.plan)}</b><span>${L('Planned', 'Previsto')} · ${m.expenses.length} ${pluralWord(m.expenses.length, 'item')}</span></div>
        <div class="fig"><b>${fm(T.act + T.loose)}</b><span>${L('Spent so far', 'Gastado hasta ahora')}${T.loose > 0.004 ? ` · ${L('incl.', 'incl.')} ${fm(T.loose)} ${L('unbudgeted', 'sin partida')}` : ` · ${T.nAct} ${L('of', 'de')} ${m.expenses.length}`}</span></div>
        <div class="fig"><b class="${T.unassigned > 0.005 ? 'warn' : ''}">${fm(Math.max(0, T.unassigned))}</b><span>${L('Not on a paycheck yet', 'Sin cobro asignado')}</span></div>
      </div>
    </section>
    ${extraChecks(S, cur, 1).map((x) => `<p class="xnote">${L('<b>{name} pays {c} times this month</b>, {extra} more than usual. Good time to put it toward savings or a debt.', '<b>{name} paga {c} veces este mes</b>, {extra} más de lo habitual. Buen momento para ahorrar o pagar una deuda.', { name: esc(x.i.name), c: x.c, extra: fm(x.extra) })}</p>`).join('')}
    ${dueSoon(T)}${lateBox(T)}
    <section class="moneybar rise" aria-label="${L('Where this month’s money goes', 'A dónde va el dinero este mes')}">
      <div class="mbar" id="mbar">${bar}</div>
      <div class="chart-readout" id="mbarReadout" hidden></div>
      <ul class="legend">${legend}</ul>
    </section>
    <div class="grid2 sect">${goalsCard(T)}${dailyCard()}</div>
    <div class="grid2 sect">
      <section class="card-panel"><div class="secthead"><h2>${L('Planned vs. spent', 'Previsto vs. gastado')}</h2>${pace ? `<span class="mute" style="font-size:12.5px">${L('Day {d}/{n}', 'Día {d}/{n}', { d: pace.day, n: pace.totalDays })}</span>` : ''}</div><div class="bars">${pva || `<p class="mute">${L('Add expenses to see this.', 'Añade gastos para ver esto.')}</p>`}</div><p class="mute" style="font-size:13px;margin-bottom:0">${L('Light bar is planned, solid bar is spent. Daily spending is included.', 'La barra clara es lo previsto y la sólida lo gastado. Incluye los gastos diarios.')}${pace ? ' ' + L('The tick marks today’s pace.', 'La marca indica el ritmo de hoy.') : ''}</p></section>
      <section class="card-panel"><div class="secthead"><h2>${L('Paychecks', 'Cobros')}</h2><button class="btn small" data-tab="plan" data-sub="paychecks">${L('Assign bills', 'Asignar pagos')}</button></div><div class="bars">${pcRows}</div></section>
    </div>
    <section class="sect card-panel"><div class="secthead"><h2>${L('Bills with due dates', 'Pagos con fecha')}</h2>${dated.length ? `<button class="btn small" data-act="export-ics">📅 ${L('Add to Calendar (.ics)', 'Añadir al calendario (.ics)')}</button>` : ''}</div><ul class="dated">${dl}</ul></section>
    <footer class="fb-footer">
      <span class="mute">💬 ${L('Have an idea or spotted a bug?', '¿Tienes una idea o viste un error?')}</span>
      <button class="btn small" data-act="feedback">${L('Send feedback', 'Enviar comentarios')}</button>
    </footer>`;
}

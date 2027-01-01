/* Hub 4: Forecast — Sub-tabs: Cash Flow (scrubber + Cash-Gap Rescue + What-If) · Calendar · Goals · Debts · Accounts */
import { ACCOUNT_TYPES } from '../constants.js';
import {
  addM, cap, dfmt, dim, ds, esc, fm, fmCompact, getToday, getTodayStr, kLabel, kp, kShort, L, lDate, mName, moN, pluralWord, r2, sDate, wdShort, wk0,
} from '../i18n.js';
import {
  accountSpendMap, cashflow, cashGapRescue, catColor, cfStart, debtPlan, debtStart, fund, fundStart, getMonth, goalProgress,
  hasData, isOccurrencePaid, monthlyAvg, netWorthSummary, payoff, planned, simulateCashflow, totals,
} from '../math.js';
import { Store } from '../storage.js';
import { emptyCard } from './home.js';

export const extraVals = {};
export const DebtSimUI = {
  strategy: 'avalanche', // 'avalanche' | 'snowball'
  extra: '',
};
export const BillCalUI = {
  selDay: null,
};
export const WhatIfUI = {
  open: false,
  incomeDelta: '',
  expenseDelta: '',
  oneTimeAmt: '',
  oneTimeDay: '15',
};

export function whatIf(e, B, P, base, x) {
  if (!(x > 0)) return L('Type an amount to see how much sooner you’d be debt-free.', 'Escribe un monto para ver cuánto antes terminarías de pagar.');
  const po = payoff(B, e.debtApr, P + x);
  if (!po) return '';
  if (!base) {
    return L('Paying {amt} a month clears it in {mo}, by {date}.', 'Pagando {amt} al mes la terminas en {mo}, en {date}.', {
      amt: fm(P + x),
      mo: moN(po.n),
      date: kLabel(addM(Store.cur, po.n - 1)),
    });
  }
  const sv = base.n - po.n;
  return L('Done by {date}: <b>{mo} sooner</b>, and you’d save <b>{int}</b> in interest.', 'Terminada en {date}: <b>{mo} antes</b>, y ahorrarías <b>{int}</b> en intereses.', {
    date: kLabel(addM(Store.cur, po.n - 1)),
    mo: moN(sv),
    int: fm(base.int - po.int),
  });
}

export function renderDebtSimSummary(rows, cur) {
  const live = rows.filter((r) => r.B > 0.005);
  if (!live.length) return '';
  const debtsInput = live.map((r) => ({ sid: r.e.sid, name: r.e.name, balance: r.B, apr: +r.e.debtApr || 0, minPay: r.P }));
  const extra = Math.max(0, +DebtSimUI.extra || 0);
  const strat = DebtSimUI.strategy;
  const plan = debtPlan(debtsInput, strat, extra);
  const otherStrat = strat === 'avalanche' ? 'snowball' : 'avalanche';
  const other = debtPlan(debtsInput, otherStrat, extra);
  const base = debtPlan(debtsInput, 'none', 0);

  if (plan.stalled || !plan.months) {
    return `<p class="bad" style="margin:12px 0 0">${L('Total monthly payments do not cover interest yet. Raise payments or add an extra monthly amount above.', 'Los pagos mensuales aún no cubren los intereses. Sube los pagos o añade un extra mensual arriba.')}</p>`;
  }

  const freeDate = kLabel(addM(cur, Math.max(0, plan.months - 1)));
  const savedInt = !base.stalled ? r2(Math.max(0, base.interest - plan.interest)) : 0;
  const savedMo = !base.stalled && base.months ? Math.max(0, base.months - plan.months) : 0;

  let compareNote = '';
  if (live.length > 1 && !other.stalled) {
    const diff = r2(other.interest - plan.interest);
    if (diff > 1) {
      compareNote = strat === 'avalanche'
        ? L('Avalanche saves <b>{amt}</b> more in interest than Snowball.', 'Avalancha ahorra <b>{amt}</b> más en intereses que Bola de nieve.', { amt: fm(diff) })
        : L('Snowball pays off your first debt faster, while Avalanche would save <b>{amt}</b> more in interest.', 'Bola de nieve liquida tu primera deuda antes, mientras que Avalancha ahorraría <b>{amt}</b> más en intereses.', { amt: fm(-diff) });
    } else if (diff < -1) {
      compareNote = L('Snowball pays off your first debt faster, while Avalanche would save <b>{amt}</b> more in interest.', 'Bola de nieve liquida tu primera deuda antes, mientras que Avalancha ahorraría <b>{amt}</b> más en intereses.', { amt: fm(-diff) });
    } else {
      compareNote = L('Both strategies cost about the same in interest for your debts.', 'Ambas estrategias cuestan casi lo mismo en intereses con tus deudas.');
    }
  }

  const orderHtml = plan.order.map((d, idx) =>
    `<li><span class="sim-step">${idx + 1}</span><b>${esc(d.name)}</b><span class="mute">${d.apr}% ${L('APR', 'TAE')}</span><span class="num">${d.paidMonth ? kShort(addM(cur, d.paidMonth - 1)) : '—'}</span></li>`
  ).join('');

  return `<div class="figs cf3" style="margin-top:14px">
      <div class="fig"><b>${esc(freeDate)}</b><span>${L('Debt-free in {mo}', 'Sin deudas en {mo}', { mo: moN(plan.months) })}</span></div>
      <div class="fig"><b>${fm(plan.interest)}</b><span>${L('Total interest with rollover', 'Intereses totales con arrastre')}</span></div>
      <div class="fig"><b class="${savedInt > 0.5 || savedMo > 0 ? 'ok' : ''}">${savedInt > 0.5 ? fm(savedInt) : fm(0)}</b><span>${savedMo > 0 ? L('Saved · {mo} sooner', 'Ahorrado · {mo} antes', { mo: moN(savedMo) }) : L('Interest saved vs. minimums', 'Intereses ahorrados vs. mínimos')}</span></div>
    </div>
    ${compareNote ? `<p class="mute" style="margin:10px 0 0;font-size:14px">${compareNote}</p>` : ''}
    ${plan.order.length > 1 ? `<ol class="sim-order">${orderHtml}</ol>` : ''}`;
}

export function renderWhatIfResult(S, cur, start) {
  const res = simulateCashflow(S, cur, start, WhatIfUI, Store.memo);
  if (!res.hasChange) {
    return `<p class="mute" style="margin:10px 0 0;font-size:13.5px">${L('Enter a change above (or tap a preset) to see how it affects your lowest balance and month-end cash without changing your real budget.', 'Escribe un cambio arriba (o toca un ejemplo) para ver cómo afecta tu punto más bajo y tu saldo final sin cambiar tu presupuesto real.')}</p>`;
  }
  const fmtD = (d) => (Math.abs(d) < 0.005 ? fm(0) : `${d > 0 ? '+' : '−'}${fm(Math.abs(d))}`);
  return `<div class="figs cf3" style="margin-top:12px">
    <div class="fig"><b class="${res.sim.low.v < -0.004 ? 'bad' : ''}">${fm(res.sim.low.v)}</b><span>${L('Simulated lowest', 'Mínimo simulado')} (${fmtD(res.lowDelta)})</span></div>
    <div class="fig"><b>${fm(res.sim.end)}</b><span>${L('Simulated month end', 'Cierre simulado')} (${fmtD(res.endDelta)})</span></div>
    <div class="fig"><b class="${res.sim.low.v < -0.004 ? 'bad' : 'ok'}">${res.sim.low.v < -0.004 ? L('Overdraft dip', 'Saldo negativo') : L('Stays positive', 'Sigue en positivo')}</b><span>${res.sim.low.v < -0.004 ? L('Dips below zero on {date}', 'Baja de cero el {date}', { date: sDate(res.sim.low.t) }) : L('No cash gap in this scenario', 'Sin descubierto en este escenario')}</span></div>
  </div>`;
}

function vCashflow() {
  const S = Store.S;
  const cur = Store.cur;
  const m = getMonth(S, cur);
  if (!hasData(m)) return emptyCard();
  const st = cfStart(S, cur, Store.memo, Store.cfMemo);
  const start = st ? st.v : 0;
  const C = cashflow(S, cur, start, Store.memo);
  const [y, mo] = kp(cur);
  const off = (new Date(Date.UTC(y, mo, 1)).getUTCDay() - wk0() + 7) % 7;
  const lowDay = C.low.v < start - 0.004 ? C.low.t : null;

  const cells = wdShort().map((w) => `<div class="cal-h">${w}</div>`).join('')
    + '<div class="cal-c blank"></div>'.repeat(off)
    + C.days.map((d) => {
      const evs = d.evs.length > 5 ? [...d.evs.slice(0, 4), { name: L('+{n} more', '+{n} más', { n: d.evs.length - 4 }), amt: 0, more: true }] : d.evs;
      return `<div class="cal-c${d.end < -0.004 ? ' neg' : ''}${d.t === lowDay ? ' low' : ''}"><span class="dn">${d.d}</span>${evs.map((x) => `<span class="ev ${x.amt > 0 ? 'in' : ''}${x.paid ? ' paid' : ''}" title="${esc(x.name)} ${fm(x.amt)}"><i>${esc(x.name)}</i>${x.more ? '' : `<b>${x.amt > 0 ? '+' : '−'}${fm(Math.abs(x.amt))}</b>`}</span>`).join('')}${d.evs.length ? `<span class="eb">${fm(d.end)}</span>` : ''}</div>`;
    }).join('');

  const agenda = C.days.filter((d) => d.evs.length).map((d) => `<li class="${d.end < -0.004 ? 'neg' : ''}"><div class="ad"><b>${cap(dfmt(d.t, { weekday: 'short' }).replace('.', ''))}</b><span>${d.d}</span></div><div>${d.evs.map((x) => `<div class="ae${x.paid ? ' paid' : ''}"><span>${esc(x.name)}</span><span class="num ${x.amt > 0 ? 'ok' : ''}">${x.amt > 0 ? '+' : '−'}${fm(Math.abs(x.amt))}</span></div>`).join('')}<div class="ab">${L('Balance', 'Saldo')} ${fm(d.end)}</div></div></li>`).join('');
  const nextName = mName(kp(addM(cur, 1))[1]);
  const rescue = cashGapRescue(S, cur, start, Store.memo);

  const rescueHtml = rescue
    ? `<div class="alert rescue-box">
        <b>🛟 ${L('Cash-gap rescue: balance dips {amt} below {zero} on {date}', 'Rescate de caja: el saldo baja {amt} de {zero} el {date}', { amt: fm(rescue.deficit), zero: fm(0), date: sDate(rescue.dipDate) })}</b>
        <p style="margin:6px 0 8px;font-size:14px">${rescue.nextPay
          ? L('Your next paycheck arrives on {date}. Here’s what pushes checking negative before then:', 'Tu próximo cobro llega el {date}. Esto es lo que deja la cuenta en negativo antes:', { date: sDate(rescue.nextPay.t) })
          : L('Move a bill to a later paycheck, pay it from last month’s paychecks, or trim flexible spending by {amt}.', 'Pasa un pago a otro cobro, págalo con el mes anterior o recorta {amt} en gastos variables.', { amt: fm(rescue.deficit) })}</p>
        ${rescue.culprits.length ? `<ul class="rescue-list">${rescue.culprits.map((c) => `<li>
          <span><b>${esc(c.name)}</b> <span class="mute">· ${L('due', 'vence')} ${sDate(c.due)} · <span class="mv">${fm(c.amt)}</span></span></span>
          <span class="row"><button class="btn small" data-act="assign" data-id="${esc(c.key)}">${L('Reassign', 'Reasignar')}</button><button class="btn small ghost" data-act="edit-exp" data-id="${esc(c.sid)}">${c.canAhead ? L('Pay from last month', 'Pagar del mes anterior') : L('Edit', 'Editar')}</button></span>
        </li>`).join('')}</ul>` : ''}
      </div>`
    : '';

  const wfPanel = `<section class="card-panel whatif-box" style="margin:16px 0">
    <div class="secthead" style="margin-bottom:${WhatIfUI.open ? '10px' : '0'}">
      <h3 style="margin:0">🧪 ${L('What-If cash flow simulator', 'Simulador de flujo “¿Qué pasaría si…?”')}</h3>
      <button type="button" class="btn small" data-act="wf-toggle" aria-expanded="${WhatIfUI.open}">${WhatIfUI.open ? L('Hide', 'Ocultar') : L('Try a scenario', 'Probar escenario')}</button>
    </div>
    ${WhatIfUI.open ? `
      <div class="fchips" style="margin-bottom:10px">
        <button type="button" class="fchip" data-act="wf-preset" data-id="inc-500">−500 ${L('income', 'ingresos')}</button>
        <button type="button" class="fchip" data-act="wf-preset" data-id="exp+200">+200 ${L('bill', 'gasto')}</button>
        <button type="button" class="fchip" data-act="wf-preset" data-id="once1000">1,000 ${L('one-time', 'único')}</button>
        <button type="button" class="fchip" data-act="wf-reset">${L('Reset', 'Reiniciar')}</button>
      </div>
      <div class="wf-grid">
        <label>${L('Income change (+/−)', 'Cambio en ingresos (+/−)')}<input type="number" step="50" inputmode="decimal" data-wf="incomeDelta" value="${esc(WhatIfUI.incomeDelta)}" placeholder="-500"></label>
        <label>${L('Monthly bills change (+/−)', 'Cambio en gastos (+/−)')}<input type="number" step="25" inputmode="decimal" data-wf="expenseDelta" value="${esc(WhatIfUI.expenseDelta)}" placeholder="200"></label>
        <label>${L('One-time expense', 'Gasto puntual')}<input type="number" step="50" min="0" inputmode="decimal" data-wf="oneTimeAmt" value="${esc(WhatIfUI.oneTimeAmt)}" placeholder="1000"></label>
        <label>${L('On day', 'El día')}<input type="number" min="1" max="31" inputmode="numeric" data-wf="oneTimeDay" value="${esc(WhatIfUI.oneTimeDay)}" placeholder="15"></label>
      </div>
      <div id="wfOut">${renderWhatIfResult(S, cur, start)}</div>` : ''}
  </section>`;

  return `<div class="secthead"><h2>${L('Cash flow for', 'Flujo de caja de')} ${kLabel(cur)}</h2></div>
    <div class="cfin">
      <label>${L('Checking balance on {m} 1', 'Saldo en cuenta el 1 de {ml}', { m: mName(mo), ml: mName(mo).toLowerCase() })}<input type="number" step="0.01" inputmode="decimal" data-startbal="1" value="${m.startBal != null ? m.startBal : ''}" placeholder="${st ? st.v.toFixed(2) : '0.00'}"></label>
      <p class="mute">${m.startBal != null ? L('Paychecks are added and bills are taken out on their dates. Daily expenses come out on the day you logged them.', 'Los cobros se suman y los pagos se restan en sus fechas. Los gastos diarios salen el día en que los registraste.') : st ? L('Estimated from where {m} ends. Type your real balance to correct it.', 'Estimado a partir del cierre de {m}. Escribe tu saldo real para corregirlo.', { m: esc(kLabel(st.from)) }) : L('Type what’s in your checking account on the 1st to see your real day-by-day balance. Until then it starts at {zero}.', 'Escribe lo que tienes en la cuenta el día 1 para ver tu saldo real día a día. Hasta entonces empieza en {zero}.', { zero: fm(0) })}</p>
    </div>
    <div class="figs cf3">
      <div class="fig"><b class="${C.low.v < -0.004 ? 'bad' : ''}">${fm(C.low.v)}</b><span>${L('Lowest point', 'Punto más bajo')}${lowDay ? ' · ' + sDate(lowDay) : L(' · the 1st', ' · el día 1')}</span></div>
      <div class="fig"><b>${fm(C.end)}</b><span>${L('Ends the month at', 'Termina el mes en')}</span></div>
      ${C.reserved > 0 ? `<div class="fig"><b>${fm(C.reserved)}</b><span>${L('Of that, set aside for {m} bills', 'De eso, apartado para pagos de {ml}', { m: esc(nextName), ml: esc(nextName.toLowerCase()) })}</span></div>` : `<div class="fig"><b>${fm(r2(C.end - start))}</b><span>${L('Change over the month', 'Cambio en el mes')}</span></div>`}
    </div>
    ${rescueHtml}
    ${wfPanel}
    <div class="chart-readout" id="cfReadout" style="margin-top:18px"></div>
    <div class="cfchart" role="img" aria-label="${L('Checking balance through the month', 'Saldo de la cuenta durante el mes')}: ${fm(start)} → ${fm(C.end)}"><svg id="cfsvg"></svg></div>
    <div class="cal">${cells}</div><ol class="agenda">${agenda}</ol>
    <p class="mute" style="font-size:13px">${L('Money for bills that come every few months is shown leaving checking on the paycheck that funds it, as if you move it to savings.', 'El dinero para pagos que llegan cada varios meses sale de la cuenta con el cobro que lo financia, como si lo pasaras a ahorros.')} ${C.loose ? L('Items with no paycheck assigned are shown on the 1st.', 'Lo que no tiene cobro asignado aparece el día 1.') : ''}</p>`;
}

export function getDebtRows() {
  const S = Store.S;
  const cur = Store.cur;
  const m = getMonth(S, cur);
  const list = m.expenses.filter((e) => e.debtBal != null);
  return list.map((e) => {
    const B = debtStart(S, e, cur, Store.memo);
    const P = r2(monthlyAvg(e));
    return { e, B, P, po: payoff(B, e.debtApr, P) };
  });
}

function vDebts() {
  const S = Store.S;
  const cur = Store.cur;
  const m = getMonth(S, cur);
  const list = m.expenses.filter((e) => e.debtBal != null);
  const untracked = m.expenses.filter((e) => e.cat === 'Debt' && e.debtBal == null);
  const add = untracked.length
    ? `<p class="mute" style="font-size:14px">${L('Not tracked yet:', 'Sin seguimiento aún:')} ${untracked.map((e) => `<button class="link" data-act="edit-exp" data-id="${esc(e.sid)}" style="color:var(--acc)">${esc(e.name)}</button>`).join(', ')}. ${L('Open one and tick “Track the balance and interest”.', 'Abre una y marca “Seguir el saldo y los intereses”.')}</p>`
    : '';
  if (!list.length) {
    return `<div class="empty"><h2>${L('Track what you owe', 'Sigue lo que debes')}</h2><p>${L('Add a bill in the Debt category, tick “Track the balance and interest”, and enter the balance and rate. You’ll see your payoff date, the interest left, and how much sooner extra payments get you there.', 'Añade un pago en la categoría Deudas, marca “Seguir el saldo y los intereses” y escribe el saldo y la tasa. Verás cuándo terminas, los intereses que faltan y cuánto antes llegas pagando de más.')}</p><div class="row"><button class="btn primary" data-act="add-exp" data-cat="Debt">${L('+ Add a debt', '+ Añadir una deuda')}</button></div>${add}</div>`;
  }
  const rows = getDebtRows();
  const tot = r2(rows.reduce((s, r) => s + r.B, 0));
  const totP = r2(rows.reduce((s, r) => s + r.P, 0));
  const totI = r2(rows.reduce((s, r) => s + (r.po ? r.po.int : 0), 0));
  const never = rows.filter((r) => !r.po);
  const maxN = Math.max(1, ...rows.map((r) => (r.po ? r.po.n : 0)));
  const free = never.length ? null : maxN;
  const live = rows.filter((r) => r.B > 0.005);

  const simCard = live.length
    ? `<section class="sect debt-sim">
        <div class="secthead">
          <h2>${L('Payoff strategy simulator', 'Simulador de estrategia')}</h2>
          <div class="fchips" role="group">
            <button type="button" class="fchip" data-act="debt-strat" data-id="avalanche" aria-pressed="${DebtSimUI.strategy === 'avalanche'}">🏔 ${L('Avalanche (least interest)', 'Avalancha (menos intereses)')}</button>
            <button type="button" class="fchip" data-act="debt-strat" data-id="snowball" aria-pressed="${DebtSimUI.strategy === 'snowball'}">⛄ ${L('Snowball (quick wins)', 'Bola de nieve (victorias rápidas)')}</button>
          </div>
        </div>
        <p class="mute" style="margin:0 0 12px;font-size:14px">${L('As each debt is paid off, its monthly payment automatically rolls into the next one.', 'A medida que terminas cada deuda, su pago mensual pasa automáticamente a la siguiente.')}</p>
        <label class="wi">${L('Extra budget across all debts each month', 'Presupuesto extra mensual para todas las deudas')} <input type="number" step="10" min="0" inputmode="decimal" data-debt-extra="1" value="${esc(DebtSimUI.extra)}" placeholder="100"></label>
        <div id="debtSimOut">${renderDebtSimSummary(rows, cur)}</div>
      </section>`
    : '';

  const tl = rows.map((r) => `<div class="brow"><span>${esc(r.e.name)}</span><div class="track" style="height:18px"><i style="width:${r.po ? Math.max(2, (r.po.n / maxN) * 100) : 100}%;background:${r.po ? catColor(S, 'Debt') : 'var(--bad)'}"></i></div><small>${r.B <= 0.005 ? L('Paid off', 'Pagada') : r.po ? `${kShort(addM(cur, r.po.n - 1))} · ${r.po.n} ${L('mo', 'm')}` : `<span class="bad">${L('Never at this payment', 'Nunca con este pago')}</span>`}</small></div>`).join('');
  const cards = rows.map((r) => {
    const e = r.e;
    const x = extraVals[e.sid] || '';
    return `<article class="dcard"><header><h3>${esc(e.name)}</h3><button class="btn small" data-act="edit-exp" data-id="${esc(e.sid)}">${L('Edit', 'Editar')}</button></header>
      <dl><div><dt>${L('Balance now', 'Saldo actual')}</dt><dd>${fm(r.B)}</dd></div><div><dt>${L('Rate', 'Tasa')}</dt><dd>${+e.debtApr || 0}% ${L('APR', 'TAE')}</dd></div><div><dt>${L('Paying', 'Pagas')}</dt><dd>${fm(r.P)}/${L('mo', 'mes')}</dd></div><div><dt>${L('Interest left', 'Intereses restantes')}</dt><dd>${r.po ? fm(r.po.int) : '—'}</dd></div></dl>
      <p class="${r.po ? '' : 'bad'}" style="margin:8px 0 0">${r.B <= 0.005 ? L('Paid off. Nice work.', 'Pagada. ¡Bien hecho!') : r.po ? L('Paid off in <b>{date}</b> at this pace.', 'Terminada en <b>{date}</b> a este ritmo.', { date: kLabel(addM(cur, r.po.n - 1)) }) : L('{pay} a month doesn’t cover the {int} of monthly interest, so the balance won’t go down.', '{pay} al mes no cubren los {int} de intereses mensuales, así que el saldo no baja.', { pay: fm(r.P), int: fm((r.B * (+e.debtApr || 0)) / 1200) })}</p>
      ${r.B > 0.005 ? `<label class="wi">${L('What if I pay extra each month?', '¿Y si pago más cada mes?')} <input type="number" step="1" min="0" inputmode="decimal" data-extra="${esc(e.sid)}" value="${esc(x)}" placeholder="50"></label><p class="mute wir" id="wi-${esc(e.sid)}">${whatIf(e, r.B, r.P, r.po, +x)}</p>` : ''}</article>`;
  }).join('');

  return `<section class="hero rise">
      <div><p class="kicker">${L('Debt-free by', 'Sin deudas en')}</p><div class="big${free ? '' : ' neg'}">${free ? esc(kShort(addM(cur, free - 1))) : L('Not yet', 'Aún no')}</div><p class="say">${free ? L('{mo} from now if you keep paying {amt} a month across {n} {word}.', 'Dentro de {mo} si sigues pagando {amt} al mes entre {n} {word}.', { mo: moN(free), amt: fm(totP), n: rows.length, word: pluralWord(rows.length, 'debt') }) : L('{names} won’t shrink at the current payment. Raise it above the monthly interest.', '{names} no baja con el pago actual. Súbelo por encima de los intereses mensuales.', { names: esc(never.map((r) => r.e.name).join(', ')) })}</p></div>
      <div class="figs"><div class="fig"><b>${fm(tot)}</b><span>${L('Total owed', 'Total adeudado')}</span></div><div class="fig"><b>${fm(totP)}</b><span>${L('Paying each month', 'Pagas cada mes')}</span></div><div class="fig"><b>${fm(totI)}</b><span>${L('Interest still to pay', 'Intereses por pagar')}</span></div><div class="fig"><b>${rows.length}</b><span>${L('Debts tracked', 'Deudas seguidas')}</span></div></div>
    </section>
    ${simCard}
    <section class="sect"><div class="secthead"><h2>${L('Payoff timeline', 'Calendario de pago')}</h2><span class="mute">${L('bar length is months left', 'el largo de la barra son los meses que faltan')}</span></div><div class="bars">${tl}</div></section>
    <section class="sect"><div class="secthead"><h2>${L('Your debts', 'Tus deudas')}</h2><button class="btn" data-act="add-exp" data-cat="Debt">${L('+ Add a debt', '+ Añadir una deuda')}</button></div>${add}<div class="dcards">${cards}</div>
      <p class="mute" style="font-size:13px">${L('Balances move forward each month using what you paid (your actual amount, or the planned one). Interest is estimated monthly from the APR, so your statement may differ slightly.', 'Los saldos avanzan cada mes según lo que pagaste (el monto real o el previsto). Los intereses se estiman cada mes a partir de la TAE, así que tu extracto puede variar un poco.')}</p>
    </section>`;
}

function vAccounts() {
  const S = Store.S;
  const cur = Store.cur;
  const nw = netWorthSummary(S, cur, Store.memo);

  if (!nw.accounts.length) {
    return `<div class="empty">
      <h2>🏦 ${L('Track your accounts & net worth', 'Sigue tus cuentas y patrimonio neto')}</h2>
      <p>${L('Add your checking, savings, cash, investments, and credit cards to see your net worth, spot credit card float before it sneaks up, and track progress over time — all locally on your device.', 'Añade tus cuentas corrientes, ahorros, efectivo, inversiones y tarjetas de crédito para ver tu patrimonio neto y evitar gastar dinero prestado — todo local en tu dispositivo.')}</p>
      <div class="row"><button class="btn primary" data-act="add-account">+ ${L('Add an account', 'Añadir una cuenta')}</button></div>
    </div>`;
  }

  const floatBanner = nw.credit > 0.005
    ? (nw.creditFloatRisk
      ? `<div class="alert"><b>⚠ ${L('Credit card float alert', 'Alerta de saldo en tarjetas')}</b><p style="margin:4px 0 0;font-size:14px">${L('Your credit card balances ({cc}) exceed your liquid checking + cash ({cash}) by {diff}.', 'Tus tarjetas de crédito ({cc}) superan tu efectivo y cuenta corriente ({cash}) por {diff}.', { cc: fm(nw.credit), cash: fm(nw.liquidCash), diff: fm(r2(nw.credit - nw.liquidCash)) })}</p></div>`
      : `<p class="xnote">✓ ${L('<b>No credit card float:</b> your checking & cash ({cash}) fully cover your credit card balances ({cc}).', '<b>Sin deuda flotante:</b> tu cuenta y efectivo ({cash}) cubren por completo tus tarjetas ({cc}).', { cash: fm(nw.liquidCash), cc: fm(nw.credit) })}</p>`)
    : '';

  const accSpend = accountSpendMap(S, cur, Store.memo);
  const cards = nw.accounts.map((a) => {
    const meta = ACCOUNT_TYPES.find((t) => t.id === a.type) || ACCOUNT_TYPES[0];
    const isCC = meta.liability;
    const sp = accSpend[a.id];
    return `<article class="acard">
      <div class="acard-head">
        <span class="acard-ico" aria-hidden="true">${meta.emoji}</span>
        <div>
          <h3>${esc(a.name)}</h3>
          <span class="mute">${esc(L(meta.en, meta.es))}${a.updatedAt ? ` · ${L('updated', 'actualizado')} ${sDate(a.updatedAt)}` : ''}</span>
        </div>
        <button class="btn small" data-act="edit-account" data-id="${esc(a.id)}">${L('Edit', 'Editar')}</button>
      </div>
      <div class="acard-bal ${isCC ? 'bad' : ''}">${isCC ? '−' : ''}${fm(a.balance)}</div>
      ${sp ? `<p class="mute" style="margin:6px 0 0;font-size:13px">${L('{amt} tagged in {m} ({n}×)', '{amt} etiquetado en {m} ({n}×)', { amt: fm(sp.sum), m: esc(kShort(cur)), n: sp.n })}</p>` : ''}
    </article>`;
  }).join('');

  const debtNote = nw.trackedDebts > 0.005
    ? `<p class="xnote">🧾 ${L('You also track <b>{debts}</b> in Debts (combined net worth: <b>{tot}</b>).', 'También sigues <b>{debts}</b> en Deudas (patrimonio total combinado: <b>{tot}</b>).', { debts: fm(nw.trackedDebts), tot: fm(nw.netWithTrackedDebts) })} <button class="link" data-tab="forecast" data-sub="debts" style="color:var(--acc)">${L('View debts', 'Ver deudas')} →</button></p>`
    : '';

  return `<section class="hero rise">
      <div>
        <p class="kicker">${L('Net worth snapshot', 'Patrimonio neto')}</p>
        <div class="big${nw.net < 0 ? ' neg' : ''}">${fm(nw.net)}</div>
        <p class="say">${L('Across {n} {word}. Updates save a monthly snapshot for your Insights trend.', 'En {n} {word}. Cada actualización guarda una foto mensual para tus Informes.', { n: nw.accounts.length, word: pluralWord(nw.accounts.length, 'account') })}</p>
      </div>
      <div class="figs">
        <div class="fig"><b class="ok">${fm(nw.assets)}</b><span>${L('Total assets', 'Total activos')}</span></div>
        <div class="fig"><b class="${nw.liabilities > 0 ? 'bad' : ''}">${fm(nw.liabilities)}</b><span>${nw.loans > 0 ? L('Total liabilities', 'Total pasivos') : L('Credit cards owed', 'Tarjetas adeudadas')}</span></div>
        <div class="fig"><b>${fm(nw.liquidCash)}</b><span>${L('Liquid cash (checking + cash)', 'Liquidez (cuenta + efectivo)')}</span></div>
        <div class="fig"><b>${fm(r2(nw.savings + nw.investments))}</b><span>${L('Savings & investments', 'Ahorros e inversiones')}</span></div>
      </div>
    </section>
    ${floatBanner}${debtNote}
    <section class="sect">
      <div class="secthead">
        <h2>${L('Your accounts', 'Tus cuentas')}</h2>
        <div class="row">
          ${nw.checking > 0 ? `<button class="btn small" data-act="sync-checking">↻ ${L('Use checking for Cash Flow', 'Usar cuenta en Flujo de caja')}</button>` : ''}
          <button class="btn primary" data-act="add-account">+ ${L('Add an account', 'Añadir una cuenta')}</button>
        </div>
      </div>
      <div class="acards">${cards}</div>
    </section>`;
}

function vGoals() {
  const S = Store.S;
  const cur = Store.cur;
  const m = getMonth(S, cur);
  const goals = (m.expenses || []).filter((e) => +e.goalTarget > 0);
  const funds = (m.expenses || []).filter((e) => e.freq === 'every_n_months' && fund(e, cur));

  if (!goals.length && !funds.length) {
    return `<div class="empty">
      <h2>🎯 ${L('Goals & sinking funds', 'Metas y fondos de reserva')}</h2>
      <p>${L('Create a Savings expense with a target amount (like an emergency fund or vacation) or a multi-month bill (like car insurance every 6 months) to track every milestone here.', 'Crea una partida de Ahorro con una meta (como fondo de emergencia o vacaciones) o un pago cada varios meses (como el seguro del coche) para ver todo tu progreso aquí.')}</p>
      <div class="row"><button class="btn primary" data-act="add-exp" data-cat="Savings">+ ${L('Add savings goal', 'Añadir meta de ahorro')}</button></div>
    </div>`;
  }

  const goalItems = goals.map((e) => {
    const saved = goalProgress(S, e, cur, Store.memo);
    const target = +e.goalTarget || 1;
    const pct = Math.min(100, Math.max(0, (saved / target) * 100));
    const monthly = planned(S, e, cur, Store.memo);
    const rest = r2(Math.max(0, target - saved));
    const mo = rest <= 0 ? 0 : monthly > 0 ? Math.ceil(rest / monthly) : null;
    const eta = mo === 0 ? L('Goal reached!', '¡Meta alcanzada!') : mo ? kLabel(addM(cur, mo - 1)) : L('Set a monthly amount', 'Define un monto mensual');
    return { e, saved, target, pct, monthly, rest, mo, eta };
  });

  const fundItems = funds.map((e) => {
    const f = fund(e, cur);
    const p = planned(S, e, cur, Store.memo);
    const bal = e.fundBal != null ? r2(fundStart(S, e, cur, Store.memo) + p) : f.saved;
    const pct = Math.min(100, Math.max(0, (bal / Math.max(0.01, f.total)) * 100));
    return { e, f, p, bal, pct };
  });

  const totGoalSaved = r2(goalItems.reduce((s, g) => s + g.saved, 0));
  const totGoalTarget = r2(goalItems.reduce((s, g) => s + g.target, 0));
  const totFundSaved = r2(fundItems.reduce((s, x) => s + x.bal, 0));
  const totMonthly = r2(goalItems.reduce((s, g) => s + g.monthly, 0) + fundItems.reduce((s, x) => s + x.p, 0));

  const goalCards = goalItems.map((g) => `<article class="dcard">
    <header>
      <h3>🎯 ${esc(g.e.name)}</h3>
      <div class="row" style="gap:6px">
        <button class="btn small primary" data-act="log" data-id="${esc(g.e.sid)}">+ ${L('Contribute', 'Aportar')}</button>
        <button class="btn small" data-act="edit-exp" data-id="${esc(g.e.sid)}">${L('Edit', 'Editar')}</button>
      </div>
    </header>
    <div class="prog" style="margin:8px 0"><div class="track" style="height:12px"><i style="width:${g.pct}%;background:${g.rest <= 0 ? 'var(--ok)' : catColor(S, g.e.cat)}"></i></div></div>
    <dl>
      <div><dt>${L('Saved', 'Ahorrado')}</dt><dd class="ok">${fm(g.saved)}</dd></div>
      <div><dt>${L('Target', 'Meta')}</dt><dd>${fm(g.target)}</dd></div>
      <div><dt>${L('Per month', 'Al mes')}</dt><dd>${fm(g.monthly)}</dd></div>
      <div><dt>${L('Est. done', 'Estimado')}</dt><dd>${esc(g.eta)}</dd></div>
    </dl>
  </article>`).join('');

  const fundCards = fundItems.map((x) => `<article class="dcard">
    <header>
      <h3>🪣 ${esc(x.e.name)}</h3>
      <button class="btn small" data-act="edit-exp" data-id="${esc(x.e.sid)}">${L('Edit', 'Editar')}</button>
    </header>
    <div class="prog" style="margin:8px 0"><div class="track" style="height:12px"><i style="width:${x.pct}%;background:${catColor(S, x.e.cat)}"></i></div></div>
    <dl>
      <div><dt>${L('Set aside', 'Apartado')}</dt><dd>${fm(x.bal)}</dd></div>
      <div><dt>${L('Bill total', 'Total del pago')}</dt><dd>${fm(x.f.total)}</dd></div>
      <div><dt>${L('This month', 'Este mes')}</dt><dd>${fm(x.p)}</dd></div>
      <div><dt>${L('Next due', 'Próximo pago')}</dt><dd>${esc(lDate(x.f.due))}</dd></div>
    </dl>
  </article>`).join('');

  return `<section class="hero rise">
      <div>
        <p class="kicker">${L('Goals & sinking funds', 'Metas y fondos de reserva')}</p>
        <div class="big">${fm(r2(totGoalSaved + totFundSaved))}</div>
        <p class="say">${L('Combined savings across {g} goal(s) and {f} sinking fund(s).', 'Ahorro combinado en {g} meta(s) y {f} fondo(s) de reserva.', { g: goalItems.length, f: fundItems.length })}</p>
      </div>
      <div class="figs">
        <div class="fig"><b class="ok">${fm(totGoalSaved)}</b><span>${L('Saved toward goals', 'Ahorrado en metas')}</span></div>
        <div class="fig"><b>${totGoalTarget > 0 ? `${Math.round((totGoalSaved / totGoalTarget) * 100)}%` : '—'}</b><span>${L('Of {amt} target', 'De {amt} objetivo', { amt: fm(totGoalTarget) })}</span></div>
        <div class="fig"><b>${fm(totFundSaved)}</b><span>${L('In sinking funds', 'En fondos de reserva')}</span></div>
        <div class="fig"><b>${fm(totMonthly)}</b><span>${L('Monthly pace', 'Ritmo mensual')}</span></div>
      </div>
    </section>
    ${goalItems.length ? `<section class="sect"><div class="secthead"><h2>🎯 ${L('Savings goals', 'Metas de ahorro')}</h2><button class="btn primary" data-act="add-exp" data-cat="Savings">+ ${L('Add savings goal', 'Añadir meta de ahorro')}</button></div><div class="dcards">${goalCards}</div></section>` : ''}
    ${fundItems.length ? `<section class="sect"><div class="secthead"><h2>🪣 ${L('Sinking funds', 'Fondos de reserva')}</h2><button class="btn" data-act="add-exp">+ ${L('Add sinking fund', 'Añadir fondo')}</button></div><div class="dcards">${fundCards}</div></section>` : ''}`;
}

function vBillCalendar() {
  const S = Store.S;
  const cur = Store.cur;
  const T = totals(S, cur, Store.memo);
  if (!hasData(T.m)) return emptyCard();
  const [y, mo] = kp(cur);
  const n = dim(y, mo);
  const todayStr = getTodayStr(getToday());
  const byDay = {};
  const addEv = (dStr, ev) => {
    if (!dStr || dStr.slice(0, 7) !== cur) return;
    (byDay[dStr] = byDay[dStr] || []).push(ev);
  };

  for (const p of T.pcs) {
    if (p.carry || p.t == null || !(p.amount > 0)) continue;
    addEv(ds(p.t), { kind: 'inc', name: p.inc?.name || L('Paycheck', 'Cobro'), amt: p.amount, sid: p.inc?.sid || '' });
  }
  for (const it of T.its) {
    if (it.virtual) continue;
    const e = it.e;
    const valid = it.dates.filter((d) => d != null);
    const per = ['twice_monthly', 'biweekly', 'weekly', 'every_n_months'].includes(e.freq)
      ? (+e.amount || 0)
      : planned(S, e, cur, Store.memo);
    for (const d of valid) {
      const dStr = ds(d);
      const paid = isOccurrencePaid(e, dStr);
      addEv(dStr, { kind: 'bill', name: e.name, amt: per, sid: e.sid, dStr, multi: valid.length > 1, paid, cat: e.cat, overdue: !paid && dStr < todayStr });
    }
  }

  const st = cfStart(S, cur, Store.memo, Store.cfMemo);
  const balByDay = {};
  if (st != null) {
    const cf = cashflow(S, cur, st.v, Store.memo);
    for (const d of cf.days) balByDay[ds(d.t)] = d.end;
  }

  if (!BillCalUI.selDay || BillCalUI.selDay.slice(0, 7) !== cur) {
    BillCalUI.selDay = todayStr.slice(0, 7) === cur
      ? todayStr
      : (Object.keys(byDay).sort()[0] || `${cur}-01`);
  }

  const firstWd = new Date(Date.UTC(y, mo, 1)).getUTCDay();
  const lead = (firstWd - wk0() + 7) % 7;
  const wds = [...Array(7)].map((_, i) => `<div>${esc(wdShort((wk0() + i) % 7))}</div>`).join('');
  let cells = '<div class="bcal-pad"></div>'.repeat(lead);
  for (let day = 1; day <= n; day++) {
    const dStr = `${cur}-${String(day).padStart(2, '0')}`;
    const evs = byDay[dStr] || [];
    const sel = BillCalUI.selDay === dStr;
    const isToday = dStr === todayStr;
    const bal = balByDay[dStr];
    const pills = evs.slice(0, 3).map((ev) => {
      if (ev.kind === 'inc') return `<span class="bcal-pill inc" title="${esc(ev.name)}">+${fmCompact(ev.amt)}</span>`;
      return `<span class="bcal-pill bill${ev.paid ? ' paid' : ev.overdue ? ' over' : ''}" title="${esc(ev.name)}">${ev.paid ? '✓ ' : ''}${esc(ev.name.slice(0, 10))}</span>`;
    }).join('') + (evs.length > 3 ? `<span class="bcal-more">+${evs.length - 3}</span>` : '');
    cells += `<button type="button" class="bcal-cell${sel ? ' sel' : ''}${isToday ? ' today' : ''}${evs.length ? ' has' : ''}" data-act="bcal-day" data-id="${dStr}" aria-pressed="${sel}">
      <span class="bcal-dn">${day}</span>
      <span class="bcal-pills">${pills}</span>
      ${bal != null && evs.length ? `<span class="bcal-bal${bal < 0 ? ' bad' : ''}">${fmCompact(bal)}</span>` : ''}
    </button>`;
  }

  const selEvs = byDay[BillCalUI.selDay] || [];
  const selBal = balByDay[BillCalUI.selDay];
  const dayList = selEvs.length
    ? `<ul class="bcal-list">${selEvs.map((ev) => {
      if (ev.kind === 'inc') {
        return `<li class="bcal-item inc"><span class="bcal-tag ok">💰 ${L('Paycheck', 'Cobro')}</span><button class="link" data-act="edit-inc" data-id="${esc(ev.sid)}"><b>${esc(ev.name)}</b></button><span class="num ok">+${fm(ev.amt)}</span></li>`;
      }
      return `<li class="bcal-item bill${ev.paid ? ' done' : ''}">
        <label class="bcal-chk"><input type="checkbox" data-bcal-paid="${esc(ev.sid)}" data-bcal-date="${esc(ev.dStr)}" data-bcal-multi="${ev.multi ? '1' : ''}"${ev.paid ? ' checked' : ''} aria-label="${esc(ev.name)} ${L('paid', 'pagado')}"></label>
        <div class="bcal-meta"><button class="link" data-act="edit-exp" data-id="${esc(ev.sid)}"><b>${esc(ev.name)}</b></button><span class="mute">${ev.paid ? L('Paid', 'Pagado') : ev.overdue ? `<span class="bad">${L('Overdue', 'Vencido')}</span>` : L('Due', 'Vence')}</span></div>
        <span class="num">−${fm(ev.amt)}</span>
      </li>`;
    }).join('')}</ul>`
    : `<p class="mute" style="margin:10px 0 0">${L('No paychecks or bills scheduled on this day.', 'No hay cobros ni pagos programados este día.')}</p>`;

  const totalInc = Object.values(byDay).flat().filter((x) => x.kind === 'inc').reduce((s, x) => s + x.amt, 0);
  const totalBills = Object.values(byDay).flat().filter((x) => x.kind === 'bill').reduce((s, x) => s + x.amt, 0);
  const unpaidBills = Object.values(byDay).flat().filter((x) => x.kind === 'bill' && !x.paid).length;

  return `<div class="secthead"><h2>📅 ${L('Bills & paychecks calendar', 'Calendario de pagos y cobros')} · ${kLabel(cur)}</h2>
      <div class="row"><button class="btn small" data-act="export-ics">📅 ${L('Add to Calendar (.ics)', 'Añadir al calendario (.ics)')}</button><button class="btn small primary" data-act="add-exp">${L('+ Add expense', '+ Añadir gasto')}</button></div>
    </div>
    <div class="figs" style="margin:0 0 14px">
      <div class="fig"><b class="ok">${fm(totalInc)}</b><span>${L('Scheduled income', 'Ingresos programados')}</span></div>
      <div class="fig"><b>${fm(totalBills)}</b><span>${L('Dated bills', 'Pagos con fecha')}</span></div>
      <div class="fig"><b class="${unpaidBills ? 'warn' : 'ok'}">${unpaidBills}</b><span>${L('Unpaid left', 'Pendientes')}</span></div>
    </div>
    <div class="bcal-wrap">
      <section class="card-panel bcal-box">
        <div class="bcal-wds">${wds}</div>
        <div class="bcal-grid">${cells}</div>
        <p class="mute" style="font-size:12.5px;margin:10px 0 0">${L('Green pills are paydays, neutral/red are bills (✓ = paid).', 'Las etiquetas verdes son días de cobro y las neutras/rojas son pagos (✓ = pagado).')}</p>
      </section>
      <section class="card-panel bcal-detail" id="bcalDetail">
        <div class="secthead" style="margin-bottom:6px">
          <h3>${esc(lDate(BillCalUI.selDay))}</h3>
          ${selBal != null ? `<span class="badge${selBal < 0 ? ' bad' : ' acc'}">${L('Est. bal', 'Saldo est.')}: ${fm(selBal)}</span>` : ''}
        </div>
        ${dayList}
      </section>
    </div>`;
}

export function vForecast() {
  const sub = Store.S.settings.forecastSub || 'cashflow';
  const accCount = (Store.S.settings.accounts || []).length;
  const m = getMonth(Store.S, Store.cur);
  const goalCount = (m.expenses || []).filter((e) => +e.goalTarget > 0 || e.freq === 'every_n_months').length;
  const subnav = `<div class="subnav" role="tablist" aria-label="${L('Forecast sections', 'Secciones de Pronóstico')}">
    <button role="tab" data-sub="cashflow" aria-selected="${sub === 'cashflow'}">${L('Cash flow', 'Flujo de caja')}</button>
    <button role="tab" data-sub="calendar" aria-selected="${sub === 'calendar'}">📅 ${L('Calendar', 'Calendario')}</button>
    <button role="tab" data-sub="goals" aria-selected="${sub === 'goals'}">🎯 ${L('Goals', 'Metas')}${goalCount ? ` <span class="tab-badge">${goalCount}</span>` : ''}</button>
    <button role="tab" data-sub="debts" aria-selected="${sub === 'debts'}">${L('Debts', 'Deudas')}</button>
    <button role="tab" data-sub="accounts" aria-selected="${sub === 'accounts'}">${L('Accounts', 'Cuentas')}${accCount ? ` <span class="tab-badge">${accCount}</span>` : ''}</button>
  </div>`;
  return subnav + (sub === 'calendar' ? vBillCalendar() : sub === 'goals' ? vGoals() : sub === 'debts' ? vDebts() : sub === 'accounts' ? vAccounts() : vCashflow());
}

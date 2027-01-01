/* Hub 3: Plan — Sub-tabs: Expenses · Income · Paychecks */
import {
  addM, catOpt, ds, esc, fm, fqInc, kLabel, kp, kShort, L, lDate, mName, moN, ord, pd, plural,
  r2, rcN, sDate, shortF, tc, wkday,
} from '../i18n.js';
import {
  asgOf, catColor, dailyLines, debtStart, ensureMonth, envelopeCarry, extraChecks, fund, fundStart,
  goalProgress, hasData, isOccurrencePaid, nEntries, occ, pcName, planned, totals,
} from '../math.js';
import { Store } from '../storage.js';
import { editIcon, emptyCard, lateBox } from './home.js';

export const PlanUI = {
  q: '',
  filt: 'all',
  fcat: '',
  open: new Set(), // expense rows expanded on phones
};

const itName = (it) => (it.virtual ? `${it.e.name} ${L('for', 'para')} ${mName(kp(it.nk)[1])}` : it.e.name);
const filts = () => ({
  all: L('All', 'Todos'),
  unpaid: L('Unpaid', 'Sin pagar'),
  unassigned: L('Needs a paycheck', 'Sin cobro asignado'),
  over: L('Over budget', 'Por encima'),
  dated: L('Has a due date', 'Con fecha'),
});

function matches(it, T) {
  const e = it.e;
  if (PlanUI.fcat && e.cat !== PlanUI.fcat && !(e.tags || []).includes(PlanUI.fcat)) return false;
  if (PlanUI.q && !(itName(it) + ' ' + (e.notes || '') + ' ' + e.cat + ' ' + tc(e.cat) + ' ' + (e.tags || []).join(' ')).toLowerCase().includes(PlanUI.q.toLowerCase())) return false;
  const cmp = it.covered ? planned(Store.S, e, Store.cur, Store.memo) : it.plan;
  switch (PlanUI.filt) {
    case 'unpaid': return !it.virtual && !e.paid;
    case 'unassigned': return it.plan - asgOf(T.m, it.key, T.keys) > 0.005;
    case 'over': return it.act != null && it.act > cmp + 0.004;
    case 'dated': return it.dates.some((x) => x != null);
  }
  return true;
}

function lateTip(L_, e) {
  return `<div class="latetip">${L('Due {due}, but the {pc} paycheck comes after that.', 'Vence el {due}, pero el cobro del {pc} llega después.', { due: sDate(L_.due), pc: sDate(L_.pc.t) })} ${L_.hasEarlier ? L('Move it to an earlier paycheck.', 'Pásalo a un cobro anterior.') : e.freq === 'monthly' ? L('No paycheck lands before it this month. Edit the bill and turn on “Pay this from last month’s paychecks”.', 'No hay cobros antes este mes. Edita el pago y activa “Pagarlo con los ingresos del mes anterior”.') : L('Move it to an earlier paycheck if you can.', 'Pásalo a un cobro anterior si puedes.')}</div>`;
}

function expRow(it, T) {
  const S = Store.S;
  const k = Store.cur;
  const e = it.e;
  const p = it.plan;
  const a = it.act;
  const g = asgOf(T.m, it.key, T.keys);
  const Lt = T.late.find((x) => x.it === it)?.l;
  const fl = e.freq === 'every_n_months' ? L('Every {n} months', 'Cada {n} meses', { n: e.term }) : shortF()[e.freq];

  let extra = '';
  let due = '';
  const validDates = it.dates.filter((x) => x != null);
  const paidOccCount = !it.virtual && validDates.length > 1 && !e.paid
    ? validDates.filter((d) => isOccurrencePaid(e, ds(d))).length
    : 0;

  if (it.virtual) due = it.dates[0] ? lDate(it.dates[0]) : kShort(it.nk);
  else if (e.freq === 'every_n_months') {
    const f = fund(e, k);
    if (f) {
      due = lDate(f.due);
      if (e.fundBal != null) {
        const B = fundStart(S, e, k, Store.memo);
        const after = r2(B + p);
        const base = r2(f.total / f.term);
        const cu = p > base + 0.5;
        extra = `<div class="prog"><div class="track"><i style="width:${Math.min(100, (after / Math.max(f.total, 0.01)) * 100)}%;background:${catColor(S, e.cat)}"></i></div><small>${f.left === 0 ? `<b class="warn">${L('Due this month.', 'Vence este mes.')}</b> ${L('Pay {amt} from the fund.', 'Paga {amt} del fondo.', { amt: fm(f.total) })} ` : ''}${L('Fund has', 'El fondo tiene')} ${fm(B)}${p > 0 ? L(', {amt} after this month', ', {amt} tras este mes', { amt: fm(after) }) : ''} ${L('of', 'de')} ${fm(f.total)}${f.left > 0 ? L(' · {m} to go', ' · faltan {m}', { m: moN(f.left) }) : ''}${cu ? ` · <b class="warn">${L('catching up', 'poniéndose al día')}</b>, ${L('normally', 'normalmente')} ${fm(base)}/${L('mo', 'mes')}` : after >= f.total - 0.005 ? ` · <span class="ok">${L('fully funded', 'totalmente cubierto')}</span>` : ''}</small></div>`;
      } else {
        extra = `<div class="prog"><div class="track"><i style="width:${(f.step / f.term) * 100}%;background:${catColor(S, e.cat)}"></i></div><small>${f.left === 0 ? `<b class="warn">${L('Due this month.', 'Vence este mes.')}</b> ${L('Pay it from the fund.', 'Págalo del fondo.')} ` : ''}${L('Month {step} of {term}', 'Mes {step} de {term}', { step: f.step, term: f.term })} · ${fm(f.saved)} ${L('of', 'de')} ${fm(f.total)} ${L('set aside', 'apartado')}</small></div>`;
      }
    }
  } else {
    due = validDates.length ? validDates.map(sDate).join(', ') : '<span class="mute">—</span>';
  }

  if (!it.virtual && e.goalTarget > 0) {
    const gp = goalProgress(S, e, k, Store.memo);
    const pct = Math.min(100, (gp / e.goalTarget) * 100);
    const rest = e.goalTarget - gp;
    const mo = p > 0 && rest > 0 ? Math.ceil(rest / p) : 0;
    extra += `<div class="prog"><div class="track"><i style="width:${pct}%;background:${catColor(S, e.cat)}"></i></div><small>${fm(gp)} ${L('of', 'de')} ${fm(e.goalTarget)} ${L('goal', 'meta')} · ${Math.round(pct)}%${rest <= 0 ? ` · <span class="ok">${L('reached', 'lograda')}</span>` : mo ? L(' · about {m} more at this rate', ' · unos {m} más a este ritmo', { m: moN(mo) }) : ''}</small></div>`;
  }
  if (!it.virtual && e.debtBal != null) {
    extra += `<div class="mute" style="font-size:13px;margin-top:6px">${L('Owe', 'Debes')} ${fm(debtStart(S, e, k, Store.memo))} · ${+e.debtApr || 0}% ${L('APR', 'TAE')} · <button class="link" data-tab="forecast" data-sub="debts" style="font-weight:500;color:var(--acc)">${L('payoff plan', 'plan de pago')}</button></div>`;
  }
  if (it.virtual) extra += `<div class="mute" style="font-size:13px;margin-top:6px">${L('Due next month. Set the money aside from this month’s paychecks and leave it in checking.', 'Vence el mes que viene. Aparta el dinero de los cobros de este mes y déjalo en la cuenta.')}</div>`;
  if (Lt) extra += lateTip(Lt, e);

  const al = T.m.alloc[it.key] || {};
  let chips;
  if (it.covered) chips = `<span class="chip">${L('Set aside in', 'Apartado en')} ${esc(mName(kp(addM(k, -1))[1]))}</span>`;
  else {
    chips = T.pcs.filter((pc) => +al[pc.key] > 0).map((pc) => `<span class="chip${Lt && pc.t != null && pc.t > Lt.due ? ' bad' : ''}">${esc(pc.carry ? L('Carryover', 'Arrastre') : sDate(pc.t))} · ${fm(al[pc.key])}</span>`).join('');
    if (p - g > 0.005) chips += `<span class="chip warn">${fm(p - g)} ${L('unassigned', 'sin asignar')}</span>`;
    else if (g - p > 0.005) chips += `<span class="chip bad">${fm(g - p)} ${L('over', 'de más')}</span>`;
    if (Lt) chips += `<span class="chip bad">${L('After due date', 'Después del vencimiento')}</span>`;
    if (!chips) chips = `<span class="mute" style="font-size:13px">${L('Nothing to assign', 'Nada que asignar')}</span>`;
  }

  const carry = !it.virtual && e.rollover ? envelopeCarry(S, e, k, Store.memo) : 0;
  const cmp = it.covered ? planned(S, e, k, Store.memo) : p;
  const avail = r2(cmp + carry);
  if (carry > 0.004) {
    extra += `<div class="mute" style="font-size:13px;margin-top:6px">🔄 <b class="ok">+${fm(carry)}</b> ${L('rolled over', 'acumulado')} · <b>${fm(avail)}</b> ${L('available', 'disponible')}</div>`;
  }
  const diff = it.virtual || a == null ? '<span class="mute">—</span>' : (() => {
    const df = r2(avail - a);
    return Math.abs(df) < 0.005 ? `<span class="mute">${L('On plan', 'Según lo previsto')}</span>` : df > 0 ? `<span class="ok">${fm(df)} ${L('under', 'por debajo')}</span>` : `<span class="bad">${fm(-df)} ${L('over', 'de más')}</span>`;
  })();

  const name = it.virtual
    ? `<button class="link" data-act="assign" data-id="${esc(it.key)}">${esc(itName(it))}</button>`
    : `<button class="link" data-act="edit-exp" data-id="${esc(e.sid)}">${esc(e.name)}</button>`;
  const isD = !it.virtual && dailyLines(S, k).includes(e);
  const badges = it.virtual
    ? `<span class="badge acc">${L('Set aside now', 'Apartar ahora')}</span>`
    : `${isD ? `<span class="badge acc">📅 ${L('Daily', 'Diario')}</span>` : ''}${e.rollover ? `<span class="badge acc">🔄 ${L('Rollover', 'Arrastre')}</span>` : ''}${e.recurring ? `<span class="badge acc">${L('Recurring', 'Recurrente')}</span>` : ''}<span class="badge">${esc(fl)}</span>${['twice_monthly', 'biweekly', 'weekly'].includes(e.freq) ? `<span class="badge">${fm(e.amount)} ${L('each', 'c/u')}</span>` : ''}${paidOccCount ? `<span class="badge acc">${paidOccCount}/${validDates.length} ${L('paid', 'pagado')}</span>` : ''}${it.covered ? `<span class="badge">${L('Paid from last month', 'Pagado del mes anterior')}</span>` : ''}${(e.tags || []).map((t) => `<span class="badge tag"><i class="dot" style="background:${catColor(S, t)}"></i>${esc(tc(t))}</span>`).join('')}`;
  const ne = it.virtual ? 0 : nEntries(S, e, k, Store.memo);

  /* Phone summary: one line (due · spent of planned · paid) with a Details toggle; desktop hides it */
  const open = PlanUI.open.has(it.key);
  const spentNow = a == null ? 0 : a;
  const pctSpent = avail > 0 ? Math.min(100, (spentNow / avail) * 100) : 0;
  const overNow = a != null && a > avail + 0.004;
  const dueShort = it.virtual ? (it.dates[0] ? sDate(it.dates[0]) : '') : validDates.length ? validDates.map(sDate).join(', ') : '';
  const xsum = `<div class="xsum">
      <div class="xsum-line"><span class="mute">${dueShort ? esc(dueShort) : L('No due date', 'Sin fecha')}</span><span class="xsum-amt${overNow ? ' bad' : ''}">${a == null ? fm(cmp) : `${fm(spentNow)} <span class="mute">/ ${fm(avail)}</span>`}</span>${it.virtual ? '' : `<label class="xsum-paid"><input type="checkbox" data-paid="${esc(e.sid)}"${e.paid ? ' checked' : ''} aria-label="${esc(e.name)} ${L('paid', 'pagado')}"><span>${L('Paid', 'Pagado')}</span></label>`}</div>
      ${a != null && !it.virtual ? `<div class="track xsum-bar"><i style="width:${pctSpent}%;background:${overNow ? 'var(--bad)' : catColor(S, e.cat)}"></i></div>` : ''}
      <button type="button" class="link xsum-tog" data-act="xtoggle" data-id="${esc(it.key)}" aria-expanded="${open}">${open ? L('Hide details', 'Ocultar detalles') : L('Details', 'Detalles')} <span aria-hidden="true">${open ? '▴' : '▾'}</span></button>
    </div>`;

  return `<tr class="xr${it.virtual ? ' virt' : ''}${open ? ' open' : ''}">
    <td><div class="nm">${name}${it.virtual ? '' : `<button class="editb" data-act="edit-exp" data-id="${esc(e.sid)}" aria-label="${L('Edit', 'Editar')} ${esc(e.name)}">${editIcon}${L('Edit', 'Editar')}</button>`}</div>${xsum}<div class="badges">${badges}</div>${extra}${!it.virtual && e.rc && e.rc.length ? `<button class="rcchip" data-act="rcb" data-id="${esc(e.sid)}">🧾 ${rcN(e.rc.length)}</button>` : ''}${!it.virtual && e.notes ? `<div class="mute" style="font-size:13px;margin-top:4px">${esc(e.notes)}</div>` : ''}</td>
    <td>${due}</td>
    <td class="num">${it.covered ? `<span class="mute">${fm(cmp)}</span><div class="mute" style="font-size:12px">${L('from last month', 'del mes anterior')}</div>` : fm(p)}</td>
    <td class="num">${it.virtual ? '<span class="mute">—</span>' : ne ? `<button class="cell logbtn${a > avail + 0.004 ? ' over' : ''}" data-act="log" data-id="${esc(e.sid)}" aria-label="${L('Spending log for', 'Registro de')} ${esc(e.name)}">${fm(a)}<small>${ne} ${plural(ne, 'entry', 'entries', 'gasto', 'gastos')}</small></button>` : `<input class="cell${a != null && a > avail + 0.004 ? ' over' : ''}" type="text" inputmode="decimal" data-actual="${esc(e.sid)}" value="${a == null ? '' : a}" placeholder="—" aria-label="${L('Actual spent on', 'Gastado real en')} ${esc(e.name)}"><button class="link logl" data-act="log" data-id="${esc(e.sid)}">${L('+ Log purchases', '+ Registrar compras')}</button>`}</td>
    <td class="num">${diff}</td>
    <td>${it.covered ? chips : `<button class="chips" data-act="assign" data-id="${esc(it.key)}" aria-label="${L('Choose paychecks for', 'Elegir cobros para')} ${esc(itName(it))}">${chips}</button>`}</td>
    <td>${it.virtual ? '' : `<input type="checkbox" data-paid="${esc(e.sid)}"${e.paid ? ' checked' : ''} aria-label="${esc(e.name)} ${L('paid', 'pagado')}">`}</td>
  </tr>`;
}

function vExpenses(T) {
  const S = Store.S;
  const cur = Store.cur;
  const m = T.m;
  const cats = [...S.settings.categories];
  for (const it of T.its) if (!cats.includes(it.e.cat)) cats.push(it.e.cat);
  const active = PlanUI.q || PlanUI.filt !== 'all' || PlanUI.fcat;
  const shown = T.its.filter((it) => matches(it, T));
  const hasPrev = !!Store.prevWithData(cur);
  const H = [L('Expense', 'Gasto'), L('Due', 'Fecha'), L('Planned', 'Previsto'), L('Actual', 'Real'), L('Difference', 'Diferencia'), L('Paid from', 'Pagado con'), L('Paid', 'Pagado')];
  const secs = cats.map((c) => {
    const its = shown.filter((it) => it.e.cat === c);
    const v = T.byCat[c];
    if (!its.length && (active || T.its.some((x) => (x.e.tags || []).includes(c)))) return '';
    const head = `<div class="cathead"><h2><i class="dot" style="background:${catColor(S, c)}"></i>${esc(tc(c))}</h2>${v ? `<span class="mute">${L('Planned', 'Previsto')} ${fm(v.plan)} · ${L('Spent', 'Gastado')} ${fm(v.act)}</span>` : ''}<span class="sp"></span><button class="btn small" data-act="add-exp" data-cat="${esc(c)}">+ ${L('Add to', 'Añadir a')} ${esc(tc(c))}</button></div>`;
    if (!its.length) return `<section class="cat">${head}<p class="emptyline">${L('Nothing in {cat} yet.', 'Aún no hay nada en {cat}.', { cat: esc(tc(c)) })}</p></section>`;
    return `<section class="cat">${head}<table class="stack"><thead><tr><th>${H[0]}</th><th>${H[1]}</th><th class="num">${H[2]}</th><th class="num">${H[3]}</th><th class="num">${H[4]}</th><th>${H[5]}</th><th>${H[6]}</th></tr></thead><tbody>${its.map((it) => expRow(it, T)).join('')}</tbody></table></section>`;
  }).join('');

  const todayUTC = Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  const dueUnpaid = T.its.filter((it) => !it.virtual && !it.e.paid && it.dates.some((d) => d != null && d <= todayUTC)).length;

  return `${hasData(m) ? '' : emptyCard()}
    <div class="secthead"><h2>${L('Expenses for', 'Gastos de')} ${kLabel(cur)}</h2><div class="row"><span class="mute">${fm(T.plan)} ${L('planned', 'previsto')} · ${fm(T.act)} ${L('spent', 'gastado')}</span>${dueUnpaid ? `<button class="btn small" data-act="mark-due-paid">✓ ${L('Mark due paid ({n})', 'Marcar vencidos ({n})', { n: dueUnpaid })}</button>` : ''}${hasPrev && m.expenses.length ? `<button class="btn small" data-act="autofill-avg">✨ ${L('3-mo avg', 'Media 3m')}</button>` : ''}<button class="btn primary" data-act="add-exp">${L('+ Add expense', '+ Añadir gasto')}</button></div></div>
    <p class="mute" style="margin:0;font-size:14px">${L('Type what you spent in Actual, log itemized purchases with receipts, or log daily spending in Daily. Tap “Paid from” to assign a paycheck.', 'Escribe lo que gastaste en Real, registra compras con recibos o añade gastos diarios en Diario. Toca “Pagado con” para asignar un cobro.')}</p>
    ${lateBox(T)}
    <div class="filters"><input type="search" data-search="1" value="${esc(PlanUI.q)}" placeholder="${L('Search expenses', 'Buscar gastos')}" aria-label="${L('Search expenses', 'Buscar gastos')}"><select data-fcat="1" aria-label="${L('Filter by category', 'Filtrar por categoría')}"><option value="">${L('Any category', 'Cualquier categoría')}</option>${S.settings.categories.map((c) => catOpt(c, PlanUI.fcat)).join('')}</select><div class="fchips" role="group">${Object.entries(filts()).map(([k, l]) => `<button class="fchip" data-filt="${k}" aria-pressed="${PlanUI.filt === k}">${l}</button>`).join('')}</div></div>
    ${active ? `<p class="mute" style="font-size:14px;margin:10px 0 0">${L('Showing {shown} of {total}', 'Mostrando {shown} de {total}', { shown: shown.length, total: T.its.length })} · <button class="link" data-filt="clear" style="color:var(--acc)">${L('Clear filters', 'Quitar filtros')}</button></p>` : ''}
    ${active && !shown.length ? `<p class="emptyline" style="margin-top:20px">${L('Nothing matches. Try another search or filter.', 'No hay coincidencias. Prueba otra búsqueda o filtro.')}</p>` : secs}`;
}

function incSched(i) {
  switch (i.freq) {
    case 'biweekly': return pd(i.date) ? L('Every other {day} from {date}', 'Cada dos {day} desde el {date}', { day: wkday(pd(i.date)), date: lDate(pd(i.date)) }) : fqInc().biweekly;
    case 'weekly': return pd(i.date) ? L('Every {day} from {date}', 'Cada {day} desde el {date}', { day: wkday(pd(i.date)), date: lDate(pd(i.date)) }) : fqInc().weekly;
    case 'twice_monthly': return L('The {d1} and {d2}', 'Los días {d1} y {d2}', { d1: ord(i.day1 || 1), d2: ord(i.day2 || 15) });
    case 'monthly': return L('Monthly on the {d}', 'Cada mes, el día {d}', { d: ord(i.day1 || 1) });
    case 'one_time': return pd(i.date) ? L('One-time', 'Única vez') + ` · ${lDate(pd(i.date))}` : L('One-time', 'Única vez');
  }
  return '';
}

function vIncome(T) {
  const S = Store.S;
  const cur = Store.cur;
  const m = T.m;
  const src = m.incomes.map((i) => {
    const n = occ(i, cur).length;
    return `<tr><td><div class="nm"><button class="link" data-act="edit-inc" data-id="${esc(i.sid)}">${esc(i.name)}</button><button class="editb" data-act="edit-inc" data-id="${esc(i.sid)}" aria-label="${L('Edit', 'Editar')} ${esc(i.name)}">${editIcon}${L('Edit', 'Editar')}</button></div><div class="badges">${i.recurring ? `<span class="badge acc">${L('Recurring', 'Recurrente')}</span>` : ''}<span class="badge">${esc(fqInc()[i.freq])}</span></div>${i.notes ? `<div class="mute" style="font-size:13px;margin-top:4px">${esc(i.notes)}</div>` : ''}</td><td>${esc(incSched(i))}</td><td class="num">${fm(i.amount)}</td><td class="num">${n} × · ${fm(T.pcs.filter((p) => p.inc.sid === i.sid).reduce((s, p) => s + p.amount, 0))}</td></tr>`;
  }).join('');
  const pcs = T.pcs.map((p) => {
    const lft = r2(p.amount - T.used[p.key]);
    return `<tr><td><b>${esc(pcName(p))}</b></td><td>${esc(p.inc.name)}</td><td class="num">${p.carry ? fm(p.amount) : `<input class="cell" type="number" step="0.01" min="0" inputmode="decimal" data-ovr="${esc(p.key)}" value="${p.amount.toFixed(2)}" aria-label="${esc(pcName(p))}">`}${p.over ? `<div style="margin-top:4px"><button class="link mute" style="font-size:13px;font-weight:500" data-act="ovr-reset" data-id="${esc(p.key)}">${L('Changed from', 'Cambiado de')} ${fm(p.base)} · ${L('reset', 'restablecer')}</button></div>` : ''}</td><td class="num">${fm(T.used[p.key])}</td><td class="num ${lft < -0.004 ? 'bad' : ''}">${fm(lft)}</td></tr>`;
  }).join('');
  const xs = extraChecks(S, cur, 12);

  return `${hasData(m) ? '' : emptyCard()}
    <section><div class="secthead"><h2>${L('Income sources', 'Fuentes de ingreso')}</h2><div class="row"><button class="btn" data-act="add-bonus">${L('+ Bonus or one-time', '+ Bono o ingreso único')}</button><button class="btn primary" data-act="add-inc">${L('+ Add income', '+ Añadir ingreso')}</button></div></div>
      ${src ? `<table class="stack"><thead><tr><th>${L('Source', 'Fuente')}</th><th>${L('Schedule', 'Calendario')}</th><th class="num">${L('Per paycheck', 'Por cobro')}</th><th class="num">${L('This month', 'Este mes')}</th></tr></thead><tbody>${src}</tbody></table>` : `<p class="emptyline">${L('No income yet. Add your job, side income or anything else that pays you.', 'Aún no hay ingresos. Añade tu trabajo, ingresos extra o cualquier cosa que te pague.')}</p>`}
      <p class="mute" style="font-size:13px">${L('Enter take-home pay, after taxes and deductions.', 'Escribe lo que cobras neto, después de impuestos y descuentos.')}</p>
    </section>
    ${m.incomes.some((i) => i.recurring && (i.freq === 'biweekly' || i.freq === 'weekly')) ? `<section class="sect"><div class="secthead"><h2>${L('Extra paychecks in the next 12 months', 'Cobros extra en los próximos 12 meses')}</h2></div>${xs.length ? `<ul class="dated">${xs.map((x) => `<li><span class="mute">${esc(kShort(x.x))}</span><span>${L('{name} pays {c} times', '{name} paga {c} veces', { name: esc(x.i.name), c: x.c })}</span><span class="num ok">+${fm(x.extra)}</span></li>`).join('')}</ul><p class="mute" style="font-size:14px">${L('Every-2-weeks pay lands 3 times in two months a year. Budget your bills on 2 paychecks and give the extra one a job ahead of time.', 'Si cobras cada 2 semanas, dos meses al año cobras 3 veces. Planea tus pagos con 2 cobros y dale un destino al extra con tiempo.')}</p>` : `<p class="mute">${L('No months with extra paychecks coming up.', 'No hay meses con cobros extra próximamente.')}</p>`}</section>` : ''}
    <section class="sect"><div class="secthead"><h2>${L('Paychecks in', 'Cobros en')} ${kLabel(cur)}</h2><span class="mute">${fm(T.income)} ${L('total', 'en total')}</span></div>
      ${pcs ? `<table class="stack"><thead><tr><th>${L('Date', 'Fecha')}</th><th>${L('Source', 'Fuente')}</th><th class="num">${L('Amount', 'Monto')}</th><th class="num">${L('Assigned', 'Asignado')}</th><th class="num">${L('Left', 'Libre')}</th></tr></thead><tbody>${pcs}</tbody></table><p class="mute" style="font-size:13px">${L('Got paid a different amount? Change it here. It only affects this paycheck.', '¿Cobraste un monto distinto? Cámbialo aquí. Solo afecta a este cobro.')}</p>` : `<p class="emptyline">${L('No paychecks land in this month.', 'No hay cobros en este mes.')}</p>`}
    </section>`;
}

function vPaychecks(T) {
  const m = T.m;
  const pcs = T.pcs.filter((p) => p.amount > 0);
  if (!hasData(m)) return emptyCard();
  const env = pcs.map((p) => {
    const u = T.used[p.key];
    const lft = r2(p.amount - u);
    const li = T.its.filter((it) => +m.alloc[it.key]?.[p.key] > 0).map((it) => {
      const Lt = T.late.find((x) => x.it === it)?.l;
      const isLate = Lt && p.t != null && p.t > Lt.due;
      return `<li draggable="true" data-dkey="${esc(it.key)}" data-dfrom="${esc(p.key)}"><span><button class="link" data-act="assign" data-id="${esc(it.key)}">${esc(itName(it))}</button>${isLate ? ` <span class="badge bad">${L('late', 'tarde')}</span>` : ''}${it.virtual ? ` <span class="badge acc">${L('next month', 'mes siguiente')}</span>` : ''}</span><span class="num">${fm(m.alloc[it.key][p.key])}</span></li>`;
    }).join('') || `<li class="mute">${L('Nothing assigned yet', 'Nada asignado aún')}</li>`;
    return `<article class="env" data-drop="${esc(p.key)}"><header><b>${esc(pcName(p))}</b><span class="mute">${esc(p.inc.name)}</span><div class="amt">${fm(p.amount)}</div></header><div class="meter"><i class="${lft < -0.004 ? 'over' : ''}" style="width:${Math.min(100, (u / p.amount) * 100)}%"></i></div><ul>${li}</ul><footer><span>${lft < -0.004 ? L('Over by', 'Excedido en') : L('Left', 'Libre')}</span><span class="${lft < -0.004 ? 'bad' : lft > 0.004 ? 'ok' : ''}">${fm(Math.abs(lft))}</span></footer></article>`;
  }).join('');

  const need = T.its.map((it) => ({ it, r: r2(it.plan - asgOf(m, it.key, T.keys)) })).filter((x) => x.r > 0.005);
  const needEnv = need.length
    ? `<article class="env need"><header><b>${L('Needs a paycheck', 'Sin cobro asignado')}</b><span class="mute">${need.length} ${plural(need.length, 'item', 'items', 'partida', 'partidas')}</span><div class="amt">${fm(need.reduce((s, x) => s + x.r, 0))}</div></header><ul>${need.map((x) => `<li draggable="true" data-dkey="${esc(x.it.key)}" data-dfrom="need"><button class="link" data-act="assign" data-id="${esc(x.it.key)}">${esc(itName(x.it))}</button><span class="num">${fm(x.r)}</span></li>`).join('')}</ul><footer><button class="btn small primary" data-act="suggest">${L('Suggest for me', 'Sugerir por mí')}</button></footer></article>`
    : '';

  return `<div class="secthead"><h2>${L('Which paycheck pays what', 'Qué cobro paga qué')}</h2><div class="row"><button class="btn" data-act="clear-asg">${L('Clear all', 'Borrar todo')}</button><button class="btn primary" data-act="suggest">${L('Suggest', 'Sugerir')}</button></div></div>
    <p class="mute" style="margin:0 0 18px;font-size:14px">${L('Tap any bill for one-tap paycheck quick-move or splitting. On desktop you can also drag bills between envelopes.', 'Toca cualquier pago para moverlo con un toque o dividirlo. En ordenador también puedes arrastrarlo entre sobres.')}</p>
    ${lateBox(T)}${pcs.length ? `<div class="envs">${needEnv}${env}</div>` : `<p class="emptyline">${L('No paychecks this month. Add income first.', 'No hay cobros este mes. Primero añade ingresos.')}</p>`}`;
}

export function moveAlloc(key, from, to) {
  if (from === to) return;
  const S = Store.S;
  const cur = Store.cur;
  const T = totals(S, cur, Store.memo);
  const m = ensureMonth(S, cur);
  const it = T.its.find((x) => x.key === key);
  if (!it || it.covered) return;
  Store.checkpoint();
  const a = m.alloc[key] || (m.alloc[key] = {});
  let amt;
  if (from === 'need') amt = r2(it.plan - asgOf(m, key, T.keys));
  else { amt = +a[from] || 0; delete a[from]; }
  if (amt <= 0.004) return;
  a[to] = r2((+a[to] || 0) + amt);
  Store.commit();
  const p = T.pcs.find((x) => x.key === to);
  Store.toast(L('Moved {amt} of “{name}” to {pc}.', 'Se movieron {amt} de “{name}” a {pc}.', { amt: fm(amt), name: itName(it), pc: p ? pcName(p) : L('that paycheck', 'ese cobro') }), true);
}

export function vPlan() {
  const S = Store.S;
  const cur = Store.cur;
  const T = totals(S, cur, Store.memo);
  const sub = S.settings.planSub || 'expenses';
  const needCount = T.its.filter((it) => it.plan - asgOf(T.m, it.key, T.keys) > 0.005).length;

  const subnav = `<div class="subnav" role="tablist" aria-label="${L('Plan sections', 'Secciones de Plan')}">
    <button role="tab" data-sub="expenses" aria-selected="${sub === 'expenses'}">${L('Expenses', 'Gastos')}</button>
    <button role="tab" data-sub="income" aria-selected="${sub === 'income'}">${L('Income', 'Ingresos')}</button>
    <button role="tab" data-sub="paychecks" aria-selected="${sub === 'paychecks'}">${L('Paychecks', 'Cobros')}${needCount ? ` <span class="tab-badge">${needCount}</span>` : ''}</button>
  </div>`;

  const body = sub === 'income' ? vIncome(T) : sub === 'paychecks' ? vPaychecks(T) : vExpenses(T);
  return subnav + body;
}

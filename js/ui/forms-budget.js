/* Budget planning modals: Income, Expense, Unified Purchase Log, Touch Paycheck Assignment */
import { EXP_F, INC_F } from "../constants.js";
import {
  addM, catOpt, dim, ds, esc, fm, fqExp, fqInc, getLang, getToday, getTodayStr, kLabel, kp, L, lDate, mName, moN, nf, numOrNull, opts, pd, r2, rcN, sDate, tc, uid,
} from "../i18n.js";
import {
  actv, asgOf, avgActualForExpense, catColor, dcName, dcOf, debtStart, ensureMonth, expDates, fund, fundStart, getMonth, goalProgress, isOccurrencePaid, linkSid, nEntries, paychecks, pcName, planned, totals,
} from "../math.js";
import { rcField, rcSave, rcThumb, rcViewer, wireRcField } from "../receipts.js";
import { Store } from "../storage.js";
import { closeModal, openModal } from "./modal.js";
import { askDelete, parseAmountField, wireMathInput, wireShow } from "./forms-shared.js";

/* ---------- Income modal ---------- */
export function incomeModal(sid, preset) {
  const S = Store.S;
  const cur = Store.cur;
  const m = getMonth(S, cur);
  const ex = sid ? m.incomes.find((i) => i.sid === sid) : null;
  if (sid && !ex) return;
  const it = ex || { name: '', amount: '', freq: preset || 'biweekly', date: '', day1: 1, day2: 15, recurring: preset !== 'one_time', notes: '' };
  const later = sid && Store.laterHas(sid, 'incomes');
  const rp = L('A real payday (your first or any past one)', 'Un día de pago real (el primero o cualquiera anterior)');
  const DL = { biweekly: rp, weekly: rp, one_time: L('Date received', 'Fecha en que lo recibiste') };

  openModal(
    `<form id="f" novalidate>
      <h2 id="dlgTitle">${ex ? L('Edit income', 'Editar ingreso') : preset === 'one_time' ? L('Add a bonus or one-time income', 'Añadir un bono o ingreso único') : L('Add income', 'Añadir ingreso')}</h2>
      <label>${L('Name', 'Nombre')}<input name="name" required maxlength="60" value="${esc(it.name)}" placeholder="${preset === 'one_time' ? L('e.g. Holiday bonus', 'p. ej. Aguinaldo') : L('e.g. Main job', 'p. ej. Trabajo principal')}"></label>
      <div class="two">
        <label>${L('How often', 'Frecuencia')}<select name="freq">${opts(fqInc(), it.freq)}</select></label>
        <label>${L('Take-home per paycheck', 'Neto por pago')}<input name="amount" type="number" step="0.01" min="0" inputmode="decimal" required value="${esc(it.amount)}" placeholder="0.00"></label>
      </div>
      <label data-f="biweekly weekly one_time"><span id="dl"></span><input type="date" name="date" value="${esc(it.date)}"><span class="hint" data-f="biweekly weekly">${L('Paychecks repeat from this date. For every other Friday, pick any Friday you were paid.', 'Los pagos se repiten desde esta fecha. Si cobras un viernes sí y otro no, elige cualquier viernes en que cobraste.')}</span></label>
      <label data-f="monthly">${L('Paid on day', 'Día de pago')}<input name="day1m" type="number" min="1" max="31" value="${esc(it.day1 || 1)}"></label>
      <div class="two" data-f="twice_monthly">
        <label>${L('First payday', 'Primer día de pago')}<input name="day1" type="number" min="1" max="31" value="${esc(it.day1 || 1)}"></label>
        <label>${L('Second payday', 'Segundo día de pago')}<input name="day2" type="number" min="1" max="31" value="${esc(it.day2 || 15)}"></label>
      </div>
      <label class="check" data-f="biweekly weekly twice_monthly monthly"><input type="checkbox" name="recurring"${it.recurring ? ' checked' : ''}> ${L('Recurring: include it when I carry over to a new month', 'Recurrente: incluirlo al pasar a un mes nuevo')}</label>
      <label>${L('Notes', 'Notas')} <span class="hint">${L('optional', 'opcional')}</span><input name="notes" maxlength="200" value="${esc(it.notes)}"></label>
      ${later ? `<p class="note">${L('Changes apply to this month and the later months you’ve already planned.', 'Los cambios se aplican a este mes y a los meses siguientes que ya planificaste.')}</p>` : ''}
      <p id="err" class="bad" hidden></p>
      <div class="actions">${ex ? `<button type="button" class="btn danger" id="del">${L('Delete', 'Eliminar')}</button>` : ''}<span class="sp"></span><button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button><button class="btn primary">${L('Save', 'Guardar')}</button></div>
    </form>`,
    (d) => {
      const f = d.querySelector('#f');
      const fr = f.freq;
      const upd = wireShow(d, fr, 'data-f');
      const lab = () => { d.querySelector('#dl').textContent = DL[fr.value] || ''; };
      fr.addEventListener('change', lab);
      lab();
      upd();
      if (ex) d.querySelector('#del').onclick = () => askDelete('incomes', ex.sid, ex.name);
      f.onsubmit = (ev) => {
        ev.preventDefault();
        const v = (k) => f[k].value.trim();
        const err = (t) => { const e = d.querySelector('#err'); e.textContent = t; e.hidden = false; };
        const freq = fr.value;
        if (!v('name')) return err(L('Give this income a name.', 'Ponle un nombre a este ingreso.'));
        if (v('amount') === '' || !(+v('amount') >= 0)) return err(L('Enter the take-home amount.', 'Escribe el monto neto.'));
        if ((freq === 'biweekly' || freq === 'weekly') && !pd(v('date'))) return err(L('Pick a real payday so the schedule can be worked out.', 'Elige un día de pago real para calcular el calendario.'));
        const o = {
          name: v('name'),
          amount: r2(v('amount')),
          freq,
          date: v('date'),
          day1: freq === 'monthly' ? Math.round(+v('day1m')) || 1 : Math.round(+v('day1')) || 1,
          day2: Math.round(+v('day2')) || 15,
          recurring: freq !== 'one_time' && f.recurring.checked,
          notes: v('notes'),
        };
        if (freq === 'one_time' && !o.date) { const [y, mo] = kp(cur); o.date = ds(Date.UTC(y, mo, 1)); }
        Store.checkpoint();
        if (ex) { Object.assign(ex, o); Store.propagate('incomes', ex, INC_F); }
        else { o.sid = uid(); ensureMonth(S, cur).incomes.push(o); }
        closeModal();
        Store.commit();
        Store.toast(ex ? L('Income updated.', 'Ingreso actualizado.') : L('Income added.', 'Ingreso añadido.'), true);
      };
    }
  );
}

/* ---------- Expense modal (with fixed goalAsOf tracking) ---------- */
export function expenseModal(sid, cat) {
  const S = Store.S;
  const cur = Store.cur;
  const m = getMonth(S, cur);
  const ex = sid ? m.expenses.find((i) => i.sid === sid) : null;
  if (sid && !ex) return;
  const it = ex || { name: '', cat: cat || 'Fixed', amount: '', freq: 'monthly', date: '', day1: '', day2: '', term: 6, recurring: true, goalTarget: null, goalSaved: null, goalAsOf: null, notes: '' };
  const later = sid && Store.laterHas(sid, 'expenses');
  const pp = L('Amount per payment', 'Monto por pago');
  const AL = { monthly: L('Amount', 'Monto'), twice_monthly: pp, biweekly: pp, weekly: pp, every_n_months: L('Total bill amount', 'Monto total de la factura'), one_time: L('Amount', 'Monto') };
  const fp = L('First payment date (or any past one)', 'Fecha del primer pago (o cualquiera anterior)');
  const DL = { biweekly: fp, weekly: fp, every_n_months: L('Next due date', 'Próxima fecha de pago'), one_time: L('Date (optional)', 'Fecha (opcional)') };
  const catOpts = S.settings.categories.map((c) => catOpt(c, it.cat)).join('') + `<option value="__new">${L('+ New category…', '+ Nueva categoría…')}</option>`;
  const isDaily = ex && S.settings.dailyLine === ex.sid;
  const curGoalBeforeMonth = ex && ex.goalTarget > 0 ? r2(goalProgress(S, ex, addM(cur, -1), Store.memo)) : (it.goalSaved ?? '');

  openModal(
    `<form id="f" novalidate>
      <h2 id="dlgTitle">${ex ? L('Edit expense', 'Editar gasto') : L('Add expense', 'Añadir gasto')}</h2>
      <label>${L('Name', 'Nombre')}<input name="name" required maxlength="60" value="${esc(it.name)}" placeholder="${L('e.g. Rent', 'p. ej. Alquiler')}"></label>
      <div class="two">
        <label>${L('Category', 'Categoría')}<select name="cat">${catOpts}</select></label>
        <label>${L('How often', 'Frecuencia')}<select name="freq">${opts(fqExp(), it.freq)}</select></label>
      </div>
      <label id="newcat" hidden>${L('New category name', 'Nombre de la nueva categoría')}<input name="newcat" maxlength="30"></label>
      <div class="tagpick">
        <span class="tlab">${L('Also counts as', 'También cuenta como')} <span class="hint">${L('optional · extra categories for filtering and reports', 'opcional · categorías extra para filtros e informes')}</span></span>
        <div class="tchips" id="tchips"></div>
        <div class="tadd"><input id="tnew" maxlength="30" placeholder="${L('Add another category', 'Añadir otra categoría')}" aria-label="${L('Add another category', 'Añadir otra categoría')}"><button type="button" class="btn small" id="tnewb">${L('Add', 'Añadir')}</button></div>
      </div>
      <div class="two">
        <label><span id="al"></span><input name="amount" type="number" step="0.01" min="0" inputmode="decimal" required value="${esc(it.amount)}" placeholder="0.00"></label>
        <label data-f="monthly">${L('Due day', 'Día de pago')} <span class="hint">${L('optional', 'opcional')}</span><input name="day1m" type="number" min="1" max="31" value="${esc(it.freq === 'monthly' ? (it.day1 ?? '') : '')}" placeholder="${L('e.g. 1', 'p. ej. 1')}"></label>
        <label data-f="every_n_months">${L('Comes every … months', 'Llega cada … meses')}<input name="term" type="number" min="1" max="60" value="${esc(it.term || 6)}"></label>
      </div>
      <div class="two" data-f="twice_monthly">
        <label>${L('First due day', 'Primer día de pago')}<input name="day1" type="number" min="1" max="31" value="${esc(it.freq === 'twice_monthly' ? it.day1 : '')}" placeholder="1"></label>
        <label>${L('Second due day', 'Segundo día de pago')}<input name="day2" type="number" min="1" max="31" value="${esc(it.freq === 'twice_monthly' ? it.day2 : '')}" placeholder="15"></label>
      </div>
      <label data-f="biweekly weekly every_n_months one_time"><span id="dl"></span><input type="date" name="date" value="${esc(it.date)}"></label>
      <label data-f="every_n_months">${L('Already saved in this fund', 'Ya ahorrado en este fondo')} <span class="hint">${L('optional · leave blank to assume you’ve saved on schedule', 'opcional · déjalo vacío si has ahorrado según lo previsto')}</span><input name="fundBal" type="number" step="0.01" min="0" inputmode="decimal" value="${ex && ex.fundBal != null ? fundStart(S, ex, cur, Store.memo) : ''}" placeholder="240.00"></label>
      <p class="note" data-f="every_n_months" id="fundnote"></p>
      <label class="check" data-f="monthly twice_monthly biweekly weekly"><input type="checkbox" name="recurring"${it.recurring ? ' checked' : ''}> ${L('Recurring: include it when I carry over to a new month', 'Recurrente: incluirlo al pasar a un mes nuevo')}</label>
      <label class="check" data-f="monthly" style="align-items:flex-start"><input type="checkbox" name="ahead"${it.ahead ? ' checked' : ''}><span>${L('Pay this from last month’s paychecks', 'Pagarlo con los ingresos del mes anterior')}<br><span class="hint">${L('For bills due before your first paycheck, like rent on the 1st. The money is set aside from the month before.', 'Para pagos que vencen antes de tu primer cobro, como el alquiler el día 1. El dinero se aparta el mes anterior.')}</span></span></label>
      <label class="check" data-f="monthly twice_monthly biweekly weekly one_time" style="align-items:flex-start"><input type="checkbox" name="rollover"${it.rollover ? ' checked' : ''}><span>🔄 ${L('Roll unspent balance into next month (envelope)', 'Pasar saldo sin gastar al mes siguiente (sobre)')}<br><span class="hint">${L('Unused budget on this line carries forward to add to next month’s available balance.', 'El presupuesto sin gastar de esta partida se acumula al saldo disponible del mes siguiente.')}</span></span></label>
      <label class="check" style="align-items:flex-start"><input type="checkbox" name="isDaily"${isDaily ? ' checked' : ''}><span>📅 ${L('Daily expenses count toward this', 'Los gastos diarios cuentan para esto')}<br><span class="hint">${L('Everything you add in Daily lands here, unless a daily category points somewhere else.', 'Todo lo que añadas en Diario cae aquí, salvo que una categoría diaria apunte a otra partida.')}</span></span></label>
      <div data-c="Debt" style="display:grid;gap:12px">
        <label class="check"><input type="checkbox" name="hasDebt"${it.debtBal != null ? ' checked' : ''}> ${L('Track the balance and interest', 'Seguir el saldo y los intereses')}</label>
        <div class="two" id="debtf">
          <label>${L('Balance at start of', 'Saldo al inicio de')} ${esc(kLabel(cur))}<input name="debtBal" type="number" step="0.01" min="0" inputmode="decimal" value="${ex && ex.debtBal != null ? debtStart(S, ex, cur, Store.memo) : ''}" placeholder="0.00"></label>
          <label>${L('Interest rate (APR %)', 'Tasa de interés (TAE %)')}<input name="debtApr" type="number" step="0.01" min="0" max="100" inputmode="decimal" value="${esc(it.debtApr ?? '')}" placeholder="6.9"></label>
        </div>
      </div>
      <div data-c="Savings" style="display:grid;gap:12px">
        <label class="check"><input type="checkbox" name="hasGoal"${it.goalTarget ? ' checked' : ''}> ${L('Set a savings goal', 'Fijar una meta de ahorro')}</label>
        <div class="two" id="goalf">
          <label>${L('Goal amount', 'Monto de la meta')}<input name="goalTarget" type="number" step="0.01" min="0" value="${esc(it.goalTarget ?? '')}"></label>
          <label>${L('Saved before', 'Ahorrado antes de')} ${esc(kLabel(cur))}<input name="goalSaved" type="number" step="0.01" min="0" value="${esc(curGoalBeforeMonth)}" placeholder="0.00"></label>
        </div>
      </div>
      ${(S.settings.accounts || []).length ? `<label>${L('Account / Card', 'Cuenta / Tarjeta')} <span class="hint">${L('optional', 'opcional')}</span><select name="acc"><option value="">${L('None', 'Ninguna')}</option>${S.settings.accounts.map((a) => `<option value="${esc(a.id)}"${it.acc === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>` : ''}
      <label>${L('Notes', 'Notas')} <span class="hint">${L('optional', 'opcional')}</span><input name="notes" maxlength="200" value="${esc(it.notes)}"></label>
      ${rcField()}
      ${later ? `<p class="note">${L('Changes apply to this month and the later months you’ve already planned.', 'Los cambios se aplican a este mes y a los meses siguientes que ya planificaste.')}</p>` : ''}
      <p id="err" class="bad" hidden></p>
      <div class="actions">${ex ? `<button type="button" class="btn danger" id="del">${L('Delete', 'Eliminar')}</button>` : ''}<span class="sp"></span><button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button><button class="btn primary">${L('Save', 'Guardar')}</button></div>
    </form>`,
    (d) => {
      const f = d.querySelector('#f');
      const fr = f.freq;
      const cs = f.cat;
      const rcs = [...((ex && ex.rc) || [])];
      wireRcField(d, rcs);
      const upd = wireShow(d, fr, 'data-f');
      const note = () => {
        const a = +f.amount.value || 0;
        const t = Math.max(1, Math.round(+f.term.value) || 1);
        const fb = f.fundBal.value.trim();
        const due = pd(f.date.value);
        if (fb !== '' && due) {
          const ff = fund({ amount: a, term: t, date: f.date.value }, cur);
          const need = Math.max(0, a - (+fb || 0));
          d.querySelector('#fundnote').textContent = need < 0.005
            ? L('Fully funded. Nothing to set aside until it’s paid.', 'Totalmente cubierto. No hace falta apartar nada hasta pagarlo.')
            : L('Sets aside {per} a month for {mo} to reach {total} by {due}.', 'Aparta {per} al mes durante {mo} para llegar a {total} el {due}.', {
              per: fm(need / (ff.left + 1)),
              mo: moN(ff.left + 1),
              total: fm(a),
              due: lDate(ff.due),
            });
        } else {
          d.querySelector('#fundnote').textContent = L('Sets aside {per} each month so the full {total} is ready by the due date.', 'Aparta {per} cada mes para tener los {total} listos en la fecha de pago.', {
            per: fm(a / t),
            total: fm(a),
          });
        }
      };
      const lab = () => {
        d.querySelector('#al').textContent = AL[fr.value];
        d.querySelector('#dl').textContent = DL[fr.value] || '';
        note();
      };
      const tags = new Set(it.tags || []);
      const drawTags = () => {
        const main = cs.value;
        const all = [...new Set([...S.settings.categories, ...tags])].filter((c) => c !== main);
        d.querySelector('#tchips').innerHTML = all.map((c) => `<button type="button" class="tchip" data-tag="${esc(c)}" aria-pressed="${tags.has(c)}"><i class="dot" style="background:${catColor(S, c)}"></i>${esc(tc(c))}</button>`).join('');
        d.querySelectorAll('[data-tag]').forEach((b) => (b.onclick = () => { const c = b.dataset.tag; tags.has(c) ? tags.delete(c) : tags.add(c); b.setAttribute('aria-pressed', tags.has(c)); }));
      };
      const addTag = () => { const v = d.querySelector('#tnew').value.trim(); if (v && v !== cs.value) { tags.add(v); drawTags(); } d.querySelector('#tnew').value = ''; };
      d.querySelector('#tnewb').onclick = addTag;
      d.querySelector('#tnew').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } };
      cs.addEventListener('change', drawTags);
      drawTags();
      const catF = () => { d.querySelector('#newcat').hidden = cs.value !== '__new'; d.querySelectorAll('[data-c]').forEach((el) => (el.hidden = cs.value !== el.dataset.c)); };
      const goalF = () => { d.querySelector('#goalf').hidden = !f.hasGoal.checked; d.querySelector('#debtf').hidden = !f.hasDebt.checked; };
      fr.addEventListener('change', lab);
      cs.addEventListener('change', catF);
      f.hasGoal.addEventListener('change', goalF);
      f.hasDebt.addEventListener('change', goalF);
      f.amount.addEventListener('input', note);
      f.term.addEventListener('input', note);
      f.fundBal.addEventListener('input', note);
      f.date.addEventListener('input', note);
      lab(); catF(); goalF(); upd();
      if (ex) d.querySelector('#del').onclick = () => askDelete('expenses', ex.sid, ex.name);

      f.onsubmit = (ev) => {
        ev.preventDefault();
        const v = (k) => f[k].value.trim();
        const err = (t) => { const e = d.querySelector('#err'); e.textContent = t; e.hidden = false; };
        const freq = fr.value;
        let c = cs.value;
        if (!v('name')) return err(L('Give this expense a name.', 'Ponle un nombre a este gasto.'));
        if (c === '__new') { c = v('newcat'); if (!c) return err(L('Name the new category.', 'Ponle nombre a la nueva categoría.')); }
        if (v('amount') === '' || !(+v('amount') >= 0)) return err(L('Enter an amount.', 'Escribe un monto.'));
        if ((freq === 'biweekly' || freq === 'weekly') && !pd(v('date'))) return err(L('Pick the first payment date so the schedule can be worked out.', 'Elige la fecha del primer pago para calcular el calendario.'));
        if (freq === 'every_n_months' && !pd(v('date'))) return err(L('Pick the next due date.', 'Elige la próxima fecha de pago.'));
        const goal = c === 'Savings' && f.hasGoal.checked && +v('goalTarget') > 0;
        const o = {
          name: v('name'),
          cat: c,
          amount: r2(v('amount')),
          freq,
          date: ['biweekly', 'weekly', 'every_n_months', 'one_time'].includes(freq) ? v('date') : '',
          day1: freq === 'monthly' ? numOrNull(v('day1m')) : freq === 'twice_monthly' ? (Math.round(+v('day1')) || 1) : null,
          day2: freq === 'twice_monthly' ? (Math.round(+v('day2')) || 15) : null,
          term: freq === 'every_n_months' ? Math.max(1, Math.round(+v('term')) || 1) : null,
          recurring: freq === 'every_n_months' ? true : freq === 'one_time' ? false : f.recurring.checked,
          goalTarget: goal ? r2(v('goalTarget')) : null,
          goalSaved: null,
          goalAsOf: null,
          notes: v('notes'),
          tags: [...tags].filter((t) => t && t !== c),
          ahead: freq === 'monthly' && f.ahead.checked,
          rollover: freq !== 'every_n_months' && !!f.rollover?.checked,
          acc: f.acc && f.acc.value ? f.acc.value : null,
          debtBal: null, debtApr: null, debtAsOf: null, fundBal: null, fundAsOf: null,
        };
        if (goal) {
          const ng = r2(v('goalSaved'));
          if (ex && ex.goalTarget > 0 && Math.abs(ng - (+curGoalBeforeMonth || 0)) < 0.005) {
            o.goalSaved = ex.goalSaved;
            o.goalAsOf = ex.goalAsOf || null;
          } else {
            o.goalSaved = ng;
            o.goalAsOf = cur;
          }
        }
        if (freq === 'every_n_months' && v('fundBal') !== '') {
          const nb = r2(v('fundBal'));
          if (ex && ex.fundBal != null && Math.abs(nb - fundStart(S, ex, cur, Store.memo)) < 0.005) {
            o.fundBal = ex.fundBal; o.fundAsOf = ex.fundAsOf;
          } else { o.fundBal = nb; o.fundAsOf = cur; }
        }
        if (c === 'Debt' && f.hasDebt.checked) {
          if (v('debtBal') === '' || !(+v('debtBal') >= 0)) return err(L('Enter the balance you owe, or untick “Track the balance”.', 'Escribe el saldo que debes, o desmarca “Seguir el saldo”.'));
          const nb = r2(v('debtBal'));
          o.debtApr = Math.max(0, +v('debtApr') || 0);
          if (ex && ex.debtBal != null && Math.abs(nb - debtStart(S, ex, cur, Store.memo)) < 0.005) {
            o.debtBal = ex.debtBal; o.debtAsOf = ex.debtAsOf;
          } else { o.debtBal = nb; o.debtAsOf = cur; }
        }
        Store.checkpoint();
        for (const x of [c, ...o.tags]) if (!S.settings.categories.includes(x)) S.settings.categories.push(x);
        if (rcs.length) o.rc = [...rcs]; else if (ex) delete ex.rc;
        let tgt;
        if (ex) { Object.assign(ex, o); Store.propagate('expenses', ex, EXP_F); tgt = ex; }
        else { o.sid = uid(); o.actual = null; o.paid = false; o.log = []; ensureMonth(S, cur).expenses.push(o); tgt = o; }
        if (f.isDaily.checked) S.settings.dailyLine = tgt.sid;
        else if (S.settings.dailyLine === tgt.sid) S.settings.dailyLine = null;
        closeModal();
        Store.commit();
        Store.toast(ex ? L('Expense updated.', 'Gasto actualizado.') : L('Expense added.', 'Gasto añadido.'), true);
      };
    }
  );
}

/* ---------- Unified Expense Spending Log (supports inline math + receipts + linked Daily entries) ---------- */
export function logModal(sid) {
  const S = Store.S;
  const cur = Store.cur;
  const lang = getLang();
  const m = ensureMonth(S, cur);
  const e = m.expenses.find((x) => x.sid === sid);
  if (!e) return;
  const now = getToday();
  const [y, mo] = kp(cur);
  const inMonth = now.getFullYear() === y && now.getMonth() === mo;
  const defDate = ds(Date.UTC(y, mo, inMonth ? now.getDate() : 1));
  let pendingRc = [];
  let isRefund = false;

  openModal(
    `<div class="secthead" style="margin-bottom:4px">
       <h2 id="dlgTitle">${L('Spending log', 'Registro de gastos')}: ${esc(e.name)}</h2>
       <button type="button" class="fchip sm ref-btn" id="lrefBtn" aria-pressed="false" title="${L('Log a refund or reimbursement that reduces spending', 'Registrar un reembolso que descuenta del gasto')}">↩ ${L('Refund', 'Reembolso')}</button>
     </div>
     <p class="mute" style="margin:0" id="lsum"></p>
     <form id="lf" class="logadd" novalidate>
       <label>${L('Date', 'Fecha')}<input type="date" name="date" value="${defDate}" min="${ds(Date.UTC(y, mo, 1))}" max="${ds(Date.UTC(y, mo, dim(y, mo)))}"></label>
       <label class="math-wrap"><span>${L('Amount', 'Monto')}</span><input name="amt" type="text" inputmode="decimal" placeholder="0.00 or 25/2" required><span id="lmath" class="math-prev" hidden></span></label>
       <label>${L('Where / note', 'Dónde / nota')}<input name="note" maxlength="60" placeholder="${L('e.g. Aldi', 'p. ej. Mercadona')}"></label>
       <label class="btn icon rcq" id="lrcbtn" title="${L('Add receipt', 'Añadir recibo')}"><input type="file" accept="image/*,application/pdf" id="lrcinp" hidden><span aria-hidden="true">📷</span><span class="vh">${L('Add receipt', 'Añadir recibo')}</span></label>
       <button class="btn primary">${L('Add', 'Añadir')}</button>
     </form>
     <div id="lrcprev" class="qarc" hidden></div>
     <p id="lerr" class="bad" hidden></p>
     <ul class="loglist" id="ll"></ul>
     <div class="actions"><button class="btn ghost" data-tab="daily">📅 ${L('Open Daily', 'Abrir Diario')}</button><span class="sp"></span><button class="btn primary" data-close>${L('Done', 'Listo')}</button></div>`,
    (d) => {
      const f = d.querySelector('#lf');
      wireMathInput(f.amt, d.querySelector('#lmath'));

      const refBtn = d.querySelector('#lrefBtn');
      refBtn.onclick = () => {
        isRefund = !isRefund;
        refBtn.setAttribute('aria-pressed', String(isRefund));
      };

      const drawPendingRc = () => {
        const box = d.querySelector('#lrcprev');
        const btn = d.querySelector('#lrcbtn');
        btn.classList.toggle('on', pendingRc.length > 0);
        if (!pendingRc.length) { box.hidden = true; box.innerHTML = ''; return; }
        box.hidden = false;
        box.innerHTML = pendingRc.map((id, i) => `<span class="rcwrap">${rcThumb(id, 'tabindex="-1"', L('Receipt', 'Recibo'))}<button type="button" class="rcx" data-lrcx="${i}" aria-label="${L('Remove', 'Quitar')}">×</button></span>`).join('') + `<span class="mute">${L('Attached to next purchase', 'Adjunto a la próxima compra')}</span>`;
        box.querySelectorAll('[data-lrcx]').forEach((b) => (b.onclick = () => { pendingRc.splice(+b.dataset.lrcx, 1); drawPendingRc(); }));
      };

      d.querySelector('#lrcinp').onchange = async (ev) => {
        const file = ev.target.files && ev.target.files[0];
        ev.target.value = '';
        if (!file) return;
        if (pendingRc.length >= 3) { Store.toast(L('Up to 3 receipts per purchase.', 'Hasta 3 recibos por compra.')); return; }
        try { pendingRc.push(await rcSave(file)); drawPendingRc(); } catch (err) { Store.toast(err.message); }
      };

      const draw = () => {
        Store.memo = {};
        const p = planned(S, e, cur, Store.memo);
        const sp = actv(S, e, cur, Store.memo) || 0;
        const left = r2(p - sp);
        d.querySelector('#lsum').innerHTML = `${L('Spent', 'Gastado')} <b>${fm(sp)}</b> ${L('of', 'de')} ${fm(p)} · ${left >= 0 ? `<span class="ok">${fm(left)} ${L('left', 'disponible')}</span>` : `<span class="bad">${fm(-left)} ${L('over', 'de más')}</span>`}${e.actual != null && !nEntries(S, e, cur, Store.memo) ? ` · ${L('your typed actual of {amt} will be replaced by the log', 'el real que escribiste ({amt}) se reemplazará por el registro', { amt: fm(e.actual) })}` : ''}`;
        const dl = (m.daily || []).filter((x) => linkSid(S, cur, x.cat) === e.sid).map((x) => ({ ...x, daily: true }));
        const Lg = [...(e.log || []), ...dl].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
        d.querySelector('#ll').innerHTML = Lg.length
          ? Lg.map((x) => {
            const dc = x.daily ? dcOf(S, x.cat) : null;
            const isRef = !!x.refund;
            const rcChip = x.rc && x.rc.length
              ? ` <button type="button" class="rcchip" data-lrcview="${esc(x.id)}" data-daily="${x.daily ? '1' : '0'}">🧾${x.rc.length > 1 ? ' ' + x.rc.length : ''}</button>`
              : '';
            return `<li><span class="mute">${pd(x.date) ? sDate(pd(x.date)) : '—'}</span><span>${dc ? `<span aria-hidden="true">${esc(dc.emoji)}</span> ` : ''}${esc(x.note || (dc ? dcName(dc, lang) : L('Purchase', 'Compra')))}${isRef ? ` <span class="badge ref">↩ ${L('Refund', 'Reembolso')}</span>` : ''}${dc ? ` <span class="badge">${L('daily', 'diario')}</span>` : ''}${rcChip}</span><span class="num${isRef ? ' ok' : ''}">${isRef ? '+' : ''}${fm(Math.abs(x.amt))}</span><button type="button" class="link" data-rm${x.daily ? 'd' : 'log'}="${esc(x.id)}" aria-label="${L('Remove', 'Quitar')}">×</button></li>`;
          }).join('')
          : `<li class="mute" style="display:block">${L('No purchases logged yet.', 'Aún no hay compras registradas.')}</li>`;

        d.querySelectorAll('[data-lrcview]').forEach((b) => (b.onclick = () => {
          if (b.dataset.daily === '1') rcViewer({ kind: 'd', id: b.dataset.lrcview }, 0);
          else rcViewer({ kind: 'l', k: cur, sid: e.sid, id: b.dataset.lrcview }, 0);
        }));
        d.querySelectorAll('[data-rmlog]').forEach((b) => (b.onclick = () => {
          Store.checkpoint(); e.log = e.log.filter((x) => x.id !== b.dataset.rmlog); Store.commit(); draw();
        }));
        d.querySelectorAll('[data-rmd]').forEach((b) => (b.onclick = () => {
          Store.checkpoint(); m.daily = m.daily.filter((x) => x.id !== b.dataset.rmd); Store.commit(); draw();
        }));
      };
      draw();

      f.onsubmit = (ev) => {
        ev.preventDefault();
        const amt = parseAmountField(f.amt.value);
        if (!(amt > 0)) {
          const er = d.querySelector('#lerr');
          er.textContent = L('Enter a valid amount (e.g. 14.50 or 29/2).', 'Escribe un monto válido (p. ej. 14.50 o 29/2).');
          er.hidden = false;
          return;
        }
        d.querySelector('#lerr').hidden = true;
        Store.checkpoint();
        e.log = e.log || [];
        const entry = { id: uid(), date: f.date.value, amt: r2(amt), note: f.note.value.trim() };
        if (isRefund) entry.refund = true;
        if (pendingRc.length) { entry.rc = [...pendingRc]; pendingRc = []; drawPendingRc(); }
        e.log.push(entry);
        isRefund = false;
        refBtn.setAttribute('aria-pressed', 'false');
        Store.commit();
        f.amt.value = '';
        f.note.value = '';
        d.querySelector('#lmath').hidden = true;
        f.amt.focus();
        draw();
      };
    },
    true
  );
}

/* ---------- Touch-friendly Paycheck Assignment (one-tap quick-move pills + custom split) ---------- */
export function assignModal(sid) {
  const S = Store.S;
  const cur = Store.cur;
  const T = totals(S, cur, Store.memo);
  const m = ensureMonth(S, cur);
  const it = T.its.find((x) => x.key === sid);
  if (!it) return;
  const e = it.e;
  if (it.covered) {
    Store.toast(L('“{name}” is set aside from {m}’s paychecks. Edit the bill to change that.', '“{name}” se aparta de los ingresos de {m}. Edita el pago para cambiarlo.', { name: e.name, m: kLabel(addM(cur, -1)) }));
    return;
  }
  const pcs = T.pcs.filter((p) => p.amount > 0);
  if (!pcs.length) {
    Store.toast(L('Add income first. There are no paychecks this month.', 'Primero añade ingresos. No hay cobros este mes.'));
    return;
  }
  const need = it.plan;
  const mine = m.alloc[sid] || {};
  const dates = it.virtual ? [] : it.dates.filter(Boolean);
  const first = dates[0];
  const itTitle = it.virtual ? `${e.name} ${L('for', 'para')} ${mName(kp(it.nk)[1])}` : e.name;

  const pills = pcs.map((p) => {
    const v = +mine[p.key] || 0;
    const free = r2(p.amount - (T.used[p.key] - v));
    const isLate = first != null && p.t != null && p.t > dates[dates.length - 1];
    const isFull = Math.abs(v - need) < 0.005 && Object.keys(mine).filter((k) => +mine[k] > 0).length === 1;
    return `<button type="button" class="qpill${isFull ? ' active' : ''}${isLate ? ' warn' : ''}" data-qpc="${esc(p.key)}"><span>${esc(pcName(p))}</span><small>${fm(free)} ${L('free', 'libre')}${isLate ? ' · ' + L('after due', 'tarde') : ''}</small></button>`;
  }).join('');

  const rows = pcs.map((p) => {
    const v = +mine[p.key] || 0;
    const free = r2(p.amount - (T.used[p.key] - v));
    return `<div class="arow"><div><b>${esc(pcName(p))}</b><span class="mute">${esc(p.inc.name)} · ${fm(p.amount)} · ${fm(free)} ${L('free', 'libre')}${first != null && p.t != null && p.t > dates[dates.length - 1] ? ` · <b class="bad">${L('after due date', 'después del vencimiento')}</b>` : ''}</span></div><input type="number" step="0.01" min="0" inputmode="decimal" data-key="${esc(p.key)}" data-free="${free}" data-src="${esc(p.inc.sid || 'carry')}" value="${v ? v.toFixed(2) : ''}" placeholder="0.00" aria-label="${esc(pcName(p))}"></div>`;
  }).join('');

  openModal(
    `<h2 id="dlgTitle">${L('Pay', 'Pagar')} “${esc(itTitle)}” ${L('from…', 'con…')}</h2>
     <p class="mute" style="margin:0">${it.virtual ? L('{amt} to set aside now for {m}', '{amt} para apartar ahora para {m}', { amt: fm(need), m: kLabel(it.nk) }) + (it.dates[0] ? ' · ' + L('due', 'vence') + ' ' + sDate(it.dates[0]) : '') : `${fm(need)} ${L('planned this month', 'previsto este mes')}${dates.length ? ' · ' + L('due', 'vence') + ' ' + dates.map(sDate).join(L(' & ', ' y ')) : ''}`}</p>
     <div style="margin-top:12px"><span class="tlab">${L('One-tap assign full amount', 'Asignar el total con un toque')}</span><div class="qmove">${pills}</div></div>
     <details style="margin-top:8px"${Object.keys(mine).filter((k) => +mine[k] > 0).length > 1 ? ' open' : ''}><summary>${L('Split across multiple paychecks', 'Dividir entre varios cobros')}</summary><div class="alist">${rows}</div></details>
     <p id="asum" style="margin:10px 0 0"></p>
     <div class="actions"><button class="btn" id="a50">${L('50/50 split', 'Dividir 50/50')}</button><button class="btn ghost" id="aclr">${L('Clear', 'Borrar')}</button><span class="sp"></span><button class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button><button class="btn primary" id="asave">${L('Save', 'Guardar')}</button></div>`,
    (d) => {
      const ins = [...d.querySelectorAll('input[data-key]')];
      const upd = () => {
        const t = r2(ins.reduce((s, i) => s + (+i.value || 0), 0));
        const df = r2(need - t);
        d.querySelector('#asum').innerHTML = `${L('Assigned', 'Asignado')} <b>${fm(t)}</b> ${L('of', 'de')} ${fm(need)} · ${Math.abs(df) < 0.005 ? `<span class="ok">${L('fully covered', 'totalmente cubierto')}</span>` : df > 0 ? `<span class="warn">${fm(df)} ${L('still unassigned', 'sin asignar')}</span>` : `<span class="bad">${fm(-df)} ${L('more than planned', 'más de lo previsto')}</span>`}`;
        ins.forEach((i) => i.classList.toggle('over', (+i.value || 0) > +i.dataset.free + 0.004));
        const activeKeys = ins.filter((i) => +i.value > 0);
        d.querySelectorAll('[data-qpc]').forEach((b) => {
          b.classList.toggle('active', activeKeys.length === 1 && activeKeys[0].dataset.key === b.dataset.qpc && Math.abs(+activeKeys[0].value - need) < 0.005);
        });
      };
      ins.forEach((i) => i.addEventListener('input', upd));
      upd();

      const saveAll = () => {
        Store.checkpoint();
        const a = {};
        for (const key in mine) if (!T.keys.has(key)) a[key] = mine[key];
        ins.forEach((i) => { const v = r2(i.value); if (v > 0) a[i.dataset.key] = v; });
        if (Object.keys(a).length) m.alloc[sid] = a;
        else delete m.alloc[sid];
        closeModal();
        Store.commit();
      };

      // One-tap paycheck pill assigns 100% and saves immediately!
      d.querySelectorAll('[data-qpc]').forEach((b) => (b.onclick = () => {
        ins.forEach((i) => (i.value = i.dataset.key === b.dataset.qpc ? need.toFixed(2) : ''));
        saveAll();
        Store.toast(L('Assigned “{name}” to {pc}.', '“{name}” asignado a {pc}.', { name: itTitle, pc: b.querySelector('span').textContent }), true);
      }));

      d.querySelector('#a50').onclick = () => {
        d.querySelector('details').open = true;
        let pick = ins.filter((i) => +i.value > 0);
        if (pick.length < 2) {
          const by = {};
          ins.forEach((i) => (by[i.dataset.src] = by[i.dataset.src] || []).push(i));
          const g = Object.values(by).find((a) => a.length >= 2);
          pick = g ? g.slice(0, 2) : ins.slice(0, 2);
        }
        if (pick.length < 2) { Store.toast(L('You need at least two paychecks this month to split.', 'Necesitas al menos dos cobros este mes para dividir.')); return; }
        const n = pick.length;
        const b = Math.floor((need * 100) / n) / 100;
        ins.forEach((i) => (i.value = ''));
        pick.forEach((i, j) => (i.value = (j === n - 1 ? r2(need - b * (n - 1)) : b).toFixed(2)));
        upd();
      };
      d.querySelector('#aclr').onclick = () => { ins.forEach((i) => (i.value = '')); upd(); };
      d.querySelector('#asave').onclick = saveAll;
    }
  );
}

/* ---------- 3-Month Average Auto-Fill modal ---------- */
export function autoFillAvgModal() {
  const S = Store.S;
  const cur = Store.cur;
  const m = getMonth(S, cur);
  const suggestions = [];
  for (const e of m.expenses) {
    if (e.freq !== 'monthly' || e.debtBal != null || e.goalTarget > 0) continue;
    const res = avgActualForExpense(S, e, cur, 3, Store.memo);
    if (!res || !(res.avg > 0)) continue;
    const diff = r2(res.avg - (+e.amount || 0));
    if (Math.abs(diff) < 1) continue;
    suggestions.push({ e, avg: res.avg, count: res.count, diff });
  }
  if (!suggestions.length) {
    Store.toast(L('No 3-month average suggestions yet — log actuals in prior months first.', 'Aún no hay sugerencias de media de 3 meses — registra gastos reales en meses anteriores.'));
    return;
  }
  openModal(
    `<h2 id="dlgTitle">✨ ${L('Suggest from 3-month average', 'Sugerir según media de 3 meses')}</h2>
     <p class="mute" style="margin:0 0 12px;font-size:14px">${L('Update planned amounts in {m} to match your recent actual spending. Uncheck any line you want to keep as-is.', 'Actualiza lo previsto en {m} según tu gasto real reciente. Desmarca cualquier partida que prefieras dejar igual.', { m: kLabel(cur) })}</p>
     <div class="avg-list">${suggestions.map((s) => `<label class="avg-row"><input type="checkbox" data-avgsid="${esc(s.e.sid)}" checked><span><b>${esc(s.e.name)}</b><br><span class="mute" style="font-size:12.5px">${esc(tc(s.e.cat))} · ${L('based on {n} mo', 'según {n} mes(es)', { n: s.count })}</span></span><span class="num"><s>${fm(s.e.amount)}</s> → <b class="${s.diff > 0 ? 'warn' : 'ok'}">${fm(s.avg)}</b></span></label>`).join('')}</div>
     <div class="actions"><button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button><span class="sp"></span><button type="button" class="btn primary" id="avgApply">${L('Apply selected', 'Aplicar selección')}</button></div>`,
    (d) => {
      d.querySelector('#avgApply').onclick = () => {
        const picked = new Set([...d.querySelectorAll('[data-avgsid]:checked')].map((x) => x.dataset.avgsid));
        if (!picked.size) { closeModal(); return; }
        Store.checkpoint();
        const mm = ensureMonth(Store.S, cur);
        let n = 0;
        for (const s of suggestions) {
          if (!picked.has(s.e.sid)) continue;
          const target = mm.expenses.find((x) => x.sid === s.e.sid);
          if (target) { target.amount = s.avg; n++; }
        }
        Store.commit();
        closeModal();
        Store.toast(L('Updated {n} planned line(s) from 3-month average.', 'Se actualizaron {n} partida(s) según la media de 3 meses.', { n }), true);
      };
    }
  );
}

/* ---------- 1-Click Zero-Based "Give Leftover a Job" modal ---------- */
export function assignLeftoverModal() {
  const S = Store.S;
  const cur = Store.cur;
  const T = totals(S, cur, Store.memo);
  const left = r2(T.left);
  if (!(left > 0.005)) {
    Store.toast(L('Every unit of income already has a job this month.', 'Todo tu ingreso ya tiene destino este mes.'));
    return;
  }
  const targets = T.m.expenses.filter((e) => (e.cat === 'Savings' || e.cat === 'Debt') && (e.freq === 'monthly' || e.freq === 'one_time'));
  openModal(
    `<h2 id="dlgTitle">🎯 ${L('Give {amt} a job', 'Asignar {amt}', { amt: fm(left) })}</h2>
     <p class="mute" style="margin:0 0 12px;font-size:14px">${L('Put your unbudgeted money in {m} straight toward savings or extra debt payoff so your budget balances to zero.', 'Destina tu dinero sin asignar de {m} directo al ahorro o al pago extra de deudas para que tu presupuesto quede en cero.', { m: kLabel(cur) })}</p>
     <div class="choices">
       ${targets.map((e, i) => `<label><input type="radio" name="loTarget" value="${esc(e.sid)}"${i === 0 ? ' checked' : ''}><span><b>${esc(e.name)}</b> <span class="badge">${esc(tc(e.cat))}</span><br><span class="mute">${fm(e.amount)} → <b class="ok">${fm(r2((+e.amount || 0) + left))}</b></span></span></label>`).join('')}
       <label><input type="radio" name="loTarget" value="__new_sav"${targets.length ? '' : ' checked'}><span><b>🐖 ${L('New one-time savings transfer', 'Nueva transferencia de ahorro')}</b><br><span class="mute">${L('Adds a {amt} Savings line in {m}.', 'Añade una partida de Ahorro de {amt} en {m}.', { amt: fm(left), m: kLabel(cur) })}</span></span></label>
     </div>
     <div class="actions" style="margin-top:14px"><button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button><span class="sp"></span><button type="button" class="btn primary" id="loGo">${L('Assign {amt}', 'Asignar {amt}', { amt: fm(left) })}</button></div>`,
    (d) => {
      d.querySelector('#loGo').onclick = () => {
        const pick = d.querySelector('input[name=loTarget]:checked')?.value;
        if (!pick) return;
        Store.checkpoint();
        const mm = ensureMonth(Store.S, cur);
        let label = '';
        if (pick === '__new_sav') {
          label = L('Extra savings', 'Ahorro extra');
          mm.expenses.push({
            sid: uid(),
            name: label,
            cat: 'Savings',
            amount: left,
            freq: 'one_time',
            date: '',
            day1: null,
            day2: null,
            term: null,
            recurring: false,
            actual: null,
            paid: false,
            notes: '',
            tags: [],
            log: [],
          });
        } else {
          const ex = mm.expenses.find((x) => x.sid === pick);
          if (!ex) return;
          ex.amount = r2((+ex.amount || 0) + left);
          label = ex.name;
        }
        Store.commit();
        closeModal();
        Store.toast(L('Assigned {amt} to {name}.', 'Se asignaron {amt} a {name}.', { amt: fm(left), name: label }), true);
      };
    }
  );
}




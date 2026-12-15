/* Account & Month lifecycle modals: Guilt-Free Catch-Up, Accounts & Net Worth, Month-End Wrap-Up */
import { ACCOUNT_TYPES } from "../constants.js";
import {
  addM, ds, esc, fm, getCurrentMonthKey, getToday, getTodayUTC, kLabel, L, lDate, r2, sDate, tc, uid,
} from "../i18n.js";
import {
  actv, calcStartBalFromToday, cashflow, cfStart, ensureMonth, expDates, extraChecks, getMonth, hasData, isOccurrencePaid, paychecks, planned, snapshotNetWorth, totals,
} from "../math.js";
import { Store } from "../storage.js";
import { closeModal, openModal } from "./modal.js";
import { carryOver, parseAmountField } from "./forms-shared.js";

/* ---------- Guilt-Free Catch-Up / Fresh Start modal ---------- */
export function catchUpModal() {
  const S = Store.S;
  const now = getToday();
  const curM = getCurrentMonthKey(now);
  const t0 = getTodayUTC(now);
  const m = getMonth(S, curM);
  const st = cfStart(S, curM, Store.memo, Store.cfMemo);
  const projToday = st != null
    ? (cashflow(S, curM, st.v, Store.memo).days.find((d) => d.t === t0)?.end ?? st.v)
    : '';

  const pastUnpaid = (m.expenses || []).filter((e) => {
    if (e.paid) return false;
    const dts = expDates(e, curM).filter((t) => t != null && t < t0);
    return dts.length > 0 && dts.some((t) => !isOccurrencePaid(e, ds(t)));
  });

  openModal(
    `<form id="cuf" novalidate>
      <h2 id="dlgTitle">🌿 ${L('Catch up from today', 'Ponerse al día desde hoy')}</h2>
      <p class="mute" style="margin:0">${L('Missed a few days or weeks? No need to log old receipts. Just enter your checking balance right now and check off past bills so your forecast is fresh from today.', '¿Pasaron varios días sin anotar? No hace falta registrar recibos viejos. Escribe tu saldo actual y marca los pagos pasados para seguir desde hoy.')}</p>
      <label>${L('Checking balance right now ({date})', 'Saldo actual en tu cuenta ({date})', { date: sDate(t0) })}
        <input name="curbal" type="number" step="0.01" inputmode="decimal" value="${projToday !== '' ? Number(projToday).toFixed(2) : ''}" placeholder="0.00" autofocus>
        <span class="hint">${L('We’ll align this month’s Cash Flow starting balance automatically so today matches your bank.', 'Ajustaremos automáticamente el saldo inicial del mes para que hoy coincida con tu banco.')}</span>
      </label>
      ${pastUnpaid.length ? `<div class="wrap-sec">
        <h3>${L('Bills due before today', 'Pagos con fecha anterior a hoy')}</h3>
        <div style="display:grid;gap:8px">${pastUnpaid.map((e) => `<label class="check"><input type="checkbox" name="paidSid" value="${esc(e.sid)}" checked><span><b>${esc(e.name)}</b> <span class="mute">· ${fm(planned(S, e, curM, Store.memo))}</span></span></label>`).join('')}</div>
      </div>` : `<p class="ok" style="margin:0">✓ ${L('All past-due bills this month are already marked paid.', 'Todos los pagos vencidos de este mes ya están marcados como pagados.')}</p>`}
      <div class="actions">
        <span class="sp"></span>
        <button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button>
        <button class="btn primary">${L('Resume fresh from today', 'Seguir al día desde hoy')}</button>
      </div>
    </form>`,
    (d) => {
      const form = d.querySelector('#cuf');
      form.onsubmit = (ev) => {
        ev.preventDefault();
        const balRaw = form.curbal.value.trim();
        const checkedSids = [...form.querySelectorAll('input[name="paidSid"]:checked')].map((x) => x.value);
        Store.checkpoint();
        const targetM = ensureMonth(S, curM);
        for (const sid of checkedSids) {
          const e = targetM.expenses.find((x) => x.sid === sid);
          if (e) {
            e.paid = true;
            if (actv(S, e, curM, Store.memo) == null) e.actual = planned(S, e, curM, Store.memo);
          }
        }
        if (balRaw !== '' && isFinite(+balRaw)) {
          Store.memo = {};
          targetM.startBal = calcStartBalFromToday(S, curM, +balRaw, now, Store.memo);
        }
        S.settings.lastCatchUpAt = Date.now();
        S.settings.catchUpSnoozeUntil = null;
        Store.cur = curM;
        closeModal();
        Store.commit();
        Store.toast(L('All caught up! Your forecast is fresh from today.', '¡Al día! Tu pronóstico está actualizado desde hoy.'), true);
      };
    }
  );
}

/* ---------- Multi-Account & Net Worth modal ---------- */
export function accountModal(id = null) {
  const S = Store.S;
  const ex = id ? S.settings.accounts.find((a) => a.id === id) : null;
  if (id && !ex) return;
  const it = ex || { name: '', type: 'checking', balance: '' };
  const typeOpts = ACCOUNT_TYPES.map((t) => `<option value="${t.id}"${t.id === it.type ? ' selected' : ''}>${t.emoji} ${esc(L(t.en, t.es))}</option>`).join('');

  openModal(
    `<form id="af" novalidate>
      <h2 id="dlgTitle">${ex ? L('Edit account', 'Editar cuenta') : L('Add an account', 'Añadir una cuenta')}</h2>
      <label>${L('Account name', 'Nombre de la cuenta')}<input name="name" required maxlength="50" value="${esc(it.name)}" placeholder="${L('e.g. Main checking, Visa Sapphire', 'p. ej. Cuenta principal, Visa')}" autofocus></label>
      <div class="two">
        <label>${L('Type', 'Tipo')}<select name="type">${typeOpts}</select></label>
        <label><span id="ablab">${L('Current balance', 'Saldo actual')}</span><input name="balance" type="number" step="0.01" inputmode="decimal" required value="${esc(it.balance)}" placeholder="0.00"></label>
      </div>
      <p class="note" id="acreditNote" hidden>${L('For credit cards and loans, enter what you currently owe as a positive number (e.g. 450). We subtract it from your assets to calculate net worth.', 'Para tarjetas y préstamos, escribe lo que debes en positivo (p. ej. 450). Se resta de tus activos para calcular tu patrimonio neto.')}</p>
      <p id="aerr" class="bad" hidden></p>
      <div class="actions">
        ${ex ? `<button type="button" class="btn danger" id="adel">${L('Delete', 'Eliminar')}</button>` : ''}
        <span class="sp"></span>
        <button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button>
        <button class="btn primary">${L('Save', 'Guardar')}</button>
      </div>
    </form>`,
    (d) => {
      const f = d.querySelector('#af');
      const isLiabType = (t) => t === 'credit' || t === 'loan';
      const updNote = () => {
        const isLiab = isLiabType(f.type.value);
        d.querySelector('#acreditNote').hidden = !isLiab;
        d.querySelector('#ablab').textContent = isLiab ? L('Amount owed', 'Saldo adeudado') : L('Current balance', 'Saldo actual');
      };
      f.type.onchange = updNote;
      updNote();

      if (ex) {
        d.querySelector('#adel').onclick = () => {
          Store.checkpoint();
          S.settings.accounts = S.settings.accounts.filter((a) => a.id !== ex.id);
          snapshotNetWorth(S, Store.cur);
          closeModal();
          Store.commit();
          Store.toast(L('Account removed.', 'Cuenta eliminada.'), true);
        };
      }

      f.onsubmit = (ev) => {
        ev.preventDefault();
        const name = f.name.value.trim();
        const bal = f.balance.value.trim();
        const err = (t) => { const e = d.querySelector('#aerr'); e.textContent = t; e.hidden = false; };
        if (!name) return err(L('Give this account a name.', 'Ponle un nombre a esta cuenta.'));
        if (bal === '' || !isFinite(+bal)) return err(L('Enter the current balance.', 'Escribe el saldo actual.'));
        Store.checkpoint();
        const entry = {
          id: ex ? ex.id : 'acc_' + uid(),
          name,
          type: f.type.value,
          balance: isLiabType(f.type.value) ? Math.abs(r2(+bal)) : r2(+bal),
          updatedAt: Date.now(),
        };
        if (ex) Object.assign(ex, entry);
        else S.settings.accounts.push(entry);
        snapshotNetWorth(S, Store.cur);
        closeModal();
        Store.commit();
        Store.toast(ex ? L('Account updated.', 'Cuenta actualizada.') : L('Account added.', 'Cuenta añadida.'), true);
      };
    }
  );
}

/* ---------- Month-End Wrap-Up / New Month Kickoff ---------- */
export function wrapUpModal() {
  const S = Store.S;
  const cur = Store.cur;
  const prev = Store.prevWithData(cur);
  if (!prev) {
    Store.toast(L('No earlier month found to wrap up yet.', 'Aún no hay un mes anterior para cerrar.'));
    return;
  }

  const draw = (d) => {
    const pm = getMonth(S, prev);
    const curM = getMonth(S, cur);
    const unpaid = pm.expenses.filter((e) => !e.paid && planned(S, e, prev, Store.memo) > 0);
    const prevT = totals(S, prev, Store.memo);
    const stPrev = cfStart(S, prev, Store.memo, Store.cfMemo);
    const projEnd = stPrev ? cashflow(S, prev, stPrev.v, Store.memo).end : null;
    const extras = extraChecks(S, cur, 1);

    const unpaidHtml = unpaid.length
      ? `<ul class="wrap-list">${unpaid.map((e) => `<li><span><b>${esc(e.name)}</b> <span class="mute">· ${fm(actv(S, e, prev, Store.memo) ?? planned(S, e, prev, Store.memo))}</span></span><button type="button" class="btn small" data-wpaid="${esc(e.sid)}">${L('Mark paid', 'Marcar pagado')}</button></li>`).join('')}</ul>`
      : `<p class="ok" style="margin:0">✓ ${L('Every bill in {m} is marked paid.', 'Todos los pagos de {m} están marcados como pagados.', { m: kLabel(prev) })}</p>`;

    d.innerHTML = `<h2 id="dlgTitle">✨ ${L('Kick off {m}', 'Preparar {m}', { m: kLabel(cur) })}</h2>
      <p class="mute" style="margin:0 0 14px">${L('Review {prev} and set up {cur} in one quick pass.', 'Revisa {prev} y prepara {cur} en un solo paso.', { prev: kLabel(prev), cur: kLabel(cur) })}</p>
      <div class="setbody">
        <section class="wrap-sec">
          <h3>1. ${L('Unpaid bills in {m}', 'Pagos pendientes en {m}', { m: kLabel(prev) })}</h3>
          ${unpaidHtml}
          <p class="mute" style="margin:0;font-size:13.5px">${L('Income', 'Ingresos')}: <b>${fm(prevT.income)}</b> · ${L('Spent', 'Gastado')}: <b>${fm(prevT.act + prevT.loose)}</b></p>
        </section>
        <section class="wrap-sec">
          <h3>2. ${L('Starting checking balance for {m}', 'Saldo inicial en cuenta para {m}', { m: kLabel(cur) })}</h3>
          <label>${L('Checking balance on the 1st', 'Saldo el día 1')}<input id="wbal" type="number" step="0.01" inputmode="decimal" value="${curM.startBal != null ? curM.startBal : (projEnd != null ? projEnd.toFixed(2) : '')}" placeholder="0.00"></label>
          ${extras.length ? `<p class="ok" style="margin:0;font-size:14px">🎉 ${extras.map((x) => L('{name} pays {c} times in {m} (+{extra} extra!)', '{name} paga {c} veces en {m} (+{extra} extra)', { name: esc(x.i.name), c: x.c, m: kLabel(cur), extra: fm(x.extra) })).join(' ')}</p>` : ''}
        </section>
        <section class="wrap-sec">
          <h3>3. ${L('Carry over recurring items', 'Copiar elementos recurrentes')}</h3>
          <label class="check"><input type="checkbox" id="wsug" checked> ${L('Auto-assign bills to paychecks after carrying over', 'Asignar automáticamente los pagos a los cobros al copiar')}</label>
        </section>
      </div>
      <div class="actions" style="margin-top:16px">
        <span class="sp"></span>
        <button type="button" class="btn ghost" data-close>${L('Close', 'Cerrar')}</button>
        <button type="button" class="btn primary" id="wgo">${L('Set up {m}', 'Preparar {m}', { m: kLabel(cur) })}</button>
      </div>`;

    d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeModal));
    d.querySelectorAll('[data-wpaid]').forEach((b) => (b.onclick = () => {
      const e = pm.expenses.find((x) => x.sid === b.dataset.wpaid);
      if (!e) return;
      Store.checkpoint();
      e.paid = true;
      if (actv(S, e, prev, Store.memo) == null) e.actual = planned(S, e, prev, Store.memo);
      Store.commit();
      draw(d);
    }));
    d.querySelector('#wgo').onclick = () => {
      const bv = d.querySelector('#wbal').value.trim();
      const autoSug = d.querySelector('#wsug').checked;
      if (bv !== '' && isFinite(+bv)) ensureMonth(S, cur).startBal = r2(bv);
      closeModal();
      carryOver(cur, { autoSuggest: autoSug });
    };
  };

  openModal('', (d) => draw(d), true);
}


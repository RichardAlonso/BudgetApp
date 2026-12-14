/* Modals & forms: Income, Expense, Unified Purchase Log, Touch Paycheck Assign, Daily (drafts + voice + split), Catch-Up, Accounts, Wrap-Up, Settings */
import { ACCOUNT_TYPES, CAT_COL, CURRENCIES, DEF_CATS, EXP_F, EXTRA_CURRENCIES, FONTS, GOALS, INC_F, LANGUAGES, PALETTES, SHAPES } from '../constants.js';
import { exportBillsICS, exportModal, importModal, openBackup, saveBackup } from '../backup.js';
import { guessDailyCategory } from '../csv.js';
import { feedbackModal } from '../feedback.js';
import {
  addM, catOpt, currencyLocale, dim, ds, ensureFontLoaded, esc, fm, fqExp, fqInc, getCurrentMonthKey, getLang, getToday,
  getTodayStr, getTodayUTC, kLabel, kp, L, lDate, mName, moN, nf, numOrNull, opts, pd, pluralWord, r2, rcN, sDate, setLocale, tc, uid,
} from '../i18n.js';
import {
  actv, asgOf, calcStartBalFromToday, cashflow, catBucket, catColor, cfStart, dailyMap, dcDef, dcName, dcOf, debtStart,
  ensureMonth, evalAmountExpr, expDates, extraChecks, fund, fundStart, getMonth, goalProgress,
  hasData, isOccurrencePaid, limitState, lineName, linkSid, nEntries, paychecks, pcName, planned, snapshotNetWorth, suggestCore, suggestMerchants, totals,
} from '../math.js';
import { findDaily, rcField, rcSave, rcStats, rcThumb, rcViewer, wireRcField } from '../receipts.js';
import { newDailyLine } from '../seed.js';
import { Store } from '../storage.js';
import { parseVoiceExpense, startVoiceCapture, supportsVoice } from '../voice.js';
import { closeModal, confirmDialog, openModal } from './modal.js';

const DRAFT_DAILY_KEY = 'mbp_draft_daily_v3';
const DRAFT_QA_KEY = 'mbp_draft_qa_v3';

export function loadDraft(key = DRAFT_DAILY_KEY) {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveDraft(data, key = DRAFT_DAILY_KEY) {
  try {
    if (!data) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({ ...data, savedAt: Date.now() }));
  } catch {}
}

export function clearDraft(key = DRAFT_DAILY_KEY) {
  try { sessionStorage.removeItem(key); } catch {}
}

export { DRAFT_QA_KEY };

export function applyLook() {
  const st = Store.S.settings;
  const r = document.documentElement;
  if (st.theme === 'light' || st.theme === 'dark') r.dataset.theme = st.theme;
  else r.removeAttribute('data-theme');
  r.dataset.palette = st.palette;
  r.dataset.font = st.font;
  r.dataset.shape = st.shape;
  if (st.privacy) r.dataset.privacy = 'blur';
  else r.removeAttribute('data-privacy');
  ensureFontLoaded(st.font);
  const mc = document.querySelector('meta[name=theme-color]');
  if (mc) {
    const p = PALETTES[st.palette];
    const dark = st.theme === 'dark' || (st.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
    mc.content = dark ? p[3] : p[2];
  }
}

export function wireShow(d, sel, attr) {
  const f = () => {
    const v = sel.value;
    d.querySelectorAll(`[${attr}]`).forEach((el) => (el.hidden = !el.getAttribute(attr).split(' ').includes(v)));
  };
  sel.addEventListener('change', f);
  f();
  return f;
}

/* Live inline arithmetic preview + touch-friendly operator chips (+ − × ÷ =) for mobile decimal keyboards */
export function wireMathInput(inp, prevEl) {
  if (!inp || !prevEl) return;
  const wrap = inp.closest('.math-wrap');
  if (wrap && !wrap.querySelector('.math-ops')) {
    const ops = document.createElement('div');
    ops.className = 'math-ops';
    ops.setAttribute('aria-label', L('Math shortcuts', 'Operadores matemáticos'));
    ops.innerHTML = [
      ['+', '+'], ['-', '−'], ['*', '×'], ['/', '÷'], ['=', '='],
    ].map(([op, sym]) => `<button type="button" tabindex="-1" class="${op === '=' ? 'eq' : ''}" data-mop="${op}">${sym}</button>`).join('');
    ops.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) e.preventDefault();
    });
    ops.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mop]');
      if (!btn) return;
      const op = btn.dataset.mop;
      if (op === '=') {
        const res = evalAmountExpr(inp.value);
        if (res.ok && res.value > 0) {
          inp.value = String(res.value);
          inp.dispatchEvent(new Event('input', { bubbles: true }));
        }
        inp.focus();
        return;
      }
      const start = inp.selectionStart ?? inp.value.length;
      const end = inp.selectionEnd ?? inp.value.length;
      const val = inp.value;
      inp.value = val.slice(0, start) + op + val.slice(end);
      const pos = start + op.length;
      try { inp.setSelectionRange(pos, pos); } catch {}
      inp.focus();
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    });
    prevEl.after(ops);
  }
  const update = () => {
    const raw = inp.value.trim();
    if (!raw) { prevEl.hidden = true; return; }
    const res = evalAmountExpr(raw);
    if (!res.isExpr) { prevEl.hidden = true; return; }
    prevEl.hidden = false;
    if (res.ok && res.value > 0) {
      prevEl.className = 'math-prev';
      prevEl.textContent = `= ${fm(res.value)}`;
    } else {
      prevEl.className = 'math-prev err';
      prevEl.textContent = L('Check expression', 'Revisa la operación');
    }
  };
  inp.addEventListener('input', update);
  update();
}

export function parseAmountField(raw) {
  const res = evalAmountExpr(raw);
  return res.ok ? res.value : NaN;
}

export function limitMsg(x) {
  const vars = { emoji: x.dc.emoji, cat: dcName(x.dc, getLang()), over: fm(x.sp - x.lim), lim: fm(x.lim), pct: Math.round(x.pct) };
  return x.lvl === 'over'
    ? L('{emoji} {cat}: {over} over your {lim} limit', '{emoji} {cat}: {over} por encima de tu límite de {lim}', vars)
    : L('{emoji} {cat}: {pct}% of your {lim} limit', '{emoji} {cat}: {pct}% de tu límite de {lim}', vars);
}

export function linkText(k, catId) {
  const sid = linkSid(Store.S, k, catId);
  const n = sid && lineName(Store.S, k, sid);
  return n ? L('Counts toward “{name}”', 'Cuenta para “{name}”', { name: n }) : L('Not counted toward a budget line', 'No cuenta para ninguna partida');
}

export function catChips(sel, name) {
  const lang = getLang();
  return `<div class="catpick" role="radiogroup" aria-label="${L('Category', 'Categoría')}">${Store.S.settings.dcats.map((dc) => `<button type="button" class="cp" role="radio" data-${name}="${esc(dc.id)}" aria-checked="${dc.id === sel}" style="--c:${esc(dc.color)}"><span class="cpe" aria-hidden="true">${esc(dc.emoji)}</span><span>${esc(dcName(dc, lang))}</span></button>`).join('')}</div>`;
}

export function favRow(attr) {
  const f = Store.S.settings.favs;
  const lang = getLang();
  if (!f.length) {
    return `<p class="mute favhint">☆ ${L('Tap the star on any expense to save it as a one-tap favorite.', 'Toca la estrella de cualquier gasto para guardarlo como favorito de un toque.')}</p>`;
  }
  return `<div class="favs"><span class="tlab">⭐ ${L('Favorites · tap to add', 'Favoritos · toca para añadir')}</span><div class="favrow">${f.map((x) => {
    const dc = dcOf(Store.S, x.cat);
    return `<button type="button" class="fav" ${attr}="${esc(x.id)}" style="--c:${esc(dc.color)}"><span aria-hidden="true">${esc(dc.emoji)}</span><span class="fn">${esc(x.note || dcName(dc, lang))}</span><b>${fm(x.amt)}</b></button>`;
  }).join('')}</div></div>`;
}

export function addDaily(date, amt, cat, note, rc, refund = false) {
  const S = Store.S;
  const k = date.slice(0, 7);
  const before = limitState(S, k, cat, Store.memo);
  const x = { id: uid(), date, amt: r2(amt), cat, note: note || '' };
  if (refund) x.refund = true;
  if (rc && rc.length) x.rc = [...rc];
  Store.checkpoint();
  ensureMonth(S, k).daily.push(x);
  S.settings.lastCat = cat;
  Store.commit();
  const dc = dcOf(S, cat);
  if (refund) {
    Store.toast(`↩ ${L('Refund', 'Reembolso')} +${fm(amt)} · ${dcName(dc, getLang())}`, true);
    return;
  }
  const after = limitState(S, k, cat, Store.memo);
  if (after && after.lvl !== 'ok' && (!before || before.lvl !== after.lvl)) {
    Store.toast(`${fm(amt)} ${L('added', 'añadido')} · ${after.lvl === 'over' ? '⛔' : '⚠'} ${limitMsg(after)}`, true);
  } else {
    Store.toast(`${dc.emoji} ${fm(amt)} · ${dcName(dc, getLang())} · ${linkText(k, cat)}`, true);
  }
}

export function delDaily(id) {
  const f = findDaily(id);
  if (!f) return;
  Store.checkpoint();
  Store.S.months[f.k].daily = Store.S.months[f.k].daily.filter((x) => x.id !== id);
  Store.commit();
  Store.toast(L('Expense removed.', 'Gasto eliminado.'), true);
}

export function makeFav(id) {
  const f = findDaily(id);
  if (!f) return;
  const x = f.x;
  const fv = Store.S.settings.favs;
  const lang = getLang();
  if (fv.some((v) => v.cat === x.cat && Math.abs(v.amt - x.amt) < 0.005 && (v.note || '') === (x.note || ''))) {
    Store.toast(L('That one is already a favorite.', 'Ese ya es un favorito.'));
    return;
  }
  if (fv.length >= 12) {
    Store.toast(L('You can keep up to 12 favorites. Remove one in Settings first.', 'Puedes tener hasta 12 favoritos. Quita uno en Ajustes primero.'));
    return;
  }
  Store.checkpoint();
  fv.push({ id: uid(), cat: x.cat, amt: r2(x.amt), note: x.note || '' });
  Store.commit();
  Store.toast(L('⭐ Saved “{name}” as a favorite.', '⭐ “{name}” guardado como favorito.', { name: x.note || dcName(dcOf(Store.S, x.cat), lang) }), true);
}

export function useFav(fid, date) {
  const f = Store.S.settings.favs.find((x) => x.id === fid);
  if (f) addDaily(date, f.amt, f.cat, f.note);
}

export function carryOver(k = Store.cur, { autoSuggest = false } = {}) {
  const prev = Store.prevWithData(k);
  if (!prev) {
    Store.toast(L('There is no earlier month to carry over from.', 'No hay un mes anterior desde el que copiar.'));
    return 0;
  }
  Store.checkpoint();
  const S = Store.S;
  const m = ensureMonth(S, k);
  const pm = S.months[prev];
  const has = new Set([...m.incomes, ...m.expenses].map((i) => i.sid));
  let n = 0;
  for (const i of pm.incomes) {
    if (i.recurring && i.freq !== 'one_time' && !has.has(i.sid)) {
      m.incomes.push(JSON.parse(JSON.stringify(i)));
      n++;
    }
  }
  for (const e of pm.expenses) {
    if ((e.recurring || e.freq === 'every_n_months') && e.freq !== 'one_time' && !has.has(e.sid)) {
      const c = JSON.parse(JSON.stringify(e));
      c.actual = null;
      c.paid = false;
      delete c.paidDates;
      c.log = [];
      delete c.rc;
      m.expenses.push(c);
      n++;
      if (pm.alloc[e.sid]) m.alloc[e.sid] = { ...pm.alloc[e.sid] };
      if (pm.alloc['next:' + e.sid] && !m.alloc['next:' + e.sid]) m.alloc['next:' + e.sid] = { ...pm.alloc['next:' + e.sid] };
    }
  }
  const keys = new Set(paychecks(S, k, Store.memo).map((p) => p.key));
  for (const sid in m.alloc) for (const key in m.alloc[sid]) if (!keys.has(key)) delete m.alloc[sid][key];
  if (autoSuggest) suggestCore(S, k, Store.memo);
  Store.commit();
  Store.toast(
    n
      ? L('Carried {n} recurring {word} from {m}.', 'Se copiaron {n} {word} recurrentes de {m}.', { n, word: pluralWord(n, 'item'), m: kLabel(prev) })
      : L('Everything recurring from {m} is already here.', 'Todo lo recurrente de {m} ya está aquí.', { m: kLabel(prev) }),
    n > 0
  );
  return n;
}

function removeItem(list, sid, scope) {
  const S = Store.S;
  for (const x of [Store.cur, ...(scope === 'future' ? Store.laterMonths(Store.cur) : [])]) {
    const m = S.months[x];
    if (!m) continue;
    m[list] = m[list].filter((i) => i.sid !== sid);
    if (list === 'expenses') {
      delete m.alloc[sid];
      delete m.alloc['next:' + sid];
      const pm = S.months[addM(x, -1)];
      if (pm) delete pm.alloc['next:' + sid];
    } else {
      for (const a of Object.values(m.alloc)) for (const key of Object.keys(a)) if (key.startsWith(sid + '#')) delete a[key];
      for (const key of Object.keys(m.over)) if (key.startsWith(sid + '#')) delete m.over[key];
    }
  }
}

export function askDelete(list, sid, name) {
  const run = (scope) => {
    Store.checkpoint();
    removeItem(list, sid, scope);
    closeModal();
    Store.commit();
    Store.toast(L('Deleted “{name}”.', 'Se eliminó “{name}”.', { name }), true);
  };
  if (Store.laterHas(sid, list)) {
    openModal(
      `<h2 id="dlgTitle">${L('Delete', '¿Eliminar')} “${esc(name)}”?</h2>
       <p class="mute">${L('It’s also in later months you’ve already planned.', 'También está en meses posteriores que ya planificaste.')}</p>
       <div class="actions"><button class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button><span class="sp"></span><button class="btn" id="d1">${L('This month only', 'Solo este mes')}</button><button class="btn danger" id="d2">${L('This and later months', 'Este mes y los siguientes')}</button></div>`,
      (d) => {
        d.querySelector('#d1').onclick = () => run('this');
        d.querySelector('#d2').onclick = () => run('future');
      }
    );
  } else {
    run('this');
  }
}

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

/* ---------- Daily Expense modal (inline math, split, shared receipt, draft auto-save, voice, URL/share prefill) ---------- */
export function dailyModal(id, date, prefill = null) {
  const S = Store.S;
  const lang = getLang();
  const f = id ? findDaily(id) : null;
  if (id && !f) return;
  const todayStr = getTodayStr();
  const draft = !f && !prefill ? loadDraft() : null;
  const restoredDraft = !!(draft && (draft.amt || draft.note || (draft.rcs && draft.rcs.length) || draft.splitOn));

  const it = f
    ? f.x
    : {
      date: (prefill?.date && pd(prefill.date) ? prefill.date : null) || draft?.date || date || todayStr,
      amt: prefill?.amt != null && prefill.amt !== '' ? String(prefill.amt) : (draft?.amt || ''),
      cat: prefill?.cat || draft?.cat || S.settings.lastCat || 'groceries',
      note: prefill?.note != null ? prefill.note : (draft?.note || ''),
      rc: prefill?.rc ? [...prefill.rc] : (draft?.rcs ? [...draft.rcs] : []),
    };

  let cat = dcOf(S, it.cat)?.id || S.settings.dcats[0].id;
  const rcs = [...(it.rc || [])];
  let splitOn = !f && !prefill && !!draft?.splitOn;
  let refundOn = !!(f ? f.x.refund : (!prefill && !splitOn && draft?.refundOn));
  let manualCat = !!f;
  const secondCat = (S.settings.dcats.find((x) => x.id !== cat) || S.settings.dcats[0]).id;
  let splits = (!f && !prefill && Array.isArray(draft?.splits) && draft.splits.length >= 2)
    ? draft.splits.map((x) => ({ cat: x.cat, amt: x.amt || '', note: x.note || '' }))
    : [
      { cat, amt: '', note: '' },
      { cat: secondCat, amt: '', note: '' },
    ];

  const catSelOpts = (sel) => S.settings.dcats.map((dc) => `<option value="${esc(dc.id)}"${dc.id === sel ? ' selected' : ''}>${esc(dc.emoji)} ${esc(dcName(dc, lang))}</option>`).join('');
  const hasVoice = supportsVoice();
  const merchants = suggestMerchants(S, 50);
  const merchList = merchants.length
    ? `<datalist id="dmMerch">${merchants.map((m) => `<option value="${esc(m.note)}"></option>`).join('')}</datalist>`
    : '';

  openModal(
    `<form id="df" novalidate>
      <div class="secthead" style="margin-bottom:8px">
        <h2 id="dlgTitle">${f ? L('Edit daily expense', 'Editar gasto diario') : L('Add a daily expense', 'Añadir un gasto diario')}</h2>
        <div class="row">
          <button type="button" class="fchip ref-btn" id="drefBtn" aria-pressed="${refundOn}" title="${L('Log a refund or reimbursement that reduces spending', 'Registrar un reembolso que descuenta del gasto')}">↩ ${L('Refund', 'Reembolso')}</button>
          ${hasVoice ? `<button type="button" class="fchip voice-btn" id="dvoiceBtn" aria-pressed="false" title="${L('Speak an expense (e.g. 14.50 coffee Starbucks)', 'Dicta un gasto (p. ej. 14.50 café Starbucks)')}">🎤 ${L('Voice', 'Voz')}</button>` : ''}
          <button type="button" class="fchip" id="dsplitBtn" aria-pressed="${splitOn}">✂ ${L('Split', 'Dividir')}</button>
        </div>
      </div>
      ${restoredDraft ? `<div class="draft-pill" id="ddraftPill"><span>📝 ${L('Draft restored from earlier', 'Borrador recuperado')}</span><button type="button" class="link" id="ddraftClr">${L('Clear', 'Borrar')}</button></div>` : ''}
      ${f ? '' : favRow('data-mfav')}
      <label class="bigamt math-wrap">
        <span id="damtLab">${splitOn ? L('Total amount', 'Monto total') : refundOn ? L('Refund amount', 'Monto del reembolso') : L('Amount', 'Monto')} <span class="hint">${L('supports math like 48/2 or 12+4.5', 'acepta cálculos como 48/2 o 12+4.5')}</span></span>
        <input name="amt" type="text" inputmode="decimal" placeholder="0.00" value="${esc(it.amt)}" autofocus>
        <span id="dmath" class="math-prev" hidden></span>
      </label>
      <div id="dsingleCat"${splitOn ? ' hidden' : ''}>
        ${catChips(cat, 'mcat')}
        <p class="mute linkhint"><span id="lh">${esc(linkText(it.date.slice(0, 7), cat))}</span> · <button type="button" class="link" id="dlkset" style="color:var(--acc)">${L('Change link', 'Cambiar vínculo')}</button></p>
      </div>
      <div id="dsplitBox" class="split-box"${splitOn ? '' : ' hidden'}>
        <div class="split-head">
          <span class="tlab">${L('Split across categories', 'Dividir entre categorías')}</span>
          <span id="dsplitRem" class="split-rem"></span>
        </div>
        <div id="dsplitRows"></div>
        <button type="button" class="btn small ghost" id="dsplitAdd" style="margin-top:6px">+ ${L('Add category', 'Añadir categoría')}</button>
      </div>
      <div class="two">
        <label>${L('Date', 'Fecha')}<input type="date" name="date" value="${esc(it.date)}"></label>
        <label>${L('Note', 'Nota')} <span class="hint">${L('optional', 'opcional')}</span><input name="note" maxlength="60" list="dmMerch" autocomplete="off" value="${esc(it.note)}" placeholder="${L('e.g. Lunch with Ana', 'p. ej. Comida con Ana')}"></label>
      </div>
      ${merchList}
      ${rcField()}
      <p id="derr" class="bad" hidden></p>
      <div class="actions">${f ? `<button type="button" class="btn danger" id="ddel">${L('Delete', 'Eliminar')}</button>` : ''}<span class="sp"></span><button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button>${f ? '' : `<button type="button" class="btn" id="dmore">${L('Save & add another', 'Guardar y añadir otro')}</button>`}<button class="btn primary">${L('Save', 'Guardar')}</button></div>
    </form>`,
    (d) => {
      const fmEl = d.querySelector('#df');
      const rcDraw = wireRcField(d, rcs);
      wireMathInput(fmEl.amt, d.querySelector('#dmath'));
      const lh = () => (d.querySelector('#lh').textContent = linkText((fmEl.date.value || todayStr).slice(0, 7), cat));
      const byNote = new Map(merchants.map((m) => [m.note.toLowerCase(), m]));

      const persistDraft = () => {
        if (f) return;
        const hasVal = fmEl.amt.value.trim() || fmEl.note.value.trim() || rcs.length || splitOn || refundOn;
        if (!hasVal) clearDraft();
        else saveDraft({ amt: fmEl.amt.value, cat, note: fmEl.note.value, date: fmEl.date.value, rcs: [...rcs], splitOn, refundOn, splits });
      };

      const paintAmtLabel = () => {
        d.querySelector('#damtLab').innerHTML = `${splitOn ? L('Total amount', 'Monto total') : refundOn ? L('Refund amount', 'Monto del reembolso') : L('Amount', 'Monto')} <span class="hint">${L('supports math like 48/2 or 12+4.5', 'acepta cálculos como 48/2 o 12+4.5')}</span>`;
      };

      const selectCat = (newCat, isManual = false) => {
        if (isManual) manualCat = true;
        cat = dcOf(S, newCat)?.id || cat;
        d.querySelectorAll('[data-mcat]').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.mcat === cat)));
        lh();
        persistDraft();
      };

      const updateRem = () => {
        if (!splitOn) return;
        const tot = parseAmountField(fmEl.amt.value);
        const sum = r2(splits.reduce((s, x) => s + (parseAmountField(x.amt) > 0 ? parseAmountField(x.amt) : 0), 0));
        const remEl = d.querySelector('#dsplitRem');
        if (!(tot > 0)) {
          remEl.className = 'split-rem mute';
          remEl.textContent = `${L('Sum', 'Suma')}: ${fm(sum)}`;
          return;
        }
        const rem = r2(tot - sum);
        if (Math.abs(rem) < 0.005) {
          remEl.className = 'split-rem ok';
          remEl.textContent = `✓ ${L('Matches total', 'Cuadra con el total')}`;
        } else if (rem > 0) {
          remEl.className = 'split-rem warn';
          remEl.textContent = L('{amt} remaining', 'Faltan {amt}', { amt: fm(rem) });
        } else {
          remEl.className = 'split-rem bad';
          remEl.textContent = L('{amt} over total', '{amt} de más', { amt: fm(-rem) });
        }
      };

      const drawSplits = () => {
        const box = d.querySelector('#dsplitRows');
        box.innerHTML = splits.map((sp, i) => `
          <div class="split-row" data-si="${i}">
            <select data-sp="cat" aria-label="${L('Category', 'Categoría')}">${catSelOpts(sp.cat)}</select>
            <input type="text" inputmode="decimal" data-sp="amt" value="${esc(sp.amt)}" placeholder="0.00" aria-label="${L('Amount', 'Monto')}">
            <input type="text" maxlength="40" data-sp="note" value="${esc(sp.note)}" placeholder="${L('Note (optional)', 'Nota (opcional)')}" aria-label="${L('Note', 'Nota')}">
            ${splits.length > 2 ? `<button type="button" class="link rmx" data-sp-rm="${i}" aria-label="${L('Remove', 'Quitar')}">×</button>` : '<span></span>'}
          </div>`).join('');
        box.querySelectorAll('[data-sp]').forEach((el) => {
          const idx = +el.closest('[data-si]').dataset.si;
          const field = el.dataset.sp;
          const sync = () => {
            splits[idx][field] = el.value;
            if (field === 'amt' && splits.length === 2 && idx === 0) {
              const tot = parseAmountField(fmEl.amt.value);
              const firstVal = parseAmountField(el.value);
              if (tot > 0 && firstVal > 0 && firstVal < tot) {
                const rest = r2(tot - firstVal).toFixed(2);
                splits[1].amt = rest;
                const other = box.querySelector('[data-si="1"] [data-sp="amt"]');
                if (other) other.value = rest;
              }
            }
            updateRem();
            persistDraft();
          };
          el.addEventListener(field === 'cat' ? 'change' : 'input', sync);
        });
        box.querySelectorAll('[data-sp-rm]').forEach((b) => (b.onclick = () => {
          splits.splice(+b.dataset.spRm, 1);
          drawSplits();
          persistDraft();
        }));
        updateRem();
      };

      if (splitOn) drawSplits();

      const toggleSplit = () => {
        splitOn = !splitOn;
        if (splitOn && refundOn) {
          refundOn = false;
          d.querySelector('#drefBtn').setAttribute('aria-pressed', 'false');
        }
        const btn = d.querySelector('#dsplitBtn');
        btn.setAttribute('aria-pressed', String(splitOn));
        d.querySelector('#dsingleCat').hidden = splitOn;
        d.querySelector('#dsplitBox').hidden = !splitOn;
        paintAmtLabel();
        if (splitOn) {
          splits[0].cat = cat;
          const tot = parseAmountField(fmEl.amt.value);
          if (tot > 0 && !splits[0].amt && !splits[1].amt) {
            const half = r2(tot / 2);
            splits[0].amt = half.toFixed(2);
            splits[1].amt = r2(tot - half).toFixed(2);
          }
          drawSplits();
        }
        persistDraft();
      };

      const toggleRefund = () => {
        refundOn = !refundOn;
        if (refundOn && splitOn) toggleSplit();
        d.querySelector('#drefBtn').setAttribute('aria-pressed', String(refundOn));
        paintAmtLabel();
        persistDraft();
      };

      const draftClr = d.querySelector('#ddraftClr');
      if (draftClr) {
        draftClr.onclick = () => {
          clearDraft();
          fmEl.amt.value = '';
          fmEl.note.value = '';
          fmEl.date.value = date || todayStr;
          rcs.length = 0;
          rcDraw();
          if (splitOn) toggleSplit();
          if (refundOn) toggleRefund();
          d.querySelector('#ddraftPill')?.remove();
          fmEl.amt.focus();
        };
      }

      const vbtn = d.querySelector('#dvoiceBtn');
      const runVoice = () => {
        if (!vbtn) return;
        startVoiceCapture({
          lang,
          onState: (st) => {
            vbtn.setAttribute('aria-pressed', String(st === 'listening'));
            vbtn.classList.toggle('listening', st === 'listening');
            vbtn.textContent = st === 'listening' ? `🔴 ${L('Listening…', 'Escuchando…')}` : `🎤 ${L('Voice', 'Voz')}`;
          },
          onResult: (transcript) => {
            const parsed = parseVoiceExpense(transcript, S, lang);
            if (parsed.amt) {
              fmEl.amt.value = String(parsed.amt);
              fmEl.amt.dispatchEvent(new Event('input', { bubbles: true }));
            }
            if (parsed.note) fmEl.note.value = parsed.note;
            if (parsed.cat) selectCat(parsed.cat);
            persistDraft();
            Store.toast(L('Heard: “{txt}”', 'Escuchado: “{txt}”', { txt: transcript }));
          },
          onError: (err) => {
            if (err === 'not-allowed') Store.toast(L('Microphone permission was denied.', 'Se denegó el permiso del micrófono.'));
            else if (err !== 'no-speech' && err !== 'aborted') Store.toast(L('Could not capture voice. Try again.', 'No se pudo capturar la voz. Intenta de nuevo.'));
          },
        });
      };
      if (vbtn) vbtn.onclick = runVoice;
      if (prefill?.autoVoice && hasVoice) setTimeout(runVoice, 250);

      d.querySelector('#drefBtn').onclick = toggleRefund;
      d.querySelector('#dsplitBtn').onclick = toggleSplit;
      d.querySelector('#dsplitAdd').onclick = () => {
        const usedCats = new Set(splits.map((s) => s.cat));
        const nextCat = (S.settings.dcats.find((x) => !usedCats.has(x.id)) || S.settings.dcats[0]).id;
        splits.push({ cat: nextCat, amt: '', note: '' });
        drawSplits();
        persistDraft();
      };
      fmEl.amt.addEventListener('input', () => { updateRem(); persistDraft(); });
      fmEl.note.addEventListener('input', () => {
        persistDraft();
        if (splitOn) return;
        const raw = fmEl.note.value.trim();
        if (raw.length < 3) return;
        const exact = byNote.get(raw.toLowerCase());
        if (exact) {
          if (!manualCat) selectCat(exact.cat);
          if (!fmEl.amt.value.trim() && exact.amt > 0) {
            fmEl.amt.value = String(exact.amt);
            fmEl.amt.dispatchEvent(new Event('input', { bubbles: true }));
          }
          return;
        }
        if (!manualCat) {
          const guessed = guessDailyCategory(raw, S);
          if (guessed && guessed !== 'other') selectCat(guessed);
        }
      });
      fmEl.date.addEventListener('change', () => { lh(); persistDraft(); });

      d.querySelectorAll('[data-mcat]').forEach((b) => (b.onclick = () => selectCat(b.dataset.mcat, true)));
      d.querySelector('#dlkset').onclick = () => { closeModal(); settingsModal('daily'); };
      d.querySelectorAll('[data-mfav]').forEach((b) => (b.onclick = () => {
        const dt = pd(fmEl.date.value) ? fmEl.date.value : todayStr;
        clearDraft();
        closeModal();
        useFav(b.dataset.mfav, dt);
      }));
      if (f) d.querySelector('#ddel').onclick = () => { closeModal(); delDaily(id); };

      const go = (more) => {
        const dt = pd(fmEl.date.value) ? fmEl.date.value : null;
        const err = (t) => { const e = d.querySelector('#derr'); e.textContent = t; e.hidden = false; };
        if (!dt) return err(L('Pick a date.', 'Elige una fecha.'));

        if (splitOn) {
          const validSplits = [];
          for (const sp of splits) {
            const v = parseAmountField(sp.amt);
            if (v > 0) validSplits.push({ cat: sp.cat, amt: r2(v), note: sp.note.trim() });
          }
          if (validSplits.length < 2) {
            return err(L('Enter amounts for at least 2 split rows.', 'Escribe montos en al menos 2 líneas divididas.'));
          }
          const tot = parseAmountField(fmEl.amt.value);
          const sum = r2(validSplits.reduce((s, x) => s + x.amt, 0));
          if (tot > 0 && Math.abs(tot - sum) > 0.01) {
            return err(L('Split amounts ({sum}) must add up to the total ({tot}).', 'Las partes ({sum}) deben sumar el total ({tot}).', { sum: fm(sum), tot: fm(tot) }));
          }
          const baseNote = fmEl.note.value.trim();
          const groupId = 'sg' + uid();
          const nk = dt.slice(0, 7);
          Store.checkpoint();
          if (f) S.months[f.k].daily = S.months[f.k].daily.filter((x) => x !== f.x);
          const target = ensureMonth(S, nk).daily;
          for (const sp of validSplits) {
            const note = [baseNote, sp.note].filter(Boolean).join(' · ');
            const entry = { id: uid(), date: dt, amt: sp.amt, cat: sp.cat, note, splitGroup: groupId };
            if (rcs.length) entry.rc = [...rcs];
            target.push(entry);
          }
          S.settings.lastCat = validSplits[0].cat;
          clearDraft();
          Store.commit();
          Store.toast(L('Saved split expense ({n} parts · {amt}).', 'Gasto dividido guardado ({n} partes · {amt}).', { n: validSplits.length, amt: fm(sum) }), true);
          if (more && !f) {
            fmEl.amt.value = ''; fmEl.note.value = ''; d.querySelector('#dmath').hidden = true;
            rcs.length = 0; rcDraw();
            splits = [{ cat, amt: '', note: '' }, { cat: secondCat, amt: '', note: '' }];
            drawSplits();
            fmEl.amt.focus();
          } else {
            closeModal();
          }
          return;
        }

        const amt = parseAmountField(fmEl.amt.value);
        if (!(amt > 0)) return err(L('Enter a valid amount (e.g. 12.50 or 35/2).', 'Escribe un monto válido (p. ej. 12.50 o 35/2).'));
        if (f) {
          Store.checkpoint();
          const nk = dt.slice(0, 7);
          Object.assign(f.x, { amt: r2(amt), cat, note: fmEl.note.value.trim(), date: dt });
          if (refundOn) f.x.refund = true; else delete f.x.refund;
          if (rcs.length) f.x.rc = [...rcs]; else delete f.x.rc;
          if (nk !== f.k) {
            S.months[f.k].daily = S.months[f.k].daily.filter((x) => x !== f.x);
            ensureMonth(S, nk).daily.push(f.x);
          }
          S.settings.lastCat = cat;
          closeModal();
          Store.commit();
          Store.toast(L('Expense updated.', 'Gasto actualizado.'), true);
          return;
        }
        clearDraft();
        addDaily(dt, amt, cat, fmEl.note.value.trim(), rcs, refundOn);
        if (more) {
          fmEl.amt.value = ''; fmEl.note.value = ''; d.querySelector('#dmath').hidden = true;
          rcs.length = 0; rcDraw();
          if (refundOn) toggleRefund();
          manualCat = false;
          fmEl.amt.focus();
        } else {
          closeModal();
        }
      };
      fmEl.onsubmit = (ev) => { ev.preventDefault(); go(false); };
      if (!f) d.querySelector('#dmore').onclick = () => go(true);
    }
  );
}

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

/* ---------- Settings modal (with confirmation dialogs for destructive actions) ---------- */
let setTab = 'look';
let runtimeHooks = { onRunSetup: () => {}, getInstEvt: () => null, clearInstEvt: () => {}, isHosted: () => false, isInstalled: () => false };

export function registerSettingsHooks(hooks) {
  runtimeHooks = { ...runtimeHooks, ...hooks };
}

export function lookPickers(st) {
  const isExtra = EXTRA_CURRENCIES.some((c) => c.code === st.currency);
  return `<div class="setgrp"><span class="tlab">${L('Language', 'Idioma')}</span><div class="seg" role="group">${Object.entries(LANGUAGES).map(([k, info]) => `<button type="button" data-set="lang" data-v="${k}" aria-pressed="${st.lang === k}">${esc(info.name)}</button>`).join('')}</div></div>
  <div class="setgrp"><span class="tlab">${L('Currency', 'Moneda')}</span><div class="seg" role="group">${CURRENCIES.map((c) => `<button type="button" data-set="currency" data-v="${c.code}" aria-pressed="${st.currency === c.code}">${esc(c.sym)} ${c.code}</button>`).join('')}</div><select data-set-sel="currency" aria-label="${L('More currencies', 'Más monedas')}" style="margin-top:6px"><option value="">${L('Other currency (CAD, CHF, PLN, UAH, COP, ARS)…', 'Otra moneda (CAD, CHF, PLN, UAH, COP, ARS)…')}</option>${EXTRA_CURRENCIES.map((c) => `<option value="${c.code}"${isExtra && st.currency === c.code ? ' selected' : ''}>${esc(c.sym)} ${c.code} · ${esc(L(c.en, c.es))}</option>`).join('')}</select></div>
  <div class="setgrp"><span class="tlab">${L('Color theme', 'Tema de color')}</span><div class="pals">${Object.entries(PALETTES).map(([k, p]) => `<button type="button" class="pal" data-set="palette" data-v="${k}" aria-pressed="${st.palette === k}" style="--a:${p[2]};--b:${p[3]}"><i></i><span>${L(p[0], p[1])}</span></button>`).join('')}</div></div>
  <div class="setgrp"><span class="tlab">${L('Light or dark', 'Claro u oscuro')}</span><div class="seg" role="group">${[['auto', L('Match device', 'Según el dispositivo')], ['light', L('Light', 'Claro')], ['dark', L('Dark', 'Oscuro')]].map(([k, l]) => `<button type="button" data-set="theme" data-v="${k}" aria-pressed="${st.theme === k}">${l}</button>`).join('')}</div></div>
  <div class="setgrp"><span class="tlab">${L('Type style', 'Tipografía')}</span><div class="seg fonts" role="group">${Object.entries(FONTS).map(([k, f]) => `<button type="button" data-set="font" data-v="${k}" aria-pressed="${st.font === k}" style="font-family:${esc(f[2])}">${L(f[0], f[1])}</button>`).join('')}</div></div>
  <div class="setgrp"><span class="tlab">${L('Corners', 'Esquinas')}</span><div class="seg" role="group">${Object.entries(SHAPES).map(([k, f]) => `<button type="button" data-set="shape" data-v="${k}" aria-pressed="${st.shape === k}" class="shp-${k}">${L(f[0], f[1])}</button>`).join('')}</div></div>`;
}

export function wireLook(d, after) {
  d.querySelectorAll('[data-set]').forEach((b) => (b.onclick = () => {
    Store.S.settings[b.dataset.set] = b.dataset.v;
    if (b.dataset.set === 'lang' || b.dataset.set === 'currency') setLocale(Store.S.settings);
    applyLook();
    Store.commit();
    after();
  }));
  d.querySelectorAll('[data-set-sel]').forEach((sel) => (sel.onchange = () => {
    if (!sel.value) return;
    Store.S.settings[sel.dataset.setSel] = sel.value;
    if (sel.dataset.setSel === 'currency' || sel.dataset.setSel === 'lang') setLocale(Store.S.settings);
    applyLook();
    Store.commit();
    after();
  }));
}

function lineOpts(sel, none) {
  const its = getMonth(Store.S, Store.cur).expenses;
  return `<option value="">${esc(none)}</option>` + its.map((e) => `<option value="${esc(e.sid)}"${e.sid === sel ? ' selected' : ''}>${esc(e.name)} · ${esc(tc(e.cat))}</option>`).join('');
}

function fmtBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function settingsModal(initialTab) {
  if (initialTab) setTab = initialTab;
  const draw = (d) => {
    const S = Store.S;
    const cur = Store.cur;
    const st = S.settings;
    const lang = getLang();
    const used = new Set(Object.values(S.months).flatMap((m) => m.expenses.flatMap((e) => [e.cat, ...(e.tags || [])])));
    const usedD = new Set(Object.values(S.months).flatMap((m) => (m.daily || []).map((x) => x.cat)));
    const tabs = [
      ['look', L('Look & language', 'Aspecto e idioma')],
      ['daily', L('Daily spending', 'Gastos diarios')],
      ['budget', L('Budget', 'Presupuesto')],
      ['data', L('Backup & data', 'Copias y datos')],
    ];
    let body = '';
    if (setTab === 'look') {
      body = `<div class="setgrp"><label class="setname"><span class="tlab">${L('Your name', 'Tu nombre')}</span><input id="sname" maxlength="40" autocomplete="given-name" value="${esc(st.name || '')}" placeholder="${L('Your first name', 'Tu nombre')}"><span class="hint">${L('Used for your greeting on Home. Only saved on this device.', 'Se usa para tu saludo en Inicio. Solo se guarda en este dispositivo.')}</span></label></div>` + lookPickers(st);
    } else if (setTab === 'daily') {
      const nolines = !getMonth(S, cur).expenses.length;
      const baseUrl = `${location.origin}${location.pathname}`;
      const shortcutUrl = `${baseUrl}?add=1&amt=12.50&note=Coffee`;
      body = `<p class="mute" style="margin:0 0 12px;font-size:14px">${L('Daily expenses count toward a budget line, so planned vs. spent stays accurate. Pick your main day-to-day line, or point individual categories (like Groceries) to their own line.', 'Los gastos diarios cuentan para una partida del presupuesto, así lo previsto y lo gastado cuadran. Elige tu partida principal o apunta cada categoría a la suya.')}</p>
        <label class="setrow"><b>${L('Daily expenses count toward', 'Los gastos diarios cuentan para')}</b><select id="dline">${lineOpts(st.dailyLine, L('Nothing: track them separately', 'Nada: llevarlos aparte'))}</select></label>
        ${nolines ? `<p class="note">${L('{m} has no budget lines yet.', '{m} todavía no tiene partidas.', { m: kLabel(cur) })} <button type="button" class="link" id="mkline" style="color:var(--acc)">${L('+ Create “Daily spending”', '+ Crear “Gastos diarios”')}</button></p>` : !st.dailyLine ? `<p class="note"><button type="button" class="link" id="mkline" style="color:var(--acc)">${L('+ Create a “Daily spending” line', '+ Crear una partida “Gastos diarios”')}</button></p>` : ''}
        <h3 class="seth">${L('Daily categories', 'Categorías diarias')}</h3>
        <p class="mute" style="margin:-6px 0 0;font-size:13px">${L('Emoji · color · name · budget line · monthly limit (alerts at 80% and 100%)', 'Emoji · color · nombre · partida · límite mensual (avisos al 80% y 100%)')}</p>
        <div class="dcedit">${st.dcats.map((dc) => `<div class="dcrow" data-dc="${esc(dc.id)}"><input class="emo" maxlength="4" value="${esc(dc.emoji)}" aria-label="Emoji" data-dce="emoji"><input type="color" value="${esc(dc.color)}" aria-label="Color" data-dce="color"><input value="${esc(dcName(dc, lang))}" maxlength="30" aria-label="${L('Name', 'Nombre')}" data-dce="name"><select data-dce="link" aria-label="${L('Counts toward', 'Cuenta para')}">${lineOpts(dc.link, L('Same as above', 'Igual que arriba'))}</select><input data-dce="limit" type="number" min="0" step="1" inputmode="decimal" value="${+dc.limit > 0 ? esc(dc.limit) : ''}" placeholder="${L('No limit', 'Sin límite')}" aria-label="${L('Monthly limit', 'Límite mensual')}">${usedD.has(dc.id) || st.dcats.length < 2 ? '<span></span>' : `<button type="button" class="link rmx" data-rmdc="${esc(dc.id)}" aria-label="${L('Remove', 'Quitar')}">×</button>`}</div>`).join('')}</div>
        <div style="display:flex;gap:8px;margin-top:10px"><input id="ndc" placeholder="${L('New daily category', 'Nueva categoría diaria')}" maxlength="30"><button class="btn" id="adc">${L('Add', 'Añadir')}</button></div>
        <h3 class="seth">⭐ ${L('Favorites', 'Favoritos')}</h3>
        ${st.favs.length ? `<div class="dcedit">${st.favs.map((fv) => { const dc = dcOf(S, fv.cat); return `<div class="favedit" data-fv="${esc(fv.id)}"><span class="dbadge sm" style="--c:${esc(dc.color)}" aria-hidden="true">${esc(dc.emoji)}</span><input data-fve="note" maxlength="40" value="${esc(fv.note)}" placeholder="${esc(dcName(dc, lang))}" aria-label="${L('Name', 'Nombre')}"><input data-fve="amt" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(fv.amt)}" aria-label="${L('Amount', 'Monto')}"><button type="button" class="link rmx" data-rmfv="${esc(fv.id)}" aria-label="${L('Remove', 'Quitar')}">×</button></div>`; }).join('')}</div>` : `<p class="mute" style="font-size:14px;margin:0">${L('No favorites yet. In Daily, tap ☆ next to any expense to add it here.', 'Aún no hay favoritos. En Diario, toca ☆ junto a cualquier gasto para añadirlo aquí.')}</p>`}
        <div class="savebox"><h3 class="seth">⚡ ${L('Apple Pay / iOS Shortcut auto-log', 'Atajo automático para Apple Pay / iOS')}</h3>
          <p class="mute">${L('Open this URL with an iOS Shortcuts Transaction automation (pass Amount & Merchant into amt & note) to log card taps instantly — zero bank login needed.', 'Abre esta URL con una automatización de Transacción en Atajos de iOS (pasa Monto y Comercio a amt y note) para registrar pagos al instante sin conectar tu banco.')}</p>
          <div class="sc-row"><code id="scUrl">${esc(shortcutUrl)}</code><button type="button" class="btn small" id="scCopy">${L('Copy URL', 'Copiar URL')}</button></div>
        </div>`;
    } else if (setTab === 'budget') {
      const bLabels = { need: L('Need', 'Necesidad'), want: L('Want', 'Deseo'), save: L('Savings', 'Ahorro') };
      body = `<label class="check" style="display:flex;gap:10px;align-items:flex-start;font-weight:500"><input type="checkbox" id="roll"${st.rollover ? ' checked' : ''}><span><b>${L('Roll unspent money into next month', 'Pasar el dinero no gastado al mes siguiente')}</b><br><span class="mute">${L('Last month’s income minus what you spent shows up as a “Carryover” you can assign.', 'Los ingresos del mes pasado menos lo gastado aparecen como un “Arrastre” que puedes asignar.')}</span></span></label>
        <h3 class="seth">${L('Budget categories & 50/30/20 buckets', 'Categorías y grupos 50/30/20')}</h3>
        <div class="catb-list" id="cats">${st.categories.map((c) => {
          const bk = catBucket(S, c);
          return `<div class="catb-row"><span class="catb-name"><input type="color" value="${esc(catColor(S, c))}" data-ccol="${esc(c)}" aria-label="${L('Color for', 'Color de')} ${esc(tc(c))}"><b>${esc(tc(c))}</b></span><select class="catb-sel" data-cbucket="${esc(c)}" aria-label="${L('50/30/20 group', 'Grupo 50/30/20')}">${Object.entries(bLabels).map(([k, l]) => `<option value="${k}"${bk === k ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>${used.has(c) || st.categories.length < 2 ? '<span></span>' : `<button type="button" class="link rmx" data-rm="${esc(c)}" aria-label="${L('Remove', 'Quitar')} ${esc(tc(c))}">×</button>`}</div>`;
        }).join('')}</div>
        <div style="display:flex;gap:8px;margin-top:8px"><input id="ncat" placeholder="${L('New category', 'Nueva categoría')}" maxlength="30"><button class="btn" id="acat">${L('Add', 'Añadir')}</button></div>
        <p class="mute" style="font-size:13px;margin:6px 0 0">${L('Tap a color dot to change it, or set Need / Want / Savings for your 50/30/20 split in Insights.', 'Toca el color para cambiarlo o elige Necesidad / Deseo / Ahorro para tu reparto 50/30/20 en Informes.')}</p>
        <h3 class="seth">${L('Your goals', 'Tus metas')}</h3>
        <div class="tchips">${Object.entries(GOALS).map(([k, g]) => `<button type="button" class="tchip" data-goal="${k}" aria-pressed="${st.goals.includes(k)}">${g[0]} ${L(g[1], g[2])}</button>`).join('')}</div>`;
    } else {
      const instEvt = runtimeHooks.getInstEvt();
      const jsonBytes = JSON.stringify(S).length;
      const lastBk = st.lastBackupAt ? lDate(st.lastBackupAt) : L('Never', 'Nunca');
      body = `<p class="syncnote"><span class="sync" data-s="${Store.storageError ? 'error' : 'local'}">📱 ${L('Saved on this device', 'Guardado en este dispositivo')}</span> ${L('Everything saves locally in this browser and works offline. Nothing is sent anywhere. To move your budget to another device, save a backup file here and open it there.', 'Todo se guarda localmente en este navegador y funciona sin conexión. No se envía a ningún sitio. Para mover tu presupuesto a otro dispositivo, guarda una copia aquí y ábrela allí.')}</p>
        ${runtimeHooks.isHosted() && !runtimeHooks.isInstalled() ? `<div class="savebox"><h3 class="seth">📱 ${L('Install it like an app', 'Instálala como una app')}</h3>
        <p class="mute">${L('Get an icon on your home screen. It opens full screen, works offline and keeps your data on this device.', 'Ten un icono en tu pantalla de inicio. Se abre a pantalla completa, funciona sin conexión y guarda tus datos en este dispositivo.')}</p>
        ${instEvt ? `<div class="actions" style="margin-top:8px"><button class="btn primary" id="sinst">📲 ${L('Install app', 'Instalar app')}</button></div>` : `<p class="insthow">${/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document ? L('In Safari, tap <b>Share</b> <span aria-hidden="true">⬆</span> and then <b>Add to Home Screen</b>.', 'En Safari, toca <b>Compartir</b> <span aria-hidden="true">⬆</span> y luego <b>Añadir a pantalla de inicio</b>.') : L('In Chrome or Edge, open the browser menu <b>⋮</b> and choose <b>Install app</b> or <b>Add to Home screen</b>.', 'En Chrome o Edge, abre el menú del navegador <b>⋮</b> y elige <b>Instalar app</b> o <b>Añadir a pantalla de inicio</b>.')}</p>`}</div>` : ''}
        <div class="savebox"><h3 class="seth">💾 ${L('Full backup & Partner Merge', 'Copia completa y combinación en pareja')}</h3>
        <p class="mute">${L('One JSON file containing every month, account, setting, and receipt photo. Share it with your partner or another device to merge cleanly without overwriting.', 'Un archivo JSON con todos los meses, cuentas, ajustes y recibos. Compártelo con tu pareja u otro dispositivo para combinarlo sin sobrescribir.')}</p>
        <div class="storstat">
          <div><b>${esc(lastBk)}</b><span>${L('Last backup', 'Última copia')}</span></div>
          <div><b id="storUsage">${fmtBytes(jsonBytes)}</b><span id="storSub">${L('Budget data · checking receipts…', 'Datos del presupuesto · comprobando recibos…')}</span></div>
        </div>
        <div class="actions" style="margin-top:10px"><button class="btn primary" id="sbk">💾 ${L('Save backup file', 'Guardar copia')}</button><button class="btn" id="smerge">🤝 ${L('Merge partner backup', 'Combinar copia')}</button><button class="btn" id="sopen">📂 ${L('Open / restore', 'Abrir / restaurar')}</button></div></div>
        <h3 class="seth">${L('Calendar, spreadsheet & setup', 'Calendario, hoja de cálculo y configuración')}</h3>
        <div class="actions" style="margin-top:0"><button class="btn" id="sics">📅 ${L('Export bills (.ics)', 'Exportar pagos (.ics)')}</button><button class="btn" id="sexp">${L('Export CSV', 'Exportar CSV')}</button><button class="btn" id="simp">${L('Import CSV', 'Importar CSV')}</button><button class="btn" id="sfb">💬 ${L('Send feedback', 'Enviar comentarios')}</button><button class="btn" id="sob">✨ ${L('Run setup again', 'Repetir la configuración')}</button></div>
        <div class="actions"><button class="btn danger" id="clrM">${L('Clear {m}', 'Borrar {m}', { m: kLabel(cur) })}</button><button class="btn danger" id="clrA">${L('Delete everything', 'Borrar todo')}</button></div>`;
    }

    d.innerHTML = `<h2 id="dlgTitle">${L('Settings', 'Ajustes')}</h2>
      <div class="fchips settabs" role="tablist">${tabs.map(([k, l]) => `<button class="fchip" role="tab" data-st="${k}" aria-selected="${setTab === k}">${l}</button>`).join('')}</div>
      <div class="setbody">${body}</div>
      <div class="actions"><span class="sp"></span><button class="btn primary" data-close>${L('Done', 'Listo')}</button></div>`;

    d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeModal));
    d.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => { setTab = b.dataset.st; draw(d); }));
    const q = (s) => d.querySelector(s);

    if (setTab === 'look') {
      wireLook(d, () => draw(d));
      const nm = q('#sname');
      nm.onchange = () => { st.name = nm.value.trim().slice(0, 40); Store.commit(); };
    }
    if (setTab === 'daily') {
      q('#dline').onchange = (e) => { Store.checkpoint(); st.dailyLine = e.target.value || null; Store.commit(); draw(d); };
      if (q('#mkline')) q('#mkline').onclick = () => { Store.checkpoint(); const e = newDailyLine(cur, 0); st.dailyLine = e.sid; Store.commit(); Store.toast(L('Added “Daily spending” to Plan → Expenses.', 'Se añadió “Gastos diarios” a Plan → Gastos.')); draw(d); };
      d.querySelectorAll('[data-dce]').forEach((inp) => (inp.onchange = () => {
        const dc = st.dcats.find((x) => x.id === inp.closest('[data-dc]').dataset.dc);
        const f = inp.dataset.dce;
        Store.checkpoint();
        if (f === 'name') { const v = inp.value.trim(); dc.name = !v || (dcDef(dc.id) && v === (dcDef(dc.id)[lang] || dcDef(dc.id).en)) ? null : v; }
        else if (f === 'link') dc.link = inp.value || null;
        else if (f === 'limit') dc.limit = +inp.value > 0 ? r2(inp.value) : null;
        else dc[f] = inp.value.trim() || dc[f];
        Store.commit();
      }));
      d.querySelectorAll('[data-fve]').forEach((inp) => (inp.onchange = () => {
        const fv = st.favs.find((x) => x.id === inp.closest('[data-fv]').dataset.fv);
        if (!fv) return;
        Store.checkpoint();
        if (inp.dataset.fve === 'amt') { if (+inp.value > 0) fv.amt = r2(inp.value); }
        else fv.note = inp.value.trim();
        Store.commit();
      }));
      d.querySelectorAll('[data-rmfv]').forEach((b) => (b.onclick = () => { Store.checkpoint(); st.favs = st.favs.filter((x) => x.id !== b.dataset.rmfv); Store.commit(); draw(d); }));
      d.querySelectorAll('[data-rmdc]').forEach((b) => (b.onclick = () => { Store.checkpoint(); st.dcats = st.dcats.filter((x) => x.id !== b.dataset.rmdc); Store.commit(); draw(d); }));
      const add = () => { const v = q('#ndc').value.trim(); if (!v) return; Store.checkpoint(); const i = st.dcats.length; st.dcats.push({ id: 'c' + uid(), emoji: '🏷️', color: CAT_COL[i % CAT_COL.length], name: v, link: null }); Store.commit(); draw(d); };
      q('#adc').onclick = add;
      q('#ndc').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
      if (q('#scCopy')) {
        q('#scCopy').onclick = async () => {
          const url = q('#scUrl').textContent;
          try {
            await navigator.clipboard.writeText(url);
            Store.toast(L('Shortcut URL copied!', '¡URL del atajo copiada!'));
          } catch {
            Store.toast(url);
          }
        };
      }
    }
    if (setTab === 'budget') {
      q('#roll').onchange = (e) => { st.rollover = e.target.checked; Store.commit(); };
      d.querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { st.categories = st.categories.filter((x) => x !== b.dataset.rm); Store.commit(); draw(d); }));
      d.querySelectorAll('[data-ccol]').forEach((i) => (i.onchange = () => { st.catColors[i.dataset.ccol] = i.value; Store.commit(); }));
      d.querySelectorAll('[data-cbucket]').forEach((sel) => (sel.onchange = () => {
        st.catBuckets = st.catBuckets || {};
        st.catBuckets[sel.dataset.cbucket] = sel.value;
        Store.commit();
      }));
      const addc = () => { const v = q('#ncat').value.trim(); if (v && !st.categories.includes(v)) { st.categories.push(v); Store.commit(); } draw(d); };
      q('#acat').onclick = addc;
      q('#ncat').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addc(); } };
      d.querySelectorAll('[data-goal]').forEach((b) => (b.onclick = () => { const g = b.dataset.goal; st.goals = st.goals.includes(g) ? st.goals.filter((x) => x !== g) : [...st.goals, g]; Store.commit(); draw(d); }));
    }
    if (setTab === 'data') {
      const jsonBytes = JSON.stringify(S).length;
      rcStats().then(({ count, bytes }) => {
        const u = q('#storUsage');
        const sub = q('#storSub');
        if (!u || !sub || !u.isConnected) return;
        u.textContent = fmtBytes(jsonBytes + bytes);
        sub.textContent = count
          ? L('Budget {b} · {rc} ({r})', 'Presupuesto {b} · {rc} ({r})', { b: fmtBytes(jsonBytes), rc: rcN(count), r: fmtBytes(bytes) })
          : L('Budget {b} · no receipts stored', 'Presupuesto {b} · sin recibos guardados', { b: fmtBytes(jsonBytes) });
      }).catch(() => {});
      q('#sinst') && (q('#sinst').onclick = async () => {
        const e = runtimeHooks.getInstEvt();
        runtimeHooks.clearInstEvt();
        try {
          await e.prompt();
          const c = await e.userChoice;
          if (c && c.outcome === 'accepted') Store.toast(L('Installed. Find Budget on your home screen.', 'Instalada. Busca Budget en tu pantalla de inicio.'));
        } catch {}
        draw(d);
      });
      q('#sics').onclick = () => exportBillsICS(3);
      q('#sexp').onclick = exportModal;
      q('#sbk').onclick = async () => { await saveBackup(); if (d.isConnected) draw(d); };
      q('#smerge').onclick = () => openBackup('merge');
      q('#sopen').onclick = () => openBackup('replace');
      q('#simp').onclick = importModal;
      q('#sfb').onclick = feedbackModal;
      q('#sob').onclick = () => { closeModal(); runtimeHooks.onRunSetup(); };
      q('#clrM').onclick = () => confirmDialog({
        title: L('Clear {m}?', '¿Borrar {m}?', { m: kLabel(cur) }),
        message: L('All income, expenses, paycheck assignments, and daily spending in {m} will be removed.', 'Se eliminarán todos los ingresos, gastos, asignaciones y gastos diarios de {m}.', { m: kLabel(cur) }),
        detail: L('Your other months stay untouched. You can undo right after.', 'Tus otros meses siguen intactos. Puedes deshacerlo justo después.'),
        confirmLabel: L('Clear {m}', 'Borrar {m}', { m: kLabel(cur) }),
        onConfirm: () => {
          Store.checkpoint();
          delete Store.S.months[cur];
          Store.commit();
          Store.toast(L('Cleared {m}.', 'Se borró {m}.', { m: kLabel(cur) }), true);
        },
      });
      q('#clrA').onclick = () => confirmDialog({
        title: L('Delete everything?', '¿Borrar todos los datos?'),
        message: L('This erases all months, accounts, favorites, goals, and daily links on this device.', 'Esto borra todos los meses, cuentas, favoritos, metas y vínculos diarios en este dispositivo.'),
        detail: L('You can undo right after (receipts stay restorable until automatically cleaned up). Save a backup file first if you want a permanent copy.', 'Puedes deshacerlo justo después (los recibos siguen recuperables hasta limpiarse automáticamente). Guarda una copia antes si quieres conservarlos.'),
        confirmLabel: L('Delete everything', 'Borrar todo'),
        onConfirm: () => {
          Store.checkpoint();
          Store.S.months = {};
          Store.S.settings.dailyLine = null;
          Store.S.settings.dcats.forEach((dc) => { dc.link = null; dc.limit = null; });
          Store.S.settings.favs = [];
          Store.S.settings.accounts = [];
          Store.S.settings.netWorthHistory = {};
          Store.S.settings.goals = [];
          Store.S.settings.name = '';
          Store.S.settings.categories = [...DEF_CATS];
          Store.S.settings.catColors = {};
          Store.S.settings.catBuckets = {};
          Store.S.example = false;
          Store.S.seeded = true;
          Store.commit();
          Store.toast(L('All data deleted.', 'Se borraron todos los datos.'), true);
        },
      });
    }
  };
  openModal('', (d) => draw(d), true);
}

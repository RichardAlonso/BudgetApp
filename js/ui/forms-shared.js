/* Shared form utilities: drafts, appearance, inline math, daily CRUD, month carry-over, delete prompt */
import { PALETTES } from "../constants.js";
import {
  addM, ensureFontLoaded, esc, fm, getLang, kLabel, L, pluralWord, r2, uid,
} from "../i18n.js";
import {
  dcName, dcOf, ensureMonth, evalAmountExpr, getMonth, limitState, lineName, linkSid, paychecks, planned, snapshotNetWorth, suggestCore, totals,
} from "../math.js";
import { findDaily } from "../receipts.js";
import { Store } from "../storage.js";
import { authorTag, isShared } from "../sync.js";
import { closeModal, openModal } from "./modal.js";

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

export function adjustAccountBalance(S, accId, signedExpenseAmt, k = Store.cur) {
  if (!accId || !isFinite(signedExpenseAmt) || Math.abs(signedExpenseAmt) < 0.004) return;
  const acc = (S.settings.accounts || []).find((a) => a.id === accId);
  if (!acc) return;
  const isLiab = acc.type === 'credit' || acc.type === 'loan';
  acc.balance = r2(Math.max(0, (+acc.balance || 0) + (isLiab ? signedExpenseAmt : -signedExpenseAmt)));
  acc.updatedAt = Date.now();
  snapshotNetWorth(S, k);
}

export function addDaily(date, amt, cat, note, rc, refund = false, opts = {}) {
  const S = Store.S;
  const k = date.slice(0, 7);
  const before = limitState(S, k, cat, Store.memo);
  const x = { id: uid(), date, amt: r2(amt), cat, note: note || '' };
  if (refund) x.refund = true;
  if (rc && rc.length) x.rc = [...rc];
  if (opts.acc) x.acc = opts.acc;
  if (opts.favId) x.favId = opts.favId;
  if (isShared()) x.by = authorTag(); // who added it, shown to a partner sharing the budget
  Store.checkpoint();
  ensureMonth(S, k).daily.push(x);
  if (opts.acc && opts.updateBal) adjustAccountBalance(S, opts.acc, refund ? -r2(amt) : r2(amt), k);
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


/* Daily Expense modal: inline math, split, refunds, foreign currency, shared receipt, draft auto-save, voice, URL/share prefill */
import { ALL_CURRENCIES } from "../constants.js";
import { guessDailyCategory } from "../csv.js";
import {
  esc, fm, getLang, getTodayStr, L, pd, r2, rcN, uid,
} from "../i18n.js";
import {
  dcName, dcOf, ensureMonth, limitState, suggestMerchants,
} from "../math.js";
import { findDaily, rcField, rcSave, wireRcField } from "../receipts.js";
import { Store } from "../storage.js";
import { parseVoiceExpense, startVoiceCapture, supportsVoice } from "../voice.js";
import { closeModal, openModal } from "./modal.js";
import {
  addDaily, adjustAccountBalance, catChips, clearDraft, delDaily, favRow, limitMsg, linkText, loadDraft, parseAmountField, saveDraft, useFav, wireMathInput,
} from "./forms-shared.js";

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

  const homeCur = S.settings.currency || 'USD';
  const fxOpts = ALL_CURRENCIES.filter((c) => c.code !== homeCur);
  let fxOn = false;
  let fxCode = fxOpts[0]?.code || 'EUR';
  const fxSavedRate = (code) => (S.settings.fxRates?.[code] > 0 ? String(S.settings.fxRates[code]) : '');

  openModal(
    `<form id="df" novalidate>
      <div class="secthead" style="margin-bottom:8px">
        <h2 id="dlgTitle">${f ? L('Edit daily expense', 'Editar gasto diario') : L('Add a daily expense', 'Añadir un gasto diario')}</h2>
        <div class="row">
          <button type="button" class="fchip ref-btn" id="drefBtn" aria-pressed="${refundOn}" title="${L('Log a refund or reimbursement that reduces spending', 'Registrar un reembolso que descuenta del gasto')}">↩ ${L('Refund', 'Reembolso')}</button>
          <button type="button" class="fchip" id="dfxBtn" aria-pressed="false" title="${L('Convert a foreign-currency expense into {cur}', 'Convertir un gasto en otra moneda a {cur}', { cur: homeCur })}">💱 ${L('FX', 'Divisa')}</button>
          ${hasVoice ? `<button type="button" class="fchip voice-btn" id="dvoiceBtn" aria-pressed="false" title="${L('Speak an expense (e.g. 14.50 coffee Starbucks)', 'Dicta un gasto (p. ej. 14.50 café Starbucks)')}">🎤 ${L('Voice', 'Voz')}</button>` : ''}
          <button type="button" class="fchip" id="dsplitBtn" aria-pressed="${splitOn}">✂ ${L('Split', 'Dividir')}</button>
        </div>
      </div>
      ${restoredDraft ? `<div class="draft-pill" id="ddraftPill"><span>📝 ${L('Draft restored from earlier', 'Borrador recuperado')}</span><button type="button" class="link" id="ddraftClr">${L('Clear', 'Borrar')}</button></div>` : ''}
      ${f ? '' : favRow('data-mfav')}
      <div id="dfxBox" class="fx-box" hidden>
        <div class="fx-grid">
          <label>${L('Foreign currency', 'Moneda extranjera')}<select id="dfxCur">${fxOpts.map((c) => `<option value="${c.code}">${esc(c.sym)} ${c.code}</option>`).join('')}</select></label>
          <label>${L('Foreign amount', 'Monto original')}<input id="dfxAmt" type="number" step="0.01" min="0" inputmode="decimal" placeholder="18.50"></label>
          <label>${L('Rate', 'Tipo')} <span class="hint">(1 → ${esc(homeCur)})</span><input id="dfxRate" type="number" step="0.0001" min="0" inputmode="decimal" value="${esc(fxSavedRate(fxCode))}" placeholder="1.09"></label>
        </div>
        <p class="mute" id="dfxPrev" style="margin:6px 0 0;font-size:12.5px">${L('Saved rates are remembered locally for next time.', 'Los tipos de cambio se guardan localmente para la próxima vez.')}</p>
      </div>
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
      ${(S.settings.accounts || []).length ? `<div class="two" style="align-items:end">
        <label>${L('Account / Card', 'Cuenta / Tarjeta')} <span class="hint">${L('optional', 'opcional')}</span>
          <select name="acc"><option value="">${L('None', 'Ninguna')}</option>${S.settings.accounts.map((a) => `<option value="${esc(a.id)}"${it.acc === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
        </label>
        ${f ? '<span></span>' : `<label class="check" style="margin-bottom:8px"><input type="checkbox" name="accBal" checked> ${L('Update account balance', 'Actualizar saldo de cuenta')}</label>`}
      </div>` : ''}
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
      const fxBtn = d.querySelector('#dfxBtn');
      const fxBox = d.querySelector('#dfxBox');
      const fxCurEl = d.querySelector('#dfxCur');
      const fxAmtEl = d.querySelector('#dfxAmt');
      const fxRateEl = d.querySelector('#dfxRate');
      const fxPrevEl = d.querySelector('#dfxPrev');
      const calcFx = () => {
        fxCode = fxCurEl.value;
        const a = +fxAmtEl.value;
        const r = +fxRateEl.value;
        const meta = ALL_CURRENCIES.find((c) => c.code === fxCode);
        if (a > 0 && r > 0) {
          const conv = r2(a * r);
          fmEl.amt.value = conv.toFixed(2);
          fmEl.amt.dispatchEvent(new Event('input', { bubbles: true }));
          fxPrevEl.innerHTML = `${esc(meta?.sym || fxCode)}${r2(a)} × ${r} = <b>${fm(conv)}</b>`;
        } else {
          fxPrevEl.textContent = L('Saved rates are remembered locally for next time.', 'Los tipos de cambio se guardan localmente para la próxima vez.');
        }
      };
      fxBtn.onclick = () => {
        fxOn = !fxOn;
        fxBtn.setAttribute('aria-pressed', String(fxOn));
        fxBox.hidden = !fxOn;
        if (fxOn) fxAmtEl.focus();
      };
      fxCurEl.onchange = () => {
        fxCode = fxCurEl.value;
        fxRateEl.value = fxSavedRate(fxCode);
        calcFx();
      };
      fxAmtEl.oninput = calcFx;
      fxRateEl.oninput = calcFx;

      if (f) d.querySelector('#ddel').onclick = () => { closeModal(); delDaily(id); };

      const applyFxMeta = (rawNote) => {
        if (!fxOn) return rawNote;
        const a = +fxAmtEl.value;
        const r = +fxRateEl.value;
        if (!(a > 0 && r > 0)) return rawNote;
        S.settings.fxRates = S.settings.fxRates || {};
        S.settings.fxRates[fxCode] = r;
        const meta = ALL_CURRENCIES.find((c) => c.code === fxCode);
        const tag = `(${meta?.sym || fxCode}${r2(a)})`;
        if (rawNote.includes(tag)) return rawNote;
        return [rawNote, tag].filter(Boolean).join(' ').slice(0, 60);
      };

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
          const baseNote = applyFxMeta(fmEl.note.value.trim());
          const groupId = 'sg' + uid();
          const nk = dt.slice(0, 7);
          Store.checkpoint();
          if (f) S.months[f.k].daily = S.months[f.k].daily.filter((x) => x !== f.x);
          const accId = fmEl.acc ? fmEl.acc.value : '';
          const updBal = !f && accId && fmEl.accBal?.checked;
          const target = ensureMonth(S, nk).daily;
          for (const sp of validSplits) {
            const note = [baseNote, sp.note].filter(Boolean).join(' · ');
            const entry = { id: uid(), date: dt, amt: sp.amt, cat: sp.cat, note, splitGroup: groupId };
            if (accId) entry.acc = accId;
            if (rcs.length) entry.rc = [...rcs];
            target.push(entry);
          }
          if (updBal) adjustAccountBalance(S, accId, sum, nk);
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
        const finalNote = applyFxMeta(fmEl.note.value.trim());
        const accId = fmEl.acc ? fmEl.acc.value : '';
        if (f) {
          Store.checkpoint();
          const nk = dt.slice(0, 7);
          Object.assign(f.x, { amt: r2(amt), cat, note: finalNote, date: dt });
          if (accId) f.x.acc = accId; else delete f.x.acc;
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
        addDaily(dt, amt, cat, finalNote, rcs, refundOn, { acc: accId || null, updateBal: !!(accId && fmEl.accBal?.checked) });
        if (more) {
          fmEl.amt.value = ''; fmEl.note.value = ''; fxAmtEl.value = ''; d.querySelector('#dmath').hidden = true;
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


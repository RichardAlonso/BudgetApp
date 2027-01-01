/* Backup JSON export/import with Smart Partner Merge, passphrase encryption, Web Share, .ics calendar export, CSV & bank statement modals, printable summary */
import { DEF_CATS } from './constants.js';
import { decryptBackup, encryptBackup, isEncryptedBackup, supportsCrypto } from './crypto.js';
import { fromCSV, isPlannerCSV, parseBankCSV, toCSV } from './csv.js';
import {
  addM, dfmt, esc, fm, getLang, getTodayStr, kLabel, kp, L, lDate, mName, moN, pd, pluralWord, r2, rcN, sDate, setLocale, tc, uid,
} from './i18n.js';
import { buildBillsICS } from './ics.js';
import {
  dailyMap, dcName, dcOf, debtStart, ensureMonth, getMonth, hasAny, monthlyAvg, payoff, pcName, planned, totals,
} from './math.js';
import { mergeStates } from './merge.js';
import { isOFX, isQIF, parseOFX, parseQIF } from './ofx.js';
import { putReceipts, rcGet, rcIdsIn } from './receipts.js';
import { normalizeState, Store } from './storage.js';
import { closeModal, openModal } from './ui/modal.js';

export function download(name, data, type) {
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const u = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = u;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 4000);
  return Promise.resolve(true);
}

function canShareFiles() {
  try {
    if (typeof navigator === 'undefined' || !navigator.share || !navigator.canShare) return false;
    const probe = new File(['{}'], 'test.json', { type: 'application/json' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export async function exportBillsICS(monthsAhead = 3) {
  const { text, count } = buildBillsICS(Store.S, Store.cur, monthsAhead, 2);
  if (!count) {
    Store.toast(L('No bills with due dates found to export.', 'No se encontraron pagos con fecha para exportar.'));
    return;
  }
  const name = `budget-bills-${Store.cur}.ics`;
  try {
    await download(name, text, 'text/calendar;charset=utf-8');
    Store.toast(L('Exported {n} bill reminders to {name}. Open it to add to your calendar.', 'Se exportaron {n} recordatorios a {name}. Ábrelo para añadirlos a tu calendario.', { n: count, name }));
  } catch {
    Store.toast(L('The download was cancelled or blocked.', 'La descarga se canceló o bloqueó.'));
  }
}

function lastT(d) {
  let t = +(d && d._t) || 0;
  for (const k in (d && d.months) || {}) t = Math.max(t, +d.months[k]._t || 0);
  return t;
}

export function sanitizeBackupState(state) {
  const data = JSON.parse(JSON.stringify(state));
  delete data.tomb;
  if (data.settings && typeof data.settings === 'object') delete data.settings.pinLock;
  return data;
}

async function buildPayload(withRc = true) {
  const S = Store.S;
  const data = sanitizeBackupState(S);
  const out = { app: 'monthly-budget-planner', v: 3, t: lastT(S) || Date.now(), savedAt: Date.now(), data, receipts: {} };
  if (withRc) {
    for (const id of rcIdsIn(S)) {
      const r = await rcGet(id);
      if (r) out.receipts[id] = { type: r.type, data: r.data, at: r.at };
    }
  }
  return out;
}

export function saveBackup() {
  const shareOk = canShareFiles();
  const cryptoOk = supportsCrypto();
  return new Promise((resolve) => {
    openModal(
      `<form id="bkSaveF" novalidate>
        <h2 id="dlgTitle">💾 ${L('Save backup file', 'Guardar copia de seguridad')}</h2>
        <p class="mute" style="margin:0">${L('Includes every month, account, setting, and receipt photo. Restore or merge it on any device.', 'Incluye todos los meses, cuentas, ajustes y recibos. Restáurala o combínala en cualquier dispositivo.')}</p>
        ${cryptoOk ? `<label class="check" style="margin-top:12px;align-items:flex-start"><input type="checkbox" id="bkEncOn"><span><b>🔒 ${L('Protect with a password (AES-256)', 'Proteger con contraseña (AES-256)')}</b><br><span class="hint">${L('Encrypts the file on your device so it’s safe in iCloud, Google Drive, or messaging apps.', 'Cifra el archivo en tu dispositivo para guardarlo con seguridad en iCloud, Google Drive o mensajería.')}</span></span></label>
        <div class="bk-enc" id="bkEncBox" hidden>
          <label>${L('Backup password', 'Contraseña de la copia')}<input type="password" id="bkPass" autocomplete="new-password" placeholder="${L('At least 4 characters', 'Al menos 4 caracteres')}"></label>
          <label>${L('Confirm password', 'Confirmar contraseña')}<input type="password" id="bkPass2" autocomplete="new-password"></label>
          <p class="mute" style="margin:0;font-size:12.5px">⚠ ${L('Remember this password — there is no server, so it cannot be recovered if lost.', 'Recuerda esta contraseña: no hay servidor, así que no se puede recuperar si se pierde.')}</p>
        </div>` : ''}
        <p id="bkErr" class="bad" hidden></p>
        <div class="actions" style="margin-top:16px">
          <span class="sp"></span>
          <button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button>
          ${shareOk ? `<button type="button" class="btn" id="bkShare">📤 ${L('Share file', 'Compartir')}</button>` : ''}
          <button type="submit" class="btn primary" id="bkDl">💾 ${L('Download file', 'Descargar archivo')}</button>
        </div>
      </form>`,
      (d) => {
        const encChk = d.querySelector('#bkEncOn');
        const encBox = d.querySelector('#bkEncBox');
        if (encChk && encBox) {
          encChk.onchange = () => {
            encBox.hidden = !encChk.checked;
            if (encChk.checked) d.querySelector('#bkPass')?.focus();
          };
        }
        const err = (t) => { const e = d.querySelector('#bkErr'); e.textContent = t; e.hidden = false; };
        const run = async (mode) => {
          d.querySelector('#bkErr').hidden = true;
          const useEnc = !!(encChk && encChk.checked);
          let pass = '';
          if (useEnc) {
            pass = d.querySelector('#bkPass').value;
            const pass2 = d.querySelector('#bkPass2').value;
            if (pass.length < 4) return err(L('Use at least 4 characters for the password.', 'Usa al menos 4 caracteres para la contraseña.'));
            if (pass !== pass2) return err(L('The two passwords don’t match.', 'Las dos contraseñas no coinciden.'));
          }
          const dlBtn = d.querySelector('#bkDl');
          const shBtn = d.querySelector('#bkShare');
          if (dlBtn) dlBtn.disabled = true;
          if (shBtn) shBtn.disabled = true;
          try {
            const payload = await buildPayload(true);
            const outObj = useEnc ? await encryptBackup(payload, pass) : payload;
            const json = JSON.stringify(outObj);
            const base = `${L('budget-backup', 'copia-presupuesto')}-${getTodayStr()}`;
            const name = useEnc ? `${base}.encrypted.json` : `${base}.json`;
            if (mode === 'share' && shareOk) {
              const file = new File([json], name, { type: 'application/json' });
              await navigator.share({ files: [file], title: L('Budget Planner backup', 'Copia de Budget Planner') });
            } else {
              await download(name, new Blob([json], { type: 'application/json' }), 'application/json');
            }
            Store.S.settings.lastBackupAt = Date.now();
            Store.S.settings.backupSnoozeUntil = null;
            closeModal();
            Store.commit();
            Store.toast(useEnc
              ? L('Saved encrypted backup {name}', 'Copia cifrada guardada: {name}', { name })
              : L('Saved {name}', 'Guardado {name}', { name }));
            resolve(true);
          } catch (e) {
            if (dlBtn) dlBtn.disabled = false;
            if (shBtn) shBtn.disabled = false;
            if (e && e.name === 'AbortError') return;
            err(L('The download was cancelled or blocked.', 'La descarga se canceló o bloqueó.'));
          }
        };
        d.querySelector('#bkSaveF').onsubmit = (ev) => { ev.preventDefault(); run('download'); };
        const shBtn = d.querySelector('#bkShare');
        if (shBtn) shBtn.onclick = () => run('share');
        d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => { closeModal(); resolve(false); }));
      }
    );
  });
}

function readPayload(text) {
  let p = null;
  const t = text.trim();
  if (t.startsWith('{')) {
    try { p = JSON.parse(t); } catch {}
  } else {
    const el = new DOMParser().parseFromString(t, 'text/html').getElementById('budget-data');
    if (el) try { p = JSON.parse(el.textContent); } catch {}
  }
  if (isEncryptedBackup(p)) return p;
  if (!p || p.app !== 'monthly-budget-planner' || !p.data || typeof p.data !== 'object') {
    throw new Error(L('That file isn’t a backup from this planner.', 'Ese archivo no es una copia de este planificador.'));
  }
  return p;
}

function showOpenBackupChoice(p, defaultMode) {
  const months = Object.keys(p.data.months || {}).filter((k) => hasAny(p.data.months[k]));
  const nr = Object.keys(p.receipts || {}).length;
  const hasLocal = Object.values(Store.S.months || {}).some(hasAny) && !Store.S.example;
  const preview = hasLocal ? mergeStates(Store.S, p.data).stats : null;
  const initMode = hasLocal ? defaultMode : 'replace';

  const mergeHint = preview
    ? L('Adds {d} daily {dw}, {e} bills/expenses, and {m} new {mw} without erasing your own.', 'Añade {d} gastos diarios, {e} partidas y {m} meses nuevos sin borrar los tuyos.', {
      d: preview.dailyAdded,
      dw: pluralWord(preview.dailyAdded, 'entry'),
      e: preview.expensesAdded + preview.incomesAdded,
      m: preview.monthsAdded,
      mw: pluralWord(preview.monthsAdded, 'month'),
    })
    : L('Combines both files cleanly without overwriting your entries.', 'Combina ambos archivos sin sobrescribir tus registros.');

  openModal(
    `<h2 id="dlgTitle">📂 ${L('Open this backup?', '¿Abrir esta copia?')}</h2>
     <p>${L('Saved {date}: {mo} with data{rc}.', 'Guardada el {date}: {mo} con datos{rc}.', {
       date: lDate(p.savedAt || p.t),
       mo: moN(months.length),
       rc: nr ? `, ${rcN(nr)}` : '',
     })}</p>
     <div class="choices">
       ${hasLocal ? `<label><input type="radio" name="bkmode" value="merge"${initMode === 'merge' ? ' checked' : ''}><span><b>🤝 ${L('Smart merge (couples / another device)', 'Combinación inteligente (pareja / otro dispositivo)')}</b><br><span class="mute">${esc(mergeHint)}</span></span></label>` : ''}
       <label><input type="radio" name="bkmode" value="replace"${initMode === 'replace' ? ' checked' : ''}><span><b>📂 ${L('Replace everything', 'Reemplazar todo')}</b><br><span class="mute">${L('Replaces the budget that’s here now with this file. You can undo right after.', 'Reemplaza el presupuesto que hay ahora por este archivo. Puedes deshacerlo justo después.')}</span></span></label>
     </div>
     <div class="actions"><span class="sp"></span><button class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button><button class="btn primary" id="bkgo">${L('Continue', 'Continuar')}</button></div>`,
    (d) => {
      d.querySelector('#bkgo').onclick = async () => {
        const mode = d.querySelector('input[name=bkmode]:checked')?.value || 'replace';
        await putReceipts(p.receipts);
        Store.checkpoint();
        const tomb = Store.S.tomb;
        const localPin = Store.S.settings.pinLock || null;
        if (mode === 'merge') {
          const { merged, stats } = mergeStates(Store.S, p.data);
          Store.S = normalizeState(merged);
          Store.S.settings.pinLock = localPin;
          if (tomb) Store.S.tomb = tomb;
          closeModal();
          Store.commit();
          Store.toast(
            L('Merged! Added {d} daily {dw} and {e} budget items.', '¡Combinado! Se añadieron {d} gastos diarios y {e} partidas.', {
              d: stats.dailyAdded,
              dw: pluralWord(stats.dailyAdded, 'entry'),
              e: stats.expensesAdded + stats.incomesAdded,
            }),
            true
          );
        } else {
          Store.S = normalizeState(sanitizeBackupState(p.data));
          Store.S.settings.pinLock = localPin;
          if (tomb) Store.S.tomb = tomb;
          setLocale(Store.S.settings);
          closeModal();
          Store.commit();
          Store.toast(L('Backup opened.', 'Copia abierta.'), true);
        }
      };
    }
  );
}

function promptDecryptBackup(envelope, defaultMode) {
  openModal(
    `<form id="bkDecF" novalidate>
      <h2 id="dlgTitle">🔒 ${L('Unlock encrypted backup', 'Desbloquear copia cifrada')}</h2>
      <p class="mute" style="margin:0 0 12px">${L('Saved {date}. Enter the password you used when saving this backup.', 'Guardada el {date}. Escribe la contraseña que usaste al guardar esta copia.', { date: lDate(envelope.savedAt || Date.now()) })}</p>
      <label>${L('Backup password', 'Contraseña de la copia')}<input type="password" id="bkDecPass" autocomplete="current-password" required autofocus></label>
      <p id="bkDecErr" class="bad" hidden></p>
      <div class="actions" style="margin-top:16px">
        <span class="sp"></span>
        <button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button>
        <button type="submit" class="btn primary" id="bkDecGo">${L('Unlock', 'Desbloquear')}</button>
      </div>
    </form>`,
    (d) => {
      const form = d.querySelector('#bkDecF');
      const err = (t) => { const e = d.querySelector('#bkDecErr'); e.textContent = t; e.hidden = false; };
      form.onsubmit = async (ev) => {
        ev.preventDefault();
        const pass = d.querySelector('#bkDecPass').value;
        if (!pass) return err(L('Enter the backup password.', 'Escribe la contraseña de la copia.'));
        const btn = d.querySelector('#bkDecGo');
        btn.disabled = true;
        try {
          const decrypted = await decryptBackup(envelope, pass);
          showOpenBackupChoice(decrypted, defaultMode);
        } catch {
          btn.disabled = false;
          err(L('Wrong password or damaged backup file. Try again.', 'Contraseña incorrecta o archivo dañado. Intenta de nuevo.'));
          d.querySelector('#bkDecPass')?.select();
        }
      };
    }
  );
}

export function openBackup(defaultMode = 'merge') {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,.html,application/json,text/html';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    if (!f) return;
    let p;
    try { p = readPayload(await f.text()); } catch (e) { Store.toast(e.message); return; }
    if (isEncryptedBackup(p)) {
      promptDecryptBackup(p, defaultMode);
    } else {
      showOpenBackupChoice(p, defaultMode);
    }
  };
  inp.click();
}

export function exportModal() {
  const S = Store.S;
  const cur = Store.cur;
  const all = Object.keys(S.months).filter((k) => hasAny(S.months[k])).sort();
  openModal(
    `<h2 id="dlgTitle">${L('Export to CSV', 'Exportar a CSV')}</h2>
     <div class="choices">
       <label><input type="radio" name="scope" value="month" checked> ${L('{m} only', 'Solo {m}', { m: kLabel(cur) })}</label>
       <label><input type="radio" name="scope" value="all"> ${L('All months', 'Todos los meses')} (${all.length})</label>
     </div>
     <p class="mute" style="margin:0">${L('Opens in Excel, Google Sheets or Numbers. Keep it as a backup and import it here any time.', 'Se abre en Excel, Google Sheets o Numbers. Guárdalo como copia y vuelve a importarlo cuando quieras.')}</p>
     <div class="actions"><span class="sp"></span><button class="btn ghost" data-close>${L('Close', 'Cerrar')}</button><button class="btn primary" id="xdl">${L('Download CSV', 'Descargar CSV')}</button></div>
     <details><summary>${L('Download didn’t start? Copy the CSV instead', '¿No empezó la descarga? Copia el CSV')}</summary><textarea readonly id="xtxt" aria-label="CSV"></textarea><div class="actions"><button class="btn" id="xcp">${L('Copy CSV', 'Copiar CSV')}</button></div></details>`,
    (d) => {
      const csv = () => {
        const sc = d.querySelector('input[name=scope]:checked').value;
        return { text: toCSV(S, sc === 'all' ? all : [cur]), name: sc === 'all' ? 'budget-all-months.csv' : `budget-${cur}.csv` };
      };
      const fill = () => { d.querySelector('#xtxt').value = csv().text; };
      fill();
      d.querySelectorAll('input[name=scope]').forEach((r) => (r.onchange = fill));
      d.querySelector('#xdl').onclick = async () => {
        const c = csv();
        try {
          await download(c.name, '\uFEFF' + c.text, 'text/csv;charset=utf-8');
          Store.toast(L('Saved {name}', 'Guardado {name}', { name: c.name }));
        } catch {
          d.querySelector('details').open = true;
          Store.toast(L('The download was cancelled or blocked. You can copy the CSV below.', 'La descarga se canceló o bloqueó. Puedes copiar el CSV abajo.'));
        }
      };
      d.querySelector('#xcp').onclick = async () => {
        const t = d.querySelector('#xtxt');
        try {
          await navigator.clipboard.writeText(t.value);
          Store.toast(L('CSV copied. Paste it into a file ending in .csv', 'CSV copiado. Pégalo en un archivo terminado en .csv'));
        } catch {
          t.select();
          Store.toast(L('Press Ctrl+C or ⌘C to copy', 'Pulsa Ctrl+C o ⌘C para copiar'));
        }
      };
    }
  );
}

export function importModal() {
  openModal(
    `<h2 id="dlgTitle">${L('Import statement or CSV', 'Importar extracto o CSV')}</h2>
     <p class="mute" style="margin:0 0 12px">${L('Supports planner CSV backups and bank / credit card statements (.csv, .ofx, .qfx, .qif). Nothing changes until you confirm.', 'Acepta copias CSV de este planificador y extractos bancarios o de tarjeta (.csv, .ofx, .qfx, .qif). No cambia nada hasta que confirmes.')}</p>
     <label style="display:grid;gap:6px;font-weight:600;font-size:14px">${L('Choose file', 'Elegir archivo')}<input type="file" id="ifile" accept=".csv,.ofx,.qfx,.qif,text/csv,application/x-ofx"></label>
     <details><summary>${L('Or paste CSV / OFX text', 'O pega el texto CSV / OFX')}</summary><textarea id="itxt" aria-label="CSV"></textarea></details>
     <p id="ierr" class="bad" hidden></p>
     <div class="actions"><span class="sp"></span><button class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button><button class="btn primary" id="inext">${L('Continue', 'Continuar')}</button></div>`,
    (d) => {
      const err = (t) => { const e = d.querySelector('#ierr'); e.textContent = t; e.hidden = false; };
      d.querySelector('#inext').onclick = async () => {
        let text = d.querySelector('#itxt').value;
        const file = d.querySelector('#ifile').files[0];
        if (file) {
          try { text = await file.text(); } catch { return err(L('Couldn’t read that file.', 'No se pudo leer ese archivo.')); }
        }
        if (!text.trim()) return err(L('Choose a file or paste statement text first.', 'Primero elige un archivo o pega el texto del extracto.'));
        if (isOFX(text)) {
          const parsed = parseOFX(text, { S: Store.S });
          if (!parsed.items.length) return err(L('No transactions found in that OFX/QFX file.', 'No se encontraron movimientos en ese archivo OFX/QFX.'));
          bankImportModal(text, parsed);
        } else if (isQIF(text)) {
          const parsed = parseQIF(text, { S: Store.S });
          if (!parsed.items.length) return err(L('No transactions found in that QIF file.', 'No se encontraron movimientos en ese archivo QIF.'));
          bankImportModal(text, parsed);
        } else if (isPlannerCSV(text)) {
          let data;
          try { data = fromCSV(text, { lang: getLang() }); } catch (e) { return err(e.message); }
          importChoice(data);
        } else {
          const parsed = parseBankCSV(text, { lang: getLang(), S: Store.S });
          if (!parsed.headers.length) return err(L('That file is empty.', 'Ese archivo está vacío.'));
          bankImportModal(text, parsed);
        }
      };
    }
  );
}

function bankImportModal(rawText, initialParsed) {
  const S = Store.S;
  const lang = getLang();
  let state = initialParsed;
  const isStructured = state.format === 'ofx' || state.format === 'qif';
  let mapping = state.mapping ? { ...state.mapping } : null;
  let includeRefunds = false;

  const colOpts = (sel) => state.headers.map((h, i) => `<option value="${i}"${i === sel ? ' selected' : ''}>${esc(h || `Column ${i + 1}`)}</option>`).join('');
  const catOpts = (sel) => S.settings.dcats.map((dc) => `<option value="${esc(dc.id)}"${dc.id === sel ? ' selected' : ''}>${esc(dc.emoji)} ${esc(dcName(dc, lang))}</option>`).join('');

  const draw = (d) => {
    const items = state.items;
    const selCount = items.filter((x) => x.selected).length;
    const dupCount = items.filter((x) => x.dup).length;
    const selSum = r2(items.filter((x) => x.selected).reduce((s, x) => s + (x.refund ? -x.amt : x.amt), 0));

    const rowsHtml = items.length
      ? items.slice(0, 120).map((it, idx) => `
        <tr class="${it.dup ? 'bdup' : ''}">
          <td><input type="checkbox" data-bsel="${idx}"${it.selected ? ' checked' : ''} aria-label="${esc(it.note || it.date)}"></td>
          <td class="mute" style="white-space:nowrap">${esc(sDate(pd(it.date)))}</td>
          <td><b>${esc(it.note || '—')}</b>${it.refund ? ` <span class="badge ref">↩ ${L('Refund', 'Reembolso')}</span>` : ''}${it.dup ? ` <span class="badge warn">${L('possible duplicate', 'posible duplicado')}</span>` : ''}</td>
          <td><select data-bcat="${idx}" aria-label="${L('Category', 'Categoría')}">${catOpts(it.cat)}</select></td>
          <td class="num${it.refund ? ' ok' : ''}">${it.refund ? '+' : ''}${fm(it.amt)}</td>
        </tr>`).join('')
      : `<tr><td colspan="5" class="mute">${L('No expenses found with these columns. Try toggling the sign option or choosing another column.', 'No se encontraron gastos con estas columnas. Prueba cambiar el signo o elegir otra columna.')}</td></tr>`;

    const controlsHtml = isStructured
      ? `<label class="check" style="margin:0 0 12px;font-weight:500"><input type="checkbox" id="bmRef"${includeRefunds ? ' checked' : ''}> ${L('Also include positive credits as refunds', 'Incluir también abonos positivos como reembolsos')}</label>`
      : `<div class="bank-map">
          <label>${L('Date column', 'Columna fecha')}<select id="bmDate">${colOpts(mapping.dateCol)}</select></label>
          <label>${L('Description column', 'Columna descripción')}<select id="bmDesc">${colOpts(mapping.descCol)}</select></label>
          <label>${L('Amount column', 'Columna monto')}<select id="bmAmt">${colOpts(mapping.amtCol)}</select></label>
        </div>
        <label class="check" style="margin:8px 0 12px;font-weight:500"><input type="checkbox" id="bmNeg"${mapping.expensesNegative ? ' checked' : ''}> ${L('Expenses are negative numbers (e.g. -24.50)', 'Los gastos son números negativos (p. ej. -24.50)')}</label>`;

    d.innerHTML = `<h2 id="dlgTitle">🏦 ${L('Import bank statement', 'Importar extracto bancario')}${isStructured ? ` (${state.format.toUpperCase()})` : ''}</h2>
      <p class="mute" style="margin:0 0 10px">${L('Check the mapped columns and categories below. Matched expenses are added to Daily spending.', 'Revisa las columnas y categorías abajo. Los gastos seleccionados se añadirán a Gastos diarios.')}</p>
      ${controlsHtml}
      <p class="mute" style="margin:0 0 8px;font-size:13.5px">${L('{n} selected · {amt}', '{n} seleccionados · {amt}', { n: selCount, amt: fm(selSum) })}${dupCount ? ` · ${L('{n} skipped as duplicates', '{n} omitidos por duplicado', { n: dupCount })}` : ''}</p>
      <div class="bank-prev scroll">
        <table>
          <thead><tr><th></th><th>${L('Date', 'Fecha')}</th><th>${L('Description', 'Descripción')}</th><th>${L('Category', 'Categoría')}</th><th class="num">${L('Amount', 'Monto')}</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${items.length > 120 ? `<p class="mute" style="font-size:12.5px;margin:6px 0 0">${L('Showing first 120 rows; all selected rows will be imported.', 'Mostrando las primeras 120 filas; se importarán todas las seleccionadas.')}</p>` : ''}
      <div class="actions" style="margin-top:14px">
        <span class="sp"></span>
        <button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button>
        <button type="button" class="btn primary" id="bmGo"${selCount ? '' : ' disabled'}>${L('Import {n} expenses', 'Importar {n} gastos', { n: selCount })}</button>
      </div>`;

    d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeModal));
    if (isStructured) {
      d.querySelector('#bmRef').onchange = (e) => {
        includeRefunds = e.target.checked;
        state = state.format === 'ofx'
          ? parseOFX(rawText, { S, includeRefunds })
          : parseQIF(rawText, { S, includeRefunds });
        draw(d);
      };
    } else {
      const reparse = () => {
        mapping = {
          dateCol: +d.querySelector('#bmDate').value,
          descCol: +d.querySelector('#bmDesc').value,
          amtCol: +d.querySelector('#bmAmt').value,
          expensesNegative: d.querySelector('#bmNeg').checked,
        };
        state = parseBankCSV(rawText, { ...mapping, lang, S });
        draw(d);
      };
      ['#bmDate', '#bmDesc', '#bmAmt', '#bmNeg'].forEach((s) => (d.querySelector(s).onchange = reparse));
    }
    d.querySelectorAll('[data-bsel]').forEach((cb) => (cb.onchange = () => {
      state.items[+cb.dataset.bsel].selected = cb.checked;
      draw(d);
    }));
    d.querySelectorAll('[data-bcat]').forEach((sel) => (sel.onchange = () => {
      state.items[+sel.dataset.bcat].cat = sel.value;
    }));
    d.querySelector('#bmGo').onclick = () => {
      const chosen = state.items.filter((x) => x.selected);
      if (!chosen.length) return;
      Store.checkpoint();
      let latestMonth = Store.cur;
      for (const x of chosen) {
        const k = x.date.slice(0, 7);
        if (k > latestMonth) latestMonth = k;
        const rec = { id: uid(), date: x.date, amt: r2(x.amt), cat: x.cat, note: x.note };
        if (x.fitid) rec.fitid = x.fitid;
        if (x.refund) rec.refund = true;
        ensureMonth(Store.S, k).daily.push(rec);
      }
      Store.S.example = false;
      Store.cur = latestMonth;
      closeModal();
      Store.commit();
      Store.toast(L('Imported {n} daily expenses.', 'Se importaron {n} gastos diarios.', { n: chosen.length }), true);
    };
  };

  openModal('', (d) => draw(d), true);
}

function importChoice(data) {
  const S = Store.S;
  const ks = Object.keys(data.months).sort();
  const clash = ks.filter((k) => hasAny(S.months[k]));
  openModal(
    `<h2 id="dlgTitle">${L('Bring in {n} items?', '¿Importar {n} elementos?', { n: data.count })}</h2>
     <p class="mute" style="margin:0">${ks.length === 1 ? L('The file covers {m}.', 'El archivo cubre {m}.', { m: kLabel(ks[0]) }) : L('The file covers {mo}, {from} to {to}.', 'El archivo cubre {mo}, de {from} a {to}.', { mo: moN(ks.length), from: kLabel(ks[0]), to: kLabel(ks[ks.length - 1]) })}${clash.length ? ' ' + L('You already have plans for {n} of them.', 'Ya tienes datos en {n} de ellos.', { n: clash.length }) : ''}</p>
     <div class="choices">
       <label><input type="radio" name="mode" value="merge" checked><span><b>${L('Merge', 'Combinar')}</b><br><span class="mute">${L('Months in the file replace the same months here. Your other months stay.', 'Los meses del archivo reemplazan los mismos meses aquí. Tus otros meses se quedan.')}</span></span></label>
       <label><input type="radio" name="mode" value="replace"><span><b>${L('Replace everything', 'Reemplazar todo')}</b><br><span class="mute">${L('Delete all current data and use only the file.', 'Borra todos los datos actuales y usa solo el archivo.')}</span></span></label>
     </div>
     <div class="actions"><span class="sp"></span><button class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button><button class="btn primary" id="igo">${L('Import', 'Importar')}</button></div>`,
    (d) => {
      d.querySelector('#igo').onclick = () => {
        const mode = d.querySelector('input[name=mode]:checked').value;
        Store.checkpoint();
        if (mode === 'replace') { Store.S.months = {}; Store.S.settings.categories = [...DEF_CATS]; }
        for (const k of ks) Store.S.months[k] = data.months[k];
        for (const c of data.categories) if (!Store.S.settings.categories.includes(c)) Store.S.settings.categories.push(c);
        for (const dc of data.dcats) {
          const ex = Store.S.settings.dcats.find((x) => x.id === dc.id);
          if (ex) Object.assign(ex, dc);
          else Store.S.settings.dcats.push(dc);
        }
        for (const f of data.favs) {
          if (!Store.S.settings.favs.some((v) => v.cat === f.cat && v.amt === f.amt && v.note === f.note)) Store.S.settings.favs.push(f);
        }
        Store.S.settings.merchantRules = Store.S.settings.merchantRules || [];
        for (const r of data.merchantRules || []) {
          const low = r.match.toLowerCase();
          if (!Store.S.settings.merchantRules.some((x) => x.match.toLowerCase() === low)) {
            Store.S.settings.merchantRules.push(r);
          }
        }
        Store.S.settings.fxRates = { ...(Store.S.settings.fxRates || {}), ...(data.fxRates || {}) };
        if ('rollover' in data.settings) Store.S.settings.rollover = data.settings.rollover === 'true';
        if (data.settings.daily_line) Store.S.settings.dailyLine = data.settings.daily_line;
        Store.S.example = false;
        Store.S = normalizeState(Store.S);
        if (!ks.includes(Store.cur)) Store.cur = ks[ks.length - 1];
        closeModal();
        Store.commit();
        Store.toast(L('Imported {n} items.', 'Se importaron {n} elementos.', { n: data.count }), true);
      };
    }
  );
}

const PS_CSS = `.ps{font:12px/1.4 Inter,Arial,sans-serif;color:#111;background:#fff;max-width:760px;margin:0 auto}.ps h1{font:700 24px Georgia,serif;margin:0}.ps h2{font:700 15px Georgia,serif;margin:18px 0 6px}.ps .sub{color:#555;margin:2px 0 10px}.ps .k{display:flex;flex-wrap:wrap;gap:8px 28px;border-top:2px solid #111;border-bottom:1px solid #ccc;padding:8px 0}.ps .k b{display:block;font-size:17px}.ps table{width:100%;border-collapse:collapse}.ps th,.ps td{text-align:left;padding:4px 6px;border-bottom:1px solid #ddd;vertical-align:top}.ps th{border-bottom:1.5px solid #111;font-size:11px}.ps .n{text-align:right;white-space:nowrap}.ps .bad{color:#a3242f}`;

const itName = (it) => (it.virtual ? `${it.e.name} ${L('for', 'para')} ${mName(kp(it.nk)[1])}` : it.e.name);

export function summaryBody(k) {
  const S = Store.S;
  const lang = getLang();
  const T = totals(S, k, Store.memo);
  const m = T.m;
  const pc = T.pcs.filter((p) => p.amount > 0).map((p) => {
    const li = T.its.filter((it) => +m.alloc[it.key]?.[p.key] > 0).map((it) => `${esc(itName(it))} ${fm(m.alloc[it.key][p.key])}`).join('; ');
    const l = r2(p.amount - T.used[p.key]);
    return `<tr><td>${esc(pcName(p))}</td><td>${esc(p.inc.name)}</td><td class="n">${fm(p.amount)}</td><td>${li || '—'}</td><td class="n${l < 0 ? ' bad' : ''}">${fm(l)}</td></tr>`;
  }).join('');
  const ex = T.its.map((it) => {
    const e = it.e;
    const d = it.dates.filter((x) => x != null).map(sDate).join(', ');
    return `<tr><td>${esc(itName(it))}</td><td>${esc(tc(e.cat))}</td><td>${d || '—'}</td><td class="n">${fm(it.covered ? planned(S, e, k, Store.memo) : it.plan)}</td><td class="n">${it.act != null ? fm(it.act) : '—'}</td><td>${it.virtual ? L('Set aside', 'Apartado') : it.covered ? L('From last month', 'Del mes anterior') : e.paid ? L('Paid', 'Pagado') : ''}</td></tr>`;
  }).join('');
  const debts = m.expenses.filter((e) => e.debtBal != null).map((e) => {
    const B = debtStart(S, e, k, Store.memo);
    const P = monthlyAvg(e);
    const po = payoff(B, e.debtApr, P);
    return `<tr><td>${esc(e.name)}</td><td class="n">${fm(B)}</td><td class="n">${+e.debtApr || 0}%</td><td class="n">${fm(P)}</td><td>${po ? kLabel(addM(k, Math.max(0, po.n - 1))) : L('Not at this payment', 'No con este pago')}</td></tr>`;
  }).join('');
  const D = dailyMap(S, k, Store.memo);
  const dc = Object.entries(D.byCat).sort((a, b) => b[1].sum - a[1].sum).map(([id, v]) => {
    const c = dcOf(S, id);
    return `<tr><td>${esc(c.emoji)} ${esc(dcName(c, lang))}</td><td class="n">${v.n}</td><td class="n">${fm(v.sum)}</td></tr>`;
  }).join('');

  return `<div class="ps"><h1>${L('Budget for', 'Presupuesto de')} ${kLabel(k)}</h1><p class="sub">${L('Printed', 'Impreso el')} ${dfmt(Date.now(), { month: 'long', day: 'numeric', year: 'numeric' })}</p>
  <div class="k"><div><b>${fm(T.income)}</b>${L('Income', 'Ingresos')}</div><div><b>${fm(T.plan)}</b>${L('Planned', 'Previsto')}</div><div><b>${fm(T.act + T.loose)}</b>${L('Spent so far', 'Gastado')}</div><div><b class="${T.left < 0 ? 'bad' : ''}">${fm(T.left)}</b>${T.left < 0 ? L('Over plan', 'Por encima del plan') : L('Left to assign', 'Por asignar')}</div></div>
  <h2>${L('Paychecks', 'Cobros')}</h2><table><thead><tr><th>${L('Date', 'Fecha')}</th><th>${L('Source', 'Fuente')}</th><th class="n">${L('Amount', 'Monto')}</th><th>${L('Pays for', 'Paga')}</th><th class="n">${L('Left', 'Libre')}</th></tr></thead><tbody>${pc || `<tr><td colspan="5">${L('No paychecks', 'Sin cobros')}</td></tr>`}</tbody></table>
  <h2>${L('Expenses', 'Gastos')}</h2><table><thead><tr><th>${L('Expense', 'Gasto')}</th><th>${L('Category', 'Categoría')}</th><th>${L('Due', 'Fecha')}</th><th class="n">${L('Planned', 'Previsto')}</th><th class="n">${L('Actual', 'Real')}</th><th>${L('Status', 'Estado')}</th></tr></thead><tbody>${ex || `<tr><td colspan="6">${L('No expenses', 'Sin gastos')}</td></tr>`}</tbody></table>
  ${dc ? `<h2>${L('Daily spending', 'Gastos diarios')}</h2><table><thead><tr><th>${L('Category', 'Categoría')}</th><th class="n">${L('Entries', 'Gastos')}</th><th class="n">${L('Total', 'Total')}</th></tr></thead><tbody>${dc}</tbody></table>` : ''}
  ${debts ? `<h2>${L('Debts', 'Deudas')}</h2><table><thead><tr><th>${L('Debt', 'Deuda')}</th><th class="n">${L('Balance', 'Saldo')}</th><th class="n">${L('APR', 'TAE')}</th><th class="n">${L('Per month', 'Al mes')}</th><th>${L('Paid off by', 'Pagada en')}</th></tr></thead><tbody>${debts}</tbody></table>` : ''}</div>`;
}

export function annualSummaryBody(S, year, memo = {}) {
  const lang = S.settings?.lang || getLang();
  const yr = String(year || Store.cur.slice(0, 4));
  const ks = [...Array(12)].map((_, i) => `${yr}-${String(i + 1).padStart(2, '0')}`).filter((k) => hasAny(S.months?.[k]));
  let totInc = 0;
  let totSpent = 0;
  let totSaved = 0;
  let rcCount = 0;
  const byCat = {};
  const byTag = {};
  const byDaily = {};
  const mRows = [];

  for (const k of ks) {
    const T = totals(S, k, memo);
    let mSpent = 0;
    for (const it of T.its) {
      const v = it.act ?? it.plan;
      mSpent += v;
      byCat[it.e.cat] = (byCat[it.e.cat] || 0) + v;
      if (it.e.cat === 'Savings') totSaved += v;
      for (const tg of it.e.tags || []) byTag[tg] = (byTag[tg] || 0) + v;
      if (!it.virtual) {
        rcCount += (it.e.rc || []).length;
        for (const lg of it.e.log || []) rcCount += (lg.rc || []).length;
      }
    }
    if (T.loose > 0.004) {
      mSpent += T.loose;
      byCat.__daily = (byCat.__daily || 0) + T.loose;
    }
    const D = dailyMap(S, k, memo);
    for (const [id, v] of Object.entries(D.byCat)) {
      const cur = byDaily[id] || (byDaily[id] = { n: 0, sum: 0 });
      cur.n += v.n;
      cur.sum = r2(cur.sum + v.sum);
    }
    for (const x of S.months[k]?.daily || []) rcCount += (x.rc || []).length;
    totInc = r2(totInc + T.income);
    totSpent = r2(totSpent + mSpent);
    mRows.push({ k, inc: r2(T.income), spent: r2(mSpent), left: r2(T.income - mSpent) });
  }

  const netCash = r2(totInc - totSpent);
  const savRate = totInc > 0 ? Math.round((totSaved / totInc) * 100) : 0;
  const catRows = Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([c, v]) => {
    const lbl = c === '__daily' ? L('Daily, no budget line', 'Diario sin partida') : tc(c);
    const pct = totSpent > 0 ? Math.round((v / totSpent) * 100) : 0;
    return `<tr><td>${esc(lbl)}</td><td class="n">${fm(r2(v))}</td><td class="n">${pct}%</td></tr>`;
  }).join('');
  const tagRows = Object.entries(byTag).sort((a, b) => b[1] - a[1]).map(([tg, v]) =>
    `<tr><td>${esc(tc(tg))}</td><td class="n">${fm(r2(v))}</td></tr>`
  ).join('');
  const dailyRows = Object.entries(byDaily).sort((a, b) => b[1].sum - a[1].sum).map(([id, v]) => {
    const c = dcOf(S, id);
    return `<tr><td>${esc(c.emoji)} ${esc(dcName(c, lang))}</td><td class="n">${v.n}</td><td class="n">${fm(v.sum)}</td></tr>`;
  }).join('');
  const moRowsHtml = mRows.map((r) =>
    `<tr><td>${esc(kLabel(r.k))}</td><td class="n">${fm(r.inc)}</td><td class="n">${fm(r.spent)}</td><td class="n${r.left < 0 ? ' bad' : ''}">${fm(r.left)}</td></tr>`
  ).join('');

  return `<div class="ps"><h1>${L('Annual & tax summary', 'Resumen anual y fiscal')} · ${esc(yr)}</h1><p class="sub">${L('{mo} with data', '{mo} con datos', { mo: moN(ks.length) })}${rcCount ? ` · ${rcN(rcCount)}` : ''} · ${L('Printed', 'Impreso el')} ${dfmt(Date.now(), { month: 'long', day: 'numeric', year: 'numeric' })}</p>
  <div class="k"><div><b>${fm(totInc)}</b>${L('Total earned', 'Total ingresado')}</div><div><b>${fm(totSpent)}</b>${L('Total spent', 'Total gastado')}</div><div><b class="${netCash < 0 ? 'bad' : ''}">${fm(netCash)}</b>${L('Net cash surplus', 'Excedente neto')}</div><div><b>${savRate}%</b>${L('Of income saved', 'Del ingreso ahorrado')}</div></div>
  <h2>${L('Month by month', 'Mes a mes')}</h2><table><thead><tr><th>${L('Month', 'Mes')}</th><th class="n">${L('Income', 'Ingresos')}</th><th class="n">${L('Spent', 'Gastado')}</th><th class="n">${L('Left over', 'Sobrante')}</th></tr></thead><tbody>${moRowsHtml || `<tr><td colspan="4">${L('No data for this year yet.', 'Aún no hay datos para este año.')}</td></tr>`}</tbody></table>
  ${catRows ? `<h2>${L('Spending by category', 'Gasto por categoría')}</h2><table><thead><tr><th>${L('Category', 'Categoría')}</th><th class="n">${L('Total', 'Total')}</th><th class="n">%</th></tr></thead><tbody>${catRows}</tbody></table>` : ''}
  ${tagRows ? `<h2>${L('Tagged & deductible categories', 'Categorías etiquetadas / deducibles')}</h2><table><thead><tr><th>${L('Tag', 'Etiqueta')}</th><th class="n">${L('Total', 'Total')}</th></tr></thead><tbody>${tagRows}</tbody></table>` : ''}
  ${dailyRows ? `<h2>${L('Daily spending', 'Gastos diarios')}</h2><table><thead><tr><th>${L('Category', 'Categoría')}</th><th class="n">${L('Entries', 'Gastos')}</th><th class="n">${L('Total', 'Total')}</th></tr></thead><tbody>${dailyRows}</tbody></table>` : ''}</div>`;
}

export function summaryModal() {
  const cur = Store.cur;
  const yr = cur.slice(0, 4);
  const hasCur = hasAny(getMonth(Store.S, cur));
  const hasYr = Object.keys(Store.S.months || {}).some((k) => k.startsWith(yr + '-') && hasAny(Store.S.months[k]));
  if (!hasCur && !hasYr) {
    Store.toast(L('Nothing planned for {m} yet.', 'Aún no hay nada para {m}.', { m: kLabel(cur) }));
    return;
  }
  let mode = hasCur ? 'month' : 'annual';
  const draw = (d) => {
    const body = mode === 'annual' ? annualSummaryBody(Store.S, yr, Store.memo) : summaryBody(cur);
    const title = mode === 'annual' ? `${L('Annual & tax summary', 'Resumen anual y fiscal')} ${yr}` : `${L('Budget', 'Presupuesto')} ${kLabel(cur)}`;
    const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{margin:24px}${PS_CSS}</style></head><body>${body}</body></html>`;
    d.innerHTML = `<h2 id="dlgTitle">${L('Printable summary', 'Resumen imprimible')}</h2>
     <div class="fchips" role="tablist" style="margin:0 0 10px">
       ${hasCur ? `<button type="button" class="fchip" role="tab" data-smode="month" aria-selected="${mode === 'month'}">📄 ${esc(kLabel(cur))}</button>` : ''}
       <button type="button" class="fchip" role="tab" data-smode="annual" aria-selected="${mode === 'annual'}">📑 ${L('Annual / Tax', 'Anual / Fiscal')} (${esc(yr)})</button>
     </div>
     <p class="mute" style="margin:0 0 12px">${mode === 'annual'
       ? L('Full-year income, category totals, tagged deductible items, and daily spending for {y}.', 'Ingresos del año, totales por categoría, partidas etiquetadas y gastos diarios de {y}.', { y: yr })
       : L('Paychecks, every expense with its due date and status, daily spending and your debts for {m}.', 'Cobros, cada gasto con su fecha y estado, gastos diarios y tus deudas de {m}.', { m: kLabel(cur) })}</p>
     <div class="psprev"><style>${PS_CSS}</style>${body}</div>
     <div class="actions"><span class="sp"></span><button class="btn ghost" data-close>${L('Close', 'Cerrar')}</button><button class="btn" id="psdl">${L('Download', 'Descargar')}</button><button class="btn primary" id="pspr">${L('Print', 'Imprimir')}</button></div>`;
    d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeModal));
    d.querySelectorAll('[data-smode]').forEach((b) => (b.onclick = () => { mode = b.dataset.smode; draw(d); }));
    d.querySelector('#pspr').onclick = () => {
      const ps = document.getElementById('printSheet');
      ps.innerHTML = `<style>${PS_CSS}</style>${body}`;
      try { window.print(); } catch {}
      setTimeout(() => Store.toast(L('If nothing opened, use Download, then print that file.', 'Si no se abrió nada, usa Descargar e imprime ese archivo.')), 800);
    };
    d.querySelector('#psdl').onclick = async () => {
      const name = mode === 'annual' ? `budget-annual-${yr}.html` : `budget-summary-${cur}.html`;
      try {
        await download(name, doc, 'text/html');
        Store.toast(L('Saved {name}', 'Guardado {name}', { name }));
      } catch {
        Store.toast(L('The download was cancelled or blocked.', 'La descarga se canceló o bloqueó.'));
      }
    };
  };
  openModal('', (d) => draw(d), true);
}

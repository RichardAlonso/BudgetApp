/* Settings modal: Look & language, Daily spending & merchant rules, Budget, Backup, Security & Storage */
import { CAT_COL, CLOUD_ENABLED, CURRENCIES, DEF_CATS, EXTRA_CURRENCIES, FONTS, GOALS, LANGUAGES, PALETTES, SHAPES } from "../constants.js";
import { exportBillsICS, exportModal, importModal, openBackup, saveBackup } from "../backup.js";
import { hashPin, supportsCrypto } from "../crypto.js";
import { feedbackModal } from "../feedback.js";
import {
  addM, esc, getCurrentMonthKey, getLang, kLabel, L, lDate, r2, rcN, setLocale, tc, uid, wkday,
} from "../i18n.js";
import {
  catBucket, catColor, dcDef, dcName, dcOf, getMonth,
} from "../math.js";
import { rcPruneBefore, rcStats } from "../receipts.js";
import { newDailyLine } from "../seed.js";
import { Store } from "../storage.js";
import { closeModal, confirmDialog, openModal } from "./modal.js";
import { applyLook } from "./forms-shared.js";
import { cloudTabBody, wireCloudTab } from "./forms-cloud.js";
import { Cloud, onCloudChange } from "../sync.js";
import { canOfferInstall, hasPrompt, promptInstall } from "../install.js";
import { openInstall } from "./auth.js";

/* ---------- Settings modal (with confirmation dialogs for destructive actions) ---------- */
let setTab = 'look';
let runtimeHooks = { onRunSetup: () => {}, onLockNow: () => {} };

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

let offCloud = null;
export function settingsModal(initialTab) {
  if (initialTab) setTab = initialTab;
  if (setTab === 'cloud' && !CLOUD_ENABLED) setTab = 'look';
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
    if (CLOUD_ENABLED) tabs.push(['cloud', `☁️ ${L('Account & sync', 'Cuenta y sincronización')}`]);
    let body = '';
    if (setTab === 'cloud') {
      body = cloudTabBody();
    } else if (setTab === 'look') {
      body = `<div class="setgrp"><label class="setname"><span class="tlab">${L('Your name', 'Tu nombre')}</span><input id="sname" maxlength="40" autocomplete="given-name" value="${esc(st.name || '')}" placeholder="${L('Your first name', 'Tu nombre')}"><span class="hint">${Cloud.user ? L('Used for your greeting on Home, and shown to anyone you share your budget with.', 'Se usa para tu saludo en Inicio y lo ve quien comparta tu presupuesto.') : L('Used for your greeting on Home. Only saved on this device.', 'Se usa para tu saludo en Inicio. Solo se guarda en este dispositivo.')}</span></label></div>` + lookPickers(st);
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
        ${st.favs.length ? `<div class="dcedit">${st.favs.map((fv) => { const dc = dcOf(S, fv.cat); const rf = fv.recurFreq || 'none'; return `<div class="favedit favedit-rec" data-fv="${esc(fv.id)}"><span class="dbadge sm" style="--c:${esc(dc.color)}" aria-hidden="true">${esc(dc.emoji)}</span><input data-fve="note" maxlength="40" value="${esc(fv.note)}" placeholder="${esc(dcName(dc, lang))}" aria-label="${L('Name', 'Nombre')}"><input data-fve="amt" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(fv.amt)}" aria-label="${L('Amount', 'Monto')}"><select data-fve="recurFreq" aria-label="${L('Schedule', 'Frecuencia')}"><option value="none"${rf === 'none' ? ' selected' : ''}>${L('One-off', 'Manual')}</option><option value="monthly"${rf === 'monthly' ? ' selected' : ''}>${L('Monthly', 'Mensual')}</option><option value="weekly"${rf === 'weekly' ? ' selected' : ''}>${L('Weekly', 'Semanal')}</option></select>${rf === 'monthly' ? `<input data-fve="recurDay" type="number" min="1" max="31" value="${esc(fv.recurDay || 1)}" aria-label="${L('Day of month', 'Día del mes')}" title="${L('Day of month', 'Día del mes')}">` : rf === 'weekly' ? `<select data-fve="recurDay" aria-label="${L('Day of week', 'Día de la semana')}">${[0, 1, 2, 3, 4, 5, 6].map((wd) => `<option value="${wd}"${+(fv.recurDay ?? 1) === wd ? ' selected' : ''}>${esc(wkday(Date.UTC(2026, 1, 1 + wd)))}</option>`).join('')}</select>` : '<span></span>'}<button type="button" class="link rmx" data-rmfv="${esc(fv.id)}" aria-label="${L('Remove', 'Quitar')}">×</button></div>`; }).join('')}</div>` : `<p class="mute" style="font-size:14px;margin:0">${L('No favorites yet. In Daily, tap ☆ next to any expense to add it here.', 'Aún no hay favoritos. En Diario, toca ☆ junto a cualquier gasto para añadirlo aquí.')}</p>`}
        <h3 class="seth">🏷️ ${L('Merchant auto-category rules', 'Reglas automáticas de comercios')}</h3>
        <p class="mute" style="margin:-6px 0 6px;font-size:13px">${L('When a note or imported bank row contains this text, always pick this category.', 'Cuando una nota o extracto bancario contenga este texto, asigna siempre esta categoría.')}</p>
        ${(st.merchantRules || []).length ? `<div class="dcedit">${st.merchantRules.map((r) => `<div class="mrule-row" data-mr="${esc(r.id)}"><input data-mre="match" maxlength="60" value="${esc(r.match)}" aria-label="${L('Merchant contains', 'El comercio contiene')}"><select data-mre="cat" aria-label="${L('Category', 'Categoría')}">${st.dcats.map((dc) => `<option value="${esc(dc.id)}"${dc.id === r.cat ? ' selected' : ''}>${esc(dc.emoji)} ${esc(dcName(dc, lang))}</option>`).join('')}</select><button type="button" class="link rmx" data-rmmr="${esc(r.id)}" aria-label="${L('Remove', 'Quitar')}">×</button></div>`).join('')}</div>` : ''}
        <div class="mrule-add"><input id="nmrMatch" placeholder="${L('e.g. trader joe, uber…', 'p. ej. mercadona, uber…')}" maxlength="60"><select id="nmrCat" aria-label="${L('Category', 'Categoría')}">${st.dcats.map((dc) => `<option value="${esc(dc.id)}">${esc(dc.emoji)} ${esc(dcName(dc, lang))}</option>`).join('')}</select><button class="btn" id="amr">${L('Add', 'Añadir')}</button></div>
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
      const jsonBytes = JSON.stringify(S).length;
      const quotaPct = Math.min(100, Math.round((jsonBytes / (5 * 1024 * 1024)) * 100));
      const lastBk = st.lastBackupAt ? lDate(st.lastBackupAt) : L('Never', 'Nunca');
      const hasPin = !!st.pinLock;
      body = `<p class="syncnote"><span class="sync" data-s="${Store.storageError ? 'error' : 'local'}">📱 ${L('Saved on this device', 'Guardado en este dispositivo')}</span> ${L('Everything saves locally in this browser and works offline. Nothing is sent anywhere. To move your budget to another device, save a backup file here and open it there.', 'Todo se guarda localmente en este navegador y funciona sin conexión. No se envía a ningún sitio. Para mover tu presupuesto a otro dispositivo, guarda una copia aquí y ábrela allí.')}</p>
        ${canOfferInstall() ? `<div class="savebox"><h3 class="seth">📱 ${L('Install it like an app', 'Instálala como una app')}</h3>
        <p class="mute">${L('Get an icon on your home screen. It opens full screen, works offline and keeps your data on this device.', 'Ten un icono en tu pantalla de inicio. Se abre a pantalla completa, funciona sin conexión y guarda tus datos en este dispositivo.')}</p>
        <div class="actions" style="margin-top:8px"><button class="btn primary" id="sinst">📲 ${hasPrompt() ? L('Install app', 'Instalar app') : L('Show me how', 'Muéstrame cómo')}</button></div></div>` : ''}
        <div class="savebox"><h3 class="seth">💾 ${L('Full backup, storage & receipts', 'Copia completa, almacenamiento y recibos')}</h3>
        <p class="mute">${L('One JSON file containing every month, account, setting, and receipt photo. Share it with your partner or another device to merge cleanly without overwriting.', 'Un archivo JSON con todos los meses, cuentas, ajustes y recibos. Compártelo con tu pareja u otro dispositivo para combinarlo sin sobrescribir.')}</p>
        <div class="storstat">
          <div><b>${esc(lastBk)}</b><span>${L('Last backup', 'Última copia')}</span></div>
          <div><b id="storUsage">${fmtBytes(jsonBytes)}</b><span id="storSub">${L('Budget data · checking receipts…', 'Datos del presupuesto · comprobando recibos…')}</span></div>
        </div>
        <div class="stor-meter"><div class="track"><i style="width:${Math.max(2, quotaPct)}%;background:${quotaPct > 80 ? 'var(--bad)' : quotaPct > 50 ? 'var(--warn)' : 'var(--acc)'}"></i></div><small class="mute">${L('Browser budget storage: {pct}% of ~5 MB', 'Almacenamiento del navegador: {pct}% de ~5 MB', { pct: quotaPct })}</small></div>
        <div class="actions" style="margin-top:10px"><button class="btn primary" id="sbk">💾 ${L('Save backup file', 'Guardar copia')}</button><button class="btn" id="smerge">🤝 ${L('Merge partner backup', 'Combinar copia')}</button><button class="btn" id="sopen">📂 ${L('Open / restore', 'Abrir / restaurar')}</button><button class="btn small ghost" id="sprune">🧹 ${L('Prune receipts > 12 mo', 'Limpiar recibos > 12 m')}</button></div></div>
        ${supportsCrypto() ? `<div class="savebox"><h3 class="seth">🔐 ${L('Local PIN lock', 'Bloqueo local con PIN')}</h3>
          <p class="mute">${L('Require a local PIN to view this budget on this device. Hashed with PBKDF2-SHA256 — never leaves your browser.', 'Pide un PIN local para abrir este presupuesto en este dispositivo. Protegido con PBKDF2-SHA256 — nunca sale de tu navegador.')}</p>
          ${hasPin ? `<label class="check" style="margin:6px 0 8px;font-weight:500"><input type="checkbox" id="pinAuto"${st.pinLock.autoLock ? ' checked' : ''}> ${L('Auto-lock when switching tabs or apps', 'Bloquear automáticamente al cambiar de pestaña o app')}</label>
            <div class="actions" style="margin-top:6px"><button class="btn" id="pinLockNow">🔒 ${L('Lock now', 'Bloquear ahora')}</button><button class="btn" id="pinChg">${L('Change PIN', 'Cambiar PIN')}</button><button class="btn danger" id="pinRm">${L('Remove PIN', 'Quitar PIN')}</button></div>`
          : `<div class="pin-setup"><input id="pinNew" type="password" inputmode="numeric" autocomplete="new-password" minlength="4" maxlength="12" placeholder="${L('New PIN (4+ digits)', 'Nuevo PIN (4+ dígitos)')}"><input id="pinNew2" type="password" inputmode="numeric" autocomplete="new-password" minlength="4" maxlength="12" placeholder="${L('Confirm PIN', 'Confirmar PIN')}"><button class="btn primary" id="pinSet">${L('Enable PIN', 'Activar PIN')}</button></div><p id="pinErr" class="bad" hidden style="margin:6px 0 0;font-size:13px"></p>`}
        </div>` : ''}
        <h3 class="seth">${L('Calendar, spreadsheet & setup', 'Calendario, hoja de cálculo y configuración')}</h3>
        <div class="actions" style="margin-top:0"><button class="btn" id="sics">📅 ${L('Export bills (.ics)', 'Exportar pagos (.ics)')}</button><button class="btn" id="sexp">${L('Export CSV', 'Exportar CSV')}</button><button class="btn" id="simp">${L('Import statement / CSV', 'Importar extracto / CSV')}</button><button class="btn" id="sfb">💬 ${L('Send feedback', 'Enviar comentarios')}</button><button class="btn" id="sob">✨ ${L('Run setup again', 'Repetir la configuración')}</button></div>
        <div class="actions"><button class="btn danger" id="clrM">${L('Clear {m}', 'Borrar {m}', { m: kLabel(cur) })}</button><button class="btn danger" id="clrA">${L('Delete everything', 'Borrar todo')}</button></div>`;
    }

    d.innerHTML = `<h2 id="dlgTitle">${L('Settings', 'Ajustes')}</h2>
      <div class="fchips settabs" role="tablist">${tabs.map(([k, l]) => `<button class="fchip" role="tab" data-st="${k}" aria-selected="${setTab === k}">${l}</button>`).join('')}</div>
      <div class="setbody">${body}</div>
      <div class="actions"><span class="sp"></span><button class="btn primary" data-close>${L('Done', 'Listo')}</button></div>`;

    d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeModal));
    d.querySelectorAll('[data-st]').forEach((b) => (b.onclick = () => { setTab = b.dataset.st; draw(d); }));
    const q = (s) => d.querySelector(s);

    if (setTab === 'cloud') {
      wireCloudTab(d, () => draw(d));
      if (offCloud) offCloud();
      offCloud = onCloudChange(() => {
        if (!d.isConnected || setTab !== 'cloud') { offCloud?.(); offCloud = null; return; }
        if (d.contains(document.activeElement) && document.activeElement.matches('input')) return; // don't wipe what they're typing
        draw(d);
      });
    }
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
        const fld = inp.dataset.fve;
        if (fld === 'amt') { if (+inp.value > 0) fv.amt = r2(inp.value); }
        else if (fld === 'recurFreq') {
          fv.recurFreq = inp.value === 'none' ? undefined : inp.value;
          if (fv.recurFreq === 'monthly' && !(+fv.recurDay >= 1 && +fv.recurDay <= 31)) fv.recurDay = 1;
          if (fv.recurFreq === 'weekly' && !(+fv.recurDay >= 0 && +fv.recurDay <= 6)) fv.recurDay = 1;
          if (!fv.recurFreq) delete fv.recurDay;
          Store.commit();
          draw(d);
          return;
        } else if (fld === 'recurDay') {
          fv.recurDay = Math.round(+inp.value);
        } else fv.note = inp.value.trim();
        Store.commit();
      }));
      d.querySelectorAll('[data-rmfv]').forEach((b) => (b.onclick = () => { Store.checkpoint(); st.favs = st.favs.filter((x) => x.id !== b.dataset.rmfv); Store.commit(); draw(d); }));
      d.querySelectorAll('[data-rmdc]').forEach((b) => (b.onclick = () => { Store.checkpoint(); st.dcats = st.dcats.filter((x) => x.id !== b.dataset.rmdc); Store.commit(); draw(d); }));
      const add = () => { const v = q('#ndc').value.trim(); if (!v) return; Store.checkpoint(); const i = st.dcats.length; st.dcats.push({ id: 'c' + uid(), emoji: '🏷️', color: CAT_COL[i % CAT_COL.length], name: v, link: null }); Store.commit(); draw(d); };
      q('#adc').onclick = add;
      q('#ndc').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
      d.querySelectorAll('[data-mre]').forEach((inp) => (inp.onchange = () => {
        const mr = (st.merchantRules || []).find((x) => x.id === inp.closest('[data-mr]').dataset.mr);
        if (!mr) return;
        Store.checkpoint();
        if (inp.dataset.mre === 'match') { const v = inp.value.trim(); if (v) mr.match = v.slice(0, 60); }
        else mr.cat = inp.value;
        Store.commit();
      }));
      d.querySelectorAll('[data-rmmr]').forEach((b) => (b.onclick = () => {
        Store.checkpoint();
        st.merchantRules = (st.merchantRules || []).filter((x) => x.id !== b.dataset.rmmr);
        Store.commit();
        draw(d);
      }));
      const addRule = () => {
        const pat = q('#nmrMatch').value.trim();
        const catId = q('#nmrCat').value;
        if (!pat) return;
        Store.checkpoint();
        st.merchantRules = st.merchantRules || [];
        st.merchantRules.push({ id: 'r' + uid(), match: pat.slice(0, 60), cat: catId });
        Store.commit();
        draw(d);
      };
      q('#amr').onclick = addRule;
      q('#nmrMatch').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addRule(); } };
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
      q('#sprune').onclick = () => {
        const cutoff = addM(getCurrentMonthKey(), -12);
        confirmDialog({
          title: L('Prune receipts older than 12 months?', '¿Limpiar recibos de hace más de 12 meses?'),
          message: L('Removes receipt photos and PDFs from months before {m} while keeping all amounts and notes.', 'Elimina fotos y PDF de recibos de meses anteriores a {m} manteniendo todos los montos y notas.', { m: kLabel(cutoff) }),
          detail: L('Save a full backup file first if you want to archive old receipts.', 'Guarda primero una copia completa si quieres archivar los recibos antiguos.'),
          confirmLabel: L('Prune old receipts', 'Limpiar recibos antiguos'),
          onConfirm: async () => {
            Store.checkpoint();
            const res = await rcPruneBefore(Store.S, cutoff);
            Store.commit();
            Store.toast(res.deleted || res.refsRemoved
              ? L('Pruned {n} old receipt(s) ({sz} freed).', 'Se limpiaron {n} recibo(s) antiguos ({sz} liberados).', { n: res.deleted || res.refsRemoved, sz: fmtBytes(res.freedBytes) })
              : L('No receipts older than 12 months found.', 'No hay recibos de más de 12 meses.'));
            if (d.isConnected) draw(d);
          },
        });
      };
      if (q('#pinSet')) {
        q('#pinSet').onclick = async () => {
          const p1 = q('#pinNew').value.trim();
          const p2 = q('#pinNew2').value.trim();
          const errEl = q('#pinErr');
          if (p1.length < 4) { errEl.textContent = L('PIN must be at least 4 digits or characters.', 'El PIN debe tener al menos 4 dígitos o caracteres.'); errEl.hidden = false; return; }
          if (p1 !== p2) { errEl.textContent = L('PINs do not match.', 'Los PIN no coinciden.'); errEl.hidden = false; return; }
          try {
            st.pinLock = await hashPin(p1);
            Store.commit();
            Store.toast(L('Local PIN lock enabled.', 'Bloqueo local con PIN activado.'));
            draw(d);
          } catch (e) {
            errEl.textContent = e.message;
            errEl.hidden = false;
          }
        };
      }
      if (q('#pinAuto')) q('#pinAuto').onchange = (e) => { if (st.pinLock) { st.pinLock.autoLock = e.target.checked; Store.commit(); } };
      if (q('#pinLockNow')) q('#pinLockNow').onclick = () => { closeModal(); runtimeHooks.onLockNow(); };
      if (q('#pinChg')) q('#pinChg').onclick = () => { st.pinLock = null; Store.commit(); draw(d); };
      if (q('#pinRm')) {
        q('#pinRm').onclick = () => confirmDialog({
          title: L('Remove local PIN lock?', '¿Quitar el bloqueo con PIN?'),
          message: L('Anyone using this browser will be able to open your budget without a PIN.', 'Cualquiera que use este navegador podrá abrir tu presupuesto sin PIN.'),
          confirmLabel: L('Remove PIN', 'Quitar PIN'),
          onConfirm: () => {
            st.pinLock = null;
            Store.commit();
            Store.toast(L('PIN lock removed.', 'Bloqueo con PIN desactivado.'));
          },
        });
      }
      q('#sinst') && (q('#sinst').onclick = async () => {
        if (!hasPrompt()) { closeModal(); openInstall(); return; }
        const r = await promptInstall();
        if (r === 'accepted') Store.toast(L('Installed. Find Budget on your home screen.', 'Instalada. Busca Budget en tu pantalla de inicio.'));
        else if (r === 'unavailable') { closeModal(); openInstall(); return; }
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
          Store.S.settings.merchantRules = [];
          Store.S.settings.fxRates = {};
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


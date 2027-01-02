/* Main application coordinator: chrome, 5-hub + mobile bottom nav, URL shortcuts & Web Share Target, events, midnight watcher, SW updates */
import { CLOUD_ENABLED, DAY, HUB_KEYS, LANGUAGES } from './constants.js';
import { Cloud, initCloud, isShared, onCloudChange } from './sync.js';
import { exportBillsICS, exportModal, importModal, openBackup, saveBackup, summaryModal } from './backup.js';
import { verifyPin } from './crypto.js';
import { guessDailyCategory } from './csv.js';
import { feedbackModal, flushFeedbackQueue } from './feedback.js';
import {
  addM, ds, esc, fm, getCurrentMonthKey, getLang, getToday, getTodayStr,
  kLabel, kp, L, mk, mName, pd, pluralWord, r2, sDate, setLocale,
} from './i18n.js';
import {
  actv, asgOf, billsDueNow, calcStartBalFromToday, cfStart, dcDef, dcName, debtStart, dueRecurringFavs, ensureMonth, expDates, getMonth, hasAny, hasData, monthlyAvg, netWorthSummary, newMilestones, payoff, planned, savingsGoals, snapshotNetWorth, suggestCore, totals,
} from './math.js';
import { rcGC, rcHydrate, rcSave, rcViewer } from './receipts.js';
import { seed } from './seed.js';
import { Store } from './storage.js';
import { disconnectCharts, drawCF, drawNetWorth, drawSankey, wireMoneyBar, wireReportsChart } from './ui/charts.js';
import {
  accountModal, addDaily, applyLook, assignLeftoverModal, assignModal, autoFillAvgModal, carryOver, catchUpModal, dailyModal, delDaily, expenseModal, incomeModal,
  linkText, logModal, makeFav, parseAmountField, registerSettingsHooks, settingsModal, useFav, wrapUpModal,
} from './ui/forms.js';
import { closeModal, confirmDialog, openModal } from './ui/modal.js';
import { wireCloudTrends } from './ui/cloud-reports.js';
import { openAuth, openInstall, registerAuthHooks, shouldWelcome, showWelcome } from './ui/auth.js';
import { hasPrompt, IN_APP, IOS, isHosted, isInstalled, MAC_SAFARI, onInstallChange, promptInstall } from './install.js';
import { isOnboardingOpen, onboarding } from './ui/onboarding.js';
import { DailyUI, vDaily, wireDaily } from './views/daily.js';
import { BillCalUI, DebtSimUI, extraVals, getDebtRows, renderDebtSimSummary, renderWhatIfResult, vForecast, whatIf, WhatIfUI } from './views/forecast.js';
import { vHome } from './views/home.js';
import { InsightsUI, vInsights } from './views/insights.js';
import { moveAlloc, PlanUI, vPlan } from './views/plan.js';

const $ = (s) => document.querySelector(s);

let toastTimer = null;
let lastKnownDate = getTodayStr();
let swWaiting = null;
let appLocked = false;
let pinFails = 0;
let pinCooldownUntil = 0;

const HOSTED = isHosted();

onInstallChange(() => renderBanners());

registerSettingsHooks({
  onRunSetup: () => onboarding(),
  onLockNow: () => showLockScreen(),
});

/* Hub SVG icons */
const HUB_ICONS = {
  home: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/></svg>`,
  daily: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
  plan: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/></svg>`,
  forecast: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6-6 4 4 8-8"/><path d="M17 7h4v4"/></svg>`,
  insights: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>`,
};

const HUBS = () => [
  ['home', L('Home', 'Inicio')],
  ['daily', L('Daily', 'Diario')],
  ['plan', L('Plan', 'Plan')],
  ['forecast', L('Forecast', 'Pronóstico')],
  ['insights', L('Insights', 'Informes')],
];

/* Toast notifications */
function showToast(msg, canUndoOrAction) {
  const t = $('#toast');
  if (!t) return;
  let btnHtml = '';
  if (canUndoOrAction === true) {
    btnHtml = `<button type="button" id="toastBtn">${L('Undo', 'Deshacer')}</button>`;
  } else if (canUndoOrAction && typeof canUndoOrAction === 'object') {
    btnHtml = `<button type="button" id="toastBtn">${esc(canUndoOrAction.label)}</button>`;
  }
  t.innerHTML = `<span>${esc(msg)}</span>${btnHtml}`;
  t.hidden = false;
  const b = $('#toastBtn');
  if (b) {
    b.onclick = () => {
      t.hidden = true;
      if (canUndoOrAction === true) Store.undo();
      else if (canUndoOrAction?.onClick) canUndoOrAction.onClick();
    };
  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, canUndoOrAction && typeof canUndoOrAction === 'object' ? 12000 : 6500);
}
Store.onToast(showToast);

/* Stacked mobile table data-label helper (called directly after render instead of observing the entire document) */
function labelStackedTables(root) {
  if (!root) return;
  for (const c of root.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0;
    let p = c;
    while ((p = p.previousElementSibling)) i += p.colSpan;
    const th = c.closest('table')?.rows[0]?.cells[i];
    c.dataset.l = th ? th.textContent : '';
  }
}

/* Dropdown menu helpers (viewport-clamped so menus never clip off mobile edges) */
function ensureLangMenu() {
  let ldd = $('#langMenu');
  if (ldd) return ldd;
  const lbtn = $('#langBtn');
  if (!lbtn) return null;
  let wrap = lbtn.closest('.menuwrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'menuwrap';
    lbtn.parentNode.insertBefore(wrap, lbtn);
    wrap.appendChild(lbtn);
  }
  ldd = document.createElement('div');
  ldd.id = 'langMenu';
  ldd.className = 'dropdown lang-dd';
  ldd.setAttribute('role', 'menu');
  ldd.hidden = true;
  wrap.appendChild(ldd);
  return ldd;
}

function closeMenu() {
  const dd = $('#moreMenu');
  const btn = $('#moreBtn');
  if (dd) { dd.hidden = true; dd.style.left = ''; dd.style.right = ''; }
  if (btn) btn.setAttribute('aria-expanded', 'false');
  const ldd = $('#langMenu');
  const lbtn = $('#langBtn');
  if (ldd) { ldd.hidden = true; ldd.style.left = ''; ldd.style.right = ''; }
  if (lbtn) lbtn.setAttribute('aria-expanded', 'false');
}

function openDropdown(dd, btn) {
  if (!dd || !btn) return;
  const willOpen = dd.hidden;
  closeMenu();
  if (!willOpen) return;
  dd.style.left = '';
  dd.style.right = '0';
  dd.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  const r = dd.getBoundingClientRect();
  if (r.left < 8) {
    dd.style.right = 'auto';
    dd.style.left = '0';
    const r2 = dd.getBoundingClientRect();
    if (r2.right > window.innerWidth - 8) {
      const shift = r2.right - (window.innerWidth - 8);
      dd.style.left = `${Math.max(-r2.left + 8, -shift)}px`;
    }
  }
}

function needsBackupReminder() {
  const S = Store.S;
  const st = S.settings;
  if (S.example) return false;
  const now = Date.now();
  if (st.backupSnoozeUntil && st.backupSnoozeUntil > now) return false;
  if (Cloud.user && Cloud.status === 'synced') return false; // the cloud copy is the backup
  const realMonths = Object.values(S.months).filter(hasAny);
  if (!realMonths.length) return false;
  if (st.lastBackupAt) return now - st.lastBackupAt > 30 * DAY;
  const totalItems = realMonths.reduce((s, m) => s + m.incomes.length + m.expenses.length + (m.daily || []).length, 0);
  return totalItems >= 8;
}

/* Browsers that are known to forget saved data, which makes people redo setup every visit */
const STANDALONE = isInstalled();
let inAppDismissed = false;

function storageRiskBanner() {
  const st = Store.S.settings;
  if (IN_APP && !inAppDismissed) {
    return `<div class="banner danger" role="alert"><div class="wrap"><p><b>⚠ ${L('This app’s built-in browser may forget your budget and settings.', 'El navegador integrado de esta app puede olvidar tu presupuesto y ajustes.')}</b> ${L('Open this page in Safari or Chrome (menu ⋯ → Open in browser) so everything stays saved.', 'Abre esta página en Safari o Chrome (menú ⋯ → Abrir en el navegador) para que todo se guarde.')}</p><button class="btn small" data-act="inapp-dismiss">${L('Got it', 'Entendido')}</button></div></div>`;
  }
  if (IOS && !STANDALONE && st.onboarded && !st.installHintDismissed && location.protocol === 'https:') {
    return `<div class="banner info" role="status"><div class="wrap"><p><b>📲 ${L('Keep your budget safe on iPhone:', 'Protege tu presupuesto en iPhone:')}</b> ${L('Safari can erase website data after 7 days without a visit. Tap Share ⬆ → Add to Home Screen to keep it saved.', 'Safari puede borrar los datos de un sitio tras 7 días sin visitarlo. Toca Compartir ⬆ → Añadir a pantalla de inicio para conservarlos.')}</p><button class="btn small" data-act="install-hint-dismiss">${L('Not now', 'Ahora no')}</button><button class="btn small primary" data-act="install-how">${L('Show me how', 'Muéstrame cómo')}</button></div></div>`;
  }
  if (hasPrompt() && !STANDALONE && st.onboarded && !st.installHintDismissed) {
    return `<div class="banner info" role="status"><div class="wrap"><p><b>📲 ${L('Install Budget as an app.', 'Instala Budget como una app.')}</b> ${L('Its own icon, full screen, and it works offline.', 'Con su propio icono, a pantalla completa y sin conexión.')}</p><button class="btn small" data-act="install-hint-dismiss">${L('Not now', 'Ahora no')}</button><button class="btn small primary" data-act="install-now">${L('Install', 'Instalar')}</button></div></div>`;
  }
  if (MAC_SAFARI && !STANDALONE && st.onboarded && !st.installHintDismissed && location.protocol === 'https:') {
    return `<div class="banner info" role="status"><div class="wrap"><p><b>💻 ${L('Using Safari on a Mac?', '¿Usas Safari en un Mac?')}</b> ${L('Safari can erase website data after 7 days without a visit, and Private windows forget everything when closed. Use a normal window and save a backup file now and then.', 'Safari puede borrar los datos de un sitio tras 7 días sin visitarlo, y las ventanas privadas lo olvidan todo al cerrarse. Usa una ventana normal y guarda una copia de vez en cuando.')}</p><button class="btn small" data-act="install-hint-dismiss">${L('Got it', 'Entendido')}</button><button class="btn small primary" data-act="save-backup">💾 ${L('Save backup', 'Guardar copia')}</button></div></div>`;
  }
  return '';
}

function renderBanners() {
  const parts = [];
  if (Store.storageError === 'quota') {
    parts.push(`<div class="banner danger" role="alert"><div class="wrap"><p><b>${L('Storage is full.', 'El almacenamiento está lleno.')}</b> ${L('Your latest change could not be saved in this browser. Save a backup file now so you don’t lose anything.', 'Tu último cambio no pudo guardarse en este navegador. Guarda una copia ahora para no perder nada.')}</p><button class="btn small primary" data-act="save-backup">💾 ${L('Save backup', 'Guardar copia')}</button></div></div>`);
  } else if (Store.storageError === 'nosave') {
    parts.push(`<div class="banner danger" role="alert"><div class="wrap"><p><b>${L('Saving is blocked by this browser.', 'Este navegador bloquea el guardado.')}</b> ${L('Save a backup file before closing this tab.', 'Guarda una copia antes de cerrar esta pestaña.')}</p><button class="btn small primary" data-act="save-backup">💾 ${L('Save backup', 'Guardar copia')}</button></div></div>`);
  }
  const risk = storageRiskBanner();
  if (risk) parts.push(risk);
  if (Store.swUpdateReady) {
    parts.push(`<div class="banner info" role="status"><div class="wrap"><p><b>${L('A new version of Budget Planner is ready.', 'Hay una nueva versión disponible.')}</b> ${L('Reload to use the latest improvements.', 'Recarga para usar las últimas mejoras.')}</p><button class="btn small primary" data-act="sw-reload">${L('Reload now', 'Recargar ahora')}</button></div></div>`);
  }
  if (Store.S.example) {
    parts.push(`<div class="banner"><div class="wrap"><p><b>${L('These are example numbers', 'Estos son números de ejemplo')}</b> ${L('to show how it works. Edit them, or clear them and start with your own.', 'para mostrar cómo funciona. Edítalos, o bórralos y empieza con los tuyos.')}</p><button class="btn small" data-act="ex-keep">${L('Keep and edit', 'Mantener y editar')}</button><button class="btn small primary" data-act="ex-clear">${L('Clear example', 'Borrar ejemplo')}</button></div></div>`);
  } else if (needsBackupReminder()) {
    const days = Store.S.settings.lastBackupAt ? Math.floor((Date.now() - Store.S.settings.lastBackupAt) / DAY) : null;
    const msg = days
      ? L('It’s been {n} days since your last backup.', 'Han pasado {n} días desde tu última copia de seguridad.', { n: days })
      : L('You haven’t saved a backup file yet.', 'Todavía no has guardado una copia de seguridad.');
    parts.push(`<div class="banner info" role="status"><div class="wrap"><p><b>💾 ${msg}</b> ${L('Your budget lives only on this device — save a backup copy so you never lose it.', 'Tu presupuesto vive solo en este dispositivo: guarda una copia para no perderlo nunca.')}</p><button class="btn small" data-act="backup-snooze">${L('Later', 'Más tarde')}</button><button class="btn small primary" data-act="save-backup">${L('Save backup', 'Guardar copia')}</button></div></div>`);
  }
  if (Cloud.e2eeLocked) {
    parts.unshift(`<div class="banner info" role="alert"><div class="wrap"><p><b>🔐 ${L('Encrypted budget locked', 'Presupuesto cifrado bloqueado')}</b> ${L('Enter your household passphrase in Settings → Account & sync to decrypt and sync.', 'Escribe la contraseña de tu hogar en Ajustes → Cuenta y sincronización para descifrar y sincronizar.')}</p><button class="btn small primary" data-act="open-cloud">${L('Unlock', 'Desbloquear')}</button></div></div>`);
  }
  $('#banner').innerHTML = parts.join('');
}

function updateSyncPill() {
  const sy = $('#sync');
  if (!sy) return;
  const err = Store.storageError;
  const c = Cloud.user || Cloud.status === 'connecting' ? Cloud.status : 'local';
  const state = err ? 'error' : c;
  const text = {
    error: '⚠ ' + (err ? L('Not saving', 'Sin guardar') : L('Sync problem', 'Error de sincronización')),
    local: '📱 ' + L('Local', 'Local'),
    connecting: '⏳ ' + L('Connecting', 'Conectando'),
    syncing: '⏳ ' + L('Syncing', 'Sincronizando'),
    locked: '🔐 ' + L('Locked', 'Bloqueado'),
    synced: '☁️ ' + (Cloud.e2ee ? '🔐 ' : '') + (isShared() ? L('Shared', 'Compartido') : L('Synced', 'Sincronizado')),
    offline: '📴 ' + L('Offline', 'Sin conexión'),
  }[state] || '📱 ' + L('Local', 'Local');
  sy.dataset.s = state;
  if (Cloud.user && !err) {
    const who = (Store.S.settings.name || Cloud.user.email || '?').trim().slice(0, 1).toUpperCase();
    sy.innerHTML = `<span class="av-mini" aria-hidden="true">${esc(who)}</span>${esc(text.replace(/^\S+\s/, ''))}`;
  } else {
    sy.textContent = text;
  }
  sy.title = err
    ? L('Browser storage is full or blocked. Save a backup file from Settings.', 'El almacenamiento del navegador está lleno o bloqueado. Guarda una copia desde Ajustes.')
    : state === 'local'
      ? (CLOUD_ENABLED ? L('Saved on this device only. Tap to sync across devices.', 'Guardado solo en este dispositivo. Toca para sincronizar entre dispositivos.') : L('Saved locally on this device and works offline.', 'Guardado localmente en este dispositivo y funciona sin conexión.'))
      : state === 'error' ? Cloud.error
        : state === 'offline' ? L('Offline. Your changes are saved here and will sync when you reconnect.', 'Sin conexión. Tus cambios se guardan aquí y se sincronizarán al reconectar.')
          : L('Saved on this device and in your secure cloud account.', 'Guardado en este dispositivo y en tu cuenta segura en la nube.');
}

function renderHeader(T) {
  const S = Store.S;
  const cur = Store.cur;
  const hub = S.settings.hub;
  const [y, m] = kp(cur);
  const now = getToday();
  const prev = Store.prevWithData(cur);
  const needCount = T.its.filter((it) => it.plan - asgOf(T.m, it.key, T.keys) > 0.005).length;

  document.title = L('Monthly Budget Planner', 'Planificador de presupuesto');
  $('#h1').textContent = L('Monthly budget', 'Presupuesto mensual');
  $('#sub').textContent = hasData(T.m)
    ? `${kLabel(cur)} · ${T.left < -0.005 ? fm(-T.left) + ' ' + L('over plan', 'por encima del plan') : fm(T.left) + ' ' + L('left to assign', 'por asignar')}`
    : `${kLabel(cur)} · ${L('not planned yet', 'sin planificar')}`;

  updateSyncPill();

  $('#selM').innerHTML = [...Array(12)].map((_, i) => `<option value="${i}"${i === m ? ' selected' : ''}>${mName(i)}</option>`).join('');
  const ys = Object.keys(S.months).map((k) => +k.slice(0, 4));
  const lo = Math.min(y, now.getFullYear() - 3, ...ys);
  const hi = Math.max(y, now.getFullYear() + 5, ...ys);
  let yo = '';
  for (let i = lo; i <= hi; i++) yo += `<option${i === y ? ' selected' : ''}>${i}</option>`;
  $('#selY').innerHTML = yo;

  const tBtn = $('#todayBtn');
  if (tBtn) {
    tBtn.hidden = cur === getCurrentMonthKey(now);
    tBtn.textContent = L('Today', 'Hoy');
  }

  $('#prev').setAttribute('aria-label', L('Previous month', 'Mes anterior'));
  $('#next').setAttribute('aria-label', L('Next month', 'Mes siguiente'));
  $('#selM').setAttribute('aria-label', L('Month', 'Mes'));
  $('#selY').setAttribute('aria-label', L('Year', 'Año'));

  const priv = !!S.settings.privacy;
  $('#privBtn').setAttribute('aria-pressed', String(priv));
  $('#privBtn').setAttribute('aria-label', priv ? L('Show amounts', 'Mostrar montos') : L('Hide amounts (privacy mode)', 'Ocultar montos (modo privacidad)'));
  $('#privBtn').title = priv ? L('Show amounts', 'Mostrar montos') : L('Blur amounts', 'Difuminar montos');

  const curLang = getLang();
  $('#langBtn').textContent = LANGUAGES[curLang]?.code || 'EN';
  $('#langBtn').setAttribute('aria-label', L('Language', 'Idioma'));
  $('#langBtn').title = LANGUAGES[curLang]?.name || 'English';
  const langMenuEl = ensureLangMenu();
  if (langMenuEl) {
    langMenuEl.innerHTML = Object.entries(LANGUAGES).map(([k, info]) =>
      `<button type="button" role="menuitemradio" aria-checked="${curLang === k}" data-act="set-lang" data-id="${k}"><span class="lcode">${info.code}</span><span>${esc(info.name)}</span></button>`
    ).join('');
  }

  $('#themeBtn').setAttribute('aria-label', L('Switch light or dark mode', 'Cambiar modo claro u oscuro'));
  $('#setBtn').setAttribute('aria-label', L('Settings', 'Ajustes'));
  $('#moreBtn').setAttribute('aria-label', L('More actions', 'Más acciones'));

  $('#moreMenu').innerHTML = `
    <button type="button" data-act="undo"${Store.canUndo() ? '' : ' disabled'}>↶ ${L('Undo', 'Deshacer')}${Store.canUndo() ? ` (${Store.undoStack.length})` : ''}</button>
    <button type="button" data-act="redo"${Store.canRedo() ? '' : ' disabled'}>↷ ${L('Redo', 'Rehacer')}${Store.canRedo() ? ` (${Store.redoStack.length})` : ''}</button>
    <hr>
    <button type="button" data-act="wrap-up"${prev ? '' : ' disabled'}>✨ ${L('Kick off {m}', 'Preparar {m}', { m: kLabel(cur) })}</button>
    <button type="button" data-act="catch-up">🌿 ${L('Catch up from today', 'Ponerse al día desde hoy')}</button>
    <button type="button" data-act="carry"${prev ? '' : ' disabled'}>↻ ${L('Quick carry over', 'Copiar recurrentes')}</button>
    <hr>
    <button type="button" data-act="summary">🖨 ${L('One-page summary', 'Resumen PDF')}</button>
    <button type="button" data-act="export-ics">📅 ${L('Add bills to Calendar (.ics)', 'Añadir pagos al calendario (.ics)')}</button>
    <hr>
    <button type="button" data-act="save-backup">💾 ${L('Save backup file', 'Guardar copia')}</button>
    <button type="button" data-act="merge-backup">🤝 ${L('Merge partner backup', 'Combinar copia')}</button>
    <button type="button" data-act="open-backup">📂 ${L('Open / restore', 'Abrir / restaurar')}</button>
    <hr>
    <button type="button" data-act="export-csv">⬇ ${L('Export CSV', 'Exportar CSV')}</button>
    <button type="button" data-act="import-csv">⬆ ${L('Import statement / CSV', 'Importar extracto / CSV')}</button>
    <hr>
    ${S.settings.pinLock ? `<button type="button" data-act="lock-now">🔒 ${L('Lock app', 'Bloquear app')}</button>` : ''}
    <button type="button" data-act="shortcuts">⌨ ${L('Keyboard shortcuts', 'Atajos de teclado')}</button>
    <button type="button" data-act="feedback">💬 ${L('Send feedback', 'Enviar comentarios')}</button>`;

  /* 5-Hub Desktop Tabs */
  $('#tabs').innerHTML = HUBS().map(([k, l]) =>
    `<button role="tab" id="tab-${k}" aria-controls="main" data-tab="${k}" aria-selected="${hub === k}">${HUB_ICONS[k]}<span>${l}</span>${k === 'plan' && needCount ? `<span class="tab-badge">${needCount}</span>` : ''}</button>`
  ).join('');
  $('#tabs').setAttribute('aria-label', L('Sections', 'Secciones'));

  /* 5-Hub Mobile Bottom Nav */
  $('#bnav').innerHTML = HUBS().map(([k, l]) =>
    `<button role="tab" data-tab="${k}" aria-selected="${hub === k}">${HUB_ICONS[k]}<span>${l}</span>${k === 'plan' && needCount ? `<i class="bdot" aria-hidden="true"></i>` : ''}</button>`
  ).join('');
  $('#bnav').setAttribute('aria-label', L('Navigation', 'Navegación'));

  $('#fab').setAttribute('aria-label', L('Add a daily expense', 'Añadir un gasto diario'));
  $('#fab').title = L('Add a daily expense', 'Añadir un gasto diario');
}

function render(reason = 'render') {
  if (appLocked) return;
  Store.memo = {};
  Store.cfMemo = {};
  applyLook();

  const ae = document.activeElement;
  const fk = ae && ['actual', 'ovr', 'startbal', 'extra', 'search', 'dsearch'].find((k) => ae.dataset && ae.dataset[k] != null);
  const fv = fk ? ae.dataset[fk] : null;
  const selStart = (fk === 'search' || fk === 'dsearch') ? ae.selectionStart : null;

  const T = totals(Store.S, Store.cur, Store.memo);
  if (reason !== 'search') {
    renderHeader(T);
    renderBanners();
  }

  const hub = Store.S.settings.hub;
  const main = $('#main');
  main.setAttribute('aria-labelledby', `tab-${hub}`);
  disconnectCharts();

  main.innerHTML =
    hub === 'daily' ? vDaily()
      : hub === 'plan' ? vPlan()
        : hub === 'forecast' ? vForecast()
          : hub === 'insights' ? vInsights()
            : vHome();

  if (hub === 'home') wireMoneyBar(main);
  if (hub === 'daily') wireDaily();
  if (hub === 'forecast' && Store.S.settings.forecastSub === 'cashflow') drawCF();
  if (hub === 'insights') { wireReportsChart(main); drawSankey(main); drawNetWorth(main); wireCloudTrends(main, render); }
  labelStackedTables(main);

  if (fk) {
    const el = document.querySelector(`[data-${fk}="${CSS.escape(fv)}"]`);
    if (el) {
      el.focus();
      if ((fk === 'search' || fk === 'dsearch') && selStart != null) {
        try { el.setSelectionRange(selStart, selStart); } catch {}
      }
    }
  }
  rcHydrate();
  afterRender();
}

/* ---------- Goal milestone celebrations + app icon badge ---------- */
const REDUCED_MOTION = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/* Celebration message gets its own spot so it never replaces an "Undo" toast */
function celebrate(msg) {
  document.querySelector('.celebrate')?.remove();
  const el = document.createElement('div');
  el.className = 'celebrate';
  el.setAttribute('role', 'status');
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('out'), 5200);
  setTimeout(() => el.remove(), 5800);
  confetti();
}

function confetti() {
  if (REDUCED_MOTION) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  box.setAttribute('aria-hidden', 'true');
  const colors = ['#0b5d63', '#5fbcb3', '#e0a43a', '#d9534f', '#6c4fc2', '#3a8ee0'];
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('i');
    p.style.left = `${Math.random() * 100}%`;
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = `${Math.random() * 0.4}s`;
    p.style.animationDuration = `${1.6 + Math.random() * 1.2}s`;
    p.style.setProperty('--dx', `${(Math.random() - 0.5) * 160}px`);
    p.style.setProperty('--rot', `${Math.random() * 720 - 360}deg`);
    box.appendChild(p);
  }
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 3400);
}

function checkMilestones() {
  const S = Store.S;
  if (S.example || isOnboardingOpen()) return;
  const k = getCurrentMonthKey();
  if (!S.months[k]) return;
  const goals = savingsGoals(S, k, {});
  const seen = S.settings.goalMilestones;
  const hits = newMilestones(goals, seen);
  if (!hits.length) return;
  for (const h of hits) seen[h.sid] = h.m;
  // First run (feature just arrived, or example data was kept): record progress silently, celebrate only new milestones
  if (!S.settings.goalMilestonesInit) {
    S.settings.goalMilestonesInit = true;
    Store.save();
    return;
  }
  Store.save();
  const h = hits.sort((a, b) => b.m - a.m)[0];
  const name = S.settings.name;
  celebrate(h.m >= 100
    ? (name ? L('🎉 You did it, {name}! “{goal}” is fully funded.', '🎉 ¡Lo lograste, {name}! “{goal}” está completa.', { name, goal: h.name }) : L('🎉 You did it! “{goal}” is fully funded.', '🎉 ¡Lo lograste! “{goal}” está completa.', { goal: h.name }))
    : L('🎉 {pct}% of the way to “{goal}”. Keep going!', '🎉 Llevas el {pct}% de “{goal}”. ¡Sigue así!', { pct: h.m, goal: h.name }));
}

function updateAppBadge() {
  if (typeof navigator === 'undefined' || !('setAppBadge' in navigator)) return;
  try {
    const S = Store.S;
    const k = getCurrentMonthKey();
    const n = S.example || !S.months[k] ? 0 : billsDueNow(totals(S, k, {}));
    (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  } catch {}
}

function afterRender() {
  checkMilestones();
  updateAppBadge();
}

Store.subscribe(render);

/* Top controls */
$('#prev').onclick = () => { closeModal(); Store.go(addM(Store.cur, -1)); };
$('#next').onclick = () => { closeModal(); Store.go(addM(Store.cur, 1)); };
$('#selM').onchange = (e) => { const [y] = kp(Store.cur); closeModal(); Store.go(mk(y, +e.target.value)); };
$('#selY').onchange = (e) => { const [, m] = kp(Store.cur); closeModal(); Store.go(mk(+e.target.value, m)); };

$('#privBtn').onclick = () => {
  Store.S.settings.privacy = !Store.S.settings.privacy;
  Store.commit();
};
$('#langBtn').onclick = (e) => {
  e.stopPropagation();
  openDropdown(ensureLangMenu(), $('#langBtn'));
};
$('#themeBtn').onclick = () => {
  const t = Store.S.settings.theme;
  const sysDark = matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = t === 'dark' || (t === 'auto' && sysDark);
  Store.S.settings.theme = isDark ? 'light' : 'dark';
  Store.commit();
};
$('#setBtn').onclick = () => { closeMenu(); settingsModal('look'); };
$('#moreBtn').onclick = (e) => {
  e.stopPropagation();
  openDropdown($('#moreMenu'), $('#moreBtn'));
};
$('#fab').onclick = () => {
  const todayStr = getTodayStr();
  const isNow = Store.cur === todayStr.slice(0, 7);
  dailyModal(null, Store.S.settings.hub === 'daily' && DailyUI.selDay ? DailyUI.selDay : isNow ? todayStr : Store.cur + '-01');
};

/* Global delegated clicks */
document.addEventListener('click', (ev) => {
  if (!ev.target.closest('.menuwrap')) closeMenu();

  const tb = ev.target.closest('[data-tab]');
  if (tb && !ev.target.closest('#ob')) {
    closeModal();
    closeMenu();
    const target = tb.dataset.tab;
    const sub = tb.dataset.sub;
    if (['home', 'daily', 'plan', 'forecast', 'insights'].includes(target)) Store.setHub(target, sub);
    else Store.routeLegacy(target);
    window.scrollTo({ top: 0 });
    return;
  }

  const subBtn = ev.target.closest('[data-sub]');
  if (subBtn && !ev.target.closest('#ob') && !ev.target.closest('[data-tab]')) {
    Store.setHub(Store.S.settings.hub, subBtn.dataset.sub);
    return;
  }

  if (ev.target.closest('#ob') || (ev.target.closest('#modal .dlg') && !ev.target.closest('[data-act]'))) return;

  const rb = ev.target.closest('[data-rep]');
  if (rb) { InsightsUI.repN = +rb.dataset.rep; render(); return; }

  const fb = ev.target.closest('[data-filt]');
  if (fb) {
    PlanUI.filt = fb.dataset.filt === 'clear' ? 'all' : fb.dataset.filt;
    if (fb.dataset.filt === 'clear') { PlanUI.q = ''; PlanUI.fcat = ''; }
    render();
    return;
  }

  const pf = ev.target.closest('[data-pfav]');
  if (pf) { useFav(pf.dataset.pfav, DailyUI.selDay || getTodayStr()); return; }

  const qc = ev.target.closest('[data-qcat]');
  if (qc) {
    DailyUI.qaCat = qc.dataset.qcat;
    DailyUI.qaManualCat = true;
    document.querySelectorAll('[data-qcat]').forEach((x) => x.setAttribute('aria-checked', String(x === qc)));
    const h = document.getElementById('qalh');
    if (h) h.textContent = linkText(Store.cur, DailyUI.qaCat);
    document.querySelector('#qa [name=amt]')?.focus({ preventScroll: true });
    return;
  }

  const b = ev.target.closest('[data-act]');
  if (!b) return;
  closeMenu();
  const id = b.dataset.id;

  switch (b.dataset.act) {
    case 'set-lang':
      if (LANGUAGES[id]) {
        Store.S.settings.lang = id;
        setLocale(Store.S.settings);
        Store.commit();
      }
      break;
    case 'debt-strat':
      if (id === 'avalanche' || id === 'snowball') {
        DebtSimUI.strategy = id;
        render();
      }
      break;
    case 'add-inc': incomeModal(null); break;
    case 'add-bonus': incomeModal(null, 'one_time'); break;
    case 'edit-inc': incomeModal(id); break;
    case 'add-exp': expenseModal(null, b.dataset.cat); break;
    case 'edit-exp': expenseModal(id); break;
    case 'assign': assignModal(id); break;
    case 'log': logModal(id); break;
    case 'recap-dismiss':
      Store.S.settings.recapSeen = id;
      Store.commit();
      break;
    case 'xtoggle':
      if (PlanUI.open.has(id)) PlanUI.open.delete(id); else PlanUI.open.add(id);
      render();
      break;
    case 'carry': carryOver(); break;
    case 'wrap-up': wrapUpModal(); break;
    case 'catch-up': catchUpModal(); break;
    case 'catch-up-snooze':
      Store.S.settings.catchUpSnoozeUntil = Date.now() + 7 * DAY;
      Store.commit();
      break;
    case 'jump-today':
      closeModal();
      Store.go(getCurrentMonthKey());
      break;
    case 'summary': summaryModal(); break;
    case 'export-ics': exportBillsICS(3); break;
    case 'export-csv': exportModal(); break;
    case 'import-csv': importModal(); break;
    case 'undo': Store.undo(); break;
    case 'redo': Store.redo(); break;
    case 'shortcuts': shortcutsModal(); break;
    case 'lock-now': showLockScreen(); break;
    case 'autofill-avg': autoFillAvgModal(); break;
    case 'assign-leftover': assignLeftoverModal(); break;
    case 'feedback': feedbackModal(); break;
    case 'save-backup': saveBackup(); break;
    case 'merge-backup': openBackup('merge'); break;
    case 'open-backup': openBackup('replace'); break;
    case 'add-account': accountModal(null); break;
    case 'edit-account': accountModal(id); break;
    case 'sync-checking': {
      const nw = netWorthSummary(Store.S, Store.cur, Store.memo);
      if (nw.checking > 0) {
        const now = getToday();
        const curM = getCurrentMonthKey(now);
        Store.checkpoint();
        const target = ensureMonth(Store.S, Store.cur);
        target.startBal = Store.cur === curM
          ? calcStartBalFromToday(Store.S, Store.cur, nw.checking, now, Store.memo)
          : nw.checking;
        Store.commit();
        Store.toast(L('Cash Flow checking balance synced ({amt}).', 'Saldo de Flujo de caja sincronizado ({amt}).', { amt: fm(nw.checking) }), true);
      }
      break;
    }
    case 'inapp-dismiss':
      inAppDismissed = true;
      renderBanners();
      break;
    case 'install-how':
      openInstall();
      break;
    case 'install-now':
      promptInstall().then((r) => {
        if (r === 'accepted') showToast(L('Installed. Find Budget on your home screen.', 'Instalada. Busca Budget en tu pantalla de inicio.'));
        else if (r === 'unavailable') openInstall();
        renderBanners();
      });
      break;
    case 'install-hint-dismiss':
      Store.S.settings.installHintDismissed = true;
      Store.commit();
      break;
    case 'backup-snooze':
      Store.S.settings.backupSnoozeUntil = Date.now() + 14 * DAY;
      Store.commit();
      showToast(L('Backup reminder snoozed for 14 days.', 'Recordatorio pospuesto por 14 días.'));
      break;
    case 'quick-add': $('#fab').click(); break;
    case 'open-cat': PlanUI.fcat = id; PlanUI.filt = 'all'; PlanUI.q = ''; Store.setHub('plan', 'expenses'); window.scrollTo({ top: 0 }); break;
    case 'day':
      DailyUI.selDay = id;
      render();
      if (matchMedia('(max-width:900px)').matches) {
        document.getElementById('daypanel')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      } else {
        document.querySelector(`[data-act=day][data-id="${id}"]`)?.focus();
      }
      break;
    case 'djump': {
      const targetMonth = id.slice(0, 7);
      DailyUI.selDay = id;
      if (targetMonth !== Store.cur) Store.cur = targetMonth;
      render();
      document.getElementById('daypanel')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      break;
    }
    case 'bcal-day':
      BillCalUI.selDay = id;
      render();
      if (matchMedia('(max-width:900px)').matches) {
        document.getElementById('bcalDetail')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      }
      break;
    case 'donlyrc': DailyUI.onlyRc = !DailyUI.onlyRc; render(); break;
    case 'dsearchall': DailyUI.searchAll = !DailyUI.searchAll; render(); break;
    case 'dby': DailyUI.byFilter = DailyUI.byFilter === id ? '' : id; render(); break;
    case 'dclear': DailyUI.q = ''; DailyUI.onlyRc = false; DailyUI.searchAll = false; DailyUI.calCat = ''; DailyUI.byFilter = ''; DailyUI.bulkIds.clear(); render(); break;
    case 'log-recur': {
      const fav = (Store.S.settings.favs || []).find((f) => f.id === id);
      const dt = b.dataset.date || getTodayStr();
      if (fav) addDaily(dt, fav.amt, fav.cat, fav.note, [], false, { favId: fav.id });
      break;
    }
    case 'log-recur-all': {
      const due = dueRecurringFavs(Store.S, Store.cur, getToday());
      if (!due.length) break;
      Store.checkpoint();
      const target = ensureMonth(Store.S, Store.cur).daily;
      for (const d of due) {
        const x = { id: 'r' + Math.random().toString(36).slice(2, 10), date: d.date, amt: r2(d.fav.amt), cat: d.fav.cat, note: d.fav.note || '', favId: d.fav.id };
        if (isShared() && Cloud.user) x.by = Cloud.user.id.slice(0, 8);
        target.push(x);
      }
      Store.commit();
      showToast(L('Logged {n} recurring {word}.', 'Se registraron {n} {word} recurrentes.', { n: due.length, word: pluralWord(due.length, 'entry') }), true);
      break;
    }
    case 'wf-toggle': WhatIfUI.open = !WhatIfUI.open; render(); break;
    case 'wf-preset':
      if (id === 'inc-500') WhatIfUI.incomeDelta = '-500';
      else if (id === 'exp+200') WhatIfUI.expenseDelta = '200';
      else if (id === 'once1000') WhatIfUI.oneTimeAmt = '1000';
      render();
      break;
    case 'wf-reset':
      WhatIfUI.incomeDelta = ''; WhatIfUI.expenseDelta = ''; WhatIfUI.oneTimeAmt = ''; WhatIfUI.oneTimeDay = '15';
      render();
      break;
    case 'mark-due-paid': {
      const T = totals(Store.S, Store.cur, Store.memo);
      const todayUTC = Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
      const dueList = T.its.filter((it) => !it.virtual && !it.e.paid && it.dates.some((d) => d != null && d <= todayUTC));
      if (!dueList.length) break;
      confirmDialog({
        title: L('Mark {n} due bills paid?', '¿Marcar {n} pagos vencidos como pagados?', { n: dueList.length }),
        message: L('Marks each unpaid bill due on or before today as paid and fills in its planned amount if Actual is blank. You can undo this.', 'Marca cada pago vencido hasta hoy como pagado y rellena el monto previsto si Real está vacío. Puedes deshacerlo.'),
        detail: dueList.slice(0, 5).map((it) => it.e.name).join(', ') + (dueList.length > 5 ? '…' : ''),
        danger: false,
        confirmLabel: L('Mark paid', 'Marcar pagados'),
        onConfirm: () => {
          Store.checkpoint();
          for (const it of dueList) {
            it.e.paid = true;
            if (actv(Store.S, it.e, Store.cur, Store.memo) == null) it.e.actual = planned(Store.S, it.e, Store.cur, Store.memo);
          }
          Store.commit();
          showToast(L('Marked {n} bills paid.', 'Se marcaron {n} pagos como pagados.', { n: dueList.length }), true);
        },
      });
      break;
    }
    case 'open-cloud': settingsModal('cloud'); break;
    case 'dbulk-move': {
      const targetCat = document.getElementById('dbulkCat')?.value;
      if (!targetCat || !DailyUI.bulkIds.size) break;
      Store.checkpoint();
      let moved = 0;
      for (const m of Object.values(Store.S.months || {})) {
        for (const x of m.daily || []) {
          if (DailyUI.bulkIds.has(x.id) && x.cat !== targetCat) { x.cat = targetCat; moved++; }
        }
      }
      DailyUI.bulkIds.clear();
      Store.commit();
      showToast(L('Moved {n} {word}.', 'Se movieron {n} {word}.', { n: moved, word: pluralWord(moved, 'entry') }), moved > 0);
      break;
    }
    case 'dbulk-del': {
      if (!DailyUI.bulkIds.size) break;
      Store.checkpoint();
      let removed = 0;
      for (const m of Object.values(Store.S.months || {})) {
        if (!Array.isArray(m.daily) || !m.daily.length) continue;
        const before = m.daily.length;
        m.daily = m.daily.filter((x) => !DailyUI.bulkIds.has(x.id));
        removed += before - m.daily.length;
      }
      DailyUI.bulkIds.clear();
      Store.commit();
      showToast(L('Deleted {n} {word}.', 'Se eliminaron {n} {word}.', { n: removed, word: pluralWord(removed, 'entry') }), removed > 0);
      break;
    }
    case 'dedit': dailyModal(id); break;
    case 'mkfav': makeFav(id); break;
    case 'rcv': rcViewer({ kind: 'd', id }, b.dataset.i); break;
    case 'rcb': rcViewer({ kind: 'b', k: Store.cur, id }, b.dataset.i); break;
    case 'rcl': rcViewer({ kind: 'l', k: Store.cur, sid: b.dataset.sid, id }, b.dataset.i); break;
    case 'qarc-x': DailyUI.qaRc.splice(+id, 1); render(); break;
    case 'ddel': delDaily(id); break;
    case 'heat': Store.S.settings.calHeat = !Store.S.settings.calHeat; Store.commit(); break;
    case 'dfilter': DailyUI.calCat = DailyUI.calCat === id ? '' : id; render(); break;
    case 'settings-daily': settingsModal('daily'); break;
    case 'settings-budget': settingsModal('budget'); break;
    case 'suggest': {
      Store.checkpoint();
      const n = suggestCore(Store.S, Store.cur, Store.memo);
      Store.commit();
      showToast(n
        ? L('Assigned {n} {word} to paychecks.', 'Se asignaron {n} {word} a cobros.', { n, word: pluralWord(n, 'item') })
        : L('Everything is already assigned.', 'Todo está ya asignado.'), n > 0);
      break;
    }
    case 'clear-asg':
      Store.checkpoint();
      ensureMonth(Store.S, Store.cur).alloc = {};
      Store.commit();
      showToast(L('Cleared all assignments.', 'Se borraron todas las asignaciones.'), true);
      break;
    case 'mark-paid': {
      const e = ensureMonth(Store.S, Store.cur).expenses.find((x) => x.sid === id);
      if (e) {
        Store.checkpoint();
        const occDate = b.dataset.date;
        const allDates = expDates(e, Store.cur).filter((d) => d != null).map(ds);
        if (occDate && allDates.length > 1) {
          e.paidDates = Array.isArray(e.paidDates) ? [...e.paidDates] : [];
          if (!e.paidDates.includes(occDate)) {
            e.paidDates.push(occDate);
            if (!(e.log && e.log.length)) e.actual = r2((+e.actual || 0) + (+e.amount || 0));
          }
          if (allDates.every((d) => e.paidDates.includes(d))) e.paid = true;
          Store.commit();
          showToast(L('Marked “{name}” ({date}) paid.', '“{name}” ({date}) marcado como pagado.', { name: e.name, date: sDate(pd(occDate)) }), true);
        } else {
          e.paid = true;
          if (actv(Store.S, e, Store.cur, Store.memo) == null) e.actual = planned(Store.S, e, Store.cur, Store.memo);
          Store.commit();
          showToast(L('Marked “{name}” paid.', '“{name}” marcado como pagado.', { name: e.name }), true);
        }
      }
      break;
    }
    case 'ovr-reset':
      Store.checkpoint();
      delete ensureMonth(Store.S, Store.cur).over[id];
      Store.commit();
      break;
    case 'acct-create':
      openAuth({ mode: 'create' });
      break;
    case 'acct-later':
      Store.S.settings.acctNudgeOff = true;
      Store.commit();
      break;
    case 'ex-keep':
      Store.S.example = false;
      Store.commit();
      break;
    case 'ex-clear':
      Store.checkpoint();
      Store.S.months = {};
      Store.S.settings.dailyLine = null;
      Store.S.settings.dcats.forEach((d) => { d.link = null; d.limit = null; });
      Store.S.settings.favs = [];
      Store.S.example = false;
      Store.commit();
      showToast(L('Example cleared. Start by adding your income.', 'Ejemplo borrado. Empieza añadiendo tus ingresos.'), true);
      break;
    case 'sw-reload':
      if (swWaiting) swWaiting.postMessage({ type: 'SKIP_WAITING' });
      else location.reload();
      break;
  }
});

/* Delegated change events */
$('#main').addEventListener('change', async (ev) => {
  const t = ev.target;
  const m = ensureMonth(Store.S, Store.cur);
  if (t.dataset.qarc != null) {
    const f = t.files && t.files[0];
    t.value = '';
    if (!f) return;
    if (DailyUI.qaRc.length >= 3) { showToast(L('Up to 3 receipts per expense.', 'Hasta 3 recibos por gasto.')); return; }
    const nt = document.querySelector('#qa [name=note]')?.value || '';
    const am = document.querySelector('#qa [name=amt]')?.value || '';
    try { DailyUI.qaRc.push(await rcSave(f)); } catch (e) { showToast(e.message || L('Couldn’t save that receipt.', 'No se pudo guardar ese recibo.')); return; }
    render();
    const a = document.querySelector('#qa [name=amt]');
    const n = document.querySelector('#qa [name=note]');
    if (a) a.value = am;
    if (n) n.value = nt;
    showToast(L('Receipt ready. Enter the amount and tap Add.', 'Recibo listo. Escribe el monto y toca Añadir.'));
    a && a.focus({ preventScroll: true });
    return;
  }
  if (t.dataset.actual != null) {
    const e = m.expenses.find((x) => x.sid === t.dataset.actual);
    if (!e) return;
    const raw = t.value.trim();
    if (raw === '') {
      Store.checkpoint();
      e.actual = null;
      setTimeout(() => Store.commit());
    } else {
      const val = parseAmountField(raw);
      if (isFinite(val) && val >= 0) {
        Store.checkpoint();
        e.actual = r2(val);
        setTimeout(() => Store.commit());
      } else {
        showToast(L('Enter a valid amount (e.g. 12.50 or 36/2).', 'Escribe un monto válido (p. ej. 12.50 o 36/2).'));
        render();
      }
    }
  } else if (t.dataset.paid != null) {
    const e = m.expenses.find((x) => x.sid === t.dataset.paid);
    if (!e) return;
    Store.checkpoint();
    e.paid = t.checked;
    if (!e.paid) delete e.paidDates;
    if (e.paid && actv(Store.S, e, Store.cur, Store.memo) == null) e.actual = planned(Store.S, e, Store.cur, Store.memo);
    Store.commit();
  } else if (t.dataset.bcalPaid != null) {
    const e = m.expenses.find((x) => x.sid === t.dataset.bcalPaid);
    if (!e) return;
    const dStr = t.dataset.bcalDate;
    const multi = t.dataset.bcalMulti === '1';
    Store.checkpoint();
    if (multi && dStr) {
      const valid = expDates(e, Store.cur).filter((d) => d != null).map(ds);
      const set = new Set(e.paid ? valid : (Array.isArray(e.paidDates) ? e.paidDates : []));
      if (t.checked) set.add(dStr);
      else set.delete(dStr);
      e.paidDates = [...set];
      e.paid = valid.length > 0 && valid.every((d) => set.has(d));
    } else {
      e.paid = t.checked;
      if (!e.paid) delete e.paidDates;
      if (e.paid && actv(Store.S, e, Store.cur, Store.memo) == null) e.actual = planned(Store.S, e, Store.cur, Store.memo);
    }
    Store.commit();
  } else if (t.dataset.ovr != null) {
    const key = t.dataset.ovr;
    const inc = m.incomes.find((i) => key.startsWith(i.sid + '#'));
    Store.checkpoint();
    if (t.value === '' || (inc && Math.abs(+t.value - inc.amount) < 0.005)) delete m.over[key];
    else m.over[key] = r2(t.value);
    setTimeout(() => Store.commit());
  } else if (t.dataset.fcat != null) {
    PlanUI.fcat = t.value;
    render();
  } else if (t.dataset.repcat != null) {
    InsightsUI.repCat = t.value;
    render();
    document.getElementById('catdetail')?.querySelector('select')?.focus();
  } else if (t.dataset.dbulk != null) {
    if (t.checked) DailyUI.bulkIds.add(t.dataset.dbulk);
    else DailyUI.bulkIds.delete(t.dataset.dbulk);
    render();
  } else if (t.dataset.dbulkAll != null) {
    if (t.checked) {
      document.querySelectorAll('[data-dbulk]').forEach((cb) => DailyUI.bulkIds.add(cb.dataset.dbulk));
    } else {
      DailyUI.bulkIds.clear();
    }
    render();
  } else if (t.dataset.psplit != null) {
    Store.S.settings.partnerSplit = Math.max(0, Math.min(100, Math.round(+t.value)));
    Store.commit();
  } else if (t.dataset.startbal != null) {
    Store.checkpoint();
    m.startBal = t.value === '' ? null : r2(t.value);
    setTimeout(() => Store.commit());
  }
});

/* Desktop drag & drop for paycheck envelopes */
$('#main').addEventListener('dragstart', (ev) => {
  const li = ev.target.closest && ev.target.closest('[data-dkey]');
  if (!li) return;
  ev.dataTransfer.setData('text/plain', JSON.stringify({ k: li.dataset.dkey, f: li.dataset.dfrom }));
  ev.dataTransfer.effectAllowed = 'move';
  li.classList.add('dragging');
});
$('#main').addEventListener('dragend', () => {
  document.querySelectorAll('.dragging,.dropon').forEach((x) => x.classList.remove('dragging', 'dropon'));
});
$('#main').addEventListener('dragover', (ev) => {
  const z = ev.target.closest('[data-drop]');
  if (!z) return;
  ev.preventDefault();
  ev.dataTransfer.dropEffect = 'move';
  document.querySelectorAll('.dropon').forEach((x) => x !== z && x.classList.remove('dropon'));
  z.classList.add('dropon');
});
$('#main').addEventListener('drop', (ev) => {
  const z = ev.target.closest('[data-drop]');
  if (!z) return;
  ev.preventDefault();
  let d;
  try { d = JSON.parse(ev.dataTransfer.getData('text/plain')); } catch { return; }
  moveAlloc(d.k, d.f, z.dataset.drop);
});

/* Delegated live inputs (Plan search, Daily search, What-If cashflow, & debt what-if) */
$('#main').addEventListener('input', (ev) => {
  const t = ev.target;
  if (t.dataset.search != null) {
    PlanUI.q = t.value;
    render('search');
    return;
  }
  if (t.dataset.dsearch != null) {
    DailyUI.q = t.value;
    render('search');
    return;
  }
  if (t.dataset.wf != null) {
    WhatIfUI[t.dataset.wf] = t.value;
    const out = document.getElementById('wfOut');
    if (out) {
      const st = cfStart(Store.S, Store.cur, Store.memo, Store.cfMemo);
      out.innerHTML = renderWhatIfResult(Store.S, Store.cur, st ? st.v : 0);
    }
    return;
  }
  if (t.dataset.debtExtra != null) {
    DebtSimUI.extra = t.value;
    const out = document.getElementById('debtSimOut');
    if (out) out.innerHTML = renderDebtSimSummary(getDebtRows(), Store.cur);
    return;
  }
  if (t.dataset.extra != null) {
    const sid = t.dataset.extra;
    extraVals[sid] = t.value;
    const e = getMonth(Store.S, Store.cur).expenses.find((x) => x.sid === sid);
    if (!e) return;
    const B = debtStart(Store.S, e, Store.cur, Store.memo);
    const P = r2(monthlyAvg(e));
    const o = document.getElementById('wi-' + sid);
    if (o) o.innerHTML = whatIf(e, B, P, payoff(B, e.debtApr, P), +t.value);
  }
});

function shortcutsModal() {
  const rows = [
    ['Ctrl / ⌘ + Z', L('Undo last change', 'Deshacer último cambio')],
    ['Ctrl / ⌘ + Shift + Z', L('Redo change', 'Rehacer cambio')],
    ['N', L('Add a daily expense', 'Añadir un gasto diario')],
    ['/', L('Focus search', 'Enfocar búsqueda')],
    ['[  /  ]', L('Previous / next month', 'Mes anterior / siguiente')],
    ['1 – 5', L('Switch main tabs', 'Cambiar de pestaña')],
    ['?', L('Show keyboard shortcuts', 'Mostrar atajos de teclado')],
  ];
  openModal(
    `<h2 id="dlgTitle">⌨ ${L('Keyboard shortcuts', 'Atajos de teclado')}</h2>
     <div class="kbd-list">${rows.map(([k, desc]) => `<div class="kbd-row"><kbd>${esc(k)}</kbd><span>${desc}</span></div>`).join('')}</div>
     <div class="actions"><span class="sp"></span><button class="btn primary" data-close>${L('Done', 'Listo')}</button></div>`,
    () => {}
  );
}

/* Accessible keyboard navigation + global power-user shortcuts */
document.addEventListener('keydown', (ev) => {
  const tab = ev.target.closest && ev.target.closest('[role=tab]');
  if (tab && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
    const list = [...tab.closest('[role=tablist]').querySelectorAll('[role=tab]')];
    const idx = list.indexOf(tab);
    if (idx >= 0) {
      ev.preventDefault();
      const next = list[(idx + (ev.key === 'ArrowRight' ? 1 : -1) + list.length) % list.length];
      next.focus();
      next.click();
    }
    return;
  }
  const c = ev.target.closest && ev.target.closest('[data-act=day]');
  if (c) {
    const mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[ev.key];
    if (mv) {
      const t = pd(c.dataset.id) + mv * DAY;
      const k = ds(t);
      if (k.slice(0, 7) !== Store.cur) return;
      ev.preventDefault();
      DailyUI.selDay = k;
      render();
      document.querySelector(`[data-act=day][data-id="${k}"]`)?.focus();
      return;
    }
  }

  // Skip global shortcuts when typing, in a modal, onboarding, or lock screen
  const tag = ev.target?.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || ev.target?.isContentEditable;
  const blocked = !$('#modal').hidden || isOnboardingOpen() || (document.getElementById('lockScreen') && !document.getElementById('lockScreen').hidden);
  if (blocked) return;

  const mod = ev.metaKey || ev.ctrlKey;
  if (mod && !ev.altKey) {
    const k = ev.key.toLowerCase();
    if (!typing && k === 'z' && !ev.shiftKey) {
      ev.preventDefault();
      Store.undo();
      return;
    }
    if (!typing && ((k === 'z' && ev.shiftKey) || (k === 'y' && !ev.shiftKey))) {
      ev.preventDefault();
      Store.redo();
      return;
    }
    return;
  }
  if (typing || ev.altKey) return;

  if (ev.key === 'n' || ev.key === 'N') {
    ev.preventDefault();
    dailyModal();
  } else if (ev.key === '/') {
    ev.preventDefault();
    let inp = document.querySelector('[data-dsearch],[data-search]');
    if (!inp) {
      Store.setHub('daily');
      inp = document.querySelector('[data-dsearch]');
    }
    inp?.focus();
  } else if (ev.key === '[') {
    ev.preventDefault();
    Store.go(addM(Store.cur, -1));
  } else if (ev.key === ']') {
    ev.preventDefault();
    Store.go(addM(Store.cur, 1));
  } else if (ev.key === '?') {
    ev.preventDefault();
    shortcutsModal();
  } else if (ev.key >= '1' && ev.key <= '5') {
    const targetHub = HUB_KEYS[Number(ev.key) - 1];
    if (targetHub) {
      ev.preventDefault();
      Store.setHub(targetHub);
    }
  }
});

/* Dynamic midnight / month-rollover check for long-lived installed PWAs */
function checkDateRollover() {
  const nowStr = getTodayStr();
  if (nowStr !== lastKnownDate) {
    const prevMonth = lastKnownDate.slice(0, 7);
    lastKnownDate = nowStr;
    if (Store.cur === prevMonth && nowStr.slice(0, 7) !== prevMonth) {
      Store.cur = nowStr.slice(0, 7);
    }
    if (DailyUI.selDay && DailyUI.selDay < nowStr && DailyUI.selDay.slice(0, 7) === Store.cur) {
      DailyUI.selDay = nowStr;
    }
    render();
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDateRollover(); });
setInterval(checkDateRollover, 60000);

matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => applyLook());

/* Service Worker registration with clean update prompt (bypass HTTP cache for sw.js) */
if (HOSTED && 'serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
      const notify = (w) => { swWaiting = w; Store.swUpdateReady = true; renderBanners(); };
      if (reg.waiting) notify(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) notify(nw);
        });
      });
      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!refreshing) { refreshing = true; location.reload(); }
      });
    } catch {}
  });
}

/* Handle URL shortcut (?add=1&amt=...&note=...&cat=...&date=...&voice=1) and Web Share Target (?shared=1) */
const params = new URLSearchParams(location.search);

function resolveCatParam(rawCat, note) {
  const S = Store.S;
  const lang = getLang();
  if (rawCat) {
    const low = rawCat.trim().toLowerCase();
    const hit = S.settings.dcats.find((dc) => {
      const def = dcDef(dc.id);
      return dc.id.toLowerCase() === low
        || dcName(dc, lang).toLowerCase() === low
        || (def?.en && def.en.toLowerCase() === low)
        || (def?.es && def.es.toLowerCase() === low)
        || (def?.ru && def.ru.toLowerCase() === low);
    });
    if (hit) return hit.id;
  }
  if (note) return guessDailyCategory(note, S);
  return null;
}

async function consumeSharedReceipt() {
  if (typeof caches === 'undefined') return [];
  try {
    const box = await caches.open('budget-share-inbox');
    const hit = await box.match('./__shared_receipt__');
    if (!hit) return [];
    const blob = await hit.blob();
    const fname = decodeURIComponent(hit.headers.get('X-File-Name') || 'receipt.jpg');
    await box.delete('./__shared_receipt__');
    const file = new File([blob], fname, { type: blob.type || 'image/jpeg' });
    const id = await rcSave(file);
    return id ? [id] : [];
  } catch {
    return [];
  }
}

async function handleLaunchIntents() {
  const isAdd = params.get('add') === '1' || params.has('amt');
  const isShared = params.get('shared') === '1';
  if (!isAdd && !isShared) return;

  const amt = params.get('amt') || '';
  const note = (params.get('note') || '').trim().slice(0, 60);
  const date = params.get('date') || getTodayStr();
  const cat = resolveCatParam(params.get('cat'), note);
  const autoVoice = params.get('voice') === '1';
  const rc = isShared ? await consumeSharedReceipt() : [];

  try { history.replaceState(null, '', location.pathname); } catch {}
  dailyModal(null, pd(date) ? date : getTodayStr(), { amt, note, cat, date, rc, autoVoice });
  if (rc.length) showToast(L('Receipt attached! Enter the amount and save.', '¡Recibo adjuntado! Escribe el monto y guarda.'));
}

function showLockScreen() {
  const pl = Store.S.settings.pinLock;
  const el = document.getElementById('lockScreen');
  if (!pl || !el) return;
  appLocked = true;
  closeModal();
  disconnectCharts();
  const main = $('#main');
  const ban = $('#banner');
  if (main) main.innerHTML = '';
  if (ban) ban.innerHTML = '';
  el.hidden = false;
  el.innerHTML = `<form class="lock-card" id="lockForm" novalidate>
    <div class="lock-ico" aria-hidden="true">🔐</div>
    <h2>${L('Budget is locked', 'El presupuesto está bloqueado')}</h2>
    <p class="mute">${L('Enter your local PIN to unlock.', 'Introduce tu PIN local para desbloquear.')}</p>
    <input id="lockPin" type="password" inputmode="numeric" autocomplete="current-password" placeholder="••••" autofocus>
    <p id="lockErr" class="bad" hidden style="margin:0;font-size:13.5px"></p>
    <button type="submit" class="btn primary" style="width:100%">${L('Unlock', 'Desbloquear')}</button>
    <p class="mute" style="font-size:12px;margin:2px 0 0">${L('Local device lock only. Clearing browser site data removes it.', 'Bloqueo solo en este dispositivo. Borrar los datos del sitio en el navegador lo elimina.')}</p>
  </form>`;
  const inp = el.querySelector('#lockPin');
  const err = el.querySelector('#lockErr');
  setTimeout(() => inp?.focus(), 30);
  el.querySelector('#lockForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const waitMs = pinCooldownUntil - Date.now();
    if (waitMs > 0) {
      const sec = Math.ceil(waitMs / 1000);
      err.textContent = L('Too many attempts. Wait {s}s and try again.', 'Demasiados intentos. Espera {s}s e inténtalo de nuevo.', { s: sec });
      err.hidden = false;
      return;
    }
    const ok = await verifyPin(inp.value, Store.S.settings.pinLock);
    if (ok) {
      appLocked = false;
      pinFails = 0;
      pinCooldownUntil = 0;
      el.hidden = true;
      el.innerHTML = '';
      render();
    } else {
      pinFails++;
      if (pinFails >= 3) {
        const delaySec = Math.min(30, 2 ** (pinFails - 2));
        pinCooldownUntil = Date.now() + delaySec * 1000;
        err.textContent = L('Incorrect PIN. Wait {s}s before trying again.', 'PIN incorrecto. Espera {s}s antes de volver a intentarlo.', { s: delaySec });
      } else {
        err.textContent = L('Incorrect PIN. Try again.', 'PIN incorrecto. Inténtalo de nuevo.');
      }
      err.hidden = false;
      inp.value = '';
      inp.focus();
    }
  };
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && Store.S.settings.pinLock?.autoLock && !appLocked) {
    showLockScreen();
  }
});

/* Boot */
setLocale(Store.S.settings);
applyLook();
if ((Store.S.settings.accounts || []).length) {
  const curM = getCurrentMonthKey();
  if (!Store.S.settings.netWorthHistory?.[curM]) {
    snapshotNetWorth(Store.S, curM, Store.memo);
    Store.save();
  }
}
if (Store.S.settings.pinLock) {
  showLockScreen();
} else {
  render();
}
setTimeout(() => rcGC().catch(() => {}), 4000);
setTimeout(() => flushFeedbackQueue().catch(() => {}), 5000);
window.addEventListener('online', () => { flushFeedbackQueue().catch(() => {}); });

/* Cloud sync: header pill, tap to open Account & sync */
let lastMembers = '';
onCloudChange(() => {
  updateSyncPill();
  const sig = Cloud.members.map((m) => m.user_id + ':' + (m.display_name || '')).join('|');
  if (sig !== lastMembers) { lastMembers = sig; render(); } // partner names appear on their entries
});
if (CLOUD_ENABLED) {
  const sy = $('#sync');
  if (sy) {
    sy.setAttribute('role', 'button');
    sy.tabIndex = 0;
    sy.style.cursor = 'pointer';
    const open = () => (Cloud.user ? settingsModal('cloud') : openAuth({ mode: 'create' }));
    sy.onclick = open;
    sy.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } };
  }
  initCloud();
}

registerAuthHooks({
  onSetup: () => { if (!isOnboardingOpen()) onboarding(); },
  onSignedIn: ({ returning }) => {
    render();
    if (returning) showToast(Store.S.settings.name ? L('Welcome back, {name}. Everything is synced.', 'Hola de nuevo, {name}. Todo está sincronizado.', { name: Store.S.settings.name }) : L('Signed in. Everything is synced.', 'Sesión iniciada. Todo está sincronizado.'));
  },
});

if (!Store.S.settings.onboarded) {
  if (shouldWelcome()) showWelcome();
  else if (!isOnboardingOpen()) onboarding();
} else if (!Store.S.seeded && !Object.keys(Store.S.months).length) {
  seed();
  if (!appLocked) render();
} else {
  setTimeout(() => { if (!appLocked) handleLaunchIntents(); }, 100);
}

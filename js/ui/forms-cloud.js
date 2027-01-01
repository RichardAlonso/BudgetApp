/* Settings → Account & sync: sign-in details (username, password), household rename, E2EE, sync status, partner sharing */
import { esc, L, lDate } from '../i18n.js';
import {
  Cloud, deleteCloudData, disableE2EE, enableE2EE, getMyUsername, joinPartner, leaveShared,
  renameHousehold, rotateInviteCode, setMyUsername, setNewPassword, signOutCloud, syncNow, unlockE2EE,
} from '../sync.js';
import { supportsCrypto } from '../crypto.js';
import { Store } from '../storage.js';
import { closeModal, confirmDialog } from './modal.js';
import { openAuth } from './auth.js';
import { activityBox, wireActivity } from './cloud-reports.js';

const ui = { busy: false, msg: '', err: '', edit: '', uname: undefined, unameFor: null };
const MIN_PW = 8;
const USER_RE = /^[a-z0-9][a-z0-9_.]{2,19}$/;

function signInBox() {
  const u = ui.unameFor === Cloud.user.id ? ui.uname : undefined;
  const uText = u === undefined ? '…' : u ? `@${esc(u)}` : `<span class="mute">${L('Not set', 'Sin definir')}</span>`;
  return `<h3 class="seth">🔑 ${L('How you sign in', 'Cómo inicias sesión')}</h3>
    <div class="cloud-signin">
      <div class="cs-row"><span>${L('Email', 'Correo')}</span><b>${esc(Cloud.user.email || '')}</b></div>
      <div class="cs-row"><span>${L('Username', 'Usuario')}</span><b id="cUname">${uText}</b>${ui.edit === 'user' ? '' : `<button type="button" class="btn small" id="cUEdit">${u ? L('Change', 'Cambiar') : L('Set', 'Elegir')}</button>`}</div>
      ${ui.edit === 'user' ? `<form id="cfUser" class="cs-form" novalidate>
        <label class="sr" for="cUser">${L('Username', 'Usuario')}</label>
        <input id="cUser" maxlength="20" autocapitalize="none" autocomplete="off" spellcheck="false" placeholder="${L('yourname', 'tunombre')}" value="${esc(u || '')}">
        <button class="btn primary" id="cUSave"${ui.busy ? ' disabled' : ''}>${L('Save', 'Guardar')}</button><button type="button" class="btn ghost" data-cancel>${L('Cancel', 'Cancelar')}</button>
        ${u ? `<button type="button" class="btn small ghost" id="cURemove">${L('Remove username', 'Quitar usuario')}</button>` : ''}
        <small class="mute">${L('3 to 20 letters, numbers, dots or underscores. Sign in with it instead of your email.', 'De 3 a 20 letras, números, puntos o guiones bajos. Úsalo para entrar en lugar de tu correo.')}</small>
      </form>` : ''}
      <div class="cs-row"><span>${L('Password', 'Contraseña')}</span><b aria-hidden="true">••••••••</b>${ui.edit === 'pw' ? '' : `<button type="button" class="btn small" id="cPEdit">${L('Set or change', 'Elegir o cambiar')}</button>`}</div>
      ${ui.edit === 'pw' ? `<form id="cfPw" class="cs-form" novalidate>
        <input type="email" autocomplete="username" value="${esc(Cloud.user.email || '')}" hidden readonly>
        <label class="sr" for="cPw">${L('New password', 'Contraseña nueva')}</label>
        <input id="cPw" type="password" autocomplete="new-password" placeholder="${L('New password', 'Contraseña nueva')}">
        <button class="btn primary" id="cPSave"${ui.busy ? ' disabled' : ''}>${L('Save', 'Guardar')}</button><button type="button" class="btn ghost" data-cancel>${L('Cancel', 'Cancelar')}</button>
        <small class="mute">${L('At least {n} characters. Signed up with an email code? Set one here to sign in with a password.', 'Al menos {n} caracteres. ¿Te registraste con un código? Elige una aquí para entrar con contraseña.', { n: MIN_PW })}</small>
      </form>` : ''}
    </div>`;
}

function e2eeBox() {
  if (!Cloud.household || !supportsCrypto()) return '';
  if (Cloud.e2eeLocked) {
    return `<div class="savebox" style="margin-top:12px">
      <h3 class="seth" style="margin-top:0">🔐 ${L('Unlock encrypted budget', 'Desbloquear presupuesto cifrado')}</h3>
      <p class="mute" style="margin:0 0 8px;font-size:13.5px">${L('Your household uses zero-knowledge encryption. Enter the shared passphrase to decrypt your synced budget on this device.', 'Tu hogar usa cifrado de conocimiento cero. Escribe la contraseña compartida para descifrar tu presupuesto en este dispositivo.')}</p>
      <form id="cfE2Unlock" class="cs-form" novalidate>
        <input id="cE2Pass" type="password" autocomplete="off" placeholder="${L('Household passphrase', 'Contraseña del hogar')}">
        <button class="btn primary" id="cE2UnlockBtn"${ui.busy ? ' disabled' : ''}>${L('Unlock', 'Desbloquear')}</button>
      </form>
    </div>`;
  }
  return `<h3 class="seth">🔐 ${L('Zero-knowledge encryption (E2EE)', 'Cifrado de conocimiento cero (E2EE)')}</h3>
    <div class="cloud-signin">
      <div class="cs-row">
        <span>${L('Cloud encryption', 'Cifrado en la nube')}</span>
        <b>${Cloud.e2ee ? `<span class="ok">AES-256-GCM</span>` : `<span class="mute">${L('Off', 'Desactivado')}</span>`}</b>
        ${Cloud.e2ee
          ? `<button type="button" class="btn small ghost" id="cE2Off"${ui.busy ? ' disabled' : ''}>${L('Turn off', 'Desactivar')}</button>`
          : ui.edit === 'e2ee' ? '' : `<button type="button" class="btn small" id="cE2On">${L('Turn on', 'Activar')}</button>`}
      </div>
      ${Cloud.e2ee
        ? `<p class="mute" style="margin:6px 0 0;font-size:13px">${L('Budget data and synced receipts are encrypted on your device before upload. Share the same passphrase with your partner to unlock on their device.', 'Tus datos y recibos se cifran en tu dispositivo antes de subirlos. Comparte la misma contraseña con tu pareja para desbloquearlo en su dispositivo.')}</p>`
        : ui.edit === 'e2ee' ? `<form id="cfE2On" class="cs-form" novalidate>
          <input id="cE2New" type="password" autocomplete="new-password" placeholder="${L('Household passphrase (min 4 chars)', 'Contraseña del hogar (mín. 4 car.)')}">
          <input id="cE2Conf" type="password" autocomplete="new-password" placeholder="${L('Confirm passphrase', 'Confirmar contraseña')}">
          <button class="btn primary" id="cE2Save"${ui.busy ? ' disabled' : ''}>${L('Encrypt now', 'Cifrar ahora')}</button>
          <button type="button" class="btn ghost" data-cancel>${L('Cancel', 'Cancelar')}</button>
          <small class="mute">${L('Remember this passphrase — it is never sent to the server and cannot be recovered if lost.', 'Recuerda esta contraseña: nunca se envía al servidor y no se puede recuperar si la pierdes.')}</small>
        </form>`
        : `<p class="mute" style="margin:6px 0 0;font-size:13px">${L('Optional: encrypt all synced months and cloud receipts on your device with AES-256 before uploading.', 'Opcional: cifra todos los meses y recibos en tu dispositivo con AES-256 antes de subirlos.')}</p>`}
    </div>`;
}

export function cloudStatusText() {
  switch (Cloud.status) {
    case 'connecting': return L('Connecting…', 'Conectando…');
    case 'syncing': return L('Syncing…', 'Sincronizando…');
    case 'locked': return L('Encrypted · enter passphrase to sync', 'Cifrado · escribe la contraseña para sincronizar');
    case 'synced': return Cloud.lastSyncAt ? L('Synced · {time}', 'Sincronizado · {time}', { time: new Date(Cloud.lastSyncAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) }) : L('Synced', 'Sincronizado');
    case 'offline': return L('Offline · changes will sync when you reconnect', 'Sin conexión · los cambios se sincronizarán al reconectar');
    case 'error': return L('Sync problem: {msg}', 'Problema de sincronización: {msg}', { msg: Cloud.error });
    default: return '';
  }
}

export function cloudTabBody() {
  if (!Cloud.user) {
    return `<div class="cloud">
      <h3 class="seth">☁️ ${L('Sync & share your budget', 'Sincroniza y comparte tu presupuesto')}</h3>
      <ul class="cloud-why">
        <li>📱💻 ${L('Use it on your phone and computer, always up to date', 'Úsalo en el móvil y el ordenador, siempre al día')}</li>
        <li>🛟 ${L('Never lose your budget, even if this browser clears its data', 'Nunca pierdas tu presupuesto, aunque este navegador borre sus datos')}</li>
        <li>👫 ${L('Share one budget with a partner and see each other’s spending live', 'Comparte un presupuesto con tu pareja y ve sus gastos al instante')}</li>
      </ul>
      <p class="mute cloud-priv">🔒 ${L('Your budget is stored in a secure database where only you, and anyone you invite, can see it. The app still works offline. Receipt photos stay on this device.', 'Tu presupuesto se guarda en una base de datos segura donde solo tú, y quien invites, puede verlo. La app sigue funcionando sin conexión. Las fotos de recibos se quedan en este dispositivo.')}</p>
      <div class="actions" style="margin-top:4px"><button class="btn primary" id="cCreate">${L('Create free account', 'Crear cuenta gratis')}</button><button class="btn" id="cSignIn">${L('I already have an account', 'Ya tengo una cuenta')}</button></div>
      ${ui.msg ? `<p class="ok" role="status">${esc(ui.msg)}</p>` : ''}
      ${ui.err || Cloud.error ? `<p class="bad" role="alert">${esc(ui.err || Cloud.error)}</p>` : ''}
    </div>`;
  }

  const me = Cloud.user.id;
  const shared = Cloud.members.length > 1;
  const h = Cloud.household;
  return `<div class="cloud">
    <div class="cloud-status" data-s="${esc(Cloud.status)}"><span class="dot" aria-hidden="true"></span><span role="status">${esc(cloudStatusText())}</span><span class="sp"></span><button type="button" class="btn small" id="cSync">${L('Sync now', 'Sincronizar')}</button></div>
    ${e2eeBox()}
    ${signInBox()}

    <h3 class="seth">👫 ${shared ? L('Shared budget', 'Presupuesto compartido') : L('Share with a partner', 'Comparte con tu pareja')}</h3>
    ${h ? `<div class="cloud-signin" style="margin-bottom:10px">
      <div class="cs-row"><span>${L('Budget name', 'Nombre del presupuesto')}</span><b>${esc(h.name || L('Our budget', 'Nuestro presupuesto'))}</b>${Cloud.role === 'owner' && ui.edit !== 'hname' ? `<button type="button" class="btn small" id="cHNameEdit">${L('Rename', 'Renombrar')}</button>` : ''}</div>
      ${ui.edit === 'hname' ? `<form id="cfHName" class="cs-form" novalidate>
        <label class="sr" for="cHName">${L('Budget name', 'Nombre del presupuesto')}</label>
        <input id="cHName" maxlength="60" value="${esc(h.name || '')}" placeholder="${L('Our budget', 'Nuestro presupuesto')}">
        <button class="btn primary" id="cHNameSave"${ui.busy ? ' disabled' : ''}>${L('Save', 'Guardar')}</button><button type="button" class="btn ghost" data-cancel>${L('Cancel', 'Cancelar')}</button>
      </form>` : ''}
    </div>` : ''}
    ${h ? `<ul class="cloud-members">${Cloud.members.map((m) => `<li><span class="av" aria-hidden="true">${esc((m.display_name || '?').slice(0, 1).toUpperCase())}</span><b>${esc(m.display_name || L('No name yet', 'Sin nombre aún'))}</b>${m.user_id === me ? ` <span class="mute">(${L('you', 'tú')})</span>` : ''}${m.role === 'owner' ? ` <span class="badge">${L('Owner', 'Propietario')}</span>` : ''}<span class="mute" style="margin-inline-start:auto;font-size:13px">${L('since {date}', 'desde {date}', { date: lDate(m.joined_at) })}</span></li>`).join('')}</ul>` : ''}
    ${h ? `<div class="savebox">
      <p style="margin:0 0 6px">${L('Give your partner this code. They sign in on their phone, open Settings → Account & sync, and enter it under “Join a shared budget”.', 'Dale este código a tu pareja. Que inicie sesión en su móvil, abra Ajustes → Cuenta y sincronización y lo escriba en “Unirse a un presupuesto compartido”.')}</p>
      <div class="invite"><code id="cInvite">${esc(h.invite_code)}</code><button type="button" class="btn small" id="cCopy">${L('Copy', 'Copiar')}</button>${typeof navigator !== 'undefined' && navigator.share ? `<button type="button" class="btn small" id="cShare">${L('Share', 'Compartir')}</button>` : ''}${Cloud.role === 'owner' ? `<button type="button" class="btn small ghost" id="cRotate">${L('New code', 'Nuevo código')}</button>` : ''}</div>
    </div>` : ''}
    <form id="cfJoin" class="cloud-join" novalidate>
      <label>${L('Join a shared budget', 'Unirse a un presupuesto compartido')}<input id="cJoin" maxlength="12" autocapitalize="characters" autocomplete="off" placeholder="${L('Partner’s code', 'Código de tu pareja')}"></label>
      <button class="btn" id="cJoinBtn"${ui.busy ? ' disabled' : ''}>${L('Join', 'Unirse')}</button>
    </form>
    <p class="mute" style="font-size:13px;margin:4px 0 0">${L('Joining combines the budget on this device with your partner’s. Nothing is deleted.', 'Al unirte se combina el presupuesto de este dispositivo con el de tu pareja. No se borra nada.')}</p>
    ${ui.msg ? `<p class="ok" role="status">${esc(ui.msg)}</p>` : ''}
    ${ui.err ? `<p class="bad" role="alert">${esc(ui.err)}</p>` : ''}

    ${h ? activityBox() : ''}

    <div class="actions" style="margin-top:16px">${shared ? `<button type="button" class="btn" id="cLeave">${L('Leave shared budget', 'Salir del presupuesto compartido')}</button>` : ''}<button type="button" class="btn" id="cOut">${L('Sign out', 'Cerrar sesión')}</button><span class="sp"></span><button type="button" class="btn danger" id="cDel">${L('Delete my cloud data', 'Borrar mis datos en la nube')}</button></div>
  </div>`;
}

export function wireCloudTab(d, redraw) {
  const q = (s) => d.querySelector(s);
  const run = async (fn, okMsg) => {
    ui.busy = true; ui.err = ''; ui.msg = ''; redraw();
    try {
      await fn();
      if (okMsg) ui.msg = okMsg;
    } catch (err) {
      ui.err = (err && err.message) || L('Something went wrong. Try again.', 'Algo salió mal. Inténtalo de nuevo.');
    }
    ui.busy = false;
    redraw();
  };

  const go = (mode) => { closeModal(); openAuth({ mode }); };
  q('#cCreate')?.addEventListener('click', () => go('create'));
  q('#cSignIn')?.addEventListener('click', () => go('signin'));

  if (!Cloud.user) return;
  q('#cSync').onclick = () => run(() => syncNow());

  if (ui.unameFor !== Cloud.user.id) {
    const uid = Cloud.user.id;
    ui.unameFor = uid;
    ui.uname = undefined;
    getMyUsername().then((u) => { if (ui.unameFor === uid) { ui.uname = u || ''; redraw(); } }).catch(() => { if (ui.unameFor === uid) { ui.uname = ''; redraw(); } });
  }
  const editor = (which, focus) => () => { ui.edit = which; ui.err = ''; ui.msg = ''; redraw(); setTimeout(() => d.querySelector(focus)?.focus(), 30); };
  q('#cUEdit')?.addEventListener('click', editor('user', '#cUser'));
  q('#cPEdit')?.addEventListener('click', editor('pw', '#cPw'));
  q('#cHNameEdit')?.addEventListener('click', editor('hname', '#cHName'));
  q('#cE2On')?.addEventListener('click', editor('e2ee', '#cE2New'));
  d.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = () => { ui.edit = ''; ui.err = ''; redraw(); }));
  q('#cfHName')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const name = q('#cHName').value.trim();
    if (!name) { ui.err = L('Enter a name for your shared budget.', 'Escribe un nombre para tu presupuesto compartido.'); redraw(); return; }
    run(async () => { await renameHousehold(name); ui.edit = ''; }, L('Budget renamed.', 'Presupuesto renombrado.'));
  });
  q('#cfE2On')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const p1 = q('#cE2New').value;
    const p2 = q('#cE2Conf').value;
    if (p1.length < 4) { ui.err = L('Use at least 4 characters for the password.', 'Usa al menos 4 caracteres para la contraseña.'); redraw(); return; }
    if (p1 !== p2) { ui.err = L('The two passwords don’t match.', 'Las dos contraseñas no coinciden.'); redraw(); return; }
    run(async () => { await enableE2EE(p1); ui.edit = ''; }, L('Zero-knowledge encryption enabled.', 'Cifrado de conocimiento cero activado.'));
  });
  q('#cfE2Unlock')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const pass = q('#cE2Pass').value;
    if (!pass) { ui.err = L('Enter your household passphrase.', 'Escribe la contraseña de tu hogar.'); redraw(); return; }
    run(() => unlockE2EE(pass), L('Encrypted budget unlocked and synced.', 'Presupuesto cifrado desbloqueado y sincronizado.'));
  });
  q('#cE2Off')?.addEventListener('click', () => confirmDialog({
    title: L('Turn off zero-knowledge encryption?', '¿Desactivar el cifrado de conocimiento cero?'),
    message: L('Your budget stays protected by account sign-in, and cloud long-term trends will work again.', 'Tu presupuesto seguirá protegido con tu cuenta y volverán a funcionar las tendencias en la nube.'),
    danger: false,
    confirmLabel: L('Turn off', 'Desactivar'),
    onConfirm: () => run(() => disableE2EE(), L('Encryption turned off.', 'Cifrado desactivado.')),
  }));
  q('#cfUser')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = q('#cUser').value.trim().toLowerCase().replace(/^@/, '');
    if (!USER_RE.test(v) || /\.\./.test(v)) { ui.err = L('Usernames are 3 to 20 letters, numbers, dots or underscores.', 'El usuario debe tener de 3 a 20 letras, números, puntos o guiones bajos.'); redraw(); return; }
    run(async () => {
      try { ui.uname = (await setMyUsername(v)) || ''; } catch (err) {
        throw new Error(/taken/i.test(err?.message || '') ? L('That username is taken. Try another.', 'Ese usuario ya está en uso. Prueba otro.') : err?.message);
      }
      ui.edit = '';
    }, L('Username saved. You can sign in with @{u}.', 'Usuario guardado. Puedes entrar con @{u}.', { u: v }));
  });
  q('#cURemove')?.addEventListener('click', () => run(async () => { await setMyUsername(''); ui.uname = ''; ui.edit = ''; }, L('Username removed.', 'Usuario eliminado.')));
  q('#cfPw')?.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const v = q('#cPw').value;
    if (v.length < MIN_PW) { ui.err = L('Use at least {n} characters for your password.', 'Usa al menos {n} caracteres en tu contraseña.', { n: MIN_PW }); redraw(); return; }
    run(async () => {
      try { await setNewPassword(v); } catch (err) {
        const m = err?.message || '';
        throw new Error(/different from the old/i.test(m) ? L('Choose a password you haven’t used here before.', 'Elige una contraseña que no hayas usado aquí.') : /least|weak|short/i.test(m) ? L('Use at least {n} characters for your password.', 'Usa al menos {n} caracteres en tu contraseña.', { n: MIN_PW }) : m);
      }
      ui.edit = '';
    }, L('Password saved. Use it to sign in on any device.', 'Contraseña guardada. Úsala para entrar en cualquier dispositivo.'));
  });
  wireActivity(d);
  q('#cCopy')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(Cloud.household.invite_code); Store.toast(L('Code copied', 'Código copiado')); } catch {}
  });
  q('#cShare')?.addEventListener('click', () => {
    navigator.share({
      title: L('Join my budget', 'Únete a mi presupuesto'),
      text: L('Join my budget in Budget Planner with this code: {code}', 'Únete a mi presupuesto en el planificador con este código: {code}', { code: Cloud.household.invite_code }),
      url: location.origin + location.pathname,
    }).catch(() => {});
  });
  q('#cRotate')?.addEventListener('click', () => run(() => rotateInviteCode(), L('New code ready. The old one no longer works.', 'Nuevo código listo. El anterior ya no sirve.')));
  q('#cfJoin').onsubmit = (ev) => {
    ev.preventDefault();
    const code = q('#cJoin').value.trim();
    if (code.length < 6) { ui.err = L('Enter your partner’s invite code.', 'Escribe el código de invitación de tu pareja.'); redraw(); return; }
    run(() => joinPartner(code), L('You’re in! You now share one budget.', '¡Listo! Ahora comparten un presupuesto.'));
  };
  q('#cLeave')?.addEventListener('click', () => confirmDialog({
    title: L('Leave the shared budget?', '¿Salir del presupuesto compartido?'),
    message: L('You keep a copy of everything on this device and in your own account. Your partner keeps theirs.', 'Conservas una copia de todo en este dispositivo y en tu cuenta. Tu pareja conserva la suya.'),
    confirmLabel: L('Leave', 'Salir'),
    onConfirm: () => run(() => leaveShared(), L('You left the shared budget.', 'Saliste del presupuesto compartido.')),
  }));
  q('#cOut').onclick = () => confirmDialog({
    title: L('Sign out on this device?', '¿Cerrar sesión en este dispositivo?'),
    message: L('Your budget stays on this device. Sign in again any time to keep syncing.', 'Tu presupuesto se queda en este dispositivo. Vuelve a iniciar sesión cuando quieras para seguir sincronizando.'),
    danger: false,
    confirmLabel: L('Sign out', 'Cerrar sesión'),
    onConfirm: () => run(() => signOutCloud()),
  });
  q('#cDel').onclick = () => confirmDialog({
    title: L('Delete your cloud data?', '¿Borrar tus datos en la nube?'),
    message: L('Removes your profile and, if nobody else shares it, your budget from the cloud. The copy on this device stays.', 'Borra tu perfil y, si nadie más lo comparte, tu presupuesto de la nube. La copia de este dispositivo se queda.'),
    confirmLabel: L('Delete cloud data', 'Borrar datos en la nube'),
    onConfirm: () => run(() => deleteCloudData(), L('Your cloud data was deleted.', 'Se borraron tus datos en la nube.')),
  });
}

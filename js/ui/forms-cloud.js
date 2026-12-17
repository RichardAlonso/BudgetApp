/* Settings → Account & sync: sign in with an email code, see sync status, share the budget with a partner */
import { esc, L, lDate } from '../i18n.js';
import {
  Cloud, deleteCloudData, joinPartner, leaveShared, rotateInviteCode, signOutCloud, syncNow,
} from '../sync.js';
import { Store } from '../storage.js';
import { closeModal, confirmDialog } from './modal.js';
import { openAuth } from './auth.js';
import { activityBox, wireActivity } from './cloud-reports.js';

const ui = { busy: false, msg: '', err: '' };

export function cloudStatusText() {
  switch (Cloud.status) {
    case 'connecting': return L('Connecting…', 'Conectando…');
    case 'syncing': return L('Syncing…', 'Sincronizando…');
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
    <p class="mute" style="margin:6px 0 0;font-size:14px">${L('Signed in as {email}', 'Sesión iniciada como {email}', { email: `<b>${esc(Cloud.user.email || '')}</b>` })}</p>

    <h3 class="seth">👫 ${shared ? L('Shared budget', 'Presupuesto compartido') : L('Share with a partner', 'Comparte con tu pareja')}</h3>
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

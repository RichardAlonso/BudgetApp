/* App-style first run and account screens.
   Welcome → (Create account | Sign in | Use without an account)
   Account sheet:
     Create: email, optional username, password → 6-digit code to confirm the email (once) → done
     Sign in: email or username + password → done
       "Forgot password?" → code → new password → done
       "Email me a sign-in code" → code → done (for accounts made before passwords, or a forgotten password)
   Install sheet: how to put the app on this phone or computer.
   One component, used by the welcome screen, setup, Settings and the Home invitation. */
import { CLOUD_ENABLED, LANGUAGES } from '../constants.js';
import { esc, fm, L, setLocale } from '../i18n.js';
import { Store } from '../storage.js';
import {
  Cloud, confirmSignupCode, createAccount, getMyUsername, resendSignupCode, sendResetCode, sendSignInCode,
  setMyUsername, setNewPassword, signInWithPassword, usernameAvailable, verifyResetCode, verifySignInCode,
} from '../sync.js';
import { canOfferInstall, hasPrompt, installKind, promptInstall } from '../install.js';
import { applyLook } from './forms-shared.js';

const RESEND_AFTER = 60;
const MIN_PW = 8;
let hooks = { onSetup: () => {}, onSignedIn: () => {} };
export function registerAuthHooks(h) { hooks = { ...hooks, ...h }; }

let root = null;
let st8 = null;

const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
const validUser = (v) => /^[a-z0-9][a-z0-9_.]{2,19}$/.test(v) && !/\.\./.test(v);
const cleanUser = (v) => (v || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9_.]/g, '').slice(0, 20);

const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
const BACK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';

function mount() {
  if (!root) {
    root = document.createElement('div');
    root.id = 'auth';
    document.body.appendChild(root);
  }
  root.hidden = false;
  document.body.classList.add('noscroll');
  return root;
}

export function closeAuth() {
  if (st8?.timer) clearInterval(st8.timer);
  if (st8?.uTimer) clearTimeout(st8.uTimer);
  st8 = null;
  if (!root) return;
  root.classList.add('leaving');
  const r = root;
  setTimeout(() => { r.hidden = true; r.classList.remove('leaving'); r.innerHTML = ''; }, reduce() ? 0 : 260);
  if (!document.getElementById('ob') || document.getElementById('ob').hidden) document.body.classList.remove('noscroll');
}

export const isAuthOpen = () => !!(root && !root.hidden);

/* ---------- Welcome (first run, cloud enabled, not signed in) ---------- */
export function shouldWelcome() {
  const S = Store.S;
  return CLOUD_ENABLED && !Cloud.user && !S.settings.onboarded && !S.settings.welcomeDone && !(S.settings.obStep > 0);
}

export function showWelcome() {
  const S = Store.S;
  const st = S.settings;
  const r = mount();
  st8 = null;
  const langs = Object.entries(LANGUAGES);
  r.innerHTML = `<div class="wel" role="dialog" aria-modal="true" aria-labelledby="welTitle">
    <div class="wel-ledger" aria-hidden="true"></div>
    <header class="wel-top">
      <span class="wel-mark"><i aria-hidden="true"></i>${L('Budget Planner', 'Planificador')}</span>
      <span class="wel-tools">
        ${canOfferInstall() ? `<button type="button" class="wel-get" id="welGet">📲 ${L('Get the app', 'Instalar app')}</button>` : ''}
        <label class="wel-lang"><span class="sr">${L('Language', 'Idioma')}</span>
          <select id="welLang">${langs.map(([k, v]) => `<option value="${k}"${st.lang === k ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
          <span aria-hidden="true">${esc(LANGUAGES[st.lang]?.code || 'EN')} ▾</span>
        </label>
      </span>
    </header>
    <main class="wel-hero">
      <p class="wel-kicker">${L('Monthly budget, made calm', 'Tu presupuesto mensual, con calma')}</p>
      <h1 id="welTitle">${L('Every paycheck,<br><em>a plan.</em>', 'Cada sueldo,<br><em>un plan.</em>')}</h1>
      <div class="wel-cards" aria-hidden="true">
        <div class="wc wc1"><span>${L('Left to assign', 'Por asignar')}</span><b>${fm(284.5)}</b><i style="--w:72%"></i></div>
        <div class="wc wc2"><span>🏠 ${L('Rent', 'Alquiler')}</span><b>${fm(1200)} <em>✓</em></b></div>
        <div class="wc wc3"><span>☕ ${L('Coffee · by Ana', 'Café · por Ana')}</span><b>${fm(4.5)}</b></div>
      </div>
    </main>
    <footer class="wel-sheet">
      <button class="wbtn primary" data-wel="create">${L('Create free account', 'Crear cuenta gratis')}</button>
      <button class="wbtn quiet" data-wel="signin">${L('Sign in', 'Iniciar sesión')}</button>
      <button class="wel-local" data-wel="local">${L('Use without an account', 'Usar sin cuenta')} <span>· ${L('stays on this device', 'se queda en este dispositivo')}</span></button>
    </footer>
  </div>`;
  r.querySelector('#welLang').onchange = (e) => {
    st.lang = e.target.value;
    setLocale(st);
    applyLook();
    Store.save();
    showWelcome();
  };
  r.querySelector('#welGet')?.addEventListener('click', () => openInstall({ from: 'welcome' }));
  r.querySelectorAll('[data-wel]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.wel;
    if (a === 'local') {
      st.welcomeDone = true;
      Store.save();
      closeAuth();
      hooks.onSetup();
    } else {
      openAuth({ mode: a, from: 'welcome' });
    }
  }));
}

/* ---------- Account sheet ---------- */
const PANES = ['form', 'code', 'newpass', 'done'];

export function openAuth({ mode = 'create', from = 'app' } = {}) {
  if (!CLOUD_ENABLED) return;
  const prev = st8?.kind === 'auth' ? st8 : null;
  if (st8?.timer) clearInterval(st8.timer);
  st8 = {
    kind: 'auth', mode, from, step: 'form', purpose: null,
    email: prev?.email || '', id: prev?.id || prev?.email || '', username: '', pw: '', pw2: '',
    showPw: false, busy: false, sending: false, verifying: false, error: '', note: '', hint: '', focus: null,
    uState: '', resendAt: 0, timer: null, uTimer: null,
  };
  mount();
  drawAuth(true);
}

/* Steps shown in the progress bar for the current path */
function path(s) {
  if (s.mode === 'create') return ['form', 'code', 'done'];
  if (s.purpose === 'recovery') return ['form', 'code', 'newpass', 'done'];
  if (s.purpose === 'magic' || s.purpose === 'signup') return ['form', 'code', 'done'];
  return ['form', 'done'];
}

/* Keep what was typed while the screen redraws */
function capture() {
  const s = st8;
  if (!s || !root || s.kind !== 'auth') return;
  const v = (sel) => root.querySelector(sel)?.value;
  if (v('#asEmail') != null) s.email = v('#asEmail');
  if (v('#asId') != null) s.id = v('#asId');
  if (v('#asUser') != null) s.username = v('#asUser');
  if (v('#asPw') != null) s.pw = v('#asPw');
  if (v('#asNewPw') != null) s.pw2 = v('#asNewPw');
}

function pwField(id, value, autocomplete, label, s, t) {
  return `<label class="as-field" for="${id}"><span class="as-lbl">${label}</span>
    <span class="as-pw"><input id="${id}" class="as-input" type="${s.showPw ? 'text' : 'password'}" autocomplete="${autocomplete}" autocapitalize="none" spellcheck="false" enterkeyhint="go" value="${esc(value)}"${t}>
    <button type="button" class="as-eye" data-eye aria-label="${s.showPw ? L('Hide password', 'Ocultar contraseña') : L('Show password', 'Mostrar contraseña')}" aria-pressed="${s.showPw}"${t}>${s.showPw ? EYE_OFF : EYE}</button></span></label>`;
}

function userMsg(s) {
  const u = cleanUser(s.username);
  if (!u) return L('Optional. Lets you sign in without typing your email.', 'Opcional. Para entrar sin escribir tu correo.');
  if (!validUser(u)) return L('3 to 20 letters, numbers, dots or underscores.', 'De 3 a 20 letras, números, puntos o guiones bajos.');
  return { checking: L('Checking…', 'Comprobando…'), ok: L('✓ @{u} is free', '✓ @{u} está libre', { u }), taken: L('@{u} is taken. Try another.', '@{u} ya está en uso. Prueba otro.') }[s.uState] || '';
}

const pwHintText = (ok) => `${ok ? '✓ ' : ''}${L('At least {n} characters', 'Al menos {n} caracteres', { n: MIN_PW })}`;

function formPane(s, active) {
  const t = active ? '' : ' tabindex="-1"';
  const create = s.mode === 'create';
  const err = `<p class="as-err" role="alert">${s.step === 'form' && s.error ? esc(s.error) : ''}</p>`;
  const hint = s.step === 'form' && s.hint ? `<p class="as-hint-box">${esc(s.hint)}</p>` : '';
  const note = s.step === 'form' && s.note ? `<p class="as-note" role="status">${esc(s.note)}</p>` : '';
  const go = s.busy ? `<span class="spin" aria-hidden="true"></span>${create ? L('Creating…', 'Creando…') : L('Signing in…', 'Entrando…')}` : create ? L('Create account', 'Crear cuenta') : L('Sign in', 'Iniciar sesión');
  const open = `<section class="as-pane" aria-hidden="${!active}"${active ? '' : ' inert'}>`;
  if (create) {
    return `${open}
      <p class="as-kicker">${L('Free account', 'Cuenta gratis')}</p>
      <h1 id="asTitle0">${L('Create your account', 'Crea tu cuenta')}</h1>
      <p class="as-lede">${L('Sign in on any phone or computer and your budget is there.', 'Entra desde cualquier móvil o computadora y tu presupuesto estará ahí.')}</p>
      ${note}
      <form id="asForm" class="as-form" novalidate>
        <label class="as-field" for="asEmail"><span class="as-lbl">${L('Email', 'Correo')}</span>
          <input id="asEmail" class="as-input" type="email" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false" enterkeyhint="next" placeholder="${L('you@example.com', 'tu@correo.com')}" value="${esc(s.email)}"${t}></label>
        <label class="as-field" for="asUser"><span class="as-lbl">${L('Username', 'Usuario')} <i>${L('optional', 'opcional')}</i></span>
          <span class="as-at"><b aria-hidden="true">@</b><input id="asUser" class="as-input" autocomplete="off" autocapitalize="none" spellcheck="false" maxlength="20" enterkeyhint="next" placeholder="${L('yourname', 'tunombre')}" value="${esc(cleanUser(s.username))}"${t}></span>
          <small class="as-small" id="asUserMsg" data-s="${esc(s.uState)}">${esc(userMsg(s))}</small></label>
        ${pwField('asPw', s.pw, 'new-password', L('Password', 'Contraseña'), s, t)}
        <small class="as-small${s.pw.length >= MIN_PW ? ' ok' : ''}" id="asPwHint">${pwHintText(s.pw.length >= MIN_PW)}</small>
        ${err}${hint}
        <button class="wbtn primary as-go" id="asGo"${s.busy ? ' disabled' : ''}${t}>${go}</button>
      </form>
      <p class="as-switch">${L('Already have an account?', '¿Ya tienes cuenta?')} <button type="button" class="as-link" data-mode="signin"${t}>${L('Sign in', 'Inicia sesión')}</button></p>
    </section>`;
  }
  return `${open}
    <p class="as-kicker">${L('Welcome back', 'Hola de nuevo')}</p>
    <h1 id="asTitle0">${L('Sign in', 'Inicia sesión')}</h1>
    ${note || '<div class="as-gap-sm"></div>'}
    <form id="asForm" class="as-form" novalidate>
      <label class="as-field" for="asId"><span class="as-lbl">${L('Email or username', 'Correo o usuario')}</span>
        <input id="asId" class="as-input" type="text" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false" enterkeyhint="next" value="${esc(s.id)}"${t}></label>
      ${pwField('asPw', s.pw, 'current-password', L('Password', 'Contraseña'), s, t)}
      <div class="as-forgot"><button type="button" class="as-link" id="asForgot"${t}>${L('Forgot password?', '¿Olvidaste tu contraseña?')}</button></div>
      ${err}${hint}
      <button class="wbtn primary as-go" id="asGo"${s.busy ? ' disabled' : ''}${t}>${go}</button>
    </form>
    <div class="as-or" aria-hidden="true"><span>${L('or', 'o')}</span></div>
    <button type="button" class="wbtn ghost as-magic" id="asMagic"${s.busy ? ' disabled' : ''}${t}>✉️ ${L('Email me a sign-in code', 'Envíame un código para entrar')}</button>
    <p class="as-switch">${L('New here?', '¿Eres nuevo?')} <button type="button" class="as-link" data-mode="create"${t}>${L('Create an account', 'Crea una cuenta')}</button></p>
  </section>`;
}

function codePane(s, active) {
  const t = active ? '' : ' tabindex="-1"';
  const left = Math.max(0, Math.ceil((s.resendAt - Date.now()) / 1000));
  const p = s.purpose;
  const kicker = p === 'signup' ? L('Confirm your email', 'Confirma tu correo') : p === 'recovery' ? L('Reset password', 'Restablecer contraseña') : L('Check your email', 'Revisa tu correo');
  const title = p === 'signup' ? L('One last step', 'Un último paso') : L('Enter the code', 'Escribe el código');
  const lede = p === 'signup'
    ? L('Enter the 6-digit code we sent to {email}. You only do this once.', 'Escribe el código de 6 dígitos que enviamos a {email}. Solo se hace una vez.', { email: `<b>${esc(s.email)}</b>` })
    : L('Sent to {email}', 'Enviado a {email}', { email: `<b>${esc(s.email)}</b>` });
  const err = s.step === 'code' && s.error;
  const busyText = p === 'recovery' ? L('Checking…', 'Comprobando…') : L('Signing you in…', 'Entrando…');
  return `<section class="as-pane" aria-hidden="${!active}"${active ? '' : ' inert'}>
    <p class="as-kicker">${kicker}</p>
    <h1 id="asTitle1">${title}</h1>
    <p class="as-lede">${lede}</p>
    <div class="otp${s.verifying ? ' busy' : ''}${err ? ' bad' : ''}">
      <input id="asCode" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="6" aria-label="${L('6-digit code', 'Código de 6 dígitos')}"${s.verifying ? ' readonly' : ''}${t}>
      <div class="otp-boxes" aria-hidden="true">${[0, 1, 2, 3, 4, 5].map((i) => `<span data-b="${i}"></span>`).join('')}</div>
    </div>
    <p class="as-err" role="alert">${err ? esc(s.error) : ''}</p>
    <p class="as-status" role="status">${s.verifying ? `<span class="spin" aria-hidden="true"></span>${busyText}` : s.sending ? L('Sending a new code…', 'Enviando un código nuevo…') : L('The code arrives in a few seconds. Check spam if it doesn’t.', 'El código llega en unos segundos. Revisa el spam si no aparece.')}</p>
    <div class="as-row">
      <button type="button" class="as-link" id="asResend"${left || s.sending ? ' disabled' : ''}${t}>${left ? L('Resend in {n}s', 'Reenviar en {n}s', { n: left }) : L('Resend code', 'Reenviar código')}</button>
      <button type="button" class="as-link" id="asChange"${t}>${L('Change email', 'Cambiar correo')}</button>
    </div>
  </section>`;
}

function newPwPane(s, active) {
  const t = active ? '' : ' tabindex="-1"';
  const ok = s.pw2.length >= MIN_PW;
  return `<section class="as-pane" aria-hidden="${!active}"${active ? '' : ' inert'}>
    <p class="as-kicker">${L('Almost done', 'Casi listo')}</p>
    <h1 id="asTitle2">${L('Choose a new password', 'Elige una contraseña nueva')}</h1>
    <p class="as-lede">${L('You’re signed in. Save a new password to use next time.', 'Ya entraste. Guarda una contraseña nueva para la próxima vez.')}</p>
    <form id="asNewForm" class="as-form" novalidate>
      <input type="email" autocomplete="username" value="${esc(s.email)}" hidden readonly>
      ${pwField('asNewPw', s.pw2, 'new-password', L('New password', 'Contraseña nueva'), s, t)}
      <small class="as-small${ok ? ' ok' : ''}" id="asNewHint">${pwHintText(ok)}</small>
      <p class="as-err" role="alert">${s.step === 'newpass' && s.error ? esc(s.error) : ''}</p>
      <button class="wbtn primary as-go" id="asSavePw"${s.busy ? ' disabled' : ''}${t}>${s.busy ? `<span class="spin" aria-hidden="true"></span>${L('Saving…', 'Guardando…')}` : L('Save password', 'Guardar contraseña')}</button>
    </form>
  </section>`;
}

function donePane(s, active) {
  return `<section class="as-pane as-done" aria-hidden="${!active}"${active ? '' : ' inert'}>
    <div class="as-check" aria-hidden="true"><svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg></div>
    <h1 id="asTitle3">${esc(s.doneTitle || '')}</h1>
    <p class="as-lede">${esc(s.doneNote || '')}</p>
  </section>`;
}

function drawAuth(first = false) {
  const s = st8;
  if (!s || !root || s.kind !== 'auth') return;
  capture();
  const typed = root.querySelector('#asCode')?.value || ''; // keep digits typed while the screen updates
  const idx = PANES.indexOf(s.step);
  const steps = path(s);
  const at = steps.indexOf(s.step);
  const noBack = s.step === 'done' || s.step === 'newpass';
  root.innerHTML = `<div class="as${first ? ' entering' : ''}" role="dialog" aria-modal="true" aria-labelledby="asTitle${idx}">
    <header class="as-top">
      <button type="button" class="as-back" id="asBack" aria-label="${L('Back', 'Atrás')}"${noBack ? ' hidden' : ''}>${BACK}</button>
      <div class="as-steps" aria-hidden="true">${steps.map((_, i) => `<i class="${i <= at ? 'on' : ''}"></i>`).join('')}</div>
      <span class="as-gap"></span>
    </header>
    <div class="as-track" style="--i:${idx}">
      ${formPane(s, idx === 0)}${codePane(s, idx === 1)}${newPwPane(s, idx === 2)}${donePane(s, idx === 3)}
    </div>
  </div>`;
  if (typed && s.step === 'code' && !s.error) root.querySelector('#asCode').value = typed;
  wireAuth();
}

function wireAuth() {
  const s = st8;
  const r = root;
  const q = (x) => r.querySelector(x);
  q('#asBack').onclick = () => {
    if (s.step === 'code') { toForm(); return; }
    if (s.from === 'welcome') showWelcome();
    else if (s.from === 'setup') { closeAuth(); hooks.onSetup(); }
    else closeAuth();
  };
  r.onkeydown = (e) => { if (e.key === 'Escape' && s.step !== 'done' && s.step !== 'newpass') q('#asBack').click(); };

  r.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => {
    capture();
    if (b.dataset.mode === 'signin' && validEmail(s.email.trim())) s.id = s.email.trim();
    if (b.dataset.mode === 'create' && validEmail(s.id.trim())) s.email = s.id.trim();
    s.mode = b.dataset.mode;
    s.error = ''; s.hint = ''; s.note = ''; s.pw = ''; s.focus = null;
    drawAuth();
  }));
  r.querySelectorAll('[data-eye]').forEach((b) => (b.onclick = () => {
    s.showPw = !s.showPw;
    r.querySelectorAll('#asPw, #asNewPw').forEach((i) => (i.type = s.showPw ? 'text' : 'password'));
    r.querySelectorAll('[data-eye]').forEach((x) => {
      x.innerHTML = s.showPw ? EYE_OFF : EYE;
      x.setAttribute('aria-pressed', String(s.showPw));
      x.setAttribute('aria-label', s.showPw ? L('Hide password', 'Ocultar contraseña') : L('Show password', 'Mostrar contraseña'));
    });
    b.previousElementSibling?.focus();
  }));

  const pwHint = (input, hint) => {
    if (!input || !hint) return;
    input.addEventListener('input', () => {
      const ok = input.value.length >= MIN_PW;
      hint.classList.toggle('ok', ok);
      hint.textContent = pwHintText(ok);
    });
  };
  pwHint(q('#asPw'), q('#asPwHint'));
  pwHint(q('#asNewPw'), q('#asNewHint'));

  const user = q('#asUser');
  if (user) {
    user.oninput = () => {
      const c = cleanUser(user.value);
      if (c !== user.value) user.value = c;
      s.username = c;
      s.uState = validUser(c) ? 'checking' : '';
      paintUser();
      clearTimeout(s.uTimer);
      if (!validUser(c)) return;
      s.uTimer = setTimeout(async () => {
        try {
          const free = await usernameAvailable(c);
          if (st8 !== s || s.username !== c) return;
          s.uState = free ? 'ok' : 'taken';
        } catch { if (st8 === s) s.uState = ''; }
        paintUser();
      }, 450);
    };
  }

  q('#asForm').onsubmit = (e) => { e.preventDefault(); capture(); if (s.mode === 'create') submitCreate(); else submitSignIn(); };
  q('#asForgot')?.addEventListener('click', () => { capture(); startEmailed('recovery'); });
  q('#asMagic')?.addEventListener('click', () => { capture(); startEmailed('magic'); });
  q('#asNewForm').onsubmit = (e) => { e.preventDefault(); capture(); submitNewPassword(); };

  const code = q('#asCode');
  const paint = () => {
    const v = code.value;
    r.querySelectorAll('[data-b]').forEach((b, i) => {
      b.textContent = v[i] || '';
      b.classList.toggle('on', i === Math.min(v.length, 5) && document.activeElement === code);
      b.classList.toggle('filled', !!v[i]);
    });
  };
  code.oninput = () => {
    const clean = code.value.replace(/\D/g, '').slice(0, 6);
    if (clean !== code.value) code.value = clean;
    if (s.error) { s.error = ''; r.querySelector('.otp').classList.remove('bad'); r.querySelectorAll('.as-err').forEach((x) => (x.textContent = '')); }
    paint();
    if (clean.length === 6) verify(clean);
  };
  code.onfocus = paint;
  code.onblur = paint;
  r.querySelector('.otp').onclick = () => code.focus();
  q('#asResend').onclick = () => send();
  q('#asChange').onclick = () => toForm();
  paint();
  focusStep();
}

function paintUser() {
  const s = st8;
  const m = root?.querySelector('#asUserMsg');
  if (!s || !m) return;
  m.dataset.s = s.uState;
  m.textContent = userMsg(s);
}

function toForm() {
  const s = st8;
  s.step = 'form';
  s.purpose = null;
  s.error = '';
  s.verifying = false;
  s.focus = null;
  drawAuth();
}

function focusStep() {
  const s = st8;
  if (!s || !root || s.kind !== 'auth') return;
  let el = null;
  if (s.step === 'form') {
    const ids = s.mode === 'create' ? ['#asEmail', '#asPw'] : ['#asId', '#asPw'];
    el = (s.focus && root.querySelector(s.focus)) || ids.map((i) => root.querySelector(i)).find((x) => x && !x.value) || root.querySelector(ids[0]);
  } else if (s.step === 'code') el = root.querySelector('#asCode');
  else if (s.step === 'newpass') el = root.querySelector('#asNewPw');
  if (el) setTimeout(() => el.focus({ preventScroll: true }), reduce() ? 0 : 280);
}

function shake(sel) {
  const el = root?.querySelector(sel);
  if (!el || reduce()) return;
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
}

function fail(msg, focus, hint = '') {
  const s = st8;
  if (!s) return;
  s.busy = false;
  s.error = msg;
  s.hint = hint;
  s.focus = focus;
  drawAuth();
  if (focus) shake(focus);
}

/* Plain-language messages for what Supabase sends back */
function explain(err) {
  const msg = (err && err.message) || '';
  const code = (err && err.code) || '';
  if (!navigator.onLine || /network|fetch|load failed|Failed to/i.test(msg)) return L('You seem to be offline. Connect to the internet and try again.', 'Parece que no tienes conexión. Conéctate e inténtalo de nuevo.');
  if (/too many tries/i.test(msg)) return L('Too many tries. Wait a few minutes, or sign in with your email.', 'Demasiados intentos. Espera unos minutos o entra con tu correo.');
  if (code === 'over_email_send_rate_limit' || /rate|seconds|too many/i.test(msg)) return L('Please wait a minute and try again.', 'Espera un minuto e inténtalo de nuevo.');
  if (code === 'weak_password' || /password.*(least|short|weak|characters)/i.test(msg)) return L('Use at least {n} characters for your password.', 'Usa al menos {n} caracteres en tu contraseña.', { n: MIN_PW });
  if (code === 'same_password' || /different from the old/i.test(msg)) return L('Choose a password you haven’t used here before.', 'Elige una contraseña que no hayas usado aquí.');
  if (code === 'otp_expired' || /expired|invalid.*(otp|token)|token/i.test(msg)) return L('That code didn’t work. Use the newest email, or resend.', 'Ese código no funcionó. Usa el correo más reciente o reenvíalo.');
  return msg || L('Something went wrong. Try again.', 'Algo salió mal. Inténtalo de nuevo.');
}

const TAKEN = () => L('That username is taken. Try another, or leave it empty.', 'Ese usuario ya está en uso. Prueba otro o déjalo vacío.');
const SHORT_PW = () => L('Use at least {n} characters for your password.', 'Usa al menos {n} caracteres en tu contraseña.', { n: MIN_PW });
const CODE_HINT = () => L('Made your account with an email code before? Tap “Email me a sign-in code”, then set a password in Settings.', '¿Creaste tu cuenta con un código por correo? Toca “Envíame un código para entrar” y luego elige una contraseña en Ajustes.');

function toSignIn(s, email) {
  s.busy = false;
  s.mode = 'signin';
  s.id = email;
  s.pw = '';
  s.error = '';
  s.note = L('You already have an account with this email. Sign in below.', 'Ya tienes una cuenta con este correo. Inicia sesión abajo.');
  s.hint = CODE_HINT();
  s.focus = '#asPw';
  drawAuth();
}

async function submitCreate() {
  const s = st8;
  const email = s.email.trim().toLowerCase();
  const u = cleanUser(s.username);
  if (!validEmail(email)) return fail(L('That doesn’t look like an email address.', 'Eso no parece un correo.'), '#asEmail');
  if (u && !validUser(u)) return fail(L('Usernames are 3 to 20 letters, numbers, dots or underscores.', 'El usuario debe tener de 3 a 20 letras, números, puntos o guiones bajos.'), '#asUser');
  if (u && s.uState === 'taken') return fail(TAKEN(), '#asUser');
  if (s.pw.length < MIN_PW) return fail(SHORT_PW(), '#asPw');
  s.email = email;
  s.busy = true; s.error = ''; s.hint = ''; s.note = '';
  drawAuth();
  try {
    if (u) {
      const free = await usernameAvailable(u).catch(() => true);
      if (st8 !== s) return;
      if (!free) { s.uState = 'taken'; return fail(TAKEN(), '#asUser'); }
    }
    const res = await createAccount(email, s.pw, u);
    if (st8 !== s) return;
    s.busy = false;
    if (res.exists) return toSignIn(s, email);
    if (!res.needsCode) return finish({ created: true });
    s.purpose = 'signup';
    s.step = 'code';
    s.pw = '';
    startCountdown();
    drawAuth();
  } catch (err) {
    if (st8 !== s) return;
    if (/already registered|already exists/i.test(err?.message || '')) return toSignIn(s, email);
    fail(explain(err), /password/i.test(err?.message || '') ? '#asPw' : null);
  }
}

async function submitSignIn() {
  const s = st8;
  const id = s.id.trim();
  if (!id) return fail(L('Enter your email or username.', 'Escribe tu correo o usuario.'), '#asId');
  if (/@/.test(id) && !validEmail(id.toLowerCase())) return fail(L('That doesn’t look like an email address.', 'Eso no parece un correo.'), '#asId');
  if (!s.pw) return fail(L('Enter your password.', 'Escribe tu contraseña.'), '#asPw');
  s.busy = true; s.error = ''; s.hint = ''; s.note = '';
  drawAuth();
  try {
    await signInWithPassword(id, s.pw);
    if (st8 !== s) return;
    s.pw = '';
    finish({});
  } catch (err) {
    if (st8 !== s) return;
    const msg = err?.message || '';
    if (err?.code === 'email_not_confirmed' || /not confirmed/i.test(msg)) {
      if (!validEmail(id.toLowerCase())) return fail(L('Confirm your email first: sign in with your email address to get a new code.', 'Primero confirma tu correo: entra con tu dirección de correo para recibir un código nuevo.'), '#asId');
      s.email = id.toLowerCase();
      s.busy = false;
      s.purpose = 'signup';
      s.step = 'code';
      s.pw = '';
      await send();
      return;
    }
    if (err?.code === 'invalid_credentials' || /invalid login|credentials/i.test(msg)) {
      return fail(/@/.test(id) ? L('Wrong email or password.', 'Correo o contraseña incorrectos.') : L('Wrong username or password.', 'Usuario o contraseña incorrectos.'), '#asPw', CODE_HINT());
    }
    fail(explain(err), null);
  }
}

/* Forgot password / Email me a code: both need the email address */
async function startEmailed(purpose) {
  const s = st8;
  const id = s.id.trim().toLowerCase();
  if (!validEmail(id)) {
    return fail(id && !/@/.test(id) ? L('Type your account email (not your username) above first.', 'Primero escribe arriba el correo de tu cuenta (no tu usuario).') : L('Type your account email above first.', 'Primero escribe arriba el correo de tu cuenta.'), '#asId');
  }
  s.email = id;
  s.purpose = purpose;
  s.error = ''; s.hint = ''; s.note = '';
  s.step = 'code'; // move on right away: the email is on its way
  await send();
}

async function send() {
  const s = st8;
  s.sending = true;
  s.error = '';
  drawAuth();
  try {
    if (s.purpose === 'recovery') await sendResetCode(s.email);
    else if (s.purpose === 'signup') await resendSignupCode(s.email);
    else await sendSignInCode(s.email);
    if (st8 !== s) return;
    s.sending = false;
    startCountdown();
    drawAuth();
  } catch (err) {
    if (st8 !== s) return;
    s.sending = false;
    s.error = explain(err);
    drawAuth();
  }
}

function startCountdown() {
  const s = st8;
  s.resendAt = Date.now() + RESEND_AFTER * 1000;
  clearInterval(s.timer);
  s.timer = setInterval(() => {
    if (st8 !== s) { clearInterval(s.timer); return; }
    const b = root?.querySelector('#asResend');
    const left = Math.max(0, Math.ceil((s.resendAt - Date.now()) / 1000));
    if (b) { b.disabled = left > 0; b.textContent = left ? L('Resend in {n}s', 'Reenviar en {n}s', { n: left }) : L('Resend code', 'Reenviar código'); }
    if (!left) clearInterval(s.timer);
  }, 1000);
}

async function verify(code) {
  const s = st8;
  if (s.verifying) return;
  s.verifying = true;
  s.error = '';
  root.querySelector('.otp')?.classList.add('busy');
  const status = root.querySelector('.as-status');
  if (status) status.innerHTML = `<span class="spin" aria-hidden="true"></span>${s.purpose === 'recovery' ? L('Checking…', 'Comprobando…') : L('Signing you in…', 'Entrando…')}`;
  root.querySelector('#asCode')?.setAttribute('readonly', '');
  try {
    if (s.purpose === 'signup') await confirmSignupCode(s.email, code);
    else if (s.purpose === 'recovery') await verifyResetCode(s.email, code);
    else await verifySignInCode(s.email, code);
    if (st8 !== s) return;
    s.verifying = false;
    if (s.purpose === 'recovery') {
      s.step = 'newpass';
      s.pw2 = '';
      drawAuth();
      return;
    }
    finish({ created: s.purpose === 'signup' });
  } catch (err) {
    if (st8 !== s) return;
    s.verifying = false;
    s.error = explain(err);
    drawAuth();
    shake('.otp');
    const c = root.querySelector('#asCode');
    if (c) { c.value = ''; c.focus(); }
  }
}

async function submitNewPassword() {
  const s = st8;
  if (s.pw2.length < MIN_PW) return fail(SHORT_PW(), '#asNewPw');
  s.busy = true; s.error = '';
  drawAuth();
  try {
    await setNewPassword(s.pw2);
    if (st8 !== s) return;
    s.busy = false;
    s.pw2 = '';
    finish({ passwordSaved: true });
  } catch (err) {
    if (st8 !== s) return;
    fail(explain(err), '#asNewPw');
  }
}

function finish({ created = false, passwordSaved = false }) {
  const s = st8;
  const st = Store.S.settings;
  const returning = st.onboarded;
  st.welcomeDone = true;
  Store.save();
  // The server keeps the username picked at sign-up; if someone took it meanwhile, try once more quietly
  const wanted = cleanUser(s.username);
  if (created && validUser(wanted)) getMyUsername().then((u) => (u ? null : setMyUsername(wanted))).catch(() => {});
  s.busy = false;
  s.step = 'done';
  s.doneTitle = passwordSaved
    ? L('Password saved', 'Contraseña guardada')
    : returning && st.name ? L('Welcome back, {name}', 'Hola de nuevo, {name}', { name: st.name })
      : created ? L('Account created', 'Cuenta creada') : L('You’re in', 'Ya entraste');
  s.doneNote = returning
    ? L('Your budget is synced on this device.', 'Tu presupuesto está sincronizado en este dispositivo.')
    : L('Now a few quick choices to set up your budget.', 'Ahora unas elecciones rápidas para preparar tu presupuesto.');
  drawAuth();
  setTimeout(() => {
    if (st8 !== s) return;
    closeAuth();
    if (!Store.S.settings.onboarded) hooks.onSetup();
    hooks.onSignedIn({ returning });
  }, reduce() ? 500 : 1300);
}

/* ---------- Install sheet: put the app on this phone or computer ---------- */
const SHARE_ICON = '<svg class="ig" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7.5 7.5L12 3l4.5 4.5"/><path d="M6 11H5v10h14V11h-1"/></svg>';
const ADD_ICON = '<svg class="ig" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/></svg>';
const DOTS_ICON = '<svg class="ig" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg>';

function installSteps(kind) {
  const b = (x) => `<b>${x}</b>`;
  switch (kind) {
    case 'ios': return [
      L('Tap {share} at the bottom of Safari (on iPad: top right).', 'Toca {share} abajo en Safari (en iPad: arriba a la derecha).', { share: `${SHARE_ICON} ${b(L('Share', 'Compartir'))}` }),
      L('Scroll down and tap {add}.', 'Baja y toca {add}.', { add: `${ADD_ICON} ${b(L('Add to Home Screen', 'Añadir a pantalla de inicio'))}` }),
      L('Tap {add}. Budget appears on your home screen.', 'Toca {add}. Budget aparecerá en tu pantalla de inicio.', { add: b(L('Add', 'Añadir')) }),
    ];
    case 'ios-other': return [
      L('Tap {share} in the address bar.', 'Toca {share} en la barra de direcciones.', { share: `${SHARE_ICON} ${b(L('Share', 'Compartir'))}` }),
      L('Tap {add}. (Not there? Open this page in Safari.)', 'Toca {add}. (¿No aparece? Abre esta página en Safari).', { add: `${ADD_ICON} ${b(L('Add to Home Screen', 'Añadir a pantalla de inicio'))}` }),
      L('Tap {add}.', 'Toca {add}.', { add: b(L('Add', 'Añadir')) }),
    ];
    case 'android': return [
      L('Open the browser menu {menu}.', 'Abre el menú del navegador {menu}.', { menu: DOTS_ICON }),
      L('Tap {a} or {b}.', 'Toca {a} o {b}.', { a: b(L('Install app', 'Instalar app')), b: b(L('Add to Home screen', 'Añadir a pantalla de inicio')) }),
      L('Confirm. Budget appears with your other apps.', 'Confirma. Budget aparecerá junto a tus otras apps.'),
    ];
    case 'mac-safari': return [
      L('In the menu bar, open {file}.', 'En la barra de menús, abre {file}.', { file: b(L('File', 'Archivo')) }),
      L('Choose {dock}.', 'Elige {dock}.', { dock: b(L('Add to Dock…', 'Añadir al Dock…')) }),
      L('Click {add}. Budget opens from the Dock like any app.', 'Haz clic en {add}. Budget se abrirá desde el Dock como cualquier app.', { add: b(L('Add', 'Añadir')) }),
    ];
    case 'inapp': return [
      L('This page is open inside another app, which can’t install it.', 'Esta página está abierta dentro de otra app, que no puede instalarla.'),
      L('Tap the menu {menu} and choose {open}.', 'Toca el menú {menu} y elige {open}.', { menu: DOTS_ICON, open: b(L('Open in browser', 'Abrir en el navegador')) }),
      L('Then come back here and tap “Get the app”.', 'Luego vuelve aquí y toca “Instalar app”.'),
    ];
    default: return [
      L('Look for the install icon at the right end of the address bar.', 'Busca el icono de instalar al final de la barra de direcciones.'),
      L('Or open the browser menu {menu} → {a}.', 'O abre el menú del navegador {menu} → {a}.', { menu: DOTS_ICON, a: b(L('Install Budget Planner', 'Instalar Budget Planner')) }),
      L('Budget gets its own window and icon.', 'Budget tendrá su propia ventana e icono.'),
    ];
  }
}

export function openInstall({ from = 'app' } = {}) {
  if (st8?.timer) clearInterval(st8.timer);
  st8 = { kind: 'install', from };
  mount();
  const kind = installKind();
  const one = kind === 'prompt' && hasPrompt();
  const phone = ['ios', 'ios-other', 'android'].includes(kind);
  root.innerHTML = `<div class="as entering" role="dialog" aria-modal="true" aria-labelledby="inTitle">
    <header class="as-top">
      <button type="button" class="as-back" id="inBack" aria-label="${L('Back', 'Atrás')}">${BACK}</button>
      <span></span><span class="as-gap"></span>
    </header>
    <div class="as-track" style="--i:0"><section class="as-pane in-pane">
      <div class="in-icon" aria-hidden="true"><img src="icons/icon-192.png" alt="" width="72" height="72"></div>
      <p class="as-kicker">${L('Free · no app store needed', 'Gratis · sin tienda de apps')}</p>
      <h1 id="inTitle">${phone ? L('Put Budget on your phone', 'Pon Budget en tu móvil') : L('Install Budget', 'Instala Budget')}</h1>
      <ul class="in-perks">
        <li>📲 ${L('Its own icon on your home screen', 'Su propio icono en tu pantalla de inicio')}</li>
        <li>⛶ ${L('Opens full screen, like any app', 'Se abre a pantalla completa, como cualquier app')}</li>
        <li>✈️ ${L('Works offline', 'Funciona sin conexión')}</li>
      </ul>
      ${kind === 'installed'
        ? `<p class="as-note">✓ ${L('Already installed. You’re using the app.', 'Ya está instalada. Estás usando la app.')}</p>`
        : one
          ? `<button type="button" class="wbtn primary as-go" id="inGo">${L('Install now', 'Instalar ahora')}</button>`
          : `<ol class="in-steps">${installSteps(kind).map((x) => `<li><span>${x}</span></li>`).join('')}</ol>`}
      <p class="as-small in-foot">${kind === 'ios' || kind === 'ios-other'
        ? (Cloud.user
          ? L('On iPhone the installed app starts fresh: sign in there and your budget comes right back.', 'En iPhone la app instalada empieza vacía: inicia sesión allí y tu presupuesto vuelve al momento.')
          : L('On iPhone the installed app starts fresh. Create an account first (or save a backup file) so you can bring your budget along.', 'En iPhone la app instalada empieza vacía. Crea una cuenta antes (o guarda una copia) para llevar tu presupuesto contigo.'))
        : L('Your budget comes along: same data, now in its own window.', 'Tu presupuesto viene contigo: los mismos datos, ahora en su propia ventana.')}</p>
    </section></div>
  </div>`;
  const back = () => (from === 'welcome' ? showWelcome() : closeAuth());
  root.querySelector('#inBack').onclick = back;
  root.onkeydown = (e) => { if (e.key === 'Escape') back(); };
  root.querySelector('#inGo')?.addEventListener('click', async () => {
    const r = await promptInstall();
    if (r === 'accepted') { Store.toast(L('Installed. Find Budget on your home screen.', 'Instalada. Busca Budget en tu pantalla de inicio.')); back(); }
    else if (r === 'unavailable') openInstall({ from });
  });
  setTimeout(() => root?.querySelector('#inGo, #inBack')?.focus({ preventScroll: true }), reduce() ? 0 : 280);
}

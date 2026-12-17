/* App-style first run and account screens.
   Welcome → (Create account | Sign in | Use without an account)
   Account sheet: email → 6-digit code (auto-fills from the email on phones, signs in by itself) → done.
   One component, used by the welcome screen, setup, Settings and the Home invitation. */
import { CLOUD_ENABLED, LANGUAGES } from '../constants.js';
import { esc, fm, L, setLocale } from '../i18n.js';
import { Store } from '../storage.js';
import { Cloud, sendSignInCode, verifySignInCode } from '../sync.js';
import { applyLook } from './forms-shared.js';

const RESEND_AFTER = 60;
let hooks = { onSetup: () => {}, onSignedIn: () => {} };
export function registerAuthHooks(h) { hooks = { ...hooks, ...h }; }

let root = null;
let st8 = null; // { mode, from, step, email, sending, verifying, error, resendAt, timer }

const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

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
  const langs = Object.entries(LANGUAGES);
  r.innerHTML = `<div class="wel" role="dialog" aria-modal="true" aria-labelledby="welTitle">
    <div class="wel-ledger" aria-hidden="true"></div>
    <header class="wel-top">
      <span class="wel-mark"><i aria-hidden="true"></i>${L('Budget Planner', 'Planificador')}</span>
      <label class="wel-lang"><span class="sr">${L('Language', 'Idioma')}</span>
        <select id="welLang">${langs.map(([k, v]) => `<option value="${k}"${st.lang === k ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</select>
        <span aria-hidden="true">${esc(LANGUAGES[st.lang]?.code || 'EN')} ▾</span>
      </label>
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
      <button class="wbtn quiet" data-wel="signin">${L('I already have an account', 'Ya tengo una cuenta')}</button>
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
export function openAuth({ mode = 'create', from = 'app' } = {}) {
  if (!CLOUD_ENABLED) return;
  if (st8?.timer) clearInterval(st8.timer);
  st8 = { mode, from, step: 'email', email: st8?.email || '', sending: false, verifying: false, error: '', resendAt: 0, timer: null };
  mount();
  drawAuth(true);
}

function drawAuth(first = false) {
  const s = st8;
  if (!s || !root) return;
  const create = s.mode === 'create';
  const idx = { email: 0, code: 1, done: 2 }[s.step];
  const left = Math.max(0, Math.ceil((s.resendAt - Date.now()) / 1000));
  const typed = root.querySelector('#asCode')?.value || ''; // keep digits typed while the screen updates
  root.innerHTML = `<div class="as${first ? ' entering' : ''}" role="dialog" aria-modal="true" aria-labelledby="asTitle${idx}">
    <header class="as-top">
      <button class="as-back" id="asBack" aria-label="${L('Back', 'Atrás')}">${s.step === 'done' ? '' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>'}</button>
      <div class="as-steps" aria-hidden="true"><i class="${idx >= 0 ? 'on' : ''}"></i><i class="${idx >= 1 ? 'on' : ''}"></i><i class="${idx >= 2 ? 'on' : ''}"></i></div>
      <span class="as-gap"></span>
    </header>
    <div class="as-track" style="--i:${idx}">
      <section class="as-pane" aria-hidden="${idx !== 0}">
        <p class="as-kicker">${create ? L('Free account', 'Cuenta gratis') : L('Welcome back', 'Hola de nuevo')}</p>
        <h1 id="asTitle0">${create ? L('What’s your email?', '¿Cuál es tu correo?') : L('Sign in with your email', 'Entra con tu correo')}</h1>
        <p class="as-lede">${L('We’ll send you a 6-digit code. No password to remember.', 'Te enviaremos un código de 6 dígitos. Sin contraseñas que recordar.')}</p>
        <form id="asEmailForm" novalidate>
          <input id="asEmail" class="as-input" type="email" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" enterkeyhint="go" placeholder="${L('you@example.com', 'tu@correo.com')}" value="${esc(s.email)}" aria-label="${L('Your email', 'Tu correo')}"${idx !== 0 ? ' tabindex="-1"' : ''}>
          <p class="as-err" role="alert">${idx === 0 && s.error ? esc(s.error) : ''}</p>
          <button class="wbtn primary as-go" id="asSend"${s.sending ? ' disabled' : ''}${idx !== 0 ? ' tabindex="-1"' : ''}>${s.sending ? `<span class="spin" aria-hidden="true"></span>${L('Sending…', 'Enviando…')}` : L('Continue', 'Continuar')}</button>
        </form>
        <ul class="as-perks">
          <li>📱💻 ${L('Your budget on every device', 'Tu presupuesto en todos tus dispositivos')}</li>
          <li>👫 ${L('Share it with a partner', 'Compártelo con tu pareja')}</li>
          <li>🔒 ${L('Private: only you, and who you invite, can see it', 'Privado: solo tú, y quien invites, puede verlo')}</li>
        </ul>
      </section>
      <section class="as-pane" aria-hidden="${idx !== 1}">
        <p class="as-kicker">${L('Check your email', 'Revisa tu correo')}</p>
        <h1 id="asTitle1">${L('Enter the code', 'Escribe el código')}</h1>
        <p class="as-lede">${L('Sent to {email}', 'Enviado a {email}', { email: `<b>${esc(s.email)}</b>` })}</p>
        <div class="otp${s.verifying ? ' busy' : ''}${idx === 1 && s.error ? ' bad' : ''}">
          <input id="asCode" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*" maxlength="6" aria-label="${L('6-digit code', 'Código de 6 dígitos')}"${s.verifying ? ' readonly' : ''}${idx !== 1 ? ' tabindex="-1"' : ''}>
          <div class="otp-boxes" aria-hidden="true">${[0, 1, 2, 3, 4, 5].map((i) => `<span data-b="${i}"></span>`).join('')}</div>
        </div>
        <p class="as-err" role="alert">${idx === 1 && s.error ? esc(s.error) : ''}</p>
        <p class="as-status" role="status">${s.verifying ? `<span class="spin" aria-hidden="true"></span>${L('Signing you in…', 'Entrando…')}` : s.sending ? L('Sending a new code…', 'Enviando un código nuevo…') : L('The code arrives in a few seconds. Check spam if it doesn’t.', 'El código llega en unos segundos. Revisa el spam si no aparece.')}</p>
        <div class="as-row">
          <button class="as-link" id="asResend"${left || s.sending ? ' disabled' : ''}${idx !== 1 ? ' tabindex="-1"' : ''}>${left ? L('Resend in {n}s', 'Reenviar en {n}s', { n: left }) : L('Resend code', 'Reenviar código')}</button>
          <button class="as-link" id="asChange"${idx !== 1 ? ' tabindex="-1"' : ''}>${L('Change email', 'Cambiar correo')}</button>
        </div>
      </section>
      <section class="as-pane as-done" aria-hidden="${idx !== 2}">
        <div class="as-check" aria-hidden="true"><svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg></div>
        <h1 id="asTitle2">${s.welcomeName ? L('Welcome back, {name}', 'Hola de nuevo, {name}', { name: esc(s.welcomeName) }) : create ? L('Account created', 'Cuenta creada') : L('You’re in', 'Ya entraste')}</h1>
        <p class="as-lede">${s.doneNote || ''}</p>
      </section>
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
    if (s.step === 'code') { s.step = 'email'; s.error = ''; drawAuth(); focusStep(); return; }
    if (s.from === 'welcome') showWelcome();
    else if (s.from === 'setup') { closeAuth(); hooks.onSetup(); }
    else closeAuth();
  };
  r.onkeydown = (e) => { if (e.key === 'Escape' && s.step !== 'done') q('#asBack').click(); };

  q('#asEmailForm').onsubmit = (e) => {
    e.preventDefault();
    const email = q('#asEmail').value.trim().toLowerCase();
    if (!validEmail(email)) { s.error = L('That doesn’t look like an email address.', 'Eso no parece un correo.'); drawAuth(); shake('#asEmail'); focusStep(); return; }
    s.email = email;
    send(true);
  };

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
    if (s.error) { s.error = ''; r.querySelector('.otp').classList.remove('bad'); r.querySelectorAll('.as-err').forEach((e) => (e.textContent = '')); }
    paint();
    if (clean.length === 6) verify(clean);
  };
  code.onfocus = paint;
  code.onblur = paint;
  r.querySelector('.otp').onclick = () => code.focus();
  q('#asResend').onclick = () => send(false);
  q('#asChange').onclick = () => { s.step = 'email'; s.error = ''; drawAuth(); focusStep(); };
  paint();
  focusStep();
}

function focusStep() {
  const s = st8;
  if (!s || !root) return;
  const el = s.step === 'email' ? root.querySelector('#asEmail') : s.step === 'code' ? root.querySelector('#asCode') : null;
  if (el) setTimeout(() => el.focus({ preventScroll: true }), reduce() ? 0 : 280);
}

function shake(sel) {
  const el = root?.querySelector(sel);
  if (!el || reduce()) return;
  el.classList.remove('shake');
  void el.offsetWidth;
  el.classList.add('shake');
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

async function send(advance) {
  const s = st8;
  s.sending = true;
  s.error = '';
  if (advance) s.step = 'code'; // move on right away: the email is on its way
  drawAuth();
  try {
    await sendSignInCode(s.email);
    if (st8 !== s) return;
    s.sending = false;
    startCountdown();
    drawAuth();
  } catch (err) {
    if (st8 !== s) return;
    s.sending = false;
    const msg = (err && err.message) || '';
    s.error = /rate|seconds|too many/i.test(msg)
      ? L('Please wait a minute before asking for another code.', 'Espera un minuto antes de pedir otro código.')
      : /network|fetch|load/i.test(msg) || !navigator.onLine
        ? L('You seem to be offline. Connect to the internet and try again.', 'Parece que no tienes conexión. Conéctate e inténtalo de nuevo.')
        : msg || L('We couldn’t send the code. Try again.', 'No pudimos enviar el código. Inténtalo de nuevo.');
    if (advance) s.step = 'email';
    drawAuth();
  }
}

async function verify(code) {
  const s = st8;
  if (s.verifying) return;
  s.verifying = true;
  s.error = '';
  root.querySelector('.otp')?.classList.add('busy');
  const status = root.querySelector('.as-status');
  if (status) status.innerHTML = `<span class="spin" aria-hidden="true"></span>${L('Signing you in…', 'Entrando…')}`;
  root.querySelector('#asCode')?.setAttribute('readonly', '');
  try {
    await verifySignInCode(s.email, code);
    if (st8 !== s) return;
    const st = Store.S.settings;
    const returning = st.onboarded;
    st.welcomeDone = true;
    Store.save();
    s.verifying = false;
    s.step = 'done';
    s.welcomeName = returning && st.name ? st.name : '';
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
  } catch (err) {
    if (st8 !== s) return;
    s.verifying = false;
    const msg = (err && err.message) || '';
    s.error = /expired|invalid|token/i.test(msg)
      ? L('That code didn’t work. Use the newest email, or resend.', 'Ese código no funcionó. Usa el correo más reciente o reenvíalo.')
      : msg;
    drawAuth();
    shake('.otp');
    const c = root.querySelector('#asCode');
    if (c) { c.value = ''; c.focus(); }
  }
}

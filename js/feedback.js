/* User Feedback module: sends comments to the Supabase feedback table (or a Google Sheet via Apps Script), with offline queue & zero financial data */
import { APP_VERSION, CLOUD_ENABLED, FEEDBACK_ENDPOINT, FEEDBACK_ISSUES_URL, SUPABASE_ANON_KEY, SUPABASE_URL } from './constants.js';
import { esc, getLang, L } from './i18n.js';
import { Store } from './storage.js';
import { closeModal, openModal } from './ui/modal.js';

export const FEEDBACK_QUEUE_KEY = 'mbp_feedback_queue_v1';

export const FEEDBACK_TYPES = [
  { id: 'idea', emoji: '💡', en: 'Idea', es: 'Idea' },
  { id: 'bug', emoji: '🐛', en: 'Bug', es: 'Error' },
  { id: 'love', emoji: '❤️', en: 'Love it', es: 'Me encanta' },
  { id: 'question', emoji: '❓', en: 'Question', es: 'Pregunta' },
];

function detectDevice() {
  if (typeof navigator === 'undefined') return 'unknown';
  const ua = navigator.userAgent || '';
  const mobile = /iPhone|iPad|iPod|Android|Mobile/i.test(ua);
  const os = /iPhone|iPad|iPod/i.test(ua) ? 'iOS'
    : /Android/i.test(ua) ? 'Android'
      : /Mac/i.test(ua) ? 'macOS'
        : /Win/i.test(ua) ? 'Windows'
          : /Linux/i.test(ua) ? 'Linux' : 'Other';
  const standalone = typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true);
  return `${os}${mobile ? ' Mobile' : ' Desktop'}${standalone ? ' (PWA)' : ''}`;
}

/* Pure payload builder — never includes any financial numbers, categories, or notes from the user's budget */
export function buildFeedbackPayload({ type = 'idea', rating = 0, message = '', contact = '', lang = getLang(), version = APP_VERSION, device = detectDevice() } = {}) {
  const cleanMsg = String(message || '').trim().slice(0, 1000);
  const validType = FEEDBACK_TYPES.some((t) => t.id === type) ? type : 'idea';
  const r = Number(rating);
  return {
    type: validType,
    rating: r >= 1 && r <= 5 ? Math.round(r) : 0,
    message: cleanMsg,
    contact: String(contact || '').trim().slice(0, 120),
    lang: String(lang || 'en').slice(0, 10),
    version: String(version || APP_VERSION).slice(0, 20),
    device: String(device || '').slice(0, 120),
    createdAt: new Date().toISOString(),
  };
}

export function loadFeedbackQueue(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return [];
  try {
    const raw = storage.getItem(FEEDBACK_QUEUE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function saveFeedbackQueue(queue, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  if (!storage) return;
  try {
    if (!queue || !queue.length) storage.removeItem(FEEDBACK_QUEUE_KEY);
    else storage.setItem(FEEDBACK_QUEUE_KEY, JSON.stringify(queue.slice(-20)));
  } catch {}
}

/* Posts a single payload to the Google Apps Script Web App URL.
   Uses text/plain so browsers skip CORS preflight while Apps Script still receives valid JSON in postData.contents. */
export async function postFeedbackToSheet(payload, endpoint = FEEDBACK_ENDPOINT, fetchImpl = typeof fetch !== 'undefined' ? fetch : null) {
  if (!endpoint || !fetchImpl) return { ok: false, reason: 'unconfigured' };
  try {
    await fetchImpl(endpoint, {
      method: 'POST',
      mode: 'no-cors',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: 'network', error: err };
  }
}

/* Saves one payload in the Supabase feedback table with a plain REST call (no library needed).
   Unlike the sheet, this gives a real answer: 201 means it was stored. The table only accepts inserts,
   so nobody can read other people's feedback with the public key. */
export async function postFeedbackToSupabase(payload, { url = SUPABASE_URL, key = SUPABASE_ANON_KEY, fetchImpl = typeof fetch !== 'undefined' ? fetch : null } = {}) {
  if (!url || !key || !fetchImpl) return { ok: false, reason: 'unconfigured' };
  let res;
  try {
    res = await fetchImpl(`${url.replace(/\/$/, '')}/rest/v1/feedback`, {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({
        type: payload.type,
        rating: payload.rating || null,
        message: payload.message,
        contact: payload.contact || null,
        lang: payload.lang,
        version: payload.version,
        device: payload.device,
      }),
    });
  } catch (err) {
    return { ok: false, reason: 'network', error: err };
  }
  if (res.ok) return { ok: true };
  let msg = '';
  try { msg = (await res.json()).message || ''; } catch {}
  // 5xx is the server's problem: keep it and retry later. 4xx (too many, too long) will never succeed.
  return { ok: false, reason: res.status >= 500 ? 'network' : 'rejected', status: res.status, message: msg };
}

/* Picks where feedback goes: Supabase when the database is set up, otherwise the Google Sheet */
function defaultTransport(endpoint, fetchImpl) {
  if (CLOUD_ENABLED && endpoint === FEEDBACK_ENDPOINT) return (p) => postFeedbackToSupabase(p, fetchImpl ? { fetchImpl } : {});
  return endpoint ? (p) => postFeedbackToSheet(p, endpoint, fetchImpl) : null;
}

export async function submitFeedback(fields, { endpoint = FEEDBACK_ENDPOINT, fetchImpl, storage, send = defaultTransport(endpoint, fetchImpl) } = {}) {
  const payload = buildFeedbackPayload(fields);
  if (!payload.message) return { ok: false, reason: 'empty' };
  if (!send) return { ok: false, reason: 'unconfigured', payload };

  const online = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (online) {
    const res = await send(payload);
    if (res.ok) return { ok: true, sent: true, payload };
    if (res.reason === 'rejected') return { ok: false, reason: 'rejected', message: res.message, payload };
  }

  // Queue locally for automatic retry when back online
  const q = loadFeedbackQueue(storage);
  q.push(payload);
  saveFeedbackQueue(q, storage);
  return { ok: true, queued: true, payload };
}

export async function flushFeedbackQueue({ endpoint = FEEDBACK_ENDPOINT, fetchImpl, storage, send = defaultTransport(endpoint, fetchImpl) } = {}) {
  if (!send) return 0;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;
  const q = loadFeedbackQueue(storage);
  if (!q.length) return 0;

  const remaining = [];
  let sent = 0;
  for (const item of q) {
    const res = await send(item);
    if (res.ok) sent++;
    else if (res.reason !== 'rejected') remaining.push(item);
  }
  saveFeedbackQueue(remaining, storage);
  return sent;
}

export function buildGitHubIssueUrl(payload) {
  const label = FEEDBACK_TYPES.find((t) => t.id === payload.type)?.en || 'Feedback';
  const title = `[${label}] ${payload.message.slice(0, 60)}`;
  const body = [
    `**Type:** ${label}`,
    payload.rating ? `**Rating:** ${'★'.repeat(payload.rating)}${'☆'.repeat(5 - payload.rating)} (${payload.rating}/5)` : '',
    '',
    payload.message,
    '',
    payload.contact ? `**Contact:** ${payload.contact}` : '',
    `_${payload.version ? 'v' + payload.version : ''} · ${payload.lang} · ${payload.device}_`,
  ].filter(Boolean).join('\n');
  return `${FEEDBACK_ISSUES_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

/* ---------- Feedback Modal UI ---------- */
export function feedbackModal() {
  let type = 'idea';
  let rating = 0;
  const pendingCount = loadFeedbackQueue().length;
  const configured = Boolean(FEEDBACK_ENDPOINT || CLOUD_ENABLED);

  openModal(
    `<form id="fbf" novalidate>
      <h2 id="dlgTitle">💬 ${L('Send feedback', 'Enviar comentarios')}</h2>
      <p class="mute" style="margin:0">${L('Have an idea, spotted a bug, or want to share how you use Budget Planner? Your note goes straight to the creator.', '¿Tienes una idea, viste un error o quieres contarnos cómo usas el planificador? Tu mensaje va directo al creador.')}</p>
      ${pendingCount ? `<p class="note">⏳ ${L('{n} offline comment(s) waiting to sync when online.', '{n} comentario(s) sin conexión esperando para enviarse.', { n: pendingCount })}</p>` : ''}
      <div>
        <span class="tlab">${L('What is this about?', '¿Sobre qué es?')}</span>
        <div class="fchips" style="margin-top:6px" role="radiogroup" aria-label="${L('Feedback type', 'Tipo de comentario')}">
          ${FEEDBACK_TYPES.map((t) => `<button type="button" class="fchip" role="radio" data-fbtype="${t.id}" aria-checked="${t.id === type}" aria-pressed="${t.id === type}">${t.emoji} ${esc(L(t.en, t.es))}</button>`).join('')}
        </div>
      </div>
      <div>
        <span class="tlab">${L('How are you liking the app?', '¿Qué te parece la app?')} <span class="hint">${L('optional', 'opcional')}</span></span>
        <div class="fb-stars" role="radiogroup" aria-label="${L('Rating', 'Valoración')}">
          ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="fb-star" data-fbstar="${n}" aria-pressed="false" aria-label="${n} / 5">★</button>`).join('')}
        </div>
      </div>
      <label>
        <span class="qa-labrow"><span>${L('Your comment', 'Tu comentario')}</span><span class="hint" id="fbCount">0 / 1000</span></span>
        <textarea name="message" required maxlength="1000" rows="4" placeholder="${L('Tell us what works well or what we should improve…', 'Cuéntanos qué te gusta o qué deberíamos mejorar…')}"></textarea>
      </label>
      <label>${L('Name or email', 'Nombre o correo')} <span class="hint">${L('optional · only if you’d like a reply', 'opcional · solo si quieres respuesta')}</span>
        <input name="contact" maxlength="120" placeholder="${L('e.g. alex@email.com', 'p. ej. alex@correo.com')}">
      </label>
      <p class="fb-priv">🔒 ${L('Your budget numbers are never sent — only your comment, app version, and language.', 'Tus números del presupuesto nunca se envían: solo tu comentario, versión de la app e idioma.')}</p>
      <p id="fberr" class="bad" hidden></p>
      <div class="actions">
        <span class="sp"></span>
        <button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button>
        <button class="btn primary" id="fbSend">${configured ? L('Send feedback', 'Enviar comentarios') : L('Send / Copy feedback', 'Enviar / Copiar')}</button>
      </div>
    </form>`,
    (d) => {
      const f = d.querySelector('#fbf');
      const msgEl = f.message;
      const cntEl = d.querySelector('#fbCount');

      msgEl.addEventListener('input', () => {
        cntEl.textContent = `${msgEl.value.length} / 1000`;
      });

      d.querySelectorAll('[data-fbtype]').forEach((btn) => {
        btn.onclick = () => {
          type = btn.dataset.fbtype;
          d.querySelectorAll('[data-fbtype]').forEach((b) => {
            const on = b === btn;
            b.setAttribute('aria-checked', String(on));
            b.setAttribute('aria-pressed', String(on));
          });
        };
      });

      const paintStars = () => {
        d.querySelectorAll('[data-fbstar]').forEach((b) => {
          const v = +b.dataset.fbstar;
          const active = v <= rating;
          b.classList.toggle('on', active);
          b.setAttribute('aria-pressed', String(v === rating));
        });
      };
      d.querySelectorAll('[data-fbstar]').forEach((btn) => {
        btn.onclick = () => {
          const v = +btn.dataset.fbstar;
          rating = rating === v ? 0 : v;
          paintStars();
        };
      });

      f.onsubmit = async (ev) => {
        ev.preventDefault();
        const message = msgEl.value.trim();
        const err = (t) => { const e = d.querySelector('#fberr'); e.textContent = t; e.hidden = false; };
        if (!message) return err(L('Write a short comment first.', 'Escribe primero un breve comentario.'));
        d.querySelector('#fberr').hidden = true;

        const sendBtn = d.querySelector('#fbSend');
        sendBtn.disabled = true;
        const res = await submitFeedback({ type, rating, message, contact: f.contact.value.trim() });
        sendBtn.disabled = false;

        if (res.ok && res.sent) {
          closeModal();
          Store.toast(L('Thank you! Your feedback was saved.', '¡Gracias! Tu comentario se ha guardado.'));
          return;
        }
        if (res.ok && res.queued) {
          closeModal();
          Store.toast(L('You’re offline — feedback saved locally and will send automatically next time.', 'Sin conexión: tu comentario se guardó y se enviará automáticamente al volver a conectarte.'));
          return;
        }
        if (res.reason === 'rejected') {
          return err(res.message && /too many/i.test(res.message)
            ? L('You’ve sent several messages in a row. Please try again in a few minutes.', 'Has enviado varios mensajes seguidos. Inténtalo de nuevo en unos minutos.')
            : L('That message couldn’t be sent. Try making it shorter.', 'No se pudo enviar ese mensaje. Prueba a acortarlo.'));
        }
        if (res.reason === 'unconfigured') {
          const ghUrl = buildGitHubIssueUrl(res.payload);
          openModal(
            `<h2 id="dlgTitle">💬 ${L('Google Sheet not connected yet', 'Hoja de Google aún no conectada')}</h2>
             <p class="mute" style="margin:0 0 12px">${L('The app owner hasn’t added a Google Sheet Web App URL yet. You can still submit this comment on GitHub or copy it below.', 'El creador aún no ha vinculado la URL de Google Sheets. Puedes enviarlo en GitHub o copiarlo abajo.')}</p>
             <textarea readonly id="fbCopyTxt" rows="4">${esc(res.payload.message)}</textarea>
             <div class="actions" style="margin-top:12px">
               <button type="button" class="btn" id="fbCopyBtn">${L('Copy comment', 'Copiar comentario')}</button>
               <span class="sp"></span>
               <button type="button" class="btn ghost" data-close>${L('Close', 'Cerrar')}</button>
               <a class="btn primary" href="${esc(ghUrl)}" target="_blank" rel="noopener noreferrer">${L('Open on GitHub', 'Abrir en GitHub')} →</a>
             </div>`,
            (d2) => {
              d2.querySelector('#fbCopyBtn').onclick = async () => {
                try {
                  await navigator.clipboard.writeText(res.payload.message);
                  Store.toast(L('Comment copied!', '¡Comentario copiado!'));
                } catch {
                  d2.querySelector('#fbCopyTxt').select();
                }
              };
            }
          );
        }
      };
    }
  );
}

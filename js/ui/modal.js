/* Accessible modal dialog with focus trapping, Escape dismissal, and opener focus restoration */
import { esc, L } from '../i18n.js';

let prevFocus = null;
let trapBound = false;

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function getOverlay() {
  return document.getElementById('modal');
}

function getFocusable(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter((el) => !el.hidden && el.offsetParent !== null);
}

function onKeyDown(e) {
  const o = getOverlay();
  if (!o || o.hidden) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    closeModal();
    return;
  }
  if (e.key === 'Tab') {
    const list = getFocusable(o.firstElementChild);
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !o.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !o.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  }
}

function ensureBound() {
  if (trapBound) return;
  trapBound = true;
  const o = getOverlay();
  if (o) {
    o.addEventListener('mousedown', (e) => {
      if (e.target.id === 'modal') closeModal();
    });
  }
  document.addEventListener('keydown', onKeyDown);
}

export function openModal(html, mount, wide = false) {
  ensureBound();
  const o = getOverlay();
  if (!o) return;
  if (o.hidden) prevFocus = document.activeElement;
  const d = o.firstElementChild;
  d.innerHTML = html;
  d.classList.toggle('wide', !!wide);
  o.hidden = false;
  o.scrollTop = 0;
  d.scrollTop = 0;
  document.body.classList.add('noscroll');
  d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeModal));
  if (mount) mount(d);
  const f = d.querySelector('[autofocus],input:not([type="hidden"]):not([readonly]):not([type="color"]),select,button.primary');
  if (f && matchMedia('(hover:hover) and (min-width:601px)').matches) {
    setTimeout(() => { try { f.focus({ preventScroll: true }); } catch {} d.scrollTop = 0; }, 20);
  }
}

export function closeModal() {
  const o = getOverlay();
  if (!o || o.hidden) return;
  o.hidden = true;
  o.firstElementChild.innerHTML = '';
  const ob = document.getElementById('ob');
  if (!ob || ob.hidden) document.body.classList.remove('noscroll');
  if (prevFocus && typeof prevFocus.focus === 'function' && prevFocus.isConnected) {
    try { prevFocus.focus({ preventScroll: true }); } catch {}
  }
  prevFocus = null;
}

export function confirmDialog({ title, message, detail, confirmLabel, danger = true, onConfirm }) {
  openModal(
    `<h2 id="dlgTitle">${esc(title)}</h2>
     <p style="margin:6px 0 0">${esc(message)}</p>
     ${detail ? `<p class="mute" style="margin:8px 0 0;font-size:14px">${esc(detail)}</p>` : ''}
     <div class="actions" style="margin-top:18px">
       <span class="sp"></span>
       <button type="button" class="btn ghost" data-close>${L('Cancel', 'Cancelar')}</button>
       <button type="button" class="btn ${danger ? 'danger solid' : 'primary'}" id="cfGo">${esc(confirmLabel || L('Confirm', 'Confirmar'))}</button>
     </div>`,
    (d) => {
      d.querySelector('#cfGo').onclick = async () => {
        closeModal();
        await onConfirm();
      };
    }
  );
}

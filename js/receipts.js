/* IndexedDB receipt storage (photos & PDFs) supporting daily entries, bills, and expense log items + optional cloud sync */
import { esc, fm, getLang, kLabel, L, lDate, pd, rcN, sDate, tc, uid } from './i18n.js';
import { dcName, dcOf, getMonth } from './math.js';
import { Store } from './storage.js';
import { Cloud, syncDeleteReceipt, syncDownloadReceipt, syncUploadReceipt } from './sync.js';
import { closeModal, openModal } from './ui/modal.js';

export const RC = { db: null, cache: new Map(), mem: new Map(), max: 900000, maxCache: 30 };

function cacheSet(id, r) {
  if (RC.cache.has(id)) RC.cache.delete(id);
  RC.cache.set(id, r);
  while (RC.cache.size > RC.maxCache) {
    const oldest = RC.cache.keys().next().value;
    RC.cache.delete(oldest);
  }
}

const idbReq = (q) => new Promise((res, rej) => {
  q.onsuccess = () => res(q.result);
  q.onerror = () => rej(q.error);
});

function rcDB() {
  if (!RC.db) {
    RC.db = new Promise((res, rej) => {
      try {
        const r = indexedDB.open('monthly-budget-receipts', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('r', { keyPath: 'id' });
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.onblocked = () => rej(new Error('blocked'));
      } catch (e) {
        rej(e);
      }
    });
  }
  return RC.db;
}

const rcStore = async (mode) => (await rcDB()).transaction('r', mode).objectStore('r');
export const rcOk = (r) => !!r && typeof r.data === 'string' && /^data:(image\/(jpeg|png|webp)|application\/pdf);base64,/.test(r.data);

export async function rcPut(r) {
  cacheSet(r.id, r);
  try {
    await idbReq((await rcStore('readwrite')).put(r));
  } catch {
    RC.mem.set(r.id, r);
  }
}

export async function rcAll() {
  try {
    return await idbReq((await rcStore('readonly')).getAll());
  } catch {
    return [...RC.mem.values()];
  }
}

export async function rcStats() {
  const all = await rcAll();
  let bytes = 0;
  for (const r of all) {
    if (r && typeof r.data === 'string') bytes += Math.round(r.data.length * 0.75);
  }
  return { count: all.length, bytes };
}

export async function rcGet(id, opts = {}) {
  if (RC.cache.has(id)) {
    const hit = RC.cache.get(id);
    cacheSet(id, hit);
    return hit;
  }
  let r = null;
  try {
    r = (await idbReq((await rcStore('readonly')).get(id))) || null;
  } catch {
    r = RC.mem.get(id) || null;
  }
  if (r && !rcOk(r)) r = null;
  if (!r && !opts.skipCloud && Cloud.household && !Cloud.e2eeLocked) {
    const remote = await syncDownloadReceipt(id);
    if (remote && rcOk(remote)) {
      await rcPut(remote);
      return remote;
    }
  }
  if (r) cacheSet(id, r);
  return r;
}

export async function rcDel(id) {
  RC.cache.delete(id);
  RC.mem.delete(id);
  try {
    await idbReq((await rcStore('readwrite')).delete(id));
  } catch {}
  if (Cloud.household) syncDeleteReceipt(id).catch(() => {});
}

export async function wipeAllReceipts() {
  RC.cache.clear();
  RC.mem.clear();
  try {
    await idbReq((await rcStore('readwrite')).clear());
  } catch {}
}

export function rcIdsIn(s) {
  const o = new Set();
  for (const k in s.months) {
    for (const x of s.months[k].daily || []) (x.rc || []).forEach((i) => o.add(i));
    for (const e of s.months[k].expenses || []) {
      (e.rc || []).forEach((i) => o.add(i));
      for (const lg of e.log || []) (lg.rc || []).forEach((i) => o.add(i));
    }
  }
  return o;
}

export async function rcGC() {
  const used = rcIdsIn(Store.S);
  const old = Date.now() - 3 * 864e5;
  for (const r of await rcAll()) {
    if (!used.has(r.id) && (r.at || 0) < old) await rcDel(r.id);
  }
}

export async function rcPruneBefore(S, cutoffMonthKey) {
  let refsRemoved = 0;
  for (const k of Object.keys(S?.months || {})) {
    if (k >= cutoffMonthKey) continue;
    const m = S.months[k];
    for (const x of m.daily || []) {
      if (x.rc && x.rc.length) { refsRemoved += x.rc.length; delete x.rc; }
    }
    for (const e of m.expenses || []) {
      if (e.rc && e.rc.length) { refsRemoved += e.rc.length; delete e.rc; }
      for (const lg of e.log || []) {
        if (lg.rc && lg.rc.length) { refsRemoved += lg.rc.length; delete lg.rc; }
      }
    }
  }
  const stillUsed = rcIdsIn(S);
  let deleted = 0;
  let freedBytes = 0;
  for (const r of await rcAll()) {
    if (!stillUsed.has(r.id)) {
      if (typeof r.data === 'string') freedBytes += Math.round(r.data.length * 0.75);
      await rcDel(r.id);
      deleted++;
    }
  }
  return { refsRemoved, deleted, freedBytes };
}

export async function putReceipts(rc) {
  for (const id in rc || {}) {
    const r = { id, type: rc[id].type, data: rc[id].data, at: rc[id].at || Date.now() };
    if (rcOk(r) && !(await rcGet(id))) await rcPut(r);
  }
}

const readURL = (f) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result);
  r.onerror = () => rej(r.error);
  r.readAsDataURL(f);
});

function loadImg(file) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(file);
    const i = new Image();
    i.onload = () => { URL.revokeObjectURL(u); res(i); };
    i.onerror = () => {
      URL.revokeObjectURL(u);
      rej(new Error(L('Couldn’t read that image. Try a JPG or PNG photo.', 'No se pudo leer esa imagen. Prueba con una foto JPG o PNG.')));
    };
    i.src = u;
  });
}

async function rcFromFile(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    if (file.size > 4e6) throw new Error(L('That PDF is too big. The limit is 4 MB.', 'Ese PDF es demasiado grande. El límite es 4 MB.'));
    const u = await readURL(file);
    return { type: 'application/pdf', data: u.replace(/^data:[^;,]*/, 'data:application/pdf') };
  }
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic|heif|gif)$/i.test(file.name)) {
    throw new Error(L('Pick a photo or a PDF.', 'Elige una foto o un PDF.'));
  }
  const img = await loadImg(file);
  let max = 1600;
  let q = 0.76;
  let out = '';
  for (let i = 0; i < 7; i++) {
    const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * s));
    c.height = Math.max(1, Math.round(img.naturalHeight * s));
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(img, 0, 0, c.width, c.height);
    out = c.toDataURL('image/jpeg', q);
    if (out.length <= RC.max) break;
    max = Math.round(max * 0.8);
    q = Math.max(0.5, q - 0.06);
  }
  return { type: 'image/jpeg', data: out };
}

export async function rcSave(file) {
  const o = await rcFromFile(file);
  const r = { id: 'r' + uid() + uid(), type: o.type, data: o.data, at: Date.now() };
  await rcPut(r);
  if (Cloud.household && !Cloud.e2eeLocked) syncUploadReceipt(r.id, r).catch(() => {});
  return r.id;
}

export function dataBlob(u) {
  const [h, b] = u.split(',');
  const t = (/data:([^;]+)/.exec(h) || [])[1] || 'application/octet-stream';
  const s = atob(b);
  const a = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
  return new Blob([a], { type: t });
}

export const rcThumb = (id, attrs, label) =>
  `<button type="button" class="rcth" ${attrs} aria-label="${esc(label || L('View receipt', 'Ver recibo'))}"><img data-rcimg="${esc(id)}" alt=""><span class="rcpdf" hidden>PDF</span></button>`;

export async function rcHydrate(root) {
  const ims = [...(root || document).querySelectorAll('img[data-rcimg]:not([data-h])')];
  await Promise.all(ims.map(async (im) => {
    im.dataset.h = '1';
    const r = await rcGet(im.dataset.rcimg);
    const b = im.closest('.rcth');
    if (!r) {
      b && b.classList.add('miss');
      im.hidden = true;
      const p = im.nextElementSibling;
      if (p) { p.textContent = '?'; p.hidden = false; }
      return;
    }
    if (r.type === 'application/pdf') {
      im.hidden = true;
      im.nextElementSibling.hidden = false;
    } else {
      im.src = r.data;
    }
  }));
}

export function rcField() {
  return `<div class="rcfield"><span class="rclab">🧾 ${L('Receipt', 'Recibo')} <span class="hint">${L('optional', 'opcional')}</span></span><div class="rcrow"><div class="rcths"></div><label class="btn small rcadd"><input type="file" accept="image/*,application/pdf" hidden>📷 ${L('Add photo or PDF', 'Añadir foto o PDF')}</label><span class="mute rcbusy" hidden>${L('Saving…', 'Guardando…')}</span></div><div class="rcprev" hidden></div><p class="bad rcerr" hidden></p></div>`;
}

export function wireRcField(d, list) {
  const box = d.querySelector('.rcfield');
  const th = box.querySelector('.rcths');
  const inp = box.querySelector('input[type=file]');
  const busy = box.querySelector('.rcbusy');
  const pv = box.querySelector('.rcprev');
  const er = box.querySelector('.rcerr');
  const add = box.querySelector('.rcadd');
  const draw = () => {
    th.innerHTML = list.map((id, i) => `<span class="rcwrap">${rcThumb(id, `data-rcp="${i}"`, L('Show receipt {n}', 'Ver recibo {n}', { n: i + 1 }))}<button type="button" class="rcx" data-rcx="${i}" aria-label="${L('Remove receipt', 'Quitar recibo')}">×</button></span>`).join('');
    add.hidden = list.length >= 3;
    rcHydrate(th);
    th.querySelectorAll('[data-rcx]').forEach((b) => (b.onclick = () => { list.splice(+b.dataset.rcx, 1); pv.hidden = true; draw(); }));
    th.querySelectorAll('[data-rcp]').forEach((b) => (b.onclick = async () => {
      const r = await rcGet(list[+b.dataset.rcp]);
      if (!r) return;
      if (!pv.hidden && pv.dataset.i === b.dataset.rcp) { pv.hidden = true; return; }
      pv.dataset.i = b.dataset.rcp;
      pv.hidden = false;
      if (r.type === 'application/pdf') {
        pv.innerHTML = `<p class="mute">📄 ${L('PDF receipt. Open it from the list to download it.', 'Recibo en PDF. Ábrelo desde la lista para descargarlo.')}</p>`;
      } else {
        const im = new Image();
        im.src = r.data;
        im.alt = L('Receipt photo', 'Foto del recibo');
        pv.replaceChildren(im);
      }
    }));
  };
  inp.onchange = async () => {
    const f = inp.files && inp.files[0];
    inp.value = '';
    if (!f) return;
    er.hidden = true;
    busy.hidden = false;
    add.classList.add('dis');
    try {
      list.push(await rcSave(f));
      draw();
    } catch (e) {
      er.textContent = e.message || L('Couldn’t save that receipt.', 'No se pudo guardar ese recibo.');
      er.hidden = false;
    }
    busy.hidden = true;
    add.classList.remove('dis');
  };
  draw();
  return draw;
}

export function findDaily(id) {
  for (const k in Store.S.months) {
    const x = (Store.S.months[k].daily || []).find((e) => e.id === id);
    if (x) return { k, x };
  }
  return null;
}

function rcOwner(o) {
  const S = Store.S;
  const lang = getLang();
  if (o.kind === 'd') {
    const f = findDaily(o.id);
    if (!f) return null;
    const dc = dcOf(S, f.x.cat);
    return {
      obj: f.x,
      k: f.k,
      title: `${dc.emoji} ${f.x.note || dcName(dc, lang)}`,
      sub: `${fm(f.x.amt)} · ${lDate(pd(f.x.date))}`,
      date: f.x.date,
    };
  }
  if (o.kind === 'l') {
    const e = (S.months[o.k]?.expenses || []).find((x) => x.sid === o.sid);
    const lg = e && (e.log || []).find((x) => x.id === o.id);
    if (!lg) return null;
    return {
      obj: lg,
      k: o.k,
      title: `${e.name}${lg.note ? ' · ' + lg.note : ''}`,
      sub: `${fm(lg.amt)}${pd(lg.date) ? ' · ' + lDate(pd(lg.date)) : ''}`,
      date: lg.date || o.k,
    };
  }
  const e = (S.months[o.k]?.expenses || []).find((x) => x.sid === o.id);
  return e ? { obj: e, k: o.k, title: e.name, sub: `${tc(e.cat)} · ${kLabel(o.k)}`, date: o.k } : null;
}

export function rcViewer(o, i = 0, downloadFn) {
  const w = rcOwner(o);
  if (!w || !(w.obj.rc || []).length) return;
  const list = w.obj.rc;
  i = Math.max(0, Math.min(+i || 0, list.length - 1));
  const id = list[i];
  openModal(
    `<h2 id="dlgTitle">🧾 ${esc(w.title)}</h2>
     <p class="mute rcsub">${esc(w.sub)}${list.length > 1 ? ` · ${L('receipt {i} of {n}', 'recibo {i} de {n}', { i: i + 1, n: list.length })}` : ''}</p>
     <div class="rcbig" id="rcbig"><p class="mute">${L('Loading…', 'Cargando…')}</p></div>
     <div class="actions">
       ${list.length > 1 ? `<button class="btn icon" id="rcprv" aria-label="${L('Previous receipt', 'Recibo anterior')}">‹</button><button class="btn icon" id="rcnxt" aria-label="${L('Next receipt', 'Siguiente recibo')}">›</button>` : ''}
       <button class="btn danger" id="rcrm">${L('Remove', 'Quitar')}</button>
       <span class="sp"></span>
       <button class="btn" id="rcdl" disabled>${L('Download', 'Descargar')}</button>
       <button class="btn primary" data-close>${L('Close', 'Cerrar')}</button>
     </div>`,
    async (d) => {
      if (list.length > 1) {
        d.querySelector('#rcprv').onclick = () => rcViewer(o, (i - 1 + list.length) % list.length, downloadFn);
        d.querySelector('#rcnxt').onclick = () => rcViewer(o, (i + 1) % list.length, downloadFn);
      }
      d.querySelector('#rcrm').onclick = () => {
        Store.checkpoint();
        list.splice(i, 1);
        if (!list.length) delete w.obj.rc;
        closeModal();
        Store.commit();
        Store.toast(L('Receipt removed.', 'Recibo quitado.'), true);
      };
      const r = await rcGet(id);
      const box = d.querySelector('#rcbig');
      if (!box || !box.isConnected) return;
      if (!r) {
        box.innerHTML = `<div class="rcpdfbig"><span aria-hidden="true">📱</span><b>${L('Stored on the original device', 'Guardado en el dispositivo original')}</b><span class="mute">${L('Receipt photos stay local to the device that added them. Save a full backup file there to move receipts across devices.', 'Las fotos de recibos se quedan en el dispositivo que las añadió. Guarda una copia completa allí para mover los recibos entre dispositivos.')}</span></div>`;
        return;
      }
      if (r.type === 'application/pdf') {
        box.innerHTML = `<div class="rcpdfbig"><span aria-hidden="true">📄</span><b>${L('PDF receipt', 'Recibo en PDF')}</b><span class="mute">${Math.max(1, Math.round((r.data.length * 0.75) / 1024))} KB · ${L('Download it to open it.', 'Descárgalo para abrirlo.')}</span></div>`;
      } else {
        const im = new Image();
        im.src = r.data;
        im.alt = L('Receipt photo', 'Foto del recibo');
        box.replaceChildren(im);
      }
      const dl = d.querySelector('#rcdl');
      dl.disabled = false;
      dl.onclick = async () => {
        const name = `${L('receipt', 'recibo')}-${w.date}${list.length > 1 ? '-' + (i + 1) : ''}.${r.type === 'application/pdf' ? 'pdf' : 'jpg'}`;
        try {
          const blob = dataBlob(r.data);
          if (downloadFn) await downloadFn(name, blob, r.type);
          else {
            const u = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(u), 4000);
          }
          Store.toast(L('Saved {name}', 'Guardado {name}', { name }));
        } catch {
          Store.toast(L('The download was cancelled or blocked.', 'La descarga se canceló o bloqueó.'));
        }
      };
    },
    true
  );
}

export function rcGallery(k) {
  const S = Store.S;
  const lang = getLang();
  const m = getMonth(S, k);
  const cards = [];
  for (const x of [...(m.daily || [])].sort((a, b) => b.date.localeCompare(a.date))) {
    (x.rc || []).forEach((id, i) => {
      const dc = dcOf(S, x.cat);
      cards.push(`<figure class="rcg">${rcThumb(id, `data-act="rcv" data-id="${esc(x.id)}" data-i="${i}"`, `${x.note || dcName(dc, lang)}, ${fm(x.amt)}`)}<figcaption><b>${esc(dc.emoji)} ${esc(x.note || dcName(dc, lang))}</b><span class="mute">${sDate(pd(x.date))} · ${fm(x.amt)}</span></figcaption></figure>`);
    });
  }
  for (const e of m.expenses) {
    (e.rc || []).forEach((id, i) => {
      cards.push(`<figure class="rcg">${rcThumb(id, `data-act="rcb" data-id="${esc(e.sid)}" data-i="${i}"`, e.name)}<figcaption><b>${esc(e.name)}</b><span class="mute">${esc(tc(e.cat))}</span></figcaption></figure>`);
    });
    for (const lg of e.log || []) {
      (lg.rc || []).forEach((id, i) => {
        cards.push(`<figure class="rcg">${rcThumb(id, `data-act="rcl" data-sid="${esc(e.sid)}" data-id="${esc(lg.id)}" data-i="${i}"`, `${e.name} ${lg.note || ''}`)}<figcaption><b>${esc(lg.note || e.name)}</b><span class="mute">${pd(lg.date) ? sDate(pd(lg.date)) + ' · ' : ''}${fm(lg.amt)}</span></figcaption></figure>`);
      });
    }
  }
  if (!cards.length) return '';
  return `<section class="sect"><div class="secthead"><h2>🧾 ${L('Receipts', 'Recibos')} · ${kLabel(k)}</h2><span class="mute">${rcN(cards.length)}</span></div><div class="rcgal">${cards.join('')}</div></section>`;
}

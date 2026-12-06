/* 5-step onboarding wizard with live theme preview */
import { FONTS, GOALS, PALETTES } from '../constants.js';
import { esc, fm, getLang, kLabel, L, nf, r2, setLocale, uid, wdShort } from '../i18n.js';
import { dcName, dcOf, ensureMonth, getMonth, hasAny } from '../math.js';
import { newDailyLine, seed } from '../seed.js';
import { Store } from '../storage.js';
import { applyLook, lookPickers } from './forms.js';

let ob = null;

export function isOnboardingOpen() {
  return !!ob;
}

function obPreview() {
  const S = Store.S;
  const lang = getLang();
  const sample = [['coffee', 4.5], ['eating', 13.8], ['groceries', 64.2]];
  return `<div class="pv" aria-hidden="true">
    <div class="pvtop"><b>${L('Monthly budget', 'Presupuesto mensual')}</b><span>${kLabel(Store.cur)}</span></div>
    <div class="pvbody">
      <p class="kicker">${L('Left to assign', 'Por asignar')}</p>
      <div class="pvbig">${fm(1284.5)}</div>
      <div class="pvcal">${wdShort().map((w) => `<i>${w.slice(0, 2)}</i>`).join('')}${[0, 1, 2, 3, 4, 5, 6].map((i) => `<span class="${i === 3 ? 'on' : ''}" style="${i % 3 === 1 ? '--hp:30%' : i === 3 ? '--hp:55%' : ''}">${i + 8}${i % 2 ? '<em>' + dcOf(S, sample[i % 3][0]).emoji + '</em>' : ''}</span>`).join('')}</div>
      <ul>${sample.map(([id, a]) => { const dc = dcOf(S, id); return `<li><span class="dbadge sm" style="--c:${esc(dc.color)}">${esc(dc.emoji)}</span>${esc(dcName(dc, lang))}<b>${fm(a)}</b></li>`; }).join('')}</ul>
    </div>
  </div>`;
}

function drawOb() {
  const S = Store.S;
  const st = S.settings;
  const o = ob;
  const N = 5;
  const lang = getLang();
  const has = Object.values(S.months).some(hasAny);
  let body = '';

  if (o.step === 0) {
    body = `<p class="ob-hi">${L('Hello', 'Hola')} 👋</p>
      <h1>${L('Let’s set up your budget', 'Vamos a preparar tu presupuesto')}</h1>
      <p class="mute">${L('A few quick choices. You can change all of them later in Settings.', 'Unas pocas elecciones rápidas. Puedes cambiarlas todas después en Ajustes.')}</p>
      <h2 class="ob-q">${L('Which language do you prefer?', '¿Qué idioma prefieres?')}</h2>
      <div class="ob-opts two">${[['en', 'EN', 'English', 'Dates, money and labels in English'], ['es', 'ES', 'Español', 'Fechas, dinero y textos en español']].map(([k, mono, l, d]) => `<button class="ob-opt" data-ob="lang" data-v="${k}" aria-pressed="${st.lang === k}"><span class="mono">${mono}</span><b>${l}</b><span class="mute">${d}</span></button>`).join('')}</div>`;
  } else if (o.step === 1) {
    const fx = (c) => {
      const loc = lang === 'es' ? (c === 'EUR' ? 'es-ES' : 'es-US') : 'en-US';
      return nf(loc, c, {}).format(1234.5);
    };
    body = `<h1>${L('Your currency', 'Tu moneda')}</h1>
      <p class="mute">${L('Amounts across the app will use it.', 'Todos los montos de la app la usarán.')}</p>
      <div class="ob-opts two">${[['USD', '$', L('US dollar', 'Dólar estadounidense')], ['EUR', '€', L('Euro', 'Euro')]].map(([k, sym, l]) => `<button class="ob-opt" data-ob="currency" data-v="${k}" aria-pressed="${st.currency === k}"><span class="mono">${sym}</span><b>${l}</b><span class="mute">${fx(k)}</span></button>`).join('')}</div>`;
  } else if (o.step === 2) {
    body = `<h1>${L('Make it yours', 'Hazlo tuyo')}</h1>
      <p class="mute">${L('Pick colors and a style. The preview updates as you go.', 'Elige colores y un estilo. La vista previa cambia al instante.')}</p>
      <div class="ob-look">${lookPickers(st).split('<div class="setgrp">').slice(3).map((x) => '<div class="setgrp">' + x).join('')}</div>`;
  } else if (o.step === 3) {
    body = `<h1>${L('What do you want this planner to help with?', '¿En qué quieres que te ayude este planificador?')}</h1>
      <p class="mute">${L('Pick as many as you like. They shape your Home view.', 'Elige todas las que quieras. Dan forma a tu Inicio.')}</p>
      <div class="ob-goals">${Object.entries(GOALS).map(([k, g]) => `<button class="ob-goal" data-obg="${k}" aria-pressed="${o.goals.has(k)}"><span class="ge">${g[0]}</span>${L(g[1], g[2])}</button>`).join('')}</div>
      <div class="ob-fields">
        ${o.goals.has('daily') ? `<label>${L('Monthly budget for daily spending', 'Presupuesto mensual para gastos diarios')} <span class="hint">${L('food, coffee, transport… everything you log in Daily', 'comida, café, transporte… todo lo que registres en Diario')}</span><input data-obf="daily" type="number" min="0" step="1" inputmode="decimal" value="${esc(o.daily)}" placeholder="${has ? '' : '400'}"></label>` : ''}
        ${o.goals.has('save') || o.goals.has('emergency') ? `<div class="two"><label>${L('Saving for', 'Ahorrar para')}<input data-obf="gname" maxlength="40" value="${esc(o.gname)}" placeholder="${o.goals.has('emergency') && !o.goals.has('save') ? L('Emergency fund', 'Fondo de emergencia') : L('e.g. Trip to Japan', 'p. ej. Viaje a Japón')}"></label><label>${L('Goal amount', 'Monto de la meta')}<input data-obf="gamt" type="number" min="0" step="1" inputmode="decimal" value="${esc(o.gamt)}" placeholder="3000"></label></div>` : ''}
      </div>`;
  } else {
    body = `<h1>${L('You’re all set', '¡Todo listo!')}</h1>
      <ul class="ob-sum">
        <li><span>${L('Language', 'Idioma')}</span><b>${st.lang === 'es' ? 'Español' : 'English'}</b></li>
        <li><span>${L('Currency', 'Moneda')}</span><b>${st.currency}</b></li>
        <li><span>${L('Theme', 'Tema')}</span><b>${L(PALETTES[st.palette][0], PALETTES[st.palette][1])} · ${L(FONTS[st.font][0], FONTS[st.font][1])}</b></li>
        <li><span>${L('Goals', 'Metas')}</span><b>${[...o.goals].map((g) => GOALS[g][0]).join(' ') || '—'}</b></li>
      </ul>
      ${has ? `<p class="note">${L('Your existing budget stays exactly as it is.', 'Tu presupuesto actual se queda tal cual.')}</p>` : `<h2 class="ob-q">${L('How do you want to start?', '¿Cómo quieres empezar?')}</h2><div class="ob-opts two">
        <button class="ob-opt" data-ob="start" data-v="example" aria-pressed="${o.start === 'example'}"><span class="mono">✨</span><b>${L('With example numbers', 'Con números de ejemplo')}</b><span class="mute">${L('See how everything works, then clear it.', 'Mira cómo funciona todo y luego bórralo.')}</span></button>
        <button class="ob-opt" data-ob="start" data-v="fresh" aria-pressed="${o.start === 'fresh'}"><span class="mono">🌱</span><b>${L('From scratch', 'Desde cero')}</b><span class="mute">${L('A clean page with just your goals.', 'Una página limpia con solo tus metas.')}</span></button>
      </div>`}`;
  }

  const w = document.getElementById('ob');
  w.innerHTML = `<div class="ob-wrap" role="dialog" aria-modal="true" aria-label="${L('Setup', 'Configuración')}">
    <div class="ob-card">
      <div class="ob-top"><div class="ob-prog" role="progressbar" aria-valuemin="1" aria-valuemax="${N}" aria-valuenow="${o.step + 1}"><i style="width:${((o.step + 1) / N) * 100}%"></i></div><span class="mute">${o.step + 1} / ${N}</span><button class="btn ghost small" id="obskip">${L('Skip', 'Omitir')}</button></div>
      <div class="ob-body">${body}</div>
      <div class="ob-nav">${o.step ? `<button class="btn" id="obback">${L('Back', 'Atrás')}</button>` : ''}<span class="sp"></span><button class="btn primary" id="obnext">${o.step === N - 1 ? L('Let’s go', '¡Vamos!') : L('Continue', 'Continuar')}</button></div>
    </div>
    <aside class="ob-side">${obPreview()}</aside>
  </div>`;

  w.querySelectorAll('[data-ob]').forEach((b) => (b.onclick = () => {
    const k = b.dataset.ob;
    const v = b.dataset.v;
    if (k === 'start') o.start = v;
    else {
      st[k] = v;
      if (k === 'lang' || k === 'currency') setLocale(st);
      applyLook();
      Store.commit();
    }
    drawOb();
  }));
  w.querySelectorAll('[data-set]').forEach((b) => (b.onclick = () => {
    st[b.dataset.set] = b.dataset.v;
    applyLook();
    Store.commit();
    drawOb();
  }));
  w.querySelectorAll('[data-obg]').forEach((b) => (b.onclick = () => {
    const g = b.dataset.obg;
    o.goals.has(g) ? o.goals.delete(g) : o.goals.add(g);
    drawOb();
  }));
  w.querySelectorAll('[data-obf]').forEach((i) => (i.oninput = () => { o[i.dataset.obf] = i.value; }));
  w.querySelector('#obskip').onclick = () => finishOb(true);
  if (w.querySelector('#obback')) w.querySelector('#obback').onclick = () => { o.step--; drawOb(); };
  w.querySelector('#obnext').onclick = () => {
    if (o.step < N - 1) { o.step++; drawOb(); w.querySelector('.ob-card').scrollTop = 0; }
    else finishOb(false);
  };
  const first = w.querySelector('.ob-body [aria-pressed=true],.ob-body button,.ob-body input');
  if (first && matchMedia('(hover:hover)').matches) first.focus({ preventScroll: true });
}

function finishOb(skip) {
  const S = Store.S;
  const st = S.settings;
  const o = ob;
  const cur = Store.cur;
  const has = Object.values(S.months).some(hasAny);
  st.onboarded = true;
  st.goals = skip ? st.goals : [...o.goals];
  if (!has && (skip || o.start === 'example')) seed();
  else S.seeded = true;
  if (!skip) {
    const da = +o.daily;
    if (da > 0) {
      const ex = st.dailyLine && getMonth(S, cur).expenses.find((e) => e.sid === st.dailyLine);
      if (ex) ex.amount = r2(da);
      else st.dailyLine = newDailyLine(cur, da).sid;
    }
    const ga = +o.gamt;
    if (ga > 0) {
      ensureMonth(S, cur).expenses.push({
        sid: uid(),
        name: o.gname.trim() || (o.goals.has('emergency') && !o.goals.has('save') ? L('Emergency fund', 'Fondo de emergencia') : L('Savings goal', 'Meta de ahorro')),
        cat: 'Savings',
        amount: r2(Math.max(10, Math.round(ga / 12))),
        freq: 'monthly',
        tags: [],
        date: '',
        day1: null, day2: null, term: null,
        recurring: true, actual: null, paid: false,
        goalTarget: r2(ga), goalSaved: 0, goalAsOf: cur,
        notes: L('Set during setup. Change the monthly amount any time.', 'Creada en la configuración. Cambia el monto mensual cuando quieras.'),
        log: [],
      });
    }
    st.hub = o.goals.has('daily') ? 'daily' : 'home';
  }
  ob = null;
  const el = document.getElementById('ob');
  el.hidden = true;
  el.innerHTML = '';
  document.body.classList.remove('noscroll');
  Store.commit();
  Store.toast(L('Welcome! Tap + any time to log what you spend.', '¡Bienvenido! Toca + cuando quieras para anotar lo que gastas.'));
}

export function onboarding() {
  const st = Store.S.settings;
  ob = { step: 0, goals: new Set(st.goals.length ? st.goals : ['daily']), daily: '', gname: '', gamt: '', start: 'example' };
  document.getElementById('ob').hidden = false;
  document.body.classList.add('noscroll');
  drawOb();
}

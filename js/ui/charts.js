/* Interactive charts: Cash Flow SVG touch/pointer scrubber, Money Bar inspector, Reports selector */
import { esc, fm, fmCompact, getLang, kp, L, mShort, r2, sDate, tc } from '../i18n.js';
import { cashflow, cfStart } from '../math.js';
import { Store } from '../storage.js';

let cfRO = null;

export function disconnectCharts() {
  if (cfRO) { cfRO.disconnect(); cfRO = null; }
}

/* Interactive Cash Flow SVG with hover/touch day scrubbing */
export function drawCF() {
  const s = document.getElementById('cfsvg');
  const readout = document.getElementById('cfReadout');
  disconnectCharts();
  if (!s) return;

  const S = Store.S;
  const cur = Store.cur;
  const lang = getLang();
  const st = cfStart(S, cur, Store.memo, Store.cfMemo);
  const C = cashflow(S, cur, st ? st.v : 0, Store.memo);
  const pts = [{ d: 0, v: C.start }, ...C.days.map((d) => ({ d: d.d, v: d.end }))];
  const n = C.days.length;
  let activeDay = null;
  let geom = null;

  const updateReadout = (dayIdx) => {
    if (!readout) return;
    if (dayIdx == null) {
      readout.innerHTML = `<span class="mute">${L('Drag or tap along the chart to inspect any day’s balance.', 'Arrastra o toca el gráfico para ver el saldo de cualquier día.')}</span><span>${L('Lowest', 'Mínimo')}: <b class="${C.low.v < -0.004 ? 'bad' : ''}">${fm(C.low.v)}</b> (${sDate(C.low.t)})</span>`;
      return;
    }
    const day = C.days[dayIdx];
    if (!day) return;
    const summary = day.evs.length
      ? day.evs.slice(0, 3).map((e) => `${esc(e.name)} ${e.amt > 0 ? '+' : '−'}${fm(Math.abs(e.amt))}`).join(' · ') + (day.evs.length > 3 ? ` +${day.evs.length - 3}` : '')
      : L('No transactions', 'Sin movimientos');
    readout.innerHTML = `<span><b>${sDate(day.t)}</b> · <span class="mute">${summary}</span></span><span>${L('End of day', 'Cierre')}: <b class="${day.end < -0.004 ? 'bad' : 'ok'}">${fm(day.end)}</b></span>`;
  };

  const draw = () => {
    const W = s.clientWidth;
    const H = s.clientHeight;
    if (!W || !H) return;
    const padL = W < 520 ? 8 : 76;
    const padR = 10;
    const padT = 14;
    const padB = 26;
    const vs = pts.map((p) => p.v);
    const lo = Math.min(0, ...vs);
    const hi = Math.max(...vs, 1);
    const span = hi - lo || 1;
    const X = (d) => padL + (d / n) * (W - padL - padR);
    const Yv = (v) => padT + ((hi - v) / span) * (H - padT - padB);
    geom = { W, H, padL, padR, padT, padB, X, Yv };

    let path = `M${X(0)},${Yv(pts[0].v)}`;
    for (let i = 1; i < pts.length; i++) path += `H${X(pts[i].d)}V${Yv(pts[i].v)}`;
    const z = Yv(0);
    const ticks = [1, 8, 15, 22, n].filter((v, i, a) => a.indexOf(v) === i);
    const lowD = C.days.find((d) => d.t === C.low.t)?.d ?? 0;

    let scrub = '';
    if (activeDay != null && C.days[activeDay]) {
      const dd = C.days[activeDay];
      const cx = X(dd.d);
      const cy = Yv(dd.end);
      scrub = `<line x1="${cx}" x2="${cx}" y1="${padT}" y2="${H - padB}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="3 3" opacity="0.6"/>
        <circle cx="${cx}" cy="${cy}" r="6" fill="${dd.end < 0 ? 'var(--bad)' : 'var(--acc)'}" stroke="var(--bg)" stroke-width="2.5"/>`;
    }

    s.innerHTML = `<defs><clipPath id="cfneg"><rect x="0" y="${z}" width="${W}" height="${Math.max(0, H - z)}"/></clipPath></defs>
      <line x1="${padL}" x2="${W - padR}" y1="${z}" y2="${z}" stroke="var(--rule)" stroke-width="1.5"/>
      <path d="${path}V${z}H${X(0)}Z" fill="var(--soft)"/>
      <path d="${path}V${z}H${X(0)}Z" fill="var(--badsoft)" clip-path="url(#cfneg)"/>
      <path d="${path}" fill="none" stroke="var(--acc)" stroke-width="2"/>
      ${W >= 520 ? `<text class="mv-svg" x="${padL - 8}" y="${Yv(hi) + 4}" text-anchor="end" font-size="12" fill="var(--mute)">${fmCompact(hi)}</text><text class="mv-svg" x="${padL - 8}" y="${z + 4}" text-anchor="end" font-size="12" fill="var(--mute)">${fmCompact(0)}</text>` : ''}
      ${ticks.map((t) => `<text x="${X(t)}" y="${H - 6}" text-anchor="middle" font-size="12" fill="var(--mute)">${W < 520 && t !== 1 && t !== n ? '' : lang === 'es' ? `${t} ${mShort(kp(cur)[1]).toLowerCase()}` : `${mShort(kp(cur)[1])} ${t}`}</text>`).join('')}
      <circle cx="${X(lowD)}" cy="${Yv(C.low.v)}" r="4.5" fill="${C.low.v < 0 ? 'var(--bad)' : 'var(--ink)'}" stroke="var(--bg)" stroke-width="2"/>
      ${scrub}`;
  };

  const pickAt = (clientX) => {
    if (!geom) return;
    const rect = s.getBoundingClientRect();
    const rx = clientX - rect.left;
    const frac = Math.max(0, Math.min(1, (rx - geom.padL) / Math.max(1, geom.W - geom.padL - geom.padR)));
    const idx = Math.max(0, Math.min(n - 1, Math.round(frac * n) - 1));
    if (idx !== activeDay) {
      activeDay = idx;
      draw();
      updateReadout(activeDay);
    }
  };

  const box = s.parentElement;
  if (box) {
    box.onpointerdown = (e) => { pickAt(e.clientX); };
    box.onpointermove = (e) => { if (e.pointerType === 'mouse' || e.buttons > 0) pickAt(e.clientX); };
    box.onpointerleave = () => { activeDay = null; draw(); updateReadout(null); };
  }

  cfRO = new ResizeObserver(draw);
  cfRO.observe(s);
  draw();
  updateReadout(null);
}

/* Interactive Home Money Bar segment inspector */
export function wireMoneyBar(root) {
  const mbar = root.querySelector('#mbar');
  const readout = root.querySelector('#mbarReadout');
  if (!mbar || !readout) return;
  let sel = null;

  const select = (cat, amt, pct) => {
    if (sel === cat) {
      sel = null;
      mbar.classList.remove('has-sel');
      root.querySelectorAll('[data-mseg]').forEach((el) => { el.classList.remove('sel'); el.setAttribute('aria-pressed', 'false'); });
      readout.hidden = true;
      return;
    }
    sel = cat;
    mbar.classList.add('has-sel');
    root.querySelectorAll('[data-mseg]').forEach((el) => {
      const on = el.dataset.mseg === cat;
      el.classList.toggle('sel', on);
      el.setAttribute('aria-pressed', String(on));
    });
    const isFree = cat === '__free';
    const label = isFree ? L('Left to assign', 'Por asignar') : tc(cat);
    readout.hidden = false;
    readout.innerHTML = `<span><b>${esc(label)}</b> · <b>${fm(amt)}</b> <span class="mute">(${pct}% ${L('of income', 'del ingreso')})</span></span>
      ${isFree ? `<button class="btn small" data-tab="plan" data-sub="expenses">${L('Assign money', 'Asignar dinero')}</button>` : `<button class="btn small" data-act="open-cat" data-id="${esc(cat)}">${L('View in Expenses', 'Ver en Gastos')} →</button>`}`;
  };

  root.querySelectorAll('[data-mseg]').forEach((el) => {
    el.onclick = () => select(el.dataset.mseg, +el.dataset.amt, +el.dataset.pct);
  });
}

/* Interactive Insights Reports monthly bar chart readout */
export function wireReportsChart(root) {
  const cols = [...root.querySelectorAll('[data-rcol]')];
  const readout = root.querySelector('#repReadout');
  if (!cols.length || !readout) return;

  const show = (btn) => {
    cols.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    const label = btn.dataset.label;
    const inc = +btn.dataset.inc;
    const plan = +btn.dataset.plan;
    const spent = +btn.dataset.spent;
    const left = r2(inc - spent);
    readout.innerHTML = `<span><b>${esc(label)}</b></span>
      <span>${L('Income', 'Ingresos')} <b>${fm(inc)}</b> · ${L('Planned', 'Previsto')} <b>${fm(plan)}</b> · ${L('Spent', 'Gastado')} <b>${fm(spent)}</b> · ${L('Left', 'Sobrante')} <b class="${left < 0 ? 'bad' : 'ok'}">${fm(left)}</b></span>`;
  };

  cols.forEach((b) => {
    b.onclick = () => show(b);
    b.onpointerenter = (e) => { if (e.pointerType === 'mouse') show(b); };
  });
  show(cols[cols.length - 1]);
}

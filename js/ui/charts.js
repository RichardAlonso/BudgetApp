/* Interactive charts: Cash Flow SVG touch/pointer scrubber, Money Bar inspector, Reports selector, Cash-Flow Sankey */
import { esc, fm, fmCompact, getLang, kp, kShort, L, mShort, r2, sDate, tc } from '../i18n.js';
import { cashflow, cfStart, sankeyData } from '../math.js';
import { Store } from '../storage.js';

let cfRO = null;
let skRO = null;
let nwRO = null;

export function disconnectCharts() {
  if (cfRO) { cfRO.disconnect(); cfRO = null; }
  if (skRO) { skRO.disconnect(); skRO = null; }
  if (nwRO) { nwRO.disconnect(); nwRO = null; }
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

/* Interactive zero-dependency SVG Cash-Flow Sankey chart (Income sources -> Budget -> Categories & Surplus) */
export function drawSankey(root) {
  const svg = root.querySelector('#sankeySvg');
  const readout = root.querySelector('#sankeyReadout');
  const dlBtn = root.querySelector('#sankeyDl');
  if (!svg) return;

  const ks = (svg.dataset.months || Store.cur).split(',').filter(Boolean);
  const data = sankeyData(Store.S, ks, Store.memo);
  if (!(data.totalFlow > 0) || !data.sources.length || !data.targets.length) return;

  let activeId = null;

  const trim = (str, max) => (str.length > max ? str.slice(0, max - 1) + '…' : str);
  const pctOf = (v) => (data.totalFlow > 0 ? Math.round((v / data.totalFlow) * 100) : 0);

  const setReadout = (item) => {
    if (!readout) return;
    if (!item) {
      readout.innerHTML = `<span class="mute">${L('Hover or tap any flow to see exact totals.', 'Pasa o toca cualquier flujo para ver los totales exactos.')}</span><span>${L('Total flow', 'Flujo total')}: <b class="mv">${fm(data.totalFlow)}</b></span>`;
      return;
    }
    const label = item.cat ? tc(item.cat) : item.label;
    readout.innerHTML = `<span><b>${esc(label)}</b></span><span><b class="mv">${fm(item.value)}</b> <span class="mute">(${pctOf(item.value)}% ${L('of total flow', 'del flujo total')})</span></span>`;
  };

  const ribbon = (x0, y0a, y0b, x1, y1a, y1b) => {
    const mx = (x0 + x1) / 2;
    return `M${x0},${y0a} C${mx},${y0a} ${mx},${y1a} ${x1},${y1a} L${x1},${y1b} C${mx},${y1b} ${mx},${y0b} ${x0},${y0b} Z`;
  };

  const renderSvg = () => {
    const W = Math.max(320, Math.round(svg.clientWidth || 720));
    const narrow = W < 540;
    const nodeW = narrow ? 10 : 12;
    const padT = 20;
    const padB = 20;
    const gutterL = narrow ? 98 : 168;
    const gutterR = narrow ? 110 : 186;
    const gap = 8;
    const minLabelGap = narrow ? 28 : 32;

    const maxRows = Math.max(data.sources.length, data.targets.length);
    const H = Math.max(240, maxRows * (minLabelGap + 6) + padT + padB);
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.style.height = `${H}px`;

    const availL = H - padT - padB - gap * Math.max(0, data.sources.length - 1);
    const availR = H - padT - padB - gap * Math.max(0, data.targets.length - 1);
    const hubH = Math.min(availL, availR);
    const hubY = padT + (H - padT - padB - hubH) / 2;

    const xL = gutterL;
    const xC = Math.round(gutterL + (W - gutterL - gutterR - nodeW) / 2);
    const xR = W - gutterR - nodeW;

    const scaleC = hubH / data.totalFlow;

    const layoutCol = (items, avail) => {
      const minH = 4;
      const extra = Math.max(0, avail - minH * items.length);
      let y = padT;
      let cy = hubY;
      return items.map((item) => {
        const h = minH + (item.value / data.totalFlow) * extra;
        const ch = item.value * scaleC;
        const node = { ...item, y, h, mid: y + h / 2, cy0: cy, cy1: cy + ch };
        y += h + gap;
        cy += ch;
        return node;
      });
    };

    const placeLabels = (nodes, minGap, minY, maxY) => {
      const ys = nodes.map((n) => n.mid);
      for (let i = 1; i < ys.length; i++) {
        if (ys[i] < ys[i - 1] + minGap) ys[i] = ys[i - 1] + minGap;
      }
      if (ys.length && ys[ys.length - 1] > maxY) {
        ys[ys.length - 1] = maxY;
        for (let i = ys.length - 2; i >= 0; i--) {
          if (ys[i] > ys[i + 1] - minGap) ys[i] = ys[i + 1] - minGap;
        }
      }
      if (ys.length && ys[0] < minY) {
        ys[0] = minY;
        for (let i = 1; i < ys.length; i++) {
          if (ys[i] < ys[i - 1] + minGap) ys[i] = ys[i - 1] + minGap;
        }
      }
      return ys;
    };

    const srcNodes = layoutCol(data.sources, availL);
    const tgtNodes = layoutCol(data.targets, availR);
    const srcLabelY = placeLabels(srcNodes, minLabelGap, padT + 8, H - padB - 14);
    const tgtLabelY = placeLabels(tgtNodes, minLabelGap, padT + 8, H - padB - 14);

    const maxCh = narrow ? 13 : 20;
    const fs = narrow ? 11 : 12.5;
    const fsSub = narrow ? 10 : 11;

    const pathsL = srcNodes.map((n) => {
      const dim = activeId && activeId !== `s:${n.id}`;
      return `<path class="sk-flow" data-sk="s:${esc(n.id)}" d="${ribbon(xL + nodeW, n.y, n.y + n.h, xC, n.cy0, n.cy1)}" fill="${esc(n.color)}" fill-opacity="${dim ? '0.12' : activeId === `s:${n.id}` ? '0.68' : '0.32'}"/>`;
    }).join('');

    const pathsR = tgtNodes.map((n) => {
      const dim = activeId && activeId !== `t:${n.id}`;
      return `<path class="sk-flow" data-sk="t:${esc(n.id)}" d="${ribbon(xC + nodeW, n.cy0, n.cy1, xR, n.y, n.y + n.h)}" fill="${esc(n.color)}" fill-opacity="${dim ? '0.12' : activeId === `t:${n.id}` ? '0.72' : '0.36'}"/>`;
    }).join('');

    const rectsL = srcNodes.map((n, i) => {
      const ly = srcLabelY[i];
      const lead = Math.abs(ly - n.mid) > 4
        ? `<line x1="${xL - 1}" y1="${n.mid}" x2="${xL - 8}" y2="${ly}" stroke="${esc(n.color)}" stroke-opacity="0.45" stroke-width="1"/>`
        : '';
      return `<g class="sk-node" data-sk="s:${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(n.label)}: ${esc(fm(n.value))} (${pctOf(n.value)}%)">
        <rect x="${xL}" y="${n.y}" width="${nodeW}" height="${n.h}" rx="3" fill="${esc(n.color)}"/>
        ${lead}
        <text x="${xL - 10}" y="${ly - 1}" text-anchor="end" font-size="${fs}" font-weight="600" fill="var(--ink)">${esc(trim(n.label, maxCh))}</text>
        <text class="mv-svg" x="${xL - 10}" y="${ly + 12}" text-anchor="end" font-size="${fsSub}" fill="var(--mute)">${fmCompact(n.value)} · ${pctOf(n.value)}%</text>
      </g>`;
    }).join('');

    const rectsR = tgtNodes.map((n, i) => {
      const ly = tgtLabelY[i];
      const lbl = n.cat ? tc(n.cat) : n.label;
      const lead = Math.abs(ly - n.mid) > 4
        ? `<line x1="${xR + nodeW + 1}" y1="${n.mid}" x2="${xR + nodeW + 8}" y2="${ly}" stroke="${esc(n.color)}" stroke-opacity="0.45" stroke-width="1"/>`
        : '';
      return `<g class="sk-node" data-sk="t:${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(lbl)}: ${esc(fm(n.value))} (${pctOf(n.value)}%)">
        <rect x="${xR}" y="${n.y}" width="${nodeW}" height="${n.h}" rx="3" fill="${esc(n.color)}"/>
        ${lead}
        <text x="${xR + nodeW + 10}" y="${ly - 1}" text-anchor="start" font-size="${fs}" font-weight="600" fill="var(--ink)">${esc(trim(lbl, maxCh))}</text>
        <text class="mv-svg" x="${xR + nodeW + 10}" y="${ly + 12}" text-anchor="start" font-size="${fsSub}" fill="var(--mute)">${fmCompact(n.value)} · ${pctOf(n.value)}%</text>
      </g>`;
    }).join('');

    const hub = `<rect x="${xC}" y="${hubY}" width="${nodeW}" height="${hubH}" rx="3" fill="var(--acc)"/>`;

    svg.innerHTML = `${pathsL}${pathsR}${hub}${rectsL}${rectsR}`;

    const lookup = new Map([
      ...srcNodes.map((n) => [`s:${n.id}`, n]),
      ...tgtNodes.map((n) => [`t:${n.id}`, n]),
    ]);

    const paintActive = () => {
      svg.querySelectorAll('.sk-flow').forEach((p) => {
        const id = p.dataset.sk;
        const isSrc = id.startsWith('s:');
        const op = !activeId ? (isSrc ? '0.32' : '0.36') : activeId === id ? (isSrc ? '0.68' : '0.72') : '0.12';
        p.setAttribute('fill-opacity', op);
      });
    };

    svg.querySelectorAll('[data-sk]').forEach((el) => {
      el.onpointerenter = (e) => {
        if (e.pointerType !== 'mouse') return;
        activeId = el.dataset.sk;
        paintActive();
        setReadout(lookup.get(activeId));
      };
      el.onclick = () => {
        activeId = activeId === el.dataset.sk ? null : el.dataset.sk;
        paintActive();
        setReadout(activeId ? lookup.get(activeId) : null);
      };
      el.onfocus = () => {
        activeId = el.dataset.sk;
        paintActive();
        setReadout(lookup.get(activeId));
      };
      el.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          el.onclick();
        }
      };
    });
  };

  svg.onpointerleave = () => {
    if (activeId) { activeId = null; renderSvg(); setReadout(null); }
  };

  if (dlBtn) {
    dlBtn.onclick = () => {
      const cs = getComputedStyle(document.documentElement);
      const bg = cs.getPropertyValue('--bg').trim() || '#ffffff';
      const ink = cs.getPropertyValue('--ink').trim() || '#14161a';
      const mute = cs.getPropertyValue('--mute').trim() || '#596168';
      const acc = cs.getPropertyValue('--acc').trim() || '#0b5d63';
      const clone = svg.cloneNode(true);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      const vb = (clone.getAttribute('viewBox') || '0 0 720 260').split(' ');
      const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      bgRect.setAttribute('width', vb[2]);
      bgRect.setAttribute('height', vb[3]);
      bgRect.setAttribute('fill', bg);
      clone.insertBefore(bgRect, clone.firstChild);
      let raw = new XMLSerializer().serializeToString(clone);
      raw = raw.replace(/var\(--ink\)/g, ink).replace(/var\(--mute\)/g, mute).replace(/var\(--acc\)/g, acc).replace(/var\(--bg\)/g, bg);
      const blob = new Blob([raw], { type: 'image/svg+xml;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u;
      a.download = `budget-flow-${Store.cur}.svg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 4000);
      Store.toast(L('Saved {name}', 'Guardado {name}', { name: `budget-flow-${Store.cur}.svg` }));
    };
  }

  skRO = new ResizeObserver(renderSvg);
  skRO.observe(svg);
  renderSvg();
  setReadout(null);
}

/* Interactive Net Worth SVG trend line/area chart (Assets, Liabilities, Net Worth over last 12 snapshots) */
export function drawNetWorth(root) {
  const svg = root.querySelector('#nwSvg');
  const readout = root.querySelector('#nwReadout');
  if (!svg) return;
  const hist = Object.entries(Store.S.settings.netWorthHistory || {})
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([k, v]) => ({ k, net: r2(v.net || 0), assets: r2(v.assets || 0), liabilities: r2(v.liabilities || 0) }));
  if (!hist.length) return;

  let activeIdx = hist.length - 1;

  const setReadout = (idx) => {
    if (!readout) return;
    const pt = hist[idx] || hist[hist.length - 1];
    readout.innerHTML = `<span><b>${esc(kShort(pt.k))}</b></span>
      <span>${L('Net', 'Neto')} <b class="mv ${pt.net < 0 ? 'bad' : 'ok'}">${fm(pt.net)}</b> · ${L('Assets', 'Activos')} <b class="mv">${fm(pt.assets)}</b> · ${L('Liabilities', 'Pasivos')} <b class="mv">${fm(pt.liabilities)}</b></span>`;
  };

  const renderSvg = () => {
    const W = Math.max(280, Math.round(svg.clientWidth || 420));
    const H = 180;
    const padL = 54;
    const padR = 14;
    const padT = 14;
    const padB = 26;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.style.height = `${H}px`;

    const allVals = hist.flatMap((p) => [p.net, p.assets, -p.liabilities, 0]);
    let lo = Math.min(...allVals);
    let hi = Math.max(...allVals);
    if (hi - lo < 1) { hi += 100; lo = Math.min(0, lo - 10); }
    const padSpan = (hi - lo) * 0.08;
    lo -= padSpan;
    hi += padSpan;

    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const xAt = (i) => (hist.length === 1 ? padL + plotW / 2 : padL + (i / (hist.length - 1)) * plotW);
    const yAt = (v) => padT + ((hi - v) / (hi - lo)) * plotH;
    const y0 = yAt(0);

    const poly = (fn) => hist.map((p, i) => `${xAt(i).toFixed(1)},${yAt(fn(p)).toFixed(1)}`).join(' ');
    const netPts = hist.map((p, i) => [xAt(i), yAt(p.net)]);
    const areaD = hist.length > 1
      ? `M${netPts[0][0].toFixed(1)},${y0.toFixed(1)} `
        + netPts.map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
        + ` L${netPts[netPts.length - 1][0].toFixed(1)},${y0.toFixed(1)} Z`
      : '';

    const ticks = [hi - padSpan, 0, lo + padSpan].filter((v, i, a) => i === 0 || Math.abs(v - a[i - 1]) > (hi - lo) * 0.15);
    const grid = ticks.map((v) => {
      const y = yAt(v);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--rule)" stroke-dasharray="${v === 0 ? '' : '3 3'}" stroke-width="1"/>
        <text class="mv-svg" x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="var(--mute)">${fmCompact(v)}</text>`;
    }).join('');

    const stepX = hist.length > 6 ? 2 : 1;
    const xLabels = hist.map((p, i) => {
      if (i !== hist.length - 1 && i % stepX !== 0) return '';
      return `<text x="${xAt(i).toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="10.5" fill="var(--mute)">${esc(kShort(p.k))}</text>`;
    }).join('');

    const dots = hist.map((p, i) => {
      const cx = xAt(i).toFixed(1);
      const cy = yAt(p.net).toFixed(1);
      const act = i === activeIdx;
      return `<g class="nw-pt" data-nw="${i}" tabindex="0" role="button" aria-label="${esc(kShort(p.k))}: ${esc(fm(p.net))}">
        <circle class="nw-dot" cx="${cx}" cy="${cy}" r="${act ? 5.5 : 3.5}" fill="${p.net < 0 ? 'var(--bad)' : 'var(--acc)'}" stroke="var(--panel)" stroke-width="2"/>
        <circle cx="${cx}" cy="${cy}" r="14" fill="transparent"/>
      </g>`;
    }).join('');

    svg.innerHTML = `${grid}
      ${areaD ? `<path d="${areaD}" fill="var(--acc)" fill-opacity="0.12"/>` : ''}
      ${hist.length > 1 ? `<polyline fill="none" stroke="#2f8f83" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="4 3" points="${poly((p) => p.assets)}"/>` : ''}
      ${hist.length > 1 && hist.some((p) => p.liabilities > 0) ? `<polyline fill="none" stroke="var(--bad)" stroke-opacity="0.55" stroke-width="1.5" stroke-dasharray="4 3" points="${poly((p) => -p.liabilities)}"/>` : ''}
      ${hist.length > 1 ? `<polyline fill="none" stroke="var(--acc)" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" points="${poly((p) => p.net)}"/>` : ''}
      ${dots}${xLabels}`;

    const pts = [...svg.querySelectorAll('[data-nw]')];
    const paintDot = (idx) => {
      activeIdx = idx;
      pts.forEach((g) => {
        g.querySelector('.nw-dot')?.setAttribute('r', +g.dataset.nw === activeIdx ? '5.5' : '3.5');
      });
      setReadout(idx);
    };

    pts.forEach((el) => {
      const idx = +el.dataset.nw;
      el.onpointerenter = (e) => {
        if (e.pointerType !== 'mouse') return;
        paintDot(idx);
      };
      el.onclick = () => paintDot(idx);
      el.onfocus = () => paintDot(idx);
      el.onkeydown = (e) => {
        if (e.key === 'ArrowLeft' && idx > 0) { e.preventDefault(); pts[idx - 1]?.focus(); }
        else if (e.key === 'ArrowRight' && idx < pts.length - 1) { e.preventDefault(); pts[idx + 1]?.focus(); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); paintDot(idx); }
      };
    });
  };

  nwRO = new ResizeObserver(renderSvg);
  nwRO.observe(svg);
  renderSvg();
  setReadout(activeIdx);
}


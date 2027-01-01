/* Cloud-powered screens: long-term Trends (Insights) and change history with month picker & diff restore (Account & sync) */
import { esc, fm, kLabel, kShort, L, tc } from '../i18n.js';
import { catColor, hasAny } from '../math.js';
import { Store } from '../storage.js';
import { authorTag, cachedReport, Cloud, loadActivity, loadReport, monthVersions, onCloudChange, restoreMonth } from '../sync.js';
import { diffMonthSnapshots } from '../sync-core.js';
import { closeModal, confirmDialog, openModal } from './modal.js';

export const TrendsUI = { months: 12, error: '' };

const ago = (iso) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return L('just now', 'ahora mismo');
  if (s < 3600) return L('{n} min ago', 'hace {n} min', { n: Math.round(s / 60) });
  if (s < 86400) return L('{n} h ago', 'hace {n} h', { n: Math.round(s / 3600) });
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const docLabel = (key) => (key === 'settings' ? L('Budget settings', 'Ajustes del presupuesto') : kLabel(key.slice(2)));
const catName = (c) => (c === '__daily' ? L('Daily, no budget line', 'Diario sin partida') : tc(c));
const pct = (n) => (n == null ? '' : `${n > 0 ? '▲' : n < 0 ? '▼' : '•'} ${Math.abs(n)}%`);

/* ---------- Insights → Trends across every month in the cloud ---------- */
export function cloudTrendsSection() {
  if (!Cloud.household) return '';
  if (Cloud.e2ee) {
    return `<section class="sect card-panel" id="cloudTrends">
      <div class="secthead"><h2>📈 ${L('Long-term trends', 'Tendencias a largo plazo')}</h2></div>
      <p class="mute" style="margin:0">🔐 ${L('Cloud trends are paused while zero-knowledge encryption is on so no amounts are stored unencrypted on the server. Use the local multi-month reports below.', 'Las tendencias en la nube se pausan mientras el cifrado de conocimiento cero está activo para no guardar montos sin cifrar en el servidor. Usa los informes locales de abajo.')}</p>
    </section>`;
  }
  const { data: r, fresh } = cachedReport(TrendsUI.months);
  const chips = [[12, L('12 months', '12 meses')], [24, L('24 months', '24 meses')], [0, L('All time', 'Todo')]]
    .map(([n, l]) => `<button class="fchip" data-trend="${n}" aria-pressed="${TrendsUI.months === n}">${l}</button>`).join('');
  const head = `<div class="secthead"><h2>📈 ${L('Long-term trends', 'Tendencias a largo plazo')}</h2><div class="fchips" role="group">${chips}</div></div>`;
  if (TrendsUI.error) return `<section class="sect card-panel" id="cloudTrends">${head}<p class="bad">${esc(TrendsUI.error)}</p></section>`;
  if (!r) return `<section class="sect card-panel" id="cloudTrends" data-loading="1">${head}<p class="mute">${L('Loading your history from the cloud…', 'Cargando tu historial desde la nube…')}</p></section>`;
  if (!r.months || !r.months.length) {
    return `<section class="sect card-panel" id="cloudTrends">${head}<p class="mute">${L('Trends appear here once a month of your budget has synced.', 'Las tendencias aparecen aquí cuando se sincronice un mes de tu presupuesto.')}</p></section>`;
  }
  const t = r.totals || {};
  const months = r.months;
  const mx = Math.max(1, ...months.map((m) => Math.max(+m.income || 0, +m.spent || 0)));
  const bars = months.map((m) => {
    const net = (+m.income || 0) - (+m.spent || 0);
    return `<div class="tbar" title="${esc(kLabel(m.month))}: ${esc(L('income', 'ingresos'))} ${fm(m.income)}, ${esc(L('spent', 'gastado'))} ${fm(m.spent)}"><div class="tbar-cols"><i class="ti" style="height:${(m.income / mx) * 100}%"></i><i class="ts${m.spent > m.income ? ' over' : ''}" style="height:${(m.spent / mx) * 100}%"></i></div><b class="${net < 0 ? 'bad' : 'ok'}">${net < 0 ? '−' : '+'}${fm(Math.abs(net)).replace(/\.\d+$/, '')}</b><span>${esc(kShort(m.month).replace(' 20', ' ’'))}</span></div>`;
  }).join('');
  const cats = (r.categories || []).filter((c) => c.cat !== 'Savings').slice(0, 8);
  const cmx = Math.max(1, ...cats.map((c) => +c.avg || 0));
  const catRows = cats.map((c) => `<div class="brow"><span><i class="dot" style="background:${esc(c.cat === '__daily' ? '#7d8790' : catColor(Store.S, c.cat))}"></i> ${esc(catName(c.cat))}</span><div class="track"><i style="width:${((+c.avg || 0) / cmx) * 100}%;background:${esc(c.cat === '__daily' ? '#7d8790' : catColor(Store.S, c.cat))}"></i></div><small>${fm(c.avg)}/${L('mo', 'mes')}${c.change_pct != null ? ` <span class="${c.change_pct > 5 ? 'bad' : c.change_pct < -5 ? 'ok' : 'mute'}" title="${esc(L('Last 3 months compared with the 3 before', 'Últimos 3 meses frente a los 3 anteriores'))}">${pct(c.change_pct)}</span>` : ''}</small></div>`).join('');
  const members = (r.members || []).filter((m) => m.total > 0);
  const memTot = members.reduce((s, m) => s + +m.total, 0) || 1;
  const me = authorTag();
  const memberRows = members.length > 1 || (members.length === 1 && members[0].tag)
    ? `<div class="tcard"><h3>👫 ${L('Who spent what (Daily)', 'Quién gastó qué (Diario)')}</h3>${members.map((m) => `<div class="brow"><span>${esc(m.tag ? (m.tag === me ? L('You', 'Tú') : m.name || L('Partner', 'Pareja')) : L('Before sharing', 'Antes de compartir'))}</span><div class="track"><i style="width:${(m.total / memTot) * 100}%;background:${m.tag === me ? 'var(--acc)' : '#c08a2b'}"></i></div><small>${fm(m.total)} · ${Math.round((m.total / memTot) * 100)}%</small></div>`).join('')}</div>`
    : '';
  const merch = (r.merchants || []).slice(0, 6);
  const merchRows = merch.length
    ? `<div class="tcard"><h3>🏪 ${L('Where the money goes', 'A dónde va el dinero')}</h3><ol class="tlist">${merch.map((m) => `<li><span>${esc(m.name)}</span><span class="mute">${L('{n}×', '{n}×', { n: m.n })}</span><b>${fm(m.amt)}</b></li>`).join('')}</ol></div>`
    : '';
  const y = r.yoy;
  const yoy = y && +y.last_year_spent > 0
    ? (() => { const d = Math.round(((+y.spent - +y.last_year_spent) / +y.last_year_spent) * 100); return `<div class="fig"><b class="${d > 0 ? 'bad' : 'ok'}">${pct(d)}</b><span>${L('Spending vs {m} last year', 'Gasto vs {m} del año pasado', { m: esc(kShort(y.month).split(' ')[0]) })}</span></div>`; })()
    : `<div class="fig"><b>${r.streak || 0}</b><span>${L('Months in a row with money left over', 'Meses seguidos con dinero sobrante')}</span></div>`;
  const nw = r.net_worth && r.net_worth.change != null && months.length > 1
    ? `<p class="mute" style="margin:10px 0 0">💼 ${L('Net worth went from {a} to {b} ({c}).', 'El patrimonio neto pasó de {a} a {b} ({c}).', { a: fm(r.net_worth.first), b: fm(r.net_worth.last), c: `${r.net_worth.change >= 0 ? '+' : '−'}${fm(Math.abs(r.net_worth.change))}` })}</p>`
    : '';
  const bw = r.best && r.worst && months.length > 2
    ? `<p class="mute" style="margin:6px 0 0">🏆 ${L('Best month: {b} ({bn}). Toughest: {w} ({wn}).', 'Mejor mes: {b} ({bn}). Más difícil: {w} ({wn}).', { b: esc(kLabel(r.best.month)), bn: `${+r.best.net >= 0 ? '+' : '−'}${fm(Math.abs(r.best.net))}`, w: esc(kLabel(r.worst.month)), wn: `${+r.worst.net >= 0 ? '+' : '−'}${fm(Math.abs(r.worst.net))}` })}</p>`
    : '';
  return `<section class="sect card-panel" id="cloudTrends"${fresh ? '' : ' data-stale="1"'}>${head}
    <p class="mute" style="margin:-4px 0 10px;font-size:13px">☁️ ${L('{a} – {b} · every month from all your devices{shared}', '{a} – {b} · todos los meses de todos tus dispositivos{shared}', { a: esc(kShort(r.from)), b: esc(kShort(r.to)), shared: Cloud.members.length > 1 ? L(' and your partner', ' y tu pareja') : '' })}</p>
    <div class="figs cf3 f4">
      <div class="fig"><b>${fm(t.avg_spent)}</b><span>${L('Average spent / month', 'Gasto promedio / mes')}</span></div>
      <div class="fig"><b>${t.savings_rate || 0}%</b><span>${L('Of income saved', 'Del ingreso ahorrado')}</span></div>
      <div class="fig"><b class="${+t.yearly_savings_pace < 0 ? 'bad' : 'ok'}">${+t.yearly_savings_pace < 0 ? '−' : ''}${fm(Math.abs(t.yearly_savings_pace || 0))}</b><span>${L('Left over per year at this pace', 'Sobrante al año a este ritmo')}</span></div>
      ${yoy}
    </div>
    <div class="tbars" role="img" aria-label="${esc(L('Income and spending by month', 'Ingresos y gastos por mes'))}">${bars}</div>
    <ul class="legend"><li><i class="dot" style="background:var(--acc)"></i>${L('Income', 'Ingresos')}</li><li><i class="dot" style="background:#c08a2b"></i>${L('Spent', 'Gastado')}</li><li>${L('Number = left over', 'Número = sobrante')}</li></ul>
    ${nw}${bw}
    <div class="tgrid">
      <div class="tcard"><h3>🧾 ${L('Average per month, and the trend', 'Promedio al mes y tendencia')}</h3>${catRows || `<p class="mute">${L('No spending yet.', 'Aún no hay gastos.')}</p>`}</div>
      ${memberRows}${merchRows}
    </div>
  </section>`;
}

/* Loads the report after Insights is drawn, then redraws just this section */
export function wireCloudTrends(root, rerender) {
  const box = root.querySelector('#cloudTrends');
  if (!box) return;
  box.querySelectorAll('[data-trend]').forEach((b) => (b.onclick = () => {
    TrendsUI.months = +b.dataset.trend;
    TrendsUI.error = '';
    rerender();
  }));
  if (!box.dataset.loading && !box.dataset.stale) return;
  const before = JSON.stringify(cachedReport(TrendsUI.months).data);
  loadReport(TrendsUI.months)
    .then((data) => {
      const wasError = TrendsUI.error;
      TrendsUI.error = '';
      if (box.isConnected && (wasError || JSON.stringify(data) !== before)) rerender();
    })
    .catch((err) => {
      if (!box.dataset.loading) return; // keep showing the last report
      TrendsUI.error = (err && err.message) || L('Could not load trends right now.', 'No se pudieron cargar las tendencias ahora.');
      if (box.isConnected) rerender();
    });
}

/* ---------- Account & sync → Recent activity and version history ---------- */
export function activityBox() {
  return `<h3 class="seth">🕘 ${L('Recent activity', 'Actividad reciente')}</h3>
    <div id="cActivity" class="cloud-activity"><p class="mute">${L('Loading…', 'Cargando…')}</p></div>`;
}

let activityCache = { at: 0, hid: null, rows: null };
onCloudChange(() => {
  if (!Cloud.household || Cloud.household.id !== activityCache.hid) {
    activityCache = { at: 0, hid: Cloud.household?.id || null, rows: null };
  }
});

export function wireActivity(d) {
  const box = d.querySelector('#cActivity');
  if (!box) return;
  const hid = Cloud.household?.id || null;
  const fresh = activityCache.rows && activityCache.hid === hid && Date.now() - activityCache.at < 15000;
  const load = fresh ? Promise.resolve(activityCache.rows) : loadActivity(15).then((rows) => { activityCache = { at: Date.now(), hid, rows }; return rows; });
  load.then((rows) => {
    if (!box.isConnected) return;
    if (!rows.length) { box.innerHTML = `<p class="mute">${L('Nothing yet. Changes from every device show up here.', 'Nada aún. Aquí aparecen los cambios de cada dispositivo.')}</p>`; return; }
    const me = Cloud.user?.id;
    box.innerHTML = `<ul class="cloud-feed">${rows.map((r) => `<li><span class="av" aria-hidden="true">${esc(((r.changed_by === me ? L('You', 'Tú') : r.changed_by_name) || '?').slice(0, 1).toUpperCase())}</span><span><b>${esc(r.changed_by === me ? L('You', 'Tú') : r.changed_by_name || L('Someone', 'Alguien'))}</b> ${r.deleted ? L('cleared', 'borró') : L('updated', 'actualizó')} ${esc(docLabel(r.doc_key))}</span><span class="mute">${esc(ago(r.changed_at))}</span></li>`).join('')}</ul>
      <p class="mute" style="font-size:13px;margin:6px 0 0">${L('Made a mistake? Open a month’s history to put back an earlier copy.', '¿Te equivocaste? Abre el historial de un mes para recuperar una copia anterior.')} <button type="button" class="link" id="cHistory">${L('Month history', 'Historial del mes')} →</button></p>`;
    box.querySelector('#cHistory').onclick = () => historyModal(Store.cur);
  }).catch((err) => { if (box.isConnected) box.innerHTML = `<p class="bad">${esc((err && err.message) || '')}</p>`; });
}

function describe(data) {
  if (!data) return L('Empty', 'Vacío');
  const n = (a) => (Array.isArray(a) ? a.length : 0);
  const spent = (data.daily || []).reduce((s, x) => s + (x.refund ? -1 : 1) * (+x.amt || 0), 0);
  return L('{i} income · {e} bills · {d} daily ({amt})', '{i} ingresos · {e} gastos · {d} diarios ({amt})', { i: n(data.incomes), e: n(data.expenses), d: n(data.daily), amt: fm(spent) });
}

function formatDiff(curM, snapM) {
  const df = diffMonthSnapshots(curM, snapM);
  if (df.same) return L('Matches current copy', 'Igual a la copia actual');
  const parts = [];
  if (df.addedExp.length) parts.push(`+${df.addedExp.length} ${L('bills', 'gastos')} (${df.addedExp.slice(0, 2).join(', ')})`);
  if (df.removedExp.length) parts.push(`−${df.removedExp.length} ${L('bills', 'gastos')} (${df.removedExp.slice(0, 2).join(', ')})`);
  if (df.changedExp.length) parts.push(`${df.changedExp.length} ${L('edited', 'editados')} (${df.changedExp.slice(0, 2).map((x) => x.name).join(', ')})`);
  if (df.dailyCountDelta !== 0 || Math.abs(df.dailyAmtDelta) > 0.004) {
    const sign = df.dailyAmtDelta >= 0 ? '+' : '−';
    parts.push(`${L('Daily', 'Diario')} ${df.dailyCountDelta >= 0 ? '+' : ''}${df.dailyCountDelta} (${sign}${fm(Math.abs(df.dailyAmtDelta))})`);
  }
  return parts.join(' · ') || L('Minor changes', 'Cambios menores');
}

export function historyModal(initialK) {
  let k = initialK || Store.cur;
  const monthOpts = [...new Set([k, Store.cur, ...Object.keys(Store.S.months || {}).filter((mk) => hasAny(Store.S.months[mk]))])].sort().reverse();
  const memberName = (uid) => {
    if (uid === Cloud.user?.id) return L('You', 'Tú');
    return Cloud.members.find((m) => m.user_id === uid)?.display_name || L('Partner', 'Pareja');
  };
  const draw = (d) => {
    d.innerHTML = `<div class="secthead" style="margin-bottom:8px">
      <h2 id="dlgTitle" style="margin:0">🕘 ${L('History of {m}', 'Historial de {m}', { m: esc(kLabel(k)) })}</h2>
      <select id="hMonth" aria-label="${L('Choose month', 'Elegir mes')}" style="width:auto">${monthOpts.map((mk) => `<option value="${esc(mk)}"${mk === k ? ' selected' : ''}>${esc(kLabel(mk))}</option>`).join('')}</select>
    </div>
    <p class="mute" style="margin:0 0 10px">${L('The cloud keeps the last 30 copies of each month. Putting one back is a normal change: your partner gets it too, and you can undo it.', 'La nube guarda las últimas 30 copias de cada mes. Recuperar una es un cambio normal: tu pareja también lo recibe y puedes deshacerlo.')}</p>
    <div id="hList"><p class="mute">${L('Loading…', 'Cargando…')}</p></div>
    <div class="actions"><span class="sp"></span><button class="btn primary" data-close>${L('Close', 'Cerrar')}</button></div>`;
    d.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeModal));
    d.querySelector('#hMonth').onchange = (e) => { k = e.target.value; draw(d); };
    const box = d.querySelector('#hList');
    const curMonthData = Store.S.months[k] || null;
    monthVersions(k).then((rows) => {
      if (!box.isConnected) return;
      if (!rows.length) { box.innerHTML = `<p class="mute">${L('No earlier copies of this month yet.', 'Aún no hay copias anteriores de este mes.')}</p>`; return; }
      box.innerHTML = `<ul class="cloud-feed">${rows.map((v, i) => {
        const sub = v.locked ? L('Encrypted (unlock to preview)', 'Cifrado (desbloquea para ver)') : v.deleted ? L('Month cleared', 'Mes borrado') : `${describe(v.data)} · ${formatDiff(curMonthData, v.data)}`;
        return `<li><span><b>${esc(ago(v.saved_at))}</b> · ${esc(memberName(v.saved_by))}<br><span class="mute" style="font-size:13px">${esc(sub)}</span></span>${v.locked ? '' : `<button type="button" class="btn small" data-restore="${i}">${L('Put back', 'Recuperar')}</button>`}</li>`;
      }).join('')}</ul>`;
      box.querySelectorAll('[data-restore]').forEach((b) => (b.onclick = () => {
        const v = rows[+b.dataset.restore];
        const diffSummary = v.deleted ? L('Month cleared', 'Mes borrado') : `${describe(v.data)} · ${formatDiff(curMonthData, v.data)}`;
        confirmDialog({
          title: L('Put back this copy of {m}?', '¿Recuperar esta copia de {m}?', { m: kLabel(k) }),
          message: L('{m} will look exactly like it did then. You can undo this.', '{m} quedará exactamente como estaba entonces. Puedes deshacerlo.', { m: kLabel(k) }),
          detail: diffSummary,
          danger: false,
          confirmLabel: L('Put back', 'Recuperar'),
          onConfirm: () => {
            restoreMonth(k, v.deleted ? null : v.data);
            Store.toast(L('{m} restored.', '{m} recuperado.', { m: kLabel(k) }));
          },
        });
      }));
    }).catch((err) => { if (box.isConnected) box.innerHTML = `<p class="bad">${esc((err && err.message) || '')}</p>`; });
  };
  openModal('', (d) => draw(d), true);
}

/* Hub 2: Daily Spending Calendar, search & receipt filter, heatmap, day panel with inline math + voice Quick-Add, drafts, receipts */
import {
  addM, cap, dayN, dfmt, dim, ds, esc, fDate, fm, fmCompact, getLang, getToday, getTodayStr,
  kLabel, kp, kShort, L, lDate, pd, plural, pluralWord, r2, rcN, sDate, wdShort, wk0,
} from '../i18n.js';
import {
  actv, catColor, dailyMap, dailyStatus, dcName, dcOf, dueRecurringFavs, getMonth, limitState, lineName, linkSid, monthPace, planned,
  signedAmt, suggestMerchants, totals,
} from '../math.js';
import { guessDailyCategory } from '../csv.js';
import { rcGallery, rcThumb } from '../receipts.js';
import { Store } from '../storage.js';
import { authorTag, Cloud, isShared, memberName } from '../sync.js';
import { addDaily, catChips, clearDraft, DRAFT_QA_KEY, favRow, linkText, loadDraft, parseAmountField, saveDraft, wireMathInput } from '../ui/forms.js';
import { parseVoiceExpense, startVoiceCapture, supportsVoice } from '../voice.js';
import { editIcon, greetingCard, limitBox } from './home.js';

/* In a shared budget, show who added an entry when it wasn't you */
function byWho(x) {
  if (!x.by || !isShared() || x.by === authorTag()) return '';
  const n = memberName(x.by);
  return n ? ` · <span class="by">${L('by {name}', 'por {name}', { name: esc(n) })}</span>` : '';
}

function accLabel(S, accId) {
  if (!accId) return '';
  const a = (S.settings.accounts || []).find((x) => x.id === accId);
  return a ? ` · <span class="by">${esc(a.name)}</span>` : '';
}

export const DailyUI = {
  selDay: null,
  calCat: '',
  byFilter: '', // '' = all | author tag
  qaCat: null,
  qaRefund: false,
  qaManualCat: false,
  qaRc: [],
  q: '',
  onlyRc: false,
  searchAll: false,
  bulkIds: new Set(),
};

function searchMatches(S, cur, lang) {
  const q = DailyUI.q.trim().toLowerCase();
  const keys = DailyUI.searchAll ? Object.keys(S.months).sort().reverse() : [cur];
  const out = [];
  for (const k of keys) {
    const list = S.months[k]?.daily || [];
    for (const x of list) {
      if (DailyUI.calCat && x.cat !== DailyUI.calCat) continue;
      if (DailyUI.byFilter && x.by !== DailyUI.byFilter) continue;
      if (DailyUI.onlyRc && !(x.rc && x.rc.length)) continue;
      if (q) {
        const dc = dcOf(S, x.cat);
        const acc = x.acc ? (S.settings.accounts || []).find((a) => a.id === x.acc)?.name || '' : '';
        const hay = `${x.note || ''} ${dcName(dc, lang)} ${acc} ${x.date} ${x.amt} ${fm(x.amt)} ${x.refund ? 'refund reembolso' : ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      out.push({ k, x });
    }
  }
  out.sort((a, b) => b.x.date.localeCompare(a.x.date));
  return out;
}

export function vDaily() {
  const S = Store.S;
  const cur = Store.cur;
  const lang = getLang();
  const now = getToday();
  const todayStr = getTodayStr(now);
  const [y, mo] = kp(cur);
  const n = dim(y, mo);
  const D = dailyMap(S, cur, Store.memo);
  const st = dailyStatus(S, cur, now, Store.memo);

  if (!DailyUI.selDay || DailyUI.selDay.slice(0, 7) !== cur) {
    DailyUI.selDay = todayStr.slice(0, 7) === cur ? todayStr : ds(Date.UTC(y, mo, 1));
  }
  if (!DailyUI.qaCat || !S.settings.dcats.some((x) => x.id === DailyUI.qaCat)) {
    DailyUI.qaCat = dcOf(S, S.settings.lastCat).id;
  }

  const off = (new Date(Date.UTC(y, mo, 1)).getUTCDay() - wk0() + 7) % 7;
  const val = (d) => { const b = D.byDay[d]; return b ? (DailyUI.calCat ? (b.cats[DailyUI.calCat] || 0) : b.sum) : 0; };
  const mx = Math.max(1, ...Object.keys(D.byDay).map((d) => Math.max(0, val(d))));
  const heat = S.settings.calHeat;

  let cells = wdShort().map((w) => `<div class="dh" aria-hidden="true">${w}</div>`).join('') + '<div class="dcell blank"></div>'.repeat(off);
  for (let d = 1; d <= n; d++) {
    const key = ds(Date.UTC(y, mo, d));
    const b = D.byDay[key];
    const v = val(key);
    const hasActivity = !!(b && (DailyUI.calCat ? b.items.some((x) => x.cat === DailyUI.calCat) : b.n > 0));
    const stamps = b
      ? Object.entries(b.cats).sort((a, c) => Math.abs(c[1]) - Math.abs(a[1])).filter(([id]) => !DailyUI.calCat || id === DailyUI.calCat).slice(0, 3).map(([id]) => `<span>${esc(dcOf(S, id).emoji)}</span>`).join('')
      : '';
    const cls = ['dcell', key === todayStr ? 'today' : '', key === DailyUI.selDay ? 'sel' : '', hasActivity ? 'has' : '', DailyUI.calCat && b && !hasActivity ? 'dimd' : '', key > todayStr ? 'future' : ''].filter(Boolean).join(' ');
    const lab = `${fDate(Date.UTC(y, mo, d))}: ${b ? `${fm(b.sum)}, ${b.n} ${plural(b.n, 'expense', 'expenses', 'gasto', 'gastos')}` : L('nothing spent', 'sin gastos')}`;
    const vDisp = hasActivity ? (v < -0.004 ? `+${fm(-v)}` : fm(v)) : '';
    const vShort = hasActivity ? (v < -0.004 ? `+${fmCompact(-v)}` : fmCompact(v)) : '';
    cells += `<button class="${cls}" data-act="day" data-id="${key}" aria-label="${esc(lab)}" aria-pressed="${key === DailyUI.selDay}"${heat && v > 0 ? ` style="--hp:${Math.round(10 + (v / mx) * 50)}%"` : ''}><span class="dd">${d}</span><span class="stamps" aria-hidden="true">${stamps}</span><span class="damt${v < -0.004 ? ' ok' : ''}">${hasActivity ? `<span class="full">${vDisp}</span><span class="short">${vShort}</span>` : ''}</span></button>`;
  }

  const elapsed = st.isNow ? now.getDate() : cur < todayStr.slice(0, 7) ? n : 0;
  const avg = elapsed ? r2(D.total / elapsed) : 0;
  const big = Object.entries(D.byDay).filter(([, b]) => b.sum > 0).sort((a, b) => b[1].sum - a[1].sum)[0];
  const pct = st.plan > 0 ? Math.min(100, Math.max(0, (st.spent / st.plan) * 100)) : 0;

  const budgetFig = st.lines.length
    ? `<div class="fig"><b class="${st.left < 0 ? 'bad' : ''}">${fm(Math.abs(st.left))}</b><span>${st.left < 0 ? L('over the daily budget', 'por encima del presupuesto') : L('left of {amt}', 'disponible de {amt}', { amt: `<span class="mv">${fm(st.plan)}</span>` })}</span><div class="mini"><i style="width:${pct}%;${st.left < 0 ? 'background:var(--bad)' : ''}"></i></div></div>`
    : `<div class="fig"><b>—</b><span>${L('No daily budget yet', 'Sin presupuesto diario')} · <button class="link" data-act="settings-daily" style="color:var(--acc)">${L('Set one', 'Fijar')}</button></span></div>`;
  const paceFig = st.perDay
    ? `<div class="fig"><b>${fm(st.perDay)}</b><span>${L('a day for the next {days}', 'al día durante {days} más', { days: dayN(st.daysLeft) })}</span></div>`
    : `<div class="fig"><b>${fm(avg)}</b><span>${L('Average per day', 'Promedio por día')}</span></div>`;

  const sd = D.byDay[DailyUI.selDay];
  const items = sd ? [...sd.items].filter((x) => !DailyUI.byFilter || x.by === DailyUI.byFilter) : [];
  const dayList = items.length
    ? `<ul class="dentries">${items.map((x) => {
      const dc = dcOf(S, x.cat);
      const isRef = !!x.refund;
      return `<li><span class="dbadge" style="--c:${esc(dc.color)}" aria-hidden="true">${esc(dc.emoji)}</span><div><b>${esc(x.note || dcName(dc, lang))}${isRef ? ` <span class="badge ref">↩ ${L('Refund', 'Reembolso')}</span>` : ''}</b><span class="mute">${esc(dcName(dc, lang))}${byWho(x)}${accLabel(S, x.acc)}${linkSid(S, cur, x.cat) ? '' : ` · ${L('no budget line', 'sin partida')}`}${x.rc && x.rc.length ? ` <button class="rcchip" data-act="rcv" data-id="${esc(x.id)}" aria-label="${L('View', 'Ver')} ${rcN(x.rc.length)}">🧾${x.rc.length > 1 ? ' ' + x.rc.length : ''}</button>` : ''}</span></div><span class="num${isRef ? ' ok' : ''}">${isRef ? '+' : ''}${fm(Math.abs(x.amt))}</span>${isRef ? '<span></span>' : `<button class="iconb star" data-act="mkfav" data-id="${esc(x.id)}" aria-label="${L('Save as favorite', 'Guardar como favorito')}" title="${L('Save as favorite', 'Guardar como favorito')}">☆</button>`}<button class="iconb" data-act="dedit" data-id="${esc(x.id)}" aria-label="${L('Edit', 'Editar')}">${editIcon}</button><button class="iconb" data-act="ddel" data-id="${esc(x.id)}" aria-label="${L('Delete', 'Eliminar')}">×</button></li>`;
    }).join('')}</ul>`
    : `<p class="mute dempty">${DailyUI.selDay > todayStr ? L('Nothing planned for this day.', 'Nada previsto para este día.') : L('No spending this day. A good day!', 'Sin gastos este día. ¡Buen día!')}</p>`;

  const qaDraft = loadDraft(DRAFT_QA_KEY);
  const hasVoice = supportsVoice();
  const merchants = suggestMerchants(S, 30);
  const merchList = merchants.length
    ? `<datalist id="qaMerch">${merchants.map((m) => `<option value="${esc(m.note)}"></option>`).join('')}</datalist>`
    : '';

  const panel = `<aside class="daypanel" id="daypanel" aria-live="polite">
    <div class="dphead"><div><p class="kicker">${DailyUI.selDay === todayStr ? L('Today', 'Hoy') : cap(dfmt(pd(DailyUI.selDay), { weekday: 'long' }))}</p><h3>${cap(dfmt(pd(DailyUI.selDay), { month: 'long', day: 'numeric' }))}</h3></div><div class="dptot${sd && sd.sum < -0.004 ? ' ok' : ''}">${sd && sd.sum < -0.004 ? '+' + fm(-sd.sum) : fm(sd ? sd.sum : 0)}</div></div>
    ${dayList}
    ${favRow('data-pfav')}
    <form id="qa" class="qa" novalidate>
      <label class="bigamt math-wrap">
        <span class="qa-labrow"><span>${DailyUI.qaRefund ? L('Add refund to this day', 'Añadir reembolso a este día') : L('Add to this day', 'Añadir a este día')} <span class="hint">${L('e.g. 14.50 or 36/2', 'p. ej. 14.50 o 36/2')}</span></span><span class="row" style="gap:6px"><button type="button" class="fchip sm ref-btn" id="qarefund" aria-pressed="${DailyUI.qaRefund}" title="${L('Log a refund or reimbursement that reduces spending', 'Registrar un reembolso que descuenta del gasto')}">↩ ${L('Refund', 'Reembolso')}</button>${hasVoice ? `<button type="button" class="fchip voice-btn sm" id="qavoice" aria-pressed="false" title="${L('Speak an expense (e.g. 14.50 coffee Starbucks)', 'Dicta un gasto (p. ej. 14.50 café Starbucks)')}">🎤 ${L('Voice', 'Voz')}</button>` : ''}</span></span>
        <input name="amt" type="text" inputmode="decimal" value="${esc(qaDraft?.amt || '')}" placeholder="0.00" aria-label="${L('Amount', 'Monto')}">
        <span id="qamath" class="math-prev" hidden></span>
      </label>
      ${catChips(DailyUI.qaCat, 'qcat')}
      <div class="qarow">
        <input name="note" maxlength="60" list="qaMerch" autocomplete="off" value="${esc(qaDraft?.note || '')}" placeholder="${L('Note (optional)', 'Nota (opcional)')}" aria-label="${L('Note', 'Nota')}">
        <label class="btn icon rcq${DailyUI.qaRc.length ? ' on' : ''}" title="${L('Add a receipt photo', 'Añadir foto del recibo')}"><input type="file" accept="image/*,application/pdf" data-qarc hidden><span aria-hidden="true">📷</span><span class="vh">${L('Add a receipt photo', 'Añadir foto del recibo')}</span></label>
        <button class="btn primary">${L('Add', 'Añadir')}</button>
      </div>
      ${merchList}
      ${DailyUI.qaRc.length ? `<div class="qarc">${DailyUI.qaRc.map((id, i) => `<span class="rcwrap">${rcThumb(id, 'tabindex="-1"', L('Receipt', 'Recibo'))}<button type="button" class="rcx" data-act="qarc-x" data-id="${i}" aria-label="${L('Remove receipt', 'Quitar recibo')}">×</button></span>`).join('')}<span class="mute">${L('Attached to the next expense you add', 'Se adjunta al próximo gasto que añadas')}</span></div>` : ''}
      <p class="mute linkhint"><span id="qalh">${esc(linkText(cur, DailyUI.qaCat))}</span> · <button type="button" class="link" data-act="settings-daily" style="color:var(--acc)">${L('Link', 'Vincular')}</button></p>
      <p class="bad" id="qaerr" hidden></p>
    </form>
  </aside>`;

  const hasSearch = Boolean(DailyUI.q.trim() || DailyUI.onlyRc || DailyUI.searchAll || DailyUI.byFilter);
  let searchBox = '';
  if (hasSearch) {
    const found = searchMatches(S, cur, lang);
    const sum = r2(found.reduce((s, r) => s + signedAmt(r.x), 0));
    const shown = found.slice(0, 60);
    const shownIds = new Set(shown.map((r) => r.x.id));
    for (const id of [...DailyUI.bulkIds]) if (!shownIds.has(id)) DailyUI.bulkIds.delete(id);
    const selN = DailyUI.bulkIds.size;
    const allSel = shown.length > 0 && selN === shown.length;
    const catOpts = S.settings.dcats.map((dc) => `<option value="${esc(dc.id)}">${esc(dc.emoji)} ${esc(dcName(dc, lang))}</option>`).join('');
    const bulkBar = shown.length
      ? `<div class="dbulk-bar">
          <label class="check" style="font-size:13.5px"><input type="checkbox" data-dbulk-all="1"${allSel ? ' checked' : ''}> ${L('Select all', 'Seleccionar todo')}</label>
          ${selN ? `<span class="mute" style="font-size:13px">${L('{n} selected', '{n} seleccionados', { n: selN })}</span>
            <select id="dbulkCat" aria-label="${L('Move to category', 'Mover a categoría')}">${catOpts}</select>
            <button type="button" class="btn small" data-act="dbulk-move">${L('Move', 'Mover')}</button>
            <button type="button" class="btn small danger" data-act="dbulk-del">${L('Delete', 'Eliminar')}</button>` : ''}
        </div>`
      : '';
    searchBox = `<section class="dsearch-res">
      <div class="ftitle">
        <h3>${L('Matching expenses', 'Gastos encontrados')} <span class="mute">${found.length} · <span class="mv">${fm(sum)}</span>${DailyUI.searchAll ? ` · ${L('All months', 'Todos los meses')}` : ''}</span></h3>
        <button class="link" data-act="dclear" style="color:var(--acc)">${L('Clear filters', 'Quitar filtros')}</button>
      </div>
      ${bulkBar}
      ${found.length
        ? `<ul class="dentries dsearch-bulk">${shown.map(({ k, x }) => {
          const dc = dcOf(S, x.cat);
          const isRef = !!x.refund;
          const chk = DailyUI.bulkIds.has(x.id);
          const dateLabel = k === cur ? sDate(pd(x.date)) : lDate(pd(x.date));
          return `<li><input type="checkbox" class="dbulk-cb" data-dbulk="${esc(x.id)}"${chk ? ' checked' : ''} aria-label="${esc(x.note || dcName(dc, lang))}"><span class="dbadge" style="--c:${esc(dc.color)}" aria-hidden="true">${esc(dc.emoji)}</span><div><b>${esc(x.note || dcName(dc, lang))}${isRef ? ` <span class="badge ref">↩ ${L('Refund', 'Reembolso')}</span>` : ''}</b><span class="dsearch-meta"><button class="link" data-act="djump" data-id="${esc(x.date)}" style="font-weight:500">${esc(dateLabel)}</button> · ${esc(dcName(dc, lang))}${byWho(x)}${accLabel(S, x.acc)}${x.rc && x.rc.length ? ` <button class="rcchip" data-act="rcv" data-id="${esc(x.id)}" aria-label="${L('View', 'Ver')} ${rcN(x.rc.length)}">🧾${x.rc.length > 1 ? ' ' + x.rc.length : ''}</button>` : ''}</span></div><span class="num${isRef ? ' ok' : ''}">${isRef ? '+' : ''}${fm(Math.abs(x.amt))}</span><button class="iconb" data-act="dedit" data-id="${esc(x.id)}" aria-label="${L('Edit', 'Editar')}">${editIcon}</button><button class="iconb" data-act="ddel" data-id="${esc(x.id)}" aria-label="${L('Delete', 'Eliminar')}">×</button></li>`;
        }).join('')}</ul>${found.length > 60 ? `<p class="mute" style="font-size:13px;margin:8px 0 0">${L('Showing the 60 most recent.', 'Mostrando los 60 más recientes.')}</p>` : ''}`
        : `<p class="mute" style="margin:8px 0 0">${L('No daily expenses match that search.', 'Ningún gasto diario coincide con esa búsqueda.')}</p>`}
    </section>`;
  }

  /* Partner filter chips when budget is shared or multiple authors exist in this month */
  const authorTags = [...new Set((getMonth(S, cur).daily || []).map((x) => x.by).filter(Boolean))];
  const meTag = authorTag();
  const memberChips = (isShared() || authorTags.length > 1)
    ? (() => {
      const tags = isShared()
        ? Cloud.members.map((m) => ({ tag: m.user_id.slice(0, 8), label: m.user_id.slice(0, 8) === meTag ? L('You', 'Tú') : (m.display_name || L('Partner', 'Pareja')) }))
        : authorTags.map((t) => ({ tag: t, label: t === meTag ? L('You', 'Tú') : (memberName(t) || L('Partner', 'Pareja')) }));
      return tags.map((m) => `<button class="fchip" data-act="dby" data-id="${esc(m.tag)}" aria-pressed="${DailyUI.byFilter === m.tag}">👤 ${esc(m.label)}</button>`).join('');
    })()
    : '';

  /* Scheduled recurring daily favorites due on or before today */
  const dueFavs = dueRecurringFavs(S, cur, now);
  const recurBox = dueFavs.length
    ? `<div class="alert recur-box" style="margin-bottom:14px">
        <div class="secthead" style="margin-bottom:6px">
          <b>🔁 ${L('Recurring quick-logs due ({n})', 'Gastos frecuentes pendientes ({n})', { n: dueFavs.length })}</b>
          <button type="button" class="btn small primary" data-act="log-recur-all">${L('Log all', 'Registrar todos')}</button>
        </div>
        <div class="favs">${dueFavs.map((d) => {
          const dc = dcOf(S, d.fav.cat);
          return `<button type="button" class="fav" data-act="log-recur" data-id="${esc(d.fav.id)}" data-date="${esc(d.date)}"><span>${esc(dc.emoji)}</span><b>${esc(d.fav.label || d.fav.note || dcName(dc, lang))}</b><small>${fm(d.fav.amt)} · ${sDate(pd(d.date))}</small></button>`;
        }).join('')}</div>
      </div>`
    : '';

  const pace = monthPace(cur, now);
  const paceTitle = pace ? L('Month pace: day {d} of {n} ({pct}%)', 'Ritmo del mes: día {d} de {n} ({pct}%)', { d: pace.day, n: pace.totalDays, pct: pace.pct }) : '';
  const paceMark = pace ? `<em class="pace-mark" style="left:${pace.pct}%" title="${esc(paceTitle)}" aria-hidden="true"></em>` : '';

  const P = dailyMap(S, addM(cur, -1), Store.memo);
  const cats = Object.entries(D.byCat).sort((a, b) => b[1].sum - a[1].sum);
  for (const dc of S.settings.dcats) if (+dc.limit > 0 && !D.byCat[dc.id]) cats.push([dc.id, { sum: 0, n: 0 }]);
  const cmx = Math.max(1, ...cats.map((c) => Math.max(0, c[1].sum)));
  const stack = cats.filter(([, v]) => v.sum > 0).map(([id, v]) => { const dc = dcOf(S, id); return `<i style="flex:${v.sum} 1 0;background:${esc(dc.color)}" title="${esc(dcName(dc, lang))}: ${fm(v.sum)}"></i>`; }).join('');
  const crow = cats.map(([id, v]) => {
    const dc = dcOf(S, id);
    const pv = P.byCat[id]?.sum || 0;
    const ch = pv > 0 ? Math.round(((v.sum - pv) / pv) * 100) : null;
    const lk = linkSid(S, cur, id);
    const ls = limitState(S, cur, id, Store.memo);
    const pctW = ls ? Math.min(100, Math.max(0, ls.pct)) : Math.max(0, (v.sum / cmx) * 100);
    return `<button class="crow" data-act="dfilter" data-id="${esc(id)}" aria-pressed="${DailyUI.calCat === id}"><span class="cname"><span class="dbadge sm" style="--c:${esc(dc.color)}" aria-hidden="true">${esc(dc.emoji)}</span>${esc(dcName(dc, lang))}</span><span class="track${ls ? ' lt' : ''}">${ls ? `<i style="width:${pctW}%;background:${ls.lvl === 'over' ? 'var(--bad)' : ls.lvl === 'warn' ? 'var(--warn)' : esc(dc.color)}"></i>${paceMark}` : `<i style="width:${pctW}%;background:${esc(dc.color)}"></i>`}</span><span class="cval"><b>${fm(v.sum)}${ls ? ` <span class="mute lof">/ ${fm(ls.lim)}</span>` : ''}</b><small>${ls ? `<span class="${ls.lvl === 'over' ? 'bad' : ls.lvl === 'warn' ? 'warn' : ''}">${ls.lvl === 'over' ? '⛔ ' : ls.lvl === 'warn' ? '⚠ ' : ''}${Math.round(ls.pct)}% ${L('of limit', 'del límite')}</span> · ` : ''}${D.total > 0 ? Math.round((v.sum / D.total) * 100) : 0}% · ${v.n}×${ch != null ? ` · <span class="${ch > 0 ? 'up' : 'down'}">${ch > 0 ? '▲' : '▼'} ${Math.abs(ch)}%</span>` : ''}</small></span><span class="clink">${lk ? '→ ' + esc(lineName(S, cur, lk)) : `<span class="warn">${L('no budget line', 'sin partida')}</span>`}</span></button>`;
  }).join('');

  const linesBox = st.lines.length
    ? `<div class="dlines">${st.lines.map((e) => { const p = planned(S, e, cur, Store.memo); const a = actv(S, e, cur, Store.memo) || 0; const o = a > p + 0.004; return `<div class="brow"><span>${esc(e.name)}</span><div class="track"><i style="width:${p ? Math.min(100, Math.max(0, (a / p) * 100)) : 0}%;background:${o ? 'var(--bad)' : catColor(S, e.cat)}"></i>${p > 0 ? paceMark : ''}</div><small>${fm(a)} ${L('of', 'de')} ${fm(p)}${o ? ` · <span class="bad">${L('over', 'de más')}</span>` : ''}</small></div>`; }).join('')}</div>`
    : '';

  const filtered = DailyUI.calCat && !hasSearch
    ? (() => {
      const list = (getMonth(S, cur).daily || []).filter((x) => x.cat === DailyUI.calCat).sort((a, b) => b.date.localeCompare(a.date));
      const dc = dcOf(S, DailyUI.calCat);
      return `<div class="ftitle"><h3><span aria-hidden="true">${esc(dc.emoji)}</span> ${esc(dcName(dc, lang))} · ${kLabel(cur)}</h3><button class="link" data-act="dfilter" data-id="" style="color:var(--acc)">${L('Show all', 'Ver todo')}</button></div><ul class="dated">${list.map((x) => `<li><span class="mute">${sDate(pd(x.date))}</span><span>${esc(x.note || dcName(dc, lang))}${x.refund ? ` <span class="badge ref">↩ ${L('Refund', 'Reembolso')}</span>` : ''}</span><span class="num${x.refund ? ' ok' : ''}">${x.refund ? '+' : ''}${fm(Math.abs(x.amt))}</span></li>`).join('')}</ul>`;
    })()
    : '';

  return `${greetingCard(totals(S, cur, Store.memo))}<div class="secthead"><h2>${L('Daily spending', 'Gastos diarios')} · ${kLabel(cur)}</h2><div class="row"><button class="fchip" data-act="heat" aria-pressed="${heat}">${L('Heatmap', 'Mapa de calor')}</button><button class="btn small" data-act="import-csv">⬆ ${L('Import CSV', 'Importar CSV')}</button><button class="btn primary" data-act="quick-add">${L('+ Add expense', '+ Añadir gasto')}</button></div></div>
    <div class="figs dstats rise"><div class="fig"><b>${fm(D.total)}</b><span>${L('spent · {n} {word}', 'gastado · {n} {word}', { n: D.n, word: pluralWord(D.n, 'entry') })}</span></div>${budgetFig}${paceFig}<div class="fig"><b>${big ? fm(big[1].sum) : '—'}</b><span>${big ? L('Biggest day', 'Día de más gasto') + ' · ' + sDate(pd(big[0])) : L('Biggest day', 'Día de más gasto')}</span></div></div>
    ${D.loose > 0.004 ? `<p class="xnote">${L('{amt} this month isn’t counted toward any budget line, so it isn’t in your planned vs. spent numbers.', '{amt} de este mes no cuentan para ninguna partida, así que no aparecen en previsto vs. gastado.', { amt: fm(D.loose) })} <button class="link" data-act="settings-daily" style="color:var(--acc)">${L('Choose where daily expenses count', 'Elegir dónde cuentan los gastos diarios')}</button></p>` : ''}
    ${recurBox}
    ${limitBox(cur)}
    <div class="filters">
      <input type="search" data-dsearch="1" value="${esc(DailyUI.q)}" placeholder="${L('Search notes, categories, amounts…', 'Buscar notas, categorías, montos…')}" aria-label="${L('Search daily expenses', 'Buscar gastos diarios')}">
      <div class="fchips" role="group">
        ${memberChips}
        <button class="fchip" data-act="donlyrc" aria-pressed="${DailyUI.onlyRc}">🧾 ${L('Has receipt', 'Con recibo')}</button>
        <button class="fchip" data-act="dsearchall" aria-pressed="${DailyUI.searchAll}">${L('All months', 'Todos los meses')}</button>
      </div>
    </div>
    ${searchBox}
    <div class="dlay"><div><div class="dcal${DailyUI.calCat ? ' filtering' : ''}">${cells}</div>${DailyUI.calCat ? `<p class="mute" style="font-size:13px;margin:8px 0 0">${L('Showing only', 'Mostrando solo')} ${esc(dcName(dcOf(S, DailyUI.calCat), lang))}. <button class="link" data-act="dfilter" data-id="" style="color:var(--acc)">${L('Show all', 'Ver todo')}</button></p>` : ''}</div>${panel}</div>
    <section class="sect"><div class="secthead"><h2>${L('Where the money goes', 'A dónde va el dinero')}</h2><div class="row"><button class="btn small" data-act="settings-daily">${L('Limits & favorites', 'Límites y favoritos')}</button><span class="mute">${P.total ? `vs. ${kShort(addM(cur, -1))}: ${fm(P.total)}` : ''}</span></div></div>
      ${cats.length ? `<div class="cstack" role="img" aria-label="${L('Share of daily spending by category', 'Reparto del gasto diario por categoría')}">${stack}</div><div class="crows">${crow}</div><p class="mute" style="font-size:13px">${L('Tap a category to see only its days and entries. ▲▼ compares with last month.', 'Toca una categoría para ver solo sus días y gastos. ▲▼ compara con el mes pasado.')}</p>` : `<p class="emptyline">${L('Nothing logged this month yet. Pick a day and add what you spent.', 'Aún no hay nada este mes. Elige un día y añade lo que gastaste.')}</p>`}
      ${filtered}
      ${linesBox ? `<h3 class="cdh">${L('Budget lines your daily spending counts toward', 'Partidas a las que cuentan tus gastos diarios')}</h3>${linesBox}` : ''}
    </section>
    ${rcGallery(cur)}`;
}

export function wireDaily() {
  const f = document.getElementById('qa');
  if (!f) return;
  wireMathInput(f.amt, document.getElementById('qamath'));

  const merchants = suggestMerchants(Store.S, 50);
  const byNote = new Map(merchants.map((m) => [m.note.toLowerCase(), m]));
  DailyUI.qaManualCat = false;

  const setQaCat = (catId) => {
    if (!catId || catId === DailyUI.qaCat) return;
    DailyUI.qaCat = catId;
    document.querySelectorAll('[data-qcat]').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.qcat === catId)));
    const h = document.getElementById('qalh');
    if (h) h.textContent = linkText(Store.cur, DailyUI.qaCat);
  };

  const persistQa = () => {
    const a = f.amt.value;
    const n = f.note.value;
    if (!a.trim() && !n.trim()) clearDraft(DRAFT_QA_KEY);
    else saveDraft({ amt: a, note: n }, DRAFT_QA_KEY);
  };
  f.amt.addEventListener('input', persistQa);
  f.note.addEventListener('input', () => {
    persistQa();
    const raw = f.note.value.trim();
    if (raw.length < 3) return;
    const exact = byNote.get(raw.toLowerCase());
    if (exact) {
      if (!DailyUI.qaManualCat) setQaCat(exact.cat);
      if (!f.amt.value.trim() && exact.amt > 0) {
        f.amt.value = String(exact.amt);
        f.amt.dispatchEvent(new Event('input', { bubbles: true }));
      }
      return;
    }
    if (!DailyUI.qaManualCat) {
      const guessed = guessDailyCategory(raw, Store.S);
      if (guessed && guessed !== 'other') setQaCat(guessed);
    }
  });

  const refBtn = document.getElementById('qarefund');
  if (refBtn) {
    refBtn.onclick = () => {
      DailyUI.qaRefund = !DailyUI.qaRefund;
      refBtn.setAttribute('aria-pressed', String(DailyUI.qaRefund));
      const lab = f.querySelector('.qa-labrow > span:first-child');
      if (lab) {
        lab.innerHTML = `${DailyUI.qaRefund ? L('Add refund to this day', 'Añadir reembolso a este día') : L('Add to this day', 'Añadir a este día')} <span class="hint">${L('e.g. 14.50 or 36/2', 'p. ej. 14.50 o 36/2')}</span>`;
      }
    };
  }

  const vbtn = document.getElementById('qavoice');
  if (vbtn) {
    vbtn.onclick = () => {
      const lang = getLang();
      startVoiceCapture({
        lang,
        onState: (st) => {
          vbtn.setAttribute('aria-pressed', String(st === 'listening'));
          vbtn.classList.toggle('listening', st === 'listening');
          vbtn.textContent = st === 'listening' ? `🔴 ${L('Listening…', 'Escuchando…')}` : `🎤 ${L('Voice', 'Voz')}`;
        },
        onResult: (transcript) => {
          const parsed = parseVoiceExpense(transcript, Store.S, lang);
          if (parsed.amt) {
            f.amt.value = String(parsed.amt);
            f.amt.dispatchEvent(new Event('input', { bubbles: true }));
          }
          if (parsed.note) f.note.value = parsed.note;
          if (parsed.cat) setQaCat(parsed.cat);
          persistQa();
          Store.toast(L('Heard: “{txt}”', 'Escuchado: “{txt}”', { txt: transcript }));
        },
        onError: (err) => {
          if (err === 'not-allowed') Store.toast(L('Microphone permission was denied.', 'Se denegó el permiso del micrófono.'));
          else if (err !== 'no-speech' && err !== 'aborted') Store.toast(L('Could not capture voice. Try again.', 'No se pudo capturar la voz. Intenta de nuevo.'));
        },
      });
    };
  }

  f.onsubmit = (ev) => {
    ev.preventDefault();
    const amt = parseAmountField(f.amt.value);
    if (!(amt > 0)) {
      const e = document.getElementById('qaerr');
      e.textContent = L('Enter a valid amount (e.g. 12.50 or 36/2).', 'Escribe un monto válido (p. ej. 12.50 o 36/2).');
      e.hidden = false;
      f.amt.focus();
      return;
    }
    const rc = [...DailyUI.qaRc];
    const isRef = DailyUI.qaRefund;
    DailyUI.qaRc = [];
    DailyUI.qaRefund = false;
    DailyUI.qaManualCat = false;
    clearDraft(DRAFT_QA_KEY);
    addDaily(DailyUI.selDay, amt, DailyUI.qaCat, f.note.value.trim(), rc, isRef);
    const nfEl = document.querySelector('#qa [name=amt]');
    if (nfEl && matchMedia('(hover:hover)').matches) nfEl.focus();
  };
}

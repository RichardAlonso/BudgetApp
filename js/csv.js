/* Pure CSV import/export with European semicolon delimiter & DD/MM/YYYY auto-detection */
import { EXP_KEYS, INC_KEYS } from './constants.js';
import { r2, uid } from './i18n.js';
import { blankMonth, dcName, dcOf, hasAny, signedAmt } from './math.js';

export const COLS = [
  'record', 'month', 'id', 'name', 'category', 'frequency', 'amount', 'day1', 'day2', 'date',
  'term_months', 'recurring', 'actual', 'paid', 'goal_target', 'goal_saved', 'goal_saved_month',
  'pay_from_last_month', 'debt_balance', 'debt_apr', 'debt_balance_month', 'fund_balance',
  'fund_balance_month', 'also_categories', 'start_balance', 'spend_date', 'paycheck', 'value', 'notes',
  'envelope_rollover', 'fitid', 'account',
];

const cell = (v, text) => {
  let s = v == null ? '' : String(v);
  if (text && /^[=+\-@]/.test(s)) s = "'" + s;
  return /[",\r\n;]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCSV(S, keys) {
  const lang = S.settings?.lang || 'en';
  const out = [COLS.join(',')];
  const row = (o) => out.push(COLS.map((c) => cell(o[c], ['name', 'category', 'notes'].includes(c))).join(','));
  row({ record: 'setting', name: 'rollover', value: S.settings.rollover ? 'true' : 'false' });
  if (S.settings.dailyLine) row({ record: 'setting', name: 'daily_line', value: S.settings.dailyLine });
  S.settings.categories.forEach((c) => row({ record: 'category', name: c }));
  S.settings.dcats.forEach((dc) => row({
    record: 'daily_category',
    id: dc.id,
    name: dc.name || '',
    category: dc.emoji,
    value: dc.color,
    paycheck: dc.link || '',
    amount: dc.limit ?? '',
  }));
  S.settings.favs.forEach((f) => row({ record: 'favorite', id: f.cat, value: f.amt, notes: f.note }));
  (S.settings.merchantRules || []).forEach((r) => row({ record: 'merchant_rule', id: r.cat, name: r.match }));
  for (const [code, rate] of Object.entries(S.settings.fxRates || {})) {
    if (rate > 0) row({ record: 'fx_rate', id: code, value: rate });
  }

  for (const k of keys) {
    const m = S.months[k];
    if (!hasAny(m)) continue;
    m.incomes.forEach((i) => row({
      record: 'income', month: k, id: i.sid, name: i.name, frequency: i.freq, amount: i.amount,
      day1: ['monthly', 'twice_monthly'].includes(i.freq) ? i.day1 : '',
      day2: i.freq === 'twice_monthly' ? i.day2 : '',
      date: i.date, recurring: i.recurring ? 'true' : 'false', notes: i.notes,
    }));
    m.expenses.forEach((e) => row({
      record: 'expense', month: k, id: e.sid, name: e.name, category: e.cat, frequency: e.freq, amount: e.amount,
      day1: e.day1 ?? '', day2: e.day2 ?? '', date: e.date, term_months: e.term ?? '',
      recurring: e.recurring ? 'true' : 'false', actual: e.actual ?? '', paid: e.paid ? 'true' : 'false',
      goal_target: e.goalTarget ?? '', goal_saved: e.goalSaved ?? '', goal_saved_month: e.goalAsOf ?? '',
      pay_from_last_month: e.ahead ? 'true' : '',
      debt_balance: e.debtBal ?? '', debt_apr: e.debtApr ?? '', debt_balance_month: e.debtAsOf ?? '',
      fund_balance: e.fundBal ?? '', fund_balance_month: e.fundAsOf ?? '',
      also_categories: (e.tags || []).join(' | '), notes: e.notes,
      envelope_rollover: e.rollover ? 'true' : '', account: e.acc || '',
    }));
    m.expenses.forEach((e) => (e.log || []).forEach((x) => row({
      record: 'spend', month: k, id: e.sid, spend_date: x.date, value: signedAmt(x), notes: x.note,
    })));
    (m.daily || []).forEach((x) => row({
      record: 'daily', month: k, id: x.cat, name: dcName(dcOf(S, x.cat), lang), spend_date: x.date, value: signedAmt(x), notes: x.note,
      fitid: x.fitid || '', account: x.acc || '',
    }));
    if (m.startBal != null) row({ record: 'start_balance', month: k, start_balance: m.startBal });
    for (const key in m.over) row({ record: 'paycheck_override', month: k, paycheck: key, value: m.over[key] });
    for (const sid in m.alloc) {
      for (const key in m.alloc[sid]) row({ record: 'assignment', month: k, id: sid, paycheck: key, value: m.alloc[sid][key] });
    }
  }
  return out.join('\r\n') + '\r\n';
}

/* Auto-detects comma vs semicolon delimiter from the header line */
export function detectDelimiter(text) {
  const firstLine = (text.split(/\r?\n/, 1)[0] || '').replace(/"[^"]*"/g, '');
  const commas = (firstLine.match(/,/g) || []).length;
  const semis = (firstLine.match(/;/g) || []).length;
  return semis > commas ? ';' : ',';
}

export function parseCSV(t, delim = detectDelimiter(t)) {
  const rows = [];
  let row = [];
  let f = '';
  let q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) {
      if (c === '"') {
        if (t[i + 1] === '"') { f += '"'; i++; }
        else q = false;
      } else {
        f += c;
      }
    } else if (c === '"') {
      q = true;
    } else if (c === delim) {
      row.push(f);
      f = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = '';
    } else {
      f += c;
    }
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

const MABBR = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MABBR_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/* Detects whether slash dates in a file are DD/MM/YYYY (true) or MM/DD/YYYY (false) */
export function detectDMY(rows, colIndices, fallbackDMY = false) {
  let dmyEvidence = 0;
  let mdyEvidence = 0;
  for (const r of rows) {
    for (const idx of colIndices) {
      if (idx < 0) continue;
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(String(r[idx] ?? '').trim());
      if (!m) continue;
      const a = +m[1];
      const b = +m[2];
      if (a > 12 && b <= 12) dmyEvidence++;
      else if (b > 12 && a <= 12) mdyEvidence++;
    }
  }
  if (dmyEvidence > mdyEvidence) return true;
  if (mdyEvidence > dmyEvidence) return false;
  return fallbackDMY;
}

export function normMonth(s, dmy = false) {
  s = String(s || '').trim();
  let m;
  if ((m = /^(\d{4})-(\d{1,2})(-\d{1,2})?$/.exec(s))) return `${m[1]}-${m[2].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s))) {
    const yr = m[3].length === 2 ? '20' + m[3] : m[3];
    const mo = dmy ? m[2] : m[1];
    return `${yr}-${mo.padStart(2, '0')}`;
  }
  if ((m = /^([a-z]{3})[a-z]*[-\s](\d{2,4})$/i.exec(s))) {
    const a = m[1].toLowerCase();
    let i = MABBR.indexOf(a);
    if (i < 0) i = MABBR_ES.indexOf(a);
    if (i >= 0) return `${m[2].length === 2 ? '20' + m[2] : m[2]}-${String(i + 1).padStart(2, '0')}`;
  }
  return null;
}

export function normDate(s, dmy = false) {
  s = String(s || '').trim();
  let m;
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(s))) {
    const yr = m[3].length === 2 ? '20' + m[3] : m[3];
    const mo = dmy ? m[2] : m[1];
    const dy = dmy ? m[1] : m[2];
    return `${yr}-${mo.padStart(2, '0')}-${dy.padStart(2, '0')}`;
  }
  return '';
}

export function fromCSV(text, { lang = 'en' } = {}) {
  const L = (en, es) => (lang === 'es' ? es : en);
  const clean = text.replace(/^\uFEFF/, '');
  const delim = detectDelimiter(clean);
  const rows = parseCSV(clean, delim);
  if (!rows.length) throw new Error(L('That file is empty.', 'Ese archivo está vacío.'));
  const h = rows[0].map((x) => x.trim().toLowerCase());
  if (!h.includes('record')) {
    throw new Error(L(
      'This doesn’t look like an export from this planner. The first row needs a “record” column.',
      'Esto no parece una exportación de este planificador. La primera fila necesita una columna “record”.'
    ));
  }
  const body = rows.slice(1);
  const dmy = detectDMY(body, [h.indexOf('date'), h.indexOf('spend_date'), h.indexOf('month')], delim === ';' || lang === 'es');
  const g = (r, n) => { const i = h.indexOf(n); return i < 0 ? '' : String(r[i] ?? '').trim(); };
  const txt = (v) => (v.startsWith("'") && /^'[=+\-@]/.test(v) ? v.slice(1) : v);
  const num = (v) => {
    v = v.replace(/(?:MX|CA|US|CO|AR|R)\$/gi, '').replace(/[$€₽£₴\u00A0\s]/g, '');
    // European decimal comma (e.g. "1234,56" or "1.234,56") when semicolon-delimited
    if (delim === ';' && /,\d{1,2}$/.test(v)) v = v.replace(/\./g, '').replace(',', '.');
    else v = v.replace(/,/g, '');
    if (/^\(.*\)$/.test(v)) v = '-' + v.slice(1, -1);
    return v === '' || !isFinite(+v) ? null : +v;
  };
  const bool = (v) => /^(true|yes|y|1|sí|si)$/i.test(v);

  const out = { months: {}, categories: [], settings: {}, dcats: [], favs: [], merchantRules: [], fxRates: {} };
  let n = 0;

  for (const r of body) {
    const rec = g(r, 'record').toLowerCase();
    if (rec === 'setting') { out.settings[g(r, 'name')] = g(r, 'value'); continue; }
    if (rec === 'category') { const c = txt(g(r, 'name')); if (c && !out.categories.includes(c)) out.categories.push(c); continue; }
    if (rec === 'favorite') { const v = num(g(r, 'value')); if (v > 0) out.favs.push({ id: uid(), cat: g(r, 'id') || 'other', amt: v, note: txt(g(r, 'notes')) }); continue; }
    if (rec === 'merchant_rule') {
      const match = txt(g(r, 'name')).slice(0, 60);
      const cat = g(r, 'id');
      if (match && cat) out.merchantRules.push({ id: 'r' + uid(), match, cat });
      continue;
    }
    if (rec === 'fx_rate') {
      const code = g(r, 'id').toUpperCase();
      const rate = num(g(r, 'value'));
      if (code && rate > 0) out.fxRates[code] = rate;
      continue;
    }
    if (rec === 'daily_category') {
      const id = g(r, 'id');
      if (id) {
        out.dcats.push({
          id,
          limit: num(g(r, 'amount')),
          name: txt(g(r, 'name')) || null,
          emoji: g(r, 'category') || '✨',
          color: /^#[0-9a-f]{6}$/i.test(g(r, 'value')) ? g(r, 'value') : '#7d8790',
          link: g(r, 'paycheck') || null,
        });
      }
      continue;
    }
    const mo = normMonth(g(r, 'month'), dmy);
    if (!mo) continue;
    const m = out.months[mo] || (out.months[mo] = blankMonth());
    if (rec === 'income') {
      const fq = g(r, 'frequency');
      m.incomes.push({
        sid: g(r, 'id') || uid(),
        name: txt(g(r, 'name')) || L('Income', 'Ingreso'),
        amount: num(g(r, 'amount')) ?? 0,
        freq: INC_KEYS.includes(fq) ? fq : 'monthly',
        date: normDate(g(r, 'date'), dmy),
        day1: num(g(r, 'day1')) ?? 1,
        day2: num(g(r, 'day2')) ?? 15,
        recurring: bool(g(r, 'recurring')),
        notes: txt(g(r, 'notes')),
      });
      n++;
    } else if (rec === 'expense') {
      const fq = g(r, 'frequency');
      const c = txt(g(r, 'category')) || 'Miscellaneous';
      const gs = num(g(r, 'goal_saved'));
      m.expenses.push({
        sid: g(r, 'id') || uid(),
        name: txt(g(r, 'name')) || L('Expense', 'Gasto'),
        cat: c,
        amount: num(g(r, 'amount')) ?? 0,
        freq: EXP_KEYS.includes(fq) ? fq : 'monthly',
        date: normDate(g(r, 'date'), dmy),
        day1: num(g(r, 'day1')),
        day2: num(g(r, 'day2')),
        term: num(g(r, 'term_months')),
        recurring: bool(g(r, 'recurring')),
        actual: num(g(r, 'actual')),
        paid: bool(g(r, 'paid')),
        goalTarget: num(g(r, 'goal_target')),
        goalSaved: gs,
        goalAsOf: normMonth(g(r, 'goal_saved_month'), dmy) || null,
        ahead: bool(g(r, 'pay_from_last_month')),
        rollover: bool(g(r, 'envelope_rollover')),
        debtBal: num(g(r, 'debt_balance')),
        debtApr: num(g(r, 'debt_apr')),
        debtAsOf: normMonth(g(r, 'debt_balance_month'), dmy) || (num(g(r, 'debt_balance')) != null ? mo : null),
        tags: g(r, 'also_categories').split('|').map((x) => txt(x.trim())).filter(Boolean),
        fundBal: num(g(r, 'fund_balance')),
        fundAsOf: normMonth(g(r, 'fund_balance_month'), dmy) || (num(g(r, 'fund_balance')) != null ? mo : null),
        acc: g(r, 'account') || null,
        log: [],
        notes: txt(g(r, 'notes')),
      });
      for (const x of [c, ...m.expenses[m.expenses.length - 1].tags]) if (!out.categories.includes(x)) out.categories.push(x);
      n++;
    } else if (rec === 'spend') {
      const v = num(g(r, 'value'));
      const e = m.expenses.find((x) => x.sid === g(r, 'id'));
      if (v != null && e) {
        const entry = { id: uid(), date: normDate(g(r, 'spend_date'), dmy), amt: r2(Math.abs(v)), note: txt(g(r, 'notes')) };
        if (v < 0) entry.refund = true;
        e.log.push(entry);
        e.actual = null;
      }
    } else if (rec === 'daily') {
      const v = num(g(r, 'value'));
      const d = normDate(g(r, 'spend_date'), dmy);
      if (v != null && d) {
        const entry = { id: uid(), date: d, amt: r2(Math.abs(v)), cat: g(r, 'id') || 'other', note: txt(g(r, 'notes')) };
        if (v < 0) entry.refund = true;
        const fid = g(r, 'fitid');
        if (fid) entry.fitid = fid;
        const acc = g(r, 'account');
        if (acc) entry.acc = acc;
        m.daily.push(entry);
        n++;
      }
    } else if (rec === 'start_balance') {
      const v = num(g(r, 'start_balance'));
      if (v != null) m.startBal = v;
    } else if (rec === 'paycheck_override') {
      const v = num(g(r, 'value'));
      if (v != null && g(r, 'paycheck')) m.over[g(r, 'paycheck')] = v;
    } else if (rec === 'assignment') {
      const v = num(g(r, 'value'));
      const s = g(r, 'id');
      if (v != null && s && g(r, 'paycheck')) (m.alloc[s] || (m.alloc[s] = {}))[g(r, 'paycheck')] = v;
    }
  }
  if (!n) throw new Error(L('No income or expense rows were found in that file.', 'No se encontraron ingresos ni gastos en ese archivo.'));
  out.count = n;
  return out;
}

/* ---------- Bank / Credit Card Statement CSV Importer ---------- */
export function isPlannerCSV(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const delim = detectDelimiter(clean);
  const rows = parseCSV(clean, delim);
  if (!rows.length) return false;
  const h = rows[0].map((x) => x.trim().toLowerCase());
  return h.includes('record');
}

function parseBankDate(raw, dmy = false) {
  const s = String(raw || '').trim().replace(/^(\d{4}-\d{2}-\d{2})[T\s].*$/, '$1');
  const norm = normDate(s, dmy);
  if (norm) return norm;
  // Support DD.MM.YYYY (Russian / German / European bank exports)
  let m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/.exec(s);
  if (m) {
    const yr = m[3].length === 2 ? '20' + m[3] : m[3];
    return `${yr}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  // Support DD-MM-YYYY or MM-DD-YYYY
  m = /^(\d{1,2})-(\d{1,2})-(\d{2,4})$/.exec(s);
  if (m) {
    const yr = m[3].length === 2 ? '20' + m[3] : m[3];
    const mo = dmy ? m[2] : m[1];
    const dy = dmy ? m[1] : m[2];
    return `${yr}-${mo.padStart(2, '0')}-${dy.padStart(2, '0')}`;
  }
  return '';
}

function parseBankNum(raw, delim) {
  let v = String(raw || '').trim();
  if (!v) return NaN;
  v = v.replace(/[$€₽£₴\u00A0\s]/g, '').replace(/^(MX|CA|R|US)\$/i, '');
  if (/^\(.*\)$/.test(v)) v = '-' + v.slice(1, -1);
  if ((delim === ';' || /^-?\d{1,3}(\.\d{3})*,\d{1,2}$/.test(v)) && /,\d{1,2}$/.test(v)) {
    v = v.replace(/\./g, '').replace(',', '.');
  } else {
    v = v.replace(/,/g, '');
  }
  const n = +v;
  return isFinite(n) ? n : NaN;
}

export function detectBankColumns(headers, sampleRows, delim = ',') {
  const norm = headers.map((h) => String(h || '').trim().toLowerCase());
  const findIdx = (re) => norm.findIndex((h) => re.test(h));

  let dateCol = findIdx(/\b(date|fecha|дата|data|trans|post)\b/i);
  let descCol = findIdx(/(desc|merchant|payee|memo|name|concepto|descrip|описан|назван|libell|comerci|detail)/i);
  let amtCol = findIdx(/^(amount|monto|importe|сумма|montant|valor|total)$/i);
  if (amtCol < 0) amtCol = findIdx(/(amount|monto|importe|сумма|montant|valor)/i);
  const debitCol = findIdx(/(debit|withdrawal|charge|cargo|débito|списан|outflow|spent)/i);

  if (dateCol < 0) {
    for (let c = 0; c < headers.length; c++) {
      if (sampleRows.some((r) => parseBankDate(r[c], delim === ';'))) { dateCol = c; break; }
    }
  }
  if (amtCol < 0 && debitCol >= 0) amtCol = debitCol;
  if (amtCol < 0) {
    for (let c = 0; c < headers.length; c++) {
      if (c === dateCol || c === descCol) continue;
      if (sampleRows.some((r) => isFinite(parseBankNum(r[c], delim)))) { amtCol = c; break; }
    }
  }
  if (descCol < 0) {
    for (let c = 0; c < headers.length; c++) {
      if (c !== dateCol && c !== amtCol) { descCol = c; break; }
    }
  }

  let neg = 0;
  let pos = 0;
  for (const r of sampleRows.slice(0, 30)) {
    const n = parseBankNum(r[amtCol], delim);
    if (isFinite(n)) {
      if (n < 0) neg++;
      else if (n > 0) pos++;
    }
  }
  const expensesNegative = debitCol >= 0 && amtCol === debitCol ? false : neg >= pos && neg > 0;

  return { dateCol: Math.max(0, dateCol), descCol: Math.max(0, descCol), amtCol: Math.max(0, amtCol), expensesNegative };
}

const CAT_HINTS = [
  ['groceries', /grocery|grocer|supermarket|trader joe|whole foods|aldi|lidl|costco|walmart|kroger|safeway|publix|mercadona|carrefour|auchan|пят[её]рочк|магнит|вкусвилл|перекр[её]сток|лента|ашан|supermercado/i],
  ['coffee', /coffee|starbucks|cafe|café|bakery|donut|dunkin|boba|tea|кофе|пекарн|булочн|boulanger|padaria/i],
  ['eating', /restaurant|pizza|burger|sushi|taco|mcdonald|chipotle|uber ?eats|doordash|grubhub|deliveroo|яндекс\.?еда|ресторан|столов|кафе|comida|lanchonete|restaurante/i],
  ['transport', /uber|lyft|taxi|metro|transit|shell|chevron|exxon|gas|fuel|parking|toll|train|airline|delta|united|яндекс\.?такси|метро|азс|бензин|парковк|ржд|sncf|renfe|combust/i],
  ['health', /pharmacy|cvs|walgreens|clinic|doctor|dental|hospital|med|аптек|клиник|врач|фарм|farmacia|pharmacie|saúde|droga/i],
  ['shopping', /amazon|target|ikea|zara|h&m|uniqlo|apple\.com|best buy|etsy|ebay|ozon|wildberries|wb|маркет|магазин|compras|fnac|mercado ?livre/i],
  ['fun', /netflix|spotify|cinema|movie|theater|steam|playstation|xbox|concert|bar|pub|кино|театр|бар|музык|подписк|cine|loisir|lazer/i],
  ['home', /home depot|lowe|hardware|rent|utility|electric|water|internet|comcast|verizon|leroy|леруа|жкх|связь|интернет|hogar|maison|casa/i],
];

export function guessDailyCategory(desc, S) {
  const clean = String(desc || '').trim().toLowerCase();
  const validIds = new Set((S?.settings?.dcats || []).map((d) => d.id));
  const fallback = validIds.has('other') ? 'other' : (S?.settings?.dcats?.[0]?.id || 'other');
  if (!clean) return fallback;

  for (const rule of S?.settings?.merchantRules || []) {
    const pat = String(rule?.match || '').trim().toLowerCase();
    if (pat && clean.includes(pat) && (!validIds.size || validIds.has(rule.cat))) return rule.cat;
  }

  const counts = {};
  for (const m of Object.values(S?.months || {})) {
    for (const x of m.daily || []) {
      const note = String(x.note || '').trim().toLowerCase();
      if (note.length >= 3 && (clean.includes(note) || note.includes(clean))) {
        counts[x.cat] = (counts[x.cat] || 0) + 1;
      }
    }
  }
  const learned = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  if (learned && (!validIds.size || validIds.has(learned[0]))) return learned[0];

  for (const [catId, re] of CAT_HINTS) {
    if (re.test(clean) && (!validIds.size || validIds.has(catId))) return catId;
  }
  return fallback;
}

export function parseBankCSV(text, { dateCol, descCol, amtCol, expensesNegative, lang = 'en', S = null } = {}) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const delim = detectDelimiter(clean);
  const rows = parseCSV(clean, delim);
  if (rows.length < 2) return { headers: rows[0] || [], items: [], delim };
  const headers = rows[0].map((h) => h.trim());
  const body = rows.slice(1);
  const detected = detectBankColumns(headers, body, delim);
  const dc = dateCol != null ? dateCol : detected.dateCol;
  const nc = descCol != null ? descCol : detected.descCol;
  const ac = amtCol != null ? amtCol : detected.amtCol;
  const negExp = expensesNegative != null ? expensesNegative : detected.expensesNegative;
  const dmy = detectDMY(body, [dc], delim === ';' || lang === 'es' || lang === 'ru' || lang === 'fr' || lang === 'pt');

  const existing = new Set();
  for (const m of Object.values(S?.months || {})) {
    for (const x of m.daily || []) {
      existing.add(`${x.date}|${r2(x.amt).toFixed(2)}`);
    }
  }

  const items = [];
  for (const r of body) {
    const date = parseBankDate(r[dc], dmy);
    const rawAmt = parseBankNum(r[ac], delim);
    if (!date || !isFinite(rawAmt) || rawAmt === 0) continue;
    if (negExp && rawAmt > 0) continue;
    if (!negExp && rawAmt < 0) continue;
    const amt = r2(Math.abs(rawAmt));
    if (!(amt > 0)) continue;
    const note = String(r[nc] ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
    const cat = guessDailyCategory(note, S);
    const dup = existing.has(`${date}|${amt.toFixed(2)}`);
    items.push({ date, amt, note, cat, dup, selected: !dup });
  }
  items.sort((a, b) => b.date.localeCompare(a.date));
  return { headers, items, delim, mapping: { dateCol: dc, descCol: nc, amtCol: ac, expensesNegative: negExp } };
}


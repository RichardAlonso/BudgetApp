/* Zero-dependency OFX / QFX (v1 SGML & v2 XML) and QIF bank statement parser with FITID deduplication */
import { r2 } from './i18n.js';
import { guessDailyCategory } from './csv.js';

export function isOFX(text) {
  const s = String(text || '');
  return /<OFX[\s>]/i.test(s) || (/OFXHEADER:/i.test(s) && /<STMTTRN>/i.test(s));
}

export function isQIF(text) {
  const s = String(text || '').trimStart();
  return /^!Type:(Bank|CCard|Cash|Oth\s?[AL]|Invst)/im.test(s);
}

function unescXml(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseOfxDate(raw) {
  const m = String(raw || '').trim().match(/^(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  const y = +m[1];
  const mo = +m[2];
  const d = +m[3];
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function ofxTag(block, tag) {
  const xml = block.match(new RegExp(`<${tag}>([^<]*)</${tag}>`, 'i'));
  if (xml) return unescXml(xml[1]);
  const sgml = block.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i'));
  return sgml ? unescXml(sgml[1]) : '';
}

function existingIndex(S) {
  const fitids = new Set();
  const sigs = new Set();
  for (const m of Object.values(S?.months || {})) {
    for (const x of m.daily || []) {
      if (x.fitid) fitids.add(String(x.fitid));
      sigs.add(`${x.date}|${r2(x.amt).toFixed(2)}`);
    }
  }
  return { fitids, sigs };
}

export function parseOFX(text, { S = null, includeRefunds = false } = {}) {
  const src = String(text || '');
  const { fitids, sigs } = existingIndex(S);
  const blocks = [];
  const re = /<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>))/gi;
  let m;
  while ((m = re.exec(src))) blocks.push(m[1]);

  const items = [];
  for (const b of blocks) {
    const date = parseOfxDate(ofxTag(b, 'DTPOSTED') || ofxTag(b, 'DTUSER'));
    const rawAmt = parseFloat(ofxTag(b, 'TRNAMT').replace(/,/g, '.'));
    if (!date || !isFinite(rawAmt) || rawAmt === 0) continue;
    const isRefund = rawAmt > 0;
    if (isRefund && !includeRefunds) continue;
    const amt = r2(Math.abs(rawAmt));
    if (!(amt > 0)) continue;
    const name = ofxTag(b, 'NAME');
    const memo = ofxTag(b, 'MEMO');
    const note = (name && memo && !name.toLowerCase().includes(memo.toLowerCase())
      ? `${name} — ${memo}`
      : (name || memo)).slice(0, 60);
    const fitid = ofxTag(b, 'FITID') || '';
    const cat = guessDailyCategory(note, S);
    const dup = (fitid && fitids.has(fitid)) || sigs.has(`${date}|${amt.toFixed(2)}`);
    items.push({ date, amt, note, cat, dup, selected: !dup, fitid, refund: isRefund });
  }
  items.sort((a, b) => b.date.localeCompare(a.date));
  return { format: 'ofx', headers: [], items, mapping: null };
}

function parseQifDate(raw) {
  const s = String(raw || '').trim().replace(/'/g, '/');
  const m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
  if (!m) return null;
  let y = +m[3];
  if (y < 100) y += y >= 70 ? 1900 : 2000;
  let mo = +m[1];
  let d = +m[2];
  if (mo > 12 && d <= 12) { const tmp = mo; mo = d; d = tmp; }
  if (y < 1990 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function parseQIF(text, { S = null, includeRefunds = false } = {}) {
  const { sigs } = existingIndex(S);
  const records = String(text || '').replace(/\r\n?/g, '\n').split(/^\^\s*$/m);
  const items = [];
  for (const rec of records) {
    let date = null;
    let rawAmt = NaN;
    let payee = '';
    let memo = '';
    for (const line of rec.split('\n')) {
      const code = line[0];
      const val = line.slice(1).trim();
      if (code === 'D') date = parseQifDate(val);
      else if (code === 'T' || code === 'U') rawAmt = parseFloat(val.replace(/,/g, ''));
      else if (code === 'P') payee = val;
      else if (code === 'M') memo = val;
    }
    if (!date || !isFinite(rawAmt) || rawAmt === 0) continue;
    const isRefund = rawAmt > 0;
    if (isRefund && !includeRefunds) continue;
    const amt = r2(Math.abs(rawAmt));
    if (!(amt > 0)) continue;
    const note = (payee || memo).replace(/\s+/g, ' ').trim().slice(0, 60);
    const cat = guessDailyCategory(note, S);
    const dup = sigs.has(`${date}|${amt.toFixed(2)}`);
    items.push({ date, amt, note, cat, dup, selected: !dup, fitid: '', refund: isRefund });
  }
  items.sort((a, b) => b.date.localeCompare(a.date));
  return { format: 'qif', headers: [], items, mapping: null };
}

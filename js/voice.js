/* Pure client-side voice transcript parser & Web Speech API helper — zero server calls */
import { LANGUAGES } from './constants.js';
import { guessDailyCategory } from './csv.js';
import { getLang, r2 } from './i18n.js';
import { dcDef, dcName } from './math.js';

const CURRENCY_WORDS_RE = /(?<![\p{L}\p{N}_])(dollars?|bucks?|usd|euros?|eur|rubles?|rub|pounds?|gbp|pesos?|mxn|reais|reals?|brl|dólares?|долларов|доллара|доллар|рублей|рубля|рубль|руб|евро|фунтов)(?![\p{L}\p{N}_])/giu;
const FILLER_RE = /(?<![\p{L}\p{N}_])(spent|paid|for|on|at|gast[eé]|pagu[eé]|en|por|para|потратил[аи]?|заплатил[аи]?|на|за|dépensé|payé|pour|gastei|paguei|com)(?![\p{L}\p{N}_])/giu;

/* Parses a spoken phrase like "14.50 coffee Starbucks", "Starbucks 6,50", or "кофе 350 старбакс"
   into { amt, cat, note }. Works cleanly across EN, ES, RU, FR, PT. */
export function parseVoiceExpense(transcript, S, lang = getLang()) {
  const raw = String(transcript || '').trim();
  if (!raw) return { amt: null, cat: null, note: '' };

  // Extract first monetary number (handles "14.50", "14,50", "$14.50", "1 250", "350₽")
  let amt = null;
  let rest = raw;
  const numRe = /(?:[$€₽£]\s*)?(\d{1,3}(?:[\s,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?:\s*[$€₽£])?/;
  const m = numRe.exec(raw);
  if (m) {
    let numStr = m[1].replace(/\s+/g, '');
    if (/^\d+,\d{1,2}$/.test(numStr)) numStr = numStr.replace(',', '.');
    else numStr = numStr.replace(/,/g, '');
    const v = parseFloat(numStr);
    if (Number.isFinite(v) && v > 0) {
      amt = r2(v);
      rest = (raw.slice(0, m.index) + ' ' + raw.slice(m.index + m[0].length)).trim();
    }
  }

  // Strip currency words & leading filler verbs to build a clean note
  const cleaned = rest
    .replace(CURRENCY_WORDS_RE, ' ')
    .replace(FILLER_RE, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '')
    .trim();

  // Match category: first check explicit daily category names in current lang & English, then merchant rules
  let cat = null;
  const low = raw.toLowerCase();
  const dcats = S?.settings?.dcats || [];
  for (const dc of dcats) {
    const def = dcDef(dc.id);
    const names = [dcName(dc, lang), def?.en, def?.es, def?.ru, def?.fr, def?.pt, dc.id]
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    if (names.some((n) => n.length >= 3 && low.includes(n))) {
      cat = dc.id;
      break;
    }
  }
  if (!cat && cleaned) {
    cat = guessDailyCategory(cleaned, S);
  }
  if (!cat) cat = S?.settings?.lastCat || 'other';

  const note = cleaned ? cleaned[0].toUpperCase() + cleaned.slice(1) : '';
  return { amt, cat, note: note.slice(0, 60) };
}

export function supportsVoice() {
  return typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function startVoiceCapture({ lang = getLang(), onResult, onState, onError }) {
  if (!supportsVoice()) {
    onError?.('unsupported');
    return null;
  }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const rec = new SR();
  rec.lang = LANGUAGES[lang]?.loc || 'en-US';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  onState?.('listening');
  rec.onresult = (ev) => {
    const transcript = ev.results?.[0]?.[0]?.transcript || '';
    onState?.('idle');
    onResult?.(transcript);
  };
  rec.onerror = (ev) => {
    onState?.('idle');
    onError?.(ev.error || 'error');
  };
  rec.onend = () => onState?.('idle');
  try {
    rec.start();
  } catch {
    onState?.('idle');
    onError?.('start_failed');
  }
  return rec;
}

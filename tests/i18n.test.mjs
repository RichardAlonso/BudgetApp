/* Zero-dependency tests for multi-language coverage, Russian plurals, currencies, and multi-occurrence bills */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ACCOUNT_TYPES, ALL_CURRENCIES, FONTS, GOALS, LANGUAGES, PALETTES, SHAPES } from '../js/constants.js';
import { FEEDBACK_TYPES } from '../js/feedback.js';
import { dayN, fm, L, moN, pluralWord, rcN, setLocale, tc } from '../js/i18n.js';
import { FR } from '../js/locales/fr.js';
import { PT } from '../js/locales/pt.js';
import { RU } from '../js/locales/ru.js';
import { cashflow, isOccurrencePaid } from '../js/math.js';

function collectKeys(dir) {
  const keys = new Set();
  function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && e.name !== 'locales') walk(p);
      else if (p.endsWith('.js')) {
        const src = fs.readFileSync(p, 'utf8');
        const re = /\bL\(/g;
        let m;
        while ((m = re.exec(src))) {
          if (src.slice(Math.max(0, m.index - 10), m.index).includes('function ')) continue;
          let i = m.index + 2;
          while (i < src.length && /\s/.test(src[i])) i++;
          const ch = src[i];
          if (ch === "'" || ch === '"') {
            let j = i + 1;
            let s = '';
            while (j < src.length && src[j] !== ch) {
              if (src[j] === '\\') {
                const nx = src[j + 1];
                s += nx === 'n' ? '\n' : nx === 't' ? '\t' : nx;
                j += 2;
                continue;
              }
              s += src[j++];
            }
            keys.add(s);
          }
        }
      }
    }
  }
  walk(dir);
  for (const p of Object.values(PALETTES)) keys.add(p[0]);
  for (const f of Object.values(FONTS)) keys.add(f[0]);
  for (const s of Object.values(SHAPES)) keys.add(s[0]);
  for (const g of Object.values(GOALS)) keys.add(g[1]);
  for (const c of ALL_CURRENCIES) keys.add(c.en);
  for (const a of ACCOUNT_TYPES) keys.add(a.en);
  for (const fb of FEEDBACK_TYPES) keys.add(fb.en);
  return keys;
}

test('Locale dictionaries (RU, FR, PT) cover 100% of L() keys and preserve all {placeholders}', () => {
  const keys = collectKeys(path.resolve('js'));
  const dicts = { ru: RU, fr: FR, pt: PT };
  for (const [lang, dict] of Object.entries(dicts)) {
    const missing = [];
    const badVars = [];
    for (const k of keys) {
      const v = dict[k];
      if (typeof v !== 'string' || !v.length) {
        missing.push(k);
        continue;
      }
      const expected = [...k.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      const actual = [...v.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      if (JSON.stringify(expected) !== JSON.stringify(actual)) {
        badVars.push({ k, v, expected, actual });
      }
    }
    assert.equal(missing.length, 0, `${lang} missing ${missing.length} keys (first: ${missing.slice(0, 5).join(', ')})`);
    assert.equal(badVars.length, 0, `${lang} placeholder mismatches: ${JSON.stringify(badVars.slice(0, 3))}`);
  }
});

test('Russian 3-form plurals and category names work accurately', () => {
  setLocale({ lang: 'ru', currency: 'RUB' });
  assert.equal(moN(1), '1 месяц');
  assert.equal(moN(2), '2 месяца');
  assert.equal(moN(5), '5 месяцев');
  assert.equal(moN(11), '11 месяцев');
  assert.equal(moN(21), '21 месяц');
  assert.equal(rcN(1), '1 чек');
  assert.equal(rcN(3), '3 чека');
  assert.equal(rcN(7), '7 чеков');
  assert.equal(dayN(1), '1 день');
  assert.equal(dayN(4), '4 дня');
  assert.equal(dayN(14), '14 дней');
  assert.equal(pluralWord(2, 'item'), 'пункта');
  assert.equal(tc('Fixed'), 'Постоянные');
  assert.equal(tc('Savings'), 'Сбережения');
  assert.ok(L('Settings', 'Ajustes').length > 0 && L('Settings', 'Ajustes') !== 'Settings');
  setLocale({ lang: 'en', currency: 'USD' });
});

test('All 5 languages and 12 currencies format without error', () => {
  for (const lang of Object.keys(LANGUAGES)) {
    for (const c of ALL_CURRENCIES) {
      setLocale({ lang, currency: c.code });
      const formatted = fm(1234.56);
      assert.ok(typeof formatted === 'string' && formatted.length >= 4, `${lang}/${c.code}: ${formatted}`);
    }
  }
  setLocale({ lang: 'en', currency: 'USD' });
});

test('Multi-occurrence bills track paid status per due date in isOccurrencePaid() and cashflow()', () => {
  const exp = {
    sid: 'e1',
    name: 'Childcare',
    cat: 'Fixed',
    amount: 200,
    freq: 'twice_monthly',
    day1: 5,
    day2: 20,
    paid: false,
    paidDates: ['2026-04-05'],
  };
  assert.equal(isOccurrencePaid(exp, '2026-04-05'), true);
  assert.equal(isOccurrencePaid(exp, '2026-04-20'), false);

  const S = {
    settings: { dcats: [], rollover: false, dailyLine: null, lang: 'en' },
    months: {
      '2026-04': {
        incomes: [{ sid: 'i1', name: 'Job', amount: 2000, freq: 'monthly', day1: 1 }],
        expenses: [exp],
        alloc: {},
        over: {},
        daily: [],
      },
    },
  };
  const cf = cashflow(S, '2026-04', 500, {});
  const d5 = cf.days.find((d) => d.d === 5).evs.find((e) => e.name === 'Childcare');
  const d20 = cf.days.find((d) => d.d === 20).evs.find((e) => e.name === 'Childcare');
  assert.equal(d5.paid, true);
  assert.equal(d20.paid, false);
});

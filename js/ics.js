/* Pure RFC 5545 iCalendar (.ics) generator for bill due-date reminders — zero DOM dependencies */
import { addM, ds, fm, pd, r2, tc } from './i18n.js';
import { expDates, getMonth, planned } from './math.js';

function icsEscape(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function fmtYMD(t) {
  return ds(t).replace(/-/g, '');
}

function nextDayYMD(t) {
  return fmtYMD(t + 86400000);
}

/* Generates a standards-compliant .ics calendar file containing all dated bills for `monthsAhead` months,
   each with a 2-day advance reminder alarm so users get native phone/desktop alerts without a server. */
export function buildBillsICS(S, startMonth, monthsAhead = 3, reminderDays = 2) {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Monthly Budget Planner//Bills Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Budget Bills',
  ];

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const seen = new Set();
  const baseMonth = getMonth(S, startMonth);
  let count = 0;

  for (let i = 0; i < monthsAhead; i++) {
    const k = addM(startMonth, i);
    const m = S.months[k];
    const exps = m && m.expenses && m.expenses.length
      ? m.expenses
      : baseMonth.expenses.filter((e) => e.recurring || e.freq === 'every_n_months');

    for (const e of exps) {
      const dates = expDates(e, k).filter((t) => t != null);
      if (!dates.length) continue;
      const perAmt = ['twice_monthly', 'biweekly', 'weekly', 'every_n_months'].includes(e.freq)
        ? r2(+e.amount || 0)
        : planned(S, e, k);

      for (const t of dates) {
        const ymd = fmtYMD(t);
        const uidKey = `${e.sid}-${ymd}`;
        if (seen.has(uidKey)) continue;
        seen.add(uidKey);
        count++;

        const summary = `${e.name} (${fm(perAmt)})`;
        const descParts = [`Category: ${tc(e.cat)}`, `Amount: ${fm(perAmt)}`];
        if (e.notes) descParts.push(`Notes: ${e.notes}`);

        lines.push(
          'BEGIN:VEVENT',
          `UID:${uidKey}@monthly-budget-planner`,
          `DTSTAMP:${stamp}`,
          `DTSTART;VALUE=DATE:${ymd}`,
          `DTEND;VALUE=DATE:${nextDayYMD(t)}`,
          `SUMMARY:${icsEscape(summary)}`,
          `DESCRIPTION:${icsEscape(descParts.join('\n'))}`,
          'TRANSP:TRANSPARENT',
          'BEGIN:VALARM',
          'ACTION:DISPLAY',
          `DESCRIPTION:${icsEscape(summary)}`,
          `TRIGGER:-P${Math.max(0, Math.round(reminderDays))}D`,
          'END:VALARM',
          'END:VEVENT'
        );
      }
    }
  }

  lines.push('END:VCALENDAR');
  return { text: lines.join('\r\n') + '\r\n', count };
}

export function previewICSCount(S, startMonth, monthsAhead = 3) {
  return buildBillsICS(S, startMonth, monthsAhead).count;
}

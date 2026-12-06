/**
 * Google Apps Script — BudgetApp Feedback Receiver
 *
 * How to connect to your Google Sheet (takes ~60 seconds):
 * 1. Create a new Google Sheet (https://sheets.new) named "BudgetApp Feedback".
 * 2. Click Extensions → Apps Script.
 * 3. Delete any default code, paste this entire file, and click Save (Ctrl/Cmd+S).
 * 4. Click Deploy → New deployment → select type "Web app":
 *      - Execute as: Me
 *      - Who has access: Anyone
 *    Click Deploy, authorize when prompted, and copy the Web app URL
 *    (https://script.google.com/macros/s/.../exec).
 * 5. Paste that URL into FEEDBACK_ENDPOINT in js/constants.js (or send it to your assistant).
 *
 * Security notes:
 * - Visitors can ONLY append feedback rows; they can NEVER read your spreadsheet.
 * - Leading formula characters (=, +, -, @) are escaped so cell values stay plain text.
 */

const SHEET_NAME = 'Feedback';
const HEADERS = [
  'Timestamp (UTC)',
  'Type',
  'Rating (1-5)',
  'Message',
  'Contact',
  'Language',
  'App Version',
  'Device',
];

function safeCell_(val) {
  const s = String(val == null ? '' : val).trim();
  if (/^[=+\-@]/.test(s)) return "'" + s;
  return s;
}

function getOrCreateSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
  }
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    const hdr = sheet.getRange(1, 1, 1, HEADERS.length);
    hdr.setFontWeight('bold');
    hdr.setBackground('#0b5d63');
    hdr.setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.setColumnWidth(1, 175);
    sheet.setColumnWidth(2, 110);
    sheet.setColumnWidth(3, 100);
    sheet.setColumnWidth(4, 420);
    sheet.setColumnWidth(5, 200);
    sheet.setColumnWidth(6, 85);
    sheet.setColumnWidth(7, 95);
    sheet.setColumnWidth(8, 180);
  }
  return sheet;
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonOut_({ ok: true, service: 'budgetapp-feedback' });
}

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const data = JSON.parse(raw);
    const message = String(data.message || '').trim().slice(0, 1500);
    if (!message) {
      return jsonOut_({ ok: false, error: 'Message is required' });
    }

    const validTypes = ['idea', 'bug', 'love', 'question'];
    const type = validTypes.indexOf(data.type) >= 0 ? data.type : 'idea';
    const ratingNum = Number(data.rating);
    const rating = (ratingNum >= 1 && ratingNum <= 5) ? Math.round(ratingNum) : '';

    const sheet = getOrCreateSheet_();
    sheet.appendRow([
      new Date().toISOString(),
      safeCell_(type),
      rating,
      safeCell_(message),
      safeCell_(String(data.contact || '').slice(0, 120)),
      safeCell_(String(data.lang || '').slice(0, 10)),
      safeCell_(String(data.version || '').slice(0, 20)),
      safeCell_(String(data.device || '').slice(0, 120)),
    ]);

    const last = sheet.getLastRow();
    sheet.getRange(last, 4).setWrap(true);

    return jsonOut_({ ok: true, row: last });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message || err) });
  }
}

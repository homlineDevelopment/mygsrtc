/**
 * My GSRTC – attendance receiver for Google Sheets.
 *
 * SETUP (once):
 *  1. Either open your Google Sheet -> Extensions -> Apps Script (then leave SHEET_ID empty),
 *     or create a standalone project at script.google.com and put the sheet's ID in SHEET_ID.
 *  2. Delete any code there and paste this whole file. Save.
 *  3. Change SECRET below to any long random text (the same text goes into the portal's Settings).
 *  4. Click Deploy -> New deployment -> type "Web app".
 *       Execute as: Me      Who has access: Anyone
 *     Click Deploy, authorise when asked, and copy the "Web app URL".
 *  5. In the portal: Settings -> Google Sheet, paste the URL and the same secret, click "Test connection".
 */
var SECRET = 'CHANGE-THIS-SECRET'; // use a long random text; the same text goes into the portal's Settings
// Leave SHEET_ID empty when the script was created from the sheet (Extensions -> Apps Script).
// For a standalone script, put the sheet's ID here (the long text between /d/ and /edit in its address).
var SHEET_ID = '';
var TAB = 'Attendance';
var HEADERS = ['Date', 'Emp ID', 'Name', 'Department', 'Designation', 'First In', 'Last Out', 'Total Hours', 'In/Out Log', 'Status', 'Early Departure', 'Source', 'Remarks', 'Recorded At'];

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    var body = JSON.parse(e.postData.contents);
    if (body.secret !== SECRET) return out({ ok: false, error: 'Wrong secret' });
    var sheet = getSheet();
    if (body.action === 'ping') return out({ ok: true, message: 'Connected to "' + sheet.getParent().getName() + '"' });
    if (body.action === 'upsert') { upsert(sheet, body.row); return out({ ok: true }); }
    if (body.action === 'clear') { if (sheet.getLastRow() > 1) sheet.deleteRows(2, sheet.getLastRow() - 1); return out({ ok: true }); }
    return out({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

function doGet() { return out({ ok: true, message: 'My GSRTC attendance receiver is running' }); }

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function getSheet() {
  var ss = SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(TAB);
  if (!sh) sh = ss.insertSheet(TAB);
  if (sh.getLastRow() === 0) {
    sh.appendRow(HEADERS);
    sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold').setBackground('#17324d').setFontColor('#ffffff');
    sh.setFrozenRows(1);
    sh.getRange('A:B').setNumberFormat('@'); // keep dates / IDs as plain text
  }
  return sh;
}

// Google Sheets may turn '2026-12-21' into a real date, so compare in a normalised form.
function norm(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v);
}

// One row per employee per date; later scans (check-out, coming back) update the same row.
function upsert(sh, r) {
  var values = [r.date, r.empCode, r.name, r.department, r.designation, r.checkIn, r.checkOut, r.totalHours, r.log,
    r.status, r.early ? 'Yes' : '', r.source, r.remarks, r.recordedAt];
  var last = sh.getLastRow();
  if (last > 1) {
    var keys = sh.getRange(2, 1, last - 1, 2).getValues();
    for (var i = 0; i < keys.length; i++) {
      if (norm(keys[i][0]) === r.date && norm(keys[i][1]) === r.empCode) {
        sh.getRange(i + 2, 1, 1, values.length).setValues([values]);
        return;
      }
    }
  }
  sh.appendRow(values);
}

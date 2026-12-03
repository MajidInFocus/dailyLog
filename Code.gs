/**
 * Daily Study Log - backend (Google Apps Script web app).
 *
 * Receives answers + files from the website, saves files to Drive and
 * answers to a Google Sheet. Runs under YOUR Google account, so she never signs in.
 *
 * 1. Change PASSCODE below.
 * 2. Run setup() once (creates the Drive folder + Sheet).
 * 3. Deploy > New deployment > Web app > Execute as: Me > Who has access: Anyone.
 */

// ===== SETTINGS =====
const PASSCODE = 'CHANGE-ME-1234';          // what she types on the site. Use 8+ characters.
const ROOT_FOLDER_NAME = 'Minah Daily Log';  // Drive folder setup() creates
const SPREADSHEET_NAME = 'Minah Daily Log - Responses';
const MAX_FILE_MB = 20;                      // per file. Keep equal to MAX_FILE_MB in js/config.js
const SCHEMA_VERSION = 1;
// ====================

const ALLOWED_MIME = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/heic': 'heic', 'image/heif': 'heif', 'application/pdf': 'pdf'
};
const CATEGORIES = ['notes', 'coursebook', 'workbook', 'matherrors'];
const BLOCK_RE = /^(b\d|day)$/;

const LOG_HEADERS = [
  'Submitted at', 'Log date', 'Weekday', 'Day type', 'Day type (other)', 'Rest day',
  'B1 subject', 'B1 section', 'B1 coursebook', 'B1 workbook', 'B1 finished plan', 'B1 notes files', 'B1 coursebook files', 'B1 workbook files',
  'B2 subject', 'B2 section', 'B2 coursebook', 'B2 workbook', 'B2 finished plan', 'B2 notes files', 'B2 coursebook files', 'B2 workbook files',
  'Minutes studied', 'Difficulty (1-5)', 'Stuck on', 'Cue questions missed', 'Maths error files', 'Most interesting',
  'File count', 'Day folder', 'Resubmission', 'Submission ID', 'Schema', 'Raw JSON'
];
const BLOCK_HEADERS = [
  'Submitted at', 'Log date', 'Submission ID', 'Block', 'Block label', 'Subject', 'Section',
  'Coursebook', 'Workbook', 'Finished plan', 'Notes files', 'Coursebook files', 'Workbook files'
];
const FILE_HEADERS = [
  'Uploaded at', 'Log date', 'Submission ID', 'Block', 'Subject', 'Category', 'File name', 'Type', 'Size (KB)', 'Link', 'File ID'
];

/* ------------------------------------------------------------------ */
/* One-time setup. Run this from the editor (select setup, click Run). */
/* ------------------------------------------------------------------ */
function setup() {
  const props = PropertiesService.getScriptProperties();

  let folder = getById_(props.getProperty('ROOT_FOLDER_ID'), id => DriveApp.getFolderById(id));
  if (!folder) {
    folder = DriveApp.createFolder(ROOT_FOLDER_NAME);
    props.setProperty('ROOT_FOLDER_ID', folder.getId());
  }

  let ss = getById_(props.getProperty('SPREADSHEET_ID'), id => SpreadsheetApp.openById(id));
  if (!ss) {
    ss = SpreadsheetApp.create(SPREADSHEET_NAME);
    props.setProperty('SPREADSHEET_ID', ss.getId());
    DriveApp.getFileById(ss.getId()).moveTo(folder);
  }
  ensureSheets_(ss);

  Logger.log('Setup OK.');
  Logger.log('Drive folder: ' + folder.getUrl());
  Logger.log('Sheet:        ' + ss.getUrl());
  if (PASSCODE === 'CHANGE-ME-1234') Logger.log('WARNING: change PASSCODE at the top of Code.gs before deploying.');
}

/** Optional: run to check everything works without the website. */
function selfTest() {
  const date = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const sid = date + '-selftest' + Math.floor(Math.random() * 1e6);
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  const up = route_({ action: 'upload', passcode: PASSCODE, submissionId: sid, date: date, block: 'b1', category: 'notes',
    subjectCode: 'Bio', index: 1, fileName: 'test.png', mimeType: 'image/png', data: png });
  Logger.log(JSON.stringify(up));
  const sub = route_({ action: 'submit', passcode: PASSCODE, submissionId: sid, answers: {
    schemaVersion: 1, date: date, dayType: 'Normal', restDay: false, studyMinutes: 1, difficulty: 1,
    interesting: 'Self-test row. Delete me.', blocks: [{ key: 'b1', label: 'Morning block', subject: 'Biology', subjectCode: 'Bio',
      section: '1.1', coursebook: 'none', workbook: 'none', finished: 'Yes' }] } });
  Logger.log(JSON.stringify(sub));
}

/* ------------------------------------------------------------------ */
/* Web endpoints                                                       */
/* ------------------------------------------------------------------ */
function doGet() {
  // Health check only. Never returns her data.
  return json_({ ok: true, service: 'daily-log', schema: SCHEMA_VERSION });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'BAD_REQUEST', message: 'Request was not valid JSON.' });
  }
  return json_(route_(body));
}

function route_(body) {
  try {
    if (String(body.passcode || '') !== PASSCODE) {
      Utilities.sleep(800); // slow down guessing
      return { ok: false, error: 'WRONG_PASSCODE', message: 'Wrong passcode.' };
    }
    const props = PropertiesService.getScriptProperties();
    if (!props.getProperty('ROOT_FOLDER_ID') || !props.getProperty('SPREADSHEET_ID')) {
      return { ok: false, error: 'NOT_SET_UP', message: 'Run setup() in Apps Script first.' };
    }
    switch (body.action) {
      case 'ping': return { ok: true };
      case 'upload': return handleUpload_(body);
      case 'submit': return handleSubmit_(body);
      default: return { ok: false, error: 'BAD_REQUEST', message: 'Unknown action.' };
    }
  } catch (err) {
    console.error(err && err.stack || err);
    const msg = String(err && err.message || err);
    const busy = /lock|timed out|Service invoked too many times|try again/i.test(msg);
    return { ok: false, error: busy ? 'SERVER_BUSY' : 'SERVER_ERROR', message: 'Server error: ' + msg };
  }
}

/* ------------------------------------------------------------------ */
/* Upload one file                                                     */
/* ------------------------------------------------------------------ */
function handleUpload_(b) {
  const date = checkDate_(b.date);
  const sid = checkSid_(b.submissionId);
  if (!BLOCK_RE.test(String(b.block))) throw new Error('Bad block');
  if (CATEGORIES.indexOf(b.category) === -1) throw new Error('Bad category');
  const subj = /^[A-Za-z]{1,12}$/.test(String(b.subjectCode)) ? b.subjectCode : 'NA';
  const idx = Math.max(1, Math.min(99, parseInt(b.index, 10) || 1));
  const ext = ALLOWED_MIME[b.mimeType];
  if (!ext) return { ok: false, error: 'BAD_TYPE', message: 'Only photos or PDFs are allowed.' };

  const bytes = Utilities.base64Decode(String(b.data || ''));
  if (!bytes.length) return { ok: false, error: 'EMPTY_FILE', message: 'The file is empty.' };
  if (bytes.length > MAX_FILE_MB * 1024 * 1024) {
    return { ok: false, error: 'TOO_BIG', message: 'File is over ' + MAX_FILE_MB + ' MB.' };
  }

  // e.g. 2026-12-02_B1_Bio_notes_01.jpg
  const blockTag = b.block === 'day' ? 'Day' : String(b.block).toUpperCase();
  const name = [date, blockTag, subj, b.category, ('0' + idx).slice(-2)].join('_') + '.' + ext;

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let file, folder;
  try {
    folder = dayFolder_(date);
    file = folder.createFile(Utilities.newBlob(bytes, b.mimeType, name));
    file.setDescription('Submission ' + sid + ' | original name: ' + String(b.fileName || '').slice(0, 200));
    sheet_('Files').appendRow([
      new Date(), toDate_(date), sid, b.block, subj, b.category, name, b.mimeType,
      Math.round(bytes.length / 1024), file.getUrl(), file.getId()
    ].map(safe_));
  } finally {
    lock.releaseLock();
  }
  return { ok: true, fileId: file.getId(), url: file.getUrl(), name: name };
}

/* ------------------------------------------------------------------ */
/* Save the answers (after all files are uploaded)                     */
/* ------------------------------------------------------------------ */
function handleSubmit_(b) {
  const sid = checkSid_(b.submissionId);
  const a = b.answers || {};
  const date = checkDate_(a.date);
  const blocks = Array.isArray(a.blocks) ? a.blocks.slice(0, 6) : [];

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = spreadsheet_();
    const logs = ss.getSheetByName('Logs');

    // Already submitted with this ID (e.g. reply was lost and she pressed Try again)? Don't add twice.
    if (logs.getLastRow() > 1 &&
        logs.getRange(2, LOG_HEADERS.indexOf('Submission ID') + 1, logs.getLastRow() - 1, 1)
            .createTextFinder(sid).matchEntireCell(true).findNext()) {
      return { ok: true, duplicate: true };
    }

    // Files uploaded for this submission, grouped "block|category" -> [url]
    const files = filesFor_(ss, sid);
    const links = (block, cat) => (files[block + '|' + cat] || []).join('\n');
    const fileCount = Object.keys(files).reduce((n, k) => n + files[k].length, 0);

    const resub = logs.getLastRow() > 1 &&
      !!logs.getRange(2, 2, logs.getLastRow() - 1, 1).getDisplayValues()
        .some(r => r[0] === date || r[0] === Utilities.formatDate(toDate_(date), Session.getScriptTimeZone(), 'yyyy-MM-dd'));

    const bk = key => blocks.filter(x => x && x.key === key)[0] || {};
    const blockCols = key => {
      const x = bk(key);
      const fin = x.finished === 'Other' && x.finishedOther ? 'Other: ' + x.finishedOther : (x.finished || '');
      return [x.subject || '', x.section || '', x.coursebook || '', x.workbook || '', fin,
        links(key, 'notes'), links(key, 'coursebook'), links(key, 'workbook')];
    };

    const now = new Date();
    const d = toDate_(date);
    const row = [
      now, d, Utilities.formatDate(d, Session.getScriptTimeZone(), 'EEEE'),
      a.dayType || '', a.dayTypeOther || '', a.restDay ? 'Yes' : 'No'
    ].concat(blockCols('b1'), blockCols('b2'), [
      Number(a.studyMinutes) || 0, Number(a.difficulty) || '', a.stuck || '', a.cueMissed || '',
      links('day', 'matherrors'), a.interesting || '',
      fileCount, dayFolder_(date).getUrl(), resub ? 'Yes' : 'No', sid, a.schemaVersion || SCHEMA_VERSION,
      JSON.stringify(a).slice(0, 45000)
    ]);
    logs.appendRow(row.map(safe_));

    const bsheet = ss.getSheetByName('Blocks');
    blocks.forEach(x => {
      if (!x || !BLOCK_RE.test(String(x.key))) return;
      const fin = x.finished === 'Other' && x.finishedOther ? 'Other: ' + x.finishedOther : (x.finished || '');
      bsheet.appendRow([now, d, sid, x.key, x.label || '', x.subject || '', x.section || '',
        x.coursebook || '', x.workbook || '', fin,
        (files[x.key + '|notes'] || []).length, (files[x.key + '|coursebook'] || []).length,
        (files[x.key + '|workbook'] || []).length].map(safe_));
    });

    return { ok: true, resubmission: resub, fileCount: fileCount };
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function getById_(id, fn) {
  if (!id) return null;
  try { return fn(id); } catch (e) { return null; }
}

function spreadsheet_() {
  return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID'));
}

function sheet_(name) {
  return spreadsheet_().getSheetByName(name);
}

function ensureSheets_(ss) {
  [['Logs', LOG_HEADERS], ['Blocks', BLOCK_HEADERS], ['Files', FILE_HEADERS]].forEach(([name, headers]) => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  const def = ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);
  ss.getSheetByName('Logs').getRange('A:A').setNumberFormat('yyyy-mm-dd hh:mm');
  ss.getSheetByName('Logs').getRange('B:B').setNumberFormat('yyyy-mm-dd');
  ss.getSheetByName('Blocks').getRange('B:B').setNumberFormat('yyyy-mm-dd');
  ss.getSheetByName('Files').getRange('B:B').setNumberFormat('yyyy-mm-dd');
}

// Root / 2026-12 / 2026-12-02
function dayFolder_(date) {
  const root = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('ROOT_FOLDER_ID'));
  return childFolder_(childFolder_(root, date.slice(0, 7)), date);
}

function childFolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function filesFor_(ss, sid) {
  const sh = ss.getSheetByName('Files');
  const out = {};
  if (sh.getLastRow() < 2) return out;
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, FILE_HEADERS.length).getValues();
  rows.forEach(r => {
    if (String(r[2]) !== sid) return;
    const k = r[3] + '|' + r[5];
    (out[k] = out[k] || []).push(r[9]);
  });
  return out;
}

function checkDate_(s) {
  s = String(s || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('Bad date');
  return s;
}

function checkSid_(s) {
  s = String(s || '');
  if (!/^[A-Za-z0-9-]{6,60}$/.test(s)) throw new Error('Bad submission ID');
  return s;
}

function toDate_(s) {
  const p = s.split('-').map(Number);
  return new Date(p[0], p[1] - 1, p[2]);
}

// Stop typed text like "=..." being run as a spreadsheet formula.
function safe_(v) {
  if (typeof v !== 'string') return v;
  v = v.slice(0, 45000);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

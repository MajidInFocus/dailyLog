/*
 * Site settings. This is the ONLY site file you normally edit.
 * Do NOT put the passcode or admin key here: this file is public on GitHub.
 */
window.APP_CONFIG = {
  // Web App URL from Apps Script (Deploy > Manage deployments). Ends in /exec
  SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbzquElIInhgv7pCkwP777tmdq3836xKWnHrpfuW0Z7RkfTguZV3JsG18GT0uYP2zBKYlg/exec',

  // Optional link to her study planner. Leave '' to hide.
  PLANNER_URL: '',

  // Subjects. key must match a subject in catalog.js (bio, chem, ma, eng, soc).
  // hasWorkbook shows the workbook questions. badDay = "bad day" option (reason + optional photo only).
  SUBJECTS: [
    { key: 'bio',  name: 'Biology',         code: 'Bio',    hasWorkbook: true },
    { key: 'chem', name: 'Chemistry',       code: 'Chem',   hasWorkbook: true },
    { key: 'ma',   name: 'Mathematics',     code: 'Maths',  hasWorkbook: false },
    { key: 'eng',  name: 'English',         code: 'Eng',    hasWorkbook: true },
    { key: 'soc',  name: 'Sociology',       code: 'Soc',    hasWorkbook: false },
    { key: 'bad',  name: 'Other (Bad Day)', code: 'BadDay', hasWorkbook: false, badDay: true }
  ],

  // Study days she can pick herself. Days off only work with a one-time code from Mj
  // (kinds of day off are CODE_TYPES in Code.gs).
  DAY_TYPES: ['Normal', 'Light', 'Other'],

  // Study blocks. Add { key: 'b3', label: '...' } for a third block.
  BLOCKS: [
    { key: 'b1', label: 'Morning block' },
    { key: 'b2', label: 'Evening block' }
  ],

  // Reasons she can pick when something got her stuck.
  STUCK_REASONS: [
    "I didn't understand the idea",
    "I couldn't start the question",
    'My method was wrong',
    'It took too long',
    'I did not know a word or term'
  ],

  // Extra parts of the site. Set on: true to show a tab. The log is always on.
  // keys = her answer-key page (switch on when keys are ready). quiz = not built yet.
  MODULES: [
    { id: 'keys', on: true,  file: 'keys.js', label: 'Answer keys' },
    { id: 'quiz', on: false, file: 'quiz.js', label: 'Quiz' }
  ],

  // Uploads
  IMAGE_MAX_SIDE: 2000,     // her photos are shrunk to this many pixels on the long side
  IMAGE_QUALITY: 0.8,       // JPEG quality after shrinking (0-1)
  MAX_FILE_MB: 20,          // per file, after shrinking. Must match MAX_FILE_MB in Code.gs
  MAX_FILES_PER_FIELD: 10
};

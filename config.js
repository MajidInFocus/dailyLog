/*
 * Site settings. This is the ONLY file you normally need to edit.
 * Do NOT put the passcode here: this file is public on GitHub.
 */
window.APP_CONFIG = {
  // Paste the Web App URL from Apps Script (Deploy > Manage deployments). Ends in /exec
  SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbya5QPKXaeWyhZV9hPKq6F3-RkPsNM_O07tPNA3tcyBf2mXTOxpWodXYO5mnpU4V_Y40g/exec',

  // Optional link to her study planner (Google Sheet, PDF, etc). Leave '' to hide.
  PLANNER_URL: '',

  // Subjects. code = short tag used in file names. hasWorkbook = shows workbook fields.
  SUBJECTS: [
    { name: 'Biology',         code: 'Bio',    hasWorkbook: true },
    { name: 'Chemistry',       code: 'Chem',   hasWorkbook: true },
    { name: 'Mathematics',     code: 'Maths',  hasWorkbook: false },
    { name: 'English',         code: 'Eng',    hasWorkbook: true },
    { name: 'Sociology',       code: 'Soc',    hasWorkbook: false },
    { name: 'Other (Bad Day)', code: 'BadDay', hasWorkbook: false, badDay: true }
  ],

  // Study days she can pick herself. Days off (sick, family day, emergencies) are NOT listed
  // here on purpose: they only work with a one-time code from Mj. The kinds of day off are
  // set in CODE_TYPES in Code.gs (see ADMIN_README.md).
  DAY_TYPES: ['Normal', 'Light', 'Other'],

  // Study blocks. Add a third entry here to get a third block (key must be b3, b4...).
  BLOCKS: [
    { key: 'b1', label: 'Morning block' },
    { key: 'b2', label: 'Evening block' }
  ],

  // Uploads
  IMAGE_MAX_SIDE: 2000,     // photos are shrunk to this many pixels on the long side
  IMAGE_QUALITY: 0.8,       // JPEG quality after shrinking (0-1)
  MAX_FILE_MB: 20,          // per file, after shrinking. Must match MAX_FILE_MB in Code.gs
  MAX_FILES_PER_FIELD: 10
};

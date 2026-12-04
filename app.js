/* Daily Study Log - front end. No libraries, no sign-in. */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG;
  var DRAFT_KEY = 'dailylog.draft.v1';
  var PASS_KEY = 'dailylog.passcode';
  var SCHEMA_VERSION = 1;

  var form = document.getElementById('logForm');
  var statusCard = document.getElementById('statusCard');
  var codeCard = document.getElementById('codeCard');   // "Not a study day?" box
  var codeView = document.getElementById('codeView');   // short form after a code is accepted
  var codeMode = null;          // { code, type, label, ask, done, date } once the server accepts a code
  var codeSubmissionId = null;  // kept across "Try again" so a lost reply never saves twice

  // fieldKey -> [{ id, file }]
  var filesByField = {};
  // file id -> upload result (so "Try again" skips files already sent)
  var uploadedById = {};
  var submissionId = null;
  var submissionStamp = null;
  var passcode = '';
  var lastErrorWasPasscode = false;

  /* ---------- helpers ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }
  function todayStr() {
    var d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  }
  function uid() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  function fmtSize(b) {
    return b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1024 / 1024).toFixed(1) + ' MB';
  }
  function subjectByName(name) {
    for (var i = 0; i < CFG.SUBJECTS.length; i++) if (CFG.SUBJECTS[i].name === name) return CFG.SUBJECTS[i];
    return null;
  }
  function radioValue(name) {
    var r = form.querySelector('input[name="' + name + '"]:checked');
    return r ? r.value : '';
  }
  function val(name) {
    var e = form.elements[name];
    return e ? String(e.value || '').trim() : '';
  }
  // Days off now go through a code from Mj, so normally no day type is a rest day here.
  function isRestDay() { return (CFG.REST_DAY_TYPES || []).indexOf(radioValue('dayType')) !== -1; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function makeChips(container, name, options) {
    options.forEach(function (opt) {
      var lab = el('label', { 'class': 'chip' });
      var inp = el('input', { type: 'radio', name: name, value: opt });
      lab.appendChild(inp);
      lab.appendChild(el('span', null, opt));
      container.appendChild(lab);
    });
  }

  /* ---------- build the page ---------- */
  function buildBlocks() {
    var tpl = document.getElementById('blockTemplate');
    var holder = document.getElementById('blocks');
    CFG.BLOCKS.forEach(function (b) {
      var node = tpl.content.firstElementChild.cloneNode(true);
      node.setAttribute('data-block', b.key);
      $('.block-title', node).textContent = b.label;

      var sel = $('select[data-name="subject"]', node);
      CFG.SUBJECTS.forEach(function (s) { sel.appendChild(el('option', { value: s.name }, s.name)); });

      $all('[data-name]', node).forEach(function (inp) {
        inp.name = b.key + '_' + inp.getAttribute('data-name');
        inp.id = inp.name;
      });
      // link labels to inputs
      $all('label.q', node).forEach(function (lab) {
        var next = lab.nextElementSibling;
        while (next && !next.matches('input,select,textarea')) next = next.nextElementSibling;
        if (next && next.id) lab.setAttribute('for', next.id);
      });

      makeChips($('[data-choices="finished"]', node), b.key + '_finished', ['Yes', 'No', 'Partly', 'Other']);

      $all('.upload', node).forEach(function (u) {
        u.setAttribute('data-block', b.key);
        u.setAttribute('data-field', b.key + '_' + u.getAttribute('data-category'));
      });

      if (CFG.PLANNER_URL) {
        var pl = $('.planner-link', node);
        pl.href = CFG.PLANNER_URL;
        pl.classList.remove('hidden');
      }
      holder.appendChild(node);
    });
  }

  function buildUploads() {
    $all('.upload').forEach(function (u) {
      var key = u.getAttribute('data-field');
      filesByField[key] = filesByField[key] || [];
      var input = el('input', { type: 'file', accept: 'image/*,application/pdf', multiple: '', 'class': 'hidden' });
      var btn = el('button', { type: 'button', 'class': 'file-pick' }, '+ Add photos or PDF');
      var list = el('ul', { 'class': 'file-list' });
      var err = el('p', { 'class': 'err', 'data-err-files': key });
      btn.addEventListener('click', function () { input.click(); });
      input.addEventListener('change', function () {
        var picked = Array.prototype.slice.call(input.files || []);
        input.value = '';
        addFiles(key, picked);
      });
      u.appendChild(input);
      u.appendChild(btn);
      u.appendChild(list);
      u.appendChild(err);
    });
  }

  /* ---------- files ---------- */
  function addFiles(key, picked) {
    var errEl = $('[data-err-files="' + key + '"]');
    errEl.textContent = '';
    var problems = [];
    var chain = Promise.resolve();
    picked.forEach(function (f) {
      chain = chain.then(function () {
        if (filesByField[key].length >= CFG.MAX_FILES_PER_FIELD) {
          problems.push('Max ' + CFG.MAX_FILES_PER_FIELD + ' files here. Skipped ' + f.name + '.');
          return;
        }
        var isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
        var isImg = /^image\//.test(f.type);
        if (!isPdf && !isImg) { problems.push(f.name + ' is not a photo or PDF.'); return; }
        var work = isImg ? compressImage(f) : Promise.resolve(f);
        return work.then(function (out) {
          if (out.size > CFG.MAX_FILE_MB * 1024 * 1024) {
            problems.push(f.name + ' is too big (' + fmtSize(out.size) + '). Max ' + CFG.MAX_FILE_MB + ' MB. Split the PDF or use fewer pages.');
            return;
          }
          var item = { id: uid(), file: out };
          filesByField[key].push(item);
          idbPut(key, item);
        });
      });
    });
    chain.then(function () {
      renderFileList(key);
      if (problems.length) errEl.textContent = problems.join(' ');
    });
  }

  function removeFile(key, id) {
    filesByField[key] = filesByField[key].filter(function (it) { return it.id !== id; });
    delete uploadedById[id];
    idbDelete(id);
    renderFileList(key);
  }

  function renderFileList(key) {
    var list = $('.upload[data-field="' + key + '"] .file-list');
    if (!list) return;
    $all('img', list).forEach(function (img) { URL.revokeObjectURL(img.src); });
    list.innerHTML = '';
    filesByField[key].forEach(function (it) {
      var li = el('li');
      if (/^image\/(jpeg|png|webp|gif)$/.test(it.file.type)) {
        var img = el('img', { alt: '' });
        img.src = URL.createObjectURL(it.file);
        li.appendChild(img);
      } else {
        li.appendChild(el('span', { 'class': 'pdf-icon' }, it.file.type === 'application/pdf' ? 'PDF' : 'IMG'));
      }
      li.appendChild(el('span', { 'class': 'fname' }, it.file.name));
      li.appendChild(el('span', { 'class': 'fsize' }, fmtSize(it.file.size)));
      var rm = el('button', { type: 'button', 'aria-label': 'Remove ' + it.file.name }, '×');
      rm.addEventListener('click', function () { removeFile(key, it.id); });
      li.appendChild(rm);
      list.appendChild(li);
    });
    var pick = $('.upload[data-field="' + key + '"] .file-pick');
    pick.textContent = filesByField[key].length ? '+ Add more' : '+ Add photos or PDF';
    pick.classList.remove('invalid');
  }

  // Shrink photos so uploads are fast and stay under Apps Script limits.
  function compressImage(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return Promise.resolve(file); // HEIC/GIF: send as is
    return loadBitmap(file).then(function (src) {
      if (!src) return file;
      var w = src.width, h = src.height;
      var scale = Math.min(1, CFG.IMAGE_MAX_SIDE / Math.max(w, h));
      var cw = Math.round(w * scale), ch = Math.round(h * scale);
      var canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(src, 0, 0, cw, ch);
      if (src.close) src.close();
      return new Promise(function (resolve) {
        canvas.toBlob(function (blob) {
          if (!blob || blob.size >= file.size) return resolve(file);
          var name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
          try { resolve(new File([blob], name, { type: 'image/jpeg' })); }
          catch (e) { blob.name = name; resolve(blob); }
        }, 'image/jpeg', CFG.IMAGE_QUALITY);
      });
    }).catch(function () { return file; });
  }
  function loadBitmap(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return loadImgEl(file); });
    }
    return loadImgEl(file);
  }
  function loadImgEl(file) {
    return new Promise(function (resolve) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }

  /* ---------- IndexedDB: keep picked files if the page is closed ---------- */
  var dbPromise = null;
  function db() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      try {
        var req = indexedDB.open('dailylog', 1);
        req.onupgradeneeded = function () { req.result.createObjectStore('files', { keyPath: 'id' }); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    return dbPromise;
  }
  function idbTx(mode, fn) {
    return db().then(function (d) {
      if (!d) return null;
      return new Promise(function (resolve) {
        try {
          var tx = d.transaction('files', mode);
          var out = fn(tx.objectStore('files'));
          tx.oncomplete = function () { resolve(out && out.result); };
          tx.onerror = tx.onabort = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
    });
  }
  function idbPut(field, item) {
    return idbTx('readwrite', function (s) {
      return s.put({ id: item.id, field: field, name: item.file.name, type: item.file.type, blob: item.file });
    });
  }
  function idbDelete(id) { return idbTx('readwrite', function (s) { return s['delete'](id); }); }
  function idbClear() { return idbTx('readwrite', function (s) { return s.clear(); }); }
  function idbLoadAll() {
    return idbTx('readonly', function (s) { return s.getAll(); }).then(function (rows) {
      (rows || []).forEach(function (r) {
        if (!filesByField[r.field]) return;
        var f;
        try { f = new File([r.blob], r.name, { type: r.type }); } catch (e) { f = r.blob; f.name = r.name; }
        filesByField[r.field].push({ id: r.id, file: f });
      });
      Object.keys(filesByField).forEach(renderFileList);
    });
  }

  /* ---------- draft (text answers) ---------- */
  function saveDraft() {
    var data = {};
    $all('input, select, textarea', form).forEach(function (e) {
      if (!e.name || e.type === 'file' || e.name === 'passcode') return;
      if (e.type === 'radio') { if (e.checked) data[e.name] = e.value; }
      else data[e.name] = e.value;
    });
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(data)); } catch (e) { /* storage full or blocked */ }
  }
  function loadDraft() {
    var data = null;
    try { data = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch (e) { data = null; }
    if (!data) return;
    Object.keys(data).forEach(function (name) {
      var radios = form.querySelectorAll('input[type=radio][name="' + name + '"]');
      if (radios.length) {
        Array.prototype.forEach.call(radios, function (r) { r.checked = r.value === data[name]; });
      } else if (form.elements[name]) {
        form.elements[name].value = data[name];
      }
    });
  }
  function clearDraft() {
    try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ }
    return idbClear();
  }

  /* ---------- show/hide rules ---------- */
  function refreshDynamic() {
    // day type "Other"
    var dt = radioValue('dayType');
    $('#dayTypeOther').classList.toggle('hidden', dt !== 'Other');
    var rest = isRestDay();

    CFG.BLOCKS.forEach(function (b) {
      var node = $('.block[data-block="' + b.key + '"]');
      var subj = subjectByName(val(b.key + '_subject'));
      var hasWb = !subj || subj.hasWorkbook;
      var bad = !!(subj && subj.badDay);
      $all('.wb-only', node).forEach(function (x) { x.classList.toggle('hidden', !hasWb); });
      $('.no-wb', node).classList.toggle('hidden', hasWb || !subj || bad);
      $('[name="' + b.key + '_finishedOther"]', node).classList.toggle('hidden', radioValue(b.key + '_finished') !== 'Other');
      // required stars
      $all('.req', node).forEach(function (r) { r.classList.toggle('hidden', rest); });
      if (!rest && bad) {
        // bad day: only Notes upload is required
        $all('.q', node).forEach(function (q) {
          var t = q.textContent;
          var star = $('.req', q);
          if (!star) return;
          var keep = /Subject|finish|Notes/.test(t);
          star.classList.toggle('hidden', !keep);
        });
      }
    });
  }

  /* ---------- validation ---------- */
  function setErr(target, msg) {
    if (typeof target === 'string') {
      var p = form.querySelector('[data-err-for="' + target + '"]');
      if (p) p.textContent = msg;
    } else if (target) target.textContent = msg;
  }
  function markInvalid(e, on) { if (e) e.classList.toggle('invalid', !!on); }

  function validate() {
    var errors = [];
    $all('.err', form).forEach(function (p) { if (!p.hasAttribute('data-err-files')) p.textContent = ''; });
    $all('[data-err-files]', form).forEach(function (p) { p.textContent = ''; });
    $all('.invalid', form).forEach(function (e) { e.classList.remove('invalid'); });

    function fail(field, msg, inputEl, errEl) {
      errors.push({ el: inputEl || errEl, msg: msg });
      markInvalid(inputEl, true);
      if (errEl) setErr(errEl, msg); else setErr(field, msg);
    }

    var date = val('date');
    if (!date) fail('date', 'Choose the date.', form.elements.date);
    else if (date > todayStr()) fail('date', 'The date cannot be in the future.', form.elements.date);

    var dt = radioValue('dayType');
    if (!dt) fail('dayType', 'Choose ONE.', null, $('[data-err-for="dayType"]'));
    else if (dt === 'Other' && !val('dayTypeOther')) fail('dayType', 'Say what kind of day it was.', form.elements.dayTypeOther);

    var rest = isRestDay();
    CFG.BLOCKS.forEach(function (b) {
      if (rest) return;
      var node = $('.block[data-block="' + b.key + '"]');
      function errP(n) { return $('[data-err="' + n + '"]', node); }
      function inp(n) { return form.elements[b.key + '_' + n]; }
      var subj = subjectByName(val(b.key + '_subject'));
      if (!subj) { fail(null, 'Choose the subject.', inp('subject'), errP('subject')); return; }
      var bad = !!subj.badDay;

      if (!bad) {
        var sec = val(b.key + '_section');
        if (!sec) fail(null, 'Write the section number.', inp('section'), errP('section'));
        else if (!/\d/.test(sec) && !/carried\s*over/i.test(sec)) fail(null, 'Write a section number like 2.3–2.4, or "carried over".', inp('section'), errP('section'));
        if (!val(b.key + '_coursebook')) fail(null, 'Write the page and questions, or "none".', inp('coursebook'), errP('coursebook'));
        if (subj.hasWorkbook && !val(b.key + '_workbook')) fail(null, 'Write the page and questions, or "none".', inp('workbook'), errP('workbook'));
      }

      var fin = radioValue(b.key + '_finished');
      if (!fin) fail(null, 'Choose ONE.', null, errP('finished'));
      else if (fin === 'Other' && !val(b.key + '_finishedOther')) fail(null, 'Explain.', inp('finishedOther'), errP('finished'));

      var need = bad ? ['notes'] : ['notes', 'coursebook'];
      need.forEach(function (cat) {
        var key = b.key + '_' + cat;
        if (!filesByField[key].length) {
          var u = $('.upload[data-field="' + key + '"]');
          fail(null, 'Upload at least one file here.', $('.file-pick', u), $('[data-err-files="' + key + '"]'));
        }
      });
    });

    var h = val('studyHours'), m = val('studyMins');
    var hi = parseInt(h, 10), mi = parseInt(m, 10);
    if (h === '' || m === '' || isNaN(hi) || isNaN(mi) || hi < 0 || mi < 0 || mi > 59) {
      fail('studyTime', 'Fill in hours AND minutes (use 0 if none).', h === '' ? form.elements.studyHours : form.elements.studyMins);
    } else if (hi * 60 + mi > 14 * 60) {
      fail('studyTime', 'That is more than 14 hours. Check it.', form.elements.studyHours);
    }

    if (!radioValue('difficulty')) fail('difficulty', 'Choose 1 to 5.', null, $('[data-err-for="difficulty"]'));

    var intr = val('interesting');
    if (!intr) fail('interesting', 'Write about ONE interesting thing.', form.elements.interesting);
    else if (intr.length < 15) fail('interesting', 'Write a bit more (at least one full sentence).', form.elements.interesting);

    return errors;
  }

  /* ---------- collect answers ---------- */
  function collect() {
    var rest = isRestDay();
    var blocks = CFG.BLOCKS.map(function (b) {
      var subj = subjectByName(val(b.key + '_subject'));
      var hasWb = !subj || subj.hasWorkbook;
      var fin = radioValue(b.key + '_finished');
      return {
        key: b.key,
        label: b.label,
        subject: subj ? subj.name : '',
        subjectCode: subj ? subj.code : '',
        section: val(b.key + '_section'),
        coursebook: val(b.key + '_coursebook'),
        workbook: hasWb ? val(b.key + '_workbook') : 'No workbook',
        finished: fin,
        finishedOther: fin === 'Other' ? val(b.key + '_finishedOther') : ''
      };
    });
    var dt = radioValue('dayType');
    return {
      schemaVersion: SCHEMA_VERSION,
      date: val('date'),
      dayType: dt,
      dayTypeOther: dt === 'Other' ? val('dayTypeOther') : '',
      restDay: rest,
      blocks: blocks,
      studyMinutes: (parseInt(val('studyHours'), 10) || 0) * 60 + (parseInt(val('studyMins'), 10) || 0),
      stuck: val('stuck'),
      cueMissed: val('cueMissed'),
      difficulty: parseInt(radioValue('difficulty'), 10) || null,
      interesting: val('interesting'),
      client: { userAgent: navigator.userAgent, localTime: new Date().toString() }
    };
  }

  // Build the upload task list from the answers (skips hidden workbook files).
  function uploadTasks(answers) {
    var tasks = [];
    answers.blocks.forEach(function (b) {
      var subj = subjectByName(b.subject);
      var cats = ['notes', 'coursebook'];
      if (!subj || subj.hasWorkbook) cats.push('workbook');
      cats.forEach(function (cat) {
        (filesByField[b.key + '_' + cat] || []).forEach(function (it, i) {
          tasks.push({ item: it, block: b.key, category: cat, subjectCode: b.subjectCode || 'NA', index: i + 1 });
        });
      });
    });
    (filesByField.day_matherrors || []).forEach(function (it, i) {
      tasks.push({ item: it, block: 'day', category: 'matherrors', subjectCode: 'Maths', index: i + 1 });
    });
    return tasks;
  }

  /* ---------- network ---------- */
  function ApiError(code, msg) { this.code = code; this.message = msg || code; }
  ApiError.prototype = Object.create(Error.prototype);

  function callApi(payload) {
    // text/plain avoids a CORS preflight, which Apps Script cannot answer.
    return fetch(CFG.SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow'
    }).then(function (res) {
      return res.text().then(function (txt) {
        var data;
        try { data = JSON.parse(txt); }
        catch (e) { throw new ApiError('BAD_REPLY', 'The server sent an unexpected reply (HTTP ' + res.status + '). Mj: check the Web App URL and that access is set to "Anyone".'); }
        if (!data.ok) throw new ApiError(data.error || 'UNKNOWN', data.message || data.error);
        return data;
      });
    }, function () {
      throw new ApiError('NETWORK', 'Could not reach the server. Check the internet connection.');
    });
  }

  function withRetry(fn, tries) {
    var attempt = 0;
    function go() {
      attempt++;
      return fn().catch(function (err) {
        var retryable = err.code === 'NETWORK' || err.code === 'BAD_REPLY' || err.code === 'SERVER_BUSY';
        if (attempt < tries && retryable) return sleep(attempt * 2000).then(go);
        throw err;
      });
    }
    return go();
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { reject(new ApiError('READ_FAIL', 'Could not read a file on this device.')); };
      r.readAsDataURL(blob);
    });
  }

  /* ---------- status screen ---------- */
  function showStatus(title, text, pct) {
    form.classList.add('hidden');
    codeCard.classList.add('hidden');
    codeView.classList.add('hidden');
    statusCard.classList.remove('hidden');
    $('#statusTitle').textContent = title;
    $('#statusText').textContent = text || '';
    if (pct != null) $('#barFill').style.width = Math.round(pct) + '%';
  }
  function statusLine(text, cls) {
    var li = el('li', { 'class': cls || 'wait' }, text);
    $('#statusList').appendChild(li);
    li.scrollIntoView({ block: 'nearest' });
    return li;
  }
  function setButtons(retry, back, fresh) {
    $('#retryBtn').classList.toggle('hidden', !retry);
    $('#backBtn').classList.toggle('hidden', !back);
    $('#newBtn').classList.toggle('hidden', !fresh);
  }

  /* ---------- submit ---------- */
  function run() {
    var answers = collect();
    var tasks = uploadTasks(answers);
    if (!submissionId) {
      submissionId = answers.date + '-' + uid();
      var now = new Date();
      submissionStamp = ('0' + now.getHours()).slice(-2) + ('0' + now.getMinutes()).slice(-2);
    }
    var total = tasks.length + 2;
    var done = 0;

    $('#statusList').innerHTML = '';
    setButtons(false, false, false);
    window.scrollTo(0, 0);
    showStatus('Sending…', 'Keep this page open until it says Done.', 0);

    var line = statusLine('Checking passcode');
    return withRetry(function () { return callApi({ action: 'ping', passcode: passcode }); }, 3)
      .then(function () {
        line.className = 'ok'; done++;
        showStatus('Sending…', 'Uploading files. Keep this page open.', done / total * 100);
        var chain = Promise.resolve();
        tasks.forEach(function (t, i) {
          chain = chain.then(function () {
            var label = 'File ' + (i + 1) + ' of ' + tasks.length + ': ' + t.item.file.name;
            if (uploadedById[t.item.id]) { statusLine(label + ' (already sent)', 'ok'); done++; return; }
            var li = statusLine(label);
            return blobToBase64(t.item.file).then(function (b64) {
              return withRetry(function () {
                return callApi({
                  action: 'upload', passcode: passcode, submissionId: submissionId, stamp: submissionStamp,
                  date: answers.date, block: t.block, category: t.category,
                  subjectCode: t.subjectCode, index: t.index,
                  fileName: t.item.file.name, mimeType: t.item.file.type || 'application/octet-stream',
                  data: b64
                });
              }, 3);
            }).then(function (res) {
              uploadedById[t.item.id] = res;
              li.className = 'ok'; done++;
              $('#barFill').style.width = Math.round(done / total * 100) + '%';
            }, function (err) {
              li.className = 'fail';
              li.textContent = label + ': ' + err.message;
              throw err;
            });
          });
        });
        return chain;
      })
      .then(function () {
        var l2 = statusLine('Saving your answers');
        return withRetry(function () {
          return callApi({ action: 'submit', passcode: passcode, submissionId: submissionId, answers: answers });
        }, 3).then(function (res) { l2.className = 'ok'; return res; }, function (err) { l2.className = 'fail'; throw err; });
      })
      .then(function (res) {
        $('#barFill').style.width = '100%';
        var msg = 'Log for ' + answers.date + ' saved with ' + tasks.length + ' file' + (tasks.length === 1 ? '' : 's') + '. Well done!';
        if (res.resubmission) msg += ' Note: a log for this date was already sent before. Both are kept.';
        showStatus('Done ✓', msg);
        setButtons(false, false, true);
        clearDraft();
      })
      .catch(function (err) {
        lastErrorWasPasscode = err.code === 'WRONG_PASSCODE';
        var msg = err.message || String(err);
        if (lastErrorWasPasscode) {
          // Passcode was changed by Mj. Back to the login screen; answers and files stay saved.
          logout('The passcode has changed. Log in again, then press Submit.');
          return;
        } else if (err.code === 'NOT_SET_UP') {
          msg = 'The server is not set up yet. Mj needs to run setup() in Apps Script.';
        }
        showStatus('Not sent yet', msg + ' Nothing is lost: your answers and files are still on this device.');
        setButtons(!lastErrorWasPasscode, true, false);
      });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var formErr = $('#formError');
    formErr.textContent = '';
    if (!CFG.SCRIPT_URL || /PASTE_YOUR/.test(CFG.SCRIPT_URL)) {
      formErr.textContent = 'The site is not connected yet. Mj needs to put the Web App URL in js/config.js.';
      return;
    }
    var errors = validate();
    if (errors.length) {
      formErr.textContent = 'Fix ' + errors.length + ' thing' + (errors.length === 1 ? '' : 's') + ' marked in red.';
      var first = errors[0].el;
      if (first && first.scrollIntoView) { first.scrollIntoView({ behavior: 'smooth', block: 'center' }); if (first.focus) first.focus({ preventScroll: true }); }
      return;
    }
    if (!navigator.onLine) {
      formErr.textContent = 'This device is offline. Connect to the internet, then submit.';
      return;
    }
    $('#submitBtn').disabled = true;
    run().then(function () { $('#submitBtn').disabled = false; });
  });

  $('#retryBtn').addEventListener('click', function () { if (codeMode) runCode(); else run(); });
  $('#backBtn').addEventListener('click', function () { showMain(); });
  $('#newBtn').addEventListener('click', function () {
    // After a day off: back to the start, but keep any normal-form draft she had.
    if (codeMode) { leaveCodeMode(); window.scrollTo(0, 0); } else resetAll();
  });
  $('#clearDraftBtn').addEventListener('click', function () {
    if (window.confirm('Clear all answers and files on this page?')) resetAll();
  });

  function resetAll() {
    form.reset();
    Object.keys(filesByField).forEach(function (k) { filesByField[k] = []; renderFileList(k); });
    uploadedById = {};
    submissionId = null;
    submissionStamp = null;
    clearDraft();
    form.elements.date.value = todayStr();
    leaveCodeMode();
    refreshDynamic();
    window.scrollTo(0, 0);
  }

  // Shows the right main screen: the normal form, or the short day-off form.
  function showMain() {
    statusCard.classList.add('hidden');
    form.classList.toggle('hidden', !!codeMode);
    codeCard.classList.toggle('hidden', !!codeMode);
    codeView.classList.toggle('hidden', !codeMode);
  }

  /* ---------- day off with a one-time code from Mj ---------- */
  function normCode(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function prettyDate(s) {
    var p = String(s).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  function isCodeError(code) { return /^CODE_/.test(code || ''); }

  function openCodeForm(open) {
    $('#codeForm').classList.toggle('hidden', !open);
    $('#haveCodeBtn').classList.toggle('hidden', open);
    $('#codeError').textContent = '';
    $('#codeInput').classList.remove('invalid');
    if (open) $('#codeInput').focus(); else $('#codeInput').value = '';
  }

  function enterCodeMode(c) {
    codeMode = c;
    codeSubmissionId = null;
    $('#codeTitle').textContent = c.label + ' approved';
    $('#codeSummary').textContent = c.label + ' on ' + prettyDate(c.date) + '. You do not need to fill in the study form for this day.';
    $('#codeAsk').textContent = c.ask || 'Anything to add? (optional)';
    $('#codeNote').value = '';
    $('#codeSendError').textContent = '';
    showMain();
    window.scrollTo(0, 0);
  }

  function leaveCodeMode() {
    codeMode = null;
    codeSubmissionId = null;
    openCodeForm(false);
    showMain();
  }

  $('#haveCodeBtn').addEventListener('click', function () { openCodeForm(true); });
  $('#codeHideBtn').addEventListener('click', function () { openCodeForm(false); });
  $('#codeInput').addEventListener('input', function () {
    $('#codeError').textContent = '';
    this.classList.remove('invalid');
  });

  $('#codeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var raw = normCode($('#codeInput').value);
    var errEl = $('#codeError');
    if (raw.length !== 8) {
      errEl.textContent = 'A code has 8 letters and numbers, like ABCD-2345.';
      $('#codeInput').classList.add('invalid');
      return;
    }
    if (!navigator.onLine) { errEl.textContent = 'This device is offline. Connect to the internet first.'; return; }
    var btn = $('#codeCheckBtn');
    btn.disabled = true;
    btn.textContent = 'Checking…';
    callApi({ action: 'checkCode', passcode: passcode, code: raw }).then(function (res) {
      enterCodeMode({ code: raw, type: res.type, label: res.label, ask: res.ask, done: res.done, date: res.date });
    }, function (err) {
      if (err.code === 'WRONG_PASSCODE') { logout('The passcode has changed. Log in again.'); return; }
      errEl.textContent = err.message;
      $('#codeInput').classList.add('invalid');
    }).then(function () {
      btn.disabled = false;
      btn.textContent = 'Use this code';
    });
  });

  $('#codeBackBtn').addEventListener('click', function () { leaveCodeMode(); window.scrollTo(0, 0); });

  $('#codeSendForm').addEventListener('submit', function (e) {
    e.preventDefault();
    $('#codeSendError').textContent = '';
    if (!navigator.onLine) { $('#codeSendError').textContent = 'This device is offline. Connect to the internet, then send.'; return; }
    $('#codeSendBtn').disabled = true;
    runCode().then(function () { $('#codeSendBtn').disabled = false; });
  });

  function runCode() {
    var c = codeMode;
    if (!c) return Promise.resolve();
    if (!codeSubmissionId) codeSubmissionId = c.date + '-code-' + uid();
    $('#statusList').innerHTML = '';
    setButtons(false, false, false);
    window.scrollTo(0, 0);
    showStatus('Sending…', 'Keep this page open until it says Done.', 30);
    var line = statusLine('Sending your ' + c.label.toLowerCase());
    return withRetry(function () {
      return callApi({
        action: 'submitCode', passcode: passcode, submissionId: codeSubmissionId, code: c.code,
        answers: {
          schemaVersion: SCHEMA_VERSION,
          note: $('#codeNote').value.trim(),
          client: { userAgent: navigator.userAgent, localTime: new Date().toString() }
        }
      });
    }, 3).then(function (res) {
      line.className = 'ok';
      $('#barFill').style.width = '100%';
      var done = res.done || c.done;   // a retried send may only get "already saved" back
      var msg = c.label + ' on ' + prettyDate(c.date) + ' is recorded.' + (done ? ' ' + done : '');
      if (res.resubmission) msg += ' Note: a log for this date was already sent before. Both are kept.';
      showStatus('Done ✓', msg);
      setButtons(false, false, true);
    }, function (err) {
      line.className = 'fail';
      if (err.code === 'WRONG_PASSCODE') {
        // Back to login. The approved code stays here, so she can send right after logging in.
        logout('The passcode has changed. Log in again, then press Send.');
        return;
      }
      if (isCodeError(err.code)) {
        // The code itself is no longer valid (used, cancelled, expired...). Drop it.
        codeMode = null;
        codeSubmissionId = null;
        openCodeForm(false);
        showStatus('Not sent', err.message);
        setButtons(false, true, false);
        return;
      }
      showStatus('Not sent yet', err.message + ' Nothing is lost: press Try again.');
      setButtons(true, true, false);
    });
  }

  /* ---------- start ---------- */
  buildBlocks();
  makeChips($('#dayTypeChoices'), 'dayType', CFG.DAY_TYPES);
  makeChips($('#difficultyChoices'), 'difficulty', ['1', '2', '3', '4', '5']);
  buildUploads();

  form.elements.date.max = todayStr();
  form.elements.date.value = todayStr();
  loadDraft();
  refreshDynamic();
  idbLoadAll();

  form.addEventListener('input', function (e) {
    if (e.target.classList) e.target.classList.remove('invalid');
    saveDraft();
  });
  form.addEventListener('change', function (e) {
    // Date or subject changed after a failed send: start a fresh submission so files are named right.
    var n = e.target && e.target.name;
    if (n === 'date' || /_subject$/.test(n || '')) { submissionId = null; submissionStamp = null; uploadedById = {}; }
    refreshDynamic();
    saveDraft();
  });

  /* ---------- login gate ---------- */
  var loginView = document.getElementById('loginView');
  var appView = document.getElementById('appView');

  function showLogin(msg) {
    appView.classList.add('hidden');
    loginView.classList.remove('hidden');
    $('#loginForm').classList.remove('hidden');
    $('#loginChecking').classList.add('hidden');
    $('#loginError').textContent = msg || '';
    $('#loginBtn').disabled = false;
    $('#loginPass').focus();
  }
  function showApp() {
    loginView.classList.add('hidden');
    appView.classList.remove('hidden');
    showMain();
    window.scrollTo(0, 0);
  }
  function logout(msg) {
    passcode = '';
    try { localStorage.removeItem(PASS_KEY); } catch (e) { /* ignore */ }
    $('#loginPass').value = '';
    showLogin(msg);
  }
  function tryLogin(code, remembered) {
    if (!CFG.SCRIPT_URL || /PASTE_YOUR/.test(CFG.SCRIPT_URL)) {
      showLogin('The site is not connected yet. Mj needs to put the Web App URL in config.js.');
      return;
    }
    $('#loginForm').classList.add('hidden');
    $('#loginChecking').classList.remove('hidden');
    callApi({ action: 'ping', passcode: code }).then(function () {
      passcode = code;
      try { localStorage.setItem(PASS_KEY, code); } catch (e) { /* ignore */ }
      showApp();
    }, function (err) {
      if (err.code === 'WRONG_PASSCODE') {
        logout(remembered ? 'The passcode has changed. Type the new one.' : 'Wrong passcode.');
      } else {
        $('#loginPass').value = code;
        showLogin(err.code === 'NOT_SET_UP' ? 'The server is not set up yet. Mj needs to run setup().' : err.message);
      }
    });
  }

  $('#loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var code = $('#loginPass').value.trim();
    if (!code) { $('#loginError').textContent = 'Type the passcode.'; return; }
    $('#loginBtn').disabled = true;
    tryLogin(code, false);
  });
  $('#logoutBtn').addEventListener('click', function () { logout(''); });

  var saved = '';
  try { saved = localStorage.getItem(PASS_KEY) || ''; } catch (e) { /* ignore */ }
  if (saved) tryLogin(saved, true); else showLogin('');
})();

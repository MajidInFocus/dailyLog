/* Daily Study Log v3 - front end. No libraries, no sign-in.
 * The form is built from catalog.js: she picks a subject and chapter, ticks what she did,
 * and every ticked item gets its own upload. The server does all the checking. */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG;
  var CAT = window.CATALOG;
  var DRAFT_KEY = 'dailylog.draft.v3';
  var PASS_KEY = 'dailylog.passcode';
  var SCHEMA_VERSION = 3;
  var ATTEMPT_KINDS_NOT_SECTION = { exercise: 1, gs: 1, inv: 1, eoc: 1, pq: 1, pp: 1 };

  var form = document.getElementById('logForm');
  var statusCard = document.getElementById('statusCard');
  var codeCard = document.getElementById('codeCard');
  var codeView = document.getElementById('codeView');
  var codeMode = null;          // { code, type, label, ask, done, date } once the server accepts a code
  var codeSubmissionId = null;  // kept across "Try again" so a lost reply never saves twice

  var state = null;             // all answers (saved as the draft)
  var filesByField = {};        // field key -> [{ id, file, lastModified }]
  var uploadedById = {};        // file id -> upload result (so "Try again" skips files already sent)
  var submissionId = null;
  var submissionStamp = null;
  var passcode = '';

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
  function uid() { return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
  function fmtSize(b) {
    return b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1024 / 1024).toFixed(1) + ' MB';
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function subjectByKey(k) {
    for (var i = 0; i < CFG.SUBJECTS.length; i++) if (CFG.SUBJECTS[i].key === k) return CFG.SUBJECTS[i];
    return null;
  }
  function catSubject(k) { return CAT && CAT.subjects[k]; }
  function item(id) { return CAT.items[id]; }
  function chapterOf(id) { return id.split('-')[2]; }
  function bookOf(id) { return id.split('-')[1]; }
  function uniq(a) { var s = {}; return a.filter(function (x) { if (s[x]) return false; s[x] = 1; return true; }); }

  // Human label for an item. mode: 'notes' | 'attempt' | 'short'
  function label(id, mode) {
    var it = item(id);
    if (!it) return id;
    var s = catSubject(id.split('-')[0]);
    var ch = chapterOf(id);
    var pref = /^u/.test(ch) ? '' : (s ? s.unit : 'Chapter') + ' ' + parseInt(ch, 10) + ': ';
    var page = it.p ? ' (p.' + it.p + ')' : '';
    switch (it.k) {
      case 'section': return (mode === 'attempt' ? 'Questions/activities in ' : '') + it.l + page;
      case 'exercise': return it.l;
      case 'wbsection': return (/^WB /.test(it.l) ? it.l : 'Workbook: ' + it.l) + page;
      case 'pp': return it.l;
      default: return pref + it.l;
    }
  }

  function makeChips(container, name, options, checked, onPick) {
    container.innerHTML = '';
    options.forEach(function (opt) {
      var lab = el('label', { 'class': 'chip' });
      var inp = el('input', { type: 'radio', name: name, value: opt });
      inp.checked = checked === opt;
      inp.addEventListener('change', function () { if (inp.checked) onPick(opt); });
      lab.appendChild(inp);
      lab.appendChild(el('span', null, opt));
      container.appendChild(lab);
    });
  }
  function makeTick(text, checked, onChange, sub) {
    var lab = el('label', { 'class': 'tick' });
    var inp = el('input', { type: 'checkbox' });
    inp.checked = !!checked;
    inp.addEventListener('change', function () { onChange(inp.checked); });
    lab.appendChild(inp);
    var sp = el('span', null, text);
    if (sub) sp.appendChild(el('small', null, sub));
    lab.appendChild(sp);
    return lab;
  }

  /* ---------- state ---------- */
  function blankBlock() {
    return { subject: '', chapter: '', notes: [], attempts: [], att: {}, finished: '', finishedOther: '', badReason: '' };
  }
  function blankState() {
    var s = {
      date: todayStr(), dayType: '', dayTypeOther: '', blocks: {},
      studyHours: '', studyMins: '', stuckAny: '', stuck: [], cueMissed: '', mathErr: [],
      difficulty: '', interesting: ''
    };
    CFG.BLOCKS.forEach(function (b) { s.blocks[b.key] = blankBlock(); });
    return s;
  }
  function saveDraft() {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(state)); } catch (e) { /* storage full or blocked */ }
  }
  function loadDraft() {
    var d = null;
    try { d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch (e) { d = null; }
    state = blankState();
    if (!d) return;
    Object.keys(state).forEach(function (k) { if (k !== 'blocks' && d[k] != null) state[k] = d[k]; });
    CFG.BLOCKS.forEach(function (b) {
      var x = d.blocks && d.blocks[b.key];
      if (!x) return;
      var nb = blankBlock();
      Object.keys(nb).forEach(function (k) { if (x[k] != null) nb[k] = x[k]; });
      // drop ids that are no longer in the catalog
      nb.notes = nb.notes.filter(function (id) { return !!item(id); });
      nb.attempts = nb.attempts.filter(function (id) { return !!item(id); });
      if (!subjectByKey(nb.subject)) nb.subject = '';
      state.blocks[b.key] = nb;
    });
    if (!Array.isArray(state.stuck)) state.stuck = [];
    if (!Array.isArray(state.mathErr)) state.mathErr = [];
  }
  function clearDraft() {
    try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* ignore */ }
    return idbClear();
  }
  function changed() { saveDraft(); }

  // All items ticked today, in order: [{ block, id, kind: 'notes'|'attempt' }]
  function allPicks() {
    var out = [];
    CFG.BLOCKS.forEach(function (b) {
      var x = state.blocks[b.key];
      var s = subjectByKey(x.subject);
      if (!s || s.badDay) return;
      x.notes.forEach(function (id) { out.push({ block: b.key, id: id, kind: 'notes' }); });
      x.attempts.forEach(function (id) { out.push({ block: b.key, id: id, kind: 'attempt' }); });
    });
    return out;
  }

  /* ---------- build: day card ---------- */
  function renderDay() {
    form.querySelector('#date').value = state.date;
    makeChips($('#dayTypeChoices'), 'dayType', CFG.DAY_TYPES, state.dayType, function (v) {
      state.dayType = v; $('#dayTypeOther').classList.toggle('hidden', v !== 'Other'); changed();
    });
    $('#dayTypeOther').value = state.dayTypeOther;
    $('#dayTypeOther').classList.toggle('hidden', state.dayType !== 'Other');
  }

  /* ---------- build: study blocks ---------- */
  function buildBlocks() {
    var holder = $('#blocks');
    holder.innerHTML = '';
    CFG.BLOCKS.forEach(function (b) {
      var card = el('section', { 'class': 'card block', 'data-block': b.key });
      card.appendChild(el('h2', null, b.label));
      card.appendChild(el('p', { 'class': 'hint' }, 'Answer ALL questions.'));
      var lab = el('label', { 'class': 'q', 'for': b.key + '_subject' }, 'Subject ');
      lab.appendChild(el('span', { 'class': 'req' }, '*'));
      card.appendChild(lab);
      var sel = el('select', { id: b.key + '_subject' });
      sel.appendChild(el('option', { value: '' }, 'Choose a subject…'));
      CFG.SUBJECTS.forEach(function (s) { sel.appendChild(el('option', { value: s.key }, s.name)); });
      sel.value = state.blocks[b.key].subject;
      sel.addEventListener('change', function () {
        var x = state.blocks[b.key];
        var had = x.notes.length + x.attempts.length > 0 || x.badReason;
        if (had && !window.confirm('Change the subject? Your ticks in this block will be cleared. Photos you added stay on this device.')) {
          sel.value = x.subject; return;
        }
        var nb = blankBlock();
        nb.subject = sel.value;
        nb.finished = x.finished; nb.finishedOther = x.finishedOther;
        state.blocks[b.key] = nb;
        renderBlockBody(b.key);
        renderEndDynamic();
        changed();
      });
      card.appendChild(sel);
      card.appendChild(el('p', { 'class': 'err', 'data-err': b.key + '_subject' }));
      card.appendChild(el('div', { 'class': 'blk-body' }));
      holder.appendChild(card);
      renderBlockBody(b.key);
    });
  }

  function blockCard(bk) { return $('.block[data-block="' + bk + '"]'); }

  function renderBlockBody(bk) {
    var card = blockCard(bk);
    var body = $('.blk-body', card);
    body.innerHTML = '';
    var x = state.blocks[bk];
    var s = subjectByKey(x.subject);
    if (!s) return;

    if (s.badDay) {
      var l = el('label', { 'class': 'q', 'for': bk + '_bad' }, 'What made it a bad day? ');
      l.appendChild(el('span', { 'class': 'req' }, '*'));
      body.appendChild(l);
      body.appendChild(el('p', { 'class': 'hint' }, 'One or two sentences about your studying. Do NOT write about your private life.'));
      var ta = el('textarea', { id: bk + '_bad', rows: '3', maxlength: '2000' });
      ta.value = x.badReason;
      ta.addEventListener('input', function () { x.badReason = ta.value; ta.classList.remove('invalid'); changed(); });
      body.appendChild(ta);
      body.appendChild(el('p', { 'class': 'err', 'data-err': bk + '_bad' }));
      body.appendChild(makeUpload(bk + '|bad|badday', 'Photo of anything you did (optional)', false, 'If you studied a little, upload it.'));
      return;
    }

    var cs = catSubject(s.key);
    if (!cs) { body.appendChild(el('p', { 'class': 'notice' }, 'This subject is not in the book list. Tell Mj.')); return; }

    var lab = el('label', { 'class': 'q', 'for': bk + '_chapter' }, 'Which ' + cs.unit.toLowerCase() + '? ');
    lab.appendChild(el('span', { 'class': 'req' }, '*'));
    body.appendChild(lab);
    body.appendChild(el('p', { 'class': 'hint' }, 'Worked on two? Pick one and tick, then pick the other. Your ticks stay.'));
    var sel = el('select', { id: bk + '_chapter' });
    sel.appendChild(el('option', { value: '' }, 'Choose a ' + cs.unit.toLowerCase() + '…'));
    cs.ch.forEach(function (c) { sel.appendChild(el('option', { value: c.n }, parseInt(c.n, 10) + '. ' + c.t)); });
    sel.value = x.chapter;
    sel.addEventListener('change', function () { x.chapter = sel.value; sel.classList.remove('invalid'); renderTicks(bk); changed(); });
    body.appendChild(sel);
    body.appendChild(el('p', { 'class': 'err', 'data-err': bk + '_chapter' }));

    body.appendChild(el('div', { 'class': 'tick-area' }));
    var work = el('div', { 'class': 'work-area' });
    body.appendChild(work);
    body.appendChild(el('p', { 'class': 'err', 'data-err': bk + '_picks' }));

    // finished the planned work?
    var fs = el('fieldset', { 'class': 'q-group' });
    var lg = el('legend', { 'class': 'q' }, 'Did you finish the planned work? ');
    lg.appendChild(el('span', { 'class': 'req' }, '*'));
    fs.appendChild(lg);
    var hint = el('p', { 'class': 'hint' }, 'Select ONE. ');
    if (CFG.PLANNER_URL) {
      var a = el('a', { href: CFG.PLANNER_URL, target: '_blank', rel: 'noopener' }, 'Open the Study Planner');
      hint.appendChild(a);
    }
    fs.appendChild(hint);
    var chips = el('div', { 'class': 'choices' });
    fs.appendChild(chips);
    var other = el('input', { type: 'text', 'class': 'other-input', placeholder: 'Explain' });
    other.value = x.finishedOther;
    other.classList.toggle('hidden', x.finished !== 'Other');
    other.addEventListener('input', function () { x.finishedOther = other.value; other.classList.remove('invalid'); changed(); });
    makeChips(chips, bk + '_finished', ['Yes', 'No', 'Partly', 'Other'], x.finished, function (v) {
      x.finished = v; other.classList.toggle('hidden', v !== 'Other'); changed();
    });
    fs.appendChild(other);
    fs.appendChild(el('p', { 'class': 'err', 'data-err': bk + '_finished' }));
    body.appendChild(fs);

    renderTicks(bk);
    renderWork(bk);
  }

  function renderTicks(bk) {
    var card = blockCard(bk);
    var area = $('.tick-area', card);
    area.innerHTML = '';
    var x = state.blocks[bk];
    var s = subjectByKey(x.subject);
    var cs = catSubject(x.subject);
    if (!x.chapter || !cs) return;
    var ch = cs.ch.filter(function (c) { return c.n === x.chapter; })[0];
    if (!ch) return;

    var notesIds = ch.i.filter(function (id) { return item(id).k === 'section' && bookOf(id) === 'cb'; });
    var cbIds = ch.i.filter(function (id) {
      var k = item(id).k;
      if (bookOf(id) !== 'cb') return false;
      if (k === 'section') return x.subject !== 'ma';   // maths practice is in exercises, not sections
      return !!ATTEMPT_KINDS_NOT_SECTION[k];
    });
    var wbIds = s.hasWorkbook ? ch.i.filter(function (id) { return bookOf(id) === 'wb'; }) : [];

    function group(title, hint, ids, list, mode) {
      if (!ids.length) return;
      area.appendChild(el('p', { 'class': 'q' }, title));
      if (hint) area.appendChild(el('p', { 'class': 'hint' }, hint));
      var box = el('div', { 'class': 'ticks' });
      ids.forEach(function (id) {
        box.appendChild(makeTick(label(id, mode), list.indexOf(id) !== -1, function (on) {
          var i = list.indexOf(id);
          if (on && i === -1) list.push(id);
          if (!on && i !== -1) list.splice(i, 1);
          renderWork(bk);
          renderEndDynamic();
          changed();
        }));
      });
      area.appendChild(box);
    }
    group('Sections you READ and made NOTES on', 'Tick each section. Each one needs a photo of your notes.', notesIds, x.notes, 'notes');
    group('Coursebook work you ATTEMPTED', 'Tick each one you tried. Each one needs a photo of your work.', cbIds, x.attempts, 'attempt');
    if (s.hasWorkbook) {
      group('Workbook work you ATTEMPTED', 'Tick each one you tried. Each one needs a photo of your work.', wbIds, x.attempts, 'attempt');
    } else {
      area.appendChild(el('p', { 'class': 'notice' }, 'This subject has no Workbook.'));
    }
  }

  function renderWork(bk) {
    var card = blockCard(bk);
    var work = $('.work-area', card);
    if (!work) return;
    work.innerHTML = '';
    var x = state.blocks[bk];
    if (!x.notes.length && !x.attempts.length) return;
    work.appendChild(el('h3', null, "Upload this block's work"));
    work.appendChild(el('p', { 'class': 'hint' }, 'One upload for each thing you ticked. Make sure the page is flat, bright and readable.'));

    x.notes.forEach(function (id) {
      var box = el('div', { 'class': 'item-card' });
      box.appendChild(itemHead('Notes', label(id, 'notes'), function () { untick(bk, 'notes', id); }));
      box.appendChild(makeUpload(bk + '|' + id + '|notes', null, true));
      work.appendChild(box);
    });
    x.attempts.forEach(function (id) {
      var a = x.att[id] = x.att[id] || { all: '', stoppedAt: '' };
      var box = el('div', { 'class': 'item-card' });
      box.appendChild(itemHead('Your work', label(id, 'attempt'), function () { untick(bk, 'attempts', id); }));
      box.appendChild(makeUpload(bk + '|' + id + '|attempt', null, true));
      var q = el('p', { 'class': 'q' }, 'Did you attempt EVERY question? ');
      q.appendChild(el('span', { 'class': 'req' }, '*'));
      box.appendChild(q);
      var chips = el('div', { 'class': 'choices' });
      box.appendChild(chips);
      var stopWrap = el('div', { 'class': 'stop-row' });
      var stopLab = el('label', null, 'I stopped at question ');
      var stop = el('input', { type: 'number', min: '1', max: '200', inputmode: 'numeric', 'class': 'num', 'data-stop': bk + '_' + id });
      stop.value = a.stoppedAt;
      stop.addEventListener('input', function () { a.stoppedAt = stop.value; stop.classList.remove('invalid'); changed(); });
      stopLab.appendChild(stop);
      stopWrap.appendChild(stopLab);
      stopWrap.classList.toggle('hidden', a.all !== 'No');
      makeChips(chips, bk + '_all_' + id, ['Yes', 'No'], a.all, function (v) {
        a.all = v; stopWrap.classList.toggle('hidden', v !== 'No'); changed();
      });
      box.appendChild(stopWrap);
      box.appendChild(el('p', { 'class': 'err', 'data-err': bk + '_all_' + id }));
      work.appendChild(box);
    });
  }

  function itemHead(kind, text, onRemove) {
    var h = el('div', { 'class': 'item-head' });
    h.appendChild(el('span', { 'class': 'kind' }, kind));
    h.appendChild(el('span', { 'class': 'item-name' }, text));
    var rm = el('button', { type: 'button', 'class': 'untick', 'aria-label': 'Untick ' + text }, 'Untick');
    rm.addEventListener('click', onRemove);
    h.appendChild(rm);
    return h;
  }

  function untick(bk, listName, id) {
    var list = state.blocks[bk][listName];
    var i = list.indexOf(id);
    if (i !== -1) list.splice(i, 1);
    renderTicks(bk);
    renderWork(bk);
    renderEndDynamic();
    changed();
  }

  /* ---------- build: end of day ---------- */
  function renderEnd() {
    $('#studyHours').value = state.studyHours;
    $('#studyMins').value = state.studyMins;
    $('#cueMissed').value = state.cueMissed;
    $('#interesting').value = state.interesting;
    makeChips($('#difficultyChoices'), 'difficulty', ['1', '2', '3', '4', '5'], String(state.difficulty), function (v) {
      state.difficulty = v; changed();
    });
    makeChips($('#stuckAnyChoices'), 'stuckAny', ['No', 'Yes'], state.stuckAny, function (v) {
      state.stuckAny = v;
      if (v === 'Yes' && !state.stuck.length) state.stuck.push({ item: '', reason: '', detail: '' });
      renderEndDynamic(); changed();
    });
    renderEndDynamic();
  }

  function renderEndDynamic() {
    var picks = allPicks();
    var pickIds = uniq(picks.map(function (p) { return p.id; }));

    // stuck rows
    var rows = $('#stuckRows');
    rows.innerHTML = '';
    var on = state.stuckAny === 'Yes';
    $('#addStuckBtn').classList.toggle('hidden', !on);
    if (on) {
      state.stuck.forEach(function (st, i) {
        var r = el('div', { 'class': 'stuck-row' });
        r.appendChild(el('label', { 'class': 'q small' }, 'What got you stuck?'));
        var s1 = el('select', { 'data-stuck-item': String(i) });
        s1.appendChild(el('option', { value: '' }, 'Choose from today’s work…'));
        pickIds.forEach(function (id) { s1.appendChild(el('option', { value: id }, label(id, 'short'))); });
        s1.appendChild(el('option', { value: 'other' }, 'Something else (explain below)'));
        s1.value = pickIds.indexOf(st.item) !== -1 || st.item === 'other' ? st.item : '';
        s1.addEventListener('change', function () { st.item = s1.value; s1.classList.remove('invalid'); changed(); });
        r.appendChild(s1);
        r.appendChild(el('label', { 'class': 'q small' }, 'Why?'));
        var s2 = el('select', { 'data-stuck-reason': String(i) });
        s2.appendChild(el('option', { value: '' }, 'Choose a reason…'));
        CFG.STUCK_REASONS.forEach(function (t) { s2.appendChild(el('option', { value: t }, t)); });
        s2.value = st.reason;
        s2.addEventListener('change', function () { st.reason = s2.value; s2.classList.remove('invalid'); changed(); });
        r.appendChild(s2);
        r.appendChild(el('label', { 'class': 'q small' }, 'What exactly did you not get? (question number, word, step)'));
        var t = el('input', { type: 'text', maxlength: '500', 'data-stuck-detail': String(i) });
        t.value = st.detail;
        t.addEventListener('input', function () { st.detail = t.value; t.classList.remove('invalid'); changed(); });
        r.appendChild(t);
        r.appendChild(el('p', { 'class': 'err', 'data-err': 'stuck_' + i }));
        if (state.stuck.length > 1) {
          var rm = el('button', { type: 'button', 'class': 'btn link' }, 'Remove this one');
          rm.addEventListener('click', function () { state.stuck.splice(i, 1); renderEndDynamic(); changed(); });
          r.appendChild(rm);
        }
        rows.appendChild(r);
      });
    }

    // maths exercises she could not solve: picked from today's maths work
    var mathIds = uniq(picks.filter(function (p) { return p.kind === 'attempt' && /^ma-/.test(p.id); })
      .map(function (p) { return p.id; }));
    state.mathErr = state.mathErr.filter(function (id) { return mathIds.indexOf(id) !== -1; });
    $('#mathErrBox').classList.toggle('hidden', !mathIds.length);
    var ticks = $('#mathErrTicks');
    var ups = $('#mathErrUploads');
    ticks.innerHTML = '';
    ups.innerHTML = '';
    mathIds.forEach(function (id) {
      ticks.appendChild(makeTick(label(id, 'short'), state.mathErr.indexOf(id) !== -1, function (v) {
        var i = state.mathErr.indexOf(id);
        if (v && i === -1) state.mathErr.push(id);
        if (!v && i !== -1) state.mathErr.splice(i, 1);
        renderEndDynamic(); changed();
      }));
    });
    state.mathErr.forEach(function (id) {
      var box = el('div', { 'class': 'item-card' });
      box.appendChild(el('div', { 'class': 'item-head' }, 'Could not solve: ' + label(id, 'short')));
      box.appendChild(makeUpload('day|' + id + '|matherror', null, true, 'Photo of your attempt. Circle where you got stuck.'));
      ups.appendChild(box);
    });
  }

  /* ---------- uploads ---------- */
  function ensureField(key) { return (filesByField[key] = filesByField[key] || []); }

  function makeUpload(key, title, required, hint) {
    ensureField(key);
    var u = el('div', { 'class': 'upload', 'data-field': key });
    if (title) {
      var q = el('p', { 'class': 'q' }, title + ' ');
      if (required) q.appendChild(el('span', { 'class': 'req' }, '*'));
      u.appendChild(q);
    }
    if (hint) u.appendChild(el('p', { 'class': 'hint' }, hint));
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
    setTimeout(function () { renderFileList(key); }, 0);
    return u;
  }

  function fieldEl(key) {
    var all = $all('.upload');
    for (var i = 0; i < all.length; i++) if (all[i].getAttribute('data-field') === key) return all[i];
    return null;
  }

  function addFiles(key, picked) {
    var u = fieldEl(key);
    var errEl = u && $('.err', u);
    if (errEl) errEl.textContent = '';
    var problems = [];
    var chain = Promise.resolve();
    picked.forEach(function (f) {
      chain = chain.then(function () {
        if (ensureField(key).length >= CFG.MAX_FILES_PER_FIELD) {
          problems.push('Max ' + CFG.MAX_FILES_PER_FIELD + ' files here. Skipped ' + f.name + '.');
          return;
        }
        var isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
        var isImg = /^image\//.test(f.type);
        if (!isPdf && !isImg) { problems.push(f.name + ' is not a photo or PDF.'); return; }
        var lastMod = f.lastModified || Date.now();
        var work = isImg ? compressImage(f) : Promise.resolve(f);
        return work.then(function (out) {
          if (out.size > CFG.MAX_FILE_MB * 1024 * 1024) {
            problems.push(f.name + ' is too big (' + fmtSize(out.size) + '). Max ' + CFG.MAX_FILE_MB + ' MB. Split the PDF or use fewer pages.');
            return;
          }
          var it = { id: uid(), file: out, lastModified: lastMod };
          filesByField[key].push(it);
          idbPut(key, it);
        });
      });
    });
    chain.then(function () {
      renderFileList(key);
      var u2 = fieldEl(key);
      if (problems.length && u2) $('.err', u2).textContent = problems.join(' ');
    });
  }

  function removeFile(key, id) {
    filesByField[key] = ensureField(key).filter(function (it) { return it.id !== id; });
    delete uploadedById[id];
    idbDelete(id);
    renderFileList(key);
  }

  function renderFileList(key) {
    var u = fieldEl(key);
    if (!u) return;
    var list = $('.file-list', u);
    $all('img', list).forEach(function (img) { URL.revokeObjectURL(img.src); });
    list.innerHTML = '';
    ensureField(key).forEach(function (it) {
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
    var pick = $('.file-pick', u);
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
  function idbPut(field, it) {
    return idbTx('readwrite', function (s) {
      return s.put({ id: it.id, field: field, name: it.file.name, type: it.file.type, lastModified: it.lastModified, blob: it.file });
    });
  }
  function idbDelete(id) { return idbTx('readwrite', function (s) { return s['delete'](id); }); }
  function idbClear() { return idbTx('readwrite', function (s) { return s.clear(); }); }
  function idbLoadAll() {
    return idbTx('readonly', function (s) { return s.getAll(); }).then(function (rows) {
      (rows || []).forEach(function (r) {
        if (!r.field || r.field.indexOf('|') === -1) return;   // files from the old v2 form: ignore
        var f;
        try { f = new File([r.blob], r.name, { type: r.type }); } catch (e) { f = r.blob; f.name = r.name; }
        ensureField(r.field).push({ id: r.id, file: f, lastModified: r.lastModified || Date.now() });
      });
      Object.keys(filesByField).forEach(renderFileList);
    });
  }

  /* ---------- validation ---------- */
  function clearErrors() {
    $all('.err', form).forEach(function (p) { p.textContent = ''; });
    $all('.invalid', form).forEach(function (e) { e.classList.remove('invalid'); });
  }
  function errEl(name) { return form.querySelector('[data-err="' + name + '"]') || form.querySelector('[data-err-for="' + name + '"]'); }

  function validate() {
    clearErrors();
    var errors = [];
    function fail(errName, msg, inputEl) {
      var p = errName ? errEl(errName) : null;
      if (p && !p.textContent) p.textContent = msg;
      if (inputEl) inputEl.classList.add('invalid');
      errors.push({ el: inputEl || p, msg: msg });
    }
    function filesOk(key) {
      if (ensureField(key).length) return true;
      var u = fieldEl(key);
      if (u) { $('.err', u).textContent = 'Upload at least one photo here.'; $('.file-pick', u).classList.add('invalid'); }
      errors.push({ el: u ? $('.file-pick', u) : null });
      return false;
    }

    var date = state.date;
    if (!date) fail('date', 'Choose the date.', $('#date'));
    else if (date > todayStr()) fail('date', 'The date cannot be in the future.', $('#date'));

    if (!state.dayType) fail('dayType', 'Choose ONE.');
    else if (state.dayType === 'Other' && !state.dayTypeOther.trim()) fail('dayType', 'Say what kind of day it was.', $('#dayTypeOther'));

    CFG.BLOCKS.forEach(function (b) {
      var x = state.blocks[b.key];
      var s = subjectByKey(x.subject);
      if (!s) { fail(b.key + '_subject', 'Choose the subject.', $('#' + b.key + '_subject')); return; }
      if (s.badDay) {
        if (x.badReason.trim().length < 10) fail(b.key + '_bad', 'Write one or two sentences.', $('#' + b.key + '_bad'));
        return;
      }
      if (!x.notes.length && !x.attempts.length) {
        if (!x.chapter) fail(b.key + '_chapter', 'Choose the ' + catSubject(s.key).unit.toLowerCase() + '.', $('#' + b.key + '_chapter'));
        fail(b.key + '_picks', 'Tick at least one thing you did in this block.');
      }
      x.notes.forEach(function (id) { filesOk(b.key + '|' + id + '|notes'); });
      x.attempts.forEach(function (id) {
        filesOk(b.key + '|' + id + '|attempt');
        var a = x.att[id] || {};
        var n = parseInt(a.stoppedAt, 10);
        if (!a.all) fail(b.key + '_all_' + id, 'Choose Yes or No.');
        else if (a.all === 'No' && !(n >= 1 && n <= 200)) {
          fail(b.key + '_all_' + id, 'Write the question number you stopped at.', form.querySelector('[data-stop="' + b.key + '_' + id + '"]'));
        }
      });
      if (!x.finished) fail(b.key + '_finished', 'Choose ONE.');
      else if (x.finished === 'Other' && !x.finishedOther.trim()) fail(b.key + '_finished', 'Explain.');
    });

    var hi = parseInt(state.studyHours, 10), mi = parseInt(state.studyMins, 10);
    if (state.studyHours === '' || state.studyMins === '' || isNaN(hi) || isNaN(mi) || hi < 0 || mi < 0 || mi > 59) {
      fail('studyTime', 'Fill in hours AND minutes (use 0 if none).', state.studyHours === '' ? $('#studyHours') : $('#studyMins'));
    } else if (hi * 60 + mi > 14 * 60) {
      fail('studyTime', 'That is more than 14 hours. Check it.', $('#studyHours'));
    }

    if (!state.stuckAny) fail('stuckAny', 'Choose ONE.');
    else if (state.stuckAny === 'Yes') {
      state.stuck.forEach(function (st, i) {
        var row = $('#stuckRows').children[i];
        if (!st.item) fail('stuck_' + i, 'Choose what got you stuck.', $('[data-stuck-item]', row));
        if (!st.reason) fail('stuck_' + i, 'Choose a reason.', $('[data-stuck-reason]', row));
        if (st.item === 'other' && st.detail.trim().length < 5) fail('stuck_' + i, 'Explain what it was.', $('[data-stuck-detail]', row));
      });
    }

    state.mathErr.forEach(function (id) { filesOk('day|' + id + '|matherror'); });

    if (!state.difficulty) fail('difficulty', 'Choose 1 to 5.');

    var intr = state.interesting.trim();
    if (!intr) fail('interesting', 'Write about ONE interesting thing.', $('#interesting'));
    else if (intr.length < 15) fail('interesting', 'Write a bit more (at least one full sentence).', $('#interesting'));

    return errors;
  }

  /* ---------- collect answers ---------- */
  function collect() {
    var blocks = CFG.BLOCKS.map(function (b) {
      var x = state.blocks[b.key];
      var s = subjectByKey(x.subject) || {};
      var chapters = uniq(x.notes.concat(x.attempts).map(chapterOf));
      return {
        key: b.key,
        label: b.label,
        subject: s.name || '',
        subjectKey: s.key || '',
        subjectCode: s.code || '',
        badDay: !!s.badDay,
        badReason: s.badDay ? x.badReason.trim() : '',
        chapters: s.badDay ? [] : chapters,
        notes: s.badDay ? [] : x.notes.slice(),
        attempts: s.badDay ? [] : x.attempts.map(function (id) {
          var a = x.att[id] || {};
          return { id: id, all: a.all === 'Yes', stoppedAt: a.all === 'No' ? parseInt(a.stoppedAt, 10) || null : null };
        }),
        finished: s.badDay ? '' : x.finished,
        finishedOther: x.finished === 'Other' ? x.finishedOther.trim() : ''
      };
    });
    return {
      schemaVersion: SCHEMA_VERSION,
      catalogVersion: CAT.version,
      date: state.date,
      dayType: state.dayType,
      dayTypeOther: state.dayType === 'Other' ? state.dayTypeOther.trim() : '',
      restDay: false,
      blocks: blocks,
      studyMinutes: (parseInt(state.studyHours, 10) || 0) * 60 + (parseInt(state.studyMins, 10) || 0),
      stuck: state.stuckAny === 'Yes' ? state.stuck.map(function (st) {
        return { item: st.item, label: st.item === 'other' ? 'Something else' : label(st.item, 'short'), reason: st.reason, detail: st.detail.trim() };
      }) : [],
      cueMissed: state.cueMissed.trim(),
      mathErrors: state.mathErr.slice(),
      difficulty: parseInt(state.difficulty, 10) || null,
      interesting: state.interesting.trim(),
      client: { userAgent: navigator.userAgent, localTime: new Date().toString() }
    };
  }

  // Upload list, from ticked items only (unticked items' photos stay on the device and are not sent).
  function uploadTasks(answers) {
    var tasks = [];
    function push(block, itemId, kind, subjectKey, subjectCode) {
      var key = block + '|' + itemId + '|' + kind;
      ensureField(key).forEach(function (it, i) {
        tasks.push({ it: it, block: block, itemId: itemId === 'bad' ? '' : itemId, kind: kind,
          subjectKey: subjectKey, subjectCode: subjectCode, index: i + 1 });
      });
    }
    answers.blocks.forEach(function (b) {
      if (b.badDay) { push(b.key, 'bad', 'badday', 'bad', 'BadDay'); return; }
      b.notes.forEach(function (id) { push(b.key, id, 'notes', b.subjectKey, b.subjectCode); });
      b.attempts.forEach(function (a) { push(b.key, a.id, 'attempt', b.subjectKey, b.subjectCode); });
    });
    answers.mathErrors.forEach(function (id) { push('day', id, 'matherror', 'ma', 'Maths'); });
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
            var lab = 'File ' + (i + 1) + ' of ' + tasks.length + ': ' + t.it.file.name;
            if (uploadedById[t.it.id]) { statusLine(lab + ' (already sent)', 'ok'); done++; return; }
            var li = statusLine(lab);
            return blobToBase64(t.it.file).then(function (b64) {
              return withRetry(function () {
                return callApi({
                  action: 'upload', passcode: passcode, submissionId: submissionId, stamp: submissionStamp,
                  date: answers.date, block: t.block, category: t.kind, itemId: t.itemId,
                  subjectKey: t.subjectKey, subjectCode: t.subjectCode, index: t.index,
                  lastModified: t.it.lastModified || null,
                  fileName: t.it.file.name, mimeType: t.it.file.type || 'application/octet-stream',
                  data: b64
                });
              }, 3);
            }).then(function (res) {
              uploadedById[t.it.id] = res;
              li.className = 'ok'; done++;
              $('#barFill').style.width = Math.round(done / total * 100) + '%';
            }, function (err) {
              li.className = 'fail';
              li.textContent = lab + ': ' + err.message;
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
        if (err.code === 'WRONG_PASSCODE') {
          logout('The passcode has changed. Log in again, then press Submit.');
          return;
        }
        var msg = err.message || String(err);
        if (err.code === 'NOT_SET_UP') msg = 'The server is not set up yet. Mj needs to run setup() in Apps Script.';
        showStatus('Not sent yet', msg + ' Nothing is lost: your answers and files are still on this device.');
        setButtons(true, true, false);
      });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var formErr = $('#formError');
    formErr.textContent = '';
    if (!CFG.SCRIPT_URL || /PASTE_YOUR/.test(CFG.SCRIPT_URL)) {
      formErr.textContent = 'The site is not connected yet. Mj needs to put the Web App URL in config.js.';
      return;
    }
    var errors = validate();
    if (errors.length) {
      formErr.textContent = 'Fix ' + errors.length + ' thing' + (errors.length === 1 ? '' : 's') + ' marked in red.';
      var first = errors.filter(function (x) { return x.el; })[0];
      if (first && first.el.scrollIntoView) {
        first.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (first.el.focus) first.el.focus({ preventScroll: true });
      }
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
    if (codeMode) { leaveCodeMode(); window.scrollTo(0, 0); } else resetAll();
  });
  $('#clearDraftBtn').addEventListener('click', function () {
    if (window.confirm('Clear all answers and files on this page?')) resetAll();
  });

  function renderAll() {
    renderDay();
    buildBlocks();
    renderEnd();
  }

  function resetAll() {
    filesByField = {};
    uploadedById = {};
    submissionId = null;
    submissionStamp = null;
    clearDraft();
    state = blankState();
    renderAll();
    leaveCodeMode();
    window.scrollTo(0, 0);
  }

  // Shows the right main screen: the normal form, or the short day-off form.
  function showMain() {
    statusCard.classList.add('hidden');
    form.classList.toggle('hidden', !!codeMode);
    codeCard.classList.toggle('hidden', !!codeMode);
    codeView.classList.toggle('hidden', !codeMode);
  }

  /* ---------- simple inputs -> state ---------- */
  function bindText(id, key, after) {
    var e = $('#' + id);
    e.addEventListener('input', function () { state[key] = e.value; e.classList.remove('invalid'); changed(); if (after) after(); });
  }
  $('#date').addEventListener('change', function () {
    state.date = $('#date').value;
    // New date after a failed send: start a fresh submission so files are named right.
    submissionId = null; submissionStamp = null; uploadedById = {};
    changed();
  });
  bindText('dayTypeOther', 'dayTypeOther');
  bindText('studyHours', 'studyHours');
  bindText('studyMins', 'studyMins');
  bindText('cueMissed', 'cueMissed');
  bindText('interesting', 'interesting');
  $('#addStuckBtn').addEventListener('click', function () {
    state.stuck.push({ item: '', reason: '', detail: '' });
    renderEndDynamic(); changed();
  });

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
    var errP = $('#codeError');
    if (raw.length !== 8) {
      errP.textContent = 'A code has 8 letters and numbers, like ABCD-2345.';
      $('#codeInput').classList.add('invalid');
      return;
    }
    if (!navigator.onLine) { errP.textContent = 'This device is offline. Connect to the internet first.'; return; }
    var btn = $('#codeCheckBtn');
    btn.disabled = true;
    btn.textContent = 'Checking…';
    callApi({ action: 'checkCode', passcode: passcode, code: raw }).then(function (res) {
      enterCodeMode({ code: raw, type: res.type, label: res.label, ask: res.ask, done: res.done, date: res.date });
    }, function (err) {
      if (err.code === 'WRONG_PASSCODE') { logout('The passcode has changed. Log in again.'); return; }
      errP.textContent = err.message;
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
      var done = res.done || c.done;
      var msg = c.label + ' on ' + prettyDate(c.date) + ' is recorded.' + (done ? ' ' + done : '');
      if (res.resubmission) msg += ' Note: a log for this date was already sent before. Both are kept.';
      showStatus('Done ✓', msg);
      setButtons(false, false, true);
    }, function (err) {
      line.className = 'fail';
      if (err.code === 'WRONG_PASSCODE') { logout('The passcode has changed. Log in again, then press Send.'); return; }
      if (isCodeError(err.code)) {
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

  /* ---------- modules (answer keys, quiz): tabs, loaded only when switched on ---------- */
  var modulesReady = false;
  window.DAILYLOG = {
    callApi: function (payload) { payload.passcode = passcode; return callApi(payload); },
    label: label,
    compressImage: compressImage,
    blobToBase64: blobToBase64,
    withRetry: withRetry,
    uid: uid,
    onWrongPasscode: function () { logout('The passcode has changed. Log in again.'); },
    modules: {}   // a module script registers { show: function (holder) {} } here
  };
  function showView(id) {
    $all('#tabBar .tab').forEach(function (t) { t.classList.toggle('active', t.getAttribute('data-view') === id); });
    ['log'].concat((CFG.MODULES || []).map(function (m) { return m.id; })).forEach(function (v) {
      var h = document.getElementById('view-' + v);
      if (h) h.classList.toggle('hidden', v !== id);
    });
    var mod = window.DAILYLOG.modules[id];
    if (mod && mod.show) mod.show(document.getElementById('view-' + id));
    window.scrollTo(0, 0);
  }
  function setupModules() {
    if (modulesReady) return;
    modulesReady = true;
    var on = (CFG.MODULES || []).filter(function (m) { return m.on && m.file; });
    if (!on.length) return;
    var bar = $('#tabBar');
    bar.classList.remove('hidden');
    $('.tab[data-view="log"]', bar).addEventListener('click', function () { showView('log'); });
    on.forEach(function (m) {
      var t = el('button', { type: 'button', 'class': 'tab', 'data-view': m.id }, m.label || m.id);
      t.addEventListener('click', function () { showView(m.id); });
      bar.appendChild(t);
      var sc = document.createElement('script');
      sc.src = m.file + '?v=5';
      document.body.appendChild(sc);
    });
  }

  /* ---------- start ---------- */
  if (!CAT || !CAT.items) {
    document.body.innerHTML = '<p style="padding:20px">catalog.js is missing. Mj: upload catalog.js next to index.html.</p>';
    return;
  }
  loadDraft();
  renderAll();
  idbLoadAll();
  $('#date').max = todayStr();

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
    setupModules();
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

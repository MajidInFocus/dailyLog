/* Daily Study Log - admin page (Mj only): Overview, Flags, Plan, Keys, Codes.
   Nothing secret lives in this file: the server checks the admin key on every request. */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG;
  var CAT = window.CATALOG;
  var KEY_STORE = 'dailylog.adminKey';
  var adminKey = '';
  var info = null;   // from adminPing
  var lastMessage = '';
  var loaded = {};   // tab -> loaded once

  /* ---------- helpers ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function opt(value, text) { var o = el('option', null, text); o.value = value; return o; }
  function store(action, value) {
    try {
      if (action === 'get') return localStorage.getItem(KEY_STORE) || '';
      if (action === 'set') localStorage.setItem(KEY_STORE, value);
      if (action === 'remove') localStorage.removeItem(KEY_STORE);
    } catch (e) { /* storage blocked */ }
    return '';
  }
  function addDays(s, n) {
    var p = s.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
    return d.toISOString().slice(0, 10);
  }
  function monday(s) {
    var p = s.split('-').map(Number);
    var wd = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
    return addDays(s, -((wd + 6) % 7));
  }
  function prettyDate(s) {
    var p = String(s).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function siteUrl() { return new URL('./', location.href).href; }
  function subjName(k) { return CAT.subjects[k] ? CAT.subjects[k].name : k; }

  function itemLabel(id) {
    if (/\*$/.test(id)) {
      var p = id.split('-');
      return subjName(p[0]) + ' ' + (p[1] === 'wb' ? 'Workbook' : 'Coursebook') + ' ' + parseInt(p[2], 10) + ': whole chapter';
    }
    var it = CAT.items[id];
    if (!it) return id;
    var s = CAT.subjects[id.split('-')[0]];
    var ch = id.split('-')[2];
    var pref = /^u/.test(ch) ? '' : s.unit + ' ' + parseInt(ch, 10) + ': ';
    var page = it.p ? ' (p.' + it.p + ')' : '';
    if (it.k === 'section' || it.k === 'exercise' || it.k === 'pp') return subjName(id.split('-')[0]) + ' ' + it.l + page;
    if (it.k === 'wbsection') return subjName(id.split('-')[0]) + ' ' + (/^WB /.test(it.l) ? it.l : 'WB: ' + it.l) + page;
    return subjName(id.split('-')[0]) + ' ' + pref + it.l;
  }
  function shortLabel(id) {
    var it = CAT.items[id];
    if (!it) return id;
    if (it.k === 'wbsection') return (/^WB /.test(it.l) ? it.l : 'WB: ' + it.l);
    return it.l;
  }
  function isLocked(id) { var it = CAT.items[id]; return !!it && /^(eoc|pq|pp)$/.test(it.k); }

  function ApiError(code, msg) { this.code = code; this.message = msg || code; }
  ApiError.prototype = Object.create(Error.prototype);

  function callApi(payload) {
    return fetch(CFG.SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow'
    }).then(function (res) {
      return res.text().then(function (txt) {
        var data;
        try { data = JSON.parse(txt); }
        catch (e) { throw new ApiError('BAD_REPLY', 'Unexpected reply from the server (HTTP ' + res.status + '). Check the Web App URL in config.js.'); }
        if (!data.ok) throw new ApiError(data.error || 'UNKNOWN', data.message || data.error);
        return data;
      });
    }, function () {
      throw new ApiError('NETWORK', 'Could not reach the server. Check the internet connection.');
    });
  }
  function adminCall(payload) {
    payload.adminKey = adminKey;
    return callApi(payload).catch(function (err) {
      if (/^(WRONG_ADMIN_KEY|ADMIN_LOCKED|ADMIN_NOT_SET)$/.test(err.code)) logout(err.message);
      if (err.code === 'BAD_REQUEST' && /Unknown action/.test(err.message)) {
        err.message = 'The server does not know this action yet. Add admin.gs / keys.gs in Apps Script and deploy a new version.';
      }
      throw err;
    });
  }
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { reject(new Error('Could not read the file.')); };
      r.readAsDataURL(blob);
    });
  }

  /* ---------- login ---------- */
  function showLogin(msg) {
    $('#adminApp').classList.add('hidden');
    $('#adminLogin').classList.remove('hidden');
    $('#adminLoginForm').classList.remove('hidden');
    $('#adminChecking').classList.add('hidden');
    $('#adminLoginError').textContent = msg || '';
    $('#adminLoginBtn').disabled = false;
    $('#adminKey').focus();
  }
  function showApp() {
    $('#adminLogin').classList.add('hidden');
    $('#adminApp').classList.remove('hidden');
    window.scrollTo(0, 0);
  }
  function logout(msg) {
    adminKey = '';
    info = null;
    loaded = {};
    store('remove');
    $('#adminKey').value = '';
    $('#mkResult').classList.add('hidden');
    $('#codeList').innerHTML = '';
    showLogin(msg);
  }
  function tryLogin(key, remembered) {
    if (!CFG.SCRIPT_URL || /PASTE_YOUR/.test(CFG.SCRIPT_URL)) { showLogin('The Web App URL is not set in config.js yet.'); return; }
    $('#adminLoginForm').classList.add('hidden');
    $('#adminChecking').classList.remove('hidden');
    callApi({ action: 'adminPing', adminKey: key }).then(function (res) {
      adminKey = key;
      info = res;
      if (remembered || $('#rememberKey').checked) store('set', key);
      buildMakeForm();
      showApp();
      openTab('overview');
    }, function (err) {
      if (err.code === 'WRONG_ADMIN_KEY' && remembered) {
        store('remove');
        showLogin('The saved key no longer works. Type it again.');
      } else {
        showLogin(err.message);
      }
    });
  }
  $('#adminLoginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var key = $('#adminKey').value;
    if (!key) { $('#adminLoginError').textContent = 'Type the admin key.'; return; }
    $('#adminLoginBtn').disabled = true;
    tryLogin(key, false);
  });
  $('#adminLogout').addEventListener('click', function () { logout(''); });

  /* ---------- tabs ---------- */
  var TAB_LOAD = {
    overview: function () { loadOverview(); },
    flags: function () { loadFlags(); },
    plan: function () { loadPlan(); },
    keys: function () { initKeys(); },
    codes: function () { loadList(); }
  };
  function openTab(name) {
    $all('#adminTabs .tab').forEach(function (t) { t.classList.toggle('active', t.getAttribute('data-tab') === name); });
    Object.keys(TAB_LOAD).forEach(function (n) { $('#tab-' + n).classList.toggle('hidden', n !== name); });
    if (!loaded[name]) { loaded[name] = true; TAB_LOAD[name](); }
  }
  $all('#adminTabs .tab').forEach(function (t) {
    t.addEventListener('click', function () { openTab(t.getAttribute('data-tab')); });
  });

  /* ---------- OVERVIEW ---------- */
  var RULES = {
    MISSING_FILE: 'Ticked item with no photo',
    SAME_PHOTO_TWICE: 'One photo used for two items',
    REUSED_PHOTO: 'Photo reused from an earlier day',
    OLD_PHOTO: 'Photo taken long before upload',
    TOO_FAST: 'Too much logged for the time studied',
    NOT_IN_PLAN: "Work not in this week's plan",
    STUCK_REPEAT: 'Same stuck item two weeks running',
    LOG_GAP: '2+ days without a log',
    SPOT_CHECK: 'Spot-check her marking'
  };
  function stat(n, l, cls) {
    var d = el('div', 'stat' + (cls ? ' ' + cls : ''));
    d.appendChild(el('div', 'n', String(n)));
    d.appendChild(el('div', 'l', l));
    return d;
  }
  function loadOverview() {
    var week = $('#ovWeek').value || '';
    $('#ovError').textContent = '';
    $('#ovRefresh').disabled = true;
    adminCall({ action: 'adminOverview', week: week }).then(function (r) {
      $('#ovWeek').value = r.week;
      $('#ovWeekLabel').textContent = 'Week ' + prettyDate(r.week) + ' – ' + prettyDate(r.weekEnd) + '. Today ' + prettyDate(r.today) + '.';
      var st = $('#ovStats');
      st.innerHTML = '';
      st.appendChild(stat(r.lastLog ? prettyDate(r.lastLog) : '–', 'Last log', r.daysSince >= 2 ? 'bad' : ''));
      st.appendChild(stat(r.weekDays + ' / 6', 'Days logged this week'));
      st.appendChild(stat((r.weekMinutes / 60).toFixed(1) + ' h', 'Study time this week (target ~24 h)'));
      st.appendChild(stat(r.plan.planned ? r.plan.pct + '%' : 'no plan', 'Plan done (' + r.plan.done + '/' + r.plan.planned + ')',
        r.plan.planned ? (r.plan.pct < 60 ? 'bad' : 'good') : ''));
      st.appendChild(stat(r.openFlags, 'Open flags', r.openFlags ? 'bad' : 'good'));

      var red = $('#ovRed');
      red.innerHTML = '';
      if (!r.red.length) red.appendChild(el('li', 'meta', 'None right now.'));
      r.red.forEach(function (t) { red.appendChild(el('li', null, t)); });
      var rules = $('#ovRules');
      rules.innerHTML = '';
      var keys = Object.keys(r.flagsByRule);
      if (!keys.length) rules.appendChild(el('p', 'hint', 'No open flags.'));
      keys.forEach(function (k) { rules.appendChild(el('p', null, (RULES[k] || k) + ': ' + r.flagsByRule[k])); });

      var pt = $('#ovPlan');
      pt.innerHTML = '';
      if (!r.plan.items.length) {
        pt.appendChild(el('caption', 'hint', 'No plan for this week.'));
      } else {
        var h = el('tr'); ['Item', 'Done'].forEach(function (x) { h.appendChild(el('th', null, x)); }); pt.appendChild(h);
        r.plan.items.forEach(function (x) {
          var tr = el('tr');
          tr.appendChild(el('td', null, itemLabel(x.id)));
          tr.appendChild(el('td', null, x.complete ? '✓✓' : x.done ? '✓' : '✗'));
          pt.appendChild(tr);
        });
      }
      $('#ovExtra').textContent = r.plan.extra.length ? 'Logged but not planned: ' + r.plan.extra.map(itemLabel).join('; ') : '';

      var rt = $('#ovRecent');
      rt.innerHTML = '';
      var hh = el('tr'); ['Date', 'Day', 'Subjects', 'Minutes', 'Files', 'Flags'].forEach(function (x) { hh.appendChild(el('th', null, x)); }); rt.appendChild(hh);
      r.recent.forEach(function (d) {
        var tr = el('tr');
        tr.appendChild(el('td', null, prettyDate(d.date)));
        if (d.missing) { var td = el('td', null, 'No log'); td.colSpan = 5; td.style.color = 'var(--danger)'; tr.appendChild(td); }
        else {
          tr.appendChild(el('td', null, d.dayType + (d.sends > 1 ? ' (sent ' + d.sends + '×)' : '')));
          tr.appendChild(el('td', null, (d.subjects || []).join(', ')));
          tr.appendChild(el('td', null, String(d.minutes)));
          tr.appendChild(el('td', null, String(d.files)));
          tr.appendChild(el('td', null, String(d.flags)));
        }
        rt.appendChild(tr);
      });
    }, function (err) { $('#ovError').textContent = err.message; })
      .then(function () { $('#ovRefresh').disabled = false; });
  }
  $('#ovRefresh').addEventListener('click', loadOverview);
  $('#ovWeek').addEventListener('change', loadOverview);

  /* ---------- FLAGS ---------- */
  function loadFlags() {
    $('#flError').textContent = '';
    $('#flRefresh').disabled = true;
    adminCall({ action: 'adminFlags', status: $('#flFilter').value }).then(function (r) {
      var t = $('#flTable');
      t.innerHTML = '';
      if (!r.flags.length) { t.appendChild(el('caption', 'hint', 'Nothing here.')); return; }
      var h = el('tr');
      ['', 'Log date', 'Rule', 'Item', 'Detail', 'Status'].forEach(function (x) { h.appendChild(el('th', null, x)); });
      t.appendChild(h);
      r.flags.forEach(function (f) {
        var tr = el('tr');
        var cb = el('input'); cb.type = 'checkbox'; cb.setAttribute('data-row', f.row);
        var td0 = el('td'); td0.appendChild(cb); tr.appendChild(td0);
        tr.appendChild(el('td', null, f.date));
        tr.appendChild(el('td', null, RULES[f.rule] || f.rule));
        tr.appendChild(el('td', null, f.id ? itemLabel(f.id) : ''));
        tr.appendChild(el('td', null, f.detail));
        var td = el('td');
        var b = el('button', 'pill ' + f.status, f.status);
        b.type = 'button';
        b.title = 'Click to switch';
        b.addEventListener('click', function () { setFlags([f.row], f.status === 'Seen' ? 'Open' : 'Seen'); });
        td.appendChild(b);
        tr.appendChild(td);
        t.appendChild(tr);
      });
    }, function (err) { $('#flError').textContent = err.message; })
      .then(function () { $('#flRefresh').disabled = false; });
  }
  function setFlags(rows, status) {
    if (!rows.length) return;
    adminCall({ action: 'adminFlagSet', rows: rows, status: status }).then(function () {
      loadFlags();
      loaded.overview = false;
    }, function (err) { $('#flError').textContent = err.message; });
  }
  $('#flRefresh').addEventListener('click', loadFlags);
  $('#flFilter').addEventListener('change', loadFlags);
  $('#flSeenBtn').addEventListener('click', function () {
    setFlags($all('#flTable input[data-row]:checked').map(function (c) { return Number(c.getAttribute('data-row')); }), 'Seen');
  });

  /* ---------- PLAN ---------- */
  function fillSubjects(sel) {
    sel.innerHTML = '';
    CAT.order.forEach(function (k) { sel.appendChild(opt(k, CAT.subjects[k].name)); });
  }
  function fillChapters(sel, subj) {
    sel.innerHTML = '';
    var s = CAT.subjects[subj];
    s.ch.forEach(function (c) { sel.appendChild(opt(c.n, s.unit + ' ' + parseInt(c.n, 10) + ': ' + c.t)); });
  }
  function chapterItems(subj, n) {
    var c = CAT.subjects[subj].ch.filter(function (x) { return x.n === n; })[0];
    return c ? c.i : [];
  }
  function planWeek() {
    var v = $('#plWeek').value || (info && info.today) || new Date().toISOString().slice(0, 10);
    var m = monday(v);
    $('#plWeek').value = m;
    return m;
  }
  function loadPlan() {
    var week = planWeek();
    $('#plWeekLabel').textContent = 'Week ' + prettyDate(week) + ' – ' + prettyDate(addDays(week, 6)) + '.';
    $('#plError').textContent = '';
    adminCall({ action: 'adminPlanGet', week: week }).then(function (r) {
      var ul = $('#plList');
      ul.innerHTML = '';
      if (!r.items.length) ul.appendChild(el('li', 'meta', 'No plan for this week yet. Add items below.'));
      r.items.forEach(function (x) {
        var li = el('li');
        var top = el('div', 'top-line');
        top.appendChild(el('span', null, (x.complete ? '✓✓ ' : x.done ? '✓ ' : '○ ') + itemLabel(x.id)));
        var b = el('button', 'btn', 'Remove');
        b.type = 'button';
        b.addEventListener('click', function () {
          adminCall({ action: 'adminPlanRemove', week: week, ids: [x.id] }).then(loadPlan, function (err) { $('#plError').textContent = err.message; });
        });
        top.appendChild(b);
        li.appendChild(top);
        li.appendChild(el('div', 'meta mono', x.id + (x.note ? ' · ' + x.note : '')));
        ul.appendChild(li);
      });
      $('#plExtra').textContent = r.items.length ? r.pct + '% done. ' + (r.extra.length ? 'Logged but not planned: ' + r.extra.map(itemLabel).join('; ') : '') : '';
      loaded.overview = false;
    }, function (err) { $('#plError').textContent = err.message; });
    renderPlanTicks();
  }
  function renderPlanTicks() {
    var box = $('#plTicks');
    box.innerHTML = '';
    chapterItems($('#plSubj').value, $('#plChap').value).forEach(function (id) {
      var lab = el('label', 'tick');
      var cb = el('input'); cb.type = 'checkbox'; cb.value = id;
      lab.appendChild(cb);
      var sp = el('span', null, shortLabel(id));
      if (isLocked(id)) sp.appendChild(el('span', 'pill locked', 'test/never unlocks'));
      lab.appendChild(sp);
      box.appendChild(lab);
    });
  }
  function initPlanPicker() {
    fillSubjects($('#plSubj'));
    fillChapters($('#plChap'), $('#plSubj').value);
    $('#plSubj').addEventListener('change', function () { fillChapters($('#plChap'), $('#plSubj').value); renderPlanTicks(); });
    $('#plChap').addEventListener('change', renderPlanTicks);
  }
  function addPlan(ids) {
    $('#plAddError').textContent = '';
    if (!ids.length) { $('#plAddError').textContent = 'Tick at least one item.'; return; }
    adminCall({ action: 'adminPlanAdd', week: planWeek(), ids: ids, note: $('#plNote').value.trim() }).then(function (r) {
      $('#plAddError').textContent = r.skipped ? r.skipped + ' already in the plan.' : '';
      $('#plNote').value = '';
      loadPlan();
    }, function (err) { $('#plAddError').textContent = err.message; });
  }
  $('#plRefresh').addEventListener('click', loadPlan);
  $('#plWeek').addEventListener('change', loadPlan);
  $('#plAll').addEventListener('click', function () { $all('#plTicks input').forEach(function (c) { c.checked = true; }); });
  $('#plAdd').addEventListener('click', function () {
    addPlan($all('#plTicks input:checked').map(function (c) { return c.value; }));
  });
  $('#plWhole').addEventListener('click', function () {
    var s = $('#plSubj').value, n = $('#plChap').value;
    var ids = ['cb'];
    if (chapterItems(s, n).some(function (id) { return id.split('-')[1] === 'wb'; })) ids.push('wb');
    addPlan(ids.map(function (b) { return s + '-' + b + '-' + n + '-*'; }));
  });
  $('#plCarry').addEventListener('click', function () {
    adminCall({ action: 'adminPlanCarry', week: planWeek() }).then(function (r) {
      $('#plError').textContent = r.added ? '' : 'Nothing unfinished last week.';
      loadPlan();
    }, function (err) { $('#plError').textContent = err.message; });
  });

  /* ---------- KEYS ---------- */
  var keyRows = [];     // rows for the selected subject
  var keyItem = '';     // selected item id
  var keysInit = false;
  function initKeys() {
    if (!keysInit) {
      keysInit = true;
      fillSubjects($('#kySubj'));
      fillChapters($('#kyChap'), $('#kySubj').value);
      $('#kySubj').addEventListener('change', function () {
        fillChapters($('#kyChap'), $('#kySubj').value);
        closeDetail();
        loadKeys();
      });
      $('#kyChap').addEventListener('change', function () { closeDetail(); renderKeyItems(); });
    }
    loadKeys();
  }
  function loadKeys() {
    $('#kyError').textContent = '';
    return adminCall({ action: 'adminKeyList', subject: $('#kySubj').value }).then(function (r) {
      keyRows = r.keys || [];
      $('#kyLive').textContent = r.live
        ? 'Keys are LIVE: she can open auto keys for complete attempts.'
        : 'Keys are not live yet. Nothing here is visible to her. Upload and sort keys now; switch on later.';
      renderKeyItems();
      if (keyItem) renderDetail();
    }, function (err) { $('#kyError').textContent = err.message; });
  }
  function rowsFor(id) { return keyRows.filter(function (r) { return r.id === id; }); }
  function renderKeyItems() {
    var ul = $('#kyItems');
    ul.innerHTML = '';
    chapterItems($('#kySubj').value, $('#kyChap').value).forEach(function (id) {
      var rows = rowsFor(id).filter(function (r) { return r.active; });
      var li = el('li', id === keyItem ? 'sel' : '');
      li.appendChild(el('span', 'nm', shortLabel(id)));
      if (isLocked(id)) li.appendChild(el('span', 'pill locked', 'never for her'));
      var acc = {};
      rows.forEach(function (r) { acc[r.access] = (acc[r.access] || 0) + 1; });
      li.appendChild(el('span', 'cnt', rows.length ? rows.length + ' img' : 'no key'));
      Object.keys(acc).forEach(function (a) { li.appendChild(el('span', 'pill ' + a, a + ' ' + acc[a])); });
      li.addEventListener('click', function () { openDetail(id); });
      ul.appendChild(li);
    });
  }
  function closeDetail() { keyItem = ''; $('#kyDetail').classList.add('hidden'); }
  function openDetail(id) {
    keyItem = id;
    $('#kyUpError').textContent = '';
    $('#kyUpMsg').textContent = '';
    $('#kyFiles').value = '';
    $('#kyNote').value = '';
    renderKeyItems();
    renderDetail();
    $('#kyDetail').classList.remove('hidden');
    $('#kyDetail').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function accessOptions(sel, id, value) {
    sel.innerHTML = '';
    if (!isLocked(id)) sel.appendChild(opt('auto', 'auto: she can open it after a complete attempt'));
    sel.appendChild(opt('mj', 'mj: only me (tests, marking)'));
    sel.appendChild(opt('never', 'never: hidden'));
    sel.value = value || (isLocked(id) ? 'mj' : 'auto');
  }
  function renderDetail() {
    var id = keyItem;
    $('#kyTitle').textContent = itemLabel(id);
    $('#kyId').textContent = id + (isLocked(id) ? ' · end-of-chapter/practice/past paper: never unlocks for her' : '');
    accessOptions($('#kyAccess'), id);
    var box = $('#kyRows');
    box.innerHTML = '';
    var rows = rowsFor(id);
    if (!rows.length) box.appendChild(el('p', 'hint', 'No key images for this item yet.'));
    rows.forEach(function (r) {
      var d = el('div', 'key-row');
      var top = el('div', 'top-line');
      top.appendChild(el('span', 'mono', r.name));
      top.appendChild(el('span', 'pill ' + (r.active ? r.access : 'never'), r.active ? r.access : 'hidden'));
      d.appendChild(top);
      d.appendChild(el('div', 'meta', 'Part ' + r.part + ' · ' + r.source + ' · ' + r.uploadedAt + (r.note ? ' · ' + r.note : '')));
      var row = el('div', 'row-flex');
      var sel = el('select');
      accessOptions(sel, id, r.access);
      sel.addEventListener('change', function () { setKey(r, { access: sel.value }); });
      row.appendChild(sel);
      var note = el('input'); note.type = 'text'; note.value = r.note; note.placeholder = 'Note'; note.maxLength = 300;
      row.appendChild(note);
      var save = el('button', 'btn', 'Save note'); save.type = 'button';
      save.addEventListener('click', function () { setKey(r, { note: note.value.trim() }); });
      row.appendChild(save);
      d.appendChild(row);
      var row2 = el('div', 'row-flex');
      var tog = el('button', 'btn', r.active ? 'Hide (retire this image)' : 'Show again'); tog.type = 'button';
      tog.addEventListener('click', function () { setKey(r, { active: !r.active }); });
      row2.appendChild(tog);
      var pv = el('button', 'btn', 'Preview'); pv.type = 'button';
      var holder = el('div');
      pv.addEventListener('click', function () { preview(r, holder, pv); });
      row2.appendChild(pv);
      d.appendChild(row2);
      d.appendChild(holder);
      box.appendChild(d);
    });
  }
  function setKey(r, change) {
    var payload = { action: 'adminKeySet', row: r.row, fileId: r.fileId };
    Object.keys(change).forEach(function (k) { payload[k] = change[k]; });
    adminCall(payload).then(loadKeys, function (err) { $('#kyError').textContent = err.message; loadKeys(); });
  }
  function preview(r, holder, btn) {
    if (holder.childNodes.length) { holder.innerHTML = ''; btn.textContent = 'Preview'; return; }
    btn.disabled = true;
    adminCall({ action: 'adminKeyImage', fileId: r.fileId }).then(function (res) {
      if (/^image\//.test(res.mimeType)) {
        var img = el('img', 'key-img');
        img.alt = r.name;
        img.src = 'data:' + res.mimeType + ';base64,' + res.data;
        holder.appendChild(img);
      } else {
        holder.appendChild(el('p', 'hint', 'PDF: open it from Drive > minaIG-keys.'));
      }
      btn.textContent = 'Close preview';
    }, function (err) { holder.appendChild(el('p', 'err', err.message)); })
      .then(function () { btn.disabled = false; });
  }
  $('#kyUpload').addEventListener('click', function () {
    var files = Array.prototype.slice.call($('#kyFiles').files || []);
    var errP = $('#kyUpError'), msg = $('#kyUpMsg');
    errP.textContent = ''; msg.textContent = '';
    if (!keyItem) { errP.textContent = 'Pick an item first.'; return; }
    if (!files.length) { errP.textContent = 'Choose at least one image.'; return; }
    var bad = files.filter(function (f) { return !/^(image\/(png|jpeg|webp)|application\/pdf)$/.test(f.type); });
    if (bad.length) { errP.textContent = bad[0].name + ' is not PNG, JPG, WEBP or PDF.'; return; }
    var big = files.filter(function (f) { return f.size > CFG.MAX_FILE_MB * 1024 * 1024; });
    if (big.length) { errP.textContent = big[0].name + ' is over ' + CFG.MAX_FILE_MB + ' MB.'; return; }
    var btn = $('#kyUpload');
    btn.disabled = true;
    var done = 0, id = keyItem, access = $('#kyAccess').value, note = $('#kyNote').value.trim();
    var chain = Promise.resolve();
    files.forEach(function (f) {
      chain = chain.then(function () {
        msg.textContent = 'Uploading ' + (done + 1) + ' of ' + files.length + '…';
        return blobToBase64(f).then(function (b64) {
          return adminCall({ action: 'adminKeyUpload', itemId: id, access: access, note: note,
            fileName: f.name, mimeType: f.type, data: b64 });
        }).then(function () { done++; });
      });
    });
    chain.then(function () {
      msg.textContent = 'Uploaded ' + done + ' image' + (done === 1 ? '' : 's') + '.';
      $('#kyFiles').value = '';
    }, function (err) {
      errP.textContent = err.message + (done ? ' (' + done + ' uploaded before this.)' : '');
      msg.textContent = '';
    }).then(function () { btn.disabled = false; loadKeys(); });
  });
  $('#kyScan').addEventListener('click', function () {
    var btn = $('#kyScan');
    btn.disabled = true;
    $('#kyScanMsg').textContent = 'Scanning Drive…';
    adminCall({ action: 'adminKeyScan' }).then(function (r) {
      var t = 'Added ' + r.added + ' new file' + (r.added === 1 ? '' : 's') + '.';
      if (r.skippedCount) t += ' Skipped ' + r.skippedCount + ' with names that are not <id>_<n>.png: ' + r.skipped.slice(0, 5).join(', ') + (r.skippedCount > 5 ? '…' : '');
      $('#kyScanMsg').textContent = t;
      loadKeys();
    }, function (err) { $('#kyScanMsg').textContent = ''; $('#kyError').textContent = err.message; })
      .then(function () { btn.disabled = false; });
  });
  $('#kyCustomBtn').addEventListener('click', function () {
    var id = $('#kyCustom').value.trim().toLowerCase();
    if (!/^(bio|chem|ma|eng|soc)-(cb|wb)-(\d{2}|u\d)-(s\d{1,2}|ex\d{2}|w\d{1,2}|gs|eoc|pq|pp|inv\d)$/.test(id)) {
      $('#kyError').textContent = 'Not a valid id. Format: subject-book-chapter-item, e.g. bio-cb-01-s2.';
      return;
    }
    $('#kyError').textContent = '';
    var subj = id.split('-')[0];
    if ($('#kySubj').value !== subj) { $('#kySubj').value = subj; fillChapters($('#kyChap'), subj); }
    if (/^\d{2}$/.test(id.split('-')[2])) $('#kyChap').value = id.split('-')[2];
    loadKeys().then(function () { openDetail(id); });
  });

  /* ---------- CODES (day-off codes) ---------- */
  function buildMakeForm() {
    var sel = $('#mkType');
    sel.innerHTML = '';
    info.types.forEach(function (t) { sel.appendChild(opt(t.key, t.label)); });
    var d = $('#mkDate');
    d.min = addDays(info.today, -7);
    d.max = addDays(info.today, 30);
    d.value = info.today;
    updateHint();
  }
  function updateHint() {
    var date = $('#mkDate').value || info.today;
    $('#mkHint').textContent = 'Works on ' + prettyDate(date) + ' and up to ' + info.graceDays +
      ' days after (until ' + prettyDate(addDays(date, info.graceDays)) + '). One use only.';
  }
  $('#mkDate').addEventListener('change', updateHint);
  $('#makeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var errEl = $('#mkError');
    errEl.textContent = '';
    var date = $('#mkDate').value;
    if (!date) { errEl.textContent = 'Pick a date.'; return; }
    var btn = $('#mkBtn');
    btn.disabled = true;
    btn.textContent = 'Making…';
    adminCall({ action: 'adminMake', type: $('#mkType').value, date: date, note: $('#mkNote').value.trim() })
      .then(function (res) { showResult(res); $('#mkNote').value = ''; loadList(); }, function (err) { errEl.textContent = err.message; })
      .then(function () { btn.disabled = false; btn.textContent = 'Make code'; });
  });
  function showResult(res) {
    $('#mkCode').textContent = res.code;
    $('#mkInfo').textContent = res.label + ' · ' + prettyDate(res.date) + ' · works until ' + prettyDate(res.until) + ' · one use only';
    lastMessage = 'Your code for ' + res.label.toLowerCase() + ' (' + prettyDate(res.date) + '): ' + res.code + '\n' +
      'Open the Daily Study Log, tap "I have a code from Mj" and type it in. ' +
      'It works once, until ' + prettyDate(res.until) + '.\n' + siteUrl();
    $('#copyNote').textContent = '';
    $('#shareBtn').classList.toggle('hidden', !navigator.share);
    $('#mkResult').classList.remove('hidden');
    $('#mkResult').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  $('#copyMsgBtn').addEventListener('click', function () {
    copyText(lastMessage).then(function (ok) {
      $('#copyNote').textContent = ok ? 'Copied. Paste it into WhatsApp.' : 'Could not copy. Long-press the code above to copy it.';
    });
  });
  $('#shareBtn').addEventListener('click', function () { navigator.share({ text: lastMessage }).catch(function () { /* closed */ }); });
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallbackCopy(text); });
    }
    return Promise.resolve(fallbackCopy(text));
  }
  function fallbackCopy(text) {
    var ta = el('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
  function loadList() {
    var errEl = $('#listError');
    errEl.textContent = '';
    $('#refreshBtn').disabled = true;
    adminCall({ action: 'adminList' }).then(function (res) { renderList(res.codes || []); }, function (err) { errEl.textContent = err.message; })
      .then(function () { $('#refreshBtn').disabled = false; });
  }
  function renderList(codes) {
    var list = $('#codeList');
    list.innerHTML = '';
    if (!codes.length) { list.appendChild(el('li', 'meta', 'No codes yet.')); return; }
    codes.forEach(function (c) {
      var li = el('li');
      var top = el('div', 'top-line');
      top.appendChild(el('span', 'mono', c.code));
      top.appendChild(el('span', 'badge ' + String(c.status).replace(/\s+/g, '-'), c.status));
      li.appendChild(top);
      li.appendChild(el('div', 'meta', c.type + ' · for ' + prettyDate(c.date) + ' · until ' + prettyDate(c.until) + (c.usedAt ? ' · used ' + c.usedAt : '')));
      if (c.note) li.appendChild(el('div', 'meta', 'Note: ' + c.note));
      if (c.status === 'Unused') {
        var b = el('button', 'btn', 'Cancel this code');
        b.type = 'button';
        b.addEventListener('click', function () { cancelCode(c.code, b); });
        li.appendChild(b);
      }
      list.appendChild(li);
    });
  }
  function cancelCode(code, btn) {
    if (!window.confirm('Cancel ' + code + '? She will not be able to use it.')) return;
    btn.disabled = true;
    adminCall({ action: 'adminCancel', code: code }).then(function () { loadList(); }, function (err) {
      $('#listError').textContent = err.message;
      btn.disabled = false;
    });
  }
  $('#refreshBtn').addEventListener('click', loadList);

  /* ---------- start ---------- */
  if (!CAT || !CAT.items) {
    document.body.innerHTML = '<p style="padding:20px">catalog.js is missing. Upload catalog.js next to admin.html.</p>';
    return;
  }
  initPlanPicker();
  var saved = store('get');
  if (saved) tryLogin(saved, true); else showLogin('');
})();

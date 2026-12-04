/* Daily Study Log - admin page (Mj only). Makes and cancels one-time day-off codes.
   Nothing secret lives in this file: the server checks the admin key on every request. */
(function () {
  'use strict';

  var CFG = window.APP_CONFIG;
  var KEY_STORE = 'dailylog.adminKey';
  var adminKey = '';
  var info = null;   // { today, graceDays, types: [{ key, label }] } from the server
  var lastMessage = '';

  /* ---------- helpers ---------- */
  function $(sel) { return document.querySelector(sel); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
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
  function prettyDate(s) {
    var p = String(s).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function siteUrl() {
    return new URL('./', location.href).href;
  }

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
        catch (e) { throw new ApiError('BAD_REPLY', 'Unexpected reply from the server (HTTP ' + res.status + '). Check the Web App URL in config.js.'); }
        if (!data.ok) throw new ApiError(data.error || 'UNKNOWN', data.message || data.error);
        return data;
      });
    }, function () {
      throw new ApiError('NETWORK', 'Could not reach the server. Check the internet connection.');
    });
  }

  // Every admin call goes through here, so a wrong or locked key always sends you back to login.
  function adminCall(payload) {
    payload.adminKey = adminKey;
    return callApi(payload).catch(function (err) {
      if (/^(WRONG_ADMIN_KEY|ADMIN_LOCKED|ADMIN_NOT_SET)$/.test(err.code)) logout(err.message);
      throw err;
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
    store('remove');
    $('#adminKey').value = '';
    $('#mkResult').classList.add('hidden');
    $('#codeList').innerHTML = '';
    showLogin(msg);
  }

  function tryLogin(key, remembered) {
    if (!CFG.SCRIPT_URL || /PASTE_YOUR/.test(CFG.SCRIPT_URL)) {
      showLogin('The Web App URL is not set in config.js yet.');
      return;
    }
    $('#adminLoginForm').classList.add('hidden');
    $('#adminChecking').classList.remove('hidden');
    callApi({ action: 'adminPing', adminKey: key }).then(function (res) {
      adminKey = key;
      info = res;
      if (remembered || $('#rememberKey').checked) store('set', key);
      buildMakeForm();
      showApp();
      loadList();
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

  /* ---------- make a code ---------- */
  function buildMakeForm() {
    var sel = $('#mkType');
    sel.innerHTML = '';
    info.types.forEach(function (t) {
      var o = el('option', null, t.label);
      o.value = t.key;
      sel.appendChild(o);
    });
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
      .then(function (res) {
        showResult(res);
        $('#mkNote').value = '';
        loadList();
      }, function (err) { errEl.textContent = err.message; })
      .then(function () {
        btn.disabled = false;
        btn.textContent = 'Make code';
      });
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
  $('#shareBtn').addEventListener('click', function () {
    navigator.share({ text: lastMessage }).catch(function () { /* closed the share sheet */ });
  });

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

  /* ---------- recent codes ---------- */
  function loadList() {
    var errEl = $('#listError');
    errEl.textContent = '';
    $('#refreshBtn').disabled = true;
    adminCall({ action: 'adminList' }).then(function (res) {
      renderList(res.codes || []);
    }, function (err) { errEl.textContent = err.message; })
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
      li.appendChild(el('div', 'meta', c.type + ' · for ' + prettyDate(c.date) + ' · until ' + prettyDate(c.until) +
        (c.usedAt ? ' · used ' + c.usedAt : '')));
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
  var saved = store('get');
  if (saved) tryLogin(saved, true); else showLogin('');
})();

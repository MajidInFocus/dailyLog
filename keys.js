/* Answer keys page (her side). Loaded only when MODULES 'keys' is on in config.js.
 * Works for every subject: the server decides what she can open.
 * A key shows only after she logged a complete attempt with a photo for that item.
 * End-of-chapter / exam-style, practice-question and past-paper keys never appear.
 * Key images come through the log server as data, so no Google sign-in is needed. */
(function () {
  'use strict';
  var API = window.DAILYLOG;
  if (!API) return;
  var MAX_MARK_FILES = 5;

  var holderEl = null;
  var lastList = null;
  var urls = [];          // object URLs to free when leaving a key

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function button(cls, text, onClick) {
    var b = el('button', cls, text);
    b.type = 'button';
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }
  function freeUrls() { urls.forEach(function (u) { URL.revokeObjectURL(u); }); urls = []; }
  function b64ToBlob(b64, type) {
    var bin = atob(b64), n = bin.length, a = new Uint8Array(n);
    for (var i = 0; i < n; i++) a[i] = bin.charCodeAt(i);
    return new Blob([a], { type: type });
  }
  function showErr(err, box) {
    if (err && err.code === 'WRONG_PASSCODE') { API.onWrongPasscode(); return; }
    box.textContent = (err && err.message) || 'Something went wrong. Try again.';
  }
  function subjectName(id) {
    var k = String(id).split('-')[0];
    var s = ((window.APP_CONFIG || {}).SUBJECTS || []).filter(function (x) { return x.key === k; })[0];
    return s ? s.name : '';
  }
  function itemTitle(id) { var s = subjectName(id); return (s ? s + ': ' : '') + API.label(id, 'short'); }
  function prettyDate(s) {
    if (!s) return '';
    var d = new Date(s + 'T00:00:00');
    return isNaN(d) ? s : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  /* ---------- list ---------- */
  function load() {
    freeUrls();
    holderEl.innerHTML = '<section class="card"><h2>Answer keys</h2><p class="hint">Loading…</p></section>';
    API.callApi({ action: 'keyList' }).then(function (res) { lastList = res; renderList(res); }, function (err) {
      holderEl.innerHTML = '';
      var card = el('section', 'card');
      card.appendChild(el('h2', null, 'Answer keys'));
      var p = el('p', 'err');
      card.appendChild(p);
      card.appendChild(button('btn small', 'Try again', load));
      holderEl.appendChild(card);
      showErr(err, p);
    });
  }

  function renderList(res) {
    holderEl.innerHTML = '';
    var card = el('section', 'card');
    card.appendChild(el('h2', null, 'Answer keys'));
    if (!res || !res.ready) {
      card.appendChild(el('p', null, 'Answer keys are not open yet. Mj will tell you when they are.'));
      holderEl.appendChild(card);
      return;
    }
    if (res.markedTotal) {
      var praise = el('div', 'key-praise');
      praise.appendChild(el('strong', null, res.markedThisWeek + ' marked this week'));
      praise.appendChild(el('span', null, ' · ' + res.markedTotal + ' in total. Keep it up.'));
      card.appendChild(praise);
    }
    card.appendChild(el('p', 'hint', 'A key opens after you log a complete attempt with a photo. Mark in a different colour pen, then send your marked work here.'));

    var items = res.items || [];
    if (!items.length) {
      card.appendChild(el('p', null, 'Nothing here yet. Log a complete attempt with a photo and its key appears here.'));
      holderEl.appendChild(card);
      return;
    }
    [
      ['ready', 'Ready to mark'],
      ['marked', 'Marked'],
      ['waiting', 'Waiting for key'],
      ['mj', 'Mj marks these with you'],
      ['notyet', 'Not unlocked yet']
    ].forEach(function (g) {
      var list = items.filter(function (x) { return x.state === g[0]; });
      if (!list.length) return;
      card.appendChild(el('h3', null, g[1] + ' (' + list.length + ')'));
      var ul = el('ul', 'key-items');
      list.forEach(function (x) {
        var li = el('li', 'st-' + x.state);
        var nm = el('span', 'nm');
        nm.appendChild(el('span', null, itemTitle(x.id)));
        if (x.state === 'notyet' && x.why) nm.appendChild(el('small', 'why', x.why));
        li.appendChild(nm);
        li.appendChild(el('span', 'cnt', x.state === 'marked' && x.outOf ? x.score + '/' + x.outOf : prettyDate(x.date)));
        if (x.state === 'ready' || x.state === 'marked') {
          li.setAttribute('role', 'button');
          li.tabIndex = 0;
          li.addEventListener('click', function () { openKey(x); });
          li.addEventListener('keydown', function (e) { if (e.key === 'Enter') openKey(x); });
        } else {
          li.classList.add('static');
        }
        ul.appendChild(li);
      });
      card.appendChild(ul);
    });
    holderEl.appendChild(card);
  }

  /* ---------- one key: images, then the marking form ---------- */
  function openKey(x) {
    freeUrls();
    window.scrollTo(0, 0);
    holderEl.innerHTML = '';
    var top = el('section', 'card');
    top.appendChild(button('btn link inline', '← All answer keys', function () {
      freeUrls();
      if (lastList) renderList(lastList); else load();
    }));
    top.appendChild(el('h2', null, itemTitle(x.id)));
    top.appendChild(el('p', 'hint', 'Pinch to zoom. Check every step of your working, not just the final answer.'));
    var imgs = el('div', 'key-imgs');
    var msg = el('p', 'hint', 'Loading the key…');
    top.appendChild(imgs);
    top.appendChild(msg);
    holderEl.appendChild(top);

    function loadPart(part) {
      return API.withRetry(function () { return API.callApi({ action: 'keyOpen', itemId: x.id, part: part }); }, 3)
        .then(function (r) {
          var u = URL.createObjectURL(b64ToBlob(r.data, r.mimeType));
          urls.push(u);
          var img = el('img', 'key-img');
          img.alt = 'Answer key, page ' + r.part;
          img.src = u;
          imgs.appendChild(img);
          var next = r.parts.filter(function (p) { return p > r.part; })[0];
          return next ? loadPart(next) : null;
        });
    }
    loadPart(0).then(function () {
      msg.textContent = '';
      holderEl.appendChild(markForm(x));
    }, function (err) { msg.className = 'err'; showErr(err, msg); });
  }

  function markForm(x) {
    var reasons = (lastList && lastList.reasons) || [];
    var markId = API.uid();
    var picked = [];      // {file, fileId}
    var card = el('section', 'card');
    card.appendChild(el('h2', null, x.state === 'marked' ? 'Mark it again' : 'Send your marking'));

    // photos of marked work
    card.appendChild(el('p', 'q', 'Photo of your marked work'));
    card.appendChild(el('p', 'hint', 'Marked in a different colour pen: ticks, crosses and corrections.'));
    var input = el('input', 'hidden');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    var pick = button('file-pick', '+ Add photo', function () { input.click(); });
    var fl = el('ul', 'file-list');
    card.appendChild(input);
    card.appendChild(pick);
    card.appendChild(fl);
    function drawFiles() {
      fl.innerHTML = '';
      picked.forEach(function (p, i) {
        var li = el('li');
        li.appendChild(el('span', 'fname', p.file.name || ('Photo ' + (i + 1))));
        if (!p.fileId) {
          li.appendChild(button(null, '×', function () { picked.splice(i, 1); drawFiles(); }));
        } else {
          li.appendChild(el('span', 'fsize', 'sent'));
        }
        fl.appendChild(li);
      });
      pick.textContent = picked.length ? '+ Add another photo' : '+ Add photo';
      pick.classList.toggle('hidden', picked.length >= MAX_MARK_FILES);
    }
    input.addEventListener('change', function () {
      Array.prototype.slice.call(input.files || []).forEach(function (f) {
        if (picked.length < MAX_MARK_FILES && /^image\//.test(f.type)) picked.push({ file: f, fileId: '' });
      });
      input.value = '';
      drawFiles();
    });

    // score
    card.appendChild(el('p', 'q', 'Your score'));
    var row = el('div', 'score-row');
    var sc = el('input'); sc.type = 'number'; sc.min = '0'; sc.inputMode = 'numeric'; sc.setAttribute('aria-label', 'Questions right');
    var of = el('input'); of.type = 'number'; of.min = '1'; of.inputMode = 'numeric'; of.setAttribute('aria-label', 'Total questions');
    row.appendChild(sc);
    row.appendChild(el('span', null, 'right out of'));
    row.appendChild(of);
    card.appendChild(row);

    // main reason
    card.appendChild(el('p', 'q', 'Main reason for lost marks'));
    var chips = el('div', 'choices');
    var reason = '';
    reasons.forEach(function (r) {
      var lab = el('label', 'chip');
      var inp = el('input'); inp.type = 'radio'; inp.name = 'mk-reason-' + markId; inp.value = r;
      inp.addEventListener('change', function () { if (inp.checked) reason = r; });
      lab.appendChild(inp);
      lab.appendChild(el('span', null, r));
      chips.appendChild(lab);
    });
    card.appendChild(chips);

    // 2-line reflection
    card.appendChild(el('p', 'q', '1. What did you get wrong, and why?'));
    var l1 = el('textarea'); l1.rows = 2; l1.maxLength = 500;
    l1.placeholder = 'e.g. Q4: I forgot to divide by 100 when finding the percentage.';
    card.appendChild(l1);
    card.appendChild(el('p', 'q', '2. What will you do differently next time?'));
    var l2 = el('textarea'); l2.rows = 2; l2.maxLength = 500;
    l2.placeholder = 'e.g. Write the formula first, then put the numbers in.';
    card.appendChild(l2);

    var err = el('p', 'err big');
    var send = button('btn primary', 'Send marking');
    card.appendChild(err);
    card.appendChild(send);

    // Upload photos not sent yet (a retry skips the ones already sent).
    function sendFiles() {
      var todo = picked.filter(function (p) { return !p.fileId; });
      var n = 0;
      function next() {
        var p = todo[n];
        if (!p) return Promise.resolve();
        send.textContent = 'Sending photo ' + (n + 1) + ' of ' + todo.length + '…';
        return API.compressImage(p.file).then(function (small) {
          return API.blobToBase64(small).then(function (data) {
            return API.withRetry(function () {
              return API.callApi({ action: 'keyMarkFile', itemId: x.id, markId: markId,
                mimeType: small.type || p.file.type, fileName: p.file.name || '', data: data });
            }, 3);
          });
        }).then(function (r) { p.fileId = r.fileId; drawFiles(); n++; return next(); });
      }
      return next();
    }

    send.addEventListener('click', function () {
      err.textContent = '';
      var s = parseInt(sc.value, 10), o = parseInt(of.value, 10);
      if (!picked.length) { err.textContent = 'Add a photo of your marked work.'; return; }
      if (!(o >= 1)) { err.textContent = 'How many questions were there?'; return; }
      if (!(s >= 0 && s <= o)) { err.textContent = 'Questions right must be between 0 and ' + o + '.'; return; }
      if (!reason) { err.textContent = 'Pick the main reason.'; return; }
      if (reason === 'All correct' && s !== o) { err.textContent = '"All correct" only fits ' + o + '/' + o + '. Pick another reason.'; return; }
      if (l1.value.trim().length < 8 || l2.value.trim().length < 8) { err.textContent = 'Write both lines, a full sentence each.'; return; }

      send.disabled = true;
      sendFiles().then(function () {
        send.textContent = 'Saving…';
        return API.withRetry(function () {
          return API.callApi({ action: 'keyMarked', itemId: x.id, markId: markId,
            fileIds: picked.map(function (p) { return p.fileId; }),
            score: s, outOf: o, reason: reason, line1: l1.value, line2: l2.value });
        }, 3);
      }).then(function (r) {
        freeUrls();
        holderEl.innerHTML = '';
        var done = el('section', 'card');
        done.appendChild(el('h2', null, 'Marking sent ✓'));
        done.appendChild(el('p', null, s === o
          ? 'Full marks. Well done, and well done for checking it properly.'
          : 'Well done for marking honestly. Spotting your own mistakes is how you stop repeating them.'));
        if (r && r.markedThisWeek) done.appendChild(el('p', 'hint', r.markedThisWeek + ' marked this week.'));
        done.appendChild(button('btn primary', 'Back to answer keys', load));
        holderEl.appendChild(done);
        window.scrollTo(0, 0);
      }, function (e) {
        send.disabled = false;
        send.textContent = 'Send marking';
        if (e && e.code === 'WRONG_PASSCODE') { API.onWrongPasscode(); return; }
        err.textContent = ((e && e.message) || 'Not sent.') + ' Nothing is lost: press Send marking again.';
      });
    });
    return card;
  }

  API.modules.keys = {
    show: function (holder) { holderEl = holder; load(); }
  };
})();

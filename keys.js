/* Answer keys page (her side). Loaded only when MODULES 'keys' is on in config.js.
 * Phase 1: the page shell only. The server answers "not ready" until KEYS_LIVE is true in keys.gs.
 * Later: list of keys she has earned (Ready to mark / Waiting for key / Marked), open a key,
 * upload marking proof. End-of-chapter, exam-style, practice-question and past-paper keys never appear. */
(function () {
  'use strict';
  var API = window.DAILYLOG;
  if (!API) return;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function render(holder, res) {
    holder.innerHTML = '';
    var card = el('section', 'card');
    card.appendChild(el('h2', null, 'Answer keys'));
    if (!res || !res.ready) {
      card.appendChild(el('p', null, 'Answer keys are not open yet. Mj will tell you when they are.'));
      card.appendChild(el('p', 'hint', 'When they open, a key appears here after you log your complete attempt with a photo.'));
      holder.appendChild(card);
      return;
    }
    var items = res.items || [];
    if (!items.length) {
      card.appendChild(el('p', null, 'Nothing here yet. Log a complete attempt with a photo and its key appears here.'));
      holder.appendChild(card);
      return;
    }
    var groups = { ready: 'Ready to mark', waiting: 'Waiting for key', marked: 'Marked' };
    Object.keys(groups).forEach(function (st) {
      var list = items.filter(function (x) { return x.state === st; });
      if (!list.length) return;
      card.appendChild(el('h3', null, groups[st]));
      var ul = el('ul', 'key-items');
      list.forEach(function (x) {
        var li = el('li');
        li.appendChild(el('span', 'nm', API.label(x.id, 'short')));
        li.appendChild(el('span', 'cnt', x.date || ''));
        ul.appendChild(li);
      });
      card.appendChild(ul);
    });
    holder.appendChild(card);
  }

  API.modules.keys = {
    show: function (holder) {
      holder.innerHTML = '<section class="card"><h2>Answer keys</h2><p class="hint">Loading…</p></section>';
      API.callApi({ action: 'keyList' }).then(function (res) { render(holder, res); }, function (err) {
        if (err.code === 'WRONG_PASSCODE') { API.onWrongPasscode(); return; }
        holder.innerHTML = '';
        var card = el('section', 'card');
        card.appendChild(el('h2', null, 'Answer keys'));
        card.appendChild(el('p', 'err', err.message));
        holder.appendChild(card);
      });
    }
  };
})();

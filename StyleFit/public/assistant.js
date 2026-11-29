/* Shopping Assistant page.
 * Talks only to /api/assistant/* (proxied by the Node server to the Python agent).
 * No inline scripts or handlers: the site's CSP forbids them.
 */
(function () {
  'use strict';

  var EXAMPLES = [
    { label: 'Olive dress', text: 'show me an olive silk dress size M under two hundred please' },
    { label: 'Size correction', text: 'looking for a skirt size S, actually size M under one hundred fifty please' },
    { label: 'Late budget', text: 'looking for a denim jacket size M, under two hundred please' },
    { label: 'In stock top', text: 'show me a top size L, sorry size M under one hundred twenty please' },
    { label: 'Outerwear', text: 'I want an outerwear coat size L below three hundred please' }
  ];
  var SLOTS = [['category', 'Category'], ['colour', 'Colour'], ['brand', 'Brand'], ['size', 'Size'], ['max_price', 'Budget']];
  var SWATCH = { black: '#1f1f1f', navy: '#1f2a44', grey: '#8a8a8a', blue: '#3b6db3', white: '#f5f5f5', olive: '#6b6e3a',
    red: '#b5342f', maroon: '#6d1f2c', green: '#3f7a4a', beige: '#d9c7a3', brown: '#6b4a2f', yellow: '#e3b92f',
    pink: '#e7aeb8', tan: '#c9a27a', gold: '#c9a227', silver: '#c0c0c0' };

  var $ = function (id) { return document.getElementById(id); };
  var input = $('as-input');
  var state = { sid: null, mode: 'safe', sent: [], finished: false, commitAt: null, commit: null, invalidated: false, prevFilters: {}, playing: false };
  var chain = Promise.resolve();
  var catalogueRequest = null;

  /* ---------------------------------------------------------------- API */
  function csrf() {
    var m = document.cookie.split('; ').find(function (c) { return c.indexOf('__Host-sf_csrf=') === 0 || c.indexOf('sf_csrf=') === 0; });
    return m ? decodeURIComponent(m.slice(m.indexOf('=') + 1)) : '';
  }
  function call(path, body) {
    return fetch('/api/assistant' + path, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRF-Token': csrf() },
      body: JSON.stringify(body || {})
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) { var e = new Error(data.error || 'Request failed (' + res.status + ').'); e.code = data.code; throw e; }
        return data;
      });
    }, function () { throw new Error('Cannot reach the StyleFit server.'); });
  }
  function showStatus(msg) {
    var el = $('as-status');
    el.textContent = msg || '';
    el.classList.toggle('show', !!msg);
  }

  /* ---------------------------------------------------------------- UI helpers */
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function money(n) { return '₹' + Number(n).toLocaleString('en-IN'); }
  function slotText(k, v) {
    if (v === undefined || v === null) return '';
    if (k === 'max_price') return '≤ ' + money(v);
    return String(v);
  }

  function buildSlots() {
    var root = $('as-slots');
    root.textContent = '';
    SLOTS.forEach(function (s) {
      var d = el('div', 'as-slot'); d.id = 'slot-' + s[0];
      d.appendChild(el('span', '', s[1])); d.appendChild(el('b', '', ''));
      root.appendChild(d);
    });
  }
  function renderFilters(f, conf) {
    SLOTS.forEach(function (s) {
      var d = $('slot-' + s[0]), v = f[s[0]], had = state.prevFilters[s[0]];
      d.querySelector('b').textContent = slotText(s[0], v);
      d.classList.toggle('filled', v !== undefined && v !== null);
      if (v !== undefined && v !== had) { d.classList.remove('changed'); void d.offsetWidth; d.classList.add('changed'); }
    });
    state.prevFilters = Object.assign({}, f);
    $('as-meterfill').style.width = Math.round((conf || 0) * 100) + '%';
  }
  function renderWords() {
    var root = $('as-words');
    root.textContent = '';
    if (!state.sent.length) { root.appendChild(el('span', 'as-empty', 'Your words will appear here as you type.')); return; }
    state.sent.forEach(function (w, i) {
      var c = el('span', 'as-w');
      if (state.commitAt === i + 1) c.classList.add('commit');
      else if (state.commitAt && i + 1 > state.commitAt) c.classList.add('saved');
      c.appendChild(el('small', '', String(i + 1)));
      c.appendChild(document.createTextNode(w));
      root.appendChild(c);
    });
    $('st-words').textContent = String(state.sent.length);
  }
  function swatch(colour) {
    var s = el('div', 'as-swatch');
    s.style.background = SWATCH[colour] || '#ccc';
    s.setAttribute('role', 'img'); s.setAttribute('aria-label', colour || 'colour');
    return s;
  }
  function renderProduct(p, tag, tagClass, emptyText) {
    var root = $('as-product');
    root.className = '';
    root.textContent = '';
    if (!p) { root.className = 'as-empty'; root.textContent = emptyText || 'Type a request to see matching StyleFit products.'; return; }
    root.appendChild(el('span', 'as-tag ' + tagClass, tag));
    var row = el('div', 'as-prod');
    if (p.image) {
      var image = el('img', 'as-product-image');
      image.src = p.image; image.alt = p.title || p.name || 'Recommended StyleFit product'; image.loading = 'lazy';
      image.addEventListener('error', function () { image.classList.add('image-unavailable'); });
      row.appendChild(image);
    } else row.appendChild(swatch(p.colour));
    var info = el('div');
    info.appendChild(el('h3', '', p.title || p.name));
    var sizeInfo = p.size ? 'size ' + p.size : (p.sizes && p.sizes.length ? 'available sizes ' + p.sizes.join(', ') : null);
    info.appendChild(el('p', '', [p.category, p.colour || null, sizeInfo,
      p.stock > 0 ? 'in stock' : null].filter(Boolean).join(' · ')));
    info.appendChild(el('div', 'as-price', money(p.price)));
    if (p.id) {
      var view = el('a', 'btn btn-outline btn-sm as-view-product', 'View in StyleFit Shop');
      view.href = 'product.html?id=' + encodeURIComponent(p.id);
      info.appendChild(view);
    }
    row.appendChild(info);
    root.appendChild(row);
  }
  function cataloguePreview(filters, words) {
    if (!catalogueRequest) {
      catalogueRequest = fetch('/api/products', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
        .then(function (res) {
          if (!res.ok) throw new Error('Shop product list is unavailable.');
          return res.json();
        }).then(function (data) {
          if (!data || !Array.isArray(data.products)) throw new Error('Shop product list is unreadable.');
          return data.products;
        }).catch(function (err) { catalogueRequest = null; throw err; });
    }
    return catalogueRequest.then(function (products) {
      var matches = products.filter(function (p) {
        if (!(Number(p.stock) > 0)) return false;
        if (filters.category && String(p.category || '').toLowerCase() !== String(filters.category).toLowerCase()) return false;
        if (filters.brand && String(p.brand || '').toLowerCase() !== String(filters.brand).toLowerCase()) return false;
        if (filters.size && !(p.sizes || []).some(function (s) { return String(s).toLowerCase() === String(filters.size).toLowerCase(); })) return false;
        if (filters.max_price != null && Number(p.price) > Number(filters.max_price)) return false;
        if (filters.colour) {
          var colour = String(filters.colour).toLowerCase();
          var colours = (p.colors || []).map(function (c) { return String(c).toLowerCase(); });
          var copy = [p.name, p.subtitle, p.description, p.fabric].filter(Boolean).join(' ').toLowerCase();
          var namedColour = Object.keys(SWATCH).some(function (c) { return c === colour && new RegExp('(^|[^a-z])' + c + '([^a-z]|$)', 'i').test(copy); });
          if (colours.indexOf(colour) < 0 && !namedColour) return false;
        }
        return true;
      });
      var terms = String(words || '').toLowerCase().match(/[a-z0-9]+/g) || [];
      matches.sort(function (a, b) {
        function score(p) {
          var copy = [p.name, p.subtitle, p.description, p.category].filter(Boolean).join(' ').toLowerCase();
          return terms.reduce(function (n, word) { return n + (copy.indexOf(word) >= 0 ? 1 : 0); }, 0);
        }
        return score(b) - score(a) || Number(a.price) - Number(b.price) || String(a.name).localeCompare(String(b.name));
      });
      var p = matches[0];
      if (!p) return null;
      var named = (p.colors || []).map(function (c) { return String(c).toLowerCase(); });
      var colour = filters.colour || named[0] || '';
      if (!colour) {
        var copy = [p.name, p.subtitle, p.description, p.fabric].filter(Boolean).join(' ').toLowerCase();
        colour = Object.keys(SWATCH).find(function (c) { return new RegExp('(^|[^a-z])' + c + '([^a-z]|$)', 'i').test(copy); }) || '';
      }
      return { id: p.id, title: p.name, category: p.category, colour: colour,
        size: filters.size || '', sizes: p.sizes || [], price: p.price, stock: p.stock, image: p.image };
    });
  }
  function renderSaving(total) {
    var bar = $('as-savebar'), line = $('as-saveline');
    if (!state.commitAt) { bar.hidden = true; line.textContent = ''; return; }
    var left = total - state.commitAt;
    bar.hidden = false;
    $('as-savefill').style.width = Math.round(100 * left / total) + '%';
    line.textContent = left > 0
      ? 'Found after word ' + state.commitAt + ' of ' + total + ': ' + left + ' word' + (left === 1 ? '' : 's') + ' still to come.'
      : 'Found on the last word.';
  }
  function resetUI() {
    state.sent = []; state.finished = false; state.commitAt = null; state.commit = null; state.invalidated = false; state.prevFilters = {};
    renderWords(); renderFilters({}, 0); renderProduct(null); renderSaving(1);
    $('as-result').classList.remove('invalidated');
    $('st-search').textContent = '0';
  }

  /* ---------------------------------------------------------------- session */
  function startSession() {
    return call('/start', { mode: state.mode }).then(function (d) { state.sid = d.sid; });
  }
  function observeWord(w) {
    return call('/observe', { sid: state.sid, word: w }).then(function (d) {
      state.sent.push(w);
      $('st-search').textContent = String(d.searches);
      if (d.commit && !state.commit) { state.commit = d.commit; state.commitAt = d.word_index; }
      else if (d.commit) { state.commit = d.commit; state.commitAt = d.word_index; state.invalidated = false; }
      if (state.commit && d.still_valid === false) state.invalidated = true;
      renderFilters(d.filters || {}, d.confidence);
      renderWords();
      if (state.commit) {
        renderProduct(state.commit, state.invalidated ? 'Earlier result no longer matches' : 'Committed early (so far)', state.invalidated ? 'invalid' : 'early');
        $('as-result').classList.toggle('invalidated', state.invalidated);
      } else if (d.preview) {
        renderProduct(d.preview, 'Live match · may change', 'preview');
        $('as-result').classList.remove('invalidated');
      } else if (Object.keys(d.filters || {}).length) {
        return cataloguePreview(d.filters, state.sent.join(' ')).then(function (preview) {
          if (preview) renderProduct(preview, 'Live match · may change', 'preview');
          else renderProduct(null, '', '', 'No in-stock product matches the filters so far. Keep typing or adjust a filter.');
          $('as-result').classList.remove('invalidated');
          renderSaving(state.sent.length);
        }).catch(function () {
          renderProduct(null, '', '', 'Live preview could not reach the StyleFit product list. Check that the shop is running.');
          renderSaving(state.sent.length);
        });
      }
      renderSaving(state.sent.length);
    });
  }
  function finishSession() {
    return call('/finish', { sid: state.sid }).then(function (d) {
      state.finished = true;
      var total = state.sent.length;
      if (d.final) {
        var tag = d.committed_early ? (d.commit_stood ? 'Committed early and confirmed' : 'Early guess revised') : 'Final answer';
        renderProduct(d.final, tag, d.committed_early ? (d.commit_stood ? 'early' : 'revised') : 'final');
      } else renderProduct(null, '', '', 'No in-stock product matches those filters. Try changing one of them.');
      state.invalidated = false;
      $('as-result').classList.remove('invalidated');
      if (!d.commit_stood) { state.commitAt = null; }
      renderWords(); renderSaving(total);
      $('st-search').textContent = String(d.searches);
      if (!state.commitAt) $('as-saveline').textContent = 'The assistant waited until you finished because no single product was a clear match earlier.';
    });
  }

  /* Bring the server in line with what has been typed. Serialised through `chain`. */
  function sync(desired, final) {
    chain = chain.then(function () {
      var ok = state.sid && state.sent.length <= desired.length && state.sent.every(function (w, i) { return w === desired[i]; });
      var p = Promise.resolve();
      if (!ok || (state.finished && !final)) {
        p = p.then(function () { resetUI(); return startSession(); });
      }
      return p.then(function () {
        var todo = desired.slice(state.sent.length), q = Promise.resolve();
        todo.forEach(function (w) { q = q.then(function () { return observeWord(w); }); });
        return q;
      }).then(function () { if (final && !state.finished && desired.length) return finishSession(); });
    }).then(function () { showStatus(''); }, function (err) { showStatus(err.message); });
    return chain;
  }

  function completedWords(text, final) {
    var parts = text.split(/\s+/).filter(Boolean);
    if (!final && text.length && !/\s$/.test(text)) parts.pop();       // the word being typed is not finished yet
    return parts;
  }
  function onInput() { if (!state.playing) sync(completedWords(input.value, false), false); }

  /* ---------------------------------------------------------------- examples (typed word by word) */
  function play(text) {
    if (state.playing) return;
    state.playing = true; input.value = ''; input.disabled = true;
    var words = text.split(' '), i = 0;
    resetUI(); chain = chain.then(function () { state.sid = null; });
    (function next() {
      if (i >= words.length) {
        sync(completedWords(input.value, true), true).then(function () { state.playing = false; input.disabled = false; input.focus(); });
        return;
      }
      input.value += (i ? ' ' : '') + words[i++];
      sync(words.slice(0, i), false);                                 // words typed so far, all complete
      setTimeout(next, 650);
    })();
  }

  /* ---------------------------------------------------------------- voice (Chrome/Edge Web Speech API) */
  function setupVoice() {
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    var btn = $('as-mic'), lang = $('as-lang'), rec = null, listening = false;
    btn.hidden = false; lang.hidden = false;
    btn.addEventListener('click', function () {
      if (listening) { rec.stop(); return; }
      rec = new SR(); rec.continuous = true; rec.interimResults = true; rec.lang = lang.value;
      rec.onresult = function (e) {
        var t = '';
        for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript + ' ';
        input.value = t.replace(/\s+$/, '') + (e.results[e.results.length - 1].isFinal ? ' ' : '');
        onInput();
      };
      rec.onend = function () { listening = false; btn.textContent = '🎤 Speak'; sync(completedWords(input.value, true), true); };
      rec.onerror = function (e) { showStatus('Voice input stopped: ' + (e.error || 'error') + '.'); };
      resetUI(); input.value = ''; listening = true; btn.textContent = '■ Stop'; rec.start();
    });
  }

  /* ---------------------------------------------------------------- wiring */
  function init() {
    if (!input) return;
    buildSlots(); renderFilters({}, 0);
    var ex = $('as-examples');
    EXAMPLES.forEach(function (e) {
      var b = el('button', 'chip', e.label); b.type = 'button';
      b.addEventListener('click', function () { play(e.text); });
      ex.appendChild(b);
    });
    input.addEventListener('input', onInput);
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); sync(completedWords(input.value, true), true); }
    });
    $('as-reset').addEventListener('click', function () {
      if (state.playing) return;
      input.value = ''; state.sid = null; chain = chain.then(function () { resetUI(); }); input.focus();
    });
    setupVoice();
    fetch('/api/assistant/health', { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error();
    }).catch(function () { showStatus('The assistant is offline. Start the StyleFit app and its Python bridge, then refresh this page.'); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
}());

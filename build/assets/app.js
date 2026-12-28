// tvlogos.austheim.app front end: search, copy buttons, preview background,
// per-page filter, analytics events and the EU consent banner. No libraries.
(function () {
  'use strict';
  var SITE = location.origin;
  var body = document.body;
  var isHome = location.pathname === '/' || location.pathname === '/index.html';
  if (isHome) body.classList.add('is-home');

  function track(name, params) { if (window.gtag) window.gtag('event', name, params || {}); }

  // ------------------------------------------------------------- toast + copy
  var toastEl = document.querySelector('.toast'), toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 1800);
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (ok, fail) {
      var t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { document.execCommand('copy') ? ok() : fail(); } catch (e) { fail(e); }
      t.remove();
    });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-copy]');
    if (b) {
      e.preventDefault();
      copyText(b.dataset.copy).then(function () {
        toast('Link copied');
        var old = b.textContent; b.textContent = 'Copied'; b.classList.add('ok');
        setTimeout(function () { b.textContent = old; b.classList.remove('ok'); }, 1500);
        track('copy_logo_url', { logo_name: b.dataset.name, logo_country: b.dataset.folder });
      }, function () { toast('Copy failed – select the link and copy it manually'); });
      return;
    }
    var d = e.target.closest('[data-download]');
    if (d) track('file_download', { file_name: d.getAttribute('href').split('/').pop(), link_url: d.href, logo_name: d.dataset.name, logo_country: d.dataset.folder });
    var r = e.target.closest('#results .card a');
    if (r) track('select_content', { content_type: 'logo', item_id: r.getAttribute('href') });
    if (e.target.closest('[data-consent-open]')) showConsent(true);
  });

  // thumbnails that 404 fall back to the full image, then show as broken
  document.addEventListener('error', function (e) {
    var img = e.target;
    if (img.tagName !== 'IMG' || !img.closest('.card')) return;
    var full = img.dataset.full;
    if (!full) {
      var a = img.closest('.card').querySelector('[data-copy]');
      full = a ? a.dataset.copy.replace(SITE, '') : '';
    }
    if (full && !img.dataset.tried) { img.dataset.tried = '1'; img.src = full; }
    else img.closest('.card').classList.add('broken');
  }, true);

  // ------------------------------------------------------------- logo page background toggle
  var preview = document.querySelector('[data-preview]');
  if (preview) {
    document.querySelectorAll('[data-bg]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        preview.className = 'preview ' + btn.dataset.bg;
        document.querySelectorAll('[data-bg]').forEach(function (x) { x.setAttribute('aria-pressed', x === btn ? 'true' : 'false'); });
      });
    });
    var u = document.getElementById('u');
    if (u) u.addEventListener('focus', function () { u.select(); });
  }

  // ------------------------------------------------------------- search core
  var ALIASES = { natgeo: 'national geographic', 'nat geo': 'national geographic', 'cnn int': 'cnn international', 'bbc 1': 'bbc one', 'bbc 2': 'bbc two', 'bbc 3': 'bbc three', 'bbc 4': 'bbc four', 'sky sport': 'sky sports' };
  function norm(s) {
    return String(s || '').toLowerCase()
      .replace(/æ/g, 'ae').replace(/ø/g, 'o').replace(/ß/g, 'ss')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/\.(png|jpe?g|webp|svg|gif)$/, '')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }
  function lev(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev = [], i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      var cur = [i], rowMin = i;
      for (j = 1; j <= b.length; j++) {
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        cur[j] = v; if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  function scoreTokens(w, toks, joined) {
    if (toks.indexOf(w) !== -1) return 100;
    for (var i = 0; i < toks.length; i++) if (toks[i].lastIndexOf(w, 0) === 0) return 85;
    if (w.length >= 2 && joined.indexOf(w) !== -1) return 65;
    if (w.length >= 4) {
      var max = w.length >= 8 ? 2 : 1;
      for (i = 0; i < toks.length; i++) {
        if (lev(w, toks[i], max) <= max) return 45;
        if (toks[i].length > w.length && lev(w, toks[i].slice(0, w.length), max) <= max) return 40;
      }
    }
    return 0;
  }

  var index = null, loading = null;
  function loadIndex() {
    if (index) return Promise.resolve(index);
    if (loading) return loading;
    loading = fetch(body.dataset.search).then(function (r) { return r.json(); }).then(function (d) {
      var folders = d.f.map(function (f) {
        var t = norm(f[0].replace(/\//g, ' ') + ' ' + f[1] + ' ' + (f[2] || '')).split(' ');
        return { path: f[0], name: f[1], t: t, c: t.join('') };
      });
      index = d.l.map(function (x) {
        var k = norm(x[0] + ' ' + x[2]);
        var t = k.split(' ').filter(Boolean);
        var kw = x[5] ? norm(x[5]).split(' ') : null;
        return { name: x[0], f: folders[x[1]], file: x[2], slug: x[3], thumb: x[4], k: norm(x[0]), t: t, c: t.join(''), kw: kw && { t: kw, c: kw.join('') } };
      });
      return index;
    });
    return loading;
  }
  function search(q) {
    q = norm(q);
    if (ALIASES[q]) q = ALIASES[q];
    var words = q.split(' ').filter(Boolean);
    if (!words.length) return [];
    var out = [];
    for (var i = 0; i < index.length; i++) {
      var L = index[i], total = 0, nameHits = 0, ok = true;
      for (var j = 0; j < words.length; j++) {
        var s = scoreTokens(words[j], L.t, L.c);
        if (s) { nameHits++; total += s; continue; }
        s = scoreTokens(words[j], L.f.t, L.f.c);
        if (s >= 85) { total += 30; continue; }
        if (L.kw && scoreTokens(words[j], L.kw.t, L.kw.c) >= 85) { total += 30; continue; }
        ok = false; break;
      }
      if (!ok || !nameHits) continue;
      var score = total / words.length;
      if (L.k.lastIndexOf(q, 0) === 0) score += 15;
      if (L.k === q) score += 30;
      score -= L.k.length * 0.05;
      out.push({ L: L, s: score });
    }
    out.sort(function (a, b) { return b.s - a.s || a.L.name.localeCompare(b.L.name); });
    return out.map(function (x) { return x.L; });
  }

  function enc(p) { return p.split('/').map(encodeURIComponent).join('/'); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function cardHtml(L) {
    var stem = L.file.replace(/\.[^.]+$/, '');
    var full = '/countries/' + L.f.path + '/' + L.file;
    var src = L.thumb ? '/thumbs/' + L.f.path + '/' + stem + '.webp' : full;
    return '<li class="card"><a href="/logo/' + enc(L.f.path) + '/' + encodeURIComponent(L.slug) + '/"><span class="tile"><img src="' + esc(enc(src)) + '" data-full="' + esc(enc(full)) + '" alt="' + esc(L.name) + ' logo" loading="lazy" decoding="async" width="120" height="72"></span><span class="nm">' + esc(L.name) + '</span><span class="sub">' + esc(L.f.name) + '</span></a>' +
      '<button type="button" class="cp" data-copy="' + esc(SITE + enc(full)) + '" data-name="' + esc(L.name) + '" data-folder="' + esc(L.f.path) + '">Copy URL</button></li>';
  }

  // ------------------------------------------------------------- home page live search
  var qInput = document.getElementById('q');
  if (qInput) {
    var box = document.getElementById('results'), grid = box.querySelector('.grid'), countEl = box.querySelector('.count'),
      moreBtn = box.querySelector('.more'), noneEl = box.querySelector('.none'), dirEl = document.getElementById('countries');
    var PAGE = 120, current = [], shown = 0, timer, lastTracked = '';
    var render = function () {
      var q = qInput.value.trim();
      if (!q) { box.hidden = true; dirEl.hidden = false; return; }
      loadIndex().then(function () {
        if (qInput.value.trim() !== q) return;
        current = search(q); shown = 0; grid.innerHTML = '';
        box.hidden = false; dirEl.hidden = true;
        countEl.textContent = current.length ? current.length.toLocaleString('en') + (current.length === 1 ? ' logo' : ' logos') : '';
        noneEl.hidden = current.length > 0;
        more();
      });
    };
    var more = function () {
      grid.insertAdjacentHTML('beforeend', current.slice(shown, shown + PAGE).map(cardHtml).join(''));
      shown = Math.min(current.length, shown + PAGE);
      moreBtn.hidden = shown >= current.length;
    };
    var commit = function () {
      var q = qInput.value.trim();
      var url = q ? '/?q=' + encodeURIComponent(q) : '/';
      if (location.pathname + location.search !== url) history.replaceState(null, '', url);
      if (q.length >= 2 && q !== lastTracked) { lastTracked = q; track('search', { search_term: q, results: current.length }); }
    };
    qInput.addEventListener('input', function () {
      clearTimeout(timer);
      render();
      timer = setTimeout(commit, 1200);
    });
    qInput.form.addEventListener('submit', function (e) { e.preventDefault(); clearTimeout(timer); commit(); });
    moreBtn.addEventListener('click', more);
    qInput.addEventListener('focus', loadIndex, { once: true });
    var start = new URLSearchParams(location.search).get('q');
    if (start) { qInput.value = start; lastTracked = start.trim(); render(); }
    else if (window.matchMedia('(min-width: 721px)').matches) qInput.focus();
  }

  // ------------------------------------------------------------- filter on country pages
  var filter = document.querySelector('[data-filter]');
  if (filter) {
    var cards = Array.prototype.slice.call(document.querySelectorAll('[data-filterable] .card'));
    var keys = cards.map(function (c) { return norm(c.querySelector('.nm').textContent); });
    filter.addEventListener('input', function () {
      var w = norm(filter.value).split(' ').filter(Boolean);
      cards.forEach(function (c, i) {
        c.hidden = !w.every(function (x) { return keys[i].indexOf(x) !== -1 || keys[i].replace(/ /g, '').indexOf(x) !== -1; });
      });
    });
  }


  // ------------------------------------------------------------- submit form
  var sf = document.querySelector('[data-submit]');
  if (sf) {
    var msg = sf.querySelector('.s-msg'), fileIn = sf.querySelector('input[type=file]'), pv = sf.querySelector('.s-preview');
    var say = function (t, ok) { msg.textContent = t; msg.className = 's-msg ' + (ok ? 'ok' : 'bad'); };
    fileIn.addEventListener('change', function () {
      var f = fileIn.files[0];
      if (!f) { pv.hidden = true; return; }
      pv.querySelector('img').src = URL.createObjectURL(f); pv.hidden = false;
      if (f.size > 2 * 1024 * 1024) say('That file is larger than 2 MB.', false); else msg.textContent = '';
    });
    sf.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!sf.elements.name.value.trim()) return say('Enter the channel name.', false);
      if (!sf.elements.folder.value) return say('Choose a country.', false);
      if (!fileIn.files[0]) return say('Choose a PNG file.', false);
      var btn = sf.querySelector('button[type=submit]');
      btn.disabled = true; say('Sending…', true);
      fetch('/api/submit', { method: 'POST', body: new FormData(sf) })
        .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
        .then(function (x) {
          if (x.ok) {
            say('Thanks! Your logo is waiting for review.', true);
            track('submit_logo', { logo_country: sf.elements.folder.value });
            sf.reset(); pv.hidden = true;
          } else say(x.d.error || 'Something went wrong. Please try again.', false);
        }, function () { say('Could not reach the server. Please try again.', false); })
        .then(function () { btn.disabled = false; if (window.turnstile) window.turnstile.reset(); });
    });
  }

  // ------------------------------------------------------------- "/" jumps to search
  document.addEventListener('keydown', function (e) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target;
    if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
    var s = document.getElementById('q') || document.querySelector('.top-search input');
    if (s) { e.preventDefault(); s.focus(); s.select(); }
  });

  // ------------------------------------------------------------- consent (EU/EEA/UK/CH visitors)
  var KEY = 'tvl-consent';
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function inEurope() {
    try {
      var tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      return /^Europe\//.test(tz) || /^Atlantic\/(Reykjavik|Canary|Madeira|Azores|Faroe)$/.test(tz);
    } catch (e) { return false; }
  }
  var banner = null;
  function showConsent(force) {
    if (banner || (!force && (stored() || !inEurope()))) return;
    banner = document.createElement('div');
    banner.className = 'consent';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-label', 'Cookie choice');
    banner.innerHTML = '<p>We use Google Analytics to count visits and see which logos people look for. No advertising cookies. <a href="/privacy/">Details</a></p>' +
      '<div class="row"><button type="button" class="btn btn-alt" data-c="no">Decline</button><button type="button" class="btn" data-c="yes">Allow</button></div>';
    banner.addEventListener('click', function (e) {
      var b = e.target.closest('[data-c]');
      if (!b) return;
      try { localStorage.setItem(KEY, b.dataset.c); } catch (x) { /* private mode */ }
      if (window.gtag) window.gtag('consent', 'update', { analytics_storage: b.dataset.c === 'yes' ? 'granted' : 'denied' });
      banner.remove(); banner = null;
    });
    document.body.appendChild(banner);
  }
  showConsent(false);
})();

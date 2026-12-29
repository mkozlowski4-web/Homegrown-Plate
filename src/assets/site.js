/* Homegrown Plate: small progressive enhancements.
   Every page works without this file; it adds filters, month highlighting
   and forwards old #/ links to the new URLs. */
(function () {
  'use strict';

  /* ---- Forward old hash URLs (e.g. /#/plants/tomato) to real pages ---- */
  var ALIASES = { 'recipes/potato-leek-pan': 'recipes/crispy-potato-hash' };
  var hash = location.hash;
  if (hash === '#/') { location.replace('/'); return; }
  var m = hash.match(/^#\/(sizes|plants|calendar|howto|harvest|recipes)(?:\/([a-z0-9-]+))?\/?$/);
  if (m) {
    var target = m[1] + (m[2] ? '/' + m[2] : '');
    target = ALIASES[target] || target;
    location.replace('/' + target + '/');
    return;
  }

  function $(sel) { return document.querySelector(sel); }
  function $$(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }


  /* ---- Regional timings: shift the default (central England) dates for the visitor's area ---- */
  var mk = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var Region = (function () {
    var KEY_R = 'hp-region';
    var cur = null, listeners = [], zonesPromise = null;
    try {
      var v = JSON.parse(localStorage.getItem(KEY_R) || 'null');
      if (v && typeof v.off === 'number' && v.off >= -3 && v.off <= 4 && typeof v.name === 'string') cur = v;
    } catch (e) { cur = null; }

    function slotsOf(bits) { var s = [], k; for (k = 0; k < 24; k++) s.push(bits.charAt(k >> 1) === '1' ? 1 : 0); return s; }
    /* Runs of 1s around the 24 half-month slots, with unwrapped (possibly > 23) start and end positions. */
    function runsOf(s) {
      var z = s.indexOf(0), runs = [], run = null, k, idx;
      if (z < 0) return null;
      for (k = 1; k <= 24; k++) {
        idx = (z + k) % 24;
        if (s[idx]) { if (!run) { run = { s: z + k, e: z + k }; runs.push(run); } else run.e = z + k; } else run = null;
      }
      return runs;
    }
    /* kind is 'i' (sow indoors), 'o' (sow or plant outside) or 'h' (harvest). Returns 24 half-month slots. */
    function shifted(bits, kind, off) {
      var s = slotsOf(bits), out = [], k;
      if (kind === 'h') off = (off < 0 ? -1 : 1) * Math.ceil(Math.abs(off) / 2) * (off ? 1 : 0); /* summer harvests vary less than frost dates */
      var runs = off ? runsOf(s) : null;
      if (!runs || !runs.length) return s;
      for (k = 0; k < 24; k++) out.push(0);
      runs.forEach(function (r) {
        var sm = Math.floor((r.s % 24) / 2), em = Math.floor((r.e % 24) / 2);
        var ds = kind === 'h' ? (sm <= 8 ? off : 0) : (sm <= 6 ? off : -off);
        var de = em <= 4 ? off : (em <= 7 ? 0 : -off);
        var ns = r.s + ds, ne = r.e + de, p, mid;
        if (ne < ns) { mid = Math.round((ns + ne) / 2); ns = mid; ne = mid + 1; }
        if (ne - ns + 1 < Math.min(r.e - r.s + 1, 4)) ne = ns + Math.min(r.e - r.s + 1, 4) - 1; /* keep a usable window */
        if (ne - ns >= 23) { for (p = 0; p < 24; p++) out[p] = 1; return; }
        for (p = ns; p <= ne; p++) out[((p % 24) + 24) % 24] = 1;
      });
      return out;
    }
    /* 0 = none, 1 = first half, 2 = second half, 3 = whole month */
    function monthState(s, m) { return s[m * 2] + s[m * 2 + 1] * 2; }
    function monthBits(s) { var b = '', m; for (m = 0; m < 12; m++) b += monthState(s, m) ? '1' : '0'; return b; }
    function describe(s) {
      var runs = runsOf(s);
      if (!runs) return 'All year';
      if (!runs.length) return '';
      runs.sort(function (a, b) { return (a.s % 24) - (b.s % 24); });
      return runs.map(function (r) {
        var sm = Math.floor((r.s % 24) / 2), em = Math.floor((r.e % 24) / 2);
        if (sm === em && r.e - r.s < 2) return (r.s % 2 ? 'late ' : 'early ') + MON[sm];
        var a = (r.s % 2 ? 'mid ' : '') + MON[sm], b = (r.e % 2 === 0 ? 'mid ' : '') + MON[em];
        return a === b ? a : a + '–' + b;
      }).join(', ');
    }
    function loadZones(url) {
      if (!zonesPromise) zonesPromise = fetch(url).then(function (r) { return r.json(); });
      return zonesPromise;
    }
    function set(r) {
      cur = r;
      try { if (r) localStorage.setItem(KEY_R, JSON.stringify(r)); else localStorage.removeItem(KEY_R); } catch (e) { /* storage unavailable */ }
      listeners.forEach(function (fn) { fn(); });
    }
    return {
      off: function () { return cur ? cur.off : 0; },
      current: function () { return cur; },
      set: set, shifted: shifted, monthState: monthState, monthBits: monthBits, describe: describe, loadZones: loadZones,
      onChange: function (fn) { listeners.push(fn); },
    };
  })();

  /* The "Your location" bar */
  var regionBars = $$('[data-region-bar]');
  regionBars.forEach(function (bar) {
    bar.hidden = false;
    var txt = bar.querySelector('[data-region-text]'), clear = bar.querySelector('[data-region-clear]');
    var form = bar.querySelector('[data-region-form]'), pc = bar.querySelector('[data-region-pc]');
    var msg = bar.querySelector('[data-region-msg]'), sel = bar.querySelector('[data-region-zone]');
    var manual = bar.querySelector('.region-manual'), more = bar.querySelector('[data-region-more]');
    var origMsg = msg.textContent;
    var refresh = function () {
      var r = Region.current();
      if (!r) { txt.textContent = 'Showing typical dates for central England.'; clear.hidden = true; sel.value = ''; return; }
      var weeks = Math.abs(r.off) * 2;
      txt.textContent = r.off === 0
        ? 'Dates for ' + r.name + (r.pc ? ' (postcode area ' + r.pc + ')' : '') + ', the same as the site default.'
        : 'Adjusted for ' + r.name + (r.pc ? ' (postcode area ' + r.pc + ')' : '') + ': about ' + weeks + ' weeks ' + (r.off < 0 ? 'earlier' : 'later') + ' than central England.';
      clear.hidden = false; sel.value = r.z || '';
    };
    Region.onChange(refresh);
    refresh();
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var v = pc.value.toUpperCase().replace(/[^A-Z0-9]/g, ''), m = v.match(/^([A-Z]{1,2})[0-9]/);
      if (!m) { msg.textContent = 'Please enter your postcode, for example EX4 or SW1A 1AA.'; return; }
      msg.textContent = 'Looking up your area…';
      Region.loadZones(bar.getAttribute('data-zones')).then(function (d) {
        var zid = d.areas[m[1]], zone = null;
        d.zones.forEach(function (z) { if (z.id === zid) zone = z; });
        if (!zone) { msg.textContent = 'Sorry, we do not recognise that postcode area. Please choose your region instead.'; more.open = true; return; }
        msg.textContent = origMsg; pc.value = '';
        more.open = false;
        Region.set({ z: zone.id, off: zone.off, name: zone.name, pc: m[1] });
      }).catch(function () { msg.textContent = 'Sorry, the lookup did not load. Please choose your region instead.'; more.open = true; });
    });
    sel.addEventListener('change', function () {
      var o = sel.options[sel.selectedIndex];
      more.open = false;
      if (!o.value) { Region.set(null); return; }
      Region.set({ z: o.value, off: Number(o.getAttribute('data-off')), name: o.textContent.trim(), pc: '' });
    });
    clear.addEventListener('click', function () { msg.textContent = origMsg; Region.set(null); });
  });

  window.hpRegion = Region; /* for year-plan.js */

  /* ---- Header: "your area and garden" badge and panel, shared by every page ---- */
  var Size = {
    get: function () { try { return localStorage.getItem('hp-size') || ''; } catch (e) { return ''; } },
    set: function (v) {
      try { if (v) localStorage.setItem('hp-size', v); else localStorage.removeItem('hp-size'); } catch (e) { /* storage unavailable */ }
      document.dispatchEvent(new CustomEvent('hp-size', { detail: v }));
    },
  };
  var prefsBtn = $('#prefsBtn'), prefsPanel = $('#prefsPanel');
  if (prefsBtn && prefsPanel) {
    var pZone = $('[data-prefs-zone]'), pSize = $('[data-prefs-size]'), pLabel = $('[data-prefs-label]'), pDot = prefsBtn.querySelector('.prefs-dot');
    var pForm = $('[data-prefs-pc]'), pPc = $('#prefsPc'), pMsg = $('[data-prefs-msg]'), pMsgOrig = pMsg.textContent;
    var zoneShort = function (z) { var o = z && pZone.querySelector('option[value="' + z + '"]'); return o ? o.getAttribute('data-short') : ''; };
    var paintPrefs = function () {
      var r = Region.current(), sz = Size.get(), so = sz && pSize.querySelector('option[value="' + sz + '"]');
      pZone.value = r && r.z ? r.z : ''; pSize.value = so ? sz : '';
      var parts = [r ? (zoneShort(r.z) || r.name) : '', so ? so.textContent : ''].filter(Boolean);
      pLabel.textContent = parts.length ? parts.join(' · ') : 'Set your area';
      prefsBtn.setAttribute('aria-label', parts.length ? 'Your area and garden: ' + parts.join(', ') + '. Change' : 'Set your area and garden size');
      pDot.hidden = !parts.length;
    };
    var openPrefs = function (open) {
      prefsPanel.hidden = !open; prefsBtn.setAttribute('aria-expanded', String(open));
      if (open) { paintPrefs(); pZone.focus(); } else { pMsg.textContent = pMsgOrig; }
    };
    window.hpOpenPrefs = function () { openPrefs(true); window.scrollTo({ top: 0 }); };
    prefsBtn.hidden = false;
    prefsBtn.addEventListener('click', function () { openPrefs(prefsPanel.hidden); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !prefsPanel.hidden) { openPrefs(false); prefsBtn.focus(); } });
    document.addEventListener('click', function (e) { if (!prefsPanel.hidden && !prefsPanel.contains(e.target) && !prefsBtn.contains(e.target) && !(e.target.closest && e.target.closest('[data-open-prefs]'))) openPrefs(false); });
    $('[data-prefs-done]').addEventListener('click', function () { openPrefs(false); prefsBtn.focus(); });
    $('[data-prefs-clear]').addEventListener('click', function () { Region.set(null); Size.set(''); paintPrefs(); });
    pZone.addEventListener('change', function () {
      var o = pZone.options[pZone.selectedIndex];
      if (!o.value) Region.set(null); else Region.set({ z: o.value, off: Number(o.getAttribute('data-off')), name: o.textContent.trim(), pc: '' });
    });
    pSize.addEventListener('change', function () { Size.set(pSize.value); });
    pForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var v = pPc.value.toUpperCase().replace(/[^A-Z0-9]/g, ''), m = v.match(/^([A-Z]{1,2})[0-9]/);
      if (!m) { pMsg.textContent = 'Please enter your postcode, for example BA20 or SW1A 1AA.'; return; }
      pMsg.textContent = 'Looking up your area…';
      Region.loadZones(document.body.getAttribute('data-zones')).then(function (d) {
        var zid = d.areas[m[1]], zone = null; d.zones.forEach(function (z) { if (z.id === zid) zone = z; });
        if (!zone) { pMsg.textContent = 'Sorry, we do not recognise that postcode area. Please choose your region instead.'; return; }
        pPc.value = ''; Region.set({ z: zone.id, off: zone.off, name: zone.name, pc: m[1] });
        pMsg.textContent = 'Set to ' + zone.name + '.';
      }).catch(function () { pMsg.textContent = 'Sorry, the lookup did not load. Please choose your region instead.'; });
    });
    Region.onChange(paintPrefs);
    document.addEventListener('hp-size', paintPrefs);
    paintPrefs();
    /* The per-page "Dates for your area" boxes become one line that opens this panel */
    regionBars.forEach(function (bar) {
      var more = bar.querySelector('[data-region-more]'); if (more) more.hidden = true;
      var st = bar.querySelector('.region-status'); if (!st) return;
      var ch = mk('button', 'link-btn region-change', 'Change'); ch.type = 'button'; ch.setAttribute('data-open-prefs', '');
      ch.addEventListener('click', function () { window.hpOpenPrefs(); });
      st.appendChild(document.createTextNode(' ')); st.appendChild(ch);
    });
  }

  /* Plant page: month bars and the "Sow" and "Harvest" rows */
  var mbar = $('.mbar[data-i]');
  if (mbar) {
    var rowLabels = { i: 'Sow or start indoors', o: 'Sow or plant outside', h: 'Harvest months' };
    var factCells = {};
    $$('.info-row > div').forEach(function (d) {
      Object.keys(rowLabels).forEach(function (k) { if (d.textContent === rowLabels[k] && d.nextElementSibling) factCells[k] = d.nextElementSibling; });
    });
    Object.keys(factCells).forEach(function (k) { factCells[k].setAttribute('data-orig', factCells[k].textContent); });
    var paintPlant = function () {
      var off = Region.off();
      $$('.mbar .mrow[data-row]').forEach(function (row) {
        var k = row.getAttribute('data-row'), s = Region.shifted(mbar.getAttribute('data-' + k), k, off);
        Array.prototype.slice.call(row.querySelectorAll('.mcells i')).forEach(function (c, m) {
          var st = Region.monthState(s, m);
          c.className = (c.className.indexOf('now') > -1 ? 'now ' : '') + (st ? 'on' : '') + (st === 1 ? ' h1' : st === 2 ? ' h2' : '');
        });
        var sr = row.querySelector('.sr-only'); if (sr) sr.textContent = Region.describe(s);
        if (factCells[k]) factCells[k].textContent = off ? Region.describe(s) : factCells[k].getAttribute('data-orig');
      });
    };
    var typeRows = $$('.mtype[data-ti]');
    var paintTypes = function () {
      var off = Region.off();
      typeRows.forEach(function (row) {
        var si = Region.shifted(row.getAttribute('data-ti'), 'i', off), so = Region.shifted(row.getAttribute('data-to'), 'o', off), sh = Region.shifted(row.getAttribute('data-th'), 'h', off);
        Array.prototype.slice.call(row.querySelectorAll('.mcells i')).forEach(function (c, m) {
          var sow = Region.monthState(si, m) || Region.monthState(so, m), har = Region.monthState(sh, m);
          c.className = (c.className.indexOf('now') > -1 ? 'now ' : '') + (sow ? 's' : '') + (har ? ' h' : '');
        });
      });
    };
    Region.onChange(paintPlant); Region.onChange(paintTypes);
    if (Region.off()) paintTypes();
    if (Region.off()) paintPlant();
  }


  /* Plant page: "Care through the year" months */
  var careItems = $$('.care-ul li[data-bits]');
  if (careItems.length) {
    careItems.forEach(function (li) { var w = li.querySelector('.care-when'); if (w) w.setAttribute('data-orig', w.textContent); });
    var paintCare = function () {
      var off = Region.off();
      careItems.forEach(function (li) {
        var w = li.querySelector('.care-when'); if (!w) return;
        w.textContent = off ? Region.describe(Region.shifted(li.getAttribute('data-bits'), 'o', off)) : w.getAttribute('data-orig');
      });
    };
    Region.onChange(paintCare);
    if (Region.off()) paintCare();
  }

  /* Planting calendar */
  var calRows = $$('[data-calrow]');
  if (calRows.length) {
    var barHtml = function (cls, label, st) { return '<span class="bar ' + cls + (st === 1 ? ' h1' : st === 2 ? ' h2' : '') + '"></span><span class="sr-only">' + label + (st === 1 ? ' (first half)' : st === 2 ? ' (second half)' : '') + '</span>'; };
    var paintCal = function () {
      var off = Region.off();
      calRows.forEach(function (tr) {
        var si = Region.shifted(tr.getAttribute('data-i'), 'i', off), so = Region.shifted(tr.getAttribute('data-o'), 'o', off), sh = Region.shifted(tr.getAttribute('data-h'), 'h', off);
        Array.prototype.slice.call(tr.querySelectorAll('td')).forEach(function (td, m) {
          var a = Region.monthState(si, m), b = Region.monthState(so, m), c = Region.monthState(sh, m);
          td.innerHTML = (a ? barHtml('ind', 'Sow indoors', a) : '') + (b ? barHtml('out', 'Sow or plant outside', b) : '') + (c ? barHtml('har', 'Harvest', c) : '');
        });
      });
    };
    Region.onChange(paintCal);
    if (Region.off()) paintCal();
  }

  /* Home page: the "Your month" flow (plant now, cook, keep), set by garden size and region */
  var flow = $('[data-month-flow]');
  if (flow) {
    var panels = $$('[data-month-panel]'), shown = new Date().getMonth();
    /* Garden size and region come from the header's "Your area" panel */
    var sizeSel = $('[data-prefs-size]'), forTxt = $('[data-mf-for]'), monthTxt = $('[data-mf-month]');
    var size = Size.get() || 'small';
    var gLoad = null, origSow = {};
    panels.forEach(function (p) { var l = p.querySelector('[data-mf-sow]'); if (l) origSow[p.getAttribute('data-month-panel')] = l.innerHTML; });
    var MAX = 4;
    var fitSize = function (li) { var s = (li.getAttribute('data-sizes') || '').split(' '); return !size || s.indexOf(size) > -1; };
    var trim = function (panel) {
      var list = panel.querySelector('[data-mf-sow]'); if (!list) return;
      var kids = document.documentElement.hasAttribute('data-kids'), n = 0;
      Array.prototype.slice.call(list.children).forEach(function (li) {
        var ok = fitSize(li) && !(kids && li.classList.contains('kid-hide'));
        li.hidden = !ok || n >= MAX; if (ok) n++;
      });
      var c = panel.querySelector('[data-mf-count]'); if (c) c.textContent = n;
      var e = panel.querySelector('[data-mf-empty]'); if (e) e.hidden = n > 0;
    };
    var paintSow = function (panel) {
      var m = Number(panel.getAttribute('data-month-panel')), list = panel.querySelector('[data-mf-sow]'), off = Region.off();
      if (!list) return;
      if (!off) { list.innerHTML = origSow[m]; trim(panel); return; }
      if (!gLoad) gLoad = fetch(flow.getAttribute('data-garden')).then(function (r) { return r.json(); });
      gLoad.then(function (d) {
        if (Region.off() !== off) return;
        var order = {}; Array.prototype.slice.call(new DOMParser().parseFromString('<ul>' + origSow[m] + '</ul>', 'text/html').querySelectorAll('a')).forEach(function (a, k) { order[a.getAttribute('href')] = k; });
        var live = function (bits, k) { return Region.monthState(Region.shifted(bits, k, off), m) > 0; };
        var sow = d.plants.filter(function (p) { return !p.v && ['i', 'o'].some(function (k) { return live(p[k], k); }); });
        sow.sort(function (a, b) { var x = order['/plants/' + a.id + '/'], y = order['/plants/' + b.id + '/']; return (x == null ? 999 : x) - (y == null ? 999 : y) || a.n.localeCompare(b.n, 'en-GB'); });
        list.textContent = '';
        sow.forEach(function (p) {
          var li = mk('li', 'mf-li' + (p.k ? ' kid-hide' : '')); li.setAttribute('data-sizes', (p.s || []).join(' '));
          var on = (p.t || []).filter(function (t) { return live(t.i, 'i') || live(t.o, 'o'); });
          if (on.length === (p.t || []).length) on = [];
          var a = mk('a', 'mf-item'); a.href = '/plants/' + p.id + '/' + (on.length ? '#type-' + on[0].s : '');
          var img = mk('img', 'pimg small'); img.src = p.img; img.alt = ''; img.width = 72; img.height = 72; img.loading = 'lazy';
          var t = mk('span'); t.appendChild(mk('strong', null, p.n));
          var outNow = on.length ? on.some(function (x) { return live(x.o, 'o'); }) : live(p.o, 'o');
          var lbl = on.map(function (x) { return x.n.charAt(0).toLowerCase() + x.n.slice(1); }).join(', ');
          t.appendChild(mk('span', null, on.length ? lbl.charAt(0).toUpperCase() + lbl.slice(1) + ' \u00b7 ' + (outNow ? 'plant outside' : 'sow indoors') : (outNow ? 'Sow or plant outside' : 'Sow indoors')));
          a.appendChild(img); a.appendChild(t); li.appendChild(a); list.appendChild(li);
        });
        trim(panel);
      }).catch(function () { list.innerHTML = origSow[m]; trim(panel); });
    };
    var paintFor = function () {
      if (!forTxt) return;
      var r = Region.current(), o = sizeSel && size ? sizeSel.querySelector('option[value="' + size + '"]') : null, sz = o ? o.textContent.trim().toLowerCase() : '';
      var where = r ? 'dates adjusted for ' + r.name : 'typical dates for central England';
      forTxt.textContent = 'For ' + (sz ? (/^[aeiou]/.test(sz) ? 'an ' : 'a ') + sz : 'any garden') + ', with ' + where;
    };
    var show = function (m) {
      shown = (m + 12) % 12;
      panels.forEach(function (p) { p.hidden = Number(p.getAttribute('data-month-panel')) !== shown; });
      var cur = panels.filter(function (p) { return !p.hidden; })[0];
      if (monthTxt && cur) monthTxt.textContent = cur.getAttribute('data-month-label');
      if (cur) paintSow(cur);
    };
    var prev = $('[data-mf-prev]'), next = $('[data-mf-next]');
    if (prev && next) {
      prev.hidden = next.hidden = false;
      prev.addEventListener('click', function () { show(shown - 1); });
      next.addEventListener('click', function () { show(shown + 1); });
    }
    document.addEventListener('hp-size', function (e) {
      size = e.detail || 'small';
      paintFor(); panels.forEach(trim);
    });
    $$('.mf-change').forEach(function (b) { b.addEventListener('click', function () { if (window.hpOpenPrefs) window.hpOpenPrefs(); }); });
    Region.onChange(function () { paintFor(); show(shown); });
    document.addEventListener('hp-kids', function () { panels.forEach(trim); });
    paintFor(); show(shown);

    /* Phones and small tablets: Plant, Cook and Keep are tabs, one shown at a time; wide screens show all three */
    var tabs = $$('[data-mf-tab]');
    $$('.month-panel [data-mf-col]').forEach(function (d) {
      d.open = true;
      d.querySelector('summary').addEventListener('click', function (ev) { ev.preventDefault(); });
    });
    var pickTab = function (k, focus) {
      flow.setAttribute('data-tab', String(k));
      tabs.forEach(function (t, i) { t.setAttribute('aria-selected', String(i === k)); t.tabIndex = i === k ? 0 : -1; if (i === k && focus) t.focus(); });
    };
    tabs.forEach(function (t, i) {
      t.addEventListener('click', function () { pickTab(i); });
      t.addEventListener('keydown', function (ev) {
        if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') { ev.preventDefault(); pickTab((i + (ev.key === 'ArrowRight' ? 1 : 2)) % 3, true); }
      });
    });
    pickTab(0);
  }


  /* ---- Kids mode ---- */
  var kidsToggles = $$('[data-kids-toggle]');
  $$('[data-kids-toggle]').forEach(function (b) { b.hidden = false; });
  var paintKids = function () {
    var on = document.documentElement.hasAttribute('data-kids');
    kidsToggles.forEach(function (t) {
      t.setAttribute(t.getAttribute('role') === 'switch' ? 'aria-checked' : 'aria-pressed', String(on));
      var lab = t.querySelector('.kids-switch-label'); if (lab) lab.textContent = 'Kids mode';
    });
  };
  kidsToggles.forEach(function (t) {
    t.addEventListener('click', function () {
      var on = !document.documentElement.hasAttribute('data-kids');
      if (on) document.documentElement.setAttribute('data-kids', '1'); else document.documentElement.removeAttribute('data-kids');
      try { localStorage.setItem('hp-kids', on ? '1' : '0'); } catch (e) { /* storage unavailable */ }
      paintKids(); document.dispatchEvent(new Event('hp-kids'));
    });
  });
  paintKids();

  /* ---- Mobile menu ---- */
  var navToggle = $('#navToggle'), siteNav = $('#siteNav');
  if (navToggle && siteNav) {
    document.documentElement.classList.add('js-nav');
    navToggle.hidden = false;
    var setNav = function (open) { siteNav.classList.toggle('open', open); navToggle.setAttribute('aria-expanded', String(open)); };
    navToggle.addEventListener('click', function () { setNav(navToggle.getAttribute('aria-expanded') !== 'true'); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setNav(false); });
    document.addEventListener('click', function (e) { if (!siteNav.contains(e.target) && !navToggle.contains(e.target)) setNav(false); });
  }

  /* ---- Plant guide: sunlight and garden-size buttons, plus name search ---- */
  var plantFilters = $('#plantFilters');
  if (plantFilters) {
    plantFilters.hidden = false;
    var chips = $$('#plantFilters [data-filter]');
    var search = $('#plantSearch');
    var plantCards = $$('[data-plant]');
    var plantCount = $('#plantCount');
    var plantEmpty = $('#plantEmpty');
    var resetBtn = $('#plantReset');
    var state = { sun: 'any', size: 'any', diff: 'any', q: '' };

    var isValid = function (group, value) {
      return chips.some(function (c) {
        return c.getAttribute('data-filter') === group && c.getAttribute('data-value') === value;
      });
    };
    var params = new URLSearchParams(location.search);
    ['sun', 'size', 'diff'].forEach(function (group) {
      var v = params.get(group);
      if (v && isValid(group, v)) state[group] = v;
    });
    if (params.get('q')) state.q = params.get('q').slice(0, 60);
    /* No filters in the address: use the garden size chosen on the home page, if any */
    if (!location.search) { try { var hs = localStorage.getItem('hp-size'); if (hs && isValid('size', hs)) state.size = hs; } catch (e) { /* storage unavailable */ } }
    search.value = state.q;
    var pgGroups = $$('[data-pg-group]'), pgBadge = $('#pgBadge'), pgBtn = $('#pgFilterBtn'), pgBody = $('#pgFilterBody'), pgDone = $('#pgDone');
    var setPanel = function (open) {
      if (!pgBtn) return;
      pgBtn.setAttribute('aria-expanded', String(open));
      plantFilters.classList.toggle('pg-open', open);
    };
    if (pgBtn) pgBtn.addEventListener('click', function () { setPanel(pgBtn.getAttribute('aria-expanded') !== 'true'); });
    if (pgDone) pgDone.addEventListener('click', function () { setPanel(false); var st = $('.pg-status'); if (st) st.scrollIntoView({ block: 'start' }); });
    var chipLabel = function (group) { var c = chips.filter(function (x) { return x.getAttribute('data-filter') === group && x.getAttribute('data-value') === state[group]; })[0]; if (!c) return ''; var t = c.cloneNode(true); Array.prototype.forEach.call(t.querySelectorAll('[aria-hidden]'), function (n) { n.remove(); }); return t.textContent.trim(); };

    document.addEventListener('hp-kids', function () { if (typeof applyPlants === 'function') applyPlants(); });
    var applyPlants = function () {
      var term = state.q.trim().toLowerCase();
      var shown = 0, kidsOn = document.documentElement.hasAttribute('data-kids'), total = 0;
      plantCards.forEach(function (card) {
        var gone = kidsOn && card.classList.contains('kid-hide'); if (!gone) total++;
        var okSun = state.sun === 'any' || card.getAttribute('data-sun').split(' ').indexOf(state.sun) > -1;
        var okSize = state.size === 'any' || card.getAttribute('data-sizes').split(' ').indexOf(state.size) > -1;
        var okDiff = state.diff === 'any' || card.getAttribute('data-diff') === state.diff;
        var okText = !term || card.getAttribute('data-search').indexOf(term) > -1;
        card.hidden = !(okSun && okSize && okDiff && okText);
        if (!card.hidden && !gone) shown++;
      });
      chips.forEach(function (c) {
        c.setAttribute('aria-pressed', String(state[c.getAttribute('data-filter')] === c.getAttribute('data-value')));
      });
      var picked = ['size', 'sun', 'diff'].filter(function (g) { return state[g] !== 'any'; });
      plantCount.textContent = (shown === total ? 'All ' + total + ' crops' : 'Showing ' + shown + ' of ' + total + ' crops') +
        (picked.length ? ' for ' + picked.map(chipLabel).join(', ').toLowerCase() : '') + (term ? ' matching \u201c' + state.q.trim() + '\u201d' : '');
      plantEmpty.hidden = shown > 0;
      if (pgBadge) { pgBadge.textContent = picked.length; pgBadge.hidden = !picked.length; }
      pgGroups.forEach(function (g) {
        var n = Array.prototype.filter.call(g.querySelectorAll('[data-plant]'), function (c) { return !c.hidden && !(kidsOn && c.classList.contains('kid-hide')); }).length;
        g.hidden = n === 0; var cnt = g.querySelector('[data-pg-count]'); if (cnt) cnt.textContent = n;
      });
      resetBtn.hidden = state.sun === 'any' && state.size === 'any' && state.diff === 'any' && !term;
      var qs = new URLSearchParams();
      if (state.sun !== 'any') qs.set('sun', state.sun);
      if (state.size !== 'any') qs.set('size', state.size);
      if (state.diff !== 'any') qs.set('diff', state.diff);
      if (term) qs.set('q', state.q.trim());
      try { history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs.toString() : '')); } catch (e) { /* ignore */ }
    };
    chips.forEach(function (c) {
      c.addEventListener('click', function () {
        state[c.getAttribute('data-filter')] = c.getAttribute('data-value');
        if (c.getAttribute('data-filter') === 'size') Size.set(state.size === 'any' ? '' : state.size); else applyPlants();
      });
    });
    search.addEventListener('input', function () { state.q = search.value; applyPlants(); });
    document.addEventListener('hp-size', function (e) { var v = e.detail || ''; state.size = v && isValid('size', v) ? v : 'any'; applyPlants(); });
    resetBtn.addEventListener('click', function () {
      state.sun = 'any'; state.size = 'any'; state.diff = 'any'; state.q = ''; search.value = '';
      applyPlants();
    });
    applyPlants();
  }

  /* ---- Plant page: expand / collapse all, and open a section from the address ---- */
  /* Wide screens: show every section in a row rather than folded away. */
  var accWide = window.matchMedia ? window.matchMedia('(min-width: 960px)') : null;
  if (accWide && $('details.acc') && $('.plant-top')) {
    var applyWide = function () {
      var wide = accWide.matches;
      document.documentElement.classList.toggle('js-acc', wide);
      $$('details.acc').forEach(function (d, i) { if (wide) d.open = true; else if (i > 0) d.open = false; });
    };
    applyWide();
    if (accWide.addEventListener) accWide.addEventListener('change', applyWide);
  }
  var accToggle = $('#accToggle');
  if (accToggle) {
    var panels = $$('details.acc');
    var syncToggle = function () {
      var allOpen = panels.every(function (p) { return p.open; });
      accToggle.textContent = allOpen ? 'Collapse all' : 'Expand all';
    };
    accToggle.hidden = false;
    accToggle.addEventListener('click', function () {
      var allOpen = panels.every(function (p) { return p.open; });
      panels.forEach(function (p) { p.open = !allOpen; });
      syncToggle();
    });
    panels.forEach(function (p) { p.addEventListener('toggle', syncToggle); });
    var target = location.hash.length > 1 ? document.getElementById(location.hash.slice(1)) : null;
    if (target && target.tagName === 'DETAILS') { target.open = true; target.scrollIntoView(); }
    syncToggle();
  }

  /* ---- Recipe filter: drop-downs for dish type, crop, cuisine, diet and healthy choices ---- */
  var recipeFilters = $('#recipeFilters');
  if (recipeFilters) {
    recipeFilters.hidden = false;
    var recipeCards = $$('[data-recipe]');
    var recipeEmpty = $('#recipeEmpty');
    var recipeCount = $('#recipeCount');
    var recipeReset = $('#recipeReset');
    var recipeNote = $('#recipeNote');
    var recipeHealthNote = $('#recipeHealthNote');
    /* query-string name, select, and how a card matches */
    var rFilters = [
      { key: 'cat', sel: $('#recipeCat'), match: function (c, v) { return c.getAttribute('data-cat') === v; } },
      { key: 'crop', sel: $('#recipeFilter'), match: function (c, v) { return c.getAttribute('data-uses').split(' ').indexOf(v) > -1; } },
      { key: 'cuisine', sel: $('#recipeCuisine'), match: function (c, v) { return c.getAttribute('data-cuisine') === v; } },
      { key: 'diet', sel: $('#recipeDiet'), match: function (c, v) { return (c.getAttribute('data-diet') || '').split(' ').indexOf(v) > -1; } },
      { key: 'health', sel: $('#recipeHealth'), match: function (c, v) { return (c.getAttribute('data-health') || '').split(' ').indexOf(v) > -1; } },
    ];
    var rParams = new URLSearchParams(location.search);
    rFilters.forEach(function (f) {
      var v = rParams.get(f.key);
      if (v && Array.prototype.some.call(f.sel.options, function (o) { return o.value === v; })) f.sel.value = v;
    });
    var applyRecipes = function () {
      var shown = 0, parm = false;
      recipeCards.forEach(function (card) {
        var ok = rFilters.every(function (f) { return f.sel.value === 'all' || f.match(card, f.sel.value); });
        card.hidden = !ok;
        if (ok) { shown++; if (card.hasAttribute('data-parmesan')) parm = true; }
      });
      var qs = new URLSearchParams();
      rFilters.forEach(function (f) { if (f.sel.value !== 'all') qs.set(f.key, f.sel.value); });
      var diet = $('#recipeDiet').value;
      recipeNote.hidden = !(parm && diet === 'vegetarian');
      var hv = $('#recipeHealth').value;
      recipeHealthNote.hidden = hv === 'all';
      $$('[data-health-note]').forEach(function (n) { n.hidden = n.getAttribute('data-health-note') !== hv; });
      recipeReset.hidden = !qs.toString();
      recipeCount.textContent = 'Showing ' + shown + ' of ' + recipeCards.length + ' recipes';
      recipeEmpty.hidden = shown > 0;
      try { history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs.toString() : '')); } catch (err) { /* ignore */ }
    };
    rFilters.forEach(function (f) { f.sel.addEventListener('change', applyRecipes); });
    recipeReset.addEventListener('click', function () { rFilters.forEach(function (f) { f.sel.value = 'all'; }); applyRecipes(); });
    applyRecipes();
  }

  /* ---- My Garden: crops saved in this browser, monthly jobs and recipes ---- */
  var KEY = 'hp-garden';
  var loadGarden = function () {
    try { var v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string'; }) : []; } catch (e) { return []; }
  };
  var saveGarden = function (list) { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (e) { /* storage unavailable */ } };
  var garden = loadGarden();
  var baseOf = function (id) { return String(id).split('--')[0]; };
  var gardenBases = function () { var b = {}; loadGarden().forEach(function (id) { b[baseOf(id)] = true; }); return b; };
  /* Crop limits: 5 without an account, 8 with a free account, no limit for members.
     The account limit is also enforced by the server; 'hp-plan' only changes what the page shows. */
  var Plan = {
    signedIn: function () { try { return localStorage.getItem('hp-acct') === '1'; } catch (e) { return false; } },
    member: function () { try { return Plan.signedIn() && localStorage.getItem('hp-plan') === 'member'; } catch (e) { return false; } },
    limit: function () { return Plan.member() ? Infinity : Plan.signedIn() ? 8 : 5; },
    fullText: function () {
      return Plan.signedIn() ? 'Your garden is full (' + Plan.limit() + ' crops on a free account). Members can add as many as they like.'
        : 'Your garden is full (' + Plan.limit() + ' crops). Create a free account for up to 8.';
    },
    nextLink: function () { return Plan.signedIn() ? ['Become a member', '/membership/'] : ['Create a free account', '/account/#create']; },
  };
  window.hpPlan = Plan;
  var atLimit = function (list) { return list.length >= Plan.limit(); };

  /* ---- Planting dates: each crop in My Garden can have several plantings (for succession sowing).
     A planting is { k: key, id: crop id, d: 'YYYY-MM-DD', w: 'i' sown indoors | 'o' sown outside | 'p' planted out }.
     From the date and the crop's timings (garden-data.json "tm") we suggest dates for its jobs and harvest. ---- */
  var Plantings = (function () {
    var PKEY = 'hp-garden-plantings', DAY = 86400000;
    var HOW = { i: 'Sowed indoors', o: 'Sowed outside', p: 'Planted out' };
    var valid = function (x) { return x && typeof x === 'object' && typeof x.k === 'string' && typeof x.id === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.d) && !!HOW[x.w]; };
    var load = function () { try { var v = JSON.parse(localStorage.getItem(PKEY) || '[]'); return Array.isArray(v) ? v.filter(valid) : []; } catch (e) { return []; } };
    var save = function (list) { try { localStorage.setItem(PKEY, JSON.stringify(list)); } catch (e) { /* storage unavailable */ } };
    var newKey = function () { return Math.random().toString(36).slice(2, 10); };
    var parse = function (s) { var a = s.split('-'); return new Date(+a[0], +a[1] - 1, +a[2]); };
    var iso = function (d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); };
    var addDays = function (d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); };
    var on = function (bits, d) { return (bits || '').charAt(d.getMonth()) === '1'; };
    var firstOfNext = function (d) { return new Date(d.getFullYear(), d.getMonth() + 1, 1); };
    /* The date itself if its month is on, otherwise the 1st of the next month that is on */
    var nextOn = function (bits, d) { if (!/1/.test(bits || '')) return null; for (var i = 0; i < 24; i++) { if (on(bits, d)) return d; d = firstOfNext(d); } return null; };
    /* Last day of the run of "on" months that contains d */
    var seasonEnd = function (bits, d) { var m = new Date(d.getFullYear(), d.getMonth(), 1); for (var i = 0; i < 11 && on(bits, firstOfNext(m)); i++) m = firstOfNext(m); return new Date(m.getFullYear(), m.getMonth() + 1, 0); };
    var SHORT_M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var fmt = function (d, year) { return d.getDate() + ' ' + SHORT_M[d.getMonth()] + (year ? ' ' + d.getFullYear() : ''); };
    var fmtMonth = function (d) { return SHORT_M[d.getMonth()] + ' ' + d.getFullYear(); };

    /* p: the crop from garden-data.json (with month bits already set for the visitor's region), pl: a planting.
       Returns { jobs: [{ t, d, text }], harvest: { from, to, until, season, note } or null }. */
    var schedule = function (p, pl, all) {
      var tm = p.tm || {}, d = parse(pl.d), jobs = [], plantOut = null, harvest = null;
      var job = function (t, date, text) { jobs.push({ t: t, d: date, text: text }); };
      if (pl.w === 'i' && /1/.test(p.o)) {
        var ow = tm.out || 6;
        plantOut = nextOn(p.o, addDays(d, ow * 7)) || addDays(d, ow * 7);
        if (ow >= 6) job('pot', addDays(d, 21), 'Move the seedlings into their own small pots');
        var hd = addDays(plantOut, -10);
        if (hd > addDays(d, 14)) job('hard', hd, 'Start hardening off: put the plants outside by day and bring them in at night');
        job('out', plantOut, 'Plant out');
      }
      if (pl.w === 'o' && tm.w && tm.from !== 'p') job('thin', addDays(d, Math.round(Math.max(10, Math.min(21, tm.w[0] * 7 * 0.4)))), 'Thin the seedlings to their final spacing');
      if (/1/.test(p.h)) {
        if (tm.w) {
          var base = d, a = tm.w[0], b = tm.w[1];
          if (tm.from === 'p') { if (plantOut) base = plantOut; }
          else if (pl.w === 'p') { var cut = tm.out || 4; a = Math.max(2, a - cut); b = Math.max(a + 1, b - cut); }
          var hs = addDays(base, a * 7), he = addDays(base, b * 7);
          hs = nextOn(p.h, hs) || hs;
          var end = seasonEnd(p.h, hs);
          if (he > end) he = end;
          if (he < addDays(hs, 14)) he = addDays(hs, 14) > end ? end : addDays(hs, 14); /* at least a fortnight's window */
          if (he < hs) he = hs;
          harvest = { from: hs, to: he, until: tm.keep && end > he ? end : null };
          job('harv', hs, tm.keep ? 'Start picking' : 'Start harvesting');
        } else {
          var yr = tm.year || 1, first = nextOn(p.h, addDays(d, 28));
          if (first) {
            first = new Date(first.getFullYear() + yr - 1, first.getMonth(), 1);
            harvest = { from: first, to: seasonEnd(p.h, first), season: true, note: yr > 1 ? 'Fruit and perennial crops take a while to settle in, so expect a small first crop.' : '' };
            job('harv', first, 'First harvest season starts');
          }
        }
      }
      /* Succession: suggest the next sowing while it is still the season for it, unless there already is one */
      if (tm.again && pl.w !== 'p') {
        var na = addDays(d, tm.again * 7), bits = pl.w === 'i' ? p.i : p.o;
        var later = (all || []).some(function (q) { return q.k !== pl.k && q.id === pl.id && parse(q.d) > d; });
        if (!later && on(bits, na)) job('again', na, 'Sow the next batch for a steady supply');
      }
      jobs.sort(function (x, y) { return x.d - y.d; });
      return { jobs: jobs, harvest: harvest };
    };
    var label = function (pl, lower) { var t = HOW[pl.w] + ' on ' + fmt(parse(pl.d), parse(pl.d).getFullYear() !== new Date().getFullYear()); return lower ? t.charAt(0).toLowerCase() + t.slice(1) : t; };
    /* Month bits for a crop shifted for a region offset (used by the week plan) */
    var regionize = function (p, off) {
      var o = {}, k; for (k in p) o[k] = p[k];
      o.i = Region.monthBits(Region.shifted(p.i, 'i', off)); o.o = Region.monthBits(Region.shifted(p.o, 'o', off)); o.h = Region.monthBits(Region.shifted(p.h, 'h', off));
      return o;
    };
    return { KEY: PKEY, HOW: HOW, load: load, save: save, newKey: newKey, parse: parse, iso: iso, addDays: addDays, fmt: fmt, fmtMonth: fmtMonth, schedule: schedule, label: label, regionize: regionize, DAY: DAY };
  })();
  window.hpPlantings = Plantings;
  /* Removing a crop from the garden also removes its planting dates */
  var dropPlantings = function (id) { var l = Plantings.load(), keep = l.filter(function (q) { return q.id !== id; }); if (keep.length !== l.length) Plantings.save(keep); };

  /* "In your garden" ticks on crop tiles and links across the site */
  var markGarden = function () {
    var mine = gardenBases();
    $$('[data-plant], .mf-item, .pop-card2').forEach(function (a) {
      var m = (a.getAttribute('href') || '').match(/^\/plants\/([a-z0-9-]+)\//); if (!m) return;
      var on = !!mine[m[1]], tick = a.querySelector('.in-garden');
      a.classList.toggle('is-mine', on);
      if (on && !tick) { tick = mk('span', 'in-garden', 'In your garden'); a.appendChild(tick); }
      else if (!on && tick) tick.remove();
    });
  };
  markGarden();
  window.addEventListener('storage', function (e) { if (e.key === KEY) markGarden(); });

  /* Add / remove button on each plant page */
  $$('[data-garden-add]').forEach(function (addBtn) {
    var openLink = $('.garden-link');
    var gid = addBtn.getAttribute('data-garden-add');
    var gname = addBtn.getAttribute('data-name');
    var paintAdd = function () {
      var has = garden.indexOf(gid) > -1;
      addBtn.setAttribute('aria-pressed', String(has));
      var isType = gid.indexOf('--') > -1;
      addBtn.textContent = has ? '✓ In your garden' : isType ? '+ Add this type' : '+ Add ' + gname + ' to my garden';
      addBtn.setAttribute('aria-label', has ? gname + ' is in your garden. Remove it' : 'Add ' + gname + ' to my garden');
      addBtn.title = has ? 'Tap to remove from your garden' : '';
      addBtn.classList.toggle('is-in', has);
      if (openLink) openLink.hidden = !(has || Object.keys(gardenBases()).indexOf(baseOf(gid)) > -1);
    };
    addBtn.hidden = false;
    addBtn.addEventListener('click', function () {
      garden = loadGarden();
      var at = garden.indexOf(gid);
      if (at < 0 && atLimit(garden)) {
        var fullMsg = addBtn.parentNode.querySelector('.garden-full');
        if (!fullMsg) { fullMsg = mk('p', 'garden-full small-note'); addBtn.parentNode.insertBefore(fullMsg, addBtn.nextSibling); }
        fullMsg.textContent = Plan.fullText() + ' ';
        var nl = Plan.nextLink(), na = mk('a', null, nl[0]); na.href = nl[1]; fullMsg.appendChild(na);
        fullMsg.appendChild(document.createTextNode(' or ')); var og = mk('a', null, 'open my garden'); og.href = '/my-garden/'; fullMsg.appendChild(og);
        return;
      }
      if (at > -1) { garden.splice(at, 1); dropPlantings(gid); } else garden.push(gid);
      saveGarden(garden);
      paintAdd(); markGarden();
    });
    paintAdd();
  });

  var gRoot = $('#myGarden');
  if (gRoot) {
    var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var POPULAR = ['tomato', 'potato', 'strawberry', 'courgette', 'bean', 'carrot', 'basil', 'kale', 'lettuce', 'mint', 'apple', 'garlic'];
    var gData = null, byId = {};
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var weekEnd = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 6);
    var view = { y: now.getFullYear(), m: now.getMonth() };
    var isNowView = function () { return view.y === now.getFullYear() && view.m === now.getMonth(); };
    var el = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    var svgIcon = function (path, size) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('width', size || 16); s.setAttribute('height', size || 16); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true'); var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', path); s.appendChild(p); return s; };

    /* Ticked jobs are kept per month ('hp-garden-done-<year>-<month>'), which is also what accounts sync */
    var doneKeyFor = function (y, m) { return 'hp-garden-done-' + y + '-' + m; };
    var loadDoneFor = function (y, m) { try { var v = JSON.parse(localStorage.getItem(doneKeyFor(y, m)) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
    var setDone = function (y, m, id, on) {
      var d = loadDoneFor(y, m), at = d.indexOf(id);
      if (on && at < 0) d.push(id); else if (!on && at > -1) d.splice(at, 1);
      try { localStorage.setItem(doneKeyFor(y, m), JSON.stringify(d)); } catch (e) { /* ignore */ }
    };

    var gSearch = $('#gSearch'), gResults = $('#gResults'), gHint = $('#gHint');
    var gSelected = $('#gSelected'), gClear = $('#gClear');
    var gWeek = $('#gWeek'), gWeekJobs = $('#gWeekJobs'), gWeekRange = $('#gWeekRange'), gNoCrops = $('#gNoCrops'), gBest = $('#gBest');
    var gJobs = $('#gJobs'), gMonthEmpty = $('#gMonthEmpty'), gMonthLock = $('#gMonthLock'), gRecipes = $('#gRecipes');
    var gFreeText = $('#gFreeText'), gFreeNote = $('#gFreeNote');

    var plantImgEl = function (p, size) { var i = el('img'); i.src = p.img; i.alt = ''; i.width = size || 36; i.height = size || 36; i.loading = 'lazy'; return i; };
    var myCrops = function () { return garden.map(function (id) { return byId[id]; }).filter(Boolean); };

    /* Month ranges in plain words, for example "Feb–Apr" */
    var monthsText = function (bits) {
      if (!/1/.test(bits)) return '';
      if (!/0/.test(bits)) return 'all year';
      var out = [], k, start = -1, s = 0; while (bits.charAt(s) === '1') s++; /* start after a gap so runs over the new year stay whole */
      for (k = 0; k <= 12; k++) {
        var m = (s + k) % 12, isOn = k < 12 && bits.charAt(m) === '1';
        if (isOn && start < 0) start = m;
        if (!isOn && start > -1) { var last = (m + 11) % 12; out.push(SHORT_MONTHS[start] + (last !== start ? '–' + SHORT_MONTHS[last] : '')); start = -1; }
      }
      return out.join(' and ');
    };
    /* Crops that are planted rather than sown (sets, cloves, tubers, young plants) */
    var plantedCrop = function (p) { return !!(p.tm && (p.tm.from === 'p' || !p.tm.w)); };
    var lowerFirst = function (t) { return t.charAt(0).toLowerCase() + t.slice(1); };

    /* ---- Jobs for the crops in My Garden in one month ----
       Each job: { id (as stored when ticked), y, m (the month it is stored under), d (a date, for jobs from planting dates),
       p (crop), pl (planting), text, rank (order within the list) } */
    var cropJobs = function (y, m) {
      var mine = myCrops(), pls = Plantings.load(), out = [];
      var mStart = new Date(y, m, 1), mEnd = new Date(y, m + 1, 0), recent = Plantings.addDays(mStart, -300);
      var datedHarv = {};
      pls.forEach(function (pl) {
        var p = byId[pl.id]; if (!p || garden.indexOf(pl.id) < 0) return;
        Plantings.schedule(p, pl, pls).jobs.forEach(function (j) {
          if (j.d < mStart || j.d > mEnd) return;
          if (j.t === 'harv') datedHarv[p.id] = true;
          out.push({ id: 'pl:' + pl.k + ':' + j.t, y: y, m: m, d: j.d, p: p, pl: pl, t: j.t, text: j.text + '.', rank: 0 });
        });
      });
      mine.forEach(function (p) {
        var mp = pls.filter(function (q) { return q.id === p.id; });
        /* Once a crop has a sowing or planting date this season, its dated jobs replace the general "sow" and "plant" ones */
        var started = mp.some(function (q) { return Plantings.parse(q.d) >= recent; });
        /* Skip the general "sow" or "plant" job when one of the crop's own care jobs this month already says it */
        var careSays = (p.c || []).some(function (t) { return t[0].charAt(m) === '1' && /^(sow|plant)\b/i.test(t[1]); });
        if (!started && !careSays) {
          if (p.i.charAt(m) === '1') out.push({ id: p.id + ':i', y: y, m: m, p: p, text: 'Sow seeds indoors or under cover.', rank: 2 });
          if (p.o.charAt(m) === '1') out.push({ id: p.id + ':o', y: y, m: m, p: p, text: plantedCrop(p) ? 'Plant outside.' : 'Sow seeds or plant outside.', rank: 3 });
        }
        var harvesting = !mp.length ? p.h.charAt(m) === '1' : mp.some(function (pl) {
          var h = Plantings.schedule(p, pl, pls).harvest; if (!h) return false;
          if (h.season) return mEnd >= h.from && p.h.charAt(m) === '1';
          return h.from <= mEnd && (h.until || h.to) >= mStart;
        });
        if (harvesting && !datedHarv[p.id]) out.push({ id: p.id + ':h', y: y, m: m, p: p, text: p.tm && p.tm.keep ? 'Ready to pick.' : 'Ready to harvest.', rank: 1 });
        (p.c || []).forEach(function (t, idx) { if (t[0].charAt(m) === '1') out.push({ id: p.id + ':c' + idx, y: y, m: m, p: p, text: t[1], rank: 4 }); });
      });
      return out;
    };
    var sortJobs = function (list) {
      return list.sort(function (a, b) {
        if (a.d && b.d) return a.d - b.d;
        if (a.d && !b.d) return a.d <= weekEnd ? -1 : 1;
        if (!a.d && b.d) return b.d <= weekEnd ? 1 : -1;
        return a.rank - b.rank || a.p.n.localeCompare(b.p.n);
      });
    };
    /* General UK jobs for the month (all of them, or just the current half of the month) */
    var generalJobs = function (y, m, halfOnly) {
      var half = now.getDate() >= 15 ? 2 : 1;
      return (gData.wk[m] || []).map(function (g, idx) { return { id: 'g:' + idx, y: y, m: m, gen: true, text: g[1], half: g[2] || 0 }; })
        .filter(function (g) { return !halfOnly || !g.half || g.half === half; });
    };

    var jobRow = function (j) {
      var li = el('li', 'g-job' + (j.gen ? ' is-general' : ''));
      var cid = 'gj-' + j.y + '-' + j.m + '-' + j.id.replace(/[^a-z0-9]/gi, '_');
      var cb = el('input'); cb.type = 'checkbox'; cb.id = cid; cb.checked = loadDoneFor(j.y, j.m).indexOf(j.id) > -1;
      cb.addEventListener('change', function () { setDone(j.y, j.m, j.id, cb.checked); li.classList.toggle('is-done', cb.checked); });
      li.classList.toggle('is-done', cb.checked);
      var lab = el('label'); lab.setAttribute('for', cid);
      var top = j.gen ? 'Whole garden' : j.p.n;
      if (j.d) top += ' · ' + (j.d < today && !cb.checked ? 'was due ' : 'about ') + Plantings.fmt(j.d);
      lab.appendChild(el('span', 'g-job-crop', top));
      lab.appendChild(el('span', 'g-job-text', j.text));
      if (j.pl) lab.appendChild(el('span', 'g-job-from', 'From your ' + (j.pl.w === 'p' ? 'planting' : 'sowing') + ' on ' + Plantings.fmt(Plantings.parse(j.pl.d))));
      li.appendChild(cb); li.appendChild(lab);
      return li;
    };
    var fillList = function (ul, list) { ul.textContent = ''; list.forEach(function (j) { ul.appendChild(jobRow(j)); }); ul.hidden = !list.length; };
    var rangeText = function (a, b) { return a.getMonth() === b.getMonth() ? a.getDate() + ' to ' + b.getDate() + ' ' + SHORT_MONTHS[b.getMonth()] : Plantings.fmt(a) + ' to ' + Plantings.fmt(b); };

    /* ---- The "Coming up" tab ---- */
    var renderComing = function () {
      var cur = isNowView(), m = view.m, mine = myCrops(), month = [];
      gWeek.hidden = !cur; gBest.hidden = !cur;
      gToday.hidden = cur;
      gMonthLock.hidden = true;
      gPrevName.textContent = MONTH_NAMES[(m + 11) % 12]; gNextName.textContent = MONTH_NAMES[(m + 1) % 12];
      gPrev.setAttribute('aria-label', 'Jobs for ' + MONTH_NAMES[(m + 11) % 12]); gNext.setAttribute('aria-label', 'Jobs for ' + MONTH_NAMES[(m + 1) % 12]);
      if (cur) {
        gWeekRange.textContent = rangeText(today, weekEnd);
        var jobs = cropJobs(view.y, m);
        if (weekEnd.getMonth() !== m) jobs = jobs.concat(cropJobs(weekEnd.getFullYear(), weekEnd.getMonth()).filter(function (j) { return j.d && j.d <= weekEnd; }));
        /* This week: anything dated up to a week ahead, plus what to pick, sow and plant now.
           Care jobs, which can be done any time in the month, go under "Also in <month>" with the later dated jobs. */
        var week = sortJobs(jobs.filter(function (j) { return j.d ? j.d <= weekEnd : j.rank < 4; }));
        var gen = generalJobs(view.y, m, true);
        fillList(gWeekJobs, week.concat(mine.length ? gen.slice(0, 2) : gen));
        gNoCrops.hidden = mine.length > 0;
        month = sortJobs(jobs.filter(function (j) { return j.d ? j.d > weekEnd && j.m === m : j.rank === 4; })).sort(function (a, b) { return (a.d ? 0 : 1) - (b.d ? 0 : 1); });
        $('#gMonthTitle').textContent = 'Also in ' + MONTH_NAMES[m];
        gMonthEmpty.textContent = mine.length ? 'Nothing else for your crops this month.' : '';
      } else {
        month = mine.length ? sortJobs(cropJobs(view.y, m)).sort(function (a, b) { return (a.d ? 0 : 1) - (b.d ? 0 : 1); }) : generalJobs(view.y, m, false);
        $('#gMonthTitle').textContent = 'Jobs for ' + MONTH_NAMES[m] + ' ' + view.y;
        gMonthEmpty.textContent = 'Nothing to do for your crops this month.';
      }
      fillList(gJobs, month);
      gMonthEmpty.hidden = month.length > 0 || !gMonthEmpty.textContent;
      renderRecipes(mine, m);
    };

    var renderRecipes = function (mine, m) {
      gRecipes.textContent = '';
      var inGarden = {}, inHarvest = {};
      mine.forEach(function (p) { inGarden[p.b || p.id] = true; });
      cropJobs(view.y, m).forEach(function (j) { if (j.id.slice(-2) === ':h' || j.t === 'harv') inHarvest[j.p.b || j.p.id] = true; });
      var season = {};
      if (!mine.length) gData.plants.forEach(function (p) { if (!p.v && p.h.charAt(m) === '1') season[p.id] = true; });
      var scored = gData.recipes.map(function (r) {
        var hv = r.u.filter(function (u) { return inHarvest[u]; }), gd = r.u.filter(function (u) { return inGarden[u]; }), sn = r.u.filter(function (u) { return season[u]; });
        return { r: r, hv: hv, gd: gd, sn: sn, score: hv.length * 3 + gd.length + sn.length };
      }).filter(function (s) { return s.score > 0; }).sort(function (a, b) { return b.score - a.score || a.r.t.localeCompare(b.r.t); }).slice(0, 4);
      $('#gRecipeTitle').textContent = !mine.length ? 'In season in ' + MONTH_NAMES[m] : isNowView() ? 'Cook what you’re picking' : 'Recipes for ' + MONTH_NAMES[m];
      if (!scored.length) { gRecipes.appendChild(el('p', 'muted', 'No recipes match your crops yet. Add more crops to get ideas.')); return; }
      scored.forEach(function (s) {
        var a = el('a', 'card card-link'); a.href = '/recipes/' + s.r.id + '/';
        a.appendChild(el('h3', null, s.r.t));
        a.appendChild(el('p', 'muted card-meta', s.r.m));
        var uses = (s.hv.length ? s.hv : s.gd.length ? s.gd : s.sn).filter(function (u) { return byId[u]; });
        if (uses.length) a.appendChild(el('p', 'muted small-note', (mine.length ? 'Uses your ' : 'Uses ') + uses.map(function (u) { return byId[u].n.toLowerCase(); }).join(' and ')));
        gRecipes.appendChild(a);
      });
    };

    /* ---- The "My crops" tab ---- */
    var askFor = null, askFresh = false; /* crop whose "when did you sow or plant it?" form is open, and whether it was just added */
    var refresh = function () { renderResults(); renderMine(); renderComing(); markGarden(); };

    var renderResults = function () {
      var term = gSearch.value.trim().toLowerCase(), list;
      if (term) {
        list = gData.plants.filter(function (p) { return (p.q || p.n.toLowerCase()).indexOf(term) > -1 && !(p.k && document.documentElement.hasAttribute('data-kids')); }).slice(0, 40);
        gHint.textContent = list.length ? 'Matching crops:' : 'No crops match that search.';
      } else {
        list = POPULAR.map(function (id) { return byId[id]; }).filter(Boolean);
        gHint.textContent = 'Popular crops:';
      }
      gResults.textContent = '';
      list.forEach(function (p) {
        var has = garden.indexOf(p.id) > -1;
        var li = el('li');
        li.appendChild(plantImgEl(p));
        li.appendChild(el('span', 'g-name' + (p.v ? ' g-type' : ''), p.n));
        if (p.v) li.className = 'is-type';
        var full = !has && atLimit(garden);
        var b = el('button', 'g-btn', has ? 'Added ✓' : full ? 'Full' : 'Add');
        b.type = 'button'; b.disabled = full;
        b.setAttribute('aria-pressed', String(has));
        b.setAttribute('aria-label', (has ? 'Remove ' : 'Add ') + p.n + (has ? ' from' : ' to') + ' my garden');
        b.addEventListener('click', function () { toggle(p.id, !has); });
        li.appendChild(b);
        gResults.appendChild(li);
      });
    };

    var WAYS = {
      i: ['Sowed seeds indoors', 'On a windowsill, in a greenhouse or under cover'],
      o: ['Sowed seeds outside', 'Straight into the ground, a bed or a pot outdoors'],
      p: ['Planted outside', 'Young plants, onion sets, garlic cloves, tubers or bare-root plants'],
    };
    var waysFor = function (p) {
      var hasIn = /1/.test(p.i), hasOut = /1/.test(p.o), out = [];
      if (hasIn) out.push('i');
      if (hasOut || !hasIn) { if (!plantedCrop(p) || !hasOut) out.push('o'); out.push('p'); }
      return out;
    };
    /* Whichever way of starting the crop comes round next */
    var likelyWay = function (p, ways) {
      var m = now.getMonth(), k;
      for (k = 0; k < 12; k++) { var mm = (m + k) % 12; if (p.i.charAt(mm) === '1' && ways.indexOf('i') > -1) return 'i'; if (p.o.charAt(mm) === '1') return plantedCrop(p) && ways.indexOf('p') > -1 ? 'p' : ways.indexOf('o') > -1 ? 'o' : ways[0]; }
      return ways[0];
    };

    var askForm = function (p, fresh) {
      var uid = 'ask-' + p.id.replace(/[^a-z0-9]/g, '');
      var f = el('form', 'g-ask');
      f.setAttribute('aria-labelledby', uid + '-t');
      if (fresh) {
        var added = el('p', 'g-ask-added'); added.appendChild(svgIcon('M20 6L9 17l-5-5', 16)); added.appendChild(document.createTextNode(' ' + p.n + ' added'));
        f.appendChild(added);
      }
      f.appendChild(el('h3', null, fresh ? 'Have you sowed or planted it yet?' : 'When did you sow or plant it?')).id = uid + '-t';
      f.appendChild(el('p', 'muted g-ask-why', 'Tell us when and we’ll work out each job and when it should be ready.'));
      var fs = el('fieldset', 'g-ask-ways'); var lg = el('legend', 'sr-only', 'How did you start it?'); fs.appendChild(lg);
      var ways = waysFor(p), opts = (fresh ? ['none'] : []).concat(ways), pick = fresh ? 'none' : likelyWay(p, ways);
      var dateBox = el('div', 'g-ask-date');
      var dl = el('label', null, 'Date'); dl.setAttribute('for', uid + '-d');
      var row = el('div', 'g-ask-date-row');
      var di = el('input'); di.type = 'date'; di.id = uid + '-d';
      var tb = el('button', 'chip', 'Today'); tb.type = 'button';
      tb.addEventListener('click', function () { di.value = Plantings.iso(now); });
      row.appendChild(di); row.appendChild(tb);
      dateBox.appendChild(dl); dateBox.appendChild(row);
      var save = el('button', 'btn-small', ''); save.type = 'submit';
      var paint = function () {
        Array.prototype.forEach.call(fs.querySelectorAll('.g-way'), function (w) { w.classList.toggle('is-on', w.querySelector('input').checked); });
        dateBox.hidden = pick === 'none'; di.required = pick !== 'none';
        save.textContent = pick === 'none' ? 'Done' : 'Save date';
      };
      opts.forEach(function (w) {
        var lab = el('label', 'g-way');
        var r = el('input'); r.type = 'radio'; r.name = uid + '-w'; r.value = w; r.checked = w === pick;
        r.addEventListener('change', function () { pick = w; paint(); if (w !== 'none') di.focus(); });
        var txt = el('span', 'g-way-text');
        txt.appendChild(el('span', 'g-way-label', w === 'none' ? 'Not yet' : WAYS[w][0]));
        txt.appendChild(el('span', 'g-way-help', w === 'none' ? 'Its jobs follow the usual months for your area' : WAYS[w][1]));
        lab.appendChild(r); lab.appendChild(txt); fs.appendChild(lab);
      });
      f.appendChild(fs);
      f.appendChild(dateBox);
      var hints = [];
      if (/1/.test(p.i)) hints.push('sow indoors ' + monthsText(p.i));
      if (/1/.test(p.o)) hints.push((plantedCrop(p) ? 'plant outside ' : 'sow or plant outside ') + monthsText(p.o));
      if (hints.length) f.appendChild(el('p', 'g-ask-usual', 'Usual times in your area: ' + hints.join(', ') + '.'));
      if (p.tm && p.tm.again) f.appendChild(el('p', 'muted small-note', 'For a steady supply, sow a little every ' + (p.tm.again === 1 ? 'week' : p.tm.again + ' weeks') + ' and add each sowing as its own date.'));
      var acts = el('div', 'g-ask-actions');
      acts.appendChild(save);
      var skip = el('button', 'link-btn', fresh ? 'Skip, I’ll add it later' : 'Cancel'); skip.type = 'button';
      skip.addEventListener('click', function () { askFor = null; renderMine(); });
      acts.appendChild(skip);
      f.appendChild(acts);
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        if (pick !== 'none') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(di.value)) { di.focus(); return; }
          var l = Plantings.load(); l.push({ k: Plantings.newKey(), id: p.id, d: di.value, w: pick }); Plantings.save(l);
        }
        askFor = null; refresh();
      });
      paint();
      return f;
    };

    var plantingRow = function (p, pl, all) {
      var s = Plantings.schedule(p, pl, all);
      var li = el('li', 'g-planting');
      var top = el('div', 'g-pl-top');
      top.appendChild(el('strong', null, Plantings.label(pl)));
      var x = el('button', 'g-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Remove the ' + p.n.toLowerCase() + ' date: ' + Plantings.label(pl, true));
      x.addEventListener('click', function () { Plantings.save(Plantings.load().filter(function (q) { return q.k !== pl.k; })); refresh(); });
      top.appendChild(x);
      li.appendChild(top);
      if (s.harvest) {
        var h = s.harvest, ht;
        if (h.season) ht = 'First harvest: ' + (h.from.getMonth() === h.to.getMonth() ? Plantings.fmtMonth(h.from) : SHORT_MONTHS[h.from.getMonth()] + '–' + Plantings.fmtMonth(h.to));
        else ht = 'Ready about ' + (h.to - h.from < 7 * Plantings.DAY ? Plantings.fmt(h.from) : Plantings.fmt(h.from) + ' to ' + Plantings.fmt(h.to)) + (h.from.getFullYear() !== now.getFullYear() ? ' ' + h.from.getFullYear() : '') + (h.until ? ', then keep picking until about the end of ' + SHORT_MONTHS[h.until.getMonth()] : '');
        li.appendChild(el('p', 'g-pl-harvest', ht + '.'));
        if (h.note) li.appendChild(el('p', 'muted small-note', h.note));
      }
      var jobs = s.jobs.filter(function (j) { return j.t !== 'harv'; });
      if (jobs.length) {
        var ol = el('ol', 'g-pl-jobs');
        jobs.forEach(function (j) {
          var item = el('li', j.d < today ? 'is-past' : null);
          item.appendChild(el('span', 'g-pl-date', Plantings.fmt(j.d)));
          item.appendChild(document.createTextNode(' ' + j.text));
          if (j.t === 'again') {
            var addB = el('button', 'link-btn', 'Add this sowing'); addB.type = 'button';
            addB.setAttribute('aria-label', 'Add a ' + p.n.toLowerCase() + ' sowing on ' + Plantings.fmt(j.d));
            addB.addEventListener('click', function () { var l = Plantings.load(); l.push({ k: Plantings.newKey(), id: p.id, d: Plantings.iso(j.d), w: pl.w }); Plantings.save(l); refresh(); });
            item.appendChild(document.createTextNode(' ')); item.appendChild(addB);
          }
          ol.appendChild(item);
        });
        li.appendChild(ol);
      }
      return li;
    };

    /* One line on where a crop is up to, and its next job */
    var cropStatus = function (p, mineP, pls, thisMonth) {
      var sub, next = '';
      if (mineP.length) {
        var past = mineP.filter(function (q) { return Plantings.parse(q.d) <= today; });
        var pl = past.length ? past[past.length - 1] : mineP[0];
        var h = Plantings.schedule(p, pl, pls).harvest;
        sub = Plantings.label(pl);
        if (h) sub += ' · ' + (h.from <= today ? 'ready now' : 'ready about ' + MONTH_NAMES[h.from.getMonth()] + (h.from.getFullYear() !== now.getFullYear() ? ' ' + h.from.getFullYear() : ''));
        var upcoming = [];
        mineP.forEach(function (q) { Plantings.schedule(p, q, pls).jobs.forEach(function (j) { if (j.t !== 'harv' && j.d >= today) upcoming.push(j); }); });
        upcoming.sort(function (a, b) { return a.d - b.d; });
        if (upcoming.length) next = 'Next: ' + lowerFirst(upcoming[0].text) + ', ' + (upcoming[0].d <= weekEnd ? 'this week' : 'about ' + Plantings.fmt(upcoming[0].d));
      } else {
        sub = 'Not started yet';
        if (p.h.charAt(now.getMonth()) === '1') sub = 'Usually ready ' + monthsText(p.h);
        else if (/1/.test(p.i)) sub += ' · sow indoors ' + monthsText(p.i);
        else if (/1/.test(p.o)) sub += ' · ' + (plantedCrop(p) ? 'plant ' : 'sow ') + monthsText(p.o);
      }
      if (!next) {
        var tj = thisMonth.filter(function (j) { return j.p === p && !j.d; }).sort(function (a, b) { return a.rank - b.rank; })[0];
        if (tj) next = (tj.rank === 1 ? 'Now: ' : 'This month: ') + lowerFirst(tj.text.replace(/\.$/, ''));
      }
      return { sub: sub, next: next };
    };

    var renderMine = function () {
      gSelected.textContent = '';
      var mine = myCrops(), pls = Plantings.load(), thisMonth = cropJobs(now.getFullYear(), now.getMonth());
      mine.forEach(function (p) {
        var li = el('li', 'g-crop card'); li.id = 'crop-' + p.id.replace(/[^a-z0-9-]/g, '');
        var mineP = pls.filter(function (q) { return q.id === p.id; }).sort(function (q, r) { return q.d < r.d ? -1 : q.d > r.d ? 1 : 0; });
        var st = cropStatus(p, mineP, pls, thisMonth);
        var head = el('div', 'g-crop-head');
        head.appendChild(plantImgEl(p, 44));
        var who = el('div', 'g-crop-who');
        var a = el('a', 'g-crop-name', p.n); a.href = '/plants/' + (p.b || p.id) + '/' + (p.a ? '#' + p.a : ''); who.appendChild(a);
        who.appendChild(el('span', 'g-crop-sub', st.sub));
        head.appendChild(who);
        var x = el('button', 'g-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Remove ' + p.n + ' from my garden');
        x.addEventListener('click', function () {
          if (mineP.length && !window.confirm('Remove ' + p.n.toLowerCase() + ' and its dates from your garden?')) return;
          toggle(p.id, false);
        });
        head.appendChild(x);
        li.appendChild(head);
        if (st.next) li.appendChild(el('p', 'g-next', st.next));
        if (askFor === p.id) li.appendChild(askForm(p, askFresh));
        else {
          var addD = el('button', mineP.length ? 'link-btn g-add-date' : 'g-start', mineP.length ? (p.tm && p.tm.again ? '+ Add another sowing' : '+ Add another date') : 'Add when you sowed or planted it');
          addD.type = 'button';
          addD.addEventListener('click', function () { askFor = p.id; askFresh = false; renderMine(); var f = $('#' + li.id + ' input[type=radio]:checked'); if (f) f.focus(); });
          li.appendChild(addD);
        }
        if (mineP.length) {
          var det = el('details', 'g-dates');
          det.appendChild(el('summary', null, mineP.length === 1 ? 'All dates for this crop' : 'All ' + mineP.length + ' dates for this crop'));
          var ul = el('ul', 'g-plantings'); mineP.forEach(function (pl) { ul.appendChild(plantingRow(p, pl, pls)); }); det.appendChild(ul);
          li.appendChild(det);
        }
        gSelected.appendChild(li);
      });
      gClear.hidden = mine.length === 0;
      if (gStarter) { gStarter.hidden = mine.length > 0; if (!mine.length) renderStarter(); }
      var lim = Plan.limit();
      gFreeText.textContent = lim === Infinity ? (mine.length ? mine.length + (mine.length === 1 ? ' crop' : ' crops') : '') : mine.length + ' of ' + lim + ' crops' + (Plan.signedIn() ? ' on a free account' : '');
      gFreeNote.hidden = lim === Infinity || mine.length < lim;
      gFreeNote.textContent = '';
      if (!gFreeNote.hidden) {
        gFreeNote.appendChild(document.createTextNode(mine.length > lim
          ? 'You have ' + mine.length + ' crops, more than the ' + lim + ' you can add ' + (Plan.signedIn() ? 'on a free account' : 'without an account') + '. You keep them all, but remove some to add new ones. '
          : 'Your garden is full. Remove a crop to add another, or '));
        var nl = Plan.nextLink(), na = el('a', null, lowerFirst(nl[0])); na.href = nl[1]; gFreeNote.appendChild(na);
        gFreeNote.appendChild(document.createTextNode(Plan.signedIn() ? ' for as many as you like.' : ' for up to 8 crops, saved on every device.'));
      }
    };

    /* Empty garden: a one-tap starter set of easy crops for the chosen size */
    var gStarter = $('#gStarter'), gStarterSize = $('#gStarterSize'), gStarterList = $('#gStarterList'), gStarterDone = $('#gStarterDone');
    var STARTER_ORDER = ['potato', 'strawberry', 'lettuce', 'courgette', 'bean', 'radish', 'garlic', 'pea', 'broad-bean', 'kale', 'spinach', 'rocket', 'beetroot', 'onion', 'basil', 'mint', 'chives', 'parsley', 'spring-onion', 'chard', 'swiss-chard', 'microgreens'];
    var starterPicks = function () {
      var size = gStarterSize ? gStarterSize.value : 'small', kids = document.documentElement.hasAttribute('data-kids');
      var fits = function (p) { return p && !p.v && p.d === 'Easy' && (p.s || []).indexOf(size) > -1 && !(kids && p.k); };
      var out = STARTER_ORDER.map(function (id) { return byId[id]; }).filter(fits);
      if (out.length < 5) gData.plants.forEach(function (p) { if (out.length < 5 && fits(p) && out.indexOf(p) < 0) out.push(p); });
      return out.slice(0, 5);
    };
    var renderStarter = function () {
      if (!gStarterList || !gData) return;
      gStarterList.textContent = '';
      starterPicks().forEach(function (p) {
        var li = el('li'); var a = el('a'); a.href = '/plants/' + p.id + '/';
        var i = el('img'); i.src = p.img; i.alt = ''; i.width = 64; i.height = 64; i.loading = 'lazy';
        a.appendChild(i); a.appendChild(el('span', null, p.n)); li.appendChild(a); gStarterList.appendChild(li);
      });
    };
    if (gStarterSize) {
      try { var hs = localStorage.getItem('hp-size'); if (hs && gStarterSize.querySelector('option[value="' + hs + '"]')) gStarterSize.value = hs; } catch (e) { /* storage unavailable */ }
      gStarterSize.addEventListener('change', function () { Size.set(gStarterSize.value); });
      document.addEventListener('hp-size', function (e) { var v = e.detail; if (v && gStarterSize.querySelector('option[value="' + v + '"]')) gStarterSize.value = v; renderStarter(); });
    }
    var gStarterAdd = $('#gStarterAdd');
    if (gStarterAdd) gStarterAdd.addEventListener('click', function () {
      var picks = starterPicks().filter(function (p) { if (garden.indexOf(p.id) > -1 || atLimit(garden)) return false; garden.push(p.id); return true; });
      saveGarden(garden); refresh();
      if (gStarterDone) {
        gStarterDone.textContent = '';
        gStarterDone.appendChild(document.createTextNode('Added ' + picks.map(function (p) { return p.n.toLowerCase(); }).join(', ') + '. Already sowed or planted some? Add the date on each crop. '));
        var go = el('button', 'link-btn', 'See this week’s jobs →'); go.type = 'button';
        go.addEventListener('click', function () { if (window.hpGardenTab) window.hpGardenTab('coming'); window.scrollTo({ top: 0 }); });
        gStarterDone.appendChild(go); gStarterDone.hidden = false;
      }
    });

    /* add: true to add, false to remove. A crop added here opens the "have you planted it yet?" question. */
    var toggle = function (id, add) {
      var at = garden.indexOf(id);
      if (add && at < 0) {
        if (atLimit(garden)) return;
        garden.push(id); askFor = id; askFresh = true;
      } else if (!add && at > -1) {
        garden.splice(at, 1); dropPlantings(id); if (askFor === id) askFor = null;
      } else return;
      saveGarden(garden);
      if (gStarterDone && garden.length === 0) gStarterDone.hidden = true;
      refresh();
      if (add) {
        var card = $('#crop-' + id.replace(/[^a-z0-9-]/g, ''));
        if (card) { card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); var r = card.querySelector('input[type=radio]'); if (r) r.focus({ preventScroll: true }); }
      }
    };

    /* "Dates for your area · garden size · Change" */
    var setupText = $('#gSetupText');
    var paintSetup = function () {
      var r = Region.current(), zSel = $('[data-prefs-zone]'), sSel = $('[data-prefs-size]');
      var zo = r && zSel && r.z ? zSel.querySelector('option[value="' + r.z + '"]') : null;
      var area = r ? (zo && zo.getAttribute('data-short')) || r.name : '';
      var sz = Size.get(), so = sz && sSel ? sSel.querySelector('option[value="' + sz + '"]') : null;
      var size = so ? so.textContent.trim().toLowerCase() : '';
      setupText.textContent = (area ? 'Dates for ' + area : 'Typical dates for central England') + (size ? ' · ' + size : '');
    };
    $('#gSetupChange').addEventListener('click', function () { if (window.hpOpenPrefs) window.hpOpenPrefs(); });
    paintSetup();
    Region.onChange(paintSetup);
    document.addEventListener('hp-size', paintSetup);

    gSearch.addEventListener('input', renderResults);
    gClear.addEventListener('click', function () {
      if (window.confirm('Remove every crop and date from your garden?')) { garden = []; saveGarden(garden); Plantings.save([]); askFor = null; refresh(); }
    });
    var gPrev = $('#gPrev'), gNext = $('#gNext'), gToday = $('#gToday'), gPrevName = $('#gPrevName'), gNextName = $('#gNextName');
    /* Looking at other months comes with an account */
    var shift = function (d) {
      if (!Plan.signedIn()) { gMonthLock.hidden = false; return; }
      view.m += d; if (view.m < 0) { view.m = 11; view.y--; } if (view.m > 11) { view.m = 0; view.y++; }
      renderComing();
    };
    gPrev.addEventListener('click', function () { shift(-1); });
    gNext.addEventListener('click', function () { shift(1); });
    gToday.addEventListener('click', function () { view = { y: now.getFullYear(), m: now.getMonth() }; renderComing(); var t = $('#gWeek'); if (t) t.scrollIntoView({ block: 'start' }); });
    Array.prototype.forEach.call(gRoot.querySelectorAll('[data-go-tab]'), function (b) { b.addEventListener('click', function () { if (window.hpGardenTab) window.hpGardenTab(b.getAttribute('data-go-tab')); }); });

    fetch(gRoot.getAttribute('data-src')).then(function (r) { return r.json(); }).then(function (d) {
      gData = d;
      d.plants.forEach(function (p) { byId[p.id] = p; p.i0 = p.i; p.o0 = p.o; p.h0 = p.h; p.c0 = p.c; });
      var regionize = function () {
        var off = Region.off();
        d.plants.forEach(function (p) {
          p.i = Region.monthBits(Region.shifted(p.i0, 'i', off));
          p.o = Region.monthBits(Region.shifted(p.o0, 'o', off));
          p.h = Region.monthBits(Region.shifted(p.h0, 'h', off));
          p.c = p.c0.map(function (t) { return [Region.monthBits(Region.shifted(t[0], 'o', off)), t[1]]; });
        });
      };
      regionize();
      Region.onChange(function () { regionize(); renderMine(); renderComing(); });
      garden = loadGarden().filter(function (id) { return byId[id]; });
      gRoot.hidden = false;
      refresh();
      document.addEventListener('hp-plan', refresh);
      /* The garden can change in the background (signing in pulls the saved one) */
      window.addEventListener('storage', function (e) { if (e.key === KEY || e.key === Plantings.KEY) { garden = loadGarden().filter(function (id) { return byId[id]; }); refresh(); } });
    }).catch(function () {
      gRoot.hidden = false;
      gRoot.textContent = 'Sorry, My Garden could not load. Please refresh the page.';
    });
  }

  /* ---- Pests and diseases: name search and type buttons ---- */
  var pestFilters = $('#pestFilters');
  if (pestFilters) {
    pestFilters.hidden = false;
    var pestCards = $$('[data-pest]');
    var pestChips = $$('#pestFilters [data-filter="kind"]');
    var pestSearch = $('#pestSearch'), pestCount = $('#pestCount'), pestEmpty = $('#pestEmpty'), pestReset = $('#pestReset');
    var pState = { kind: 'any', q: '' };
    var pp = new URLSearchParams(location.search);
    var pk = pp.get('kind');
    if (pk && pestChips.some(function (c) { return c.getAttribute('data-value') === pk; })) pState.kind = pk;
    if (pp.get('q')) pState.q = pp.get('q').slice(0, 60);
    pestSearch.value = pState.q;
    var applyPests = function () {
      var term = pState.q.trim().toLowerCase();
      var shown = 0;
      pestCards.forEach(function (card) {
        var ok = (pState.kind === 'any' || card.getAttribute('data-kind') === pState.kind) && (!term || card.getAttribute('data-search').indexOf(term) > -1);
        card.hidden = !ok;
        if (ok) shown++;
      });
      pestChips.forEach(function (c) { c.setAttribute('aria-pressed', String(c.getAttribute('data-value') === pState.kind)); });
      pestCount.textContent = 'Showing ' + shown + ' of ' + pestCards.length;
      pestEmpty.hidden = shown > 0;
      pestReset.hidden = pState.kind === 'any' && !term;
      var qs = new URLSearchParams();
      if (pState.kind !== 'any') qs.set('kind', pState.kind);
      if (term) qs.set('q', pState.q.trim());
      try { history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs.toString() : '')); } catch (err) { /* ignore */ }
    };
    pestChips.forEach(function (c) { c.addEventListener('click', function () { pState.kind = c.getAttribute('data-value'); applyPests(); }); });
    pestSearch.addEventListener('input', function () { pState.q = pestSearch.value; applyPests(); });
    pestReset.addEventListener('click', function () { pState.kind = 'any'; pState.q = ''; pestSearch.value = ''; applyPests(); });
    applyPests();
  }

  /* ---- Preserving: search ---- */
  var storeFilters = $('#storeFilters');
  if (storeFilters) {
    storeFilters.hidden = false;
    var storeItems = $$('[data-store]'), storeGroups = $$('[data-store-group]');
    var storeSearch = $('#storeSearch'), storeCount = $('#storeCount'), storeEmpty = $('#storeEmpty'), storeReset = $('#storeReset');
    var sq = new URLSearchParams(location.search).get('q');
    if (sq) storeSearch.value = sq.slice(0, 60);
    var applyStore = function () {
      var term = storeSearch.value.trim().toLowerCase(), shown = 0;
      storeItems.forEach(function (li) { var ok = !term || li.getAttribute('data-search').indexOf(term) > -1; li.hidden = !ok; if (ok) shown++; });
      storeGroups.forEach(function (g) { g.hidden = !g.querySelector('[data-store]:not([hidden])'); });
      storeCount.textContent = term ? 'Showing ' + shown + ' of ' + storeItems.length : '';
      storeEmpty.hidden = shown > 0;
      storeReset.hidden = !term;
      try { history.replaceState(null, '', location.pathname + (term ? '?q=' + encodeURIComponent(term) : '')); } catch (err) { /* ignore */ }
    };
    storeSearch.addEventListener('input', applyStore);
    storeReset.addEventListener('click', function () { storeSearch.value = ''; applyStore(); });
    applyStore();
  }

  /* ---- Beginner's guide: garden size and sunlight buttons ---- */
  var begFilters = $('#begFilters');
  if (begFilters) {
    begFilters.hidden = false;
    var begChips = $$('#begFilters [data-filter]');
    var begState = { bsize: 'all', bsun: 'all' };
    var bp = new URLSearchParams(location.search);
    ['bsize', 'bsun'].forEach(function (g) {
      var v = bp.get(g === 'bsize' ? 'size' : 'sun');
      if (v && begChips.some(function (c) { return c.getAttribute('data-filter') === g && c.getAttribute('data-value') === v; })) begState[g] = v;
    });
    var applyBeg = function () {
      $$('[data-bsize]').forEach(function (sec) { sec.hidden = begState.bsize !== 'all' && sec.getAttribute('data-bsize') !== begState.bsize; });
      $$('[data-bsun]').forEach(function (blk) { blk.hidden = begState.bsun !== 'all' && blk.getAttribute('data-bsun') !== begState.bsun; });
      begChips.forEach(function (c) { c.setAttribute('aria-pressed', String(begState[c.getAttribute('data-filter')] === c.getAttribute('data-value'))); });
    };
    begChips.forEach(function (c) { c.addEventListener('click', function () { begState[c.getAttribute('data-filter')] = c.getAttribute('data-value'); applyBeg(); }); });
    applyBeg();
    /* One-tap "add these crops to my garden" */
    $$('[data-add-crops]').forEach(function (btn) {
      btn.parentNode.hidden = false;
      var msg = btn.parentNode.querySelector('[data-add-msg]');
      var ids = btn.getAttribute('data-add-crops').split(',');
      btn.addEventListener('click', function () {
        var list = loadGarden(), added = 0;
        ids.forEach(function (id) { if (list.indexOf(id) < 0 && !atLimit(list)) { list.push(id); added++; } });
        saveGarden(list); markGarden();
        msg.textContent = '';
        var skipped = ids.filter(function (id) { return list.indexOf(id) < 0; }).length;
        var text = document.createTextNode((added ? 'Added ' + added + (added === 1 ? ' crop. ' : ' crops. ') : skipped ? '' : 'Already in your garden. ') + (skipped ? Plan.fullText() + ' ' : ''));
        var link = document.createElement('a'); link.href = '/my-garden/'; link.textContent = 'Open my garden';
        msg.appendChild(text); msg.appendChild(link);
      });
    });
  }

  /* ---- Month pages: point "this month" buttons at the right month ---- */
  $$('[data-this-month]').forEach(function (a) {
    var names = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
    a.href = '/' + a.getAttribute('data-this-month') + '/' + names[new Date().getMonth()] + '/';
  });


  /* ---- Plant page: mark the current month on the at-a-glance bars ---- */
  var nowMonth = String(new Date().getMonth());
  $$('.mbar [data-m]').forEach(function (el) {
    if (el.getAttribute('data-m') === nowMonth) el.classList.add('now');
  });

  /* ---- Planting calendar: size filter and current month ---- */
  var calFilters = $('#calFilters');
  if (calFilters) {
    calFilters.hidden = false;
    var calSel = $('#calSize');
    var rows = $$('[data-calrow]');
    var calMine = $('#calMine');
    var applyCal = function () {
      var size = calSel.value, mineOnly = calMine.checked, mine = loadGarden(), shown = 0;
      rows.forEach(function (row) {
        var ok = (size === 'all' || row.getAttribute('data-sizes').split(' ').indexOf(size) > -1) && (!mineOnly || mine.map(baseOf).indexOf(row.getAttribute('data-id')) > -1);
        row.hidden = !ok; if (ok) shown++;
      });
      var empty = $('#calEmpty');
      if (empty) empty.hidden = shown > 0;
    };
    var hsz = Size.get(); if (hsz && calSel.querySelector('option[value="' + hsz + '"]')) { calSel.value = hsz; applyCal(); }
    calSel.addEventListener('change', function () { Size.set(calSel.value === 'all' ? '' : calSel.value); });
    document.addEventListener('hp-size', function (e) { var v = e.detail; calSel.value = v && calSel.querySelector('option[value="' + v + '"]') ? v : 'all'; applyCal(); });
    calMine.addEventListener('change', applyCal);
    var calTypes = $('#calTypes'), calTable = $('table.cal');
    if (calTypes && calTable) calTypes.addEventListener('change', function () { calTable.classList.toggle('show-types', calTypes.checked); });
    /* Add to my garden: a button beside each crop name */
    rows.forEach(function (row) {
      var id = row.getAttribute('data-add') || row.getAttribute('data-id'), th = row.querySelector('th'), name = th.textContent.trim();
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'cal-add';
      var paint = function () {
        var has = loadGarden().indexOf(id) > -1;
        b.setAttribute('aria-pressed', String(has));
        b.textContent = has ? '\u2713' : '+';
        b.title = has ? 'In my garden (tap to remove)' : 'Add to my garden';
        b.setAttribute('aria-label', has ? name + ' is in my garden. Remove it' : 'Add ' + name + ' to my garden');
      };
      b.addEventListener('click', function () {
        var list = loadGarden(), at = list.indexOf(id);
        if (at < 0 && atLimit(list)) { b.textContent = 'Full'; b.title = Plan.fullText(); setTimeout(paint, 2500); return; }
        if (at > -1) { list.splice(at, 1); dropPlantings(id); } else list.push(id);
        saveGarden(list); paint(); if (calMine.checked) applyCal();
      });
      paint(); th.appendChild(b);
    });
    var now = String(new Date().getMonth());
    $$('[data-month]').forEach(function (th) {
      if (th.getAttribute('data-month') === now) th.classList.add('now');
    });
  }
  /* ---- Accounts: keep the garden in step across devices (only when signed in) ---- */
  var Acct = (function () {
    var FLAG = 'hp-acct', DONE_RE = /^hp-garden-done-(\d{4})-(\d{1,2})$/;
    var ls = null; try { ls = window.localStorage; } catch (e) { ls = null; }
    var rawSet = ls ? ls.setItem.bind(ls) : function () {}, rawRemove = ls ? ls.removeItem.bind(ls) : function () {};
    var signedIn = function () { try { return ls && ls.getItem(FLAG) === '1'; } catch (e) { return false; } };
    var quiet = false, timer = null, pulled = null, reloading = false;

    var api = function (method, path, body) {
      var opts = { method: method, credentials: 'same-origin', headers: {} };
      if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
      return fetch(path, opts).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, body: j }; }); });
    };
    var readJson = function (k, d) { try { var v = JSON.parse(ls.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    var collect = function () {
      var data = { garden: [], plantings: [], done: {}, region: null, kids: false }, i, k, m;
      if (!ls) return data;
      var g = readJson('hp-garden', []); if (Array.isArray(g)) data.garden = g.filter(function (x) { return typeof x === 'string'; });
      data.plantings = Plantings.load();
      for (i = 0; i < ls.length; i++) { k = ls.key(i); m = DONE_RE.exec(k || ''); if (m) { var d = readJson(k, []); if (Array.isArray(d) && d.length) data.done[m[1] + '-' + m[2]] = d; } }
      var r = readJson('hp-region', null); if (r && typeof r === 'object') data.region = r;
      data.kids = ls.getItem('hp-kids') === '1';
      return data;
    };
    var apply = function (data) {
      quiet = true;
      try {
        rawSet('hp-garden', JSON.stringify(data.garden || []));
        rawSet(Plantings.KEY, JSON.stringify(data.plantings || []));
        var want = {}; Object.keys(data.done || {}).forEach(function (k) { want['hp-garden-done-' + k] = data.done[k]; });
        var stale = [], i, k; for (i = 0; i < ls.length; i++) { k = ls.key(i); if (DONE_RE.test(k || '') && !want[k]) stale.push(k); }
        stale.forEach(rawRemove);
        Object.keys(want).forEach(function (k) { rawSet(k, JSON.stringify(want[k])); });
        if (data.region) rawSet('hp-region', JSON.stringify(data.region)); else rawRemove('hp-region');
        rawSet('hp-kids', data.kids ? '1' : '0');
      } catch (e) { /* storage unavailable */ }
      quiet = false;
    };
    var same = function (a, b) { return JSON.stringify(norm(a)) === JSON.stringify(norm(b)); };
    var norm = function (d) {
      var done = {}; Object.keys(d.done || {}).sort().forEach(function (k) { done[k] = (d.done[k] || []).slice().sort(); });
      var pl = (d.plantings || []).map(function (q) { return q.k + q.id + q.d + q.w; }).sort();
      return { g: (d.garden || []).slice().sort(), p: pl, d: done, r: d.region ? { off: d.region.off, name: d.region.name, z: d.region.z || '', pc: d.region.pc || '' } : null, k: !!d.kids };
    };
    var union = function (a, b) { var s = {}; return (a || []).concat(b || []).filter(function (x) { if (s[x]) return false; s[x] = 1; return true; }); };
    /* First sign-in on a device: keep what is on the device and what is on the account. */
    var merge = function (local, server) {
      var done = {}; Object.keys(local.done || {}).concat(Object.keys(server.done || {})).forEach(function (k) { done[k] = union(local.done[k], server.done && server.done[k]); });
      var seenP = {}, plantings = (server.plantings || []).concat(local.plantings || []).filter(function (q) { if (seenP[q.k]) return false; seenP[q.k] = 1; return true; });
      return { garden: union(server.garden, local.garden), plantings: plantings, done: done, region: server.region || local.region, kids: server.kids || local.kids };
    };
    var setPlan = function (b) { if (!b || !b.plan) return; try { if (b.plan === 'member') ls.setItem('hp-plan', 'member'); else ls.removeItem('hp-plan'); } catch (e) { /* ignore */ } };
    var push = function () {
      if (!signedIn()) return Promise.resolve();
      return api('PUT', '/api/data', { data: collect() }).then(function (r) {
        if (r.status === 401) setOut();
        if (r.ok) { setPlan(r.body); if (r.body.trimmed && r.body.data) { apply(r.body.data); reloadOnce(); } }
        return r;
      }).catch(function () {});
    };
    var schedulePush = function () { if (quiet || !signedIn()) return; clearTimeout(timer); timer = setTimeout(push, 700); };
    var setOut = function () { try { ls.removeItem(FLAG); ls.removeItem('hp-plan'); } catch (e) { /* ignore */ } };
    var setIn = function () { try { ls.setItem(FLAG, '1'); } catch (e) { /* ignore */ } };

    /* Any change to our own saved keys is sent to the account. */
    if (ls && window.Storage) {
      var origSet = Storage.prototype.setItem, origRemove = Storage.prototype.removeItem;
      Storage.prototype.setItem = function (k, v) { origSet.call(this, k, v); if (this === ls && /^hp-(garden|region|kids)/.test(k)) schedulePush(); };
      Storage.prototype.removeItem = function (k) { origRemove.call(this, k); if (this === ls && /^hp-(garden|region|kids)/.test(k)) schedulePush(); };
    }
    window.addEventListener('pagehide', function () { if (timer && signedIn()) { clearTimeout(timer); try { fetch('/api/data', { method: 'PUT', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: collect() }) }); } catch (e) { /* ignore */ } } });

    var reloadOnce = function () {
      var n = 0; try { n = Number(sessionStorage.getItem('hp-sync-reloads') || 0); } catch (e) { n = 9; }
      if (n >= 2) return; try { sessionStorage.setItem('hp-sync-reloads', String(n + 1)); } catch (e) { return; }
      reloading = true; location.reload();
    };
    /* On every page load while signed in: the account is the source of truth. */
    var pull = function () {
      return api('GET', '/api/data').then(function (r) {
        if (r.status === 401) { setOut(); return null; }
        if (!r.ok || !r.body.data) return null;
        var wasMember = Plan.member(); setPlan(r.body);
        var local = collect();
        if (wasMember !== Plan.member()) document.dispatchEvent(new CustomEvent('hp-plan'));
        if (!same(local, r.body.data)) { apply(r.body.data); reloadOnce(); } else { try { sessionStorage.removeItem('hp-sync-reloads'); } catch (e) { /* ignore */ } }
        return r.body.data;
      }).catch(function () { return null; });
    };
    return { api: api, setPlan: setPlan, collect: collect, apply: apply, merge: merge, same: same, push: push, pull: pull, ready: function () { return pulled || (pulled = pull()); }, reloading: function () { return reloading; }, signedIn: signedIn, setIn: setIn, setOut: setOut, quiet: function (v) { quiet = v; } };
  })();

  window.hpAcct = Acct; /* for year-plan.js */

  (function accountUi() {
    var signedIn = Acct.signedIn();
    /* My Garden prompt */
    var prompt = $('[data-acct-prompt]'), saved = $('[data-acct-saved]');
    if (prompt) prompt.hidden = signedIn || !loadGarden().length;
    if (saved) saved.hidden = !signedIn;
    if (signedIn) Acct.ready();
    $$('.acct-dot').forEach(function (d) { d.hidden = !signedIn; });
    $$('.acct-link').forEach(function (l) { l.title = signedIn ? 'Account (signed in)' : 'Account'; });

    var root = $('#acct'); if (!root) return;
    root.hidden = false;
    var out = $('#acctOut'), inn = $('#acctIn');
    /* Sent here from the year plan page: go back there once signed in (it then adds the crops they picked) */
    var toPlan = function () { try { return sessionStorage.getItem('hp-next') === 'plan'; } catch (e) { return false; } };
    var nextNote = $('[data-next-note]'); if (nextNote && !signedIn) nextNote.hidden = !toPlan();
    var show = function (inState, email) {
      if (inState && toPlan()) { try { sessionStorage.removeItem('hp-next'); } catch (e) { /* ignore */ } location.replace('/my-year-plan/'); return; }
      out.hidden = inState; inn.hidden = !inState; if (email) $('#acctEmail').textContent = email;
      if (inState && window.hpMemberUi) window.hpMemberUi();
      var adminLink = $('[data-admin-link]'); if (adminLink) adminLink.hidden = true;
      if (inState) Acct.api('GET', '/api/me').then(function (r) { var u = r.ok && r.body.user; if (adminLink) adminLink.hidden = !(u && u.admin); if (u) { pwMode(u.hasPassword !== false); newsBox.checked = !!u.news; newsBox.disabled = false; } }).catch(function () { /* leave as is */ });
    };
    /* Emails with tips and news: off unless they tick it */
    var newsBox = $('#acctNews'), newsMsg = $('#acctNewsMsg');
    newsBox.addEventListener('change', function () {
      var on = newsBox.checked; newsBox.disabled = true; newsMsg.textContent = '';
      Acct.api('POST', '/api/news', { on: on }).then(function (r) {
        newsBox.disabled = false; if (!r.ok) throw new Error();
        newsMsg.textContent = on ? 'Saved. We’ll email you now and then.' : 'Saved. You won’t get tips and news emails.';
      }).catch(function () { newsBox.disabled = false; newsBox.checked = !on; newsMsg.textContent = 'That did not save. Please try again.'; });
    });
    /* Accounts made with Google have no password: offer to set one, and confirm deletion by typing the email. */
    var hasPw = true;
    var pwMode = function (has) {
      hasPw = has;
      $('[data-pw-current]').hidden = !has; $('[data-pw-google]').hidden = has;
      $('[data-pw-summary]').textContent = has ? 'Change password' : 'Set a password';
      $('[data-pw-button]').textContent = has ? 'Change password' : 'Set password';
      $('[data-del-pass]').hidden = !has; $('[data-del-confirm]').hidden = has;
    };
    /* Continue with Google: shown only once it is set up on the server. */
    var gBox = $('[data-google]'), gErr = $('[data-google-error]');
    var gMsgs = {
      cancelled: 'Google sign-in was cancelled. You can try again, or use your email address below.',
      failed: 'Google sign-in did not work. Please try again, or use your email address below.',
      busy: 'Too many sign-in attempts from this connection. Please wait 15 minutes and try again.',
      other: 'That email address already has an account linked to a different Google account. Please sign in with your email and password instead.',
      off: 'Google sign-in is not available just now. Please use your email address below.',
    };
    var gResult = (/[?&]google=([a-z]+)/.exec(location.search) || [])[1] || '';
    if (gResult) { try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* ignore */ } }
    Acct.api('GET', '/api/me').then(function (r) { if (gBox) gBox.hidden = !(r.ok && r.body.googleOn); }).catch(function () { /* stays hidden */ });
    if (gMsgs[gResult] && gErr) { gErr.textContent = gMsgs[gResult]; if (gBox) gBox.hidden = false; }
    var errorOf = function (form) { return form.querySelector('[data-error]'); };
    var busy = function (form, on) { Array.prototype.forEach.call(form.querySelectorAll('button[type=submit]'), function (b) { b.disabled = on; }); };
    var nice = function (r) { return (r && r.body && r.body.error) || 'Something went wrong. Please check your connection and try again.'; };

    /* tabs */
    var tabIn = $('#tabIn'), tabUp = $('#tabUp'), fIn = $('#formIn'), fUp = $('#formUp');
    var tab = function (up) { tabIn.setAttribute('aria-selected', String(!up)); tabUp.setAttribute('aria-selected', String(up)); fIn.hidden = up; fUp.hidden = !up; };
    tabIn.addEventListener('click', function () { tab(false); }); tabUp.addEventListener('click', function () { tab(true); });
    if (location.hash === '#create') tab(true);

    var afterAuth = function (r, email) {
      Acct.setIn(); Acct.setPlan(r.body.user);
      var local = Acct.collect(), merged = Acct.merge(local, r.body.data || { garden: [], done: {}, region: null, kids: false });
      Acct.apply(merged); return Acct.push().then(function () { show(true, email); try { sessionStorage.removeItem('hp-sync-reloads'); } catch (e) { /* ignore */ } });
    };
    fIn.addEventListener('submit', function (e) {
      e.preventDefault(); var err = errorOf(fIn); err.textContent = ''; busy(fIn, true);
      Acct.api('POST', '/api/login', { email: $('#inEmail').value, password: $('#inPass').value }).then(function (r) {
        if (!r.ok) { err.textContent = nice(r); busy(fIn, false); return; }
        $('#inPass').value = ''; return afterAuth(r, r.body.user.email).then(function () { busy(fIn, false); });
      }).catch(function () { err.textContent = nice(); busy(fIn, false); });
    });
    fUp.addEventListener('submit', function (e) {
      e.preventDefault(); var err = errorOf(fUp); err.textContent = ''; busy(fUp, true);
      var pass = $('#upPass').value;
      if (pass.length < 10) { err.textContent = 'Use at least 10 characters for your password.'; busy(fUp, false); return; }
      Acct.api('POST', '/api/signup', { email: $('#upEmail').value, password: pass, news: $('#upNews').checked, data: Acct.collect() }).then(function (r) {
        if (!r.ok) { err.textContent = nice(r); busy(fUp, false); return; }
        $('#upPass').value = ''; Acct.setIn(); Acct.setPlan(r.body.user); if (window.hpTrack) window.hpTrack('signup'); show(true, r.body.user.email); busy(fUp, false);
      }).catch(function () { err.textContent = nice(); busy(fUp, false); });
    });
    $('#acctOutBtn').addEventListener('click', function () {
      Acct.api('POST', '/api/logout', {}).finally(function () { Acct.setOut(); show(false); });
    });
    var fPw = $('#formPw'), fDel = $('#formDel');
    fPw.addEventListener('submit', function (e) {
      e.preventDefault(); var err = errorOf(fPw); err.textContent = ''; busy(fPw, true);
      Acct.api('POST', '/api/password', { current: $('#pwCur').value, next: $('#pwNew').value }).then(function (r) {
        busy(fPw, false); if (!r.ok) { err.textContent = nice(r); return; }
        var wasSet = !hasPw;
        $('#pwCur').value = ''; $('#pwNew').value = ''; err.textContent = ''; pwMode(true);
        var ok = $('#acctStatus'); ok.textContent = wasSet ? 'Password set. You can now sign in with Google or with your email and password.' : 'Password changed. Other devices have been signed out.';
      }).catch(function () { err.textContent = nice(); busy(fPw, false); });
    });
    fDel.addEventListener('submit', function (e) {
      e.preventDefault(); var err = errorOf(fDel); err.textContent = '';
      if (!window.confirm('Delete your account and saved garden permanently? This cannot be undone.')) return;
      busy(fDel, true);
      Acct.api('POST', '/api/delete', { password: $('#delPass').value, confirm: $('#delConfirm').value }).then(function (r) {
        busy(fDel, false); if (!r.ok) { err.textContent = nice(r); return; }
        $('#delPass').value = ''; $('#delConfirm').value = ''; Acct.setOut(); show(false);
      }).catch(function () { err.textContent = nice(); busy(fDel, false); });
    });

    /* Which state to show on arrival */
    if (gResult === 'ok' || gResult === 'new') {
      /* Just back from Google: the session cookie is set. Keep what is on this device and what is on the account, as with a password sign-in. */
      Acct.api('GET', '/api/me').then(function (me) {
        if (!me.ok || !me.body.user) { Acct.setOut(); show(false); if (gErr) gErr.textContent = gMsgs.failed; return; }
        return Acct.api('GET', '/api/data').then(function (d) {
          return afterAuth({ body: { user: me.body.user, data: d.ok ? d.body.data : null } }, me.body.user.email);
        }).then(function () { if (gResult === 'new' && window.hpTrack) window.hpTrack('signup'); });
      }).catch(function () { show(false); if (gErr) gErr.textContent = gMsgs.failed; });
    } else if (signedIn) {
      Acct.api('GET', '/api/me').then(function (r) { if (r.ok && r.body.user) show(true, r.body.user.email); else { Acct.setOut(); show(false); } }).catch(function () { show(false); });
    } else {
      /* A session cookie may exist from before the browser data was cleared: offer it back. */
      Acct.api('GET', '/api/me').then(function (r) { if (r.ok && r.body.user) { Acct.setIn(); Acct.pull().then(function () { show(true, r.body.user.email); }); } }).catch(function () { /* stay signed out */ });
    }
  })();

  /* ---- Membership: join and manage buttons on the membership and account pages ---- */
  var memberUi = function () {
    var boxes = $$('[data-member-actions]'); if (!boxes.length) return;
    var welcome = /[?&]member=welcome/.test(location.search), tries = 0;
    var fmt = function (ms) { return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); };
    var draw = function (fill) { boxes.forEach(function (b) { b.textContent = ''; fill(b); }); };
    var go = function (path, btn, box) {
      btn.disabled = true;
      Acct.api('POST', path, {}).then(function (r) {
        if (r.ok && r.body.url) { location.href = r.body.url; return; }
        btn.disabled = false; var e = box.querySelector('.acct-error'); if (e) e.textContent = (r.body && r.body.error) || 'Something went wrong. Please try again.';
      }).catch(function () { btn.disabled = false; });
    };
    var button = function (box, text, cls, path) {
      var b = mk('button', cls, text); b.type = 'button'; b.addEventListener('click', function () { go(path, b, box); }); return b;
    };
    /* Access codes: ?code=XYZ in the address fills the box in. */
    var linkCode = (location.search.match(/[?&]code=([A-Za-z0-9-]{4,32})/) || [])[1] || '';
    var codeForm = function (box, u) {
      var f = mk('form', 'code-form'); f.noValidate = true;
      var lab = mk('label', null, 'Got a code?'); lab.htmlFor = 'codeIn' + boxes.indexOf(box);
      var inp = mk('input'); inp.id = lab.htmlFor; inp.type = 'text'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.maxLength = 32; inp.placeholder = 'For example GROW-ABCD-1234'; inp.value = linkCode;
      var b = mk('button', 'chip', 'Use code'); b.type = 'submit';
      var row = mk('div', 'code-row'); row.appendChild(inp); row.appendChild(b);
      var out = mk('p', 'code-msg'); out.setAttribute('role', 'status');
      f.appendChild(lab); f.appendChild(row); f.appendChild(out);
      f.addEventListener('submit', function (e) {
        e.preventDefault(); out.className = 'code-msg'; out.textContent = '';
        if (!inp.value.trim()) { out.textContent = 'Type or paste your code first.'; return; }
        b.disabled = true;
        Acct.api('POST', '/api/redeem', { code: inp.value }).then(function (r) {
          b.disabled = false;
          if (!r.ok) { out.className = 'code-msg acct-error'; out.textContent = (r.body && r.body.error) || 'Something went wrong. Please try again.'; return; }
          linkCode = ''; justRedeemed = r.body; load();
        }).catch(function () { b.disabled = false; out.textContent = 'Something went wrong. Please check your connection and try again.'; });
      });
      return f;
    };
    var justRedeemed = null;
    var load = function () {
      Acct.api('GET', '/api/me').then(function (r) {
        var u = r.ok && r.body.user, on = r.ok && r.body.payments;
        if (u) { Acct.setIn(); Acct.setPlan(u); } else if (r.ok) Acct.setOut();
        if (welcome && u && u.plan !== 'member' && tries++ < 8) { draw(function (b) { b.appendChild(mk('p', null, 'Thank you! Setting up your membership…')); }); setTimeout(load, 2000); return; }
        var price = boxes[0].getAttribute('data-price');
        draw(function (box) {
          var err = mk('p', 'acct-error'); err.setAttribute('role', 'alert');
          if (justRedeemed) box.appendChild(mk('p', 'mem-welcome', 'Code accepted: ' + justRedeemed.days + (justRedeemed.days === 1 ? ' day' : ' days') + ' of member access. Enjoy the week-ahead plan, your year plan to print and unlimited crops.'));
          if (u && u.plan === 'member') {
            if (welcome) box.appendChild(mk('p', 'mem-welcome', 'Welcome, you are now a member. Thank you for supporting Homegrown Plate.'));
            var line = u.gift ? 'You have a free membership.'
              : u.paying ? (u.renews ? 'You are a member. Your membership renews on ' + fmt(u.paidUntil) + '.' : 'You are a member until ' + fmt(u.paidUntil) + '. It will not renew.')
              : u.codeUntil ? 'You have member access from a code until ' + fmt(u.codeUntil) + '.'
              : 'You are a member.';
            if (u.paying && !u.renews && u.codeUntil) line += ' Your code then carries it on until ' + fmt(u.codeUntil) + '.';
            box.appendChild(mk('p', null, line));
            var p = mk('p'); var a = mk('a', 'btn-small', 'Your week ahead'); a.href = '/this-weekend/'; p.appendChild(a);
            var yp = mk('a', 'btn-small', 'Print my year plan'); yp.href = '/my-year-plan/'; p.appendChild(document.createTextNode(' ')); p.appendChild(yp);
            if (u.billing && on) { p.appendChild(document.createTextNode(' ')); p.appendChild(button(box, 'Manage membership', 'chip', '/api/billing')); }
            box.appendChild(p);
            if (u.billing && on) box.appendChild(mk('p', 'muted small-note', 'Cancel, change your card or download receipts on the secure Stripe page.'));
            if (u.codeUntil && !u.paying && !u.gift && on) {
              box.appendChild(mk('p', null, 'Want to keep it when your code runs out? Join now and your first payment is only taken when your code time ends.'));
              box.appendChild(button(box, 'Keep my membership' + (price ? ', ' + price : ''), 'btn', '/api/checkout'));
            }
          } else if (!u) {
            box.appendChild(mk('p', null, on ? 'Membership is linked to an account, so create a free account (or sign in) first, then come back here to join.' : 'Membership opens soon. In the meantime, a free account lets you plan ahead month by month for your own crops.'));
            var c2 = mk('a', 'btn', 'Create a free account'); c2.href = '/account/' + (linkCode ? '?code=' + encodeURIComponent(linkCode) : '') + '#create'; box.appendChild(c2);
            box.appendChild(document.createTextNode(' ')); var si = mk('a', null, 'Sign in'); si.href = '/account/' + (linkCode ? '?code=' + encodeURIComponent(linkCode) : ''); box.appendChild(si);
            box.appendChild(mk('p', 'muted small-note', 'Got a code for free member access? Create an account or sign in, and you can enter it on your account page.'));
          } else if (!on) {
            box.appendChild(mk('p', null, 'Membership opens soon. Your free account keeps working as it does now.'));
          } else {
            if (u.paidUntil) box.appendChild(mk('p', null, 'Your membership ended on ' + fmt(u.paidUntil) + '. Join again to carry on with the week-ahead plan, your year plan to print and unlimited crops.'));
            else box.appendChild(mk('p', null, 'You are on a free account. Become a member for unlimited crops, your whole year on one page to print, and a week-ahead plan with the weather forecast.'));
            box.appendChild(button(box, (u.paidUntil ? 'Join again' : 'Become a member') + (price ? ', ' + price : ''), 'btn', '/api/checkout'));
          }
          box.appendChild(err);
          if (u && !u.gift && !(u.paying && u.renews)) box.appendChild(codeForm(box, u));
        });
        justRedeemed = null;
      }).catch(function () { draw(function (b) { b.appendChild(mk('p', 'muted', 'Could not check your membership just now. Please refresh the page.')); }); });
    };
    load();
  };
  window.hpMemberUi = memberUi;
  memberUi();

  /* ---- Counting visits and interactions: no cookies, nothing stored on your device ---- */
  (function track() {
    var skip = false;
    try { skip = navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.msDoNotTrack === '1' || navigator.globalPrivacyControl === true; } catch (e) { skip = false; }
    var path = location.pathname;
    if (skip || !navigator.sendBeacon || /^\/(api|admin|offline)(\/|$)/.test(path)) return;
    var send = function (name) {
      var body = { p: path, w: window.innerWidth || 0, wd: navigator.webdriver ? 1 : 0 };
      if (name) body.e = name; else { try { body.r = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) { body.r = ''; } }
      try { navigator.sendBeacon('/api/hit', new Blob([JSON.stringify(body)], { type: 'application/json' })); } catch (e) { /* counting is optional */ }
    };
    /* A page view is counted once the page has been visible for a moment (most bots never get this far). */
    var counted = false, wait = function () {
      if (counted) return;
      setTimeout(function () { if (!counted && document.visibilityState === 'visible') { counted = true; send(''); } }, 1200);
    };
    if (document.visibilityState === 'visible') wait(); else document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') wait(); });

    var once = {}, event = function (name) { if (once[name]) return; once[name] = true; send(name); };
    window.hpTrack = event;
    /* Interactions are spotted from the saved changes, so every add-crop button and tick is covered. */
    if (window.Storage) {
      var prev = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        var old = null, self = this; try { old = self.getItem(k); } catch (e) { old = null; }
        prev.call(self, k, v);
        try {
          if (self !== window.localStorage) return;
          var len = function (s) { try { var a = JSON.parse(s); return Array.isArray(a) ? a.length : 0; } catch (e) { return 0; } };
          if (k === 'hp-garden' && len(v) > len(old)) send('add_crop');
          else if (/^hp-garden-done-/.test(k) && len(v) > len(old)) event('tick_job');
          else if (k === 'hp-region' && v && v !== old) event('region_set');
          else if (k === 'hp-kids' && v === '1' && old !== '1') send('kids_on');
        } catch (e) { /* ignore */ }
      };
    }
    document.addEventListener('input', function (e) { var t = e.target; if (t && /^(plantSearch|gSearch|pestSearch|heroSearch)$/.test(t.id) && t.value && t.value.length >= 3) event('search'); });
    document.addEventListener('click', function (e) { if (e.target && e.target.closest && e.target.closest('[data-install-btn]')) event('install'); });
  })();

  /* ---- Installable app ---- */
  if ('serviceWorker' in navigator) window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () { /* offline support is optional */ }); });
  var installBox = $('[data-install-box]'), installBtn = $('[data-install-btn]'), installedMsg = $('[data-installed]'), deferred = null;
  var standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  if (installedMsg && standalone) installedMsg.hidden = false;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferred = e; if (installBox && !standalone) installBox.hidden = false; });
  if (installBtn) installBtn.addEventListener('click', function () {
    if (!deferred) return; deferred.prompt();
    deferred.userChoice.then(function () { deferred = null; if (installBox) installBox.hidden = true; });
  });
  window.addEventListener('appinstalled', function () { if (installBox) installBox.hidden = true; if (installedMsg) installedMsg.hidden = false; });
})();

/* My Garden tabs: "Coming up" and "My crops" */
(function () {
  var wrap = document.getElementById('myGarden');
  if (!wrap) return;
  var tabs = [].slice.call(wrap.querySelectorAll('[data-tab]'));
  var panels = [].slice.call(wrap.querySelectorAll('[data-tabpanel]'));
  if (!tabs.length) return;
  var OLD = { weekend: 'coming', months: 'coming' }; /* earlier tab names in saved links */
  function show(name, focus) {
    name = OLD[name] || name;
    tabs.forEach(function (t) {
      var on = t.getAttribute('data-tab') === name;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      if (on && focus) t.focus();
    });
    panels.forEach(function (p) { p.hidden = p.getAttribute('data-tabpanel') !== name; });
    try { history.replaceState(null, '', '#' + name); } catch (e) {}
  }
  window.hpGardenTab = function (name) { show(name); };
  function count() {
    try { var g = JSON.parse(localStorage.getItem('hp-garden') || '[]'); return Array.isArray(g) ? g.length : 0; } catch (e) { return 0; }
  }
  tabs.forEach(function (t, i) {
    t.addEventListener('click', function () { show(t.getAttribute('data-tab')); });
    t.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      show(tabs[(i + d + tabs.length) % tabs.length].getAttribute('data-tab'), true);
    });
  });
  var h = (location.hash || '').slice(1);
  h = OLD[h] || h;
  var ok = tabs.some(function (t) { return t.getAttribute('data-tab') === h; });
  show(ok ? h : (count() ? 'coming' : 'crops'));
  window.addEventListener('hashchange', function () {
    var n = (location.hash || '').slice(1); n = OLD[n] || n;
    if (tabs.some(function (t) { return t.getAttribute('data-tab') === n; })) show(n);
  });
  /* count badge */
  var badge = document.getElementById('gTabCount');
  function upd() { var n = count(); if (badge) badge.textContent = n ? '(' + n + ')' : ''; }
  upd(); setInterval(upd, 1500);
})();

/* ---- Share bar: phone share menu and copy link (the other links work without this) ---- */
(function () {
  var bar = document.querySelector('.share-bar');
  if (!bar) return;
  var url = bar.getAttribute('data-share-url'), title = bar.getAttribute('data-share-title');
  var nat = bar.querySelector('[data-share-native]'), copy = bar.querySelector('[data-share-copy]');
  if (nat && navigator.share) {
    nat.hidden = false;
    nat.addEventListener('click', function () { navigator.share({ title: title, url: url }).catch(function () {}); });
  }
  if (copy && navigator.clipboard) {
    copy.hidden = false;
    var label = copy.querySelector('span');
    copy.addEventListener('click', function () {
      navigator.clipboard.writeText(url).then(function () {
        label.textContent = 'Link copied';
        setTimeout(function () { label.textContent = 'Copy link'; }, 2000);
      }).catch(function () {});
    });
  }
})();

/* "Print this page" buttons (the printable sowing calendar). */
document.addEventListener('click', function (e) {
  if (e.target && e.target.closest && e.target.closest('[data-print]')) window.print();
});

/* Plant page photo slideshow: arrows, dots and caption follow the swipe. */
(function () {
  var shows = document.querySelectorAll('.pt-slides');
  Array.prototype.forEach.call(shows, function (box) {
    var track = box.querySelector('.pt-track');
    var slides = box.querySelectorAll('.pt-slide');
    var dots = box.querySelectorAll('.pt-dot');
    var prev = box.querySelector('.pt-prev'), next = box.querySelector('.pt-next');
    var cap = box.querySelector('figcaption');
    var current = 0;
    function go(i) { track.scrollTo({ left: i * track.clientWidth }); }
    function update() {
      var i = Math.round(track.scrollLeft / (track.clientWidth || 1));
      if (i === current && cap.getAttribute('data-done')) return;
      current = i;
      cap.setAttribute('data-done', '1');
      Array.prototype.forEach.call(dots, function (d, k) { if (k === i) d.setAttribute('aria-current', 'true'); else d.removeAttribute('aria-current'); });
      prev.hidden = i <= 0;
      next.hidden = i >= slides.length - 1;
      if (i > 0) cap.textContent = slides[i].getAttribute('data-cap') || '';
      else if (cap.getAttribute('data-first') !== null) cap.innerHTML = cap.getAttribute('data-first');
    }
    cap.setAttribute('data-first', cap.innerHTML);
    prev.addEventListener('click', function () { go(current - 1); });
    next.addEventListener('click', function () { go(current + 1); });
    Array.prototype.forEach.call(dots, function (d, k) { d.addEventListener('click', function () { go(k); }); });
    var t;
    track.addEventListener('scroll', function () { clearTimeout(t); t = setTimeout(update, 60); });
    track.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') { e.preventDefault(); go(Math.min(current + 1, slides.length - 1)); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(Math.max(current - 1, 0)); }
    });
    window.addEventListener('resize', function () { track.scrollLeft = current * track.clientWidth; });
  });
})();

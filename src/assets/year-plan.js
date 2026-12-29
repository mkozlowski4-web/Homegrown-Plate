/* My year plan (/my-year-plan/): pick your crops, see this month's jobs, and (members) print the whole year on A4.
   The crops are the same ones as My Garden ('hp-garden'). Without an account they wait in 'hp-plan-draft' and are added
   to the garden after signing in. Uses hpPlan, hpRegion, hpPlantings and hpAcct from site.js. */
/* Waits for the whole page, because site.js comes after this script. */
document.addEventListener('DOMContentLoaded', function () {
  'use strict';
  var root = document.getElementById('yearPlan');
  if (!root || !window.hpPlan || !window.hpRegion || !window.hpAcct) return;
  var Plan = window.hpPlan, Region = window.hpRegion, Plantings = window.hpPlantings, Acct = window.hpAcct;
  var GKEY = 'hp-garden', DRAFT = 'hp-plan-draft', FREE_LIMIT = 8;
  var MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var POPULAR = ['tomato', 'potato', 'carrot', 'onion', 'courgette', 'bean', 'lettuce', 'garlic', 'pea', 'beetroot', 'strawberry', 'basil'];
  var $ = function (s) { return root.querySelector(s); };
  var el = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  var readList = function (k) { try { var v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v.filter(function (x) { return typeof x === 'string'; }) : []; } catch (e) { return []; } };
  var writeList = function (k, l) { try { localStorage.setItem(k, JSON.stringify(l)); } catch (e) { /* storage unavailable */ } };
  var union = function (a, b) { return a.concat(b.filter(function (x) { return a.indexOf(x) < 0; })); };

  /* From October the plan is for next year. During the year, the preview shows the current month. */
  var now = new Date(), next = now.getMonth() >= 9;
  var YEAR = now.getFullYear() + (next ? 1 : 0), PREVIEW = next ? 0 : now.getMonth();

  var data = null, byId = {}, view = '', title = document.getElementById('ypTitle'), lead = document.getElementById('ypLead');
  var pickTitle = title.textContent.replace(/\d{4}/, YEAR), pickLead = lead.textContent;
  title.textContent = pickTitle;

  var picks = function () {
    var l = Plan.signedIn() ? readList(GKEY) : (localStorage.getItem(DRAFT) !== null ? readList(DRAFT) : readList(GKEY));
    return l.filter(function (id) { return byId[id]; });
  };
  var limit = function () { return Plan.signedIn() ? Plan.limit() : FREE_LIMIT; };
  var savePicks = function (l) { writeList(Plan.signedIn() ? GKEY : DRAFT, l); };
  var nameOf = function (p) { return p.v ? p.n.replace(/: (.*)$/, ' ($1)') : p.n; };
  var planted = function (p) { return !!(p.tm && (p.tm.from === 'p' || !p.tm.w)); };
  /* The crop with its months moved for the visitor's area */
  var local = function (id) {
    var p = byId[id], off = Region.off(), o = Plantings.regionize(p, off);
    o.c = (p.c || []).map(function (t) { return [Region.monthBits(Region.shifted(t[0], 'o', off)), t[1]]; });
    return o;
  };

  /* ---- What to do, month by month: [{ kind, verb, crops }] ---- */
  var inVerb = function (p) { var b = p.b || p.id; return b === 'potato' ? 'Sprout indoors' : b === 'sweet-potato' ? 'Start indoors' : 'Sow indoors'; };
  /* Crops that need a long start indoors are only planted out; quicker ones can also be sown where they grow. */
  var outVerb = function (p) { return planted(p) ? 'Plant' : !/1/.test(p.i) ? 'Sow outside' : (p.tm.out || 0) >= 6 ? 'Plant out' : 'Sow or plant out'; };
  var ORDER = ['Sow indoors', 'Start indoors', 'Sprout indoors', 'Sow outside', 'Sow or plant out', 'Plant out', 'Plant', 'Harvest'];
  var yearJobs = function (crops) {
    return MONTHS.map(function (_, m) {
      var by = {};
      var put = function (kind, verb, p) { (by[verb] = by[verb] || { kind: kind, verb: verb, crops: [] }).crops.push(nameOf(p)); };
      crops.forEach(function (p) {
        if (p.i.charAt(m) === '1') put('ind', inVerb(p), p);
        if (p.o.charAt(m) === '1') put('out', outVerb(p), p);
        if (p.h.charAt(m) === '1') put('har', 'Harvest', p);
      });
      return ORDER.filter(function (v) { return by[v]; }).map(function (v) { by[v].crops.sort(function (a, b) { return a.localeCompare(b); }); return by[v]; });
    });
  };

  /* ---- "Dates for your area" line ---- */
  var areaName = function () {
    var r = Region.current(); if (!r) return 'central England';
    var o = r.z ? document.querySelector('[data-prefs-zone] option[value="' + r.z + '"]') : null;
    return (o && o.getAttribute('data-short')) || r.name;
  };
  $('#ypChange').addEventListener('click', function () { if (window.hpOpenPrefs) window.hpOpenPrefs(); });

  /* ---- Picking crops ---- */
  var search = $('#ypSearch'), grid = $('#ypGrid'), count = $('#ypCount'), note = $('#ypNote'), go = $('#ypGo');
  var shown = null; /* crops kept on screen while ticking, so tiles do not jump about */
  var paintPick = function () {
    var mine = picks(), max = limit(), full = mine.length >= max, term = search.value.trim().toLowerCase(), list;
    if (!shown) shown = union(mine, POPULAR.filter(function (id) { return byId[id]; }));
    if (term) list = data.plants.filter(function (p) { return (p.q || p.n.toLowerCase()).indexOf(term) > -1; }).slice(0, 16).map(function (p) { return p.id; });
    else { shown = union(shown, mine); list = shown; }
    grid.textContent = '';
    list.forEach(function (id) {
      var p = byId[id], on = mine.indexOf(id) > -1;
      var lab = el('label', 'yp-crop' + (on ? ' is-on' : '') + (!on && full ? ' is-full' : ''));
      var cb = el('input'); cb.type = 'checkbox'; cb.checked = on; cb.disabled = !on && full; cb.id = 'yp-' + id;
      cb.addEventListener('change', function () { toggle(id, cb.checked); });
      lab.appendChild(cb); lab.appendChild(el('span', null, nameOf(p)));
      grid.appendChild(lab);
    });
    if (!list.length) grid.appendChild(el('p', 'muted yp-none', 'No crops match that search.'));
    $('#ypGridTitle').textContent = term ? 'Matching crops' : 'Popular crops';
    count.textContent = max === Infinity ? mine.length + (mine.length === 1 ? ' crop' : ' crops') : mine.length + ' of ' + max + ' free crops';
    note.textContent = ''; note.hidden = true;
    if (full) {
      note.hidden = false;
      note.appendChild(document.createTextNode('That’s ' + max + ' crops, the most on a free account. '));
      var a = el('a', null, 'Members can add as many as they like'); a.href = '/membership/'; note.appendChild(a); note.appendChild(document.createTextNode('.'));
    }
    go.disabled = !mine.length;
    $('#ypNeed').hidden = Plan.signedIn();
  };
  var toggle = function (id, on) {
    var l = picks(), at = l.indexOf(id);
    if (on && at < 0 && l.length < limit()) l.push(id);
    if (!on && at > -1) {
      var pls = Plan.signedIn() ? Plantings.load() : [], dated = pls.some(function (q) { return q.id === id; });
      if (dated && !window.confirm('Remove ' + nameOf(byId[id]) + ' from your garden? Its planting dates will be deleted too.')) { paintPick(); return; }
      if (dated) Plantings.save(pls.filter(function (q) { return q.id !== id; }));
      l.splice(at, 1);
    }
    savePicks(l); paintPick();
    var box = document.getElementById('yp-' + id); if (box) box.focus({ preventScroll: true });
  };
  search.addEventListener('input', paintPick);
  go.addEventListener('click', function () {
    if (window.hpTrack) window.hpTrack('plan_start');
    if (Plan.signedIn()) { show('plan', true); return; }
    savePicks(picks());
    try { sessionStorage.setItem('hp-next', 'plan'); } catch (e) { /* they can come back by hand */ }
    location.href = '/account/#create';
  });

  /* ---- This month's jobs: the same jobs and ticks as My Garden ---- */
  var paintPreview = function (crops) {
    var ul = $('#ypJobs'), key = 'hp-garden-done-' + YEAR + '-' + PREVIEW, jobs = [];
    crops.forEach(function (p) {
      var care = (p.c || []).some(function (t) { return t[0].charAt(PREVIEW) === '1' && /^(sow|plant)\b/i.test(t[1]); });
      if (!care && p.i.charAt(PREVIEW) === '1') jobs.push([p.id + ':i', p, inVerb(p)]);
      if (!care && p.o.charAt(PREVIEW) === '1') jobs.push([p.id + ':o', p, outVerb(p)]);
      if (p.h.charAt(PREVIEW) === '1') jobs.push([p.id + ':h', p, 'Ready to harvest']);
      (p.c || []).forEach(function (t, k) { if (t[0].charAt(PREVIEW) === '1') jobs.push([p.id + ':c' + k, p, t[1].replace(/\.$/, '')]); });
    });
    $('#ypMonth').textContent = MONTHS[PREVIEW];
    ul.textContent = '';
    jobs.forEach(function (j) {
      var li = el('li', 'g-job'), id = 'ypj-' + j[0].replace(/[^a-z0-9]/gi, '_');
      var cb = el('input'); cb.type = 'checkbox'; cb.id = id; cb.checked = readList(key).indexOf(j[0]) > -1;
      li.classList.toggle('is-done', cb.checked);
      cb.addEventListener('change', function () {
        var d = readList(key).filter(function (x) { return x !== j[0]; }); if (cb.checked) d.push(j[0]);
        writeList(key, d); li.classList.toggle('is-done', cb.checked);
      });
      var lab = el('label'); lab.htmlFor = id;
      lab.appendChild(el('span', 'g-job-crop', nameOf(j[1]))); lab.appendChild(el('span', 'g-job-text', j[2] + '.'));
      li.appendChild(cb); li.appendChild(lab); ul.appendChild(li);
    });
    $('#ypJobsNone').hidden = jobs.length > 0;
  };

  /* ---- The offer for free accounts: a small picture of their own year ---- */
  var paintTeaser = function (year, n) {
    var box = $('#ypMini'); box.textContent = '';
    year.forEach(function (jobs, m) {
      var t = el('div', 'yp-mini-m'); t.appendChild(el('span', null, MONTHS[m].slice(0, 3)));
      ['ind', 'out', 'har'].forEach(function (k) {
        var c = 0; jobs.forEach(function (j) { if (j.kind === k) c += j.crops.length; });
        var b = el('i', 'yp-' + k); b.style.width = c ? Math.max(25, Math.round(100 * c / n)) + '%' : '0'; t.appendChild(b);
      });
      box.appendChild(t);
    });
  };
  var join = $('#ypJoin'), joinErr = $('#ypJoinErr');
  join.addEventListener('click', function () {
    join.disabled = true; joinErr.textContent = '';
    Acct.api('POST', '/api/checkout', {}).then(function (r) {
      if (r.ok && r.body.url) { location.href = r.body.url; return; }
      join.disabled = false; joinErr.textContent = (r.body && r.body.error) || 'Something went wrong. Please try again.';
    }).catch(function () { join.disabled = false; joinErr.textContent = 'Something went wrong. Please check your connection and try again.'; });
  });
  window.addEventListener('pageshow', function () { join.disabled = false; }); /* back from the payment page */

  /* ---- The printed plan (members) ---- */
  var jobLine = function (j) {
    var d = el('div', 'yp-line'); d.appendChild(el('i', 'yp-box yp-' + j.kind));
    var s = el('span'); s.appendChild(el('strong', null, j.verb + ':')); s.appendChild(document.createTextNode(' ' + j.crops.join(', '))); d.appendChild(s);
    return d;
  };
  var sheet = function (year, from, to, crops) {
    var s = el('div', 'yp-sheet'), head = el('div', 'yp-head'), who = el('div');
    who.appendChild(el('div', 'yp-title', 'My growing plan ' + YEAR + (to - from < 12 ? ': ' + MONTHS[from] + ' to ' + MONTHS[to - 1] : '')));
    who.appendChild(el('div', 'yp-sub', crops.length + (crops.length === 1 ? ' crop' : ' crops') + '. Dates for ' + areaName() + '.'));
    head.appendChild(who);
    var key = el('div', 'yp-key');
    [['ind', 'Indoors'], ['out', 'Outside'], ['har', 'Harvest']].forEach(function (k) { var x = el('span'); x.appendChild(el('i', 'yp-box yp-' + k[0])); x.appendChild(document.createTextNode(k[1])); key.appendChild(x); });
    head.appendChild(key); s.appendChild(head);
    var g = el('div', 'yp-months');
    if (to - from < 12) g.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))';
    for (var m = from; m < to; m++) {
      var b = el('div', 'yp-month'); b.appendChild(el('div', 'yp-mname', MONTHS[m]));
      if (year[m].length) year[m].forEach(function (j) { b.appendChild(jobLine(j)); });
      else b.appendChild(el('div', 'yp-quiet', 'Nothing to sow, plant or harvest'));
      g.appendChild(b);
    }
    s.appendChild(g);
    var f = el('div', 'yp-foot'); f.appendChild(el('span', null, 'Dates are a guide. Wait for the last frost before planting out tender crops.')); f.appendChild(el('span', null, 'homegrownplate.co.uk')); s.appendChild(f);
    return s;
  };
  /* Largest text that fits the page, in points. Returns false if even the smallest does not fit. */
  var fit = function (s, min) {
    for (var fs = 12; fs >= min; fs -= 0.5) {
      s.style.fontSize = fs + 'pt';
      if (s.querySelector('.yp-months').scrollHeight <= s.querySelector('.yp-months').clientHeight + 1) return true;
    }
    return false;
  };
  var paper = $('#ypPaper');
  var scale = function () {
    var w = paper.clientWidth; if (!w) return;
    [].forEach.call(paper.querySelectorAll('.yp-frame'), function (f) {
      var s = f.firstChild, k = f.clientWidth / s.offsetWidth;
      s.style.transform = 'scale(' + k + ')'; f.style.height = Math.ceil(s.offsetHeight * k) + 'px';
    });
  };
  var paintPaper = function (year, crops) {
    paper.textContent = '';
    var add = function (s) { var f = el('div', 'yp-frame'); f.appendChild(s); paper.appendChild(f); return s; };
    if (!fit(add(sheet(year, 0, 12, crops)), 9)) {
      paper.textContent = '';
      fit(add(sheet(year, 0, 6, crops)), 6); fit(add(sheet(year, 6, 12, crops)), 6);
    }
    var two = paper.children.length > 1;
    $('#ypPrintNote').textContent = (two ? 'Prints on two A4 pages.' : 'Prints on one A4 page.') + ' Choose landscape if your printer asks.';
    scale();
    /* The same plan as a plain list, easier to read on a phone */
    var list = $('#ypList'); list.textContent = '';
    year.forEach(function (jobs, m) {
      var c = el('section', 'yp-card'); c.appendChild(el('h3', null, MONTHS[m]));
      if (jobs.length) jobs.forEach(function (j) { c.appendChild(jobLine(j)); }); else c.appendChild(el('p', 'muted', 'Nothing to sow, plant or harvest.'));
      list.appendChild(c);
    });
  };
  $('#ypPrint').addEventListener('click', function () { if (window.hpTrack) window.hpTrack('plan_print'); window.print(); });
  window.addEventListener('resize', scale);

  /* ---- Which part is on screen ---- */
  var paintPlan = function () {
    var crops = picks().map(local), member = Plan.member(), year = yearJobs(crops);
    lead.textContent = crops.length + (crops.length === 1 ? ' crop' : ' crops') + ', dates for ' + areaName() + '.';
    $('#ypFree').hidden = member; $('#ypMember').hidden = !member;
    document.body.classList.toggle('yp-printable', member);
    $('#ypFirst').hidden = member; /* members see every month in the list below */
    if (member) paintPaper(year, crops); else { paintPreview(crops); paintTeaser(year, crops.length); }
  };
  var paint = function () {
    $('#ypArea').textContent = 'Dates for ' + areaName();
    if (view === 'plan') paintPlan(); else paintPick();
  };
  var show = function (v, focus) {
    if (v === 'plan' && (!Plan.signedIn() || !picks().length)) v = 'pick';
    view = v; shown = null;
    $('#ypPick').hidden = v !== 'pick'; $('#ypPlan').hidden = v !== 'plan';
    title.textContent = v === 'plan' ? 'Your ' + YEAR + ' growing plan' : pickTitle;
    if (v === 'pick') { lead.textContent = pickLead; document.body.classList.remove('yp-printable'); }
    paint();
    if (focus) { window.scrollTo(0, 0); title.tabIndex = -1; title.focus({ preventScroll: true }); }
  };
  $('#ypEdit').addEventListener('click', function () { show('pick', true); });

  /* After signing up or in: add the crops picked before there was an account */
  var takeDraft = function (server) {
    try { sessionStorage.removeItem('hp-next'); } catch (e) { /* ignore */ }
    if (!Plan.signedIn() || !server || Acct.reloading()) return Promise.resolve();
    var draft = readList(DRAFT).filter(function (id) { return byId[id]; });
    if (!draft.length) { try { localStorage.removeItem(DRAFT); } catch (e) { /* ignore */ } return Promise.resolve(); }
    var mine = readList(GKEY), all = union(mine, draft).slice(0, Math.max(mine.length, Plan.limit()));
    writeList(GKEY, all);
    return Acct.push().then(function (r) { if (r && r.ok) try { localStorage.removeItem(DRAFT); } catch (e) { /* ignore */ } });
  };

  fetch(root.getAttribute('data-src')).then(function (r) { return r.json(); }).then(function (d) {
    data = d; d.plants.forEach(function (p) { byId[p.id] = p; });
    return (Plan.signedIn() ? Acct.ready() : Promise.resolve(null)).then(takeDraft);
  }).then(function () {
    root.hidden = false; show('plan');
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { if (view === 'plan') paintPlan(); });
    Region.onChange(paint);
    document.addEventListener('hp-plan', paint);
    window.addEventListener('storage', function (e) { if (e.key === GKEY) paint(); });
  }).catch(function () { root.hidden = false; root.textContent = 'Sorry, your plan could not load. Please refresh the page.'; });
});

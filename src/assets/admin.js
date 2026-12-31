/* Owner dashboard. Loaded only on /admin/. Four tabs, each loaded when first opened, from the owner-only /api/admin/ addresses.
   "Show by" (day, week, month or year) applies to every tab. */
(function () {
  'use strict';
  var dash = document.getElementById('dash');
  if (!dash) return;
  var NS = 'http://www.w3.org/2000/svg';
  var el = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  var sv = function (tag, attrs, text) { var n = document.createElementNS(NS, tag); Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); }); if (text != null) n.textContent = text; return n; };
  var add = function (box) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) box.appendChild(arguments[i]); return box; };
  var fmt = function (n) { return Number(n || 0).toLocaleString('en-GB'); };
  var gbp = function (pence) { return '\u00a3' + (pence / 100).toLocaleString('en-GB', { minimumFractionDigits: pence % 100 ? 2 : 0, maximumFractionDigits: 2 }); };
  var pos = function (n) { return n == null ? 'n/a' : String(n); };
  var store = function (k, v) { try { if (v === undefined) return localStorage.getItem('hp-dash-' + k); localStorage.setItem('hp-dash-' + k, v); } catch (e) { /* storage unavailable */ } return null; };

  /* ---- Dates ---- */
  var by = /^(day|week|month|year)$/.test(store('by') || '') ? store('by') : 'day';
  var NOW = { day: 'today', week: 'this week', month: 'this month', year: 'this year' }, BEFORE = { day: 'Yesterday', week: 'Last week', month: 'Last month', year: 'Last year' };
  var HEAD = { day: 'Day', week: 'Week starting', month: 'Month', year: 'Year' };
  var at = function (key) { return new Date(key + (key.length === 4 ? '-01-01' : key.length === 7 ? '-01' : '') + 'T12:00:00'); };
  var date = function (d, o) { return d.toLocaleDateString('en-GB', o); };
  var longDay = function (key) { return date(at(key), { day: 'numeric', month: 'short', year: 'numeric' }); };
  var longName = function (key) { return by === 'day' ? date(at(key), { weekday: 'short', day: 'numeric', month: 'short' }) : by === 'week' ? date(at(key), { day: 'numeric', month: 'short', year: 'numeric' }) : by === 'month' ? date(at(key), { month: 'long', year: 'numeric' }) : key; };
  var shortName = function (key) { return by === 'year' ? key : by === 'month' ? date(at(key), { month: 'short', year: '2-digit' }) : date(at(key), { day: 'numeric', month: 'short' }); };
  var dayText = function (t) { return t ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' }) : ''; };

  /* ---- Pieces ---- */
  var tile = function (label, value, sub) { return add(el('div', 'dash-tile'), el('div', 'dash-tile-label', label), el('div', 'dash-tile-value', value), sub ? el('div', 'dash-tile-sub', sub) : null); };
  var tiles = function (list) { var d = el('div', 'dash-tiles' + (list.length === 3 ? ' three' : '')); list.forEach(function (t) { d.appendChild(tile(t[0], t[1], t[2])); }); return d; };
  /* This period next to the one before it */
  var versus = function (rows, field, show) { var n = rows.length, f = show || fmt; return [f(n ? rows[n - 1][field] : 0), n > 1 ? BEFORE[by] + ': ' + f(rows[n - 2][field]) : null]; };
  /* A section that folds away; it stays as the owner left it */
  var fold = function (id, heading, open, note) {
    var d = el('details', 'card dash-card dash-fold'), saved = store('open-' + id);
    d.open = saved === null ? open : saved === '1';
    add(d, add(el('summary'), el('h2', '', heading)), note ? el('p', 'muted small-note', note) : null);
    d.addEventListener('toggle', function () { store('open-' + id, d.open ? '1' : '0'); });
    return d;
  };
  var table = function (heads, rows, numeric) {
    var t = el('table', 'dash-rank'), h = el('tr'), tb = el('tbody');
    heads.forEach(function (c, i) { h.appendChild(el('th', numeric && i ? 'num' : '', c)); });
    rows.forEach(function (r) { var tr = el('tr'); r.forEach(function (c, i) { tr.appendChild(el(i ? 'td' : 'th', numeric && i ? 'num' : '', c)); }); tb.appendChild(tr); });
    add(t, add(el('thead'), h), tb); return add(el('div', 'dash-rank-wrap'), t);
  };
  /* Newest first */
  var periodTable = function (heads, rows, cells) { return table([HEAD[by]].concat(heads), rows.slice().reverse().map(function (r) { return [longName(r.key)].concat(cells(r)); }), true); };
  var bars = function (rows, nameOf, key, empty) {
    var list = el('ul', 'dash-bars');
    if (!rows.length) { list.appendChild(el('li', 'muted', empty)); return list; }
    var max = Math.max.apply(null, rows.map(function (r) { return r[key]; })) || 1;
    rows.forEach(function (r) {
      var fill = el('div', 'dash-bar-fill'); fill.style.width = Math.max(2, Math.round(r[key] / max * 100)) + '%';
      list.appendChild(add(el('li'), add(el('div', 'dash-bar-top'), el('span', 'dash-bar-name', nameOf(r)), el('span', 'dash-bar-val', fmt(r[key]))), add(el('div', 'dash-bar-track'), fill)));
    });
    return list;
  };

  /* One chart over the periods. lines: [{ key, name, show }], one or two. Days and positions are lines; weeks, months and years are columns.
     lowBest: 1 is at the top (search position). A null value leaves a gap. */
  var chart = function (rows, lines, o) {
    o = o || {};
    var wide = Math.max(280, Math.min(760, (dash.clientWidth || 340) - 44)), W = Math.round(wide), H = o.small ? 170 : W < 480 ? 230 : 270, L = 0, R = 12, T = 12, B = 28, iw = 0, ih = H - T - B, n = rows.length;
    var column = !o.lowBest && by !== 'day', vals = [];
    rows.forEach(function (r) { lines.forEach(function (l) { if (r[l.key] != null) vals.push(r[l.key]); }); });
    if (!vals.length) return el('p', 'muted', 'Nothing to show yet.');
    var lo = 0, hi = Math.max.apply(null, vals.concat(4)), step;
    if (o.lowBest) { lo = Math.max(1, Math.floor(Math.min.apply(null, vals)) - 1); hi = Math.max(lo + 4, Math.ceil(Math.max.apply(null, vals)) + 1); step = Math.ceil((hi - lo) / 4); }
    else { var ten = Math.pow(10, Math.floor(Math.log10(hi))); step = [0.2, 0.5, 1, 2, 5].map(function (m) { return m * ten; }).filter(function (v) { return v >= 1 && v >= hi / 4; })[0]; hi = Math.ceil(hi / step) * step; }
    L = 16 + 8 * Math.max(2, (o.axis || fmt)(hi).length); iw = W - L - R;
    var band = iw / n;
    var x = function (i) { return column ? L + band * (i + 0.5) : L + (n === 1 ? iw / 2 : i * iw / (n - 1)); };
    var y = function (v) { return o.lowBest ? T + (v - lo) / (hi - lo) * ih : T + ih - v / hi * ih; };
    var svg = sv('svg', { viewBox: '0 0 ' + W + ' ' + H, 'class': 'dash-chart', role: 'img', 'aria-label': o.label + '. The same figures are in the table below.' });
    for (var v = lo; v <= hi; v += step) { svg.appendChild(sv('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), 'class': 'dash-grid' })); svg.appendChild(sv('text', { x: L - 8, y: y(v) + 4, 'text-anchor': 'end', 'class': 'dash-axis' }, o.axis ? o.axis(v) : fmt(v))); }
    var every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(iw / 62))));
    rows.forEach(function (r, i) {
      if (i !== n - 1 && (i % every || n - 1 - i < every * 0.7)) return;
      svg.appendChild(sv('text', { x: x(i), y: H - 8, 'text-anchor': column || n === 1 ? 'middle' : i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle', 'class': 'dash-axis' }, shortName(r.key)));
    });
    var hover = sv(column ? 'rect' : 'line', { 'class': column ? 'dash-hover' : 'dash-cross', visibility: 'hidden' }); svg.appendChild(hover);
    lines.forEach(function (l, k) {
      if (column) {
        var w = Math.min(24, (band * 0.72 - 2 * (lines.length - 1)) / lines.length), all = w * lines.length + 2 * (lines.length - 1);
        rows.forEach(function (r, i) {
          if (!r[l.key]) return;
          var a = x(i) - all / 2 + k * (w + 2), top = y(r[l.key]), base = T + ih, c = Math.min(4, w / 2, base - top);
          svg.appendChild(sv('path', { 'class': 'dash-dot-' + (k + 1), d: 'M' + a + ' ' + base + 'V' + (top + c) + 'Q' + a + ' ' + top + ' ' + (a + c) + ' ' + top + 'H' + (a + w - c) + 'Q' + (a + w) + ' ' + top + ' ' + (a + w) + ' ' + (top + c) + 'V' + base + 'Z' }));
        });
        return;
      }
      var d = '', pen = false;
      rows.forEach(function (r, i) { if (r[l.key] == null) { pen = false; return; } d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(r[l.key]).toFixed(1); pen = true; });
      svg.appendChild(sv('path', { d: d, 'class': 'dash-line dash-line-' + (k + 1) }));
      rows.forEach(function (r, i) { if (r[l.key] != null) svg.appendChild(sv('circle', { cx: x(i), cy: y(r[l.key]), r: 4, 'class': 'dash-dot dash-dot-' + (k + 1) })); });
    });
    var tip = el('div', 'dash-tip'), wrap = add(el('div', 'dash-chart-wrap'), svg, tip); tip.hidden = true;
    var move = function (cx) {
      var r = svg.getBoundingClientRect(), px = (cx - r.left) / r.width * W, i = Math.max(0, Math.min(n - 1, column ? Math.floor((px - L) / band) : Math.round((px - L) / iw * (n - 1))));
      if (column) { hover.setAttribute('x', L + band * i); hover.setAttribute('width', band); hover.setAttribute('y', T); hover.setAttribute('height', ih); } else { hover.setAttribute('x1', x(i)); hover.setAttribute('x2', x(i)); hover.setAttribute('y1', T); hover.setAttribute('y2', T + ih); }
      hover.setAttribute('visibility', 'visible');
      tip.textContent = ''; tip.appendChild(el('strong', '', (by === 'week' ? 'Week of ' : '') + longName(rows[i].key)));
      lines.forEach(function (l, k) { tip.appendChild(add(el('div', 'dash-tip-row'), el('span', 'dash-swatch s' + (k + 1)), el('span', '', l.name + ': ' + (l.show || fmt)(rows[i][l.key])))); });
      tip.hidden = false;
      var left = x(i) / W * r.width + 12; if (left + tip.offsetWidth > r.width) left -= tip.offsetWidth + 24; tip.style.left = Math.max(0, left) + 'px';
    };
    var touch = function (e) { if (e.touches[0]) move(e.touches[0].clientX); };
    svg.addEventListener('mousemove', function (e) { move(e.clientX); });
    svg.addEventListener('touchstart', touch, { passive: true }); svg.addEventListener('touchmove', touch, { passive: true });
    svg.addEventListener('mouseleave', function () { tip.hidden = true; hover.setAttribute('visibility', 'hidden'); });
    if (lines.length < 2) return wrap;
    var leg = el('div', 'dash-legend'); lines.forEach(function (l, k) { leg.appendChild(add(el('span', 'dash-legend-item'), el('span', 'dash-swatch s' + (k + 1)), el('span', '', l.name))); });
    return add(el('div'), leg, wrap);
  };
  var asTable = function (t) { return add(el('details', 'dash-table'), el('summary', '', 'Show as a table'), t); };
  var span = function (from, to) { return el('p', 'dash-span', longDay(from) + ' to ' + to); };

  /* ---- Visitors ---- */
  var EVENT_NAMES = { add_crop: 'Added a crop to My Garden', tick_job: 'Ticked off a job', kids_on: 'Turned on Kids mode', region_set: 'Set their area', search: 'Used a search box', install: 'Tapped Install app', signup: 'Created an account', plan_start: 'Tapped See my plan', plan_print: 'Printed their year plan' };
  var FILTER_NAMES = { 'known-bot': 'Known bots and crawlers (search engines, AI agents, SEO tools)', 'automated-browser': 'Automated browsers', datacenter: 'Cloud and hosting servers', 'no-user-agent': 'Missing browser details', 'no-language': 'Scripts with no language setting', 'too-fast': 'Far too many pages in an hour', china: 'Visits from China (almost always scrapers)', owner: 'Your own visits (never counted)' };
  var regions = null; try { regions = new Intl.DisplayNames(['en-GB'], { type: 'region' }); } catch (e) { regions = null; }
  var country = function (c) { try { return (regions && regions.of(c)) || c; } catch (e) { return c; } };
  var title = function (s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; };
  var clock = function (t) { return new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' }); };
  var many = function (n, one) { return fmt(n) + ' ' + one + (n === 1 ? '' : 's'); };
  /* The lists under the figures; when: text saying which days they cover */
  var lists = function (box, s, when) {
    [['pages', 'Most viewed pages', true, null, s.pages, function (r) { return r.path; }, 'views', 'No page views yet.'],
      ['refs', 'Where visitors came from', true, 'Websites that sent people here. Direct visits and apps that hide the source are not listed.', s.refs, function (r) { return r.name; }, 'n', 'None yet.'],
      ['events', 'What people did', false, null, s.events, function (r) { return (EVENT_NAMES[r.name] || r.name) + ' (' + fmt(r.people) + (r.people === 1 ? ' person)' : ' people)'); }, 'n', 'Nothing yet.'],
      ['countries', 'Countries', false, null, s.countries, function (r) { return country(r.name); }, 'n', 'No data yet.'],
      ['devices', 'Devices', false, null, s.devices, function (r) { return title(r.name); }, 'n', 'No data yet.'],
      ['filtered', 'Bots left out', false, 'Requests that looked automated. They are not in any figure on this page.', s.filtered, function (r) { return FILTER_NAMES[r.name] || r.name; }, 'n', 'Nothing filtered yet.']
    ].forEach(function (b) { var f = fold(b[0], b[1], b[2], b[3]); add(f, when(), bars(b[4], b[5], b[6], b[7])); box.appendChild(f); });
    box.appendChild(el('p', 'muted small-note', 'Visit figures are kept for about 13 months. People whose browser asks not to be tracked are not counted.'));
  };
  /* One day, visit by visit */
  var oneDay = function (box, s) {
    var isToday = s.day === s.today, when = function () { return el('p', 'dash-span', date(at(s.day), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) + (isToday ? ', so far' : '')); };
    box.appendChild(when());
    add(box, tiles([['Visitors', 'visitors'], ['Page views', 'views'], ['Interactions', 'events']].map(function (t) { return [t[0], fmt(s.now[t[1]]), (isToday ? 'Yesterday: ' : 'Day before: ') + fmt(s.before[t[1]])]; })));
    var f = fold('eachvisit', 'Each visit', true, 'Newest first. Tap one to see what they did, in order.');
    if (!s.visits.length) f.appendChild(el('p', 'muted', isToday ? 'No visits yet today.' : 'No visits on this day.'));
    s.visits.forEach(function (v) {
      var d = el('details', 'dash-visit'), steps = el('ol', 'dash-steps');
      add(d, add(el('summary'), el('span', 'dash-visit-at', clock(v.at)), add(el('span', 'dash-visit-what'), el('strong', '', many(v.pages, 'page') + (v.actions ? ', ' + many(v.actions, 'action') : '')), el('span', 'muted', [title(v.device), v.country ? country(v.country) : '', v.ref ? 'from ' + v.ref : ''].filter(Boolean).join(', ')))));
      v.steps.forEach(function (p) { steps.appendChild(add(el('li'), el('span', 'dash-visit-at', clock(p.at)), el('span', p.event ? 'did' : '', (p.event ? (EVENT_NAMES[p.event] || p.event) + ' on ' : '') + p.path + (p.n > 1 ? ' (' + p.n + ' times)' : '')))); });
      add(d, steps); f.appendChild(d);
    });
    if (s.more) f.appendChild(el('p', 'muted small-note', 'And ' + many(s.more, 'earlier visit') + ' not listed.'));
    f.appendChild(el('p', 'muted small-note', 'Visits are anonymous. Account pages and sign-ups are left out here so a visit cannot be matched to a person.'));
    box.appendChild(f); lists(box, s, when);
  };
  var visitors = function (box, s) {
    if (s.day) { oneDay(box, s); return; }
    var v = versus(s.periods, 'visitors'), w = versus(s.periods, 'views'), e = versus(s.periods, 'events');
    add(box, tiles([['Visitors ' + NOW[by], v[0], v[1]], ['Page views ' + NOW[by], w[0], w[1]], ['Interactions ' + NOW[by], e[0], e[1]]]));
    var c = fold('visits', 'Visits', true);
    add(c, span(s.from, 'today'), chart(s.periods, [{ key: 'views', name: 'Page views' }, { key: 'visitors', name: 'Visitors' }], { label: 'Page views and visitors' }),
      asTable(periodTable(['Page views', 'Visitors', 'Interactions'], s.periods, function (r) { return [fmt(r.views), fmt(r.visitors), fmt(r.events)]; })),
      el('p', 'muted small-note', 'Someone who comes back on another day counts again, because the site does not track people from day to day.'));
    box.appendChild(c);
    lists(box, s, function () { return span(s.from, 'today'); });
  };

  /* ---- Accounts ---- */
  var accounts = function (box, s) {
    var a = versus(s.periods, 'added');
    add(box, tiles([['Accounts', fmt(s.total), 'Not counting yours'], ['New ' + NOW[by], a[0], a[1]], ['Free accounts', fmt(s.free), fmt(s.members) + (s.members === 1 ? ' is a member' : ' are members')], ['Tips and news', fmt(s.news.length), 'Said yes to emails']]));
    var c = fold('accounts', 'New accounts', true);
    add(c, span(s.from, 'today'), chart(s.periods, [{ key: 'added', name: 'New accounts' }], { label: 'New accounts' }),
      asTable(periodTable(['New', 'Total'], s.periods, function (r) { return [fmt(r.added), fmt(r.total)]; })),
      el('p', 'muted small-note', 'Accounts that have since been deleted are not included.'));
    var n = fold('news', 'Tips and news emails', false, 'People who ticked the box to get them. Only send marketing emails to these addresses, and include a way to stop in every one.');
    add(n, s.news.length ? table(['Email address', 'Said yes'], s.news.map(function (m) { return [m.email, dayText(m.since)]; })) : el('p', 'muted', 'Nobody has signed up for these yet.'));
    add(box, c, n);
  };

  /* ---- Paying members (from Stripe) ---- */
  var memberStatus = function (m) {
    var d = dayText(m.until);
    return { renewing: 'Renews ' + d, code: 'On a free code, first payment ' + d, ending: 'Will not renew, ends ' + d, late: 'Payment failed, Stripe is retrying', left: 'Left ' + d }[m.status] || '';
  };
  var members = function (box, g) {
    if (!g.stripe) {
      add(box, tiles([['Paying members', fmt(g.members)]]), el('p', 'muted', g.reason === 'off' ? 'Payments are not set up, so there is nothing more to show.' : 'Stripe did not answer just now, so joining dates and payments are missing. Try again in a few minutes.'));
      return;
    }
    var j = versus(g.periods, 'joined'), t = versus(g.periods, 'taken', gbp), l = versus(g.periods, 'looked');
    add(box, tiles([['Paying members', fmt(g.members), fmt(g.renewing) + ' set to renew, ' + fmt(g.ending) + ' not renewing' + (g.late ? ', ' + fmt(g.late) + ' payment failed' : '')], ['Joined ' + NOW[by], j[0], j[1]], ['Money taken ' + NOW[by], t[0], t[1]], ['Money taken in all', gbp(g.taken), 'After refunds, before Stripe fees'], ['Due from renewals', gbp(g.expected), 'Over the next year'], ['Saw the membership page ' + NOW[by], l[0], l[1]]]));
    var c = fold('members', 'Members over time', true);
    add(c, span(g.from, 'today'), chart(g.periods, [{ key: 'members', name: 'Paying members' }], { label: 'Paying members at the end of each period' }),
      asTable(periodTable(['Joined', 'Left', 'Members', 'Taken', 'Saw page'], g.periods, function (r) { return [fmt(r.joined), fmt(r.left), fmt(r.members), gbp(r.taken), fmt(r.looked)]; })));
    var m = fold('memberlist', 'Who they are', true, 'Your own account is left out.');
    add(m, g.list.length ? table(['Member', 'Joined and renewal'], g.list.map(function (x) { return [x.email || 'Account deleted', 'Joined ' + dayText(x.joined) + '. ' + memberStatus(x)]; })) : el('p', 'muted', 'No paying members yet.'));
    add(box, c, m);
    if (g.free) box.appendChild(el('p', 'muted small-note', 'Also ' + fmt(g.free) + (g.free === 1 ? ' person has' : ' people have') + ' free member access from a code or a gift. They are not counted above.'));
  };

  /* ---- Search ---- */
  var post = function (path, body) { return fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, body: j }; }); }); };
  /* Result of tapping Connect Google Search (?gsc=...), shown once. */
  var gsc = (/[?&]gsc=([a-z]+)/.exec(location.search) || [])[1] || '';
  var GSC = { connected: 'Connected to Google Search. New figures should be here within the hour.', cancelled: 'Connecting to Google was cancelled. You can try again below.', noscope: 'Google did not give permission to see search figures. Please connect again and tick the box to allow it.', failed: 'Connecting to Google did not work. Please try again.', off: 'Google sign-in is not set up, so Search Console cannot be connected this way.' };
  if (gsc) { try { history.replaceState(null, '', location.pathname + '#search'); } catch (e) { /* ignore */ } }
  var linkish = function (text, ask, go) { var b = el('button', 'linkish small-note', text); b.type = 'button'; b.addEventListener('click', function () { if (confirm(ask)) go().then(function () { cache = {}; open('search'); }); }); return add(el('p', 'muted'), b); };
  var connect = function (text, label) { var a = el('a', 'btn-small', label); a.href = '/api/admin/search/connect'; return add(el('div', 'callout'), el('p', '', text), add(el('p'), a)); };
  var engine = function (id, name, g, note) {
    var c = fold(id, name, true, note);
    if (g.totals) {
      var t = g.totals;
      add(c, span(g.from, longDay(g.to)), tiles([['Clicks', fmt(t.clicks), 'Click rate ' + t.rate + '%'], ['Impressions', fmt(t.impressions), 'Times you were shown'], ['Average position', pos(t.position), 'Lower is better, 1 is the top']]));
      [['clicks', 'Clicks', fmt], ['impressions', 'Impressions', fmt], ['position', 'Average position', pos]].forEach(function (m) {
        add(c, el('h3', '', m[1]), chart(g.periods, [{ key: m[0], name: m[1], show: m[2] }], { label: name + ' ' + m[1].toLowerCase(), small: true, lowBest: m[0] === 'position' }));
      });
      var cells = function (r) { return [fmt(r.clicks), fmt(r.impressions), pos(r.position)]; }, heads = ['Clicks', 'Impressions', 'Position'];
      add(c, asTable(periodTable(heads, g.periods, cells)));
      [['Top searches', 'Search', g.queries], ['Top pages', 'Page', g.pages]].forEach(function (l) {
        add(c, add(el('details', 'dash-table'), el('summary', '', l[0]), l[2].length ? table([l[1]].concat(heads), l[2].map(function (r) { return [r.name].concat(cells(r)); }), true) : el('p', 'muted', 'None yet.')));
      });
    } else if (g.connected && !g.error) add(c, el('p', 'muted', 'Connected. The first figures should be here within the hour.'));
    return c;
  };
  var search = function (box, s) {
    var g = s.google, b = s.bing;
    if (GSC[gsc]) { box.appendChild(el('p', gsc === 'connected' ? 'dash-ok' : 'acct-error', GSC[gsc])); gsc = ''; }
    var c = engine('google', 'Google', g, 'Saved once a day. Google runs two to three days behind.' + (g.filling ? ' Older weeks are still being added.' : ''));
    if (!g.connected) add(c, g.canConnect ? connect('Not connected. Sign in with the Google account you use for Search Console, then allow Homegrown Plate to see your search figures. It can only read them.', 'Connect Google Search') : el('p', 'muted', 'Google sign-in is not set up, so this cannot be connected.'));
    else {
      if (g.error) add(c, /connect/.test(g.error) ? connect('The link to Google has stopped working, so new figures are not coming in.', 'Connect again') : el('p', 'acct-error', 'The last update did not work: ' + g.error + '. It will be tried again by itself.'));
      add(c, linkish('Disconnect Google Search', 'Disconnect Google Search? Figures already saved are kept, but no new ones will come in.', function () { return post('/api/admin/search/disconnect', {}); }));
    }
    var d = engine('bing', 'Bing', b, 'Saved once a day. Also feeds DuckDuckGo, Ecosia and Copilot. Bing only gives positions once a week, so most single days have none.');
    if (b.connected) {
      if (b.error) add(d, el('p', 'acct-error', 'The last update did not work: ' + b.error + '. It will be tried again by itself.'));
      add(d, linkish('Remove the Bing key', 'Remove the Bing key? Figures already saved are kept, but no new ones will come in.', function () { return post('/api/admin/bing', { off: true }); }));
    } else {
      var f = el('form', 'code-form'), lab = el('label', '', 'Bing API key'), inp = el('input'), go = el('button', 'chip', 'Connect Bing'), err = el('p', 'acct-error');
      lab.htmlFor = inp.id = 'bingKey'; inp.type = 'password'; inp.autocomplete = 'off'; inp.maxLength = 64; go.type = 'submit'; err.setAttribute('role', 'alert');
      add(d, el('p', '', 'Not connected. Paste your API key from Bing Webmaster Tools (Settings, API access, API key).'), add(f, lab, add(el('div', 'code-row'), inp, go), err));
      f.addEventListener('submit', function (e) {
        e.preventDefault(); err.textContent = ''; go.disabled = true;
        post('/api/admin/bing', { key: inp.value }).then(function (r) { if (r.ok) { cache = {}; open('search'); return; } go.disabled = false; err.textContent = r.body.error || 'Something went wrong. Please try again.'; })
          .catch(function () { go.disabled = false; err.textContent = 'Something went wrong. Please check your connection and try again.'; });
      });
    }
    add(box, c, d);
  };

  /* ---- Tabs ---- */
  var TABS = { visitors: ['/api/admin/stats', visitors], accounts: ['/api/admin/accounts', accounts], members: ['/api/admin/members', members], search: ['/api/admin/search', search] };
  var tabs = [].slice.call(document.querySelectorAll('[data-tab]')), choices = [].slice.call(document.querySelectorAll('[data-by]'));
  var cache = {}, tab = '', width = 0;
  var note = function (box, text, link) {
    box.textContent = ''; var c = add(el('div', 'callout'), el('p', '', text));
    if (link) { var a = el('a', 'btn-small', link[0]); a.href = link[1]; add(c, add(el('p'), a)); }
    box.appendChild(c);
  };
  var draw = function (name, data) { var box = document.querySelector('#tab-' + name + ' [data-figures]'); box.textContent = ''; width = dash.clientWidth; TABS[name][1](box, data); };
  var day = ''; /* '' is the overview, otherwise one day on the Visitors tab */
  var ukDay = function (back) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() - back * 86400000); };
  var days = [].slice.call(document.querySelectorAll('[data-day]')), pick = document.getElementById('dayPick');
  var meant = function (b) { return { today: ukDay(0), yesterday: ukDay(1) }[b.getAttribute('data-day')] || ''; };
  var keyFor = function (name) { return name + ':' + (name === 'visitors' && day ? day : by); };
  var open = function (name) {
    tab = name;
    days.forEach(function (b) { b.setAttribute('aria-pressed', String(meant(b) === day)); }); pick.value = day; pick.max = ukDay(0);
    tabs.forEach(function (b) { var on = b.getAttribute('data-tab') === name; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; document.getElementById('tab-' + b.getAttribute('data-tab')).hidden = !on; });
    choices.forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-by') === by && !(name === 'visitors' && day))); });
    var key = keyFor(name), box = document.querySelector('#tab-' + name + ' [data-figures]');
    if (cache[key]) { draw(name, cache[key]); return; }
    if (!box.firstChild) box.appendChild(el('p', 'muted', 'Loading...')); else box.classList.add('is-loading');
    fetch(TABS[name][0] + (name === 'visitors' && day ? '?day=' + day : '?by=' + by), { credentials: 'same-origin' }).then(function (r) {
      if (r.ok) return r.json();
      if (r.status === 401) note(box, 'Please sign in as the site owner to see the dashboard.', ['Sign in', '/account/']);
      else if (r.status === 404) note(box, 'This page is only for the site owner. You are signed in with an account that does not have access.', ['Back to the site', '/']);
      else note(box, 'Could not load the figures. Please try again in a moment.');
      return null;
    }).then(function (d) { if (!d) return; cache[key] = d; if (key === keyFor(tab)) draw(name, d); })
      .catch(function (e) { if (window.console) console.error(e); note(box, 'Could not load the figures. Please check your connection.'); })
      .then(function () { box.classList.remove('is-loading'); });
  };
  var go = function (name, focus) { try { history.replaceState(null, '', location.pathname + '#' + name); } catch (e) { /* ignore */ } open(name); if (focus) tabs.filter(function (b) { return b.getAttribute('data-tab') === name; })[0].focus(); };
  tabs.forEach(function (b, i) {
    b.addEventListener('click', function () { go(b.getAttribute('data-tab')); });
    b.addEventListener('keydown', function (e) { var d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { e.preventDefault(); go(tabs[(i + d + tabs.length) % tabs.length].getAttribute('data-tab'), true); } });
  });
  choices.forEach(function (b) { b.addEventListener('click', function () { by = b.getAttribute('data-by'); store('by', by); if (tab === 'visitors') day = ''; open(tab); }); });
  /* Tapping a day again fetches it afresh */
  var goDay = function (d) { day = d; delete cache[keyFor('visitors')]; open('visitors'); };
  days.forEach(function (b) { b.addEventListener('click', function () { goDay(meant(b)); }); });
  pick.addEventListener('change', function () { if (/^20\d\d-/.test(pick.value) && pick.value <= ukDay(0)) goDay(pick.value); });
  var rt = null; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { var d = cache[keyFor(tab)]; if (d && Math.abs(dash.clientWidth - width) > 30) draw(tab, d); }, 200); });
  var fromHash = function () { var h = location.hash.slice(1); return TABS[h] ? h : ''; };
  window.addEventListener('hashchange', function () { if (fromHash() && fromHash() !== tab) open(fromHash()); });
  open(gsc ? 'search' : fromHash() || 'visitors');
})();

/* Access codes (owner only): make codes, see how many times each has been used, turn them off. */
(function () {
  'use strict';
  var box = document.getElementById('codes');
  if (!box) return;
  var list = document.getElementById('codeList'), form = document.getElementById('codeNew');
  var el = function (tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  var day = function (ms) { return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
  var api = function (method, path, body) {
    var o = { method: method, credentials: 'same-origin', headers: {} };
    if (body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(body); }
    return fetch(path, o).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, body: j }; }); });
  };
  var linkFor = function (code) { return location.origin + '/account/?code=' + encodeURIComponent(code); };
  var copy = function (text, btn) {
    var done = function () { var t = btn.textContent; btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = t; }, 1500); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, function () { window.prompt('Copy this:', text); });
    else window.prompt('Copy this:', text);
  };
  var render = function (codes) {
    list.textContent = '';
    if (!codes.length) { list.appendChild(el('p', 'muted', 'No codes yet.')); return; }
    var wrap = el('div', 'table-wrap'), t = el('table', 'codes-table');
    var head = el('tr'); ['Code', 'Gives', 'Used', 'Use by', 'Note', ''].forEach(function (h) { head.appendChild(el('th', null, h)); });
    var th = el('thead'); th.appendChild(head); t.appendChild(th);
    var tb = el('tbody');
    codes.forEach(function (c) {
      var expired = c.redeemBy && c.redeemBy < Date.now(), full = c.maxUses != null && c.uses >= c.maxUses;
      var tr = el('tr', !c.active || expired || full ? 'is-off' : '');
      var cc = el('td'); cc.appendChild(el('code', null, c.code));
      if (!c.active) cc.appendChild(el('span', 'code-state', 'Turned off')); else if (expired) cc.appendChild(el('span', 'code-state', 'Expired')); else if (full) cc.appendChild(el('span', 'code-state', 'Used up'));
      tr.appendChild(cc);
      tr.appendChild(el('td', null, c.days + (c.days === 1 ? ' day' : ' days')));
      tr.appendChild(el('td', null, c.uses + (c.maxUses != null ? ' of ' + c.maxUses : '')));
      tr.appendChild(el('td', null, c.redeemBy ? day(c.redeemBy) : 'Any time'));
      tr.appendChild(el('td', null, c.note || ''));
      var act = el('td', 'code-actions');
      var cl = el('button', 'chip', 'Copy link'); cl.type = 'button'; cl.addEventListener('click', function () { copy(linkFor(c.code), cl); }); act.appendChild(cl);
      var tg = el('button', 'chip', c.active ? 'Turn off' : 'Turn on'); tg.type = 'button';
      tg.addEventListener('click', function () { tg.disabled = true; api('POST', '/api/admin/codes/active', { code: c.code, active: !c.active }).then(load); });
      act.appendChild(tg);
      tr.appendChild(act); tb.appendChild(tr);
    });
    t.appendChild(tb); wrap.appendChild(t); list.appendChild(wrap);
    list.appendChild(el('p', 'muted small-note', 'Turning a code off stops new people using it. Anyone who already used it keeps the time they were given.'));
  };
  var load = function () {
    api('GET', '/api/admin/codes').then(function (r) { if (!r.ok) return; box.hidden = false; render(r.body.codes || []); }).catch(function () {});
  };
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var err = form.querySelector('[data-error]'); err.textContent = ''; err.classList.remove('is-ok');
    var btn = form.querySelector('button[type=submit]'); btn.disabled = true;
    api('POST', '/api/admin/codes', { days: Number(document.getElementById('cnDays').value), maxUses: document.getElementById('cnUses').value, redeemBy: document.getElementById('cnBy').value, code: document.getElementById('cnCode').value, note: document.getElementById('cnNote').value })
      .then(function (r) {
        btn.disabled = false;
        if (!r.ok) { err.textContent = (r.body && r.body.error) || 'Could not make that code.'; return; }
        ['cnUses', 'cnBy', 'cnCode', 'cnNote'].forEach(function (id) { document.getElementById(id).value = ''; });
        err.textContent = 'Made ' + r.body.code + '. Use Copy link below to send it.'; err.classList.add('is-ok');
        load();
      }).catch(function () { btn.disabled = false; err.textContent = 'Could not reach the site. Please try again.'; });
  });
  load();
})();

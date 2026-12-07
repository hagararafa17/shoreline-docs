/* Shoreline Analytics documentation: theme, navigation, search, tabs, copy buttons and the results explorer.
   No libraries. Every number the explorer shows comes from window.SHORE_DATA, which build.py exports from the database. */
(function () {
  'use strict';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var NS = 'http://www.w3.org/2000/svg';
  function el(tag, attrs, parent) { var e = document.createElementNS(NS, tag); for (var k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }

  /* ---------- theme ---------- */
  var root = document.documentElement;
  var saved = store('sa-theme'); if (saved) root.setAttribute('data-theme', saved);
  var tbtn = $('#theme');
  if (tbtn) tbtn.addEventListener('click', function () {
    var dark = root.getAttribute('data-theme') === 'dark' || (!root.getAttribute('data-theme') && matchMedia('(prefers-color-scheme: dark)').matches);
    var next = dark ? 'light' : 'dark'; root.setAttribute('data-theme', next); store('sa-theme', next);
    document.dispatchEvent(new Event('themechange'));
  });

  /* ---------- mobile menu ---------- */
  var mb = $('#menu');
  if (mb) { mb.addEventListener('click', function () { document.body.classList.toggle('navopen'); });
    $$('.nav a').forEach(function (a) { a.addEventListener('click', function () { document.body.classList.remove('navopen'); }); }); }

  /* ---------- headings: anchors and the "on this page" list ---------- */
  var toc = $('.toc nav'), heads = $$('main > h2, main > h3');
  heads.forEach(function (h) {
    if (!h.id) h.id = h.textContent.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    var a = document.createElement('a'); a.className = 'anchor'; a.href = '#' + h.id; a.setAttribute('aria-label', 'Link to this section'); a.textContent = '#'; h.appendChild(a);
    if (toc) { var t = document.createElement('a'); t.href = '#' + h.id; t.textContent = h.childNodes[0].textContent; if (h.tagName === 'H3') t.className = 'l3'; toc.appendChild(t); }
  });
  if (toc && 'IntersectionObserver' in window) {
    var links = $$('a', toc), map = {}; links.forEach(function (l) { map[l.getAttribute('href').slice(1)] = l; });
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { links.forEach(function (l) { l.classList.remove('on'); }); var l = map[e.target.id]; if (l) l.classList.add('on'); } });
    }, { rootMargin: '-72px 0px -70% 0px' });
    heads.forEach(function (h) { io.observe(h); });
  }

  /* ---------- tabs ---------- */
  $$('.tabs').forEach(function (g) {
    var tabs = $$('[role=tab]', g), panels = tabs.map(function (t) { return document.getElementById(t.getAttribute('aria-controls')); });
    function show(i, focus) {
      tabs.forEach(function (t, j) { t.setAttribute('aria-selected', j === i); t.tabIndex = j === i ? 0 : -1; panels[j].hidden = j !== i; });
      if (focus) tabs[i].focus();
      try { history.replaceState(null, '', '#' + tabs[i].getAttribute('aria-controls')); } catch (e) {}
    }
    tabs.forEach(function (t, i) {
      t.addEventListener('click', function () { show(i); });
      t.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight') { e.preventDefault(); show((i + 1) % tabs.length, true); }
        if (e.key === 'ArrowLeft') { e.preventDefault(); show((i - 1 + tabs.length) % tabs.length, true); }
      });
    });
    var h = location.hash.slice(1), start = panels.findIndex(function (p) { return p && p.id === h; });
    show(start < 0 ? 0 : start);
  });

  /* ---------- copy buttons ---------- */
  $$('.code .cp').forEach(function (b) {
    b.addEventListener('click', function () {
      var txt = b.closest('.code').querySelector('pre').innerText.replace(/\n$/, '');
      function done(ok) { var o = b.textContent; b.textContent = ok ? 'Copied' : 'Press Ctrl+C'; setTimeout(function () { b.textContent = o; }, 1400); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function () { done(true); }, function () { sel(); });
      else sel();
      function sel() { var r = document.createRange(); r.selectNodeContents(b.closest('.code').querySelector('pre')); var s = getSelection(); s.removeAllRanges(); s.addRange(r); done(false); }
    });
  });

  /* ---------- search ---------- */
  var inp = $('#q'), hits = $('#hits'), idx = window.SEARCH || [], cur = -1, shown = [];
  function run() {
    var q = inp.value.trim().toLowerCase(); cur = -1;
    if (!q) { hits.classList.remove('on'); return; }
    var words = q.split(/\s+/);
    shown = idx.map(function (d) {
      var s = 0; words.forEach(function (w) {
        if (d.t.toLowerCase().indexOf(w) >= 0) s += 6; if (d.s.toLowerCase().indexOf(w) >= 0) s += 4; if (d.x.toLowerCase().indexOf(w) >= 0) s += 1;
      });
      var all = words.every(function (w) { return (d.t + ' ' + d.s + ' ' + d.x).toLowerCase().indexOf(w) >= 0; });
      return { d: d, s: all ? s : 0 };
    }).filter(function (r) { return r.s > 0; }).sort(function (a, b) { return b.s - a.s; }).slice(0, 8);
    hits.innerHTML = shown.length ? shown.map(function (r, i) {
      var d = r.d, p = d.x.toLowerCase().indexOf(words[0]), sn = p > 40 ? '…' + d.x.slice(p - 30, p + 90) : d.x.slice(0, 120);
      return '<a href="' + d.u + '" data-i="' + i + '"><em>' + esc(d.p) + '</em><b>' + esc(d.s || d.t) + '</b><span>' + esc(sn) + '</span></a>';
    }).join('') : '<p>No match for “' + esc(inp.value) + '”.</p>';
    hits.classList.add('on');
  }
  if (inp) {
    inp.addEventListener('input', run); inp.addEventListener('focus', run);
    inp.addEventListener('keydown', function (e) {
      var as = $$('a', hits);
      if (e.key === 'ArrowDown') { e.preventDefault(); cur = Math.min(as.length - 1, cur + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); cur = Math.max(0, cur - 1); }
      else if (e.key === 'Enter' && as.length) { location.href = as[Math.max(cur, 0)].getAttribute('href'); return; }
      else if (e.key === 'Escape') { hits.classList.remove('on'); inp.blur(); return; } else return;
      as.forEach(function (a, i) { a.classList.toggle('sel', i === cur); });
    });
    document.addEventListener('click', function (e) { if (!e.target.closest('.search')) hits.classList.remove('on'); });
    document.addEventListener('keydown', function (e) {
      if ((e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) || (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); inp.focus(); inp.select(); }
    });
  }

  /* ======================================================================================================
     Results explorer
     ====================================================================================================== */
  var D = window.SHORE_DATA; if (!D || !$('#map')) return;
  var T = D.transects, byId = {}; T.forEach(function (t) { byId[t.id] = t; });
  var CLS = { VERY_LOW: 1, LOW: 2, MODERATE: 3, HIGH: 4, VERY_HIGH: 5 };
  var CLS_NAME = { VERY_LOW: 'Very low', LOW: 'Low', MODERATE: 'Moderate', HIGH: 'High', VERY_HIGH: 'Very high' };
  var CLS_DESC = { VERY_LOW: 'accretion > 2 m/yr', LOW: 'accretion 1 to 2 m/yr', MODERATE: 'stable, within ±1 m/yr', HIGH: 'erosion 1 to 2 m/yr', VERY_HIGH: 'erosion > 2 m/yr' };
  var PARTS = [['Statistical', 0.30], ['Fit (R²)', 0.15], ['Years', 0.15], ['Stability', 0.15], ['Line quality', 0.10], ['Landsat check', 0.15]];
  var FLAGS = {
    SUSPECT_2024: 'The team’s spatial audit flagged the 2024 crossing on this transect. It stays in the analysis; the Stability part shows how far the 2024 point moves the rate.',
    ORIENTATION_REVIEWED: 'Which side of the line is land was unclear at first and was reviewed by hand by the remote-sensing team.',
    LARGE_CHANGE: 'A net shift of 35 m or more between 2018 and 2026. Worth checking the sequence of years.'
  };
  var EXCL = { MISSING_2018_OR_2026: 'No shoreline crossing in 2018 or 2026, so no rate can be fitted over the full period.', ORIENTATION_UNRESOLVED: 'The land side of the transect could not be confirmed, so the sign of its offsets cannot be trusted.' };
  var DEC = { ACCEPTED_ORIGINAL: 'Accepted as drawn', RECOVERED_LOCAL_PROFILE_AND_SEA_CONNECTED: 'Recovered from the local profile (sea-connected water)', REJECTED_NO_CONFIRMED_LOCAL_BOUNDARY: 'Rejected: no confirmed local boundary', REVIEW_REQUIRED_10M_SHIFT: 'Review required: a 10 m (one pixel) shift' };
  function f2(x, d) { return x === null || x === undefined ? '–' : (+x).toFixed(d === undefined ? 2 : d); }
  function sgn(x, d) { return x === null || x === undefined ? '–' : ((+x) > 0 ? '+' : '') + (+x).toFixed(d === undefined ? 2 : d); }

  var sel = null, mode = 'risk', showLines = { 2018: false, 2022: true, 2026: false };
  var X0 = D.origin[0], Y0 = D.origin[1];

  /* ----- map ----- */
  var box = $('#map'), svg = el('svg', { role: 'img', 'aria-label': 'Map of the 157 transects across the Alexandria shoreline, coloured by risk class' }); box.insertBefore(svg, box.firstChild);
  var gS = el('g', {}, svg), gT = el('g', {}, svg), gL = el('g', {}, svg);
  var all = []; T.forEach(function (t) { all.push(t.p1, t.p2); });
  var bx = [Math.min.apply(0, all.map(function (p) { return p[0]; })), Math.max.apply(0, all.map(function (p) { return p[0]; }))];
  var by = [Math.min.apply(0, all.map(function (p) { return p[1]; })), Math.max.apply(0, all.map(function (p) { return p[1]; }))];
  var view = { cx: (bx[0] + bx[1]) / 2, cy: -(by[0] + by[1]) / 2, w: (bx[1] - bx[0]) * 1.4 };
  var home = { cx: view.cx, cy: view.cy, w: view.w };
  var shoreEls = {};
  [2018, 2022, 2026].forEach(function (y) {
    var g = el('g', { class: 'sh sh' + y }, gS); shoreEls[y] = g;
    (D.shore[y] || []).forEach(function (ln) { el('polyline', { points: ln.map(function (p) { return p[0] + ',' + (-p[1]); }).join(' '), fill: 'none', 'vector-effect': 'non-scaling-stroke' }, g); });
  });
  var tEls = {}, dots = [];
  T.forEach(function (t) {
    var g = el('g', { class: 'tr', 'data-id': t.id }, gT);
    el('line', { x1: t.p1[0], y1: -t.p1[1], x2: t.p2[0], y2: -t.p2[1], class: 'hit', stroke: 'transparent', 'stroke-width': 12, 'vector-effect': 'non-scaling-stroke' }, g);
    var ln = el('line', { x1: t.p1[0], y1: -t.p1[1], x2: t.p2[0], y2: -t.p2[1], class: 'vis', 'vector-effect': 'non-scaling-stroke' }, g);
    var mx = (t.p1[0] + t.p2[0]) / 2, my = -(t.p1[1] + t.p2[1]) / 2;
    var dot = el('circle', { cx: mx, cy: my, r: 3, class: 'dot' }, g); dots.push(dot);
    tEls[t.id] = { g: g, ln: ln, dot: dot, mx: mx, my: my };
  });
  var labels = [];
  ['Eastern Harbour', 'Corniche Infill', 'Montaza Bay'].forEach(function (s) {
    var ts = T.filter(function (t) { return t.sector === s; }); if (!ts.length) return;
    var mx = ts.reduce(function (a, t) { return a + t.p1[0] + t.p2[0]; }, 0) / (2 * ts.length), my = -ts.reduce(function (a, t) { return a + t.p1[1] + t.p2[1]; }, 0) / (2 * ts.length);
    var tx = el('text', { x: mx - 500, y: my - 900, class: 'slab', 'text-anchor': 'middle' }, gL); tx.textContent = s.toUpperCase(); labels.push(tx);
  });
  var st = document.createElement('style');
  st.textContent = '#map .sh polyline{stroke-width:1.6}#map .sh2018 polyline{stroke:var(--ink3);stroke-dasharray:5 4;opacity:.8}#map .sh2022 polyline{stroke:var(--ink);opacity:.8;stroke-width:2.2}#map .sh2026 polyline{stroke:var(--accent);opacity:.95}' +
    '#map .tr .vis{stroke-width:3;stroke-linecap:round;opacity:.95}#map .tr .dot{stroke:var(--surface);stroke-width:1.5;vector-effect:non-scaling-stroke}#map .tr{cursor:pointer}' +
    '#map .tr.sel .vis{stroke-width:6}#map .tr.sel .dot{stroke:var(--ink);stroke-width:2.5}#map .tr.dim{opacity:.16}' +
    '#map .tr.n1 .vis{stroke:var(--r1)}#map .tr.n1 .dot{fill:var(--r1)}#map .tr.n2 .vis{stroke:var(--r2)}#map .tr.n2 .dot{fill:var(--r2)}#map .tr.n3 .vis{stroke:var(--r3)}#map .tr.n3 .dot{fill:var(--r3)}' +
    '#map .tr.n4 .vis{stroke:var(--r4)}#map .tr.n4 .dot{fill:var(--r4)}#map .tr.n5 .vis{stroke:var(--r5)}#map .tr.n5 .dot{fill:var(--r5)}#map .tr.na .vis{stroke:var(--ink3);stroke-dasharray:4 3;opacity:.7}#map .tr.na .dot{fill:var(--surface);stroke:var(--ink3)}' +
    '#map .slab{font-family:var(--f-head);font-weight:600;letter-spacing:.2em;fill:var(--ink2);opacity:.75;pointer-events:none;paint-order:stroke;stroke:var(--sunk);stroke-width:4px}';
  document.head.appendChild(st);
  function recolor() {
    T.forEach(function (t) {
      var c = 'na';
      if (t.assessed) { if (mode === 'risk') c = 'n' + CLS[t.risk]; else c = t.band === 'HIGH' ? 'n1' : t.band === 'MEDIUM' ? 'n2' : 'n3'; }
      tEls[t.id].g.setAttribute('class', 'tr ' + c + (sel === t.id ? ' sel' : ''));
    });
    var lg = $('#legend');
    lg.innerHTML = (mode === 'risk'
      ? ['VERY_LOW', 'LOW', 'MODERATE', 'HIGH', 'VERY_HIGH'].map(function (k) { return '<span><i class="sw c' + CLS[k] + '"></i>' + CLS_NAME[k] + ' · ' + CLS_DESC[k] + '</span>'; })
      : ['HIGH', 'MEDIUM', 'LOW'].map(function (k, i) { return '<span><i class="sw c' + (i === 0 ? 1 : i === 1 ? 2 : 3) + '"></i>' + k.charAt(0) + k.slice(1).toLowerCase() + ' confidence</span>'; })
    ).join('') + '<span><i class="sw" style="background:none;border:1.5px dashed var(--ink3)"></i>Not assessed</span>';
  }
  function apply() {
    var r = box.getBoundingClientRect(), asp = r.height / Math.max(r.width, 1), h = view.w * asp;
    svg.setAttribute('viewBox', (view.cx - view.w / 2) + ' ' + (view.cy - h / 2) + ' ' + view.w + ' ' + h);
    var ppu = view.w / Math.max(r.width, 1);               // metres per screen pixel
    var rad = Math.max(1.6, 4.2) * ppu; dots.forEach(function (d) { d.setAttribute('r', rad); });
    labels.forEach(function (l) { l.style.fontSize = (15 * ppu) + 'px'; l.style.strokeWidth = (4 * ppu) + 'px'; });
    var nice = [50, 100, 200, 500, 1000, 2000, 5000], len = nice[0]; nice.forEach(function (n) { if (n / ppu < 150) len = n; });
    var sc = $('#scale'); sc.innerHTML = '<i style="width:' + (len / ppu) + 'px"></i>' + (len >= 1000 ? len / 1000 + ' km' : len + ' m');
  }
  function zoomAt(f, px, py) {
    var r = box.getBoundingClientRect(), asp = r.height / r.width, h = view.w * asp;
    var ux = view.cx - view.w / 2 + (px / r.width) * view.w, uy = view.cy - h / 2 + (py / r.height) * h;
    var nw = Math.max(250, Math.min(home.w * 1.4, view.w * f)), k = nw / view.w;
    view.cx = ux - (ux - view.cx) * k; view.cy = uy - (uy - view.cy) * k; view.w = nw; apply();
  }
  function focusOn(ts, pad) {
    if (!ts.length) return; var xs = [], ys = [];
    ts.forEach(function (t) { xs.push(t.p1[0], t.p2[0]); ys.push(-t.p1[1], -t.p2[1]); });
    var r = box.getBoundingClientRect(), asp = r.height / r.width, w = Math.max.apply(0, xs) - Math.min.apply(0, xs), h = Math.max.apply(0, ys) - Math.min.apply(0, ys);
    view.w = Math.max(900, Math.max(w, h / asp) * (pad || 1.25)); view.cx = (Math.max.apply(0, xs) + Math.min.apply(0, xs)) / 2; view.cy = (Math.max.apply(0, ys) + Math.min.apply(0, ys)) / 2; apply();
  }
  var ptrs = {}, last = null, moved = 0;
  box.addEventListener('pointerdown', function (e) { if (e.target.closest('.zoom')) return; box.setPointerCapture(e.pointerId); ptrs[e.pointerId] = { x: e.clientX, y: e.clientY }; last = null; moved = 0; box.classList.add('drag'); });
  box.addEventListener('pointermove', function (e) {
    var ids = Object.keys(ptrs); if (!ptrs[e.pointerId]) { hover(e); return; }
    var r = box.getBoundingClientRect();
    if (ids.length === 2) {
      var o = ids.filter(function (i) { return +i !== e.pointerId; })[0], a = ptrs[o], b = ptrs[e.pointerId];
      var d0 = Math.hypot(a.x - b.x, a.y - b.y); ptrs[e.pointerId] = { x: e.clientX, y: e.clientY }; var d1 = Math.hypot(a.x - e.clientX, a.y - e.clientY);
      if (d0 > 0) zoomAt(d0 / d1, (a.x + e.clientX) / 2 - r.left, (a.y + e.clientY) / 2 - r.top); moved = 9; return;
    }
    var p = ptrs[e.pointerId], dx = e.clientX - p.x, dy = e.clientY - p.y; moved += Math.abs(dx) + Math.abs(dy); ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
    var ppu = view.w / r.width; view.cx -= dx * ppu; view.cy -= dy * ppu; apply(); hideTip();
  });
  function up(e) { var wasTap = moved < 6 && ptrs[e.pointerId]; delete ptrs[e.pointerId]; box.classList.remove('drag'); if (wasTap) { var g = e.target.closest && e.target.closest('.tr'); if (g) select(+g.getAttribute('data-id'), false); } }
  box.addEventListener('pointerup', up); box.addEventListener('pointercancel', function (e) { delete ptrs[e.pointerId]; box.classList.remove('drag'); });
  box.addEventListener('wheel', function (e) { e.preventDefault(); var r = box.getBoundingClientRect(); zoomAt(e.deltaY > 0 ? 1.18 : 1 / 1.18, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  $('#zin').addEventListener('click', function () { var r = box.getBoundingClientRect(); zoomAt(1 / 1.5, r.width / 2, r.height / 2); });
  $('#zout').addEventListener('click', function () { var r = box.getBoundingClientRect(); zoomAt(1.5, r.width / 2, r.height / 2); });
  $('#zhome').addEventListener('click', function () { view = { cx: home.cx, cy: home.cy, w: home.w }; apply(); });
  window.addEventListener('resize', apply);
  var tip = document.createElement('div'); tip.className = 'tip'; document.body.appendChild(tip);
  function hideTip() { tip.style.display = 'none'; }
  function hover(e) {
    var g = e.target.closest && e.target.closest('.tr'); if (!g) { hideTip(); return; }
    var t = byId[+g.getAttribute('data-id')];
    tip.innerHTML = '<b>' + t.code + '</b> · ' + t.sector + '<br>' + (t.assessed ? sgn(t.rate) + ' m/yr · ' + CLS_NAME[t.risk] + ' risk<br>' + t.band.toLowerCase() + ' confidence (' + t.conf.toFixed(2) + ')' : 'Not assessed');
    tip.style.display = 'block'; tip.style.left = Math.min(innerWidth - 270, e.clientX + 14) + 'px'; tip.style.top = (e.clientY + 14) + 'px';
  }
  box.addEventListener('pointerleave', hideTip);
  $$('#lines button').forEach(function (b) { b.addEventListener('click', function () { var y = b.getAttribute('data-y'); showLines[y] = !showLines[y]; b.setAttribute('aria-pressed', showLines[y]); shoreEls[y].style.display = showLines[y] ? '' : 'none'; }); });
  [2018, 2022, 2026].forEach(function (y) { shoreEls[y].style.display = showLines[y] ? '' : 'none'; });
  $$('#modes button').forEach(function (b) { b.addEventListener('click', function () { mode = b.getAttribute('data-m'); $$('#modes button').forEach(function (x) { x.setAttribute('aria-pressed', x === b); }); recolor(); }); });
  $$('#fit button').forEach(function (b) { b.addEventListener('click', function () { var s = b.getAttribute('data-s'); if (s === 'All') { view = { cx: home.cx, cy: home.cy, w: home.w }; apply(); } else focusOn(T.filter(function (t) { return t.sector === s; })); }); });

  /* ----- detail panel ----- */
  function spark(t) {
    var yrs = [2018, 2020, 2022, 2024, 2026], W = 330, H = 150, L = 38, R = 12, Tp = 12, B = 26, pts = [];
    yrs.forEach(function (y) { var v = t.off[y]; if (v !== null && v !== undefined) pts.push([y, v]); });
    if (pts.length < 2) return '<p class="cap">No offsets to plot.</p>';
    var vs = pts.map(function (p) { return p[1]; }).concat([0]), mn = Math.min.apply(0, vs), mxv = Math.max.apply(0, vs), pad = Math.max(2, (mxv - mn) * .15); mn -= pad; mxv += pad;
    function X(y) { return L + (y - 2018) / 8 * (W - L - R); } function Y(v) { return Tp + (1 - (v - mn) / (mxv - mn)) * (H - Tp - B); }
    var n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0; pts.forEach(function (p) { sx += p[0]; sy += p[1]; sxx += p[0] * p[0]; sxy += p[0] * p[1]; });
    var b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n;
    var s = '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Offsets from the 2022 shoreline by year with the fitted line">';
    var ticks = 4, step = (mxv - mn) / ticks;
    for (var i = 0; i <= ticks; i++) { var v = mn + step * i; s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="var(--line)"/><text x="' + (L - 6) + '" y="' + (Y(v) + 3.5) + '" text-anchor="end" font-size="10" fill="var(--ink3)" font-family="var(--f-mono)">' + v.toFixed(Math.abs(mxv - mn) < 8 ? 1 : 0) + '</text>'; }
    s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(0) + '" y2="' + Y(0) + '" stroke="var(--ink3)" stroke-dasharray="3 3"/>';
    yrs.forEach(function (y) { s += '<text x="' + X(y) + '" y="' + (H - 8) + '" text-anchor="middle" font-size="10.5" fill="var(--ink2)" font-family="var(--f-mono)">' + y + '</text>'; });
    s += '<line x1="' + X(2018) + '" y1="' + Y(a + b * 2018) + '" x2="' + X(2026) + '" y2="' + Y(a + b * 2026) + '" stroke="var(--accent)" stroke-width="1.8"/>';
    s += '<polyline fill="none" stroke="var(--ink2)" stroke-width="1" points="' + pts.map(function (p) { return X(p[0]) + ',' + Y(p[1]); }).join(' ') + '"/>';
    pts.forEach(function (p) { var sus = p[0] === 2024 && t.flags.indexOf('SUSPECT_2024') >= 0;
      s += sus ? '<rect x="' + (X(p[0]) - 5) + '" y="' + (Y(p[1]) - 5) + '" width="10" height="10" fill="var(--surface)" stroke="var(--warn)" stroke-width="2" transform="rotate(45 ' + X(p[0]) + ' ' + Y(p[1]) + ')"/>' : '<circle cx="' + X(p[0]) + '" cy="' + Y(p[1]) + '" r="4.2" fill="var(--ink)" stroke="var(--surface)" stroke-width="1.5"/>';
      s += '<title>' + p[0] + ': ' + p[1].toFixed(1) + ' m</title>'; });
    return s + '</svg><p class="cap" style="padding:0 0 4px">Distance of the shoreline from its 2022 position, in metres (positive = seaward). The line is the fitted rate' + (t.flags.indexOf('SUSPECT_2024') >= 0 ? '; the hollow diamond is the audited 2024 point' : '') + '.</p>';
  }
  function detail(t) {
    var d = $('#detail'), h = '<h3>' + t.code + '</h3><div class="sub">' + t.sector + ' · ID ' + t.id + ' in the database</div>';
    h += '<div class="badges">';
    if (t.assessed) {
      h += '<span class="badge c' + CLS[t.risk] + '" style="--c:var(--r' + CLS[t.risk] + ')"><i></i>' + CLS_NAME[t.risk] + ' risk</span><span class="badge"><i style="background:var(--link)"></i>' + t.band.charAt(0) + t.band.slice(1).toLowerCase() + ' confidence ' + t.conf.toFixed(2) + '</span><span class="badge">' + t.trend + '</span>' + (t.sig ? '<span class="badge">Significant</span>' : '<span class="badge">Not significant</span>');
    } else h += '<span class="badge"><i></i>Not assessed</span>';
    t.flags.forEach(function (f) { h += '<span class="badge" style="border-color:var(--warn)">' + f.replace(/_/g, ' ').toLowerCase() + '</span>'; });
    h += '</div>';
    if (t.assessed) {
      h += '<div class="kv"><div><span>Rate · OLS</span><b>' + sgn(t.rate) + ' m/yr</b></div><div><span>Rate · EPR</span><b>' + sgn(t.epr) + ' m/yr</b></div>' +
        '<div><span>Without 2024</span><b>' + sgn(t.rate_x24) + ' m/yr</b></div><div><span>R²</span><b>' + f2(t.r2, 3) + '</b></div>' +
        '<div><span>p-value</span><b>' + f2(t.p, 4) + '</b></div><div><span>Adjusted p (BH)</span><b>' + f2(t.adjp, 3) + '</b></div></div>';
      h += '<h4>Offsets by year</h4>' + spark(t);
      h += '<h4>Why this confidence score</h4><div class="parts">' + PARTS.map(function (p, i) { return '<div><span>' + p[0] + ' <small style="color:var(--ink3)">' + Math.round(p[1] * 100) + '%</small></span><span class="bar"><i style="width:' + (t.parts[i] * 100) + '%"></i></span><em>' + t.parts[i].toFixed(2) + '</em></div>'; }).join('') + '</div>';
    } else {
      h += '<p>' + (EXCL[t.exclusion] || '') + '</p><h4>Offsets by year</h4>' + spark(t);
    }
    h += '<h4>Land / water orientation</h4><p style="margin:0 0 8px;font-size:13.5px">' + (DEC[t.decision] || t.decision) + (t.orientation_original !== t.orientation ? ' (was ' + t.orientation_original.replace(/_/g, ' ').toLowerCase() + ')' : '') + '.</p>';
    if (t.flags.length) h += '<h4>Review notes</h4><ul style="padding-left:18px;margin:0;font-size:13.5px">' + t.flags.map(function (f) { return '<li>' + FLAGS[f] + '</li>'; }).join('') + '</ul>';
    d.innerHTML = h;
  }
  function select(id, pan) {
    sel = id; var t = byId[id]; detail(t); recolor(); $$('#tbl tbody tr').forEach(function (r) { r.classList.toggle('sel', +r.getAttribute('data-id') === id); });
    if (pan) { var e = tEls[id]; view.cx = e.mx; view.cy = e.my; view.w = Math.min(view.w, 2200); apply(); }
    var g = tEls[id].g; g.parentNode.appendChild(g);
    $$('#scatter circle').forEach(function (c) { c.setAttribute('stroke-width', +c.getAttribute('data-id') === id ? 3 : 1); });
  }

  /* ----- table ----- */
  var sortK = 'id', sortD = 1, cols = [
    ['id', 'Transect', function (t) { return t.id; }, function (t) { return '<b style="font-family:var(--f-mono);font-weight:500">' + t.code + '</b>'; }],
    ['sector', 'Sector', function (t) { return t.sector; }, function (t) { return t.sector; }],
    ['rate', 'OLS m/yr', function (t) { return t.assessed ? t.rate : -999; }, function (t) { return t.assessed ? sgn(t.rate) : '–'; }, 1],
    ['epr', 'EPR m/yr', function (t) { return t.assessed ? t.epr : -999; }, function (t) { return t.assessed ? sgn(t.epr) : '–'; }, 1],
    ['risk', 'Risk class', function (t) { return t.assessed ? CLS[t.risk] : 0; }, function (t) { return t.assessed ? '<span class="sw c' + CLS[t.risk] + '"></span>' + CLS_NAME[t.risk] : '<span style="color:var(--ink3)">Not assessed</span>'; }],
    ['conf', 'Confidence', function (t) { return t.assessed ? t.conf : -1; }, function (t) { return t.assessed ? t.conf.toFixed(2) + ' · ' + t.band.toLowerCase() : '–'; }, 1],
    ['flags', 'Flags', function (t) { return t.flags.length; }, function (t) { return t.flags.map(function (f) { return '<span class="pill">' + f.replace(/_/g, ' ').toLowerCase() + '</span>'; }).join(' '); }]
  ];
  var thead = $('#tbl thead'), tbody = $('#tbl tbody');
  thead.innerHTML = '<tr>' + cols.map(function (c) { return '<th data-k="' + c[0] + '"' + (c[4] ? ' class="n"' : '') + ' tabindex="0" role="columnheader">' + c[1] + '</th>'; }).join('') + '</tr>';
  function rows() {
    var fs = $('#fs').value, fr = $('#fr').value, fb = $('#fb').value, ff = $('#ff').value, q = $('#fq').value.trim().toLowerCase();
    var out = T.filter(function (t) {
      if (fs && t.sector !== fs) return false;
      if (fr === 'NA') { if (t.assessed) return false; } else if (fr && t.risk !== fr) return false;
      if (fb && t.band !== fb) return false;
      if (ff === 'ANY' ? !t.flags.length : ff && t.flags.indexOf(ff) < 0) return false;
      if (q && t.code.toLowerCase().indexOf(q) < 0) return false; return true;
    });
    var c = cols.filter(function (x) { return x[0] === sortK; })[0]; out.sort(function (a, b) { var x = c[2](a), y = c[2](b); return (x < y ? -1 : x > y ? 1 : a.id - b.id) * sortD; });
    tbody.innerHTML = out.map(function (t) { return '<tr data-id="' + t.id + '"' + (t.id === sel ? ' class="sel"' : '') + '>' + cols.map(function (c) { return '<td' + (c[4] ? ' class="n"' : '') + '>' + c[3](t) + '</td>'; }).join('') + '</tr>'; }).join('');
    $('#count').textContent = out.length + ' of ' + T.length + ' transects shown';
    var ids = {}; out.forEach(function (t) { ids[t.id] = 1; }); T.forEach(function (t) { tEls[t.id].g.classList.toggle('dim', !ids[t.id]); });
    $$('#tbl th').forEach(function (th) { var on = th.getAttribute('data-k') === sortK; if (on) { th.setAttribute('aria-sort', sortD > 0 ? 'ascending' : 'descending'); th.setAttribute('data-arrow', sortD > 0 ? '▲' : '▼'); } else { th.removeAttribute('aria-sort'); th.removeAttribute('data-arrow'); } });
  }
  thead.addEventListener('click', function (e) { var th = e.target.closest('th'); if (!th) return; var k = th.getAttribute('data-k'); if (k === sortK) sortD = -sortD; else { sortK = k; sortD = 1; } rows(); });
  thead.addEventListener('keydown', function (e) { if (e.key === 'Enter') e.target.click(); });
  tbody.addEventListener('click', function (e) { var tr = e.target.closest('tr'); if (tr) select(+tr.getAttribute('data-id'), true); });
  ['fs', 'fr', 'fb', 'ff'].forEach(function (i) { $('#' + i).addEventListener('change', rows); }); $('#fq').addEventListener('input', rows);
  $('#freset').addEventListener('click', function () { ['fs', 'fr', 'fb', 'ff'].forEach(function (i) { $('#' + i).value = ''; }); $('#fq').value = ''; rows(); });

  /* ----- charts ----- */
  function axisText(g, x, y, s, anchor, size) { var t = el('text', { x: x, y: y, 'text-anchor': anchor || 'middle', 'font-size': size || 10.5, fill: 'var(--ink2)', 'font-family': 'var(--f-mono)' }, g); t.textContent = s; return t; }
  function clsOf(r) { return r >= 2 ? 1 : r >= 1 ? 2 : r >= -1 ? 3 : r >= -2 ? 4 : 5; }
  function hist() {
    var A = T.filter(function (t) { return t.assessed; }), lo = -2.5, hi = 12, bw = 0.5, nb = Math.round((hi - lo) / bw), cnt = []; for (var i = 0; i < nb; i++) cnt.push(0);
    A.forEach(function (t) { var i = Math.min(nb - 1, Math.max(0, Math.floor((t.rate - lo) / bw))); cnt[i]++; });
    var W = 560, H = 230, L = 34, R = 10, Tp = 14, B = 34, mx = Math.max.apply(0, cnt), s = $('#hist'); s.innerHTML = '';
    function X(v) { return L + (v - lo) / (hi - lo) * (W - L - R); } function Y(v) { return Tp + (1 - v / mx) * (H - Tp - B); }
    for (var k = 0; k <= 4; k++) { var v = Math.round(mx * k / 4); el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: 'var(--line)' }, s); axisText(s, L - 6, Y(v) + 3.5, v, 'end'); }
    cnt.forEach(function (c, i) { if (!c) return; var m = lo + (i + .5) * bw, r = el('rect', { x: X(lo + i * bw) + 1, y: Y(c), width: X(lo + (i + 1) * bw) - X(lo + i * bw) - 2, height: Y(0) - Y(c), fill: 'var(--r' + clsOf(m) + ')', rx: 2 }, s); el('title', {}, r).textContent = (lo + i * bw).toFixed(1) + ' to ' + (lo + (i + 1) * bw).toFixed(1) + ' m/yr: ' + c + ' transects'; });
    [-2, -1, 0, 1, 2, 4, 6, 8, 10, 12].forEach(function (v) { axisText(s, X(v), H - 16, v); });
    axisText(s, (L + W - R) / 2, H - 2, 'OLS rate, metres per year'); [-1, 1].forEach(function (v) { el('line', { x1: X(v), x2: X(v), y1: Tp, y2: Y(0), stroke: 'var(--ink3)', 'stroke-dasharray': '3 3' }, s); });
  }
  function scatter() {
    var A = T.filter(function (t) { return t.assessed; }), W = 560, H = 260, L = 38, R = 12, Tp = 14, B = 36, xl = -3, xh = 12, yl = 0.3, yh = 0.8, s = $('#scatter'); s.innerHTML = '';
    function X(v) { return L + (v - xl) / (xh - xl) * (W - L - R); } function Y(v) { return Tp + (1 - (v - yl) / (yh - yl)) * (H - Tp - B); }
    for (var k = 0; k <= 5; k++) { var v = yl + (yh - yl) * k / 5; el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: 'var(--line)' }, s); axisText(s, L - 6, Y(v) + 3.5, v.toFixed(2), 'end'); }
    [-2, -1, 0, 1, 2, 4, 6, 8, 10, 12].forEach(function (v) { axisText(s, X(v), H - 18, v); });
    [-1, 1].forEach(function (v) { el('line', { x1: X(v), x2: X(v), y1: Tp, y2: H - B, stroke: 'var(--ink3)', 'stroke-dasharray': '3 3' }, s); });
    el('line', { x1: L, x2: W - R, y1: Y(0.6), y2: Y(0.6), stroke: 'var(--accent)', 'stroke-dasharray': '5 4' }, s); axisText(s, W - R - 4, Y(0.6) - 5, 'MEDIUM starts at 0.60', 'end', 10).setAttribute('fill', 'var(--accent)');
    axisText(s, (L + W - R) / 2, H - 3, 'OLS rate, metres per year');
    A.forEach(function (t) { var c = el('circle', { cx: X(t.rate), cy: Y(t.conf), r: 4.2, fill: 'var(--r' + CLS[t.risk] + ')', stroke: 'var(--surface)', 'stroke-width': 1, 'data-id': t.id, style: 'cursor:pointer', tabindex: 0 }, s); el('title', {}, c).textContent = t.code + ': ' + sgn(t.rate) + ' m/yr, confidence ' + t.conf.toFixed(2);
      c.addEventListener('click', function () { select(t.id, true); $('#map').scrollIntoView({ behavior: 'smooth', block: 'center' }); }); c.addEventListener('keydown', function (e) { if (e.key === 'Enter') c.dispatchEvent(new Event('click')); }); });
  }
  recolor(); apply(); rows(); hist(); scatter();
  var pre = location.hash.match(/^#t(\d{4})$/); if (pre && byId[+pre[1]]) select(+pre[1], true);
  else select(8, false);
  document.addEventListener('themechange', function () { recolor(); });
})();

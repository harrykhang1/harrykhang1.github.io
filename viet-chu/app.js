/* Page logic for viet-chu/: the drawing square, free drawing with lookup, and one-word practice (blind or guided). */
(function () {
'use strict';
var R = window.Recog, $ = function (id) { return document.getElementById(id); };
var V = '1', GRID = 1024, OUTLINE_URL = 'https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1/';
var LANG = 'vi'; try { LANG = localStorage.getItem('harry-lang') || 'vi'; } catch (e) {}
function L(vi, en) { return LANG === 'en' ? en : vi; }
function han(s) { return Array.from(s).filter(function (c) { return /[\u3400-\u9fff]/.test(c); }); }

/* ---------- Data ---------- */
var model = null, dict = null, modelP = null, dictP = null;
function get(url, kind) { return fetch(url + '?v=' + V).then(function (r) { if (!r.ok) throw new Error(url); return r[kind](); }); }
function loadModel() {
  if (!modelP) modelP = Promise.all([get('chars.txt', 'text'), get('strokes.bin', 'arrayBuffer')]).then(function (a) { model = new R.Model(a[0], a[1]); if (dict) setPrior(); return model; })
    .catch(function (e) { modelP = null; throw e; });
  return modelP;
}
function loadDict() {
  if (!dictP) dictP = get('dict.tsv', 'text').then(function (t) {
    var byHan = Object.create(null), byKey = Object.create(null), all = [];
    t.split('\n').forEach(function (line) {
      var a = line.split('\t'); if (a.length < 5) return;
      var e = { han: a[0], py: a[1], vi: a[2], en: a[3], f: +a[4] || 0, hsk: +a[5] || 0 };
      e.k = pyKey(e.py); all.push(e);
      (byHan[e.han] = byHan[e.han] || []).push(e); (byKey[e.k] = byKey[e.k] || []).push(e);
    });
    dict = { byHan: byHan, byKey: byKey, all: all, keys: Object.keys(byKey) };
    if (model) setPrior(); return dict;
  }).catch(function (e) { dictP = null; throw e; });
  return dictP;
}
function setPrior() { dict.all.forEach(function (e) { if (Array.from(e.han).length === 1) model.prior[e.han] = Math.max(model.prior[e.han] || 0, e.f + (e.hsk ? 7 - e.hsk : 0)); }); }
function loadAll() { return Promise.all([loadModel(), loadDict()]); }
var outlines = {};
function loadOutline(c) {
  if (!outlines[c]) outlines[c] = fetch(OUTLINE_URL + encodeURIComponent(c) + '.json').then(function (r) { if (!r.ok) throw new Error('outline'); return r.json(); })
    .then(function (d) { return (outlines[c].paths = d.strokes.map(function (s) { return new Path2D(s); })); }).catch(function () { delete outlines[c]; return null; });
  return outlines[c];
}
function entry(w) {
  var h = dict && dict.byHan[w]; if (h) return h[0];
  var ok = true, py = Array.from(w).map(function (c) { var x = dict && dict.byHan[c]; if (!x) ok = false; return x ? x[0].py : ''; });
  return { han: w, py: ok ? py.join(' ') : '', vi: '', en: '', built: true };
}
function mean(e) { return e.built ? L('Không có trong từ điển như một từ', 'Not in the dictionary as one word') : (LANG === 'en' ? e.en || e.vi : e.vi || e.en); }

/* ---------- State ---------- */
/* cells: one per character. s = strokes in 0..1 of the square, res = check result, miss = wrong tries in guided mode */
var word = null, mode = 'blind', cells = [newCell()], at = 0, live = null, bad = null, shown = null, shownAt = 0, free = null;
function newCell() { return { s: [], res: null, miss: 0, tries: 0, done: false }; }
function cur() { return cells[at]; }
function guided() { return !!word && mode === 'guide'; }
function target(i) { return word ? Array.from(word.han)[i === undefined ? at : i] : null; }

/* ---------- Drawing square ---------- */
var pad = $('pad'), cv = $('cv'), cx = cv.getContext('2d'), size = 0;
function css(n) { return getComputedStyle(document.documentElement).getPropertyValue(n).trim(); }
function fit() {
  var w = pad.clientWidth, d = Math.min(3, window.devicePixelRatio || 1);
  if (!w) return; size = w;
  if (cv.width !== Math.round(w * d)) { cv.width = cv.height = Math.round(w * d); }
  cx.setTransform(cv.width / w, 0, 0, cv.width / w, 0, 0); draw();
}
function line(c, s, w, z) {
  if (!s.length) return;
  c.lineWidth = w; c.lineCap = c.lineJoin = 'round'; c.beginPath(); c.moveTo(s[0][0] * z, s[0][1] * z);
  if (s.length === 1) c.lineTo(s[0][0] * z + 0.01, s[0][1] * z);
  for (var i = 1; i < s.length - 1; i++) c.quadraticCurveTo(s[i][0] * z, s[i][1] * z, (s[i][0] + s[i + 1][0]) / 2 * z, (s[i][1] + s[i + 1][1]) / 2 * z);
  if (s.length > 1) c.lineTo(s[s.length - 1][0] * z, s[s.length - 1][1] * z);
  c.stroke();
}
/* Where a model character sits in the square: x = ox + mx * k (mx in 0..1 of the 1024 font box). */
var HOME = { ox: 0.06, oy: 0.06, k: 0.88 };
function boxOf(S) { var b = [9, 9, -9, -9]; S.forEach(function (s) { for (var i = 0; i < s.length; i += 2) { b[0] = Math.min(b[0], s[i]); b[1] = Math.min(b[1], s[i + 1]); b[2] = Math.max(b[2], s[i]); b[3] = Math.max(b[3], s[i + 1]); } }); return b; }
function flat(s) { var o = []; s.forEach(function (p) { o.push(p[0], p[1]); }); return o; }
function placeOver(strokes, m) {
  var a = boxOf(strokes.map(flat)), b = boxOf(m.raw), k = Math.max(a[2] - a[0], a[3] - a[1]) / (Math.max(b[2] - b[0], b[3] - b[1]) || 1);
  return { k: k, ox: (a[0] + a[2]) / 2 - k * (b[0] + b[2]) / 2, oy: (a[1] + a[3]) / 2 - k * (b[1] + b[3]) / 2 };
}
function modelStroke(m, i, p, color) {
  var o = outlines[m.c] && outlines[m.c].paths;
  if (o && o[i]) {
    cx.save(); cx.translate(p.ox * size, p.oy * size); var z = p.k * size / GRID; cx.scale(z, -z); cx.translate(0, -900);
    cx.fillStyle = color; cx.fill(o[i]); cx.restore();
  } else { /* outline not loaded: draw the centre line thick instead */
    var s = m.raw[i], q = []; for (var j = 0; j < s.length; j += 2) q.push([p.ox + s[j] * p.k, p.oy + s[j + 1] * p.k]);
    cx.strokeStyle = color; line(cx, q, size * 0.06 * p.k, size);
  }
}
function at2(m, i, j, p) { var s = m.raw[i]; return [(p.ox + s[2 * j] * p.k) * size, (p.oy + s[2 * j + 1] * p.k) * size]; }
function badge(x, y, t) {
  var r = Math.max(9, size * 0.028); cx.fillStyle = css('--warn-line'); cx.beginPath(); cx.arc(x, y, r, 0, 7); cx.fill();
  cx.fillStyle = '#1d1a16'; cx.font = '700 ' + Math.round(r * 1.25) + 'px Outfit, system-ui, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(t, x, y + 0.5);
}
function draw() {
  if (!size) return;
  cx.clearRect(0, 0, size, size);
  cx.strokeStyle = css('--guide'); cx.lineWidth = 1; cx.setLineDash([7, 5]); cx.beginPath();
  [1 / 3, 2 / 3].forEach(function (t) { var p = Math.round(t * size) + 0.5; cx.moveTo(p, 0); cx.lineTo(p, size); cx.moveTo(0, p); cx.lineTo(size, p); });
  cx.stroke(); cx.setLineDash([]);
  var c = cur(), i, m = null, p = HOME, W = Math.max(5, size * 0.024);
  if (guided() && model && (m = model.by[target()])) {
    for (i = 0; i < m.n; i++) modelStroke(m, i, p, css(i === c.s.length ? '--next' : '--ghost'));
  } else if (c.res && c.res.j && c.res.j.m) {
    m = c.res.j.m; var j = c.res.j; /* the answer stands at its full standard size and place (p = HOME), so size and proportion can be compared */
    for (i = 0; i < m.n; i++) modelStroke(m, i, p, j.missing.indexOf(i) >= 0 ? css('--warn-line') : css('--ghost'));
  }
  cx.strokeStyle = css('--ink');
  c.s.forEach(function (s, i) { cx.strokeStyle = c.res && c.res.j && c.res.j.extra.indexOf(i) >= 0 ? css('--warn-line') : css('--ink'); line(cx, s, W, size); });
  if (bad) { cx.strokeStyle = css('--warn-line'); line(cx, bad, W, size); }
  if (live) { cx.strokeStyle = css('--ink'); line(cx, live, W, size); }
  if (guided() && m && c.s.length < m.n && !live) { /* where the next stroke starts and which way it goes */
    i = c.s.length; var a = at2(m, i, 0, p), b = at2(m, i, 1, p), an = Math.atan2(b[1] - a[1], b[0] - a[0]), r = Math.max(9, size * 0.028);
    cx.fillStyle = css('--ok'); cx.beginPath(); cx.moveTo(a[0] + Math.cos(an) * r * 2.1, a[1] + Math.sin(an) * r * 2.1);
    cx.lineTo(a[0] + Math.cos(an + 1.1) * r * 0.95, a[1] + Math.sin(an + 1.1) * r * 0.95); cx.lineTo(a[0] + Math.cos(an - 1.1) * r * 0.95, a[1] + Math.sin(an - 1.1) * r * 0.95); cx.fill();
    cx.beginPath(); cx.arc(a[0], a[1], r, 0, 7); cx.fill();
    cx.fillStyle = css('--tile'); cx.font = '700 ' + Math.round(r * 1.25) + 'px Outfit, system-ui, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle'; cx.fillText(i + 1, a[0], a[1] + 0.5);
  }
  if (c.res && c.res.j && m && !guided() && c.res.j.order.length) c.res.j.order.forEach(function (k) { var q = at2(m, k, 0, p); badge(q[0], q[1], k + 1); });
}
function pt(e) { var r = cv.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; }
var pid = null;
cv.addEventListener('pointerdown', function (e) {
  if (pid !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
  e.preventDefault(); if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
  var c = cur(); bad = null;
  if (guided() && c.done) return;
  if (c.res) { c.res = null; if (!word) { free = null; cells.forEach(function (x) { x.res = null; }); } showResult(); }
  pid = e.pointerId; try { cv.setPointerCapture(pid); } catch (x) {}
  live = [pt(e)]; draw();
});
cv.addEventListener('pointermove', function (e) {
  if (e.pointerId !== pid) return; e.preventDefault();
  var l = e.getCoalescedEvents ? e.getCoalescedEvents() : []; if (!l.length) l = [e];
  l.forEach(function (v) { var p = pt(v), q = live[live.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.004) live.push(p); });
  draw();
});
function up(e) {
  if (e.pointerId !== pid) return; pid = null; var s = live; live = null;
  if (e.type !== 'pointercancel' || s.length > 3) addStroke(s);
  refresh();
}
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
/* iPhone: no page scroll, zoom, text selection or magnifier while drawing */
['touchstart', 'touchmove', 'touchend'].forEach(function (t) { pad.addEventListener(t, function (e) { if (e.cancelable) e.preventDefault(); }, { passive: false }); });
pad.addEventListener('contextmenu', function (e) { e.preventDefault(); });

function strokeLen(s) { var t = 0; for (var i = 1; i < s.length; i++) t += Math.hypot(s[i][0] - s[i - 1][0], s[i][1] - s[i - 1][1]); return t; }
function addStroke(s) {
  var c = cur(), len = strokeLen(s);
  if (len < 0.012) { if (!guided() || c.s.length === 0) return tip(L('Nét ngắn quá, kéo dài thêm một chút.', 'That was too short. Drag a little further.'), 'warn'); }
  if (!guided()) { c.s.push(s); c.thumb = 0; tip(''); return; }
  var m = model && model.by[target()]; if (!m) return;
  var k = c.s.length, v = guideCheck(s, m, k);
  if (v === 'ok') { c.s.push(s); if (c.s.length === m.n) { c.done = true; c.res = { state: 'ok', guide: true }; } tip(''); return; }
  c.miss++; bad = s;
  tip(v === 'rev' ? L('Ngược chiều. Bắt đầu từ chấm số ' + (k + 1) + '.', 'Wrong direction. Start at dot ' + (k + 1) + '.')
    : typeof v === 'number' ? L('Đó là nét ' + (v + 1) + '. Viết nét ' + (k + 1) + ' trước.', 'That is stroke ' + (v + 1) + '. Draw stroke ' + (k + 1) + ' first.')
    : L('Chưa khớp nét ' + (k + 1) + '. Viết lại từ chấm.', 'Not stroke ' + (k + 1) + ' yet. Try again from the dot.'), 'warn');
}
/* Guided mode: does this stroke lie on model stroke k? 'ok', 'rev' (drawn backwards), the number of the stroke it does fit, or 'no'. */
function guideCheck(s, m, k) {
  var U = R.resample(s, R.K), T = m.raw.map(function (t) { var o = new Float32Array(t.length); for (var i = 0; i < t.length; i += 2) { o[i] = HOME.ox + t[i] * HOME.k; o[i + 1] = HOME.oy + t[i + 1] * HOME.k; } return o; });
  var f = R.pair(U, T[k], false), r = R.pair(U, T[k], true), tl = R.slen(T[k]), ul = R.slen(U), lim = 0.075 + 0.11 * Math.min(1, tl);
  var fits = ul > tl * 0.45 && ul < tl * 1.9 + 0.08;
  if (f < lim && f <= r && fits) {
    for (var q = k + 1; q < m.n; q++) if (R.pair(U, T[q], false) < f * 0.45 && f > lim * 0.55) return q;
    return 'ok';
  }
  if (r < lim && r < f && fits) return 'rev';
  var best = lim * 0.8, bi = 'no'; for (q = k + 1; q < m.n; q++) { var d = R.cost(U, T[q]); if (d < best) { best = d; bi = q; } }
  return bi;
}

/* ---------- Checking a drawing against a character ---------- */
function judge(strokes, c, list) {
  var m = model.by[c]; if (!m) return null;
  var U = R.prep(strokes), r = model.compare(U, m), n = U.length, best = 9, bc = null, i;
  list.forEach(function (x) { if (x.c !== c && x.raw < best) { best = x.raw; bc = x.c; } });
  var j = { m: m, c: c, size: sizeOf(strokes, m), cost: r.cost, drawn: n, missing: [], extra: [], order: [], rev: 0, joined: r.joined, like: null, state: 'no' };
  if (r.groups) r.groups.forEach(function (g, i) { if (!g.length) j.extra.push(i); });
  else {
    var used = {}; r.map.forEach(function (k, i) { if (k < 0) j.extra.push(i); else used[k] = i; });
    for (i = 0; i < m.n; i++) if (!(i in used)) j.missing.push(i);
    var a = 0; if (n === m.n) for (i = 0; i < n; i++) a += R.cost(U[i], m.s[i]); a /= n;
    if (!(n === m.n && a < r.cost + 0.015)) { var seq = r.map.filter(function (k) { return k >= 0; }), ok = seq.every(function (k, i) { return !i || k > seq[i - 1]; }); if (!ok) j.order = offOrder(seq); }
    r.map.forEach(function (k, i) { if (k >= 0 && R.slen(m.s[k]) > 0.2 && R.pair(U[i], m.s[k], true) + 0.08 < R.pair(U[i], m.s[k], false)) j.rev++; });
  }
  if (r.groups) { var g2 = {}; r.groups.forEach(function (g) { g.forEach(function (k) { g2[k] = 1; }); }); for (i = 0; i < m.n; i++) if (!g2[i]) j.missing.push(i); }
  var shape = r.cost < 0.15 && r.cost <= best + 0.004, close = r.cost < 0.2 && r.cost <= best + 0.03;
  if (shape && !j.missing.length && !j.extra.length && !j.joined) j.state = 'ok';
  else if (shape || close) j.state = 'near';
  if (!shape) j.like = bc;
  if (j.state === 'no') { j.order = []; j.rev = 0; j.missing = []; j.extra = []; }
  return j;
}
/* How big the drawing is next to the character's own standard size (the faint outline in guided mode): longest side against longest side,
   so 口 and 一 are held to their own size. Only a note, never part of right or wrong. Below SMALL or above BIG it is worth a word. */
var SMALL = 0.75, BIG = 1.3;
function sizeOf(strokes, m) { return placeOver(strokes, m).k / HOME.k; }
/* Strokes that were drawn out of turn: the ones outside the longest run that is in order. */
function offOrder(a) {
  var n = a.length, l = [], p = [], b = 0, i, k;
  for (i = 0; i < n; i++) { l[i] = 1; p[i] = -1; for (k = 0; k < i; k++) if (a[k] < a[i] && l[k] + 1 > l[i]) { l[i] = l[k] + 1; p[i] = k; } if (l[i] > l[b]) b = i; }
  var keep = {}; for (i = b; i >= 0; i = p[i]) keep[a[i]] = 1;
  return a.filter(function (k) { return !keep[k]; });
}
function notes(j) {
  var out = [], n = j.m.n;
  if (j.state === 'no') return out;
  if (j.like && j.state === 'near') out.push(L('Nét trông hơi giống ', 'It also looks a bit like ') + '<b lang="zh-Hans">' + j.like + '</b>.');
  if (j.missing.length) out.push(L('Thiếu ' + j.missing.length + ' nét (tô vàng). Chữ này có ' + n + ' nét.', j.missing.length + ' missing ' + (j.missing.length > 1 ? 'strokes' : 'stroke') + ', in yellow. This one has ' + n + '.'));
  if (j.extra.length) out.push(L('Thừa ' + j.extra.length + ' nét (tô vàng). Chữ này có ' + n + ' nét.', j.extra.length + ' extra ' + (j.extra.length > 1 ? 'strokes' : 'stroke') + ', in yellow. This one has ' + n + '.'));
  if (j.joined) out.push(L('Bạn viết ' + j.drawn + ' nét, chữ chuẩn có ' + n + ' nét: có nét viết liền hoặc thiếu.', 'You drew ' + j.drawn + ' strokes and it has ' + n + ': some are joined or missing.'));
  if (j.order.length) out.push(L('Thứ tự nét chưa đúng. Số vàng là thứ tự chuẩn của nét bị lệch.', 'Stroke order is off. Yellow numbers show where those strokes belong.'));
  if (j.rev) out.push(L(j.rev + ' nét viết ngược chiều.', j.rev + (j.rev > 1 ? ' strokes were' : ' stroke was') + ' drawn backwards.'));
  if (!out.length) out.push(n === 1 ? L('Đúng 1 nét.', 'Right: 1 stroke.') : L('Đủ ' + n + ' nét, đúng thứ tự.', 'All ' + n + ' strokes, in the right order.'));
  if (!j.missing.length && !j.extra.length) {
    if (j.size < SMALL) out.push(L('Chữ còn hơi nhỏ, viết to hơn một chút.', 'A bit small. Write it a little bigger.'));
    else if (j.size > BIG) out.push(L('Chữ hơi to, viết nhỏ lại một chút.', 'A bit big. Write it a little smaller.'));
  }
  return out;
}

/* ---------- Free drawing: which word was it? ---------- */
function lookUp(lists) {
  if (lists.length === 1) return lists[0].map(function (x) { return { han: x.c, cost: x.cost }; });
  /* Word: keep combinations of likely characters, and favour the ones that are real words. */
  var beam = [{ han: '', cost: 0 }];
  lists.forEach(function (l) {
    var next = []; beam.forEach(function (b) { l.slice(0, 10).forEach(function (x) { next.push({ han: b.han + x.c, cost: b.cost + x.cost }); }); });
    next.sort(function (a, b) { return a.cost - b.cost; }); beam = next.slice(0, 1000);
  });
  var top = beam[0], out = beam.map(function (b) { var h = dict.byHan[b.han]; return { han: b.han, word: !!h, cost: b.cost - (h ? 0.05 + 0.0015 * h[0].f : 0) }; })
    .filter(function (b) { return b.word || b.han === top.han; });
  out.sort(function (a, b) { return a.cost - b.cost; });
  return out;
}
function submitFree() {
  var used = cells.filter(function (c) { return c.s.length; });
  if (!used.length) return tip(L('Viết một chữ vào ô trước đã.', 'Draw a character in the square first.'), 'warn');
  cells = used; at = Math.min(at, cells.length - 1);
  var lists = cells.map(function (c) { return model.recognize(c.s, 12); });
  if (lists.some(function (l) { return !l.length || l[0].raw > 0.24; })) {
    free = { none: true, i: lists.findIndex(function (l) { return !l.length || l[0].raw > 0.24; }) }; at = free.i; renderStrip(); return showResult();
  }
  var c = lookUp(lists); free = { lists: lists, cands: c.slice(0, 9), pick: 0 }; pickFree(0);
}
function pickFree(k) {
  free.pick = k; var w = Array.from(free.cands[k].han);
  cells.forEach(function (c, i) { var j = judge(c.s, w[i], free.lists[i]); c.res = { state: j.state, j: j }; loadOutline(w[i]).then(draw); });
  refresh();
}

/* ---------- Locked on a word ---------- */
/* secret: picked from the pinyin list, so the characters stay out of the address too */
function lockOn(e, m, secret) {
  word = e; if (m) mode = m; cells = Array.from(e.han).map(newCell); at = 0; free = null; bad = null; tip('');
  Array.from(e.han).forEach(function (c) { loadOutline(c).then(function () { draw(); }); });
  try { history.replaceState(null, '', secret ? location.pathname + location.search : '#' + encodeURIComponent(e.han)); } catch (x) {}
  refresh();
}
function exit() { word = null; cells = [newCell()]; at = 0; free = null; bad = null; tip(''); try { history.replaceState(null, '', location.pathname + location.search); } catch (x) {} refresh(); }
function setMode(m) { if (mode === m) return; mode = m; cells = cells.map(newCell); at = 0; bad = null; tip(''); refresh(); }
function submitWord() {
  var c = cur(); if (!c.s.length) return tip(L('Viết chữ thứ ' + (at + 1) + ' vào ô trước đã.', 'Draw character ' + (at + 1) + ' in the square first.'), 'warn');
  var j = judge(c.s, target(), model.recognize(c.s, 12)); c.tries++; c.res = { state: j.state, j: j }; tip(''); refresh();
}
function again() { var t = cur().tries; cells[at] = newCell(); cells[at].tries = t; bad = null; tip(''); refresh(); }
function nextOpen() { for (var i = 1; i <= cells.length; i++) { var k = (at + i) % cells.length; if (!cells[k].res) return k; } return -1; }

/* ---------- Views ---------- */
function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function tip(t, k) { var el = $('tip'); el.textContent = t || ''; el.className = 'tip' + (k ? ' ' + k : ''); el.hidden = !t; }
function renderStrip() {
  var st = $('strip'); st.hidden = cells.length < 2; if (st.hidden) { st.innerHTML = ''; return; }
  st.innerHTML = '';
  cells.forEach(function (c, i) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'cell'; b.setAttribute('aria-current', i === at);
    b.setAttribute('aria-label', L('Chữ thứ ', 'Character ') + (i + 1));
    var k = document.createElement('canvas'); k.width = k.height = 104; var x = k.getContext('2d'); x.strokeStyle = css('--ink'); c.s.forEach(function (s) { line(x, s, 4, 104); }); b.appendChild(k);
    if (c.res) { var t = document.createElement('i'); t.className = c.res.state === 'ok' ? 'ok' : 'no'; t.textContent = c.res.state === 'ok' ? '✓' : c.res.state === 'near' ? '~' : '✕'; b.appendChild(t); }
    b.addEventListener('click', function () { at = i; bad = null; tip(''); refresh(); }); st.appendChild(b);
  });
}
function refresh() {
  var c = cur(), g = guided();
  $('lede').textContent = L('Viết một chữ vào ô rồi bấm Kiểm tra, hoặc tìm một từ để luyện.', 'Draw a character and press Submit, or find a word to practice.');
  var wr = document.querySelector('.wrap').classList; wr.toggle('locked', !!word); wr.toggle('multi', cells.length > 1);
  $('lock').hidden = !word;
  if (word) {
    $('lkPy').textContent = word.py; $('lkMean').textContent = mean(word);
    $('mBlind').setAttribute('aria-pressed', !g); $('mGuide').setAttribute('aria-pressed', g);
  }
  $('lkSay').hidden = !('speechSynthesis' in window);
  $('bUndo').disabled = !c.s.length || (g && c.done); $('bClear').disabled = !c.s.length && !(!word && cells.length > 1);
  $('bNext').hidden = !!word; $('bNext').textContent = L('+ Chữ', '+ Next'); $('bNext').setAttribute('aria-label', L('Viết thêm chữ tiếp theo của từ', 'Add the next character of the word')); $('bNext').disabled = !c.s.length || cells.length >= 6;
  $('bGo').hidden = g;
  /* guided: the line under the square counts strokes, unless it is explaining a wrong one */
  if (g && !bad) { var m = model && model.by[target()]; tip(m && !c.done ? L('Nét ' + (c.s.length + 1) + ' / ' + m.n, 'Stroke ' + (c.s.length + 1) + ' of ' + m.n) : ''); }
  renderStrip(); showResult(); draw(); markCurrent();
}
function btn(t, f, p) { var b = document.createElement('button'); b.type = 'button'; b.className = 'btn' + (p ? ' primary' : ''); b.textContent = t; b.addEventListener('click', f); return b; }
function row(bs) { var d = document.createElement('div'); d.className = 'row'; bs.forEach(function (b) { if (b) d.appendChild(b); }); return d; }
function add(h) { var t = document.createElement('template'); t.innerHTML = h; $('res').appendChild(t.content); }
function hit(e) { add('<div class="hit"><div class="han" lang="zh-Hans">' + esc(e.han) + '</div><div class="info"><div class="py">' + esc(e.py) + '</div><div class="mean">' + esc(mean(e)) + '</div></div></div>'); if ('speechSynthesis' in window) { var b = btn('🔊', function () { say(e.han); }); b.className = 'icon'; b.setAttribute('aria-label', L('Nghe', 'Listen')); $('res').querySelector('.hit').appendChild(b); } }
function showResult() {
  var r = $('res'), c = cur(), key; r.innerHTML = '';
  if (word) {
    if (!c.res) { r.hidden = true; return; } r.hidden = false;
    var ch = target(), nx = nextOpen(), all = nx < 0, multi = cells.length > 1;
    if (c.res.guide) {
      add('<div class="verdict ok">' + L('Xong chữ ', 'Finished ') + '<span lang="zh-Hans">' + ch + '</span></div><ul class="notes"><li>' + (c.miss ? L('Viết lại ' + c.miss + ' lần.', c.miss + (c.miss > 1 ? ' retries.' : ' retry.')) : L('Không sai nét nào.', 'No wrong strokes.')) + '</li></ul>');
      r.appendChild(row([!all && btn(L('Chữ tiếp theo', 'Next character'), function () { at = nx; tip(''); refresh(); }, true), all && btn(L('Thử viết mù', 'Try it from memory'), function () { setMode('blind'); }, true), btn(L('Viết lại', 'Again'), again)]));
      return;
    }
    var j = c.res.j, st = j.state;
    add('<div class="verdict ' + st + '">' + (st === 'ok' ? L('Đúng rồi', 'Correct') : st === 'near' ? L('Gần đúng', 'Almost') : L('Chưa đúng', 'Not yet')) + '</div>');
    if (st === 'no') add('<ul class="notes"><li>' + (j.like ? L('Chữ bạn viết giống ', 'What you drew looks like ') + '<b lang="zh-Hans">' + j.like + '</b>. ' : '') + L('Chữ cần viết là ', 'The character is ') + '<b lang="zh-Hans">' + ch + '</b>' + L(' (nét mờ trong ô).', ' (the faint one in the square).') + '</li></ul>');
    else add('<ul class="notes">' + notes(j).map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul>');
    if (all && multi) { var good = cells.filter(function (x) { return x.res.state === 'ok'; }).length; add('<h2>' + L('Cả từ: đúng ' + good + ' / ' + cells.length + ' chữ', 'Whole word: ' + good + ' of ' + cells.length + ' correct') + '</h2>'); }
    r.appendChild(row([!all && btn(L('Chữ tiếp theo', 'Next character'), function () { at = nx; tip(''); refresh(); }, st !== 'no'), btn(L('Viết lại chữ này', 'Draw it again'), again, st === 'no' || (all && st !== 'ok')),
      all && multi && btn(L('Viết lại cả từ', 'Whole word again'), function () { cells = cells.map(newCell); at = 0; tip(''); refresh(); }), st !== 'ok' && btn(L('Xem nét mờ', 'Show guidelines'), function () { var i = at; setMode('guide'); at = i; refresh(); })]));
    return;
  }
  if (!free) { r.hidden = true; return; } r.hidden = false;
  if (free.none) { add('<div class="verdict no">' + L('Chưa nhận ra chữ này', "I can't read this one") + '</div><ul class="notes"><li>' + L('Viết to hơn, tách rõ từng nét rồi thử lại. Hoặc tìm chữ đó ở ô bên dưới.', 'Draw it bigger with separate strokes and try again, or search for it below.') + '</li></ul>'); return; }
  var p = free.cands[free.pick], e = entry(p.han), bad2 = cells.filter(function (x) { return x.res.state !== 'ok'; }).length;
  var clean = !bad2 && !cells.some(function (x) { return x.res.j.order.length || x.res.j.rev || x.res.j.joined; });
  add('<div class="verdict ' + (bad2 ? 'near' : 'ok') + '">' + (clean ? L('Viết đúng', 'Written correctly') : bad2 ? L('Gần đúng', 'Almost right') : L('Đúng chữ, xem lại nét', 'Right character, check the strokes')) + '</div>'); hit(e);
  add('<ul class="notes">' + (cells.length > 1 ? cells.map(function (x, i) { return '<li><b lang="zh-Hans">' + Array.from(p.han)[i] + '</b> ' + (x.res.state === 'no' ? L('chưa giống lắm.', 'does not match well.') : notes(x.res.j).join(' ')) + '</li>'; }) : notes(cells[0].res.j).map(function (t) { return '<li>' + t + '</li>'; })).join('') + '</ul>');
  r.appendChild(row([btn(L('Luyện chữ này', 'Practice this'), function () { lockOn(e); }, true), btn(L('Viết chữ khác', 'Draw another'), exit)]));
  if (free.cands.length > 1) {
    add('<h2>' + L('Bạn định viết chữ khác? Chọn để so lại:', 'Meant another one? Pick it to compare:') + '</h2>');
    var d = document.createElement('div'); d.className = 'cands'; free.cands.forEach(function (x, i) { if (i !== free.pick) d.appendChild(cand(entry(x.han), function () { pickFree(i); })); }); r.appendChild(d);
  }
}
function cand(e, f) { var b = document.createElement('button'); b.type = 'button'; b.className = 'cand'; b.innerHTML = '<b lang="zh-Hans">' + esc(e.han) + '</b><span>' + esc(e.py) + '</span><span>' + esc(cut(mean(e))) + '</span>'; b.addEventListener('click', f); return b; }
function cut(s) { s = s.split(';')[0]; return s.length > 34 ? s.slice(0, 32).replace(/\s\S*$/, '') + '…' : s; }

/* ---------- Search: characters, pinyin (tones optional: pengyou, peng2you, péngyou) or the meaning ---------- */
function pyKey(s) { return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/u:|v/g, 'u').replace(/[^a-z]/g, ''); }
var TONE = { '\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4 };
/* The tones written in pinyin, in order, neutral ones left out: péngyou and peng2you give "2". */
function tones(s) { var o = ''; Array.from(s.normalize('NFD')).forEach(function (c) { if (TONE[c]) o += TONE[c]; else if (c >= '1' && c <= '4') o += c; }); return o; }
/* nü and lü are not nu and lu: 0 when the ü typed (also v or u:) agrees with the word's, 1 when not */
function umOff(q, e) { function um(s) { return (s.toLowerCase().normalize('NFD').replace(/[nl](?:v|u:|u[\u0300-\u0307\u0309-\u036f]*\u0308)/g, '#').match(/#/g) || []).length; } return um(q) === um(e.py) ? 0 : 1; }
function bare(s) { return s.normalize('NFC').toLowerCase(); }
function search(q) {
  q = q.trim(); if (!q) return [];
  var h = han(q).join('');
  if (h) {
    var x = dict.byHan[h], out = x ? x.slice(0, 1) : Array.from(h).length <= 8 ? [entry(h)] : [];
    if (out.length && !Array.from(h).every(function (c) { return model.by[c]; })) return [];
    return out.concat(dict.all.filter(function (e) { return e.han !== h && e.han.indexOf(h) >= 0; }).slice(0, 8));
  }
  var seen = {}, res = [], k = pyKey(q), t = tones(q), viet = /[đăâêôơư\u1ea0-\u1ef9]/i.test(q.normalize('NFC')), i;
  function push(l) { l.forEach(function (e) { if (!seen[e.han] && res.length < 12) { seen[e.han] = 1; res.push(e); } }); }
  function byF(a, b) { return b.f - a.f || (b.hsk ? 7 - b.hsk : 0) - (a.hsk ? 7 - a.hsk : 0); }
  var py = [];
  if (k && !viet && /^[a-zü1-5\s':\u0300-\u036f]*$/i.test(q.normalize('NFD').replace(/u\u0308/g, 'ü'))) {
    py = (dict.byKey[k] || []).slice(); if (t) { var y = py.filter(function (e) { return tones(e.py) === t; }); py = y; }
    py.sort(function (a, b) { return umOff(q, a) - umOff(q, b) || byF(a, b); });
  }
  /* meaning: common and HSK words first, with a lift when the whole gloss matches */
  var w = bare(q), full = [], re = null; try { re = new RegExp('(^|[^\\p{L}])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\p{L}])', 'u'); } catch (e) {}
  if (w.length > 1 || viet) for (i = 0; i < dict.all.length; i++) {
    var e = dict.all[i], v = e.lv || (e.lv = bare(e.vi) || ' '), n = e.le || (e.le = bare(e.en) || ' ');
    if (v.indexOf(w) < 0 && n.indexOf(w) < 0) continue;
    if ((v + '; ' + n.replace(/^to /, '')).split(/[;,]\s*/).indexOf(w) >= 0) full.push([e, 10]); else if (re && (re.test(v) || re.test(n))) full.push([e, v.indexOf(w) === 0 || n.indexOf(w) === 0 ? 4 : 0]);
  }
  var toned = t || /\d/.test(q);
  push(py.filter(function (e) { return e.f > 0 || e.hsk; })); push(toned ? py : []); full = full.map(function (x) { return { e: x[0], s: x[1] + x[0].f + (x[0].hsk ? 8 - x[0].hsk : 0) }; }).sort(function (a, b) { return b.s - a.s; }).map(function (x) { return x.e; });
  push(full.slice(0, 8)); push(py);
  if (k.length > 1 && !viet && !t) { var more = []; dict.keys.forEach(function (x) { if (x !== k && x.indexOf(k) === 0) more = more.concat(dict.byKey[x]); }); push(more.sort(byF).slice(0, 6)); }
  return res;
}
var qEl = $('q'), typeT = 0, composing = false;
function msg(t) { $('msg').textContent = t || ''; $('msg').hidden = !t; }
var LOADING = function () { return L('Đang tải từ điển…', 'Loading the dictionary…'); }, FAILED = function () { return L('Không tải được dữ liệu. Kiểm tra mạng rồi thử lại.', "Couldn't load the data. Check your connection and try again."); };
function suggest() {
  var q = qEl.value; if (!q.trim()) { $('sug').innerHTML = ''; msg(''); return Promise.resolve([]); }
  if (!dict || !model) msg(LOADING());
  return loadAll().then(function () {
    if (qEl.value !== q) return []; var l = search(q), s = $('sug'); s.innerHTML = '';
    msg(l.length ? '' : L('Không tìm thấy từ này.', 'No match for this.'));
    l.forEach(function (e) { s.appendChild(cand(e, function () { choose(e); })); }); return l;
  }).catch(function () { msg(FAILED()); return []; });
}
/* The list goes away once a word is picked, so it can't give the characters away while writing from memory; it is back when the box is used again. */
function choose(e) { clearTimeout(typeT); qEl.blur(); if (han(qEl.value).length) qEl.value = ''; $('sug').innerHTML = ''; msg(''); lockOn(e); scrollTo(0, 0); }
qEl.addEventListener('focus', function () { if (qEl.value.trim() && !$('sug').children.length) suggest(); });
qEl.addEventListener('input', function () { clearTimeout(typeT); typeT = setTimeout(function () { suggest(); }, 160); });
qEl.addEventListener('compositionstart', function () { composing = true; }); qEl.addEventListener('compositionend', function () { composing = false; });
qEl.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (composing || e.isComposing || e.keyCode === 229)) e.stopPropagation(); });
$('form').addEventListener('submit', function (e) { e.preventDefault(); if (composing) return; clearTimeout(typeT); suggest().then(function (l) { if (l.length) choose(l[0]); }); });

/* ---------- Words from the flashcards: pinyin and meaning only, tap one to write it from memory ----------
   The deck is read from the flashcard page itself (its BUILTIN list), plus the words added or deleted there in this browser,
   so a new card shows up here on its own. Same rules as buildWords() in flashcards/index.html. */
var deck = null, deckBad = false, deckWords = [], openLevels = {}, STORE_KEY = 'harry-flashcards-v1';
function loadDeck() {
  return fetch('../flashcards/index.html', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('deck'); return r.text(); }).then(function (t) {
    var a = t.indexOf('var BUILTIN = ['), b = t.indexOf('\n];', a); if (a < 0 || b < 0) throw new Error('deck');
    deck = new Function('return ' + t.slice(a + 14, b + 2))(); deckBad = false;
  }).catch(function () { deckBad = !deck; }).then(buildList);
}
function sameWord(a, b) { var x = pyKey(a.pinyin || ''), y = pyKey(b.pinyin || ''); return a.han === b.han && (!x || !y || x === y); }
function noHan(s) { return String(s || '').replace(/\p{Script=Han}+/gu, '…').trim(); }
function readWords() {
  var st = { added: [], hidden: [] };
  try { var raw = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); if (raw && raw.added && raw.hidden) st = raw; } catch (e) {}
  var mine = st.added.filter(function (w) { return w && w.han; });
  return (deck || []).filter(function (w) {
    return !w.rule && st.hidden.indexOf('b:' + w.han) < 0 && !mine.some(function (m) { return sameWord(m, w); });
  }).concat(mine).map(function (w) {
    var h = (w.han.match(/\p{Script=Han}/gu) || []).join('');
    return { id: w.id || 'b:' + w.han, own: !!w.id, hsk: w.hsk === 0 ? 0 : w.hsk || 1, han: h, py: noHan(w.pinyin) || (dict && h ? entry(h).py : ''), vi: noHan(w.vi), en: noHan(w.en) };
  }).filter(function (w) { return w.han; });
}
function canWrite(h) { return !model || Array.from(h).every(function (c) { return model.by[c]; }); }
function buildList() {
  var box = $('levels'), levels = []; deckWords = readWords(); box.innerHTML = '';
  $('listMsg').textContent = deckBad ? L('Không tải được danh sách từ.', "Couldn't load the word list.") : !deck ? L('Đang tải…', 'Loading…')
    : deckWords.length ? L('Chọn một từ để viết theo trí nhớ.', 'Pick a word to write from memory.') : L('Chưa có từ nào trong thẻ ghi nhớ.', 'No words in your flashcards yet.');
  $('listRetry').hidden = !deckBad;
  deckWords.forEach(function (w) { if (levels.indexOf(w.hsk) < 0) levels.push(w.hsk); });
  levels.sort(function (a, b) { return (a || 99) - (b || 99); });
  levels.forEach(function (l) {
    var d = document.createElement('details'), ul = document.createElement('ul'), items = deckWords.filter(function (w) { return w.hsk === l; });
    d.className = 'level'; d.open = !!openLevels[l]; d.addEventListener('toggle', function () { openLevels[l] = d.open; }); ul.className = 'words';
    d.innerHTML = '<summary><span>' + (l ? 'HSK ' + l : L('Ngoài HSK', 'Not in HSK')) + '</span><span class="n">' + items.length + ' ' + L('từ', items.length === 1 ? 'word' : 'words') + '</span><span class="chev" aria-hidden="true">▾</span></summary>';
    items.forEach(function (w) {
      var li = document.createElement('li'), b = document.createElement('button'), ok = canWrite(w.han); b.type = 'button'; b.disabled = !ok; b.wid = w.id;
      b.innerHTML = '<span class="wp">' + esc(w.py || '…') + (w.own ? '<span class="mine">' + L('mới', 'new') + '</span>' : '') + '</span><span class="wm">' + esc(LANG === 'en' ? w.en || w.vi : w.vi || w.en) + (ok ? '' : L(' (chưa có dữ liệu nét)', ' (no stroke data yet)')) + '</span>';
      b.addEventListener('click', function () { clearTimeout(typeT); qEl.value = ''; $('sug').innerHTML = ''; msg(''); lockOn({ id: w.id, han: w.han, py: w.py, vi: w.vi, en: w.en }, 'blind', true); scrollTo(0, 0); });
      li.appendChild(b); ul.appendChild(li);
    });
    d.appendChild(ul); box.appendChild(d);
  });
  markCurrent();
}
function markCurrent() { Array.prototype.forEach.call(document.querySelectorAll('.words button'), function (b) { if (word && word.id === b.wid) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }); }
$('listRetry').addEventListener('click', loadDeck);
addEventListener('pageshow', function (e) { if (e.persisted) loadDeck(); });
addEventListener('storage', function (e) { if (e.key === STORE_KEY || e.key === null) buildList(); });

/* ---------- Buttons ---------- */
$('bUndo').addEventListener('click', function () { var c = cur(); c.s.pop(); bad = null; if (!word && c.res) { free = null; cells.forEach(function (x) { x.res = null; }); } c.res = null; c.done = false; tip(''); refresh(); });
$('bClear').addEventListener('click', function () { bad = null; tip('');
  if (!word) { free = null; cells.forEach(function (x) { x.res = null; }); if (cells.length > 1) { cells.splice(at, 1); at = Math.max(0, at - 1); } else cells = [newCell()]; } else { cells[at] = newCell(); } refresh(); });
$('bNext').addEventListener('click', function () { free = null; cells.forEach(function (x) { x.res = null; }); cells.splice(at + 1, 0, newCell()); at++; tip(''); refresh(); });
$('bGo').addEventListener('click', function () {
  if (!cur().s.length && !cells.some(function (c) { return c.s.length; })) return word ? submitWord() : submitFree();
  if (!model || !dict) tip(LOADING());
  loadAll().then(function () { tip(''); if (word) submitWord(); else submitFree(); if ($('res').getBoundingClientRect().top > innerHeight - 90) $('res').scrollIntoView({ block: 'center' }); }).catch(function () { tip(FAILED(), 'warn'); });
});
$('lkExit').addEventListener('click', exit); $('mBlind').addEventListener('click', function () { setMode('blind'); }); $('mGuide').addEventListener('click', function () { setMode('guide'); });
$('lkSay').addEventListener('click', function () { if (word) say(word.han); });
function say(t) {
  if (!('speechSynthesis' in window)) return; speechSynthesis.cancel(); var u = new SpeechSynthesisUtterance(t); u.lang = 'zh-CN'; u.rate = 0.8;
  var v = speechSynthesis.getVoices().filter(function (x) { return /^zh[-_]CN/i.test(x.lang); })[0]; if (v) u.voice = v; speechSynthesis.speak(u);
}
if ('speechSynthesis' in window) speechSynthesis.getVoices();

/* ---------- Language, theme, start ---------- */
var each = function (s, f) { Array.prototype.forEach.call(document.querySelectorAll(s), f); };
function applyLang() {
  document.documentElement.lang = LANG;
  [['data-en', 'textContent'], ['data-en-ph', 'placeholder'], ['data-en-label', 'ariaLabel']].forEach(function (p) {
    each('[' + p[0] + ']', function (el) {
      var k = 'vi' + p[1]; if (el[k] === undefined) el[k] = p[1] === 'ariaLabel' ? el.getAttribute('aria-label') : el[p[1]];
      var t = LANG === 'en' ? el.getAttribute(p[0]) : el[k]; if (p[1] === 'ariaLabel') el.setAttribute('aria-label', t); else el[p[1]] = t;
    });
  });
  each('.langsw button', function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-lang') === LANG); });
  if (qEl.value.trim() && dict && !word) suggest(); buildList(); refresh();
}
each('.langsw button', function (b) { b.addEventListener('click', function () { LANG = b.getAttribute('data-lang'); try { localStorage.setItem('harry-lang', LANG); } catch (e) {} tip(''); applyLang(); }); });
if (window.matchMedia) { var mq = matchMedia('(prefers-color-scheme: dark)'); if (mq.addEventListener) mq.addEventListener('change', function () { refresh(); }); }
if (window.ResizeObserver) new ResizeObserver(fit).observe(pad); else addEventListener('resize', fit);
applyLang(); fit(); loadDeck();
loadAll().then(function () { buildList(); if (word && !canWrite(word.han)) exit(); var h = ''; try { h = han(decodeURIComponent(location.hash.slice(1))).join(''); } catch (e) {} if (h && Array.from(h).length <= 8 && Array.from(h).every(function (c) { return model.by[c]; })) lockOn(entry(h)); else refresh(); }).catch(function () {});
window.__write = { state: function () { return { word: word && word.han, mode: mode, at: at, cells: cells, free: free }; }, judge: judge, search: search, model: function () { return model; }, home: HOME };
})();

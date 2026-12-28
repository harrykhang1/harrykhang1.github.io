/* Handwriting recognition for the hanzi drawing page. Runs entirely in the browser.
   Compares the strokes you drew with the centre lines of ~7,300 characters (strokes.bin, made from Make Me a Hanzi)
   by position, shape and direction. Stroke order is not needed to recognize a character; it is checked separately. */
(function (root) {
'use strict';
var K = 6;             // points kept per stroke in strokes.bin
var DIRW = 0.35;       // weight of the stroke's direction next to its position
var MISS = 0.35;       // cost of a stroke that has no partner, before its length is counted
var REV = 0.09;        // extra cost of a stroke drawn backwards

function resample(P, k) {
  var n = P.length, out = new Float32Array(k * 2), L = [0], i;
  for (i = 1; i < n; i++) L.push(L[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  var T = L[n - 1], j = 0;
  for (i = 0; i < k; i++) {
    var t = T * i / (k - 1);
    while (j < n - 2 && L[j + 1] < t) j++;
    var a = P[j], b = P[Math.min(j + 1, n - 1)], d = n > 1 ? (L[j + 1] - L[j]) || 1 : 1, u = n > 1 ? Math.min(1, Math.max(0, (t - L[j]) / d)) : 0;
    out[2 * i] = a[0] + (b[0] - a[0]) * u; out[2 * i + 1] = a[1] + (b[1] - a[1]) * u;
  }
  return out;
}
/* Moves and scales a set of strokes into the unit box, keeping flat characters (一) flat. */
function normalize(S) {
  var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  S.forEach(function (s) { for (var i = 0; i < s.length; i += 2) { x0 = Math.min(x0, s[i]); x1 = Math.max(x1, s[i]); y0 = Math.min(y0, s[i + 1]); y1 = Math.max(y1, s[i + 1]); } });
  var w = x1 - x0, h = y1 - y0, m = Math.max(w, h) || 1;
  // squeeze partly toward a square so a narrow or wide hand still fits
  function sc(v) { var r = v / m; return r < 0.001 ? 1 / m : 1 / (m * Math.pow(Math.max(r, 0.25), 0.55)); }
  var sx = sc(w), sy = sc(h), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return S.map(function (s) { var o = new Float32Array(s.length); for (var i = 0; i < s.length; i += 2) { o[i] = (s[i] - cx) * sx + 0.5; o[i + 1] = (s[i + 1] - cy) * sy + 0.5; } return o; });
}
function slen(s) { var t = 0; for (var i = 2; i < s.length; i += 2) t += Math.hypot(s[i] - s[i - 2], s[i + 1] - s[i - 1]); return t; }
/* Distance of two strokes with K points: average gap between matching points, plus how differently they point. */
function pair(a, b, rev) {
  var d = 0, n = a.length / 2, i, j;
  for (i = 0; i < n; i++) { j = rev ? n - 1 - i : i; d += Math.hypot(a[2 * i] - b[2 * j], a[2 * i + 1] - b[2 * j + 1]); }
  d /= n;
  var ax = a[2 * n - 2] - a[0], ay = a[2 * n - 1] - a[1], bx = b[2 * n - 2] - b[0], by = b[2 * n - 1] - b[1];
  if (rev) { bx = -bx; by = -by; }
  return d + DIRW * Math.hypot(ax - bx, ay - by) / 2;
}
function cost(a, b) { var f = pair(a, b, false), r = pair(a, b, true) + REV; return r < f ? r : f; }

function Model(chars, buf) {
  var B = new Uint8Array(buf), p = 0, M = [];
  Array.from(chars).forEach(function (c) {
    var n = B[p++], S = [];
    for (var i = 0; i < n; i++) { var s = new Float32Array(K * 2); for (var j = 0; j < K * 2; j++) s[j] = B[p++] / 256; S.push(s); }
    M.push({ c: c, n: n, raw: S, s: normalize(S) });
  });
  this.list = M; this.by = Object.create(null); this.prior = Object.create(null);
  for (var i = 0; i < M.length; i++) { M[i].len = M[i].s.map(slen); this.by[M[i].c] = M[i]; }
}
/* Best one-to-one pairing, any order (Hungarian method). C is rows x cols, rows <= cols. Returns col for each row. */
function hungarian(C, n, m) {
  var u = new Float64Array(n + 1), v = new Float64Array(m + 1), p = new Int32Array(m + 1), way = new Int32Array(m + 1), i, j;
  for (i = 1; i <= n; i++) {
    p[0] = i; var j0 = 0, minv = new Float64Array(m + 1).fill(1e9), used = new Uint8Array(m + 1);
    do {
      used[j0] = 1; var i0 = p[j0], delta = 1e9, j1 = 0;
      for (j = 1; j <= m; j++) if (!used[j]) {
        var cur = C[(i0 - 1) * m + j - 1] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (j = 0; j <= m; j++) if (used[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      j0 = j1;
    } while (p[j0] !== 0);
    do { var j2 = way[j0]; p[j0] = p[j2]; j0 = j2; } while (j0);
  }
  var r = new Int32Array(n).fill(-1);
  for (j = 1; j <= m; j++) if (p[j]) r[p[j] - 1] = j - 1;
  return r;
}
function missCost(len) { return MISS * Math.min(1, 0.45 + len); }
/* Pairs drawn strokes U with model strokes T in any order. Returns cost per stroke and the pairing. */
function matchAny(U, T, ul, tl) {
  var n = U.length, m = T.length, N = n + m, C = new Float64Array(N * N), i, j;
  for (i = 0; i < N; i++) for (j = 0; j < N; j++)
    C[i * N + j] = i < n ? (j < m ? cost(U[i], T[j]) : missCost(ul[i])) : (j < m ? missCost(tl[j]) : 0);
  var r = hungarian(C, N, N), sum = 0, map = [];
  for (i = 0; i < N; i++) sum += C[i * N + r[i]];
  for (i = 0; i < n; i++) map.push(r[i] < m ? r[i] : -1);
  return { cost: sum / Math.max(n, m), map: map };
}
function joinPts(list) {
  var P = []; list.forEach(function (s) { for (var i = 0; i < s.length; i += 2) P.push([s[i], s[i + 1]]); });
  return resample(P, K);
}
/* In-order pairing that also allows 2-3 model strokes drawn as one connected stroke. */
function matchJoined(U, T, ul, tl, cache) {
  var n = U.length, m = T.length, D = [], B = [], i, j, k;
  for (i = 0; i <= n; i++) { D.push(new Float64Array(m + 1).fill(1e9)); B.push(new Array(m + 1)); }
  D[0][0] = 0;
  function J(j, k) { var q = j * 4 + k; return cache[q] || (cache[q] = joinPts(T.slice(j, j + k))); }
  for (i = 0; i <= n; i++) for (j = 0; j <= m; j++) {
    var d = D[i][j]; if (d >= 1e9) continue;
    if (i < n && j < m) for (k = 1; k <= 3 && j + k <= m; k++) {
      var c = k === 1 ? cost(U[i], T[j]) : pair(U[i], J(j, k), false) * (1 + 0.35 * (k - 1)) + 0.05 * (k - 1);
      if (d + c < D[i + 1][j + k]) { D[i + 1][j + k] = d + c; B[i + 1][j + k] = k; }
    }
    if (i < n && d + missCost(ul[i]) < D[i + 1][j]) { D[i + 1][j] = d + missCost(ul[i]); B[i + 1][j] = 0; }
    if (j < m && d + missCost(tl[j]) < D[i][j + 1]) { D[i][j + 1] = d + missCost(tl[j]); B[i][j + 1] = -1; }
  }
  var map = [], joined = 0; i = n; j = m;
  while (i > 0 || j > 0) {
    k = B[i][j];
    if (k === -1) j--; else if (k === 0) { map[--i] = []; }
    else { var g = []; for (var q = 0; q < k; q++) g.push(j - k + q); map[--i] = g; j -= k; if (k > 1) joined++; }
  }
  return { cost: D[n][m] / Math.max(n, m), groups: map, joined: joined };
}
/* Shifts and stretches the drawing a little so its paired strokes sit on the model's, then scores again. */
function align(U, T, map) {
  var out = U;
  var sx = 0, sy = 0, tx = 0, ty = 0, n = 0, i, k, a, b;
  for (i = 0; i < U.length; i++) if (map[i] >= 0) { a = U[i]; b = T[map[i]]; for (k = 0; k < a.length; k += 2) { sx += a[k]; sy += a[k + 1]; tx += b[k]; ty += b[k + 1]; n++; } }
  if (n < 6) return out;
  sx /= n; sy /= n; tx /= n; ty /= n;
  var xx = 0, xt = 0, yy = 0, yt = 0;
  for (i = 0; i < U.length; i++) if (map[i] >= 0) { a = U[i]; b = T[map[i]]; for (k = 0; k < a.length; k += 2) { xx += (a[k] - sx) * (a[k] - sx); xt += (a[k] - sx) * (b[k] - tx); yy += (a[k + 1] - sy) * (a[k + 1] - sy); yt += (a[k + 1] - sy) * (b[k + 1] - ty); } }
  var gx = Math.min(1.3, Math.max(0.77, xx > 0.02 ? xt / xx : 1)), gy = Math.min(1.3, Math.max(0.77, yy > 0.02 ? yt / yy : 1));
  return U.map(function (s) { var o = new Float32Array(s.length); for (var k = 0; k < s.length; k += 2) { o[k] = (s[k] - sx) * gx + tx; o[k + 1] = (s[k + 1] - sy) * gy + ty; } return o; });
}
function prep(strokes) { return normalize(strokes.map(function (s) { return resample(s, K); })); }
/* Full comparison of a prepared drawing with one model character. */
Model.prototype.compare = function (U, m) {
  var ul = U.map(slen), a = matchAny(U, m.s, ul, m.len), V = align(U, m.s, a.map), vl = V.map(slen);
  var b = matchAny(V, m.s, vl, m.len); if (b.cost < a.cost) a = b; else { V = U; vl = ul; }
  var res = { c: m.c, cost: a.cost, map: a.map, joined: 0, groups: null };
  if (U.length < m.n) { var g = matchJoined(V, m.s, vl, m.len, {}); if (g.joined && g.cost < a.cost * 0.92) { res.cost = g.cost; res.groups = g.groups; res.joined = g.joined; } }
  res.cost += twin(m.c, U);
  return res;
};
/* 八 and 人 have the same two strokes; what tells them apart is whether they touch. A plain ∧ is 人. */
function twin(c, U) {
  if (U.length !== 2 || '八人入'.indexOf(c) < 0) return 0;
  var a = U[0], b = U[1]; if (b[0] + b[2 * K - 2] < a[0] + a[2 * K - 2]) { a = U[1]; b = U[0]; }
  var gap = 9; for (var i = 0; i < 2 * K; i += 2) gap = Math.min(gap, Math.hypot(a[i] - b[0], a[i + 1] - b[1]), Math.hypot(b[i] - a[0], b[i + 1] - a[1]));
  return c === '八' ? (gap < 0.14 ? 0.07 : 0) : (gap > 0.24 ? 0.07 : 0) + (c === '入' && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.1 ? 0.03 : 0);
}
/* Quick first pass: greedy pairing. */
function quick(U, m, best) {
  var T = m.s, n = U.length, k = T.length, used = new Uint8Array(k), sum = 0, i, j;
  for (i = 0; i < n; i++) {
    var bj = -1, bd = MISS;
    for (j = 0; j < k; j++) if (!used[j]) {
      var a = U[i], b = T[j], q = 2 * K - 2;
      // ends and middle only
      var f = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[q] - b[q]) + Math.abs(a[q + 1] - b[q + 1]);
      var r = Math.abs(a[0] - b[q]) + Math.abs(a[1] - b[q + 1]) + Math.abs(a[q] - b[0]) + Math.abs(a[q + 1] - b[1]) + 0.25;
      var d = ((r < f ? r : f) + Math.abs(a[4] + a[6] - b[4] - b[6]) / 2 + Math.abs(a[5] + a[7] - b[5] - b[7]) / 2) / 3;
      if (d < bd) { bd = d; bj = j; }
    }
    if (bj >= 0) used[bj] = 1;
    sum += bd;
  }
  sum += Math.max(0, k - n) * 0.2;
  return sum / Math.max(n, k);
}
/* Another quick pass: strokes taken in the order they were drawn, skipping ahead when the counts differ. */
function quickOrder(U, m) {
  var T = m.s, n = U.length, k = T.length, a, b, i, sum = 0, q = 2 * K - 2;
  function d(i, j) { a = U[i]; b = T[j]; return (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[q] - b[q]) + Math.abs(a[q + 1] - b[q + 1]) + Math.abs(a[4] + a[6] - b[4] - b[6]) / 2 + Math.abs(a[5] + a[7] - b[5] - b[7]) / 2) / 3; }
  if (n === k) { for (i = 0; i < n; i++) sum += Math.min(0.7, d(i, i)); return sum / n; }
  var j = 0, w = Math.abs(n - k);
  if (w > 3) return 9;
  var prev = [0], cur; for (j = 1; j <= k; j++) prev[j] = j * 0.25;
  for (i = 1; i <= n; i++) {
    cur = [i * 0.25];
    for (j = 1; j <= k; j++) cur[j] = Math.min(prev[j] + 0.25, cur[j - 1] + 0.25, Math.abs(i - j) > w + 1 ? 9 : prev[j - 1] + Math.min(0.7, d(i - 1, j - 1)));
    prev = cur;
  }
  return prev[k] / Math.max(n, k);
}
/* strokes: [[[x, y], ...], ...] in any units, y down. Returns [{c, cost, ...}] best first. */
Model.prototype.recognize = function (strokes, top) {
  var U = prep(strokes), n = U.length, L = this.list, first = [], i, self = this;
  if (!n) return [];
  for (i = 0; i < L.length; i++) {
    var m = L[i];
    if (m.n < n - 1 - (n >> 3) || m.n > n * 1.7 + 1) continue;
    var pr = 0.0006 * (this.prior[m.c] || 0);
    first.push({ m: m, q: quick(U, m) - pr, o: quickOrder(U, m) - pr });
  }
  first.sort(function (a, b) { return a.o - b.o; });
  var pick = first.splice(0, 70);
  first.sort(function (a, b) { return a.q - b.q; });
  var out = pick.concat(first.slice(0, 90)).map(function (f) {
    var r = self.compare(U, f.m); r.raw = r.cost;
    r.cost -= PRIORW * (self.prior[r.c] || 0); return r;
  });
  out.sort(function (a, b) { return a.cost - b.cost; });
  return out.slice(0, top || 12);
};
var PRIORW = 0.0007;   // common characters win close calls (prior is 0-40)
root.Recog = { Model: Model, prep: prep, resample: resample, normalize: normalize, slen: slen, K: K, pair: pair, cost: cost,
  set: function (o) { if ('DIRW' in o) DIRW = o.DIRW; if ('MISS' in o) MISS = o.MISS; if ('PRIORW' in o) PRIORW = o.PRIORW; if ('REV' in o) REV = o.REV; } };
})(typeof window === 'undefined' ? module.exports : window);

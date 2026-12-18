// Points of interest: highest and lowest points, where a curve meets the axes and other curves
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import { curves } from './curves.js?v=50';
import { clamp, GREY, M, UI } from './core.js?v=50';
import { PFS } from './state.js?v=50';
import { rt } from './derived.js?v=50';
import { geom, inR, mx2g, my2g, viewOf } from './geometry.js?v=50';
import { rr, uiText } from './draw.js?v=50';

// ---------- points of interest: highest and lowest points, where a curve meets the axes and other curves ----------
// Worked out for what the grid shows, again only when the curves change. Each: { x, y, a (its line's id), b (the
// other line's, where two meet) }.
function bisect(F, a, b) {
  let fa = F(a);
  if (!Number.isFinite(fa)) return null;
  for (let q = 0; q < 70; q++) {
    const m = (a + b) / 2, fm = F(m);
    if (!Number.isFinite(fm)) return null;
    if ((fm < 0) === (fa < 0)) { a = m; fa = fm; } else b = m;
  }
  return (a + b) / 2;
}
function golden(F, a, b, max) {
  const R = (Math.sqrt(5) - 1) / 2, f = x => { const v = F(x); return Number.isFinite(v) ? (max ? -v : v) : Infinity; };
  let c = b - R * (b - a), d = a + R * (b - a), fc = f(c), fd = f(d);
  for (let q = 0; q < 80; q++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - R * (b - a); fc = f(c); } else { a = c; c = d; fc = fd; d = a + R * (b - a); fd = f(d); }
  }
  return (a + b) / 2;
}
function pois(im, g, z) {
  const r = rt(im), cs = curves(im, g, z);
  if (r.pk === cs.key) return r.pl;
  const st = im.wg.st, an = r.an, s = Object.create(an.scope), V = viewOf(g, st.v), out = [];
  const { xmin, xmax, ymin, ymax, xr, yr } = V;
  const add = p => {
    if (!(p.x >= xmin && p.x <= xmax && p.y >= ymin && p.y <= ymax) || out.length > 400) return;
    if (Math.abs(p.x) < xr * 1e-9) p.x = 0;
    if (Math.abs(p.y) < yr * 1e-9) p.y = 0;
    for (const q of out) if (q.a === p.a && q.b === p.b && Math.abs(q.x - p.x) < xr * 1e-5 && Math.abs(q.y - p.y) < yr * 1e-5) return;
    out.push(p);
  };
  const idOf = i => st.ex[i].id;
  const fnOf = (cv, axis) => {
    const f = an.lines[cv.i].f;
    return a => { if (axis) s.y = a; else s.x = a; try { return f(s); } catch { return NaN; } };
  };
  const C = cs.list.filter(cv => !cv.pt && cv.segs.length);
  for (const cv of C) {
    const id = idOf(cv.i);
    if (cv.kind === 'y' || cv.kind === 'x') {
      // A function: where it's 0, its turning points, and where it meets the other axis.
      const along = cv.kind === 'x', F = fnOf(cv, along), span = along ? xr : yr;
      const P = (a, val) => (along ? { x: val, y: a } : { x: a, y: val });
      let n = 0;
      for (const sg of cv.segs) {
        const A = [], Vv = [];
        for (let j = 0; j + 1 < sg.length; j += 2) { A.push(along ? sg[j + 1] : sg[j]); Vv.push(along ? sg[j] : sg[j + 1]); }
        for (let j = 0; j < A.length && n < 60; j++) {
          if (j + 1 < A.length) {
            if (Vv[j] === 0) { if (Vv[j + 1] !== 0 && (j === 0 || Vv[j - 1] !== 0)) { add({ ...P(A[j], 0), a: id }); n++; } }
            else if (Vv[j + 1] !== 0 && (Vv[j] < 0) !== (Vv[j + 1] < 0)) {
              const x0 = bisect(F, A[j], A[j + 1]);
              if (x0 != null && Math.abs(F(x0)) < span * 1e-6) { add({ ...P(x0, 0), a: id }); n++; }
            }
          }
          if (j > 0 && j + 1 < A.length) {
            const up = Vv[j] > Vv[j - 1] && Vv[j] >= Vv[j + 1], dn = Vv[j] < Vv[j - 1] && Vv[j] <= Vv[j + 1];
            if (up || dn) {
              const am = golden(F, A[j - 1], A[j + 1], up), fv = F(am);
              if (Number.isFinite(fv)) { add({ ...P(am, fv), a: id }); n++; if (Math.abs(fv) < span * 1e-7) add({ ...P(am, 0), a: id }); }
            }
          }
        }
      }
      const f0 = F(0);
      if (Number.isFinite(f0)) add({ ...P(0, f0), a: id });
      delete s.x; delete s.y;
    } else {
      // Drawn with t, or an equation like a circle's: where its line crosses the axes.
      for (const sg of cv.segs) for (let j = 0; j + 3 < sg.length; j += 2) {
        const x0 = sg[j], y0 = sg[j + 1], x1 = sg[j + 2], y1 = sg[j + 3];
        if ((y0 < 0) !== (y1 < 0)) { const t = y0 / (y0 - y1); add({ x: x0 + t * (x1 - x0), y: 0, a: id }); }
        if ((x0 < 0) !== (x1 < 0)) { const t = x0 / (x0 - x1); add({ x: 0, y: y0 + t * (y1 - y0), a: id }); }
      }
    }
  }
  // Where two curves meet.
  if (C.length <= 10) {
    for (let p = 0; p < C.length; p++) for (let q = p + 1; q < C.length; q++) {
      const A = C[p], B = C[q], a = idOf(A.i), b = idOf(B.i);
      if ((A.kind === 'y' || A.kind === 'x') && A.kind === B.kind) {
        const along = A.kind === 'x', FA = fnOf(A, along), FB = fnOf(B, along), span = along ? xr : yr;
        const a0 = along ? ymin : xmin, a1 = along ? ymax : xmax, n = 800, D = t => FA(t) - FB(t);
        let pa = a0, pA = FA(pa), pB = FB(pa), cnt = 0;
        for (let j = 1; j <= n && cnt < 30; j++) {
          const t = a0 + (a1 - a0) * j / n, tA = FA(t), tB = FB(t);
          if ([pA, pB, tA, tB].every(Number.isFinite) && Math.abs(tA - pA) < span * 0.5 && Math.abs(tB - pB) < span * 0.5) {
            const d0 = pA - pB, d1 = tA - tB;
            if (d0 === 0 || (d0 < 0) !== (d1 < 0)) {
              const m = d0 === 0 ? pa : bisect(D, pa, t);
              if (m != null && Math.abs(D(m)) < span * 1e-6) { const v = FA(m); add({ ...(along ? { x: v, y: m } : { x: m, y: v }), a, b }); cnt++; }
            }
          }
          pa = t; pA = tA; pB = tB;
        }
        delete s.x; delete s.y;
      } else crossLines(A, B, V, (x, y) => add({ x, y, a, b }));
    }
  }
  r.pk = cs.key; r.pl = out;
  return out;
}
// Where two drawn lines cross (in graph numbers), found piece by piece.
function crossLines(A, B, V, put) {
  const N = 48, cw = V.xr / N, ch = V.yr / N, cells = new Map();
  const cell = (x, y) => [clamp(Math.floor((x - V.xmin) / cw), 0, N - 1), clamp(Math.floor((y - V.ymin) / ch), 0, N - 1)];
  const each = (cv, fn) => { for (const sg of cv.segs) for (let j = 0; j + 3 < sg.length; j += 2) fn(sg[j], sg[j + 1], sg[j + 2], sg[j + 3]); };
  each(B, (x0, y0, x1, y1) => {
    const [c0, r0] = cell(Math.min(x0, x1), Math.min(y0, y1)), [c1, r1] = cell(Math.max(x0, x1), Math.max(y0, y1));
    if ((c1 - c0) * (r1 - r0) > 64) return;
    for (let c = c0; c <= c1; c++) for (let q = r0; q <= r1; q++) { const k = c * N + q; let l = cells.get(k); if (!l) cells.set(k, l = []); l.push([x0, y0, x1, y1]); }
  });
  let n = 0;
  each(A, (x0, y0, x1, y1) => {
    if (n > 40) return;
    const [c0, r0] = cell(Math.min(x0, x1), Math.min(y0, y1)), [c1, r1] = cell(Math.max(x0, x1), Math.max(y0, y1));
    if ((c1 - c0) * (r1 - r0) > 64) return;
    const seen = new Set();
    for (let c = c0; c <= c1; c++) for (let q = r0; q <= r1; q++) for (const s of cells.get(c * N + q) || []) {
      if (seen.has(s)) continue;
      seen.add(s);
      const [u0, v0, u1, v1] = s, dx = x1 - x0, dy = y1 - y0, ex = u1 - u0, ey = v1 - v0, den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-300) continue;
      const t = ((u0 - x0) * ey - (v0 - y0) * ex) / den, w = ((u0 - x0) * dy - (v0 - y0) * dx) / den;
      if (t >= 0 && t <= 1 && w >= 0 && w <= 1) { put(x0 + t * dx, y0 + t * dy); n++; }
    }
  });
}
// The points kept showing that still match a point of interest (a pin whose curve moved shows no more).
function pinned(im, g, z, P) {
  const st = im.wg.st, V = viewOf(g, st.v), tx = V.xr / 300, ty = V.yr / 300, out = [];
  for (const pin of st.pins || []) {
    let best = null;
    for (const p of P) if (p.a === pin.a && (p.b || null) === (pin.b || null) && Math.abs(p.x - pin.x) < tx && Math.abs(p.y - pin.y) < ty) { best = p; break; }
    if (best) out.push({ pin, p: best });
  }
  return out;
}
function poiText(p, V) {
  const f = (v, span) => M.fmt(Math.abs(v) < span * 1e-9 ? 0 : v, 4);
  return `(${f(p.x, V.xr)}, ${f(p.y, V.yr)})`;
}
// The dots: the pointed-at curve's points (gray rings), the one under the pointer, and those kept showing.
export function drawPois(c, im, g, z) {
  const r = rt(im), st = im.wg.st, v = st.v, k = g.k, V = viewOf(g, v), P = pois(im, g, z), dots = [];
  const pins = pinned(im, g, z, P), pset = new Set(pins.map(q => q.p));
  for (const q of pins) dots.push({ p: q.p, pin: true });
  if (r.focus) for (const p of P) if ((p.a === r.focus || p.b === r.focus) && !pset.has(p)) dots.push({ p, pin: false });
  r.dots = [];
  for (const d of dots) {
    const X = mx2g(g, v, d.p.x), Y = my2g(g, v, d.p.y), hot = r.hot && r.hot.a === d.p.a && r.hot.b === d.p.b && r.hot.x === d.p.x && r.hot.y === d.p.y;
    r.dots.push({ X, Y, p: d.p, pin: d.pin });
    c.beginPath(); c.arc(X, Y, (hot ? 6 : 5) * k, 0, Math.PI * 2);
    if (d.pin || hot) { c.fillStyle = GREY; c.fill(); }
    else { c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2 * k; c.strokeStyle = '#8f8ca3'; c.stroke(); }
    if (d.pin || hot) coordBox(c, g, k, X, Y, poiText(d.p, V), PFS(st) * k);
  }
}
// A point's coordinates in a small white box beside it (to its upper right, or wherever the graph has room).
export function coordBox(c, g, k, X, Y, t, fs) {
  c.font = `600 ${fs}px ${UI}`;
  const pad = fs * 0.46, tw = c.measureText(t).width + 2 * pad, th = fs * 1.7, gap = 7 * k + fs * 0.15;
  let bx = X + gap, by = Y - th - gap;
  if (bx + tw > g.graph[0] + g.graph[2] - 4 * k) bx = X - tw - gap;
  if (by < g.graph[1] + 4 * k) by = Y + gap;
  rr(c, bx, by, tw, th, fs * 0.38); c.fillStyle = 'rgba(255,255,255,0.95)'; c.fill();
  c.lineWidth = k; c.strokeStyle = '#cfcbe0'; c.stroke();
  uiText(c, t, bx + pad, by + th / 2, fs, GREY, 600);
}
// The curve nearest a board point (within a few screen points), or null: its line's id.
export function nearCurve(im, x, y, z) {
  const r = rt(im), g = r.g, cs = r.cs;
  if (!g || !cs || !inR(x, y, g.graph)) return null;
  const v = im.wg.st.v, lim = 10 / z;
  let best = lim * lim, id = null;
  for (const cv of cs.list) {
    if (cv.pt) continue;
    for (const sg of cv.segs) {
      let px = mx2g(g, v, sg[0]), py = my2g(g, v, sg[1]);
      for (let j = 2; j + 1 < sg.length; j += 2) {
        const qx = mx2g(g, v, sg[j]), qy = my2g(g, v, sg[j + 1]), dx = qx - px, dy = qy - py, L2 = dx * dx + dy * dy;
        const t = L2 ? clamp(((x - px) * dx + (y - py) * dy) / L2, 0, 1) : 0, ex = px + t * dx - x, ey = py + t * dy - y, d = ex * ex + ey * ey;
        if (d < best) { best = d; id = im.wg.st.ex[cv.i].id; }
        px = qx; py = qy;
      }
    }
  }
  return id;
}
// The pointer moved over the graph (or left it: x is NaN): which curve's points show, and which dot is under it.
// Returns true when that changed.
export function hoverAt(im, x, y, z) {
  const r = rt(im), was = JSON.stringify([r.focus, r.hot]);
  r.hot = null;
  if (Number.isFinite(x)) {
    const dot = dotAt(im, x, y, z);
    // A point just clicked off stays off until the pointer leaves it.
    if (dot) { if (!(r.quiet && samePoi(r.quiet, dot.p))) { r.quiet = null; r.hot = dot.p; } }
    else { r.quiet = null; r.focus = nearCurve(im, x, y, z); }
  } else { r.focus = null; r.quiet = null; }
  return JSON.stringify([r.focus, r.hot]) !== was;
}
const samePoi = (p, q) => p.a === q.a && (p.b || null) === (q.b || null) && p.x === q.x && p.y === q.y;
export function focus(im, id) { const r = rt(im), was = r.focus; r.focus = id || null; return was !== r.focus; }
export function dotAt(im, x, y, z) {
  const r = rt(im), lim = Math.max(9 / z, 7 * im.wg.k);
  let best = null, bd = lim * lim;
  for (const d of r.dots) { const q = (d.X - x) ** 2 + (d.Y - y) ** 2; if (q <= bd) { bd = q; best = d; } }
  return best;
}
// A dot clicked: its coordinates stay showing (for both), or stop showing if they were.
export function togglePin(im, p) {
  const st = im.wg.st, r = rt(im), g = r.g;
  if (!g) return;
  const V = viewOf(g, st.v), tx = V.xr / 300, ty = V.yr / 300;
  st.pins = st.pins || [];
  const j = st.pins.findIndex(q => q.a === p.a && (q.b || null) === (p.b || null) && Math.abs(q.x - p.x) < tx && Math.abs(q.y - p.y) < ty);
  if (j >= 0) { st.pins.splice(j, 1); r.hot = null; r.quiet = p; }      // its coordinates go now, not when the pointer moves off
  else { const q = { a: p.a, x: p.x, y: p.y }; if (p.b) q.b = p.b; st.pins.push(q); if (st.pins.length > 40) st.pins.shift(); }
}
// A line's equation changed (or it went): its kept points go.
export function dropPins(st, id) { if (st.pins) st.pins = st.pins.filter(q => q.a !== id && q.b !== id); }
// After a slider moves: kept points on the grid that no longer match a point of interest go.
export function prunePins(im) {
  const st = im.wg.st, r = rt(im);
  if (!st.pins || !st.pins.length || !r.g) return 0;
  const g = geom(im, null, {}), z = r.z || 1, V = viewOf(g, st.v), P = pois(im, g, z), ok = new Set(pinned(im, g, z, P).map(q => q.pin)), n = st.pins.length;
  st.pins = st.pins.filter(q => ok.has(q) || !(q.x >= V.xmin && q.x <= V.xmax && q.y >= V.ymin && q.y <= V.ymax));
  return n - st.pins.length;
}

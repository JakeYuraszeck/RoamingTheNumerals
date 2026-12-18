// Curves
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import { viewOf } from './geometry.js?v=51';
import { clamp, M } from './core.js?v=51';
import { hiddenAt, walk } from './state.js?v=51';
import { rt } from './derived.js?v=51';
import { trVals } from './changes.js?v=51';

// ---------- curves ----------
// Sampled in graph numbers, again only when the lines, the view or the size change.
// The ends of a piecewise function's pieces: at each place it goes from one piece to the next, a filled dot where
// the point itself belongs to a piece, an open one where a piece stops short of it; none where they simply join.
// cuts: [a before, a after, the piece before]; at(a): the value there (pwMark() then says which piece). Returns
// [[a, value, open]].
function pieceEnds(cuts, at, eps, tol) {
  const out = [], fin = Number.isFinite, pick = a => { const v = at(a); return [v, M.pwMark()]; };
  for (const [b0, b1, p0] of cuts) {
    let lo = b0, hi = b1;
    for (let q = 0; q < 60 && hi - lo > eps * 1e-3; q++) { const m = (lo + hi) / 2; if (pick(m)[1] === p0) lo = m; else hi = m; }
    // The boundary: the simplest number between lo and hi (x < 3 ends at 3, not 2.9999999).
    let c = hi;
    for (let d = 0; d <= 12; d++) { const f = 10 ** d, q = Math.ceil(lo * f) / f; if (q <= hi) { c = q; break; } }
    const [yc, pc] = pick(c), [yl, pl] = pick(c - eps), [yr, pr] = pick(c + eps);
    const inL = fin(yc) && pc === pl, inR = fin(yc) && pc === pr, near = (u, w) => fin(u) && fin(w) && Math.abs(u - w) < tol;
    if ((inL || inR) && near(yl, yr)) continue;                      // the pieces meet: no dots
    if (inL || inR) {
      out.push([c, yc, false]);
      const other = inL ? yr : yl;
      if (fin(other) && !near(other, yc)) out.push([c, other, true]);
    } else {
      if (fin(yl)) out.push([c, yl, true]);
      if (fin(yr) && !near(yr, yl)) out.push([c, yr, true]);
    }
  }
  return out;
}
export function curves(im, g, z) {
  const r = rt(im), st = im.wg.st, v = st.v, an = r.an, W = walk(st);
  const key = JSON.stringify([r.key, v, Math.round(g.graph[2]), Math.round(g.graph[3]), Math.round(Math.log2(z) * 2), st.ex.map((e, i) => (hiddenAt(st, i, W) ? 1 : 0) + (e.tr ? e.tr.join() : '') + e.c)]);   // a line's color too: it can change
  const hit = r.cc.get(key);
  if (hit) return hit;
  const out = { key, list: [] };
  const { xmin, xmax, ymin, ymax, xr, yr } = viewOf(g, v), scope = an.scope;
  const nx = clamp(Math.round(g.graph[2] * z * 1.5), 200, 2400), ny = clamp(Math.round(g.graph[3] * z * 1.5), 200, 2400);
  out.nx = nx; out.ny = ny;
  const s = Object.create(scope);
  const lim = 50 * Math.max(xr, yr);
  an.lines.forEach((L, i) => {
    const e = st.ex[i];
    if (!e || hiddenAt(st, i, W)) return;
    const fn = L.kind === 'y' || (L.kind === 'fn' && L.plot) ? L.f : L.kind === 'x' ? L.f : null;
    if (fn) {
      const alongY = L.kind === 'x';
      const a0 = alongY ? ymin : xmin, a1 = alongY ? ymax : xmax, n = alongY ? ny : nx, span = alongY ? xr : yr;
      const segs = [];
      let cur = null, pa = NaN, pv = NaN, pp = 0;
      const at = a => { if (alongY) s.y = a; else s.x = a; M.pwMark(); try { return fn(s); } catch { return NaN; } };
      const cuts = [];                    // where a piecewise function goes from one piece to the next: [a before, a after]
      for (let j = 0; j <= n; j++) {
        const a = a0 + (a1 - a0) * j / n, val = at(a), pc = M.pwMark();
        const ok = Number.isFinite(val);
        if (j && pc !== pp && cuts.length < 40) cuts.push([pa, a, pp]);
        if (ok && cur && pc !== pp) { segs.push(cur); cur = null; }     // a piecewise function: the next piece
        if (ok && cur && Number.isFinite(pv) && Math.abs(val - pv) > span * 0.5) {
          // A big jump: a break (tan at 90°) unless the middle lies between.
          const mid = at((a + pa) / 2);
          if (!(Number.isFinite(mid) && mid >= Math.min(val, pv) - span * 0.01 && mid <= Math.max(val, pv) + span * 0.01)) { segs.push(cur); cur = null; }
        }
        if (ok) {
          const c = clamp(val, -lim + (alongY ? (xmin + xmax) / 2 : (ymin + ymax) / 2), lim + (alongY ? (xmin + xmax) / 2 : (ymin + ymax) / 2));
          if (!cur) cur = [];
          if (alongY) cur.push(c, a); else cur.push(a, c);
        } else if (cur) { segs.push(cur); cur = null; }
        pa = a; pv = val; pp = pc;
      }
      if (cur) segs.push(cur);
      const ends = pieceEnds(cuts, at, (a1 - a0) * 1e-9, span * 1e-6);
      delete s.x; delete s.y;
      out.list.push({ i, kind: L.kind === 'fn' ? 'y' : L.kind, c: e.c, segs, ends: ends.map(([a, val, open]) => (alongY ? [val, a, open] : [a, val, open])) });
    } else if (L.kind === 'param') {
      // (f(t), g(t)) for t from lo to hi.
      const [t0, t1] = trVals(im, i), n = 1200, segs = [];
      if (!Number.isFinite(t0) || !Number.isFinite(t1)) return;
      let cur = null, px = NaN, py = NaN;
      for (let j = 0; j <= n; j++) {
        s.t = t0 + (t1 - t0) * j / n;
        let X, Y;
        try { X = L.px(s); Y = L.py(s); } catch { X = NaN; }
        const ok = Number.isFinite(X) && Number.isFinite(Y);
        if (ok && cur && (Math.abs(X - px) > xr * 0.5 || Math.abs(Y - py) > yr * 0.5)) { segs.push(cur); cur = null; }
        if (ok) { if (!cur) cur = []; cur.push(clamp(X, xmin - lim, xmax + lim), clamp(Y, ymin - lim, ymax + lim)); }
        else if (cur) { segs.push(cur); cur = null; }
        px = X; py = Y;
      }
      if (cur) segs.push(cur);
      delete s.t;
      out.list.push({ i, kind: 'param', c: e.c, segs });
    } else if (L.kind === 'implicit') {
      const cols = clamp(Math.round(g.graph[2] * z / 5), 40, 220), rows = clamp(Math.round(g.graph[3] * z / 5), 30, 180);
      const F = new Float64Array((cols + 1) * (rows + 1));
      for (let j = 0; j <= rows; j++) for (let q = 0; q <= cols; q++) {
        s.x = xmin + xr * q / cols; s.y = ymax - yr * j / rows;
        let f; try { f = L.F(s); } catch { f = NaN; }
        F[j * (cols + 1) + q] = f;
      }
      const segs = [], dx = xr / cols, dy = yr / rows;
      const lerp = (a, b) => (Math.abs(a - b) < 1e-300 ? 0.5 : a / (a - b));
      for (let j = 0; j < rows; j++) for (let q = 0; q < cols; q++) {
        const i0 = j * (cols + 1) + q, a = F[i0], b = F[i0 + 1], c = F[i0 + cols + 2], d = F[i0 + cols + 1];
        if (![a, b, c, d].every(Number.isFinite)) continue;
        const x0 = xmin + q * dx, y0 = ymax - j * dy, pts = [];
        if ((a > 0) !== (b > 0)) pts.push(x0 + lerp(a, b) * dx, y0);
        if ((b > 0) !== (c > 0)) pts.push(x0 + dx, y0 - lerp(b, c) * dy);
        if ((d > 0) !== (c > 0)) pts.push(x0 + lerp(d, c) * dx, y0 - dy);
        if ((a > 0) !== (d > 0)) pts.push(x0, y0 - lerp(a, d) * dy);
        if (pts.length === 4) segs.push(pts.slice(0, 4));
        else if (pts.length === 8) { segs.push(pts.slice(0, 4)); segs.push(pts.slice(4, 8)); }
      }
      delete s.x; delete s.y;
      out.list.push({ i, kind: 'implicit', c: e.c, segs, thin: true });
    } else if (L.kind === 'point') {
      let px = NaN, py = NaN;
      try { px = L.px(s); py = L.py(s); } catch { /* not a point */ }
      if (Number.isFinite(px) && Number.isFinite(py)) out.list.push({ i, kind: 'point', c: e.c, pt: [px, py] });
    }
  });
  if (r.cc.size > 4) r.cc.delete(r.cc.keys().next().value);   // the board, the mini map, page pictures
  r.cc.set(key, out);
  return out;
}

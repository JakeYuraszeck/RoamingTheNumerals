// Where everything is on the graph (board units), sliders, and grid steps
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import { DH, listGeom, MC, TB } from './list.js?v=51';
import { clamp, M, UI } from './core.js?v=51';
import { ES, NAME } from './state.js?v=51';
import { canOf, locOf, rt } from './derived.js?v=51';
import { barButtons } from './draw.js?v=51';

// ---------- where everything is on the graph (board units) ----------
// The graph's own rectangle is the top bar and the grid. The list, when it's under the grid, hangs below that,
// as long as it needs to be.
export function geom(im, edit, o = {}) {
  // u: the size of the graph's own controls (its title, buttons, the list's header), which the teacher can change.
  const k = im.wg.k, st = im.wg.st, u = k * ES(st);
  const w = im.w, h = im.h, tb = Math.min(TB * u, h * 0.4);
  const g = { k, u, top: [im.x, im.y, w, tb], graph: [im.x, im.y + tb, w, h - tb] };
  MC.font = `700 ${15 * u}px ${UI}`;
  g.title = [im.x + 6 * u, im.y + 6 * u, clamp(MC.measureText(NAME(st)).width + 18 * u, 120 * u, Math.max(120 * u, w - 200 * u)), tb - 12 * u];
  if (st.calc) {
    // A calculator: the top bar, and the list filling the rest (scrolling inside it).
    const top = im.y + tb, hh = Math.max(0, h - tb), ed = edit && edit.where === 'dock' ? edit : null, can = canOf(im, o);
    let lg = listGeom(im, [im.x, top, w, 1e9], k, st.sc || 0, ed, can, !o.host);
    const max = Math.max(0, (lg.total - hh) / k);
    if ((st.sc || 0) > max) lg = listGeom(im, [im.x, top, w, 1e9], k, max, ed, can, !o.host);
    lg.rect[3] = hh;
    g.calc = true; g.graph = [im.x, top, 0, 0]; g.list = lg; g.dock = [im.x, top, w, hh]; g.dkb = [];
    return g;
  }
  if (locOf(im) === 'dock') {
    const top = im.y + h + DH * u, ed = edit && edit.where === 'dock' ? edit : null, can = canOf(im, o);
    let lg = null, vis = 0;
    if (st.dk) {
      lg = listGeom(im, [im.x, top, w, 1e9], k, st.sc || 0, ed, can, !o.host);
      vis = st.dh != null ? Math.min(st.dh * k, lg.total) : lg.total;
      const max = Math.max(0, (lg.total - vis) / k);
      if ((st.sc || 0) > max) lg = listGeom(im, [im.x, top, w, 1e9], k, max, ed, can, !o.host);
      lg.rect[3] = vis;
      // Its bottom edge (the teacher's): drag it to make the list taller or shorter.
      if (o.host) g.grip = [im.x, top + vis - 7 * k, w, 14 * k];
    }
    g.dock = [im.x, im.y + h, w, DH * u + vis];
    g.list = lg;
    // Its buttons (the teacher's), from the right.
    g.dkb = [];
    if (o.host) {
      const n = st.ex.filter(e => !e.fd && e.s.trim()).length;
      MC.font = `700 ${13 * u}px ${UI}`;
      const x0 = im.x + 14 * u + MC.measureText(`Equations${n ? ` (${n})` : ''}`).width + 10 * u;
      g.dkb = barButtons([['dkpanel', 'To panel'], ['dkapart', 'Own window'], ['dkfold', st.dk ? 'Hide' : 'Show']], im.x + w - 8 * u, x0, g.dock[1] + 5 * u, DH * u - 10 * u, u);
    }
  }
  // Zoom buttons in the grid's top right.
  // Zoom buttons: as big as the controls, but never longer than the grid is tall.
  const zu = g.zu = Math.max(k * 0.5, Math.min(u, g.graph[3] / 122));
  const bs = 30 * zu, bx = g.graph[0] + g.graph[2] - bs - 10 * zu, by = g.graph[1] + 10 * zu;
  g.zin = [bx, by, bs, bs]; g.zout = [bx, by + bs + 6 * zu, bs, bs]; g.home = [bx, by + 2 * (bs + 6 * zu), bs, bs];
  return g;
}
export const inR = (x, y, r, pad = 0) => !!r && x >= r[0] - pad && x <= r[0] + r[2] + pad && y >= r[1] - pad && y <= r[1] + r[3] + pad;
// Everything the graph covers on the board: its rectangle, the list under it, and its labels. [x0, y0, x1, y1]
export function extent(im, o) {
  let x0 = im.x, y0 = im.y, x1 = im.x + im.w, y1 = im.y + im.h;
  if (im.wg.type === 'graph') {
    const g = geom(im, null, o);
    if (g.dock) y1 = Math.max(y1, g.dock[1] + g.dock[3]);
    for (const b of rt(im).lbx) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  }
  return [x0, y0, x1, y1];
}
// Is a board point on the graph somewhere (its rectangle, the list under it, a label)?
export function covers(im, x, y, edit, o) {
  if (x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h) return true;
  if (im.wg.type !== 'graph') return false;
  if (rt(im).lbx.some(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)) return true;
  const g = geom(im, edit, o);
  return !!g.dock && inR(x, y, g.dock);
}

// Board point <-> graph number.
export const gx2m = (g, v, bx) => v.cx + (bx - (g.graph[0] + g.graph[2] / 2)) / v.sx;
export const gy2m = (g, v, by) => v.cy - (by - (g.graph[1] + g.graph[3] / 2)) / v.sy;
export const mx2g = (g, v, mx) => g.graph[0] + g.graph[2] / 2 + (mx - v.cx) * v.sx;
export const my2g = (g, v, my) => g.graph[1] + g.graph[3] / 2 - (my - v.cy) * v.sy;
// What the grid shows, in graph numbers.
export function viewOf(g, v) {
  const xmin = gx2m(g, v, g.graph[0]), xmax = gx2m(g, v, g.graph[0] + g.graph[2]);
  const ymax = gy2m(g, v, g.graph[1]), ymin = gy2m(g, v, g.graph[1] + g.graph[3]);
  return { xmin, xmax, ymin, ymax, xr: xmax - xmin, yr: ymax - ymin };
}
// How graph numbers land on the board: x = ox + mx * Lx, y = oy + my * Ly (for writing on the grid).
export function frame(im, edit, o) {
  const g = geom(im, edit, o), v = im.wg.st.v;
  return { ox: g.graph[0] + g.graph[2] / 2 - v.cx * v.sx, oy: g.graph[1] + g.graph[3] / 2 + v.cy * v.sy, Lx: v.sx, Ly: -v.sy, clip: g.graph.slice() };
}

// ---------- sliders ----------
export function slRange(st, name, val) {
  const r = st.sl[name];
  if (r) return [Math.min(r[0], val), Math.max(r[1], val)];
  const m = Math.max(10, Math.ceil(Math.abs(val) / 10) * 10);
  return [-m, m];
}
// A value for a spot on the track, rounded to a step that suits the range (−10 to 10: tenths).
export function slValue(lo, hi, f) {
  const v = lo + clamp(f, 0, 1) * (hi - lo), step = Math.pow(10, Math.floor(Math.log10((hi - lo) / 100)));
  return Math.round(v / step) * step;
}
export const numText = v => M.fmt(v, 6).replace('−', '-');

// ---------- grid steps ----------
function niceStep(px, target) {
  const raw = target / px, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
  const n = m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10;
  return { step: n * p, minor: n === 2 ? 4 : 5 };
}
// A step typed in the settings (pi/2, 0.5, 2π...), or the automatic one when it's blank, can't be read, or would
// draw far too many lines. { step, minor, pi (count in π) }
const stepCache = new Map();
export function stepFor(t, px, k, span) {
  if (t) {
    let v = stepCache.get(t);
    if (v === undefined) {
      const L = M.analyze([t]).lines[0];
      v = L && L.kind === 'value' && Number.isFinite(L.value) && L.value > 0 ? L.value : null;
      stepCache.set(t, v);
    }
    if (v && span / v <= 2000) { const pi = /π|pi/i.test(t); return { step: v, minor: pi ? 4 : 5, pi }; }
  }
  return niceStep(px, 90 * k);
}
// A number as a part of π: π/2, 3π/4, −2π (a plain number when it isn't one).
export function piLabel(v) {
  const f = v / Math.PI;
  for (let d = 1; d <= 12; d++) {
    const n = Math.round(f * d);
    if (Math.abs(f * d - n) > 1e-6) continue;
    if (n === 0) return '0';
    let a = Math.abs(n), b = d, x = a, y = b;
    while (y) [x, y] = [y, x % y];
    a /= x; b /= x;
    return (n < 0 ? '−' : '') + (a === 1 ? '' : a) + 'π' + (b === 1 ? '' : '/' + b);
  }
  return M.fmt(v, 4);
}
export function label(v, step) {
  if (Math.abs(v) < step * 1e-6) return '0';
  const a = Math.abs(v);
  if (a >= 1e6 || a < 1e-5) return v.toExponential(1).replace('-', '−').replace('e+', 'e');
  const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return String(+v.toFixed(d)).replace('-', '−');      // 2, not 2.0, among 1.6 and 2.4
}

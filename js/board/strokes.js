// Strokes, and which picture page a stroke is written on
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { cleanLy, MAX_PAGES, strokes } from './board-state.js?v=51';
import { shared } from './shared.js?v=51';
import { COLOR_SET, COLORS } from './settings.js?v=51';
import { clamp, num, numArr, r2 } from './helpers.js?v=51';
import { contentRect, imageAt, images } from './pictures.js?v=51';
import { isEqs, isGraph, wgAt, wgBoardList, wgEd, WGG, wgO } from './widgets.js?v=51';
import { pageSrc } from './shared-tab.js?v=51';

// ---------- strokes ----------
// Writing that starts on a picture belongs to the page of the picture showing there. It is kept in that page's own
// units (the page is 1000 wide), so it moves, grows and scrolls with the page, and hides while another page shows.
// Writing that starts on a graph's grid is kept in the graph's own numbers, so it pans and zooms with the grid, and
// only shows inside the grid (s.g; s.clip). Writing that starts on one of its equations (under the grid, or in their
// own window) is kept with that line: it scrolls and moves with it, shows only inside the list, and hides while the
// list is in the teacher's panel (where the teacher still sees it).
// s.n holds those numbers; s.pts, s.w and s.ws are where they land on the board right now: x = s.ox + n * s.L,
// y = s.oy + n * s.Ly, widths times s.Lw.
export const cleanKey = v => (typeof v === 'string' ? v.replace(/[^\w:.-]/g, '').slice(0, 60) : '');
// A box [x, y, w, h] on the board.
export function cleanRect(r) {
  const a = numArr(r).slice(0, 4).map(r2);
  return a.length === 4 && a.every(v => Math.abs(v) <= 1e6) && a[2] > 0 && a[3] > 0 ? a : null;
}
// Which card something is on (lv), and, for a copy of something cut off at a card's edge, that edge (kc).
export function lvKc(o) {
  const out = {}, lv = cleanKey(o.lv), kc = cleanRect(o.kc);
  if (lv) out.lv = lv;
  if (kc) out.kc = kc;
  return out;
}
export function mkStroke(o) {
  const s = {
    id: String(o.id), by: String(o.by), tool: o.tool === 'hl' ? 'hl' : 'pen', pg: clamp(Math.round(num(o.pg, 0)), 0, MAX_PAGES - 1),
    color: COLOR_SET.has(o.color) ? o.color : COLORS[0][0], w: clamp(num(o.w, 2), 0.01, 5000),
    pts: [], bb: [Infinity, Infinity, -Infinity, -Infinity],
  };
  if (o.ly) s.ly = cleanLy(o.ly);
  Object.assign(s, lvKc(o));
  if (o.ws) s.ws = [];                    // pressure strokes: one width per point
  const on = cleanKey(o.on), ok = cleanKey(o.ok);
  if (on && ok) {
    s.on = on; s.ok = ok;
    s.n = { w: s.w, pts: [], ws: o.ws ? [] : null };
    s.hid = true;
    addPts(s, numArr(o.pts), o.ws ? numArr(o.ws) : null);
    place(s);
    return s;
  }
  addPts(s, numArr(o.pts), o.ws ? numArr(o.ws) : null);
  return s;
}
// Points in the stroke's own units (board units, or its picture page's units).
export function addPts(s, p, ws) {
  if (s.n) {
    const n = s.n;
    for (let i = 0; i + 1 < p.length; i += 2) {
      n.pts.push(p[i], p[i + 1]);
      if (n.ws) n.ws.push(ws && ws.length > i / 2 ? clamp(ws[i / 2], 0.01, 5000) : n.w);
    }
    if (s.hid) return;
    const L = s.L, Ly = s.Ly, q = [], qw = n.ws ? [] : null;
    for (let i = 0; i + 1 < p.length; i += 2) {
      q.push(s.ox + p[i] * L, s.oy + p[i + 1] * Ly);
      if (qw) qw.push(n.ws[n.ws.length - p.length / 2 + i / 2] * s.Lw);
    }
    addWorld(s, q, qw);
    return;
  }
  addWorld(s, p, ws);
}
function addWorld(s, p, ws) {
  const bb = s.bb;
  for (let i = 0; i + 1 < p.length; i += 2) {
    const x = p[i], y = p[i + 1];
    s.pts.push(x, y);
    if (s.ws) s.ws.push(ws && ws.length > i / 2 ? (s.n ? ws[i / 2] : clamp(ws[i / 2], 0.05, 500)) : s.w);
    if (x < bb[0]) bb[0] = x; if (y < bb[1]) bb[1] = y;
    if (x > bb[2]) bb[2] = x; if (y > bb[3]) bb[3] = y;
  }
}
export function setPts(s, p, ws) {
  if (s.n) {
    s.n.pts = [];
    if (s.n.ws) s.n.ws = [];
    const hid = s.hid;
    s.hid = true;                 // collect the points, then place them all at once
    addPts(s, p, ws);
    s.hid = hid;
    place(s);
    return;
  }
  s.pts = [];
  s.bb = [Infinity, Infinity, -Infinity, -Infinity];
  if (s.ws) s.ws = [];
  addPts(s, p, ws);
}
// A board point (or width) in the stroke's own units.
// Graph numbers can be tiny or huge: they keep 7 figures rather than 2 places.
export const r7 = v => +(+v).toPrecision(7);
export const nat = (s, x, y) => (s.n ? (s.g ? [r7((x - s.ox) / s.L), r7((y - s.oy) / s.Ly)] : [r2((x - s.ox) / s.L), r2((y - s.oy) / s.Ly)]) : [r2(x), r2(y)]);
export const natW = (s, w) => (s.n ? r2(w / s.Lw) : w);
export const plain = s => {
  if (s.n) {
    const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, on: s.on, ok: s.ok, w: s.n.w, pts: s.n.pts.slice() };
    if (s.n.ws) o.ws = s.n.ws.slice();
    if (s.ly) o.ly = s.ly;
    if (s.lv) o.lv = s.lv;
    if (s.kc) o.kc = s.kc;
    return o;
  }
  const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, w: s.w, pts: s.pts.slice() };
  if (s.ws) o.ws = s.ws.slice();
  if (s.ly) o.ly = s.ly;
  if (s.lv) o.lv = s.lv;
  if (s.kc) o.kc = s.kc;
  return o;
};
// The stroke as it sits on the board right now, not tied to any picture (for copying).
export const plainLoose = s => {
  const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, w: r2(s.w), pts: s.pts.map(r2) };
  if (s.ws) o.ws = s.ws.map(r2);
  if (s.ly) o.ly = s.ly;
  if (s.lv) o.lv = s.lv;
  if (s.kc) o.kc = s.kc;
  return o;
};

// ---------- which picture page a stroke is written on ----------
export const srcKeys = new Map();
export const pageStore = new Map();          // on a student's board: every picture page it has been sent, by name
// A short name for a picture page, the same on every computer (sampled, since a page is a long string).
export function srcKey(src) {
  let k = srcKeys.get(src);
  if (k) return k;
  let h = 5381;
  const n = src.length, step = Math.max(1, Math.floor(n / 600));
  for (let i = 0; i < n; i += step) h = (Math.imul(h, 33) + src.charCodeAt(i)) | 0;
  k = n.toString(36) + '.' + (h >>> 0).toString(36);
  srcKeys.set(src, k);
  return k;
}
const gridKey = im => srcKey('wgg:' + im.id);
const lineKey = (gid, eid) => srcKey('wgl:' + gid + ':' + eid);
// A graph's lines' keys: key -> the line's id.
const lineKeys = new Map();
export function listKeys(im) {
  const sig = im.wg.st.ex.map(e => e.id).join();
  let c = lineKeys.get(im.id);
  if (!c || c.sig !== sig) { c = { sig, m: new Map(im.wg.st.ex.map(e => [lineKey(im.id, e.id), e.id])) }; lineKeys.set(im.id, c); }
  return c.m;
}
const holdsKey = (im, k) => (im.live || im.wg ? srcKey(pageSrc(im)) === k || (isGraph(im) && (gridKey(im) === k || listKeys(im).has(k))) : im.srcs.some(v => srcKey(v) === k));
// The picture holding the stroke's page: its own picture, or one the page has moved to (stacked, or taken out).
export function anchorImg(s) {
  const a = images.get(s.on);
  if (a && a.pg === s.pg && holdsKey(a, s.ok)) return a;
  for (const im of images.values()) if (im.pg === s.pg && holdsKey(im, s.ok)) return im;
  return null;
}
// How a picture's page, or a graph's grid, lands on the board: { ox, oy, L, Ly, Lw, clip, g }.
let frames = null;                    // while placing them all: one look at each graph
function frameOf(im, key) {
  if (isGraph(im) && listKeys(im).has(key)) {
    // One of its lines: where that line's row is now (nowhere while the list isn't on the board, or the line is in
    // a closed folder).
    let lg = frames ? frames.get('L:' + im.id) : undefined;
    if (lg === undefined) { lg = wgBoardList(im); if (frames) frames.set('L:' + im.id, lg); }
    if (!lg) return null;
    const eid = listKeys(im).get(key), i = im.wg.st.ex.findIndex(e => e.id === eid), row = lg.rows.find(r => r.i === i);
    if (!row) return null;
    return { ox: lg.rect[0], oy: row.y, L: lg.k, Ly: lg.k, Lw: lg.k, clip: lg.rect.slice(), g: false };
  }
  if (isGraph(im) && key === gridKey(im)) {
    let f = frames && frames.get(im.id);
    if (!f) {
      const q = WGG().frame(im, wgEd(im), wgO());
      f = { ox: q.ox, oy: q.oy, L: q.Lx, Ly: q.Ly, Lw: im.wg.k, clip: q.clip, g: true };
      if (frames) frames.set(im.id, f);
    }
    return f;
  }
  if (srcKey(pageSrc(im)) !== key) return null;
  const cr = contentRect(im), L = cr.w / 1000;
  return { ox: cr.x, oy: cr.y, L, Ly: L, Lw: L, clip: null, g: false };
}
export function place(s) {
  const im = anchorImg(s);
  s.pts = []; s.bb = [Infinity, Infinity, -Infinity, -Infinity];
  if (s.ws) s.ws = [];
  const f = im && frameOf(im, s.ok);
  if (!f) { s.hid = true; s.im = null; return; }
  s.hid = false; s.im = im.id; s.ox = f.ox; s.oy = f.oy; s.L = f.L; s.Ly = f.Ly; s.Lw = f.Lw; s.g = f.g; s.clip = f.clip;
  s.w = s.n.w * f.Lw;
  const p = s.n.pts, q = new Array(p.length);
  for (let i = 0; i + 1 < p.length; i += 2) { q[i] = f.ox + p[i] * f.L; q[i + 1] = f.oy + p[i + 1] * f.Ly; }
  addWorld(s, q, s.n.ws ? s.n.ws.map(w => w * f.Lw) : null);
}
shared.anchorsDirty = true;
export function imgsChanged() { shared.anchorsDirty = true; shared.dirty = true; }
export function placed() {
  if (!shared.anchorsDirty) return;
  shared.anchorsDirty = false;
  frames = new Map();
  for (const s of strokes.values()) if (s.n) place(s);
  frames = null;
  shared.wgPanelDirty = true;                 // writing on the equations shows in the panel too
}
// A stroke starting at board point (x, y) on this page is written on the picture showing there, if any (or on a
// graph's grid).
function anchorFor(x, y) {
  // On a graph's list (under its grid, or its own window): kept with the line there (or the last one, below them).
  const w = window.RTNWidgets && wgAt(x, y), gim = w && !(isEqs(w) && w.wg.sl) && (isEqs(w) ? images.get(w.wg.of) : w);
  if (isGraph(gim)) {
    const G = WGG(), lg = isEqs(w) ? G.eqsGeom(w, gim, wgEd(gim), wgO()).list : G.locOf(gim) === 'dock' ? G.geom(gim, wgEd(gim), wgO()).list : null;
    const R = lg && lg.rect;
    if (R && x >= R[0] && x <= R[0] + R[2] && y >= R[1] && y <= R[1] + R[3] && lg.rows.length) {
      const row = lg.rows.find(r => y >= r.y && y < r.y + r.h) || (y >= lg.rows[lg.rows.length - 1].y ? lg.rows[lg.rows.length - 1] : null);
      if (row) { const key = lineKey(gim.id, gim.wg.st.ex[row.i].id); return { im: gim, key, f: frameOf(gim, key) }; }
    }
  }
  const im = imageAt(x, y);
  if (!im) return null;
  const key = isGraph(im) && WGG().onGrid(im, x, y, wgEd(im), wgO()) ? gridKey(im) : srcKey(pageSrc(im));
  return { im, key, f: frameOf(im, key) };
}
// A stroke description in board units, tied to the picture under its first point (if it starts on one).
export function anchorPlain(o) {
  const a = o.pts.length >= 2 && anchorFor(o.pts[0], o.pts[1]);
  if (!a || !a.f) return o;
  const f = a.f, rd = f.g ? r7 : r2;
  const out = { ...o, on: a.im.id, ok: a.key, w: r2(o.w / f.Lw), pts: o.pts.map((v, i) => rd(i % 2 ? (v - f.oy) / f.Ly : (v - f.ox) / f.L)) };
  if (o.ws) out.ws = o.ws.map(w => r2(w / f.Lw));
  return out;
}

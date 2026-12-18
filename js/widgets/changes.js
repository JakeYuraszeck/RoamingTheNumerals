// Changes (each changes im.wg.st; js/board shares them), and window.RTNWidgets
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import { drawEqs, eqsGeom, hit, hitEqs, onGrid, titleRect } from './hit.js?v=50';
import { clamp, COLORS, M, THICK } from './core.js?v=50';
import { blockEnd, clean, EFS, ES, LW, make, NAME, newSizes, NFS, PFS, texts, tidy, walk } from './state.js?v=50';
import { forget, hooks, locOf, rt } from './derived.js?v=50';
import {
  drawList, dropAt, hitList, listBoxRect, listEditRect, listGeom, listMax, listReveal, listSlFrac, moveTo,
  slideRow, TB,
} from './list.js?v=50';
import { covers, extent, frame, geom, gx2m, gy2m, mx2g, my2g, numText, slRange, slValue } from './geometry.js?v=50';
import { dropPins, focus, hoverAt, prunePins, togglePin } from './points.js?v=50';
import { labelBounds, labelBox, labelSize } from './labels.js?v=50';
import { draw } from './draw.js?v=50';

// ---------- changes (each changes im.wg.st; js/board shares them) ----------
const newId = () => 'e' + Date.now().toString(36).slice(-5) + Math.floor(Math.random() * 1296).toString(36);
function newLine(st, s = '') {
  const c = COLORS[st.n % COLORS.length];
  st.n++;
  return { id: newId(), s, c };
}
// A new line after entry i: in the folder i is in (or in i, an open folder; past all of i, a closed one).
// top: at the end, in no folder.
function addLine(st, after = st.ex.length - 1, s = '', top = false) {
  const e = newLine(st, s), p = st.ex[after];
  let at = st.ex.length;
  if (!top && p) {
    const W = walk(st);
    if (p.fd && !p.cl) { e.in = p.id; at = after + 1; }
    else { if (p.in) e.in = p.in; at = blockEnd(st, after, W); }
  }
  st.ex.splice(at, 0, e);
  tidy(st);
  return st.ex.indexOf(e);
}
function addFolder(st) {
  st.ex.push({ id: newId(), fd: true, s: 'Folder' });
  return st.ex.length - 1;
}
// A line goes; a folder goes and what was in it moves up a level.
function delLine(st, i) {
  const e = st.ex[i];
  if (!e) return;
  st.ex.splice(i, 1);
  if (e.fd) for (const q of st.ex) if (q.in === e.id) { if (e.in) q.in = e.in; else delete q.in; }
  dropPins(st, e.id);
  if (!st.ex.some(q => !q.fd)) st.ex.push(newLine(st));
  tidy(st);
}
// The next line after i that can be typed in (not a folder, not in a closed one; for the student, not in a locked
// one), or -1.
function nextShown(im, i, d, ro) {
  const st = im.wg.st, W = walk(st);
  for (let j = i + d; j >= 0 && j < st.ex.length; j += d) if (!st.ex[j].fd && !W[j].cl && !(ro && W[j].lk)) return j;
  return -1;
}
// Can this entry be changed by this person? (A student can't change what's in a locked folder.)
function mayEdit(im, i, o) {
  if (o.host) return true;
  if (!o.stu || im.wg.st.lock) return false;
  const W = walk(im.wg.st);
  return !!W[i] && !W[i].lk;
}
// Letters used but never given a value become sliders (at the end of the list).
function addSliders(im) {
  const r = rt(im), st = im.wg.st, free = [...new Set([...r.an.free, ...trLetters(im, true)])].filter(n => n.length === 1 || /^[A-Za-zθ]_/.test(n));
  for (const n of free) { const e = newLine(st, `${n} = 1`); e.au = true; st.ex.push(e); }
  if (free.length) rt(im);
  return free.length;
}
// Sliders made for a letter that no line uses any more go.
function pruneSliders(im) {
  const r = rt(im), st = im.wg.st, used = new Set();
  r.an.lines.forEach(L => {
    if (L.kind === 'slider' || !L.node) return;
    // A function's own input letters (P(t) = …) don't need a slider.
    const fd = L.kind === 'fn' && r.an.fns.get(L.name), own = fd ? fd.params : [];
    for (const n of M.letters(fd ? L.node.b : L.node)) if (!own.includes(n)) used.add(n);
  });
  for (const n of trLetters(im, false)) used.add(n);              // letters in t's ranges keep their sliders
  let gone = 0;
  for (let i = st.ex.length - 1; i >= 0; i--) {
    const L = r.an.lines[i], e = st.ex[i];
    if (e.au && L && L.kind === 'slider' && !used.has(L.name)) { st.ex.splice(i, 1); gone++; }
  }
  if (!st.ex.some(q => !q.fd)) st.ex.push(newLine(st));
  if (gone) { tidy(st); rt(im); }
  return gone;
}
function setSlider(im, i, f) {
  const st = im.wg.st, r = rt(im), L = r.an.lines[i];
  if (!L || L.kind !== 'slider') return;
  const [lo, hi] = slRange(st, L.name, L.value);
  if (!st.sl[L.name]) st.sl[L.name] = [lo, hi];
  st.ex[i].s = `${L.name} = ${numText(slValue(lo, hi, f))}`;
}
function setRange(im, i, which, val) {
  const st = im.wg.st, r = rt(im), L = r.an.lines[i], e = st.ex[i];
  if (!e) return;
  if (which === 'tlo' || which === 'thi') {
    // A number, or math (2pi, pi/2, a + 1): kept as typed, worked out with the graph's values when it's drawn.
    if (typeof val === 'string') {
      val = val.replace(/[\r\n]+/g, ' ').trim().slice(0, 40);
      const P = M.parse(val);
      if (!val || !P.ok || !P.node || ['rel', 'tuple'].includes(P.node.t)) return;
      const u = M.letters(P.node);
      if (u.has('t') || u.has('x') || u.has('y')) return;
      if (/^-?(\d+\.?\d*|\.\d+)$/.test(val)) val = +val;
    } else if (!Number.isFinite(val)) return;
    const [lo, hi] = e.tr || [0, 1], nr = which === 'tlo' ? [val, hi] : [lo, val];
    const a = trEnd(r.an, st.deg, nr[0]), b = trEnd(r.an, st.deg, nr[1]);
    if (Number.isFinite(a) && Number.isFinite(b) && b <= a) return;     // (a letter with no slider yet: worked out later)
    e.tr = nr;
    return;
  }
  if (!Number.isFinite(val)) return;
  if (!L || L.kind !== 'slider') return;
  const [lo, hi] = slRange(st, L.name, L.value), nr = which === 'lo' ? [val, hi] : [lo, val];
  if (nr[1] > nr[0]) st.sl[L.name] = nr;
}
// t's range on a curve drawn with t. Each end is a number or math as typed; trEnd works one out with the graph's
// own values (NaN where it can't be, yet).
function trEnd(an, deg, q) {
  if (typeof q === 'number') return q;
  const P = M.parse(q);
  if (!P.ok || !P.node) return NaN;
  try { return +M.compile(P.node, { fns: an.fns, deg })(an.scope); } catch { return NaN; }
}
export function trVals(im, i) {
  const st = im.wg.st, e = st.ex[i], an = rt(im).an, [a, b] = (e && e.tr) || [0, 1];
  return [trEnd(an, st.deg, a), trEnd(an, st.deg, b)];
}
// What an end looks like: a number as usual, math a little tidied (2pi shows 2π).
export const trShow = q => (typeof q === 'number' ? M.fmt(q) : q.replace(/\s+/g, ' ').replace(/pi(?![a-z])/g, 'π').replace(/\*/g, '·').replace(/-/g, '−'));
const trText = q => (typeof q === 'number' ? M.fmt(q).replace('−', '-') : q);
// The letters used in the t ranges of curves drawn with t (with free: only those with no value yet).
function trLetters(im, free) {
  const st = im.wg.st, an = rt(im).an, out = new Set();
  an.lines.forEach((L, i) => {
    const e = st.ex[i];
    if (!L || L.kind !== 'param' || !e || !e.tr) return;
    for (const q of e.tr) {
      if (typeof q !== 'string') continue;
      const P = M.parse(q);
      if (!P.ok || !P.node) continue;
      for (const n of M.letters(P.node)) if (!['t', 'x', 'y'].includes(n) && !(n in M.CONST) && !an.fns.has(n) && (!free || !(n in an.scope))) out.add(n);
    }
  });
  return out;
}
function rangeOf(im, i, which) {
  const st = im.wg.st, L = rt(im).an.lines[i], e = st.ex[i];
  if (which === 'tlo' || which === 'thi') return e ? (e.tr || [0, 1]).map(trText) : null;
  return L && L.kind === 'slider' ? slRange(st, L.name, L.value) : null;
}
function pan(im, v0, dx, dy) { const v = im.wg.st.v; v.cx = v0.cx - dx / v.sx; v.cy = v0.cy + dy / v.sy; }
function zoom(im, bx, by, f, edit, o) {
  const g = geom(im, edit, o), v = im.wg.st.v, mx = gx2m(g, v, bx), my = gy2m(g, v, by);
  v.sx = clamp(v.sx * f, 1e-9, 1e9); v.sy = clamp(v.sy * f, 1e-9, 1e9);
  v.cx = mx - (bx - (g.graph[0] + g.graph[2] / 2)) / v.sx;
  v.cy = my + (by - (g.graph[1] + g.graph[3] / 2)) / v.sy;
}
function zoomMid(im, f, edit, o) { const g = geom(im, edit, o); zoom(im, g.graph[0] + g.graph[2] / 2, g.graph[1] + g.graph[3] / 2, f, edit, o); }
function home(im, edit, o) { const g = geom(im, edit, o), v = im.wg.st.v; v.cx = 0; v.cy = 0; v.sx = v.sy = g.graph[2] / 20; }
// Shift and drag an axis: the number grabbed stays under the pointer, the axis stretches about 0 (or the middle,
// when 0 is out of view).
function axisStart(im, axis, bx, by, edit, o) {
  const g = geom(im, edit, o), v = im.wg.st.v;
  if (axis === 'x') {
    const X0 = mx2g(g, v, 0), in0 = X0 >= g.graph[0] && X0 <= g.graph[0] + g.graph[2];
    return { axis, m: gx2m(g, v, bx), A: in0 ? 0 : v.cx, bA: in0 ? X0 : g.graph[0] + g.graph[2] / 2 };
  }
  const Y0 = my2g(g, v, 0), in0 = Y0 >= g.graph[1] && Y0 <= g.graph[1] + g.graph[3];
  return { axis, m: gy2m(g, v, by), A: in0 ? 0 : v.cy, bA: in0 ? Y0 : g.graph[1] + g.graph[3] / 2 };
}
function axisDrag(im, a, bx, by, edit, o) {
  const g = geom(im, edit, o), v = im.wg.st.v, d = a.m - a.A;
  if (Math.abs(d) < 1e-12) return;
  if (a.axis === 'x') {
    const s = (bx - a.bA) / d;
    if (!(s > 0)) return;
    v.sx = clamp(s, 1e-9, 1e9);
    v.cx = a.A - (a.bA - (g.graph[0] + g.graph[2] / 2)) / v.sx;
  } else {
    const s = (a.bA - by) / d;
    if (!(s > 0)) return;
    v.sy = clamp(s, 1e-9, 1e9);
    v.cy = a.A + (a.bA - (g.graph[1] + g.graph[3] / 2)) / v.sy;
  }
}
// A label dragged: its middle goes to the board point (cx, cy), kept in graph numbers; never further than just
// outside the grid.
function moveLabel(im, i, cx, cy, edit, o) {
  const g = geom(im, edit, o), v = im.wg.st.v, e = im.wg.st.ex[i], box = labelBox(im, i, g.k);
  if (!e) return;
  if (box) {
    const [w, h] = labelSize(box, g.k), [x0, y0, x1, y1] = labelBounds(g, w, h);
    cx = clamp(cx, x0 + w / 2, x1 + w / 2); cy = clamp(cy, y0 + h / 2, y1 + h / 2);
  }
  e.lb = [gx2m(g, v, cx), gy2m(g, v, cy)];
}
// Scroll the list (in its window, or under the grid) by dy points, or bring line i into sight. The scroll is the
// graph's, the same for teacher and student. Return true if it moved.
function scrollTo(gim, lg, sc) {
  const st = gim.wg.st, n = clamp(sc, 0, listMax(lg)), was = st.sc || 0;
  st.sc = n;
  return Math.abs(n - was) > 0.01;
}
// How tall the slider window is to show all of a graph's sliders (k: its scale).
function slwHeight(gim, k) {
  const u = k * ES(gim.wg.st), lg = listGeom(gim, [0, 0, 300 * k, 1e6], k, 0, null, false, true, 'sl');
  return TB * u + Math.max(lg.total, 40 * k) + 8 * k;
}
function scrollEqs(eim, gim, dy, edit, o) { if (eim.wg.sl) return false; const g = eqsGeom(eim, gim, edit, o); return !!g.list && scrollTo(gim, g.list, g.list.scroll + dy); }
function revealEqs(eim, gim, i, edit, o) { const g = eqsGeom(eim, gim, edit, o); return !!g.list && scrollTo(gim, g.list, listReveal(g.list, i)); }
function scrollDock(gim, dy, edit, o) { const g = geom(gim, edit, o); return !!g.list && scrollTo(gim, g.list, g.list.scroll + dy); }
function revealDock(gim, i, edit, o) { const g = geom(gim, edit, o); return !!g.list && scrollTo(gim, g.list, listReveal(g.list, i)); }
// Can the list under the grid scroll (it's longer than its place)?
function dockScrolls(gim, edit, o) { const g = geom(gim, edit, o); return !!g.list && g.list.total > g.list.rect[3] + g.k; }
// The bottom of the list under the grid dragged to board height by: the list's new height. Pulled down past the
// whole list, it goes back to being as tall as the list.
function dockTo(gim, by, edit, o) {
  const g = geom(gim, edit, o), st = gim.wg.st;
  if (!g.list) return;
  const hh = by - g.list.rect[1];
  if (hh >= g.list.total - 2 * g.k) delete st.dh; else st.dh = clamp(hh / g.k, 60, 5000);
}
// How tall the whole list is, in points (to see how much a change added).
function listTotal(gim) { return listGeom(gim, [0, 0, 400, 1e9], 1, 0, null, true, false).total; }
// Lines were added: a list under the grid with a height of its own grows by what they added.
function grow(gim, before) {
  const st = gim.wg.st;
  if (st.dh == null) return;
  const d = listTotal(gim) - before;
  if (d > 0) st.dh = clamp(st.dh + d, 60, 5000);
}
// A student's change, as the teacher takes it. The view, the sliders, the labels and the kept points always; the
// list too, unless the change touches what's in a locked folder (then the list stays the teacher's). The
// teacher's settings (where the list is, angles, grid, names, locks) stay the teacher's.
function fromStudent(mine, theirs) {
  const out = JSON.parse(JSON.stringify(mine)), st = out.st, T = theirs.st;
  st.v = { ...T.v };
  st.sc = T.sc || 0;
  st.pins = JSON.parse(JSON.stringify(T.pins || []));
  if (listOk(mine.st, T)) {
    const lk = new Map(mine.st.ex.filter(e => e.fd).map(e => [e.id, !!e.lk]));
    st.ex = JSON.parse(JSON.stringify(T.ex)).map(e => { if (e.fd) { if (lk.get(e.id)) e.lk = true; else delete e.lk; } return e; });
    st.sl = { ...T.sl };
    st.n = Math.max(st.n, T.n);
    if (T.dh != null) st.dh = T.dh; else delete st.dh;      // the list under the grid grew for lines the student added
  } else {
    // Only the sliders' values and where the labels are.
    const an = M.analyze(texts(st)), by = new Map(T.ex.map(e => [e.id, e]));
    st.ex.forEach((e, i) => {
      const t = by.get(e.id);
      if (!t || e.fd || t.fd) return;
      const L = an.lines[i];
      if (L && L.kind === 'slider') {
        const TL = M.analyze([t.s]).lines[0];
        if (TL && TL.kind === 'slider' && TL.name === L.name) e.s = t.s;
      }
      if (t.lb) e.lb = t.lb.slice(); else delete e.lb;
      if (t.hx) e.hx = t.hx; else delete e.hx;
    });
  }
  tidy(st);
  return out;
}
// Does the student's list leave what's in locked folders as the teacher has it? (Sliders may move, labels too.)
function listOk(A, T) {
  const W = walk(A), by = new Map(T.ex.map(e => [e.id, e])), locked = [];
  const sl = s => { const L = M.analyze([s]).lines[0]; return L && L.kind === 'slider' ? 'slider:' + L.name : s; };
  for (let i = 0; i < A.ex.length; i++) {
    if (!W[i].lk) continue;
    const e = A.ex[i], t = by.get(e.id);
    if (!t || !!t.fd !== !!e.fd || (t.in || '') !== (e.in || '') || !!t.h !== !!e.h || !!t.cl !== !!e.cl || !!t.lab !== !!e.lab) return false;
    if (!e.fd && (t.c !== e.c || (t.w || 1) !== (e.w || 1))) return false;
    if (e.fd ? t.s !== e.s : sl(t.s) !== sl(e.s)) return false;
    if (!e.fd && JSON.stringify(t.tr || null) !== JSON.stringify(e.tr || null)) return false;
    locked.push(e.id);
  }
  // In the same order, with nothing new put in a locked folder.
  const lockedFolders = new Set(A.ex.filter((e, i) => e.fd && W[i].lk).map(e => e.id)), set = new Set(locked);
  const order = T.ex.filter(e => set.has(e.id)).map(e => e.id);
  if (order.join() !== locked.join()) return false;
  return !T.ex.some(e => !set.has(e.id) && e.in && lockedFolders.has(e.in));
}
// The smallest it can be, in board units.
const minSize = wg => (wg.type === 'eqs' || (wg.st && wg.st.calc) ? [240 * wg.k, 150 * wg.k] : [360 * wg.k, 240 * wg.k]);

const graph = {
  make, clean, draw, hit, geom, frame, onGrid, titleRect, extent, covers, forget, rt, minSize, locOf, hooks,
  listGeom, drawList, hitList, slideRow, listEditRect, listBoxRect, listReveal, listSlFrac, dropAt, moveTo,
  drawEqs, hitEqs, eqsGeom, scrollEqs, slwHeight, revealEqs, scrollDock, revealDock, dockScrolls, dockTo, listTotal, grow,
  addLine, addFolder, delLine, nextShown, mayEdit, addSliders, pruneSliders, setSlider, setRange, rangeOf,
  pan, zoom, zoomMid, home, axisStart, axisDrag, moveLabel, fromStudent,
  hoverAt, focus, togglePin, dropPins, prunePins, listOk, LW, PFS, ES, NFS, EFS, NAME, COLORS, THICK,
};
window.RTNWidgets = {
  list: [{ type: 'graph', name: 'Graph', note: 'Type equations and see them drawn. Letters become sliders.' },
    { type: 'calc', name: 'Calculator', note: 'Work things out: each line shows its answer. Letters become sliders.' }],
  graph,
  newSizes,
  clean(o) { return o && (o.type === 'graph' || o.type === 'eqs') ? clean(o) : null; },
};

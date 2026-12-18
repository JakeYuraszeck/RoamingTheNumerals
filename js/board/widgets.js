// Widgets on the board: graphs, calculators and more (js/widgets knows each kind)
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './skill-check.js?v=50';
import { shared } from './shared.js?v=50';
import { PAGE_H, PAGE_W, TEACHER } from './settings.js?v=50';
import { $, clamp, el, r2, randCode } from './helpers.js?v=50';
import { cam, curLayer, evX, evY, locks, me, onLayer, page, role } from './board-state.js?v=50';
import { imgsChanged } from './strokes.js?v=50';
import { toWorld } from './view.js?v=50';
import { clearSel } from './selection.js?v=50';
import { borderOf, images, imgNet, imgSnap, nextBorder, saveImages, SRC_RE, stampLv } from './pictures.js?v=50';
import { pushUndo } from './pen-path.js?v=50';
import { closeText, fillClose, fillEdit } from './fill-boxes.js?v=50';
import { wgLoc, wgNotify, wgPanelGeom, wgPanelReveal, wgSetCur } from './widgets-panel.js?v=50';
import { closePops, setTool } from './toolbar.js?v=50';
import { toast } from './pages.js?v=50';
import { hostBroadcast } from './connection.js?v=50';
import { visibleArea, visibleView } from './students.js?v=50';
import { save } from './adding-files.js?v=50';
import { send, student } from './student.js?v=50';

// ---------- widgets: things to play with on the board (js/widgets knows each kind) ----------
// A widget sits on the board like a picture. With the window tool, its top bar moves it (the teacher's; a
// double-click on it renames a graph) and the corners of the picked one size it; everything else on it works it:
// drag the grid, the sliders and the labels, point at a curve for its points of interest and click one to keep it.
// Teacher and student both can; while the teacher has hold of something on it, the teacher's way wins. Where the
// list is on the board (under the grid, or its own window), the student can type in it and change it too, except
// what's in a folder the teacher has locked. A graph locked for the student can only be looked at.
// A graph's list (lines, sliders, folders) sits in the teacher's Widgets panel, hanging under its grid, or in a
// window of its own on the board (an 'eqs' widget). The Widgets panel is the teacher's control center for the graph.
export let wgEdit = null;               // the typing box: { id (the graph), eid (the line), inp, ed, where, at, s0 } or
                                 // { id, i, range: lo | hi | tlo | thi | fname | title, inp, where, at }
                                 // where: dock (under the grid), apart (its window, at), panel, board (its name)
export let wgHeld = null;               // the teacher's: the widget the teacher is dragging something on
shared.wgDrag = null;               // a line or folder being moved in a list { id, i, where, at, drop }
let wgTopTap = null;             // the last press on a graph's top bar (a second one soon after renames it)
let wgPoi = null;                // the graph whose points of interest the pointer is showing
const wgTimers = new Map(), wgLast = new Map();
export function WGG() { return window.RTNWidgets.graph; }
export function isGraph(im) { return !!(im && im.wg && im.wg.type === 'graph'); }
export function isEqs(im) { return !!(im && im.wg && im.wg.type === 'eqs'); }
// Who's working it: the teacher, or a student who may change things now (not while their pen is paused).
export function wgO() { return { host: !!role.host, stu: !role.host && !(student.connected && locks.paused) }; }
// A graph's equations window (its list in a window of its own), and its student slider window (only its sliders).
export const eqsOf = gid => [...images.values()].filter(q => isEqs(q) && q.wg.of === gid && !q.wg.sl);
export const slwOf = gid => [...images.values()].filter(q => isEqs(q) && q.wg.of === gid && q.wg.sl);
if (window.RTNWidgets) window.RTNWidgets.graph.hooks.apart = gid => eqsOf(gid).length > 0;
const wgIdx = () => { const im = wgEdit && images.get(wgEdit.id); return isGraph(im) ? im.wg.st.ex.findIndex(e => e.id === wgEdit.eid) : -1; };
// What the list draws as being typed: a line (with its editor), or a folder's name.
export function wgEd(im) {
  if (!wgEdit || wgEdit.id !== im.id) return null;
  if (wgEdit.range === 'fname') return { i: -1, name: wgEdit.i, where: wgEdit.where, at: wgEdit.at };
  return wgEdit.range ? null : { i: wgIdx(), ed: wgEdit.ed, where: wgEdit.where, at: wgEdit.at };
}
shared.wgHold = false;              // a press on the widget being typed in: typing carries on through it
// The teacher's: the graph the Widgets panel shows, and the panel's hooks { canvas, show(info), use(id) }.
shared.wgCur = null; shared.wgPanel = null; shared.wgPanelDirty = false; shared.wgPanelAct = null;
// What a student can work on a graph (the list's parts only come back where they may change them).
const STU_OK = new Set(['graph', 'axx', 'axy', 'slider', 'lab', 'zin', 'zout', 'home', 'list', 'dockhdr', 'curve', 'poi',
  'row', 'dot', 'fdot', 'del', 'add', 'addf', 'tlo', 'thi', 'slo', 'shi', 'labchk', 'fcaret', 'fname']);
// On a list, a drag scrolls it (an equations window) unless it starts on a slider or a line's dot.
const WG_LIST = new Set(['list', 'row', 'dot', 'del', 'add', 'addf', 'tlo', 'thi', 'slo', 'shi', 'labchk', 'fcaret', 'fdot', 'fname', 'flock', 'dockhdr']);
// The widget under a board point: the topmost one that covers it (a graph covers its list and its labels too).
export function wgAt(x, y) {
  const G = window.RTNWidgets && WGG();
  let hit = null;
  for (const im of images.values()) {
    if (im.pg !== page.cur || !onLayer(im)) continue;
    if (im.wg ? G && G.covers(im, x, y, isGraph(im) ? wgEd(im) : null, wgO()) : x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h) hit = im;
  }
  return hit && hit.wg ? hit : null;
}
// The widget a tool works at (x, y): the teacher's window tool on any widget; any of a student's tools on one the
// teacher has left on Use (on one set to Draw, the student's tools write on it, and it doesn't move).
export function wgUse(x, y, st = me) {
  if (role.host) return st.tool === 'win' ? wgAt(x, y) : null;
  const im = wgAt(x, y);
  return im && !im.dr ? im : null;
}
// The switch in a widget's top bar (the teacher's: Use or Draw, for the student; the student's: a word when it's
// Draw). { rect, u } in board units, or null.
function wgSw(im) {
  const G = WGG(), O = wgO();
  let top, u, x0;
  if (isEqs(im)) {
    const gim = images.get(im.wg.of);
    if (!isGraph(gim)) return null;
    const g = G.eqsGeom(im, gim, null, O);
    top = g.top; u = g.u;
    WG_MC.font = `700 ${15 * u}px ${WG_UI}`;
    x0 = top[0] + 14 * u + WG_MC.measureText('Equations').width + 12 * u;
  } else {
    const g = G.geom(im, null, O);
    top = g.top; u = g.u;
    x0 = g.title[0] + g.title[2] + 8 * u;
  }
  if (!role.host && !im.dr) return null;
  WG_MC.font = `600 ${12 * u}px ${WG_UI}`;
  const t = role.host ? (im.dr ? 'Student: Draw' : 'Student: Use') : 'Draw on it';
  const h = Math.min(26 * u, top[3] - 12 * u), w = WG_MC.measureText(t).width + 20 * u;
  return { rect: [x0, top[1] + (top[3] - h) / 2, w, h], u, t };
}
const WG_MC = document.createElement('canvas').getContext('2d');
const WG_UI = '"Segoe UI", system-ui, -apple-system, sans-serif';
export function wgSwAt(x, y) {
  if (!role.host || !window.RTNWidgets) return null;
  const im = wgAt(x, y), s = im && wgSw(im);
  return s && x >= s.rect[0] && x <= s.rect[0] + s.rect[2] && y >= s.rect[1] && y <= s.rect[1] + s.rect[3] ? im : null;
}
function drawWgSw(c, im) {
  const s = wgSw(im);
  if (!s) return;
  const [x, y, w, h] = s.rect, on = !!im.dr;
  c.save();
  c.beginPath(); c.roundRect(x, y, w, h, h / 2);
  c.fillStyle = on ? '#313b88' : '#fff'; c.fill();
  c.lineWidth = 1 / cam.z; c.strokeStyle = on ? '#313b88' : '#d6d2e3'; c.stroke();
  c.font = `600 ${12 * s.u}px ${WG_UI}`; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillStyle = on ? '#fff' : '#313b88';
  c.fillText(s.t, x + w / 2, y + h / 2);
  c.restore();
}
// The teacher sets a widget to Draw (the student's tools write on it) or Use (they work it).
export function wgSetDraw(im, on) {
  if (on) im.dr = 1; else delete im.dr;
  imgNet.put(im);
  saveImages();
  shared.dirty = true;
  toast(on ? 'Your student can write on this widget now (not use it).' : 'Your student can use this widget now (not write on it).', 2500);
}
// Where a picture reaches on the board (a graph: its list under it and its labels too).
export function imReach(im) { return isGraph(im) ? WGG().extent(im, wgO()) : [im.x, im.y, im.x + im.w, im.y + im.h]; }
export function drawWidget(c, im) {
  const on = c === shared.ctx, o = { ...wgO(), z: on ? cam.z : 1, border: on && shared.imgSel === im.id ? borderOf(im) : undefined, main: on };
  if (isEqs(im)) {
    const g = images.get(im.wg.of), dr = on && shared.wgDrag && shared.wgDrag.where === 'apart' && shared.wgDrag.at === im.id ? shared.wgDrag : null;
    WGG().drawEqs(c, im, isGraph(g) ? g : null, { ...o, edit: on && isGraph(g) ? wgEd(g) : null, drag: dr });
    if (on) drawWgSw(c, im);
    return;
  }
  const dr = on && shared.wgDrag && shared.wgDrag.id === im.id && shared.wgDrag.where === 'dock' ? shared.wgDrag : null;
  WGG().draw(c, im, { ...o, edit: on ? wgEd(im) : null, drag: dr, naming: on && !!wgEdit && wgEdit.id === im.id && wgEdit.range === 'title' });
  if (on) drawWgSw(c, im);
}
// A new widget from the Widgets panel, at the size it is at 100% zoom (whatever the zoom now), centered where it
// was dropped (or in the middle of the view).
// type: graph, or calc (a calculator: a graph's list on its own).
export function wgAdd(type, at) {
  if (!role.host || shared.shareSid || !window.RTNWidgets || (type !== 'graph' && type !== 'calc')) return;
  closePops();
  const va = visibleArea(), k = 1, calc = type === 'calc';
  const w0 = calc ? clamp(va.w * 0.3, 320, 440) : clamp(va.w * 0.62, 540, 860), h0 = calc ? w0 * 1.05 : w0 * 0.66;
  let w = w0 * k, h = h0 * k;
  if (w > PAGE_W * 0.9) { const f = PAGE_W * 0.9 / w; w *= f; h *= f; }
  const c = at || [cam.x + (va.x + va.w / 2) / cam.z, cam.y + shared.H / 2 / cam.z];
  const wg = WGG().make(k, w, type);
  const im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined,
    x: r2(clamp(c[0] - w / 2, 0, Math.max(0, PAGE_W - w))), y: r2(clamp(c[1] - h / 2, 0, Math.max(0, PAGE_H - h))), w: r2(w), h: r2(h),
    srcs: [], cur: 0, view: null, wg, bc: nextBorder() };
  stampLv(im);
  images.set(im.id, im);
  imgNet.put(im);
  pushUndo({ type: 'imgs', before: [{ id: im.id, im: null }], after: [imgSnap(im.id)] });
  saveImages();
  imgsChanged();
  setTool('win');
  clearSel();
  shared.imgSel = im.id;
  wgSetCur(im.id);
  shared.dirty = true;
  toast(calc ? 'A calculator. Tap a line to type; each line shows its answer. Grab its top bar to move it.' : 'A graph. Grab its top bar to move it; type its equations in the Widgets panel.', 6000);
}
// From Saved graphs: a new graph (or calculator) as it was saved, { k, w, h, st }, at its 100% size, centered at `at`
// (or in the middle). The view keeps what it showed: it scales with the graph's width.
export function wgFromSaved(sv, at) {
  if (!role.host || shared.shareSid || !window.RTNWidgets || !sv || !sv.st) return;
  const cl = WGG().clean({ type: 'graph', k: 1, st: sv.st });
  if (!cl) return;
  closePops();
  const va = visibleArea(), sw = Math.max(1, +sv.w || 600), f = 1 / clamp(+sv.k || 1, 0.05, 50);
  let w = sw * f, h = Math.max(1, +sv.h || sw * 0.66) * f;
  if (w > PAGE_W * 0.9) { const g = PAGE_W * 0.9 / w; w *= g; h *= g; }
  cl.st.v.sx *= w / sw; cl.st.v.sy *= w / sw;
  const loc = cl.st.loc;
  if (loc === 'apart') cl.st.loc = 'panel';             // its own window comes below
  const c = at || [cam.x + (va.x + va.w / 2) / cam.z, cam.y + shared.H / 2 / cam.z];
  let x = r2(clamp(c[0] - w / 2, 0, Math.max(0, PAGE_W - w))), y = r2(clamp(c[1] - h / 2, 0, Math.max(0, PAGE_H - h)));
  // Not exactly on top of another (adding the same one twice): a step down and to the right.
  for (let n = 0; n < 20 && [...images.values()].some(q => q.pg === page.cur && Math.abs(q.x - x) < 2 && Math.abs(q.y - y) < 2); n++) { x = r2(x + 28); y = r2(y + 28); }
  const im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined, x, y, w: r2(w), h: r2(h),
    srcs: [], cur: 0, view: null, wg: cl, bc: nextBorder() };
  images.set(im.id, im);
  imgNet.put(im);
  if (loc === 'apart') wgLoc(im, 'apart');
  const ids = [im.id, ...eqsOf(im.id).map(q => q.id)];
  pushUndo({ type: 'imgs', before: ids.map(id => ({ id, im: null })), after: ids.map(imgSnap) });
  saveImages();
  imgsChanged();
  setTool('win');
  clearSel();
  shared.imgSel = im.id;
  wgSetCur(im.id);
  shared.dirty = true;
}
// A question from the Library's Question bank (js/questions), one version of it: { w, h (its sheet's size), parts:
// pictures { src, x, y, w, h } (its words and math, with no border) and graphs { st, k, x, y, w, h, lock } }, laid
// out as on its sheet, a quarter bigger (its words the size of the board's), centered where it was dropped (or in
// the middle of the view). One undo takes it all off.
export function qAdd(q, at) {
  if (!role.host || shared.shareSid || !q || !Array.isArray(q.parts) || !q.parts.length) return;
  closePops();
  const va = visibleArea(), tv = visibleView(), W0 = Math.max(1, +q.w || 1), H0 = Math.max(1, +q.h || 1);
  const s = 1.25 * Math.min(1, va.w * 0.9 / (W0 * 1.25), PAGE_W * 0.95 / (W0 * 1.25), PAGE_H * 0.95 / (H0 * 1.25));
  const c = at || [tv.x + tv.w / 2, tv.y + tv.h / 2];
  const x0 = clamp(c[0] - W0 * s / 2, 0, Math.max(0, PAGE_W - W0 * s)), y0 = clamp(c[1] - H0 * s / 2, 0, Math.max(0, PAGE_H - H0 * s));
  const added = [];
  for (const p of q.parts) {
    const base = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined,
      x: r2(x0 + (+p.x || 0) * s), y: r2(y0 + (+p.y || 0) * s), w: r2(Math.max(2, +p.w || 2) * s), h: r2(Math.max(2, +p.h || 2) * s), cur: 0, view: null };
    let im = null;
    if (typeof p.src === 'string' && SRC_RE.test(p.src)) im = { ...base, srcs: [p.src], nb: 1 };
    else if (p.st && window.RTNWidgets) {
      const cl = WGG().clean({ type: 'graph', k: clamp((+p.k || 1) * s, 0.05, 50), st: p.st });
      if (!cl) continue;
      cl.st.v.sx *= s; cl.st.v.sy *= s;
      cl.st.loc = 'panel';
      if (p.lock) cl.st.lock = true;
      im = { ...base, srcs: [], wg: cl, bc: nextBorder() };
    }
    if (!im) continue;
    stampLv(im);
    images.set(im.id, im);
    imgNet.put(im);
    added.push(im.id);
  }
  if (!added.length) return;
  pushUndo({ type: 'imgs', before: added.map(id => ({ id, im: null })), after: added.map(imgSnap) });
  saveImages();
  imgsChanged();
  setTool('win');
  clearSel();
  shared.imgSel = added[0];
  shared.dirty = true;
  toast('Added. Its words and math are pictures, and its graphs are graphs: move each, or Undo to take it all off.', 5000);
}
// From Saved graphs, in place of a graph on the board (a graph for a graph, a calculator for a calculator): it keeps
// its place and size, and the view scales to it. Undo puts the old one back.
export function wgReplace(id, sv) {
  const im = images.get(id);
  if (!role.host || !isGraph(im) || !sv || !sv.st) return false;
  const cl = WGG().clean({ type: 'graph', k: im.wg.k, st: sv.st });
  if (!cl || !!cl.st.calc !== !!im.wg.st.calc) return false;
  if (wgEdit && wgEdit.id === id) wgClose();
  const ids = () => [id, ...eqsOf(id).map(q => q.id)];
  const before = ids().map(imgSnap), loc = cl.st.loc, f = im.w / Math.max(1, +sv.w || im.w);
  cl.st.v.sx *= f; cl.st.v.sy *= f;
  cl.st.loc = im.wg.st.loc;                              // where its list goes changes below (its own window comes or goes)
  im.wg.st = cl.st;
  WGG().forget(id);
  if (loc !== im.wg.st.loc) wgLoc(im, loc);
  const all = [...new Set([...before.map(b => b.id), ...ids()])];
  pushUndo({ type: 'imgs', wg: true, before: all.map(q => before.find(b => b.id === q) || { id: q, im: null }), after: all.map(imgSnap) });
  imgNet.put(im);
  saveImages();
  imgsChanged();
  wgChanged(im, true);
  wgNotify();
  shared.dirty = true;
  return true;
}
// A graph's list where it is on the board (under the grid, or its own window), or null.
export function wgBoardList(im) {
  const G = WGG(), O = wgO(), ed = wgEd(im), loc = G.locOf(im);
  if (loc === 'dock') return G.geom(im, ed, O).list;
  if (loc === 'apart') { const eim = eqsOf(im.id)[0]; return eim ? G.eqsGeom(eim, im, ed, O).list : null; }
  return null;
}
// The list a hit was on, laid out where it is: under the grid, its own window, or the panel.
function wgLG(im, where, at) {
  const G = WGG(), O = wgO(), ed = wgEd(im);
  if (where === 'panel') return wgPanelGeom(im);
  if (where === 'apart') { const eim = images.get(at); return isEqs(eim) ? G.eqsGeom(eim, im, ed, O).list : null; }
  if (where === 'dock') return G.geom(im, ed, O).list;
  return null;
}
// A change to the list by a student: undone (with a word why) if it would change what's in a locked folder.
// Returns true if it stands.
function wgStuDo(im, fn) {
  if (role.host) { fn(); return true; }
  const before = JSON.parse(JSON.stringify(im.wg.st));
  fn();
  if (WGG().listOk(before, im.wg.st)) return true;
  im.wg.st = before;
  shared.dirty = true;
  toast(`${TEACHER} has locked what's in that folder.`, 3000);
  return false;
}
// The window tool presses on a widget. The top bar moves it (the teacher's: returns null, and the window tool does).
export function wgDown(x, y, o) {
  const im = wgAt(x, y);
  if (!im) return null;
  const G = WGG(), host = !!role.host, O = wgO();
  // The teacher's selected widget: its corners still size it.
  if (host && shared.imgSel === im.id) {
    const pad = 12 / cam.z;
    for (const [cx, cy] of [[im.x, im.y], [im.x + im.w, im.y], [im.x + im.w, im.y + im.h], [im.x, im.y + im.h]]) if (Math.abs(x - cx) <= pad && Math.abs(y - cy) <= pad) return null;
  }
  let gim = im, h;
  if (isEqs(im)) {
    gim = images.get(im.wg.of);
    if (!isGraph(gim)) return null;
    h = G.hitEqs(im, gim, x, y, cam.z, wgEd(gim), O);
  } else h = G.hit(im, x, y, cam.z, wgEd(im), O);
  if (!h) return null;
  if (h.r === 'top') {
    if (!host) return { kind: 'none' };
    // A double-click on a graph's top bar: rename it.
    const t = performance.now(), dbl = isGraph(im) && wgTopTap && wgTopTap.id === im.id && t - wgTopTap.t < 450;
    wgTopTap = dbl ? null : { id: im.id, t };
    return dbl ? { kind: 'wg', id: im.id, h: { r: 'title' }, sx: x, sy: y, ly: y, moved: false } : null;
  }
  if (!host && (gim.wg.st.lock || !O.stu || !STU_OK.has(h.r))) return { kind: 'none' };
  const a = { kind: 'wg', id: gim.id, eq: isEqs(im) ? im.id : undefined, h, sx: x, sy: y, ly: y, v0: { ...gim.wg.st.v }, moved: false };
  if ((h.r === 'axx' || h.r === 'axy') && o.shift) a.ax = G.axisStart(gim, h.r === 'axx' ? 'x' : 'y', x, y, wgEd(gim), O);
  if (h.r === 'lab') a.lab = [h.box.x + h.box.w / 2, h.box.y + h.box.h / 2];
  if (h.r === 'dot' || h.r === 'fdot') a.grip = true;                     // drag a line by its dot to move it
  if (wgEdit && wgEdit.id === gim.id) shared.wgHold = true;
  if (host && ['graph', 'curve', 'poi', 'axx', 'axy', 'slider', 'lab', 'dkgrip'].includes(h.r)) wgHeld = gim.id;
  if (h.r === 'slider') {
    const lg = wgLG(gim, h.where, h.at);
    if (lg) { G.setSlider(gim, h.i, G.listSlFrac(lg, h.i, x)); a.moved = true; wgChanged(gim); }
  }
  if (host) wgSetCur(gim.id);
  return a;
}
export function wgMove(a, x, y) {
  const im = images.get(a.id);
  if (!isGraph(im)) return;
  const G = WGG(), ed = wgEd(im), O = wgO(), r = a.h.r;
  if (!a.moved && Math.hypot(x - a.sx, y - a.sy) * cam.z < 4) return;
  if (r === 'slider') {
    const lg = wgLG(im, a.h.where, a.h.at);
    if (lg) G.setSlider(im, a.h.i, G.listSlFrac(lg, a.h.i, x));
  } else if (a.grip) {
    // Moving a line (or a folder) up or down its list.
    const lg = wgLG(im, a.h.where, a.h.at);
    if (lg) shared.wgDrag = { id: im.id, i: a.h.i, where: a.h.where, at: a.h.at, drop: G.dropAt(lg, im, a.h.i, x, y) };
    a.moved = true; shared.dirty = true;
    return;
  } else if (WG_LIST.has(r)) {
    // A drag on the list scrolls it (for both: the scroll is shared).
    const eim = a.eq && images.get(a.eq);
    const sc = eim ? G.scrollEqs(eim, im, -(y - a.ly) / eim.wg.k, ed, O) : a.h.where === 'dock' ? G.scrollDock(im, -(y - a.ly) / im.wg.k, ed, O) : false;
    a.ly = y; a.moved = true; shared.dirty = true;
    if (sc) wgChanged(im);
    return;
  } else if (r === 'dkgrip') G.dockTo(im, y, ed, O);
  else if (r === 'lab') G.moveLabel(im, a.h.i, a.lab[0] + x - a.sx, a.lab[1] + y - a.sy, ed, O);
  else if (a.ax) G.axisDrag(im, a.ax, x, y, ed, O);
  else if (r === 'graph' || r === 'curve' || r === 'poi' || r === 'axx' || r === 'axy') G.pan(im, a.v0, x - a.sx, y - a.sy);
  else return;
  a.moved = true;
  wgChanged(im);
}
export function wgUp(a) {
  if (role.host && wgHeld === a.id) wgHeld = null;
  shared.wgHold = false;
  const im = images.get(a.id);
  const dr = shared.wgDrag;
  shared.wgDrag = null;
  if (!isGraph(im)) return;
  const G = WGG(), h = a.h, ed = wgEd(im), O = wgO();
  // Anything but typing on the line: typing stops.
  const stop = () => { if (wgEdit && !wgEdit.range && document.activeElement !== wgEdit.inp) wgClose(); };
  if (a.moved) {
    if (dr && dr.id === im.id && dr.drop) {
      if (wgEdit && wgEdit.id === im.id) wgClose();
      wgStuDo(im, () => G.moveTo(im.wg.st, dr.i, dr.drop));
      wgChanged(im, true);
      return;
    }
    if (h.r === 'slider' && G.prunePins(im)) shared.dirty = true;      // points the curve has moved off go
    wgChanged(im, true);
    stop();
    return;
  }
  if (wgListAct(im, h, [a.sx, a.sy], h.where, h.at)) return;
  const st = im.wg.st;
  switch (h.r) {
    case 'title': wgRange(im, -1, 'title', 'board'); return;
    case 'zin': G.zoomMid(im, 1.5, ed, O); break;
    case 'zout': G.zoomMid(im, 1 / 1.5, ed, O); break;
    case 'home': G.home(im, ed, O); break;
    // A tap on a curve shows its points (for a finger, which can't point first); on a point, keeps it showing.
    case 'curve': G.focus(im, h.id); wgPoi = im.id; shared.dirty = true; stop(); return;
    case 'poi': G.togglePin(im, h.p); break;
    case 'dkfold': if (!role.host) return; st.dk = st.dk ? 0 : 1; break;
    case 'dkapart': wgLoc(im, 'apart'); return;
    case 'dkpanel': wgLoc(im, 'panel'); return;
    case 'dkdock': wgLoc(im, 'dock'); return;
    default: stop(); return;
  }
  stop();
  wgChanged(im, true);
}
// A tap on a list, wherever it is. Returns true if it was one.
export function wgListAct(im, h, tap, where, at) {
  const G = WGG(), st = im.wg.st, e = st.ex[h.i], O = wgO();
  if (!O.host && (!O.stu || st.lock)) return h.r === 'list';
  switch (h.r) {
    case 'row': if (e) wgOpen(im, e.id, tap, where, at); return true;
    case 'add': case 'addf': {
      if (wgEdit) wgClose();
      const t0 = G.listTotal(im);
      if (h.r === 'addf') { const i = G.addFolder(st); G.grow(im, t0); wgChanged(im, true); wgRange(im, i, 'fname', where, at); return true; }
      const i = G.addLine(st, st.ex.length - 1, '', true);
      G.grow(im, t0);
      wgChanged(im, true);
      wgOpen(im, st.ex[i].id, null, where, at);
      return true;
    }
    case 'fdot': if (e) e.h = !e.h; wgChanged(im, true); return true;
    case 'dot': if (e) wgLineMenu(im, h.i, where, tap); return true;
    case 'labchk': if (e) e.lab = !e.lab; wgChanged(im, true); return true;
    case 'flock': if (role.host && e && e.fd) { e.lk = !e.lk; if (!e.lk) delete e.lk; wgChanged(im, true); } return true;
    case 'fcaret': if (wgEdit && wgEdit.id === im.id) wgClose(); if (e) e.cl = !e.cl; wgChanged(im, true); return true;
    case 'fname': wgRange(im, h.i, 'fname', where, at); return true;
    case 'del': {
      if (wgEdit && wgEdit.id === im.id) wgClose();
      const j = st.ex.indexOf(e);
      if (j >= 0) wgStuDo(im, () => { G.delLine(im.wg.st, j); G.pruneSliders(im); G.addSliders(im); });   // a slider still in use comes back (at 1)
      wgChanged(im, true);
      return true;
    }
    case 'tlo': case 'thi': wgRange(im, h.i, h.r, where, at); return true;
    case 'slo': case 'shi': wgRange(im, h.i, h.r === 'slo' ? 'lo' : 'hi', where, at); return true;
    case 'list': if (wgEdit && !wgEdit.range && document.activeElement !== wgEdit.inp) wgClose(); return true;
    default: return false;
  }
}
// The wheel over a graph's list (under the grid, or its own window) that is longer than its place scrolls it, for
// either of us and with any tool: the scroll is shared.
export function wgListWheel(e) {
  if (!window.RTNWidgets) return false;
  const [x, y] = toWorld(evX(e), evY(e)), im = wgAt(x, y);
  if (!im) return false;
  const G = WGG(), O = wgO(), dy = e.deltaY * (e.deltaMode === 1 ? 20 : 1) / cam.z;
  const gim = isEqs(im) ? images.get(im.wg.of) : im;
  if (!isGraph(gim)) return false;
  const ed = wgEd(gim), may = role.host || (O.stu && !gim.wg.st.lock);
  // Sideways (a swipe, or shift + wheel) over a line too long for its place: that line slides, for both of us.
  const sx = e.deltaX || (e.shiftKey ? e.deltaY : 0), sy = e.shiftKey ? 0 : e.deltaY;
  if (sx && Math.abs(sx) >= Math.abs(sy)) {
    const lg = isEqs(im) ? G.eqsGeom(im, gim, ed, O).list : G.locOf(gim) === 'dock' ? G.geom(gim, ed, O).list : null;
    const r = G.slideRow(gim, lg, x, y, sx * (e.deltaMode === 1 ? 20 : 1) / cam.z, may);
    if (r !== null) { if (r) wgChanged(gim); return true; }
  }
  if (isEqs(im)) {
    const h = G.hitEqs(im, gim, x, y, cam.z, ed, O), lg = G.eqsGeom(im, gim, ed, O).list;
    if (!h || h.r === 'top' || h.r.startsWith('dk') || !(lg.total > lg.rect[3] + 1)) return false;
    if (may && G.scrollEqs(im, gim, dy / im.wg.k, ed, O)) wgChanged(gim);
    return true;
  }
  const h = G.hit(im, x, y, cam.z, ed, O);
  if (!h || (h.where !== 'dock' && h.r !== 'dkgrip') || !G.dockScrolls(im, ed, O)) return false;
  if (may && G.scrollDock(im, dy / im.wg.k, ed, O)) wgChanged(im);
  return true;
}
// The wheel over a widget with the window tool: zooms the graph; over an equations window, nothing more.
export function wgWheel(e, mouseWheel) {
  const [x, y] = toWorld(evX(e), evY(e)), im = wgAt(x, y);
  if (!im) return false;
  const G = WGG(), O = wgO();
  if (isEqs(im)) return isGraph(images.get(im.wg.of)) && !!G.hitEqs(im, images.get(im.wg.of), x, y, cam.z, wgEd(images.get(im.wg.of)), O);
  const ed = wgEd(im), h = G.hit(im, x, y, cam.z, ed, O);
  if (!h || h.where === 'dock' || h.r === 'dockhdr' || h.r.startsWith('dk')) return false;
  if (h.r === 'top') return true;
  if (!role.host && (im.wg.st.lock || !O.stu)) return true;
  const sp = e.ctrlKey || e.metaKey ? 0.01 : mouseWheel ? (e.deltaMode === 1 ? 0.05 : 0.0015) : 0.004;
  G.zoom(im, x, y, Math.exp(-e.deltaY * sp), ed, O);
  wgChanged(im);
  return true;
}
export function wgHover(x, y) {
  const im = wgAt(x, y);
  if (!im) return null;
  const G = WGG(), O = wgO();
  let h, gim = im;
  if (isEqs(im)) { gim = images.get(im.wg.of); h = isGraph(gim) ? G.hitEqs(im, gim, x, y, cam.z, wgEd(gim), O) : null; }
  else h = G.hit(im, x, y, cam.z, wgEd(im), O);
  if (!h) return null;
  if (h.r === 'top') return role.host ? 'move' : 'default';
  if (h.r === 'dkgrip') return 'ns-resize';
  if (!role.host && (!STU_OK.has(h.r) || !O.stu || (isGraph(gim) && gim.wg.st.lock))) return 'default';
  if (h.r === 'graph' || h.r === 'curve' || h.r === 'axx' || h.r === 'axy') return 'grab';
  if (h.r === 'lab') return 'move';
  if (h.r === 'list' || h.r === 'dockhdr') return 'default';
  if (h.r === 'row' || h.r === 'fname') return 'text';
  if (h.r === 'dot' || h.r === 'fdot') return 'grab';
  return 'pointer';
}
// The pointer moved (with the window tool), or left the board (x is NaN): the curve under it shows its points of
// interest, on whichever graph it's over.
export function wgPoiHover(x, y) {
  if (!window.RTNWidgets) return;
  const G = WGG(), on = Number.isFinite(x) ? wgUse(x, y) : null, im = isGraph(on) ? on : null;
  if (wgPoi && (!im || im.id !== wgPoi)) { const q = images.get(wgPoi); if (isGraph(q) && G.hoverAt(q, NaN, NaN, cam.z)) shared.dirty = true; wgPoi = null; }
  if (im) { if (G.hoverAt(im, x, y, cam.z)) shared.dirty = true; wgPoi = im.id; }
}
// Something on a widget changed: everyone sees it (a few times a second while dragging).
export function wgChanged(im, final) {
  shared.dirty = true;
  shared.anchorsDirty = true;                 // writing on the grid moves with it
  shared.wgPanelDirty = true;
  const id = im.id;
  if (id === shared.wgCur) wgNotify();
  clearTimeout(wgTimers.get(id));
  const go = () => {
    wgTimers.delete(id); wgLast.set(id, Date.now());
    const cur = images.get(id);
    if (!cur || !cur.wg) return;
    const m = { t: 'wg', id, wg: cur.wg };
    if (role.host) { hostBroadcast(m); save(); } else if (student.connected) send(m);
  };
  if (final || Date.now() - (wgLast.get(id) || 0) > 50) go(); else wgTimers.set(id, setTimeout(go, 60));
}
// The other person's change arrives. A line being typed in here keeps what's typed.
export function wgTake(im, wg) {
  const f = wgEdit;
  if (f && f.id === im.id && !f.range) {
    const e = wg.st.ex.find(q => q.id === f.eid);
    if (e) e.s = wgText(f);
    else { wgEdit = null; f.inp.remove(); }
  }
  im.wg = wg;
  shared.dirty = true;
  shared.anchorsDirty = true;
  shared.wgPanelDirty = true;
  if (im.id === shared.wgCur) wgNotify();
}
const wgText = f => (f.ed ? f.ed.text() : f.inp.value).replace(/[\r\n]+/g, ' ').slice(0, 300);
// Where a graph's list is being typed in when it's opened without saying.
function wgWhere(im) {
  const loc = WGG().locOf(im);
  if (loc === 'apart') { const q = eqsOf(im.id)[0]; return q ? ['apart', q.id] : ['panel']; }
  return [loc];
}
// May this person change entry i of the list here? (The student: not in the panel, nor what's in a locked folder.)
// A tap on a line's color dot: a little menu of its color, its thickness, and hiding it. tap: where, in the
// panel's own canvas (where 'panel') or on the board.
let wgLM = null;                       // { id, eid, m }
const WG_THICK_NAMES = ['Thin', 'Normal', 'Thick', 'Thicker'];
function wgLineMenuHide() { if (wgLM) { wgLM.m.remove(); wgLM = null; } }
function wgLineMenu(im, i, where, tap) {
  wgLineMenuHide();
  const G = WGG(), e = im.wg.st.ex[i];
  if (!e || e.fd || !G.COLORS) return;
  const line = () => { const im2 = images.get(im.id); return isGraph(im2) ? im2.wg.st.ex.find(q => q.id === e.id) : null; };
  const m = el('div', { class: 'skill-menu wg-lmenu', role: 'menu', 'aria-label': 'This line' });
  const sw = el('div', { class: 'wg-lm-row', 'aria-label': 'Color' }), th = el('div', { class: 'wg-lm-row', 'aria-label': 'Thickness' });
  const show = () => {
    const q = line();
    if (!q) { wgLineMenuHide(); return; }
    for (const b of sw.children) b.classList.toggle('on', b.dataset.c === q.c);
    for (const b of th.children) b.classList.toggle('on', +b.dataset.w === (q.w || 1));
    hide.textContent = q.h ? 'Show this line' : 'Hide this line';
  };
  const set = f => { const q = line(); if (!q) return; f(q); wgChanged(images.get(im.id), true); show(); };
  for (const c of G.COLORS) {
    const b = el('button', { type: 'button', class: 'wg-lm-c', 'data-c': c, 'aria-label': 'This color', style: '--c:' + c });
    b.addEventListener('click', () => set(q => { q.c = c; }));
    sw.append(b);
  }
  G.THICK.forEach((w, k) => {
    const b = el('button', { type: 'button', class: 'wg-lm-w', 'data-w': String(w), title: WG_THICK_NAMES[k], 'aria-label': WG_THICK_NAMES[k], style: '--w:' + Math.max(1, w * 2.6).toFixed(1) + 'px' });
    b.addEventListener('click', () => set(q => { if (w === 1) delete q.w; else q.w = w; }));
    th.append(b);
  });
  const hide = el('button', { type: 'button', class: 'wg-lm-h' });
  hide.addEventListener('click', () => { set(q => { q.h = !q.h; }); wgLineMenuHide(); });
  m.append(sw, th, hide);
  m.addEventListener('pointerdown', ev => ev.stopPropagation());
  $('#app').append(m);
  wgLM = { id: im.id, eid: e.id, m };
  show();
  // Beside the dot: from the panel's canvas, or from the board.
  let x, y;
  if (where === 'panel' && shared.wgPanel && shared.wgPanel.canvas) { const r = shared.wgPanel.canvas.getBoundingClientRect(); x = r.left + tap[0]; y = r.top + tap[1]; }
  else { x = (tap[0] - cam.x) * cam.z + shared.cvL; y = (tap[1] - cam.y) * cam.z + shared.cvT; }
  const r = m.getBoundingClientRect();
  if (x + 14 + r.width > innerWidth - 8) x -= r.width + 28;
  m.style.left = Math.round(clamp(x + 14, 8, innerWidth - r.width - 8)) + 'px';
  m.style.top = Math.round(clamp(y - 20, 8, innerHeight - r.height - 8)) + 'px';
}
// It goes when anything else is touched, on Esc, or when the board moves.
addEventListener('pointerdown', ev => { if (wgLM && !wgLM.m.contains(ev.target)) wgLineMenuHide(); }, true);
addEventListener('keydown', ev => { if (ev.key === 'Escape') wgLineMenuHide(); }, true);
addEventListener('wheel', () => wgLineMenuHide(), { capture: true, passive: true });
function wgMay(im, i, where) {
  if (role.host) return true;
  return where !== 'panel' && WGG().mayEdit(im, i, wgO());
}
// Typing in a line: the math editor (js/math/mathedit.js) builds it as it's typed, drawn right in the line. A hidden
// input gives it the keyboard. tap: where the line was tapped, for the cursor.
function wgOpen(im, eid, tap, where, at) {
  if (!where) [where, at] = wgWhere(im);
  const idx = im.wg.st.ex.findIndex(q => q.id === eid);
  if (!wgMay(im, idx, where)) return;
  if (wgEdit && wgEdit.id === im.id && wgEdit.eid === eid && !wgEdit.range && wgEdit.where === where) {
    if (tap) wgEdit.ed.tap = tap;
    wgEdit.inp.focus();
    shared.dirty = true; shared.wgPanelDirty = true;
    return;
  }
  wgClose();
  if (shared.textEdit) closeText();
  if (fillEdit) fillClose();
  const e = im.wg.st.ex.find(q => q.id === eid);
  if (!e || e.fd) return;
  const inp = el('input', { class: 'wg-keys', type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', 'aria-label': 'Type math here' });
  const ed = new window.MathKit.Editor(e.s);
  if (tap) ed.tap = tap;
  wgEdit = { id: im.id, eid, inp, ed, reveal: true, where, at, s0: e.s };
  $('#app').append(inp);
  ed.attach(inp, {
    change() {
      const f = wgEdit, im2 = f && f.ed === ed && images.get(f.id), e2 = isGraph(im2) && im2.wg.st.ex.find(q => q.id === f.eid);
      if (!e2) return;
      e2.s = wgText(f);
      if (e2.s !== f.s0) { WGG().dropPins(im2.wg.st, e2.id); f.s0 = e2.s; }    // its equation changed: its kept points go
      f.reveal = true;
      wgChanged(im2);
    },
    redraw() { shared.dirty = true; shared.wgPanelDirty = true; },
    // Keys the editor leaves: Enter (a new line), Esc, ↑ ↓ (other lines), Backspace on an empty line (it goes).
    key(ev) {
      if (ev.key === 'Enter') wgNext(1, true);
      else if (ev.key === 'Escape') wgClose();
      else if (ev.key === 'ArrowDown') wgNext(1);
      else if (ev.key === 'ArrowUp') wgNext(-1);
      else if (ev.key === 'Backspace' && ed.empty()) wgNext(-1, false, true);
      else return false;
      return true;
    },
  });
  inp.addEventListener('blur', () => setTimeout(() => { if (!shared.wgHold && wgEdit && wgEdit.inp === inp && document.activeElement !== inp) wgClose(); }, 0));
  wgSetCur(im.id);
  placeWgEdit();
  inp.focus();
  setTimeout(() => { if (wgEdit && wgEdit.inp === inp) inp.focus(); }, 0);
  shared.dirty = true; shared.wgPanelDirty = true;
}
// A box to type in over something: a slider's ends (lo, hi), t's range (tlo, thi), a folder's name (fname), or the
// graph's name (title, the teacher's).
const WG_NAMES = { lo: 'Smallest value', hi: 'Biggest value', tlo: 'Where t starts', thi: 'Where t ends', fname: 'Folder name', title: 'Name of the graph' };
function wgRange(im, i, which, where, at) {
  if (which === 'title' ? !role.host : !wgMay(im, i, where)) return;
  wgClose();
  const text = which === 'fname' || which === 'title', maths = which === 'tlo' || which === 'thi';     // t's ends take math
  let val;
  if (which === 'fname') { const e = im.wg.st.ex[i]; if (!e || !e.fd) return; val = e.s; }
  else if (which === 'title') val = WGG().NAME(im.wg.st);
  else {
    const rg = WGG().rangeOf(im, i, which);
    if (!rg) return;
    val = maths ? rg[which === 'thi' ? 1 : 0] : window.MathKit.fmt(which === 'hi' ? rg[1] : rg[0]).replace('−', '-');
  }
  const inp = el('input', { class: 'wg-edit ' + (text ? 'wg-name' : 'wg-num') + (where === 'panel' ? ' in-panel' : ''), type: 'text', inputmode: text || maths ? 'text' : 'decimal', spellcheck: 'false', autocomplete: 'off', maxlength: '40', 'aria-label': WG_NAMES[which] });
  inp.value = val;
  wgEdit = { id: im.id, i, range: which, inp, where: where || 'board', at };
  $('#app').append(inp);
  inp.addEventListener('pointerdown', ev => ev.stopPropagation());
  inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); wgClose(); } });
  inp.addEventListener('blur', () => setTimeout(() => { if (wgEdit && wgEdit.inp === inp && document.activeElement !== inp) wgClose(); }, 0));
  placeWgEdit();
  shared.dirty = true; shared.wgPanelDirty = true;
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
}
// Done typing: letters with no value yet get sliders, and sliders no line uses any more go. Returns how many were added.
export function wgClose() {
  const f = wgEdit;
  if (!f) return 0;
  wgEdit = null;
  f.inp.remove();
  shared.dirty = true; shared.wgPanelDirty = true;
  const im = images.get(f.id);
  if (!isGraph(im)) return 0;
  const G = WGG(), st = im.wg.st;
  if (f.range === 'fname') {
    const e = st.ex[f.i];
    if (e && e.fd) e.s = f.inp.value.replace(/[\r\n]+/g, ' ').trim().slice(0, 40) || 'Folder';
    wgChanged(im, true);
    return 0;
  }
  if (f.range === 'title') {
    const t = f.inp.value.replace(/[\r\n]+/g, ' ').trim().slice(0, 40);
    st.name = t === (st.calc ? 'Calculator' : 'Graph') ? '' : t;
    wgChanged(im, true);
    wgNotify();
    return 0;
  }
  if (f.range === 'tlo' || f.range === 'thi') {
    // A number or math (2pi, a + 1); a letter with no value yet gets a slider.
    G.setRange(im, f.i, f.range, f.inp.value);
    G.addSliders(im); G.pruneSliders(im);
    wgChanged(im, true);
    return 0;
  }
  if (f.range) {
    const L = window.MathKit.analyze([f.inp.value]).lines[0];
    if (L && L.kind === 'value') G.setRange(im, f.i, f.range, L.value);
    wgChanged(im, true);
    return 0;
  }
  const i = st.ex.findIndex(q => q.id === f.eid);
  let n = 0;
  if (i >= 0) {
    st.ex[i].s = wgText(f);
    if (st.ex[i].s !== f.s0) G.dropPins(st, f.eid);
    const t0 = G.listTotal(im);
    n = G.addSliders(im); G.pruneSliders(im);
    G.grow(im, t0);
  }
  wgChanged(im, true);
  return n;
}
// Enter: a new line under this one. ↑ ↓: the line above or below. Backspace on an empty line: it goes.
function wgNext(d, enter, drop) {
  const f = wgEdit, im = f && images.get(f.id);
  if (!isGraph(im) || f.range) return;
  const G = WGG(), st = im.wg.st, eid = f.eid, where = f.where, at = f.at, empty = !wgText(f).trim(), ro = !role.host;
  wgClose();
  const i = st.ex.findIndex(q => q.id === eid);
  if (i < 0) return;
  if (enter) {
    if (empty) return;
    const t0 = G.listTotal(im), j = G.addLine(st, i);
    G.grow(im, t0);
    wgChanged(im, true);
    wgOpen(im, st.ex[j].id, null, where, at);
    return;
  }
  if (drop) {
    const p = G.nextShown(im, i, -1, ro);
    if (p < 0) return;
    const pid = st.ex[p].id;
    G.delLine(st, i);
    wgChanged(im, true);
    wgOpen(im, pid, null, where, at);
    return;
  }
  const j = G.nextShown(im, i, d, ro);
  if (j >= 0) wgOpen(im, st.ex[j].id, null, where, at);
}
export function placeWgEdit() {
  const f = wgEdit, im = f && images.get(f.id);
  if (!isGraph(im)) { wgClose(); return; }
  const G = WGG(), O = wgO(), ed = wgEd(im), i = f.range ? -1 : wgIdx();
  let r = null;
  if (f.where === 'board') {
    if (im.pg !== page.cur) { wgClose(); return; }
    r = G.titleRect(im, O);
  } else {
    if (f.where !== 'panel' && im.pg !== page.cur) { wgClose(); return; }
    const lg = wgLG(im, f.where, f.at);
    if (!lg) { wgClose(); return; }
    if (!f.range && i >= 0 && f.reveal) {
      f.reveal = false;
      if (f.where === 'panel') wgPanelReveal(lg, i);
      else if (f.where === 'apart') { if (G.revealEqs(images.get(f.at), im, i, ed, O)) wgChanged(im); placeWgEdit(); return; }
      else if (f.where === 'dock' && G.revealDock(im, i, ed, O)) { wgChanged(im); placeWgEdit(); return; }
    }
    r = f.range ? G.listBoxRect(lg, f.i, f.range) : G.listEditRect(lg, i);
  }
  if (!r) { wgClose(); return; }
  if (f.where === 'panel') {
    const cv = shared.wgPanel.canvas, cr = cv.getBoundingClientRect(), sc = (cv.closest('.panel') || cv).getBoundingClientRect();
    const top = cr.top + r.y, out = top < sc.top || top + r.h > sc.bottom;
    Object.assign(f.inp.style, { left: cr.left + r.x + 'px', top: top + 'px', width: r.w + 'px', height: r.h + 'px', fontSize: r.fs + 'px', visibility: out ? 'hidden' : '' });
    return;
  }
  const z = cam.z;
  Object.assign(f.inp.style, { left: shared.cvL + (r.x - cam.x) * z + 'px', top: shared.cvT + (r.y - cam.y) * z + 'px', width: r.w * z + 'px', height: r.h * z + 'px', fontSize: r.fs * z + 'px' });
  // Scrolled out of the list: out of sight too.
  f.inp.style.visibility = r.clip && (r.y < r.clip[1] - 1 || r.y + r.h > r.clip[1] + r.clip[3] + 1) ? 'hidden' : '';
}

// One path for the mouse and the reMarkable pen
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { imageAt, imgApply, imgDone, imgDrag, imgGrab, r4, winStart } from './pictures.js?v=51';
import { shared } from './shared.js?v=51';
import { ERASER_PX, PAGE_W, SIZES, TEACHER } from './settings.js?v=51';
import { clamp, now, r2, randCode, store } from './helpers.js?v=51';
import {
  actor, awayIds, awayOn, cam, curLayer, locks, me, onSheet, page, redoStack, role, strokes, undoStack, viewLocked,
} from './board-state.js?v=51';
import { addPts, anchorPlain, mkStroke, nat, natW, placed, plain } from './strokes.js?v=51';
import { setCam, toWorld } from './view.js?v=51';
import { eraseWorld, flushOut, laserWorld } from './pointer.js?v=51';
import {
  clearSel, inSel, moveStrokes, restoreStroke, sel, selCorner, selectEnd, selectMove, selectStart, selHandleGrab,
  sendRepts, xfStrokes,
} from './selection.js?v=51';
import { shapes, shCopy, snapPt } from './shapes.js?v=51';
import { caretAt, openText, textAt } from './text.js?v=51';
import {
  closeText, fboxDone, fillAt, fillClose, fillEdit, fillOpen, isFill, selText, tboxDone, updateTextBar,
} from './fill-boxes.js?v=51';
import { tt, TT_R, ttCard, ttGrip, ttIn, ttWire } from './times-tables.js?v=51';
import {
  cardMenu, cardMenuHide, cardOpen, cardResize, cards, cardSendR1, cdGrab, cdHandles, cdOpen, lvAt,
} from './cards.js?v=51';
import { snipDone, snipFree } from './snip.js?v=51';
import {
  addShape, axesHandleGrab, polyTap, shapeDone, shapeDrag, shapeFromDrag, shapeGrab, shapeHandles, shApply,
  skillDrop, skNetBox,
} from './skill-check.js?v=51';
import { wgDown, wgHover, wgMove, wgSetDraw, wgSwAt, wgUp, wgUse } from './widgets.js?v=51';
import { toast } from './pages.js?v=51';
import { armHold, lineTo, rmWidth, sendLine } from './remarkable.js?v=51';
import { hostBroadcast } from './connection.js?v=51';
import { boxStart, hitBox, moveBox, sendView } from './students.js?v=51';
import { save } from './adding-files.js?v=51';
import { applyView, send, student } from './student.js?v=51';

// ---------- one path for the mouse and the reMarkable pen ----------
// What each tool does is written once, here, for every input: the mouse (or a finger, or a tablet's own pen) and the
// reMarkable pen. Each input keeps its own tools (the reMarkable pen has its own, apart from the mouse's) and its own
// action, so the two can work at once; but a tool does the same with either, and a new tool works with both.
//   inp.st: its tools (me, or rmT for the pen); inp.k: board units that count as one "pixel" of it (how near is near)
//   sp: the point on the screen (for moving the board and the students' boxes); o.p: pen pressure; o.free: Alt held
export function toolDown(inp, x, y, sp, o = {}) {
  // lv: the card (or the board, '') where this starts; the tool works only on what is on it.
  const lv = lvAt(x, y);
  shared.lvCur = lv;
  const st = inp.st, t = st.tool, k = inp.k, base = { pid: o.pid, inp, lv };
  const none = () => ({ ...base, kind: 'none' });
  // A student's move tool on a widget they use works the widget (like their other tools).
  if (t === 'hand' && (role.host || !wgUse(x, y, st))) return viewLocked() ? none() : { ...base, kind: 'pan', sx: sp.x, sy: sp.y, cx: cam.x, cy: cam.y };
  // A student's box: drag its name tab to move it, a corner to zoom (before anything under it, a graph too).
  if (role.host) { const hit = hitBox(sp); if (hit) return boxStart(hit, sp, base); }
  // An open card's corner (more or less room) or its close button, or a closed card's open button: the teacher's
  // card tool, any of a student's tools.
  if (cards.size && cdHandles(st)) {
    const g = cdGrab(x, y, k);
    if (g) return g.h === 'o' ? { ...base, kind: 'cdtap', c: g.c, sx: x, sy: y } : g.h === 'x' ? { ...base, kind: 'cdx', c: g.c } : { ...base, kind: 'cdsize', c: g.c, h: g.h, r: g.c.r1.slice(), sentT: 0 };
  }
  // The teacher's window tool on a widget's Use / Draw switch (for the student).
  if (role.host && t === 'win') { const sw = wgSwAt(x, y); if (sw) { wgSetDraw(sw, !sw.dr); return none(); } }
  if (wgUse(x, y, st)) { const w = wgDown(x, y, o); if (w) return { ...base, ...w }; if (!role.host) return none(); }
  if (role.host) {
    // A text box is a window: the window tool does everything with it (the select tool leaves it alone).
    // Drag it to move it, drag the dot on its right to make it wider or narrower, or click in it to type, with the
    // cursor where it was clicked (as in Word). Clicking away finishes.
    if (t === 'win') {
      const cur = selText();
      if (cur && cur.pg === page.cur) {
        const hd = shapeHandles(cur)[0];
        if (Math.hypot(x - hd.x, y - hd.y) <= 12 * k) {
          if (shared.textEdit) closeText();
          if (fillEdit) fillClose();
          const s = shapes.get(cur.id);
          if (s) { shared.shSel = s.id; return { ...base, kind: 'shape', id: s.id, h: 'bw', sx: x, sy: y, s0: shCopy(s), last: 0 }; }
        }
      }
      let tx = textAt(x, y, (inp.pen ? 4 : 2) * k);
      if (tx) {
        if (shared.textEdit) { closeText(); tx = shapes.get(tx.id); }
        if (tx) {
          clearSel(); shared.shSel = tx.id; sel.shapes.add(tx.id); shared.dirty = true; updateTextBar();   // its size, in the bar
          return { ...base, kind: 'shape', id: tx.id, h: 'move', sx: x, sy: y, s0: shCopy(tx), last: 0, tap: caretAt(tx, x, y) };
        }
      }
      if (shared.textEdit) { closeText(); clearSel(); updateTextBar(); return none(); }   // clicking away finishes it, as in Word
      if (selText()) { clearSel(); updateTextBar(); }                            // a picked text lets go; a picture may be next
    }
  }
  if (role.host && tt && ttGrip(x, y) && !['laser', 'skill', 'snip', 'cover', 'card', 'shape'].includes(t))
    return { ...base, kind: 'ttsize', sentT: 0 };
  if (role.host && tt && ttIn(x, y) && !['laser', 'skill', 'snip', 'cover', 'card', 'shape'].includes(t))
    return { ...base, kind: 'ttmove', gx: x - tt.at.x, gy: y - tt.at.y, sentT: 0 };
  if (role.host && cardMenu) cardMenuHide();
  if (t === 'pen' || t === 'hl') return strokeStart(inp, x, y, o, base);
  if (t === 'eraser') { const a = { ...base, kind: 'erase', removed: [], last: null }; eraseWorld(x, y, ERASER_PX * k, a); return a; }
  if (t === 'laser') { const a = { ...base, kind: 'laser', key: randCode(6), out: [] }; laserWorld(x, y, a); return a; }
  if (t === 'select') return Object.assign(axesHandleGrab(x, y, 12 * k) || selHandleGrab(x, y, 4 * k) || shapeGrab(x, y, 12 * k) || selectStart(x, y, 4 * k), base);
  if (!role.host) return none();
  if (t === 'shape') {
    const q = snapPt(x, y, !!o.free);
    if (st.shape !== 'poly') return { ...base, kind: 'mkshape', a: q, b: q, free: !!o.free, st };
    polyTap(q, st);
    return none();
  }
  if (t === 'fill') {
    const hit = fillAt(x, y);
    if (hit) return { ...base, kind: 'filltap', id: hit.id };
    return { ...base, kind: 'fbox', a: [x, y], b: [x, y] };
  }
  if (t === 'text') {
    // Drag across where the box goes (or just tap or click), or tap a text to change it; a tap while typing finishes.
    const hit = textAt(x, y, (inp.pen ? 4 : 2) * k);
    if (shared.textEdit) { closeText(); return none(); }
    if (hit) { openText(0, 0, hit, 0, caretAt(hit, x, y)); return none(); }
    return { ...base, kind: 'tbox', a: [x, y], b: [x, y] };
  }
  if (t === 'snip' || t === 'skill' || t === 'cover' || t === 'card') {
    if (t === 'skill') skillDrop();
    return { ...base, kind: 'snip', a: [x, y], b: [x, y], byPen: inp.pen, poly: snipFree(t) ? [x, y] : null };
  }
  if (t === 'win') return Object.assign(winStart(x, y, 12 * k) || { kind: 'none' }, base);
  return none();
}
export function toolMove(a, x, y, sp, o = {}) {
  const k = a.inp ? a.inp.k : 1 / cam.z;
  if (a.lv != null) shared.lvCur = a.lv;
  switch (a.kind) {
    case 'draw': strokeMove(a, x, y, o.p); break;
    case 'erase': eraseWorld(x, y, ERASER_PX * k, a); break;
    case 'laser': laserWorld(x, y, a); break;
    case 'lasso': case 'scale': case 'rot': case 'move': selectMove(a, x, y, (a.inp && a.inp.pen ? 2 : 3) * k); return;
    case 'img': imgDrag(a, x, y); return;
    case 'wg': wgMove(a, x, y); return;
    case 'shape':
      if (a.tap != null) { if (Math.hypot(x - a.sx, y - a.sy) < 4 * k) return; a.tap = null; }
      shapeDrag(a, x, y, !!o.free); return;
    case 'tbox': case 'fbox': a.b = [x, y]; break;
    case 'snip': a.b = [x, y]; if (a.poly) a.poly.push(x, y); if (a.inp && a.inp.st.tool === 'skill') skNetBox(a); break;
    case 'mkshape': a.b = snapPt(x, y, !!o.free); a.free = !!o.free; break;
    case 'cdsize': cardResize(a, x, y); return;
    case 'cdtap': if (Math.hypot(x - a.sx, y - a.sy) > 6 * k) a.moved = true; return;
    case 'ttsize': {
      // From the bottom-right corner, around the top-left one, keeping the card's shape.
      if (!tt) return;
      const w = r2(clamp(Math.max(x - tt.at.x, (y - tt.at.y) * TT_R), 60 / cam.z, PAGE_W));
      tt.at.w = ttCard.w = w; tt.at.h = ttCard.h = r2(w / TT_R);
      if (Date.now() - a.sentT > 50) { a.sentT = Date.now(); hostBroadcast({ t: 'tt', s: ttWire() }); }
      shared.dirty = true;
      return;
    }
    case 'ttmove': {
      if (!tt) return;
      tt.at.x = ttCard.x = r2(x - a.gx); tt.at.y = ttCard.y = r2(y - a.gy);
      if (Date.now() - a.sentT > 50) { a.sentT = Date.now(); hostBroadcast({ t: 'tt', s: ttWire() }); }
      shared.dirty = true;
      return;
    }
    case 'pan': setCam(a.cx - (sp.x - a.sx) / cam.z, a.cy - (sp.y - a.sy) / cam.z, cam.z); return;
    case 'box': moveBox(a, sp.x, sp.y); return;
    default: return;
  }
  // The pen sends at least 30 times a second, even when this tab isn't being redrawn (the mouse's go every frame).
  if (a.inp && a.inp.pen && Date.now() - (a.flushT || 0) > 33) { a.flushT = Date.now(); flushOut(a); }
  shared.dirty = true;
}
export function toolUp(a) {
  clearTimeout(a.holdT);
  switch (a.kind) {
    case 'lasso': case 'move': case 'scale': case 'rot': selectEnd(a); break;
    case 'img': imgDone(a); break;
    case 'wg': wgUp(a); break;
    case 'shape': {
      const s = shapes.get(a.id);
      if (a.tap != null) { if (s) openText(0, 0, s, 0, a.tap); break; }
      shapeDone(a);
      break;
    }
    case 'mkshape': shared.fromPen = !!(a.inp && a.inp.pen); try { addShape(shapeFromDrag(a.st.shape, a.a, a.b, a.free), a.st); } finally { shared.fromPen = false; } break;
    case 'snip': snipDone(a); break;
    case 'cdx': if (cards.has(a.c.id) && cdOpen(a.c)) cardOpen(a.c, false); break;
    case 'cdtap': if (!a.moved && cards.has(a.c.id) && !cdOpen(a.c)) cardOpen(a.c, true); break;
    case 'ttmove': if (tt) hostBroadcast({ t: 'tt', s: ttWire() }); break;
    case 'ttsize': if (tt) { hostBroadcast({ t: 'tt', s: ttWire() }); store.set('rtn-class-tt-w', r2(tt.at.w)); } break;
    case 'cdsize': if (cards.has(a.c.id)) cardSendR1(a.c); break;
    case 'tbox': tboxDone(a); break;
    case 'fbox': fboxDone(a); break;
    case 'filltap': { const s = shapes.get(a.id); if (isFill(s)) fillOpen(s); break; }
    case 'draw':
      flushOut(a);
      if (a.line) sendLine(a);
      if (strokes.has(a.s.id)) {
        // A tap with the pen on a fill-in box opens it for typing rather than leaving a dot.
        const s = a.s, b = s.bb, fb = (b[2] - b[0]) * cam.z < 4 && (b[3] - b[1]) * cam.z < 4 ? fillAt((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) : null;
        if (fb) { strokes.delete(s.id); shared.net.remove([s]); fillOpen(fb); break; }
      }
      pushUndo({ type: 'add', ids: [a.s.id] });
      break;
    case 'erase': {
      if (a.removed.length) pushUndo({ type: 'erase', strokes: a.removed });
      break;
    }
    case 'laser': flushOut(a); break;
    case 'box': sendView(a.st); save(); break;
  }
  shared.dirty = true;
}
// Writing: the pen and the highlighter. The reMarkable pen also gives its pressure (firm is full, light is fine),
// and can hold still at the end of a line to make it straight.
function strokeStart(inp, x, y, o, base) {
  if (!onSheet(x, y)) return { ...base, kind: 'none' };      // past the edge of the page: nothing to write on
  const st = inp.st, tool = st.tool === 'hl' ? 'hl' : 'pen', w = SIZES[tool][st.size];
  const pr = inp.pen && tool === 'pen' && o.p != null;
  const s = mkStroke(anchorPlain({
    id: actor() + ':' + randCode(8), by: actor(), pg: page.cur, ly: curLayer(), lv: base.lv, tool, color: st.color,
    w: pr ? w * 1.25 : w, pts: [r2(x), r2(y)], ws: pr ? [r2(rmWidth(w, o.p))] : null,
  }));
  strokes.set(s.id, s);
  const a = { ...base, kind: 'draw', s, base: w, t0: now(), out: [], ows: pr ? [] : null, lx: x, ly: y, hx: x, hy: y, line: null, lineT: 0 };
  if (inp.pen || !role.host) armHold(a);        // the reMarkable pen, and every student (finger, pencil or mouse)
  shared.net.begin(s);
  shared.dirty = true;
  return a;
}
function strokeMove(a, x, y, p) {
  const k = a.inp.k;
  if (a.line) { lineTo(a, x, y); return; }          // a held line: the pen moves its far end
  if ((a.inp.pen || !role.host) && Math.hypot(x - a.hx, y - a.hy) > 3 * k) { a.hx = x; a.hy = y; armHold(a); }
  if (Math.hypot(x - a.lx, y - a.ly) < (a.inp.pen ? 0.5 : 1) * k) return;
  a.lx = x; a.ly = y;
  const q = nat(a.s, x, y), w = a.ows ? [natW(a.s, rmWidth(a.base, p))] : null;
  addPts(a.s, q, w);
  a.out.push(q[0], q[1]);
  if (w) a.ows.push(w[0]);
}
// The mouse's action ends (the pen's ends in rmEndStroke).
export function endAction() {
  const a = shared.act;
  shared.act = null;
  if (!a) return;
  toolUp(a);
  if (a.fillTap) { const s = shapes.get(a.fillTap.id); if (isFill(s)) fillOpen(s); }
  if (a.kind === 'draw' && student.pendingView) { const v = student.pendingView; student.pendingView = null; applyView(v); }
  updateCursor();
  shared.dirty = true;
}

export function pushUndo(u) {
  if (awayOn()) { if (u.type === 'add') for (const id of u.ids) awayIds.add(id); saveAwaySoon(); }
  u.pg = page.cur;
  undoStack.push(u);
  if (undoStack.length > 300) undoStack.shift();
  redoStack.length = 0;            // something new happened, so there is nothing left to redo
}
// Turn a change back. Returns the change that would bring it back again (for redo), or null if nothing was left to change.
function revert(u) {
  if (u.type === 'imgs') { imgApply(u.before, u.wg); return { type: 'imgs', before: u.after, after: u.before, pg: u.pg, wg: u.wg }; }
  if (u.type === 'shapes') { shApply(u.before); return { type: 'shapes', before: u.after, after: u.before, pg: u.pg }; }
  if (u.type === 'multi') {
    const parts = u.parts.slice().reverse().map(revert).filter(Boolean);
    return parts.length ? { type: 'multi', parts, pg: u.pg } : null;
  }
  if (u.type === 'add') {
    const list = u.ids.map(id => strokes.get(id)).filter(Boolean);
    if (!list.length) return null;
    list.forEach(s => { strokes.delete(s.id); sel.ids.delete(s.id); });
    shared.net.remove(list);
    return { type: 'erase', strokes: list.map(plain), pg: u.pg };
  }
  if (u.type === 'pts') {
    let any = false;
    for (const o of u.before) { const s = strokes.get(o.id); if (!s) continue; restoreStroke(s, o); sendRepts(s); any = true; }
    if (!any) return null;
    save();
    return { type: 'pts', before: u.after, after: u.before, pg: u.pg };
  }
  if (u.type === 'xf') {
    const list = u.ids.map(id => strokes.get(id)).filter(Boolean);
    if (!list.length) return null;
    const b = { type: 'xf', ids: u.ids, k: r4(1 / u.k), ox: r2(u.ox + u.dx), oy: r2(u.oy + u.dy), dx: -u.dx, dy: -u.dy, pg: u.pg };
    xfStrokes(list, b.k, b.ox, b.oy, b.dx, b.dy);
    shared.net.xf(list, b.k, b.ox, b.oy, b.dx, b.dy);
    return b;
  }
  if (u.type === 'move') {
    const list = u.ids.map(id => strokes.get(id)).filter(Boolean);
    if (!list.length) return null;
    moveStrokes(list, -u.dx, -u.dy);
    shared.net.move(list, -u.dx, -u.dy);
    return { type: 'move', ids: u.ids, dx: -u.dx, dy: -u.dy, pg: u.pg };
  }
  const list = u.strokes.filter(o => !strokes.has(o.id)).map(mkStroke);
  if (!list.length) return null;
  list.forEach(s => strokes.set(s.id, s));
  shared.net.add(list);
  return { type: 'add', ids: list.map(s => s.id), pg: u.pg };
}
// Undo and redo only reach changes on the page everyone is looking at.
// What a student did while the teacher was away, kept in their browser: { cv: which board, strokes }.
export const awayKey = () => 'rtn-away-' + shared.room;
let awayT = null;
function saveAwaySoon() { clearTimeout(awayT); awayT = setTimeout(saveAway, 300); }
function saveAway() {
  if (role.host) return;
  placed();
  const list = [...awayIds].map(id => strokes.get(id)).filter(Boolean).map(plain);
  if (!list.length) { localStorage.removeItem(awayKey()); return; }
  store.set(awayKey(), { cv: student.cv || '', at: Date.now(), name: student.name, strokes: list });
}
// Back on the same board: offer the teacher what was done meanwhile (they accept it or not).
export function offerAway() {
  const w = store.get(awayKey(), null);
  if (!w || !Array.isArray(w.strokes) || !w.strokes.length) return;
  if (!student.cv || w.cv !== student.cv) return;          // another board: wait for that one to open
  send({ t: 'awaywork', strokes: w.strokes.slice(0, 3000) });
  toast(`${TEACHER} is looking at the work you did on your own.`, 5000);
}
function history(from, to) {
  if (!role.host && !awayOn() && (!student.connected || locks.paused)) return;
  if (shared.act) return;
  if (awayOn()) saveAwaySoon();
  for (let i = from.length - 1; i >= 0; i--) {
    if (from[i].pg !== page.cur) continue;
    const back = revert(from.splice(i, 1)[0]);
    if (back) { to.push(back); shared.dirty = true; return; }
  }
}
export const undo = () => history(undoStack, redoStack);
export const redo = () => history(redoStack, undoStack);

// The pointer over a selection handle: corners resize, sides stretch.
const hCursor = h => (h >= 4 ? (h % 2 ? 'ew-resize' : 'ns-resize') : h % 2 ? 'nesw-resize' : 'nwse-resize');
export function updateCursor(hit) {
  let c;
  if (shared.act && shared.act.kind === 'pan') c = 'grabbing';
  else if (shared.act && shared.act.kind === 'box') c = shared.act.mode === 'move' ? 'grabbing' : (shared.act.corner % 2 ? 'nesw-resize' : 'nwse-resize');
  else if (hit) c = hit.mode === 'move' ? 'grab' : (hit.corner % 2 ? 'nesw-resize' : 'nwse-resize');
  else if (shared.act && shared.act.kind === 'scale') c = hCursor(shared.act.h);
  else if (shared.act && shared.act.kind === 'rot') c = 'grabbing';
  else if (shared.act && (shared.act.kind === 'move' || shared.act.kind === 'img')) c = shared.act.mode === 'resize' || shared.act.mode === 'crop' ? (shared.act.corner % 2 ? 'nesw-resize' : 'nwse-resize') : 'grabbing';
  else if (shared.act && shared.act.kind === 'wg') c = ['graph', 'axx', 'axy', 'list'].includes(shared.act.h.r) ? 'grabbing' : 'pointer';
  else if (shared.act && shared.act.kind === 'ttsize') c = 'nwse-resize';
  else if (shared.act && shared.act.kind === 'cdsize') c = shared.act.h % 2 ? 'nesw-resize' : 'nwse-resize';
  else if (cards.size && shared.hover && cdHandles(me) && cdGrab(...toWorld(shared.hover.x, shared.hover.y), 1 / cam.z)) { const g = cdGrab(...toWorld(shared.hover.x, shared.hover.y), 1 / cam.z); c = g.h === 'x' || g.h === 'o' ? 'pointer' : g.h % 2 ? 'nesw-resize' : 'nwse-resize'; }
  else if (shared.act && shared.act.kind === 'ttmove') c = 'grabbing';
  else if (role.host && tt && shared.hover && !['laser', 'skill', 'snip', 'cover', 'card', 'shape'].includes(me.tool) && ttGrip(...toWorld(shared.hover.x, shared.hover.y))) c = 'nwse-resize';
  else if (role.host && tt && shared.hover && !['laser', 'skill', 'snip', 'cover', 'card', 'shape'].includes(me.tool) && ttIn(...toWorld(shared.hover.x, shared.hover.y))) c = 'grab';
  else if (role.host && me.tool === 'win' && shared.hover && wgSwAt(...toWorld(shared.hover.x, shared.hover.y))) c = 'pointer';
  else if (!shared.spaceDown && shared.hover && wgUse(...toWorld(shared.hover.x, shared.hover.y)) && wgHover(...toWorld(shared.hover.x, shared.hover.y))) c = wgHover(...toWorld(shared.hover.x, shared.hover.y));
  else if (shared.spaceDown || me.tool === 'hand') c = viewLocked() ? 'default' : 'grab';
  else if (me.tool === 'win') {
    const [hx, hy] = shared.hover ? toWorld(shared.hover.x, shared.hover.y) : [NaN, NaN];
    const g = shared.hover && imgGrab(hx, hy, 12 / cam.z);
    c = shared.hover && role.host && textAt(hx, hy, 2 / cam.z) ? 'text' : g ? (g.mode === 'move' ? 'move' : g.mode === 'pan' ? 'grab' : g.mode === 'sbx' || g.mode === 'sby' ? 'default' : (g.corner % 2 ? 'nesw-resize' : 'nwse-resize'))
      : shared.hover && imageAt(hx, hy) ? 'pointer' : 'default';
  }
  else if (me.tool === 'select') {
    const [hx, hy] = shared.hover ? toWorld(shared.hover.x, shared.hover.y) : [NaN, NaN];
    c = !shared.hover ? 'default' : (sc => (sc >= 0 ? hCursor(sc) : inSel(hx, hy, 4 / cam.z) ? 'move' : 'default'))(selCorner(hx, hy, 12 / cam.z));
  }
  else if (me.tool === 'eraser' || me.tool === 'laser') c = 'none';
  else if (me.tool === 'text') c = 'text';
  else c = 'crosshair';
  shared.cv.style.cursor = c;
}

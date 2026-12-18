// Pointer input: mouse, pen and touch
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { pushLaser } from './layers.js?v=51';
import { shared } from './shared.js?v=51';
import { MAX_Z, MIN_Z, TEACHER } from './settings.js?v=51';
import { clamp, now, r2 } from './helpers.js?v=51';
import {
  awayOn, cam, canErase, evX, evY, locks, me, onLayer, page, ptrs, rmT, role, shown, strokes, viewLocked,
} from './board-state.js?v=51';
import { placed, plain } from './strokes.js?v=51';
import { setCam, toWorld, zoomAt } from './view.js?v=51';
import { clearSel, sel } from './selection.js?v=51';
import { deleteSel, duplicateSel } from './clipboard.js?v=51';
import { images, imgCrop, inBox, wheelPicture } from './pictures.js?v=51';
import { endAction, redo, toolDown, toolMove, undo, updateCursor } from './pen-path.js?v=51';
import { shapes, snapPt } from './shapes.js?v=51';
import { fillAt } from './fill-boxes.js?v=51';
import { lvAt } from './cards.js?v=51';
import { finishPoly, skillDrop, skillPend } from './skill-check.js?v=51';
import { wgListWheel, wgPoiHover, wgUse, wgWheel } from './widgets.js?v=51';
import { closePops, setTool } from './toolbar.js?v=51';
import { toast } from './pages.js?v=51';
import { rm, rmScale, students } from './remarkable.js?v=51';
import { hitBox } from './students.js?v=51';
import { setPage } from './adding-files.js?v=51';
import { send, student } from './student.js?v=51';

// ---------- pointer input ----------
export function bindInput() {
  shared.cv.addEventListener('pointerdown', onDown);
  shared.cv.addEventListener('pointermove', onMove);
  shared.cv.addEventListener('pointerup', onUp);
  shared.cv.addEventListener('pointercancel', onUp);
  shared.cv.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') { shared.hover = null; shared.dirty = true; wgPoiHover(NaN, NaN); if (!role.host) sendPtr(null); } });
  shared.cv.addEventListener('contextmenu', e => e.preventDefault());
  shared.cv.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('gesturestart', e => e.preventDefault());   // stop Safari's page zoom
  addEventListener('keydown', onKey);
  addEventListener('keyup', e => { if (e.key === ' ') { shared.spaceDown = false; updateCursor(); } });
}

// Phones and tablets, with or without a stylus (S Pen, Apple Pencil):
//  - the pen always writes, and while it is near the screen, fingers and palms on their own do nothing;
//  - with no pen about, one finger writes;
//  - two fingers move and zoom the board, once they have clearly moved (finger taps do nothing).
// A contact as big as a palm (where the browser reports its size) cancels any finger gesture it joins.
// The two inputs that share the tools (see toolDown): the mouse, and the reMarkable pen.
export const MOUSE = { st: me, pen: false, get k() { return 1 / cam.z; } };
export const PEN = { st: rmT, pen: true, get k() { return rmScale(); } };
const PALM_PX = 44, PEN_GAP = 2500;
let penT = -1e9, penDown = false;
const penNear = () => penDown || now() - penT < PEN_GAP;
const touchPtrs = () => [...ptrs].filter(([, q]) => q.type === 'touch');

function onDown(e) {
  if (role.preview) return;           // the teacher's student view only looks
  const touch = e.pointerType === 'touch';
  if (e.pointerType === 'pen') { shared.penSeen = true; penDown = true; penT = now(); }
  if (e.pointerType === 'mouse' && e.button > 2) return;
  try { shared.cv.setPointerCapture(e.pointerId); } catch { /* fine */ }
  const palm = touch && Math.max(e.width || 0, e.height || 0) > PALM_PX;
  ptrs.set(e.pointerId, { x: evX(e), y: evY(e), sx: evX(e), sy: evY(e), type: e.pointerType, palm });
  closePops(true);
  if (!touch && shared.act && shared.act.touch) dropTouch();     // the pen (or mouse) wins over whatever a finger or palm started

  if (touch) {
    if (shared.act && !shared.act.touch) return;            // the pen is writing: fingers and palms do nothing
    const fingers = touchPtrs(), ids = fingers.map(([id]) => id);
    if (fingers.some(([, q]) => q.palm) || (ids.length === 1 && penNear())) {
      if (shared.act) dropTouch();
      shared.act = { kind: 'none', touch: true };
      return;
    }
    // A second finger turns the gesture into a two-finger move (and drops a stroke that only just started).
    if (ids.length >= 2) {
      if (shared.act && shared.act.kind === 'draw') {
        if (now() - shared.act.t0 < 350 || shared.act.s.pts.length < 24) cancelStroke(); else endAction();
      } else if (shared.act && shared.act.kind === 'lasso') { shared.act = null; shared.dirty = true; }   // a pinch, not a selection
      else if (shared.act && shared.act.kind !== 'pinch' && shared.act.kind !== 'none') endAction();
      shared.act = ids.length === 2 && !viewLocked() ? startPinch(ids) : { kind: 'none' };
      shared.act.touch = true;
      return;
    }
  }
  if (shared.act) return;

  const p = { x: evX(e), y: evY(e) };
  // The middle or right button, or the space bar, always moves the board.
  if (e.button === 1 || e.button === 2 || shared.spaceDown) {
    shared.act = viewLocked() ? { kind: 'none', pid: e.pointerId, inp: MOUSE } : { kind: 'pan', pid: e.pointerId, inp: MOUSE, sx: p.x, sy: p.y, cx: cam.x, cy: cam.y };
    updateCursor();
    return;
  }
  if (!role.host && me.tool !== 'hand') {
    if (!student.connected && !awayOn()) { shared.act = { kind: 'none' }; return; }
    if (student.connected && locks.paused) { toast(`${TEACHER} has paused your pen for a moment.`); shared.act = { kind: 'none' }; return; }
  }
  if (me.tool === 'text' && role.host) e.preventDefault();
  const [x, y] = toWorld(p.x, p.y);
  shared.act = toolDown(MOUSE, x, y, p, { pid: e.pointerId, free: e.altKey, shift: e.shiftKey });
  if (touch) shared.act.touch = true;
  // A student's tap on a fill-in box opens it for typing, whatever their tool (the pen's tap is seen when it lifts).
  if (!role.host && shared.act.kind !== 'draw' && shapes.size) { const fb = fillAt(x, y); if (fb) shared.act.fillTap = { id: fb.id, sx: p.x, sy: p.y }; }
  updateCursor();
  shared.dirty = true;
}

// Whatever a finger or palm was doing stops: a stroke that only just started disappears.
function dropTouch() {
  const a = shared.act;
  if (!a) return;
  if (a.kind === 'draw') { if (now() - a.t0 < 1000) cancelStroke(); else endAction(); }
  else if (['lasso', 'pan', 'pinch', 'none'].includes(a.kind)) shared.dirty = true;
  else endAction();
  shared.act = null;
}

function onMove(e) {
  const q = ptrs.get(e.pointerId);
  if (q) { q.x = evX(e); q.y = evY(e); }
  if (e.pointerType === 'pen') penT = now();
  if (e.pointerType !== 'touch') {
    shared.hover = { x: evX(e), y: evY(e) };
    if (me.tool === 'eraser' || me.tool === 'laser') shared.dirty = true;
    if (!role.host) sendPtr(shared.hover);
  }
  if (shared.draft && shared.draft.st !== rmT && e.pointerType !== 'touch') { const [x, y] = toWorld(evX(e), evY(e)); shared.draft.hover = snapPt(x, y, e.altKey); shared.dirty = true; }
  if (!shared.act) {
    if (e.pointerType !== 'touch') { shared.lvCur = lvAt(...toWorld(shared.hover.x, shared.hover.y)); wgPoiHover(...toWorld(shared.hover.x, shared.hover.y)); updateCursor(role.host ? hitBox(shared.hover) : null); }
    return;
  }
  if (shared.act.kind === 'pinch') { movePinch(); return; }
  if (e.pointerId !== shared.act.pid) return;
  if (shared.act.fillTap && Math.hypot(evX(e) - shared.act.fillTap.sx, evY(e) - shared.act.fillTap.sy) > 6) shared.act.fillTap = null;
  // Writing takes every point the mouse or pen passed through since the last move, not only the last one.
  let list = shared.act.kind === 'draw' && e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  if (!list.length) list = [e];
  for (const ev of list) {
    const sp = { x: evX(ev), y: evY(ev) }, [x, y] = toWorld(sp.x, sp.y);
    toolMove(shared.act, x, y, sp, { free: e.altKey });
  }
}

function onUp(e) {
  ptrs.delete(e.pointerId);
  if (e.pointerType === 'pen') { penDown = false; penT = now(); }
  if (e.pointerType === 'touch') { shared.hover = null; shared.dirty = true; }
  if (shared.act) {
    if (shared.act.kind === 'pinch' || shared.act.kind === 'none') {
      const left = touchPtrs().length;
      shared.act = left ? { kind: 'none', touch: true } : null;   // wait until every finger is up
    } else if (e.pointerId === shared.act.pid) endAction();
  }
}

function onWheel(e) {
  e.preventDefault();
  const mouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40);
  if (role.host && imgCrop && wheelPicture(e, mouseWheel)) return;
  if (!(e.ctrlKey || e.metaKey) && wgListWheel(e)) return;      // a list of equations too long for its place
  if (wgUse(...toWorld(evX(e), evY(e))) && wgWheel(e, mouseWheel)) return;
  if (viewLocked()) return;
  if (e.ctrlKey || e.metaKey) zoomAt(evX(e), evY(e), cam.z * Math.exp(-e.deltaY * 0.01));   // trackpad pinch
  else if (mouseWheel) zoomAt(evX(e), evY(e), cam.z * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
  else setCam(cam.x + (e.shiftKey ? e.deltaY : e.deltaX) / cam.z, cam.y + (e.shiftKey ? 0 : e.deltaY) / cam.z, cam.z);
}

function onKey(e) {
  if (e.target.closest && e.target.closest('input, textarea, dialog')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'd') { e.preventDefault(); duplicateSel(); return; }
  if (role.host && (e.key === 'PageUp' || e.key === 'PageDown')) { e.preventDefault(); setPage(page.cur + (e.key === 'PageDown' ? 1 : -1)); return; }
  if (e.key === ' ') { e.preventDefault(); if (!shared.spaceDown) { shared.spaceDown = true; updateCursor(); } return; }
  if (shared.draft && e.key === 'Enter') { e.preventDefault(); finishPoly(); return; }
  if (shared.draft && e.key === 'Backspace') { e.preventDefault(); shared.draft.pts.splice(-2); if (!shared.draft.pts.length) shared.draft = null; shared.dirty = true; return; }
  if (e.key === 'Escape') {
    if (skillPend) { skillDrop(); return; }
    // A loop, box or shape still being dragged out stops, and nothing is selected.
    if (shared.act && ['lasso', 'snip', 'mkshape'].includes(shared.act.kind)) { shared.act = { kind: 'none', pid: shared.act.pid }; shared.dirty = true; updateCursor(); return; }
    if (rm.act && ['lasso', 'snip', 'mkshape'].includes(rm.act.kind)) { rm.act = { kind: 'none' }; shared.dirty = true; return; }
    if (shared.draft) { shared.draft = null; shared.dirty = true; return; }
    closePops(); clearSel(); return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && (sel.ids.size || shared.imgSel || shared.shSel)) { e.preventDefault(); deleteSel(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = { p: 'pen', h: 'hl', e: 'eraser', l: 'laser', s: 'select', w: 'win', v: 'hand' }[e.key.toLowerCase()];
  if (t && (t !== 'win' || role.host)) setTool(t);
}

function startPinch(ids) {
  const [a, b] = ids.map(id => ptrs.get(id));
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const [wx, wy] = toWorld(mx, my);
  return { kind: 'pinch', touch: true, live: false, ids, mx, my, wx, wy, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: cam.z };
}
function movePinch() {
  const [a, b] = shared.act.ids.map(id => ptrs.get(id));
  if (!a || !b) return;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
  if (!shared.act.live) {
    const wary = penNear();
    if (Math.hypot(mx - shared.act.mx, my - shared.act.my) < (wary ? 30 : 12) && Math.abs(d / shared.act.d0 - 1) < (wary ? 0.15 : 0.08)) return;
    shared.act = Object.assign(startPinch(shared.act.ids), { live: true });   // start from here, so the board doesn't jump
    return;
  }
  const z = clamp(shared.act.z0 * d / shared.act.d0, MIN_Z, MAX_Z);
  setCam(shared.act.wx - mx / z, shared.act.wy - my / z, z);
}

function cancelStroke() {
  const s = shared.act.s;
  shared.act = null;
  strokes.delete(s.id);
  shared.net.remove([s]);
  shared.dirty = true;
}
export function flushOut(a) {
  if (!a.out || !a.out.length) return;
  if (a.kind === 'draw') shared.net.pts(a.s.id, a.out, a.ows);
  else if (a.kind === 'laser') shared.net.laser(a.key, a.out);
  a.out = [];
  if (a.ows) a.ows = [];
}

export function eraseWorld(x, y, rad, a) {
  const prev = a.last || [x, y];
  a.last = [x, y];
  const hit = [];
  placed();
  for (const s of strokes.values()) {
    if (!canErase(s) || !shown(s) || !onLayer(s)) continue;
    if (s.n) {
      // Writing on a picture can only be rubbed out where it shows (inside the picture; writing on a graph's
      // equations, inside their list, which can hang under the graph or be a window of its own).
      const im = images.get(s.im), box = s.clip || (im && [im.x, im.y, im.w, im.h]);
      if (box && !(inBox(x, y, box, rad) || inBox(prev[0], prev[1], box, rad))) continue;
    }
    const pad = rad + s.w / 2;
    if (Math.max(x, prev[0]) < s.bb[0] - pad || Math.min(x, prev[0]) > s.bb[2] + pad ||
        Math.max(y, prev[1]) < s.bb[1] - pad || Math.min(y, prev[1]) > s.bb[3] + pad) continue;
    if (strokeNear(s, prev, [x, y], pad)) hit.push(s);
  }
  if (!hit.length) return;
  for (const s of hit) { strokes.delete(s.id); a.removed.push(plain(s)); }
  shared.net.remove(hit);
  shared.dirty = true;
}
export function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
  const t = L ? clamp(((px - ax) * dx + (py - ay) * dy) / L, 0, 1) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
function strokeNear(s, a, b, pad) {
  const p = s.pts;
  // Writing on a graph that's off the grid can't be seen, so it isn't erased.
  if (s.clip && (b[0] < s.clip[0] - pad || b[0] > s.clip[0] + s.clip[2] + pad || b[1] < s.clip[1] - pad || b[1] > s.clip[1] + s.clip[3] + pad)) return false;
  for (let i = 0; i + 1 < p.length; i += 2) {
    if (segDist(p[i], p[i + 1], a[0], a[1], b[0], b[1]) <= pad) return true;
    if (i + 3 < p.length && segDist(b[0], b[1], p[i], p[i + 1], p[i + 2], p[i + 3]) <= pad) return true;
  }
  return false;
}

// A student's mouse, for the teacher to see (only while the teacher has that switched on). At most 20 times a second.
let ptrTimer = null;
function sendPtr(p) {
  if (!student.ptrs || !student.connected) return;
  if (!p) { clearTimeout(ptrTimer); ptrTimer = null; if (student.ptrOn) { student.ptrOn = false; send({ t: 'ptr', off: 1 }); } return; }
  const go = () => {
    ptrTimer = null; student.ptrT = Date.now();
    if (!shared.hover) return;
    const [x, y] = toWorld(shared.hover.x, shared.hover.y);
    student.ptrOn = true;
    send({ t: 'ptr', x: r2(x), y: r2(y), pg: page.cur });
  };
  if (Date.now() - student.ptrT >= 50) go(); else if (!ptrTimer) ptrTimer = setTimeout(go, 50 - (Date.now() - student.ptrT));
}
// The teacher's view of each student's mouse: an arrow in their color, with their name.
export function drawPtrs() {
  if (!shared.showPtrs) return;
  const t = now();
  for (const st of students.values()) {
    if (!st.ptr || !st.online || st.ptr[2] !== page.cur || t - st.ptrT > 8000) continue;
    const x = (st.ptr[0] - cam.x) * cam.z, y = (st.ptr[1] - cam.y) * cam.z;
    if (x < -20 || y < -20 || x > shared.W + 20 || y > shared.H + 20) continue;
    shared.ctx.save();
    shared.ctx.translate(Math.round(x), Math.round(y));
    shared.ctx.beginPath();
    shared.ctx.moveTo(0, 0); shared.ctx.lineTo(0, 17); shared.ctx.lineTo(4.5, 13); shared.ctx.lineTo(8, 20.5); shared.ctx.lineTo(10.5, 19.3); shared.ctx.lineTo(7.2, 12); shared.ctx.lineTo(12.5, 12); shared.ctx.closePath();
    shared.ctx.fillStyle = st.color; shared.ctx.fill();
    shared.ctx.lineWidth = 1.5; shared.ctx.strokeStyle = '#fff'; shared.ctx.stroke();
    shared.ctx.font = '600 12px system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
    const tw = shared.ctx.measureText(st.name).width + 12;
    shared.ctx.fillStyle = st.color;
    shared.ctx.beginPath();
    if (shared.ctx.roundRect) shared.ctx.roundRect(12, 18, tw, 19, 9); else shared.ctx.rect(12, 18, tw, 19);
    shared.ctx.fill();
    shared.ctx.fillStyle = '#fff'; shared.ctx.textBaseline = 'middle';
    shared.ctx.fillText(st.name, 18, 28);
    shared.ctx.restore();
  }
}
export function myLaserColor() { return role.host ? '#ff2d55' : student.color || '#ff2d55'; }
export function laserWorld(x, y, a) {
  pushLaser(role.sid + ':' + a.key, x, y, myLaserColor());
  a.out.push(r2(x), r2(y));
}

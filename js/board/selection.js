// Selecting and moving, and seeing each other select
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './pointer.js?v=50';
import { shared } from './shared.js?v=50';
import { $$, clamp, num, numArr, r2, store } from './helpers.js?v=50';
import { cam, canErase, onLayer, page, role, shown, strokes } from './board-state.js?v=50';
import { nat, place, placed, plain, r7, setPts } from './strokes.js?v=50';
import { insideShare } from './clipboard.js?v=50';
import { endCrop, r4 } from './pictures.js?v=50';
import { pushUndo } from './pen-path.js?v=50';
import { cleanShape, shapes, shCopy } from './shapes.js?v=50';
import { shapeBox, shapeKeyPts, shNet } from './skill-check.js?v=50';
import { toast } from './pages.js?v=50';
import { rm, students } from './remarkable.js?v=50';
import { hostBroadcast } from './connection.js?v=50';
import { save } from './adding-files.js?v=50';
import { send, student } from './student.js?v=50';

// ---------- select and move ----------
// Draw a loop around writing to select it, then drag inside the dashed box to move it.
// Everyone can select their own writing; the teacher can select anything.
export const sel = { ids: new Set(), shapes: new Set() };
// The selected math tools (the teacher's): those in a loop, and the one picked on its own.
export function selShapes() {
  if (!role.host || shared.shareSid) return [];
  const out = [];
  for (const id of sel.shapes) { const s = shapes.get(id); if (s && s.pg === page.cur) out.push(s); else sel.shapes.delete(id); }
  if (shared.shSel && !sel.shapes.has(shared.shSel)) { const s = shapes.get(shared.shSel); if (s && s.pg === page.cur) out.push(s); }
  return out;
}
export function selList() {
  const out = [];
  for (const id of sel.ids) { const s = strokes.get(id); if (s) out.push(s); else sel.ids.delete(id); }
  return out;
}
export function selBox(list = selList(), shs = selShapes()) {
  if (!list.length && !shs.length) return null;
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of list) {
    const p = s.w / 2;
    b[0] = Math.min(b[0], s.bb[0] - p); b[1] = Math.min(b[1], s.bb[1] - p);
    b[2] = Math.max(b[2], s.bb[2] + p); b[3] = Math.max(b[3], s.bb[3] + p);
  }
  for (const s of shs) {
    const sb = shapeBox(s), p = s.w / 2;
    b[0] = Math.min(b[0], sb[0] - p); b[1] = Math.min(b[1], sb[1] - p);
    b[2] = Math.max(b[2], sb[2] + p); b[3] = Math.max(b[3], sb[3] + p);
  }
  return b;
}
// ---------- seeing each other select ----------
// The teacher sees a student's loop (or box) as they draw it with the select tool, and then the dashed box round
// what they picked, in their color; a student sees the teacher's the same way (in the teacher's red).
export const peerSel = new Map();         // who ('T', or a student's sid) -> { pg, p: the loop or null, b: the box or null, col }
shared.selSent = ''; let selSentT = 0; let selSendT = 0;
export function selShare() {
  if (role.preview || (role.host ? !students.size || shared.shareSid : !student.connected)) return;
  const lasso = [shared.act, rm.act].find(a => a && a.kind === 'lasso' && a.poly.length >= 4);
  const box = sel.ids.size || sel.shapes.size ? selBox() : null;
  const m = { t: 'selv', pg: page.cur, p: lasso ? lasso.poly.slice(0, 4000).map(r2) : null, b: box ? box.map(r2) : null };
  const key = JSON.stringify(m);
  if (key === shared.selSent) return;
  const wait = 50 - (Date.now() - selSentT);
  if (wait > 0) { if (!selSendT) selSendT = setTimeout(() => { selSendT = 0; selShare(); }, wait); return; }
  shared.selSent = key; selSentT = Date.now();
  if (role.host) hostBroadcast(m); else send(m);
}
export function peerSelSet(who, m, col) {
  const p = numArr(m.p), b = numArr(m.b);
  if (p.length < 4 && b.length !== 4) peerSel.delete(who);
  else peerSel.set(who, { pg: Math.round(num(m.pg)), p: p.length >= 4 ? p : null, b: b.length === 4 ? b : null, col });
  shared.dirty = true;
}
export function drawPeerSel(c) {
  for (const v of peerSel.values()) {
    if (v.pg !== page.cur) continue;
    c.save();
    c.lineWidth = 1.5 / cam.z; c.strokeStyle = v.col; c.setLineDash([6 / cam.z, 4 / cam.z]);
    if (v.p) {
      c.beginPath();
      c.moveTo(v.p[0], v.p[1]);
      for (let i = 2; i + 1 < v.p.length; i += 2) c.lineTo(v.p[i], v.p[i + 1]);
      c.closePath();
      c.globalAlpha = 0.08; c.fillStyle = v.col; c.fill();
      c.globalAlpha = 1; c.stroke();
    }
    if (v.b) { const m = 6 / cam.z, b = v.b; c.strokeRect(b[0] - m, b[1] - m, b[2] - b[0] + 2 * m, b[3] - b[1] + 2 * m); }
    c.restore();
  }
}
export function clearSel() { endCrop(); if (sel.ids.size || sel.shapes.size || shared.imgSel || shared.shSel) { sel.ids.clear(); sel.shapes.clear(); shared.imgSel = null; shared.shSel = null; shared.dirty = true; } }
// The round handle above the selection that turns it (the teacher's selections only).
// How far the selection box sits outside what is selected.
export const selPad = () => (sel.ids.size ? 6 : 22) / cam.z;
export function selRotHandle(b = selBox()) {
  if (!b) return null;
  const m = selPad();
  return [(b[0] + b[2]) / 2, b[1] - m - 28 / cam.z];
}
export const rotP = (x, y, cx, cy, a) => { const c = Math.cos(a), n = Math.sin(a); return [cx + (x - cx) * c - (y - cy) * n, cy + (x - cx) * n + (y - cy) * c]; };
// A corner or the turn handle of the selection under the pointer: grabbed before anything else.
export function selHandleGrab(x, y, pad) {
  if (!sel.ids.size && !selShapes().length) return null;
  const h = selRotHandle();
  if ((h && Math.hypot(x - h[0], y - h[1]) <= pad * 3) || selCorner(x, y, pad * 3) >= 0) return selectStart(x, y, pad);
  return null;
}
function polySpan(poly) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (let i = 0; i + 1 < poly.length; i += 2) { a = Math.min(a, poly[i]); c = Math.max(c, poly[i]); b = Math.min(b, poly[i + 1]); d = Math.max(d, poly[i + 1]); }
  return Math.max(c - a, d - b);
}
export function inSel(x, y, pad) {
  const b = selBox();
  return !!b && x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad;
}
// The handles of the selection box: 0 top left, 1 top right, 2 bottom right, 3 bottom left (resize, keeping the
// shape), then the middles of the sides, 4 top, 5 right, 6 bottom, 7 left (stretch or squish one way).
export function selHandles(b = selBox()) {
  if (!b) return [];
  const m = selPad(), l = b[0] - m, t = b[1] - m, r = b[2] + m, d = b[3] + m, mx = (l + r) / 2, my = (t + d) / 2;
  return [[l, t], [r, t], [r, d], [l, d], [mx, t], [r, my], [mx, d], [l, my]];
}
// The handle at (x, y) (the nearest, when they are close together), or -1.
export function selCorner(x, y, pad) {
  let best = -1, bd = Infinity;
  selHandles().forEach(([hx, hy], i) => { const d = Math.max(Math.abs(x - hx), Math.abs(y - hy)); if (d <= pad && d < bd) { bd = d; best = i; } });
  return best;
}
// The select tool marks out with a rectangle (the default) or a free-form loop.
shared.selFree = store.get('rtn-class-selby', 'rect') === 'free';
export function markSelBy() { for (const b of $$('#sel-pop [data-selby]')) b.setAttribute('aria-pressed', String((b.dataset.selby === 'free') === shared.selFree)); }
export function selectStart(x, y, pad) {
  const h = selRotHandle(), hc = selCorner(x, y, pad * 3), hp = hc >= 0 ? selHandles()[hc] : null;
  if (h && Math.hypot(x - h[0], y - h[1]) <= pad * 3 && (!hp || Math.hypot(x - h[0], y - h[1]) <= Math.hypot(x - hp[0], y - hp[1]))) {
    // Drag the round handle to turn the selection around its middle.
    const list = selList(), shs = selShapes(), b = selBox(list, shs), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    return { kind: 'rot', list, shs, cx, cy, a0: Math.atan2(y - cy, x - cx), ang: 0, snap: list.map(plain), shSnap: shs.map(shCopy), last: 0 };
  }
  const c = hc;
  if (c >= 0) {
    // Drag a corner to make the writing bigger or smaller, or a side to stretch or squish it, around the far side.
    const list = selList(), shs = selShapes(), hs = selHandles(selBox(list, shs));
    const [ax, ay] = hs[[2, 3, 0, 1, 6, 7, 4, 5][c]], [hx, hy] = hs[c];
    return { kind: 'scale', list, shs, h: c, ax, ay, hx, hy, kx: 1, ky: 1, snap: list.map(plain), shSnap: shs.map(shCopy), last: 0 };
  }
  if (inSel(x, y, pad)) { const shs = selShapes(); return { kind: 'move', list: selList(), shs, shSnap: shs.map(shCopy), sx: x, sy: y, ax: 0, ay: 0, pdx: 0, pdy: 0, last: Date.now() }; }
  clearSel();
  return { kind: 'lasso', poly: [x, y], rect: !shared.selFree, a: [x, y] };
}
export function selectMove(a, x, y, minStep) {
  if (a.kind === 'lasso' && a.rect) {
    // A rectangle from where it started to here (a tap is no rectangle).
    const [x0, y0] = a.a;
    a.poly = Math.abs(x - x0) * cam.z < 4 && Math.abs(y - y0) * cam.z < 4 ? [x0, y0] : [x0, y0, x, y0, x, y, x0, y];
  } else if (a.kind === 'lasso') {
    const n = a.poly.length;
    if (Math.hypot(x - a.poly[n - 2], y - a.poly[n - 1]) >= minStep) a.poly.push(x, y);
  } else if (a.kind === 'scale') {
    const dx0 = a.hx - a.ax, dy0 = a.hy - a.ay;
    const fx = Math.abs(dx0) > 1e-6 ? (x - a.ax) / dx0 : 1, fy = Math.abs(dy0) > 1e-6 ? (y - a.ay) / dy0 : 1;
    const lim = v => (Math.abs(v) < 0.02 ? (v < 0 ? -0.02 : 0.02) : clamp(v, -20, 20));
    let kx = 1, ky = 1;
    if (a.h < 4) kx = ky = lim(Math.max(fx, fy, 0.02));       // a corner keeps the shape
    else if (a.h === 5 || a.h === 7) kx = lim(fx);             // a side stretches one way; past the far side, it flips
    else ky = lim(fy);
    if (kx === a.kx && ky === a.ky) return;
    a.kx = kx; a.ky = ky;
    const wk = Math.sqrt(Math.abs(kx * ky)), f = (px, py) => [a.ax + (px - a.ax) * kx, a.ay + (py - a.ay) * ky];
    a.list.forEach((s, i) => { restoreStroke(s, a.snap[i]); mapStroke(s, f, wk); });
    shSetAll(a, o => shAffine(o, kx, ky, a.ax, a.ay));
    if (Date.now() - a.last > 50) { a.last = Date.now(); for (const s of a.list) if (strokes.has(s.id)) sendRepts(s); }
  } else if (a.kind === 'rot') {
    const ang = Math.atan2(y - a.cy, x - a.cx) - a.a0;
    if (ang === a.ang) return;
    a.ang = ang;
    a.list.forEach((s, i) => { restoreStroke(s, a.snap[i]); rotStroke(s, ang, a.cx, a.cy); });
    shSetAll(a, o => shRot(o, ang, a.cx, a.cy));
    if (Date.now() - a.last > 50) { a.last = Date.now(); for (const s of a.list) if (strokes.has(s.id)) sendRepts(s); }
  } else {
    // Work in whole hundredths so every copy of the board moves by exactly the same amount.
    const dx = r2(r2(x - a.sx) - a.ax), dy = r2(r2(y - a.sy) - a.ay);
    if (!dx && !dy) return;
    moveStrokes(a.list, dx, dy);
    a.ax = r2(a.ax + dx); a.ay = r2(a.ay + dy);
    if (a.shs && a.shs.length) shSetAll(a, o => shMove(o, a.ax, a.ay));
    a.pdx = r2(a.pdx + dx); a.pdy = r2(a.pdy + dy);
    if (Date.now() - a.last > 33) flushMove(a);
  }
  shared.dirty = true;
}
export function selectEnd(a) {
  if (a.kind === 'lasso') {
    const poly = a.poly;
    if (poly.length >= 6) {
      placed();
      for (const s of strokes.values()) if (canErase(s) && shown(s) && onLayer(s) && insideShare(s.pts, poly) >= 0.6) sel.ids.add(s.id);
      // Not text boxes: they are windows, moved with the window tool.
      if (role.host && !shared.shareSid) for (const s of shapes.values()) if (s.kind !== 'text' && s.pg === page.cur && onLayer(s) && insideShare(shapeKeyPts(s), poly) >= 0.6) sel.shapes.add(s.id);
      if (sel.shapes.size === 1 && !sel.ids.size) shared.shSel = [...sel.shapes][0];      // one shape: its handles too
    }
    if (!sel.ids.size && !sel.shapes.size && poly.length >= 6) toast(role.host && !shared.shareSid ? `Nothing inside that ${a.rect ? 'box' : 'loop'}.` : 'You can select and move your own writing.');
  } else if (a.kind === 'scale' || a.kind === 'rot') {
    const list = a.list.filter(s => strokes.has(s.id)), parts = [];
    if (a.kind === 'rot' ? a.ang : a.kx !== 1 || a.ky !== 1) {
      if (list.length) {
        for (const s of list) sendRepts(s);
        const snap = new Map(a.snap.map(o => [o.id, o]));
        parts.push({ type: 'pts', before: list.map(s => snap.get(s.id)), after: list.map(plain) });
        save();
      }
      shDone(a, parts);
    }
    if (parts.length) pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
  } else {
    flushMove(a);
    const parts = [];
    if ((a.ax || a.ay) && a.list.length) parts.push({ type: 'move', ids: a.list.map(s => s.id), dx: a.ax, dy: a.ay });
    if (a.ax || a.ay) shDone(a, parts);
    if (parts.length) pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
  }
  shared.dirty = true;
}
// Selected shapes follow a move, resize or turn: each is worked out again from where it started.
function shSetAll(a, f) {
  a.shs.forEach((s, i) => {
    const n = cleanShape({ ...f(shCopy(a.shSnap[i])), id: s.id, pg: s.pg });
    if (n) Object.assign(s, n);
  });
  if (Date.now() - (a.shT || 0) > 50) { a.shT = Date.now(); for (const s of a.shs) if (shapes.has(s.id)) shNet.put(s); }
  shared.dirty = true;
}
function shDone(a, parts) {
  const shs = (a.shs || []).filter(s => shapes.has(s.id));
  if (!shs.length) return;
  for (const s of shs) shNet.put(s);
  const before = new Map(a.shSnap.map(o => [o.id, o]));
  parts.push({ type: 'shapes', before: shs.map(s => ({ id: s.id, sh: shCopy(before.get(s.id)) })), after: shs.map(s => ({ id: s.id, sh: shCopy(s) })) });
  save();
}
export const shMove = (o, dx, dy) => {
  if (o.kind === 'text') { o.x += dx; o.y += dy; }
  else if (o.kind === 'circle') { o.cx += dx; o.cy += dy; }
  else if (o.kind === 'poly') o.pts = o.pts.map((v, i) => v + (i % 2 ? dy : dx));
  else { o.ox += dx; o.oy += dy; }
  return o;
};
// Stretch a shape by kx across and ky down around (ax, ay); a minus flips it. Text and circles keep their shape
// (sized by the overall change) and move with their middle.
const shAffine = (o, kx, ky, ax, ay) => {
  const X = v => ax + (v - ax) * kx, Y = v => ay + (v - ay) * ky, k = Math.sqrt(Math.abs(kx * ky)), flip = kx * ky < 0;
  if (o.kind === 'text') {
    const b = shapeBox(o), mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2;
    o.x = X(mx) + (o.x - mx) * k; o.y = Y(my) + (o.y - my) * k; o.fs *= k;
    if (o.bw) o.bw *= k;
    if (o.bh) o.bh *= k;
    if (flip && o.rot) o.rot = -o.rot;
  } else if (o.kind === 'circle') { o.cx = X(o.cx); o.cy = Y(o.cy); o.r *= k; }
  else if (o.kind === 'poly') o.pts = o.pts.map((v, i) => (i % 2 ? Y(v) : X(v)));
  else {
    o.ox = X(o.ox); o.oy = Y(o.oy);
    let x0 = o.x0 * Math.abs(kx), x1 = o.x1 * Math.abs(kx), y0 = o.y0 * Math.abs(ky), y1 = o.y1 * Math.abs(ky);
    if (kx < 0) [x0, x1] = [-x1, -x0];
    if (ky < 0) [y0, y1] = [-y1, -y0];
    Object.assign(o, { x0, x1, y0, y1, step: o.step * k });
    if (flip && o.rot) o.rot = -o.rot;
  }
  return o;
};
const shRot = (o, ang, cx, cy) => {
  if (o.kind === 'text') { [o.x, o.y] = rotP(o.x, o.y, cx, cy, ang); o.rot = (o.rot || 0) + ang; }
  else if (o.kind === 'circle') [o.cx, o.cy] = rotP(o.cx, o.cy, cx, cy, ang);
  else if (o.kind === 'poly') { const q = []; for (let i = 0; i < o.pts.length; i += 2) q.push(...rotP(o.pts[i], o.pts[i + 1], cx, cy, ang)); o.pts = q; }
  else { [o.ox, o.oy] = rotP(o.ox, o.oy, cx, cy, ang); o.rot = (o.rot || 0) + ang; }
  return o;
};
// Turn a stroke by ang around (cx, cy). Writing on a picture is turned in the picture page's own units.
function rotStroke(s, ang, cx, cy) {
  if (s.hid) return;
  const p = s.pts, q = [];
  for (let i = 0; i + 1 < p.length; i += 2) q.push(...nat(s, ...rotP(p[i], p[i + 1], cx, cy, ang)));
  const ws = s.n ? s.n.ws : s.ws;
  setPts(s, q, ws ? ws.slice() : null);
}
// Move every point of a stroke with f (board points in, board points out); wk changes its thickness.
function mapStroke(s, f, wk = 1) {
  if (s.hid) return;
  const p = s.pts, q = [];
  for (let i = 0; i + 1 < p.length; i += 2) q.push(...nat(s, ...f(p[i], p[i + 1])));
  const ws = s.n ? s.n.ws : s.ws;
  if (wk !== 1) { if (s.n) s.n.w = clamp(r4(s.n.w * wk), 0.01, 5000); else s.w = clamp(r4(s.w * wk), 0.05, 500); }
  setPts(s, q, ws ? ws.map(w => (wk === 1 ? w : clamp(r4(w * wk), 0.01, 5000))) : null);
}
// Flip the selection across (h) or upside down, around its middle.
export function flipSel(h) {
  const list = selList().filter(s => strokes.has(s.id)), shs = selShapes(), b = selBox(list, shs);
  if (!b) return;
  const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, before = list.map(plain);
  const a = { shs, shSnap: shs.map(shCopy) }, parts = [];
  for (const s of list) { mapStroke(s, (x, y) => (h ? [2 * cx - x, y] : [x, 2 * cy - y])); sendRepts(s); }
  if (list.length) { parts.push({ type: 'pts', before, after: list.map(plain) }); save(); }
  if (shs.length) { shSetAll(a, o => shAffine(o, h ? -1 : 1, h ? 1 : -1, cx, cy)); shDone(a, parts); }
  if (parts.length) pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
  shared.dirty = true;
}
// Everyone gets a stroke's new points (and thickness).
export function sendRepts(s) {
  const o = plain(s), m = { id: s.id, p: o.pts, w: o.w };
  if (o.ws) m.ws = o.ws;
  if (!role.host) { send({ t: 'srepts', ...m }); return; }
  hostBroadcast({ t: 'repts', ...m });
}
export function setW(s, w) {
  if (w == null || !isFinite(+w)) return;
  if (s.n) s.n.w = clamp(+w, 0.01, 5000); else s.w = clamp(+w, 0.05, 500);
}
function flushMove(a) {
  if (a.pdx || a.pdy) shared.net.move(a.list.filter(s => strokes.has(s.id)), a.pdx, a.pdy);
  a.pdx = a.pdy = 0;
  a.last = Date.now();
}
export function moveStrokes(list, dx, dy) { xfStrokes(list, 1, 0, 0, dx, dy); }
// Scale writing by k around board point (ox, oy), then shift it by (dx, dy). Writing on a picture is changed in
// the picture page's own units, so it stays on the page.
export function xfStrokes(list, k, ox, oy, dx, dy) {
  for (const s of list) {
    if (s.n) {
      if (s.hid || !s.L) continue;
      const L = s.L, Ly = s.Ly, rd = s.g ? r7 : r2, nox = (ox - s.ox) / L, noy = (oy - s.oy) / Ly, ndx = dx / L, ndy = dy / Ly, p = s.n.pts;
      for (let i = 0; i + 1 < p.length; i += 2) {
        p[i] = rd(k === 1 ? p[i] + ndx : nox + (p[i] - nox) * k + ndx);
        p[i + 1] = rd(k === 1 ? p[i + 1] + ndy : noy + (p[i + 1] - noy) * k + ndy);
      }
      if (k !== 1) { s.n.w = clamp(r4(s.n.w * k), 0.01, 5000); if (s.n.ws) s.n.ws = s.n.ws.map(w => clamp(r4(w * k), 0.01, 5000)); }
      place(s);
      continue;
    }
    const p = s.pts;
    if (k === 1) {
      for (let i = 0; i + 1 < p.length; i += 2) { p[i] = r2(p[i] + dx); p[i + 1] = r2(p[i + 1] + dy); }
      s.bb[0] += dx; s.bb[2] += dx; s.bb[1] += dy; s.bb[3] += dy;
      continue;
    }
    const q = [];
    for (let i = 0; i + 1 < p.length; i += 2) q.push(r2(ox + (p[i] - ox) * k + dx), r2(oy + (p[i + 1] - oy) * k + dy));
    const ws = s.ws ? s.ws.map(w => clamp(r4(w * k), 0.05, 500)) : null;
    s.w = clamp(r4(s.w * k), 0.05, 500);
    setPts(s, q, ws);
  }
  shared.dirty = true;
}
// Put a stroke back the way a snapshot (from plain) had it.
export function restoreStroke(s, o) {
  if (s.n) s.n.w = o.w; else s.w = o.w;
  setPts(s, o.pts, o.ws || null);
}
export const cleanXf = m => ({ k: clamp(num(m.k, 1), 0.01, 100), ox: clamp(num(m.ox), -1e6, 1e6), oy: clamp(num(m.oy), -1e6, 1e6), dx: clamp(num(m.dx), -1e6, 1e6), dy: clamp(num(m.dy), -1e6, 1e6) });

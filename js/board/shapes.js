// Math shapes: coordinate axes, circles and polygons
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './pen-path.js?v=50';
import { shared } from './shared.js?v=50';
import { COLOR_SET, COLORS, PAPER } from './settings.js?v=50';
import { clamp, num, numArr, r2, randCode } from './helpers.js?v=50';
import { cleanLy, MAX_PAGES, page, paperOf } from './board-state.js?v=50';
import { cleanKey, lvKc } from './strokes.js?v=50';
import { r4 } from './pictures.js?v=50';
import { TEXT_FONT, textLines } from './text.js?v=50';
import { drawFill } from './fill-boxes.js?v=50';

// ---------- math shapes: coordinate axes, circles and polygons (the teacher makes them; everyone sees them) ----------
// They stay editable: with the select tool, tap one, then drag its handles (or drag it to move it). Everything goes
// exactly where it is dragged: nothing snaps.
export const shapes = new Map();          // id -> { id, pg, kind, color, w, ...where it is }
shared.shSel = null;                  // the shape the teacher has selected
shared.draft = null;                  // a polygon being made: { pts: [x, y, ...], hover: [x, y] }
export const SH_KINDS = ['axes', 'circle', 'poly'];
export const SH_HELP = {
  axes: 'Drag a box where the axes should go, or tap for a standard size.',
  circle: 'Press at the center and drag out to the radius.',
  poly: 'Tap each corner. Tap the first corner again (or press Enter) to finish. Backspace takes the last one back.',
};
export function cleanShape(o) {
  if (!o || !(SH_KINDS.includes(o.kind) || o.kind === 'text')) return null;
  const c = v => clamp(r2(num(v)), -1e5, 1e5);
  const s = { id: cleanKey(o.id) || 'S' + randCode(8), pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1), kind: o.kind,
    color: COLOR_SET.has(o.color) ? o.color : COLORS[0][0], w: clamp(num(o.w, 4), 0.5, 40) };
  if (o.ly) s.ly = cleanLy(o.ly);
  Object.assign(s, lvKc(o));
  if (o.kind === 'circle') Object.assign(s, { cx: c(o.cx), cy: c(o.cy), r: clamp(r2(num(o.r, 40)), 1, 1e5) });
  else if (o.kind === 'text') {
    // A fill-in box (fill) is a box for one line of words, empty until someone types in it.
    const fill = !!o.fill;
    let t = String(o.t == null ? '' : o.t).replace(/\r/g, '').slice(0, 5000);
    if (fill) t = t.replace(/\n+/g, ' ').slice(0, 300);
    else if (!t.trim()) return null;
    Object.assign(s, { x: c(o.x), y: c(o.y), fs: clamp(r2(num(o.fs, 28)), 4, 2000), t });
    if (fill) { s.fill = 1; s.bw = clamp(r2(num(o.bw, 200)), 8, 1e5); s.bh = clamp(r2(num(o.bh, 40)), 8, 1e5); }
    else if (num(o.bw) > 0) s.bw = clamp(r2(num(o.bw)), 4, 1e5);
    const rot = num(o.rot) % (2 * Math.PI);
    if (Math.abs(rot) > 1e-4 && Math.abs(Math.abs(rot) - 2 * Math.PI) > 1e-4) s.rot = r4(rot);
  }
  else if (o.kind === 'poly') {
    const p = numArr(o.pts).slice(0, 400).map(c);
    if (p.length < 6 || p.length % 2) return null;
    s.pts = p;
  } else {
    const step = clamp(r2(num(o.step, 40)), 5, 1000);
    Object.assign(s, { ox: c(o.ox), oy: c(o.oy), step,
      x0: axEnd(c(o.x0), step, true), x1: axEnd(c(o.x1), step), y0: axEnd(c(o.y0), step, true), y1: axEnd(c(o.y1), step) });
    if (!s.x0 && !s.x1 && !s.y0 && !s.y1) Object.assign(s, { x0: -step, x1: step });
    let rot = num(o.rot) % (2 * Math.PI);
    if (Math.abs(rot) > 1e-4 && Math.abs(Math.abs(rot) - 2 * Math.PI) > 1e-4) s.rot = r4(rot);
  }
  return s;
}
export const shCopy = s => (s ? { ...s, pts: s.pts ? s.pts.slice() : undefined } : null);
// The grid the shapes snap to: the page's paper, or 40 if it has none.
export function snapStep() { const P = PAPER[paperOf(page.cur)] || {}; return P.grid || P.dots || 40; }
export const snapPt = (x, y) => [r2(x), r2(y)];

// Each half of an axis reaches out at least one step, or is gone (0): dragged in past half a step, it goes. With both
// halves of one axis gone, what is left is a number line.
export function axEnd(v, st, neg) {
  if (neg) return v > -st / 2 ? 0 : r2(Math.min(-st, v));
  return v < st / 2 ? 0 : r2(Math.max(st, v));
}
// Dragging the origin along one axis: the ends that are there stay put (at least a step away); a half that is gone
// stays gone, so it moves with the origin.
export function axMove(o0, e0, e1, h0, h1, d, st, sn) {
  const n = clamp(sn(o0 + d), h0 ? e0 + st : -Infinity, h1 ? e1 - st : Infinity);
  return [n, h0 ? r2(Math.min(-st, e0 - n)) : 0, h1 ? r2(Math.max(st, e1 - n)) : 0];
}
// What coordinate axes are drawn with, in board units: lines, arrowheads, and number labels.
export function axesParts(s) {
  const out = { lines: [], tris: [], labels: [] }, st = s.step, w = s.w;
  const L = (x1, y1, x2, y2, lw) => out.lines.push([x1, y1, x2, y2, lw]);
  const a = Math.max(12, w * 3.2), hw = a * 0.45;
  const xa = s.ox + s.x0, xb = s.ox + s.x1, ya = s.oy + s.y0, yb = s.oy + s.y1;
  const hasX = !!(s.x0 || s.x1), hasY = !!(s.y0 || s.y1);
  if (hasX) L(xa, s.oy, xb, s.oy, w);
  if (hasY) L(s.ox, ya, s.ox, yb, w);
  if (s.x1) out.tris.push([xb + a * 0.6, s.oy, xb - a * 0.4, s.oy - hw, xb - a * 0.4, s.oy + hw]);
  if (s.x0) out.tris.push([xa - a * 0.6, s.oy, xa + a * 0.4, s.oy - hw, xa + a * 0.4, s.oy + hw]);
  if (s.y0) out.tris.push([s.ox, ya - a * 0.6, s.ox - hw, ya + a * 0.4, s.ox + hw, ya + a * 0.4]);
  if (s.y1) out.tris.push([s.ox, yb + a * 0.6, s.ox - hw, yb - a * 0.4, s.ox + hw, yb - a * 0.4]);
  const fs = clamp(st * 0.42, 11, 30), tk = Math.min(st * 0.22, 9) + w / 2, tw = Math.max(1, w * 0.7);
  const every = Math.max(1, Math.ceil(fs * 1.5 / st));
  for (let i = Math.ceil(s.x0 / st); i * st <= s.x1; i++) {
    const x = s.ox + i * st;
    if (!i || xb - x < a * 0.7 || x - xa < a * 0.7) continue;
    L(x, s.oy - tk, x, s.oy + tk, tw);
    if (i % every === 0) out.labels.push({ t: String(i), x, y: s.oy + tk + 3, fs, align: 'center', base: 'top' });
  }
  for (let i = Math.ceil(s.y0 / st); i * st <= s.y1; i++) {
    const y = s.oy + i * st;
    if (!i || yb - y < a * 0.7 || y - ya < a * 0.7) continue;
    L(s.ox - tk, y, s.ox + tk, y, tw);
    if (i % every === 0) out.labels.push({ t: String(-i), x: s.ox - tk - 5, y, fs, align: 'right', base: 'middle' });
  }
  // A number line marks its 0 like the other numbers; axes put it in the corner.
  if (hasX && !hasY) { L(s.ox, s.oy - tk, s.ox, s.oy + tk, tw); out.labels.push({ t: '0', x: s.ox, y: s.oy + tk + 3, fs, align: 'center', base: 'top' }); }
  else if (hasY && !hasX) { L(s.ox - tk, s.oy, s.ox + tk, s.oy, tw); out.labels.push({ t: '0', x: s.ox - tk - 5, y: s.oy, fs, align: 'right', base: 'middle' }); }
  else out.labels.push({ t: '0', x: s.ox - 6, y: s.oy + 4, fs, align: 'right', base: 'top' });
  if (s.x1) out.labels.push({ t: 'x', x: xb + a * 0.2, y: s.oy + hw + 4, fs: fs * 1.15, align: 'center', base: 'top', it: true });
  if (s.y0) out.labels.push({ t: 'y', x: s.ox + hw + 6, y: ya - a * 0.2, fs: fs * 1.15, align: 'left', base: 'middle', it: true });
  return out;
}
function drawShapes(c, pg = page.cur) { for (const s of shapes.values()) if (s.pg === pg) drawShape(c, s); }
export function drawShape(c, s) {
  c.save();
  c.globalAlpha = 1;
  c.setLineDash([]);
  c.strokeStyle = c.fillStyle = s.color;
  c.lineWidth = s.w;
  c.lineCap = c.lineJoin = 'round';
  if (s.kind === 'text' && s.fill) { drawFill(c, s); c.restore(); return; }
  if (s.kind === 'text') {
    if (shared.textEdit && shared.textEdit.id === s.id) { c.restore(); return; }      // being typed into: the box shows it
    c.translate(s.x, s.y);
    if (s.rot) c.rotate(s.rot);
    c.font = `${s.fs}px ${TEXT_FONT}`;
    c.textBaseline = 'top';
    c.textAlign = 'left';
    textLines(s).forEach((l, i) => c.fillText(l, 0, (i * 1.2 + 0.1) * s.fs));
  } else if (s.kind === 'circle') {
    c.beginPath(); c.arc(s.cx, s.cy, s.r, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.arc(s.cx, s.cy, Math.max(2.5, s.w * 0.9), 0, Math.PI * 2); c.fill();
  } else if (s.kind === 'poly') {
    const p = s.pts;
    c.beginPath(); c.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
    c.closePath(); c.stroke();
  } else {
    const P = axesParts(s);
    if (s.rot) { c.translate(s.ox, s.oy); c.rotate(s.rot); c.translate(-s.ox, -s.oy); }
    for (const [x1, y1, x2, y2, lw] of P.lines) { c.lineWidth = lw; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); }
    for (const t of P.tris) { c.beginPath(); c.moveTo(t[0], t[1]); c.lineTo(t[2], t[3]); c.lineTo(t[4], t[5]); c.closePath(); c.fill(); }
    for (const l of P.labels) {
      c.font = `${l.it ? 'italic ' : ''}600 ${l.fs}px system-ui, sans-serif`;
      c.textAlign = l.align; c.textBaseline = l.base;
      c.fillText(l.t, l.x, l.y);
    }
  }
  c.restore();
}
// The points you can drag on a selected shape.

// Snip: drag a box on the board, and a picture of it goes to the clipboard
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { regionDone } from './cards.js?v=50';
import { shared } from './shared.js?v=50';
import { clamp } from './helpers.js?v=50';
import { cam, me, page, paperOf, rmT, tgt } from './board-state.js?v=50';
import { clipSheet, drawBoard, drawPaper } from './layers.js?v=50';
import { skillSnip } from './skill-check.js?v=50';
import { setTool } from './toolbar.js?v=50';
import { download } from './export.js?v=50';
import { toast } from './pages.js?v=50';

// ---------- snip: drag a box on the board, and a picture of it goes to the clipboard ----------
shared.snipBack = 'pen';
// The teacher page asking for a picture of part of the board (the skill checker): { free, resolve }.
shared.capture = null;
export function startCapture(o = {}) {
  return new Promise(res => {
    if (shared.capture) shared.capture.resolve(null);
    if (tgt().tool !== 'snip') shared.snipBack = tgt().tool;
    shared.capture = { free: !!o.free, resolve: res };
    setTool('snip');
    shared.dirty = true;
  });
}
export function endCapture() {
  const cap = shared.capture;
  shared.capture = null;
  if (cap) { cap.resolve(null); if (tgt().tool === 'snip') setTool(shared.snipBack || 'pen'); }
}
// A box or loop for the skill check is free form when the Skill check window says so; a snip, when the teacher page asked.
export const snipFree = t => (t === 'skill' ? !!(shared.skillHook && shared.skillHook.free()) : t === 'cover' ? shared.regionFree : !!(shared.capture && shared.capture.free));
export function snipDone(a) {
  const tl = a.byPen ? rmT.tool : me.tool;
  if (tl === 'cover' || tl === 'card') { regionDone(a, tl); return; }
  if (tl === 'skill' && shared.skillHook) { skillSnip(a); return; }
  let x0, y0, w, h;
  if (a.poly && a.poly.length >= 6) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 1 < a.poly.length; i += 2) { b[0] = Math.min(b[0], a.poly[i]); b[1] = Math.min(b[1], a.poly[i + 1]); b[2] = Math.max(b[2], a.poly[i]); b[3] = Math.max(b[3], a.poly[i + 1]); }
    [x0, y0, w, h] = [b[0], b[1], b[2] - b[0], b[3] - b[1]];
  } else {
    a.poly = null;
    x0 = Math.min(a.a[0], a.b[0]); y0 = Math.min(a.a[1], a.b[1]); w = Math.abs(a.b[0] - a.a[0]); h = Math.abs(a.b[1] - a.a[1]);
  }
  const small = w * cam.z < 6 || h * cam.z < 6;
  if (small && shared.capture) { shared.dirty = true; return; }          // missed: the tool stays, to try again
  const cap = shared.capture;
  shared.capture = null;
  shared.fromPen = a.byPen;
  try { setTool(shared.snipBack || 'pen'); } finally { shared.fromPen = false; }
  if (small) { shared.dirty = true; return; }
  const c = snipCanvas(a, x0, y0, w, h);
  if (cap) { c.toBlob(b => cap.resolve(b ? { blob: b, w: c.width, h: c.height, pg: page.cur } : null), 'image/png'); shared.dirty = true; return; }
  const blob = new Promise(res => c.toBlob(res, 'image/png'));
  try {
    if (!navigator.clipboard || !window.ClipboardItem) throw new Error('no clipboard');
    navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      .then(() => toast('Copied a picture of that part of the board. Paste it anywhere with Ctrl+V.', 3500))
      .catch(() => blob.then(b => { download(b, `snip-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`); toast('The clipboard said no, so the picture was saved as a file instead.', 4500); }));
  } catch {
    blob.then(b => download(b, `snip-${Date.now()}.png`));
    toast('This browser can\'t copy pictures, so it was saved as a file instead.', 4500);
  }
  shared.dirty = true;
}
// The part of the board in the box (or loop), as a picture.
export function snipBox(a) {
  if (a.poly && a.poly.length >= 6) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 1 < a.poly.length; i += 2) { b[0] = Math.min(b[0], a.poly[i]); b[1] = Math.min(b[1], a.poly[i + 1]); b[2] = Math.max(b[2], a.poly[i]); b[3] = Math.max(b[3], a.poly[i + 1]); }
    return [b[0], b[1], b[2] - b[0], b[3] - b[1]];
  }
  a.poly = null;
  return [Math.min(a.a[0], a.b[0]), Math.min(a.a[1], a.b[1]), Math.abs(a.b[0] - a.a[0]), Math.abs(a.b[1] - a.a[1])];
}
export function snipCanvas(a, x0, y0, w, h) {
  const k = clamp(Math.max(2, shared.dpr), 1, 6000 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const x = c.getContext('2d');
  if (!a.poly) { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
  x.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
  if (a.poly) {
    // A free-form loop: just what's inside it, on white; the rest of the picture is see-through.
    x.beginPath(); x.moveTo(a.poly[0], a.poly[1]);
    for (let i = 2; i + 1 < a.poly.length; i += 2) x.lineTo(a.poly[i], a.poly[i + 1]);
    x.closePath(); x.clip();
    x.fillStyle = '#fff'; x.fillRect(x0, y0, w, h);
  }
  x.save();
  clipSheet(x);
  drawPaper(x, paperOf(page.cur), [x0, y0, x0 + w, y0 + h], k);
  drawBoard(x, [x0, y0, x0 + w, y0 + h]);
  x.restore();
  return c;
}

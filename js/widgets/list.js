// The list: lines, sliders and folders (the same wherever it is)
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import { rt } from './derived.js?v=51';
import { clamp, FAINT, INK, LINE, M, MAG, MAXD, MUTED, NAVY, UI } from './core.js?v=51';
import { blockEnd, EFS, ES, tidy, walk } from './state.js?v=51';
import { inR, slRange } from './geometry.js?v=51';
import { rr, uiText } from './draw.js?v=51';
import { trShow } from './changes.js?v=51';

// ---------- the list: lines, sliders and folders (the same wherever it is) ----------
export const RH = 52, SUB = 18, ADD = 44, FS = 21, TB = 40, DH = 34, IND = 20, SLT = 34, FH = 42, LGAP = 40;
// Lines are measured on a canvas of their own (sizes don't depend on where they're drawn).
export const MC = document.createElement('canvas').getContext('2d');
const labelable = L => ['y', 'x', 'implicit', 'param', 'point'].includes(L.kind) || (L.kind === 'fn' && L.plot);
// rect: where the list goes; k: board units per point there (1 in the panel); scroll: in points; edit: what's being
// typed here, { i, ed } (a line) or { name: i } (a folder's name); can: lines can be typed, added, moved and taken
// away here; ro: locked folders hold (the student's).
// The Label tick box: at the right of the equation's line, just left of its ×.
const LCW = 58;
const labBox = (lx, lw, y, m, k, del) => [lx + lw - (del ? 40 : 14) * k - LCW * k, y + m / 2 - 8 * k, LCW * k, 16 * k];
// only 'sl': just the sliders (the student's slider window): no folders, no other lines, nothing to type in.
export function listGeom(gim, rect, k, scroll, edit, can, ro, only) {
  const r = rt(gim), st = gim.wg.st, W = walk(st), [lx, ly, lw] = rect, ef = EFS(st), fsz = ef * k, rh = RH * ef / 21;   // rows as tall as their equations' size
  const rows = [];
  let y = ly - scroll * k;
  st.ex.forEach((e, i) => {
    const w = W[i];
    if (only && (e.fd || (r.an.lines[i] || {}).kind !== 'slider')) return;
    if (w.cl && !(edit && edit.i === i) && !only) return;
    const ind = only ? 0 : w.d * IND * k, lock = !!ro && w.lk;
    if (e.fd) {
      let n = 0;
      for (let j = i + 1; j < st.ex.length && W[j].d > w.d; j++) if (!st.ex[j].fd) n++;
      rows.push({ i, fd: true, y, m: FH * k, h: FH * k, n, d: w.d, ind, ro: lock });
      y += FH * k;
      return;
    }
    const L = r.an.lines[i] || {}, mx = lx + ind + 44 * k;
    // Always the equations' size from the settings, and always tall enough for the whole equation: a line too
    // long for its place slides sideways (hx) instead of getting smaller.
    const bx = edit && edit.i === i && edit.ed ? edit.ed.box(MC, fsz) : M.mathBox(e.s, MC, fsz);
    const m = Math.max(rh * k, bx.a + bx.d + 18 * k * ef / 21);
    let hh = m / k;
    const row = { i, y, m, bx, L, d: w.d, ind, ro: lock };
    const sub = y + m + 4 * k;
    if (L.kind === 'slider' && !(edit && edit.i === i)) {
      // lo ——●—— hi, under a = 1.
      const ty = y + m + (SLT / 2 - 6) * k, x0 = mx + 44 * k, x1 = Math.max(x0 + 40 * k, lx + lw - 56 * k);
      row.sl = { ty, x0, x1, lo: [x0 - 50 * k, ty - 11 * k, 44 * k, 22 * k], hi: [x1 + 6 * k, ty - 11 * k, 44 * k, 22 * k] };
      hh += SLT;
    } else if (L.kind === 'param') {
      // 0 ≤ t ≤ 1 underneath, each end a number to tap; then its Label box.
      hh += SUB + 6;
      const [lo, hi] = e.tr || [0, 1], fs = 13 * k;
      MC.font = `${fs}px ${UI}`;
      const a = trShow(lo), b = trShow(hi), mid = ' ≤ t ≤ ', wa = MC.measureText(a).width, wm = MC.measureText(mid).width, wb = MC.measureText(b).width;
      row.tr = { fs, y: sub + 9 * k, a, b, mid, lo: [mx - 4 * k, sub, wa + 8 * k, 18 * k], mx: mx + wa + 2 * k, hi: [mx + wa + wm, sub, wb + 8 * k, 18 * k] };
      row.lc = labBox(lx, lw, y, m, k, can && !lock);
    } else if (L.kind === 'error' || L.kind === 'ineq' || ((L.kind === 'value' || L.kind === 'define') && Number.isFinite(L.value))) hh += SUB;
    if (st.calc) delete row.lc;
    else if (labelable(L) && e.s.trim() && !row.lc) row.lc = labBox(lx, lw, y, m, k, can && !lock);
    // Where the math goes, and how wide its place is.
    row.mx = mx;
    row.mw = lw - ind - (can && !lock ? 72 : 52) * k - (row.lc ? (LCW + 6) * k : 0);
    row.h = hh * k;
    rows.push(row);
    y += hh * k;
  });
  const u = k * ES(st), add = can ? [lx, y, lw, ADD * u] : null;
  const total = y + (can ? ADD * u : 12 * k) - (ly - scroll * k);
  return { k, u, rect, rows, add, total, scroll, can, ro: !!ro, edit, fs: fsz, calc: !!st.calc, only: only || null };
}
// o: { z, drag: { i, drop } (a line or folder being moved: where it would land) }
export function drawList(c, gim, lg, o = {}) {
  const k = lg.k, [lx, ly, lw, lh] = lg.rect, px = 1 / (o.z || 1), st = gim.wg.st;
  const drag = o.drag && st.ex[o.drag.i] ? o.drag : null;
  let moving = null;
  if (drag) { const W = walk(st); moving = new Set(st.ex.slice(drag.i, blockEnd(st, drag.i, W)).map(e => e.id)); }
  c.save();
  c.beginPath(); c.rect(lx, ly, lw, lh); c.clip();
  c.fillStyle = '#fff'; c.fillRect(lx, ly, lw, lh);
  for (const row of lg.rows) {
    if (row.y > ly + lh || row.y + row.h < ly) continue;
    if (moving && moving.has(st.ex[row.i].id)) c.globalAlpha = 0.35;
    if (row.fd) drawFolder(c, gim, lg, row, px); else drawRow(c, gim, lg, row, px);
    c.globalAlpha = 1;
  }
  if (lg.add) {
    const u = lg.u || k;
    uiText(c, '+  Add a line', lg.add[0] + 16 * u, lg.add[1] + lg.add[3] / 2, 14 * u, NAVY, 600);
    uiText(c, '+  Folder', lg.add[0] + lg.add[2] - 16 * u, lg.add[1] + lg.add[3] / 2, 14 * u, NAVY, 600, 'right');
  }
  if (!lg.rows.length && !lg.add) uiText(c, lg.only ? 'No sliders yet' : 'No equations yet', lx + 16 * k, ly + 22 * k, 13 * k, FAINT);
  if (lg.total > lh + k) {
    const f = lh / lg.total, th = Math.max(24 * k, lh * f), ty = ly + (lh - th) * clamp(lg.scroll * k / (lg.total - lh), 0, 1);
    rr(c, lx + lw - 6 * k, ty, 4 * k, th, 2 * k); c.fillStyle = 'rgba(35,43,107,0.28)'; c.fill();
  }
  if (drag && drag.drop) {
    const d = drag.drop, x0 = lx + d.ind + 10 * k;
    rr(c, x0, d.y - 2 * k, lx + lw - 10 * k - x0, 4 * k, 2 * k); c.fillStyle = MAG; c.fill();
  }
  c.restore();
}
function folderIcon(c, x, y, k, col, filled) {
  c.beginPath();
  c.moveTo(x, y + 2 * k); c.lineTo(x + 6 * k, y + 2 * k); c.lineTo(x + 8 * k, y + 4.5 * k); c.lineTo(x + 18 * k, y + 4.5 * k);
  c.lineTo(x + 18 * k, y + 15 * k); c.lineTo(x, y + 15 * k); c.closePath();
  if (filled) { c.fillStyle = col; c.fill(); } else { c.lineWidth = 1.8 * k; c.strokeStyle = col; c.stroke(); }
}
// A padlock, shut or open, its middle at (x, y).
function padlock(c, x, y, k, col, shut) {
  c.lineWidth = 1.8 * k; c.strokeStyle = col;
  c.beginPath();
  if (shut) c.arc(x, y - 3 * k, 4 * k, Math.PI, 0);
  else c.arc(x + 4 * k, y - 4 * k, 4 * k, Math.PI * 1.05, Math.PI * 1.95);
  c.stroke();
  if (!shut) { c.beginPath(); c.moveTo(x + 8 * k, y - 4 * k); c.lineTo(x + 8 * k, y - 2 * k); c.stroke(); }
  rr(c, x - 6 * k, y - 2 * k, 12 * k, 9 * k, 2 * k); c.fillStyle = col; c.fill();
}
function drawFolder(c, gim, lg, row, px) {
  const k = lg.k, e = gim.wg.st.ex[row.i], [lx, , lw] = lg.rect, top = row.y, cy = top + row.h / 2, x = lx + row.ind;
  const editing = lg.edit && lg.edit.name === row.i, host = !lg.ro;
  c.fillStyle = '#f7f6fb'; c.fillRect(lx, top, lw, row.h);
  guides(c, lx, top, row.h, row.d, k);
  c.fillStyle = LINE; c.fillRect(x, top + row.h - px, lw - row.ind, px);
  uiText(c, e.cl ? '▸' : '▾', x + 13 * k, cy, 14 * k, MUTED, 400, 'center');
  folderIcon(c, x + 26 * k, cy - 9 * k, k, NAVY, !e.h);
  if (!editing) {
    c.save(); c.beginPath(); c.rect(x + 50 * k, top, Math.max(0, lw - row.ind - 120 * k), row.h); c.clip();
    uiText(c, e.s || 'Folder', x + 52 * k, cy, 15 * k, NAVY, 700);
    c.font = `700 ${15 * k}px ${UI}`;
    const nw = c.measureText(e.s || 'Folder').width;
    uiText(c, row.n === 1 ? '1 line' : `${row.n} lines`, x + 60 * k + nw, cy, 12 * k, MUTED);
    c.restore();
  }
  // Its lock: the teacher's to flip; the student sees it shut.
  if (e.lk || host) padlock(c, lx + lw - 50 * k, cy, k, e.lk ? NAVY : FAINT, !!e.lk);
  if (lg.can && !row.ro) uiText(c, '×', lx + lw - 20 * k, cy, 20 * k, '#a3a0b5', 400, 'center');
}
// The thin lines down the left that show which folder a row is in.
function guides(c, lx, top, h, d, k) {
  c.fillStyle = '#dcd8ea';
  for (let q = 0; q < d; q++) c.fillRect(lx + 12 * k + q * IND * k, top, 2 * k, h);
}
function drawRow(c, gim, lg, row, px) {
  const k = lg.k, e = gim.wg.st.ex[row.i], L = row.L || {}, [lx, , lw] = lg.rect, ind = row.ind;
  const top = row.y, editing = lg.edit && lg.edit.i === row.i, can = lg.can && !row.ro;
  if (editing) { c.fillStyle = 'rgba(152,4,83,0.05)'; c.fillRect(lx, top, lw, row.h); c.fillStyle = MAG; c.fillRect(lx, top, 3 * k, row.h); }
  guides(c, lx, top, row.h, row.d, k);
  c.fillStyle = LINE; c.fillRect(lx + ind, top + row.h - px, lw - ind, px);
  // The color dot: filled when it's drawn, a ring when it's hidden. Lines that draw nothing get a number.
  const cx = lx + ind + 22 * k, cy = top + row.m / 2;
  if (draws(L) && !lg.calc) {
    c.beginPath(); c.arc(cx, cy, 8 * k, 0, Math.PI * 2);
    if (e.h) { c.lineWidth = 2 * k; c.strokeStyle = e.c; c.stroke(); } else { c.fillStyle = e.c; c.fill(); }
  } else if (!lg.only) uiText(c, String(row.i + 1), cx, cy, 11 * k, FAINT, 600, 'center');
  // The math.
  const mx = row.mx, mw = row.mw, fs = lg.fs, bx = row.bx, m = row.m;
  const base = top + (m - (bx.a + bx.d)) / 2 + bx.a;
  c.save();
  c.beginPath(); c.rect(mx - 4 * k, top, mw + 8 * k, row.h); c.clip();
  c.fillStyle = INK; c.strokeStyle = INK;
  const ed = editing && lg.edit.ed;
  if (ed) {
    // Being typed in: drawn with its cursor; a long line slides sideways to keep the cursor in sight.
    // It starts where the line was slid to (the tap that opened it lands there); then it follows the cursor.
    let ox = ed.slid ? ed.ox || 0 : (e.hx || 0) * k;
    ed.slid = true;
    if (ed.caretRel != null) {
      const cr = ed.caretRel;
      if (cr - ox > mw - 6 * k) ox = cr - mw + 6 * k;
      if (cr - ox < 6 * k) ox = cr - 6 * k;
    }
    ox = clamp(ox, 0, Math.max(0, bx.w - mw + 8 * k));
    ed.ox = ox;
    if (ox > 0.01) e.hx = ox / k; else delete e.hx;          // done typing, it stays where it was left
    ed.draw(c, mx - ox, base, fs, bx);
    if (ed.tap) { ed.hit(ed.tap[0], ed.tap[1]); ed.tap = null; }
    const r = ed.drawCaret(c, INK);
    if (r) ed.caretRel = r.x - (mx - ox);
  } else if (e.s.trim()) {
    // Too long for its place: slid sideways as far as it was swiped, with a fade on the side there's more.
    const ox = rowSlide(row, e, k);
    bx.draw(c, mx - ox, base);
    const fw = 26 * k;
    for (const [on, x0, x1] of [[ox > 0.5, mx - 4 * k, mx - 4 * k + fw], [bx.w - ox > mw + 0.5, mx + mw + 4 * k, mx + mw + 4 * k - fw]]) {
      if (!on) continue;
      const gr = c.createLinearGradient(x0, 0, x1, 0);
      gr.addColorStop(0, '#fff'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = gr; c.fillRect(Math.min(x0, x1), top, fw, row.h);
    }
  } else uiText(c, can ? 'Tap to type' : '', mx, top + m / 2, 14 * k, FAINT);
  c.restore();
  // A note under it. A value works itself out: 2 + 3 underneath says = 5.
  if ((L.kind === 'value' || L.kind === 'define') && Number.isFinite(L.value) && e.s.trim())
    uiText(c, '= ' + M.fmt(L.value), lx + lw - (can ? 34 : 14) * k, top + row.m + (SUB / 2 - 4) * k, 15 * k, INK, 600, 'right');
  const note = L.kind === 'error' ? L.error : L.kind === 'ineq' ? 'Shading comes in a later version' : '';
  if (note && e.s.trim()) uiText(c, note, mx, top + row.m + (SUB / 2 - 4) * k, 12 * k, L.kind === 'error' ? '#c0392b' : MUTED);
  if (row.sl) {
    // The slider's track, with its ends (tap one to change it).
    const s = row.sl, val = Number.isFinite(L.value) ? L.value : 0, [lo, hi] = slRange(gim.wg.st, L.name, val), f = clamp((val - lo) / (hi - lo), 0, 1);
    for (const [r, t, al] of [[s.lo, M.fmt(lo), 'right'], [s.hi, M.fmt(hi), 'left']]) {
      if (can || (lg.only && !lg.ro)) { rr(c, r[0], r[1], r[2], r[3], 4 * k); c.fillStyle = '#f3f1f9'; c.fill(); }
      uiText(c, t, al === 'right' ? r[0] + r[2] - 4 * k : r[0] + 4 * k, r[1] + r[3] / 2, 12 * k, MUTED, 600, al);
    }
    rr(c, s.x0, s.ty - 2.5 * k, s.x1 - s.x0, 5 * k, 2.5 * k); c.fillStyle = '#e3e1ee'; c.fill();
    rr(c, s.x0, s.ty - 2.5 * k, (s.x1 - s.x0) * f, 5 * k, 2.5 * k); c.fillStyle = e.c; c.fill();
    c.beginPath(); c.arc(s.x0 + (s.x1 - s.x0) * f, s.ty, 9 * k, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill();
    c.lineWidth = 2.5 * k; c.strokeStyle = e.c; c.stroke();
  }
  if (row.tr) {
    const t = row.tr;
    for (const [r, s] of [[t.lo, t.a], [t.hi, t.b]]) {
      rr(c, r[0], r[1], r[2], r[3], 4 * k); c.fillStyle = can ? '#f3f1f9' : '#fff'; c.fill();
      uiText(c, s, r[0] + r[2] / 2, t.y, t.fs, INK, 600, 'center');
    }
    c.font = `${t.fs}px ${UI}`;
    uiText(c, t.mid, t.mx + 4 * k, t.y, t.fs, MUTED);
  }
  if (row.lc) {
    // Label ☐: tick it and the curve carries its equation.
    const [bx0, by0] = row.lc, b = 12 * k;
    rr(c, bx0, by0 + 2 * k, b, b, 2.5 * k);
    if (e.lab) { c.fillStyle = can ? NAVY : MUTED; c.fill(); c.lineWidth = 1.8 * k; c.strokeStyle = '#fff'; c.beginPath(); c.moveTo(bx0 + 2.5 * k, by0 + 8 * k); c.lineTo(bx0 + 5 * k, by0 + 10.5 * k); c.lineTo(bx0 + 9.5 * k, by0 + 5 * k); c.stroke(); }
    else { c.lineWidth = 1.3 * k; c.strokeStyle = can ? '#9b97b0' : FAINT; c.stroke(); }
    uiText(c, 'Label', bx0 + b + 6 * k, by0 + 2 * k + b / 2, 12 * k, can ? MUTED : FAINT, 600);
  }
  if (can) uiText(c, '×', lx + lw - 20 * k, top + row.m / 2, 20 * k, '#a3a0b5', 400, 'center');
}
// What a tap on the list means: { r, i }. r: del | dot | row | tlo | thi | slider | slo | shi | labchk | fcaret |
// fdot | fname | flock | add | addf | list. Where nothing may be changed, only slider (or list).
// How far a line too long for its place is slid sideways now, in board units (never past its end).
const rowSlide = (row, e, k) => clamp((e.hx || 0) * k, 0, Math.max(0, row.bx.w - row.mw + 8 * k));
// A sideways swipe (or shift + wheel) of dx board units over the list at (x, y): a line too long for its place
// slides, the same for teacher and student. null: not over such a line. Otherwise whether it moved (may: may this
// person slide it; if not, the swipe is still used up).
export function slideRow(gim, lg, x, y, dx, may) {
  if (!lg) return null;
  const [lx, ly, lw, lh] = lg.rect;
  if (x < lx || x > lx + lw || y < ly || y > ly + lh) return null;
  const row = lg.rows.find(r => !r.fd && y >= r.y && y < r.y + r.m);
  if (!row || (lg.edit && lg.edit.i === row.i) || row.bx.w - row.mw + 8 * lg.k <= 0.5) return null;
  const e = gim.wg.st.ex[row.i];
  if (!may || !e) return false;
  const was = rowSlide(row, e, lg.k), n = clamp(was + dx, 0, row.bx.w - row.mw + 8 * lg.k);
  if (Math.abs(n - was) < 0.01) return false;
  if (n > 0.01) e.hx = n / lg.k; else delete e.hx;
  return true;
}
export function hitList(lg, x, y) {
  const k = lg.k, [lx, ly, lw, lh] = lg.rect;
  if (x < lx || x > lx + lw || y < ly || y > ly + lh) return null;
  for (const row of lg.rows) {
    if (y < row.y || y > row.y + row.h) continue;
    if (row.sl && Math.abs(y - row.sl.ty) < 15 * k && x >= row.sl.x0 - 12 * k && x <= row.sl.x1 + 12 * k) return { r: 'slider', i: row.i };
    if (row.fd && !lg.ro && x > lx + lw - 64 * k && x <= lx + lw - 38 * k) return { r: 'flock', i: row.i };
    // The slider window: the sliders move; only the teacher changes their ends.
    if (lg.only) return row.sl && !lg.ro && inR(x, y, row.sl.lo, 2 * k) ? { r: 'slo', i: row.i } : row.sl && !lg.ro && inR(x, y, row.sl.hi, 2 * k) ? { r: 'shi', i: row.i } : { r: 'list' };
    if (!lg.can || row.ro) return { r: 'list' };
    const x0 = lx + row.ind;
    if (row.fd) {
      if (x > lx + lw - 38 * k) return { r: 'del', i: row.i };
      if (x < x0 + 24 * k) return { r: 'fcaret', i: row.i };
      if (x < x0 + 48 * k) return { r: 'fdot', i: row.i };
      return { r: 'fname', i: row.i };
    }
    if (row.sl && inR(x, y, row.sl.lo, 2 * k)) return { r: 'slo', i: row.i };
    if (row.sl && inR(x, y, row.sl.hi, 2 * k)) return { r: 'shi', i: row.i };
    if (x > lx + lw - 38 * k && y < row.y + row.m) return { r: 'del', i: row.i };
    if (x < x0 + 40 * k && y < row.y + row.m && !lg.calc) return { r: 'dot', i: row.i };
    if (row.tr && inR(x, y, row.tr.lo, 3 * k)) return { r: 'tlo', i: row.i };
    if (row.tr && inR(x, y, row.tr.hi, 3 * k)) return { r: 'thi', i: row.i };
    if (row.lc && inR(x, y, row.lc, 4 * k)) return { r: 'labchk', i: row.i };
    return { r: 'row', i: row.i };
  }
  if (lg.add && inR(x, y, lg.add)) return { r: x > lg.add[0] + lg.add[2] - 120 * (lg.u || k) ? 'addf' : 'add' };
  return { r: 'list' };
}
// Where the line being typed sits (for the typing box over it).
export function listEditRect(lg, i) {
  const k = lg.k, row = lg.rows.find(r => r.i === i);
  if (!row || row.fd) return null;
  return { x: lg.rect[0] + row.ind + 40 * k, y: row.y + 4 * k, w: lg.rect[2] - row.ind - 70 * k - (row.lc ? (LCW + 6) * k : 0), h: row.m - 8 * k, fs: 16 * k, clip: lg.rect };
}
// Where a number to type sits: a slider's ends (lo, hi), t's range (tlo, thi), or a folder's name (fname).
export function listBoxRect(lg, i, which) {
  const k = lg.k, row = lg.rows.find(r => r.i === i);
  if (!row) return null;
  let r = null;
  if (which === 'fname' && row.fd) return { x: lg.rect[0] + row.ind + 48 * k, y: row.y + 6 * k, w: Math.max(80 * k, lg.rect[2] - row.ind - 116 * k), h: row.h - 12 * k, fs: 15 * k, clip: lg.rect };
  if ((which === 'lo' || which === 'hi') && row.sl) r = which === 'lo' ? row.sl.lo : row.sl.hi;
  if ((which === 'tlo' || which === 'thi') && row.tr) r = which === 'tlo' ? row.tr.lo : row.tr.hi;
  return r ? { x: r[0], y: r[1], w: Math.max(r[2], (which === 'tlo' || which === 'thi' ? 96 : 44) * k), h: r[3], fs: 12 * k, clip: lg.rect } : null;
}
// Scroll so line i shows whole. Returns the new scroll.
export function listReveal(lg, i) {
  const row = lg.rows.find(q => q.i === i), k = lg.k;
  let s = lg.scroll;
  if (!row) return s;
  const top = lg.rect[1], bot = lg.rect[1] + lg.rect[3];
  if (row.y < top) s -= (top - row.y) / k;
  else if (row.y + row.h > bot) s += (row.y + row.h - bot) / k;
  return Math.max(0, s);
}
export const listMax = lg => Math.max(0, (lg.total - lg.rect[3]) / lg.k);
const draws = L => ['y', 'x', 'implicit', 'point', 'param'].includes(L.kind) || (L.kind === 'fn' && L.plot);
// A slider's track: how far along a point is (0 to 1).
export function listSlFrac(lg, i, x) {
  const row = lg.rows.find(r => r.i === i);
  return row && row.sl ? (x - row.sl.x0) / (row.sl.x1 - row.sl.x0) : 0;
}
// A line (or a folder, with all that's in it) being dragged up or down the list: where it would land.
// Returns { ahead (the id it goes in front of; null for the end), into (a folder's id, or null), y, ind }, or null
// where it can't go (into itself, too deep, or into a locked folder for the student). Further right, deeper in.
export function dropAt(lg, gim, i, x, y) {
  const st = gim.wg.st, me = st.ex[i], k = lg.k, lx = lg.rect[0];
  if (!me) return null;
  const W = walk(st), end = blockEnd(st, i, W), mine = j => j >= i && j < end;
  const R = lg.rows.filter(r => !mine(r.i));
  let g = R.length;
  for (let j = 0; j < R.length; j++) if (y < R[j].y + R[j].h / 2) { g = j; break; }
  const pe = g > 0 ? R[g - 1] : null, ne = g < R.length ? R[g] : null;
  const pf = pe && pe.fd && !st.ex[pe.i].cl ? st.ex[pe.i] : null;    // an open folder just above: it goes in
  const chain = pe ? [...W[pe.i].up, ...(pf ? [pf.id] : [])] : [];
  const maxD = chain.length, minD = Math.min(maxD, ne ? ne.d : 0);
  let d = pf ? maxD : clamp(Math.floor((x - lx - 12 * k) / (IND * k)), minD, maxD);
  if (me.fd) {
    // A folder and the folders in it, three deep at most.
    let sub = 1;
    for (let j = i + 1; j < end; j++) if (st.ex[j].fd) sub = Math.max(sub, W[j].d - W[i].d + 1);
    d = Math.min(d, MAXD - sub);
    if (d < minD) return null;
  }
  const into = d ? chain[d - 1] : null;
  if (lg.ro && chain.slice(0, d).some(id => { const f = st.ex.find(q => q.id === id); return f && f.lk; })) return null;
  const yy = ne ? ne.y : R.length ? R[R.length - 1].y + R[R.length - 1].h : lg.rect[1];
  return { ahead: ne ? st.ex[ne.i].id : null, into, y: yy, ind: d * IND * k };
}
export function moveTo(st, i, drop) {
  const me = st.ex[i];
  if (!me || !drop) return;
  const W = walk(st), items = st.ex.slice(i, blockEnd(st, i, W));
  if (drop.into && items.some(q => q.id === drop.into)) return;
  if (drop.into) me.in = drop.into; else delete me.in;
  const rest = st.ex.filter(q => !items.includes(q));
  let at = drop.ahead ? rest.findIndex(q => q.id === drop.ahead) : -1;
  if (at < 0) at = rest.length;
  rest.splice(at, 0, ...items);
  st.ex = rest;
  tidy(st);
}

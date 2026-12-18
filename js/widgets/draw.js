// Drawing
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import { drawLabels, placeLabels } from './labels.js?v=51';
import { clamp, GREY, LINE, LWof, M, MUTED, NAVY, UI } from './core.js?v=51';
import { NAME, NFS, PFS } from './state.js?v=51';
import { rt } from './derived.js?v=51';
import { DH, drawList, MC } from './list.js?v=51';
import { geom, label, mx2g, my2g, piLabel, stepFor, viewOf } from './geometry.js?v=51';
import { curves } from './curves.js?v=51';
import { coordBox, drawPois } from './points.js?v=51';

// ---------- drawing ----------
export function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h); }
export function uiText(c, s, x, y, fs, col, weight = 400, align = 'left') {
  c.font = `${weight} ${fs}px ${UI}`; c.fillStyle = col; c.textAlign = align; c.textBaseline = 'middle'; c.fillText(s, x, y);
  c.textAlign = 'left'; c.textBaseline = 'alphabetic';
}
// Buttons in a bar, from its right end; smaller where they'd run into the bar's title (which ends at x0).
export function barButtons(list, x1, x0, y, h, u) {
  MC.font = `600 ${12 * u}px ${UI}`;
  const need = list.reduce((a, [, t]) => a + MC.measureText(t).width + 24 * u, 0), f = Math.max(0.45, Math.min(1, (x1 - x0) / need));
  const bu = u * f, bh = Math.max(14 * bu, h * f), by = y + (h - bh) / 2, out = [];
  MC.font = `600 ${12 * bu}px ${UI}`;
  let x = x1;
  for (const [r, t] of list) {
    const bw = MC.measureText(t).width + 18 * bu;
    x -= bw;
    out.push({ r, t, u: bu, rect: [x, by, bw, bh] });
    x -= 6 * bu;
  }
  return out;
}
export function pill(c, rect, t, k, px, on) {
  rr(c, rect[0], rect[1], rect[2], rect[3], rect[3] / 2); c.fillStyle = on ? NAVY : '#fff'; c.fill();
  c.lineWidth = px; c.strokeStyle = '#d6d2e3'; c.stroke();
  uiText(c, t, rect[0] + rect[2] / 2, rect[1] + rect[3] / 2, 12 * k, on ? '#fff' : NAVY, 600, 'center');
}
export function topBar(c, x, y, w, h, title, k, px) {
  c.fillStyle = '#f6f5fb'; c.fillRect(x, y, w, h);
  c.fillStyle = LINE; c.fillRect(x, y + h - px, w, px * 1.2);
  if (title) uiText(c, title, x + 14 * k, y + h / 2, 15 * k, NAVY, 700);
}
// o: { z (board zoom), edit (what's being typed), naming (its name is being typed), drag (a line being moved in the
//   list under it), border, host, stu, main (drawn on the board itself) }
export function draw(c, im, o = {}) {
  const z = o.z || 1, wg = im.wg, st = wg.st, k = wg.k, g = geom(im, o.edit, o), px = 1 / z, main = o.main !== false;
  const R = 8 * k, under = !!g.dock && !g.calc;
  if (g.calc) {
    c.save();
    rr(c, im.x, im.y, im.w, im.h, R); c.fillStyle = '#fff'; c.fill();
    c.clip();
    drawList(c, im, g.list, o);
    const [tx, ty, tw, th] = g.top;
    topBar(c, tx, ty, tw, th, o.naming ? '' : NAME(st), g.u, px);
    if (st.lock) uiText(c, 'Locked for the student', tx + tw - 12 * g.u, ty + th / 2, 11.5 * g.u, MUTED, 600, 'right');
    c.restore();
    rr(c, im.x, im.y, im.w, im.h, R); c.lineWidth = Math.max(px * 1.5, k * 1.2); c.strokeStyle = o.border || '#cfcbe0'; c.stroke();
    if (main) rt(im).lbx = [];
    return;
  }
  // The graph: top bar and grid.
  c.save();
  rr(c, im.x, im.y, im.w, im.h, under ? [R, R, 0, 0] : R); c.fillStyle = '#fff'; c.fill();
  c.clip();
  const cs = drawGraph(c, im, g, z, main, !!o.still);
  const [tx, ty, tw, th] = g.top;
  topBar(c, tx, ty, tw, th, o.naming ? '' : NAME(st), g.u, px);
  if (st.lock) uiText(c, 'Locked for the student', tx + tw - 12 * g.u, ty + th / 2, 11.5 * g.u, MUTED, 600, 'right');
  c.restore();
  // The list, hanging under the grid.
  if (under) {
    const [dx, dy, dw, dh] = g.dock;
    c.save();
    rr(c, dx, dy, dw, dh, [0, 0, R, R]); c.fillStyle = '#fff'; c.fill();
    c.clip();
    const u = g.u;
    c.fillStyle = '#f6f5fb'; c.fillRect(dx, dy, dw, DH * u);
    c.fillStyle = LINE; c.fillRect(dx, dy, dw, px * 1.2); c.fillRect(dx, dy + DH * u - px, dw, px);
    const n = st.ex.filter(e => !e.fd && e.s.trim()).length;
    uiText(c, `Equations${n ? ` (${n})` : ''}`, dx + 14 * u, dy + DH * u / 2, 13 * u, NAVY, 700);
    for (const b of g.dkb) pill(c, b.rect, b.t, b.u, px, false);
    if (g.list) drawList(c, im, g.list, o);
    if (g.grip) { const gb = g.grip; rr(c, gb[0] + gb[2] / 2 - 22 * k, gb[1] + gb[3] / 2 - 2 * k, 44 * k, 4 * k, 2 * k); c.fillStyle = '#c9c5da'; c.fill(); }
    c.restore();
  }
  // The edge, around all of it.
  rr(c, im.x, im.y, im.w, im.h + (under ? g.dock[3] : 0), R); c.lineWidth = Math.max(px * 1.5, k * 1.2); c.strokeStyle = o.border || '#cfcbe0'; c.stroke();
  // The labels, on top of everything (they may sit just off the graph).
  const boxes = placeLabels(im, g, cs);
  drawLabels(c, boxes, k, z);
  if (main) rt(im).lbx = boxes.map(b => ({ i: b.i, x: b.x, y: b.y, w: b.w, h: b.h }));
}
// still: a picture of it (a question's graph), without the zoom buttons.
function drawGraph(c, im, g, z, main, still) {
  const [gx, gy, gw, gh] = g.graph, st = im.wg.st, v = st.v, k = g.k, px = 1 / z;
  c.save();
  c.beginPath(); c.rect(gx, gy, gw, gh); c.clip();
  c.fillStyle = '#fff'; c.fillRect(gx, gy, gw, gh);
  const { xmin, xmax, ymin, ymax } = viewOf(g, v);
  const xs = stepFor(st.xs, v.sx, k, xmax - xmin), ys = stepFor(st.ys, v.sy, k, ymax - ymin);
  // Minor, then major lines (minor ones only where they're far enough apart to see).
  const lines = (step, minor, along, col, w) => {
    const s = step / minor, a0 = along ? xmin : ymin, a1 = along ? xmax : ymax;
    if ((a1 - a0) / s > 600 || s * (along ? v.sx : v.sy) < 5 * k) return;
    c.beginPath();
    for (let q = Math.ceil(a0 / s); q * s <= a1; q++) {
      if (q % minor === 0 && col !== '#c9c7d6') continue;
      const m = q * s;
      if (along) { const X = mx2g(g, v, m); c.moveTo(X, gy); c.lineTo(X, gy + gh); } else { const Y = my2g(g, v, m); c.moveTo(gx, Y); c.lineTo(gx + gw, Y); }
    }
    c.lineWidth = w; c.strokeStyle = col; c.stroke();
  };
  if (st.grid) {
    lines(xs.step, xs.minor, true, '#f0eff6', px);
    lines(ys.step, ys.minor, false, '#f0eff6', px);
    lines(xs.step, 1, true, '#c9c7d6', px);
    lines(ys.step, 1, false, '#c9c7d6', px);
  }
  // Axes.
  const X0 = mx2g(g, v, 0), Y0 = my2g(g, v, 0);
  c.lineWidth = Math.max(px * 1.4, 1.4 * k); c.strokeStyle = '#3a3850';
  c.beginPath();
  if (Y0 >= gy && Y0 <= gy + gh) { c.moveTo(gx, Y0); c.lineTo(gx + gw, Y0); }
  if (X0 >= gx && X0 <= gx + gw) { c.moveTo(X0, gy); c.lineTo(X0, gy + gh); }
  c.stroke();
  // Numbers on the axes (kept inside the edge when an axis is off to one side).
  const fs = NFS(st) * k;
  if (st.nums) {
    c.font = `${fs}px ${UI}`; c.fillStyle = GREY;
    const ly = clamp(Y0 + 4 * k, gy + 2 * k, gy + gh - fs - 4 * k);
    c.textBaseline = 'top'; c.textAlign = 'center';
    // How far apart the numbers go: as close as they fit, so smaller numbers fit more of them (on the faint lines
    // too); too big for every line, every second (or fifth...) one.
    const every = (S, px, need) => {
      const sub = S.step / S.minor;
      if (sub * px >= need) return sub;
      if (S.minor === 4 && 2 * sub * px >= need) return 2 * sub;
      return S.step * Math.max(1, Math.ceil(need / (S.step * px)));
    };
    const ex = every(xs, v.sx, fs * 3.2), ey = every(ys, v.sy, fs * 3.2);   // the same spacing on both axes
    for (let q = Math.ceil(xmin / ex); q * ex <= xmax; q++) {
      const m = q * ex;
      if (q === 0) continue;
      const X = mx2g(g, v, m), t = xs.pi ? piLabel(m) : label(m, ex);
      const tw = c.measureText(t).width;
      c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(X - tw / 2 - 2 * k, ly, tw + 4 * k, fs + 2 * k);
      c.fillStyle = GREY; c.fillText(t, X, ly + k);
    }
    c.textAlign = 'right'; c.textBaseline = 'middle';
    const lx = clamp(X0 - 6 * k, gx + fs * 3.4, gx + gw - 6 * k);
    for (let q = Math.ceil(ymin / ey); q * ey <= ymax; q++) {
      const m = q * ey;
      if (q === 0) continue;
      const Y = my2g(g, v, m), t = ys.pi ? piLabel(m) : label(m, ey);
      const tw = c.measureText(t).width;
      c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(lx - tw - 2 * k, Y - fs / 2 - k, tw + 4 * k, fs + 2 * k);
      c.fillStyle = GREY; c.fillText(t, lx, Y);
    }
    if (X0 >= gx && X0 <= gx + gw && Y0 >= gy && Y0 <= gy + gh) { c.textAlign = 'right'; c.textBaseline = 'top'; c.fillText('0', X0 - 4 * k, Y0 + 4 * k); }
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  }
  // The axes' names, at the right end of the x-axis and the top of the y-axis.
  const nm = (t, x, y, align) => {
    if (!t) return;
    c.font = `italic ${17 * k}px "Times New Roman", Times, serif`; c.textAlign = align; c.textBaseline = 'middle';
    const tw = c.measureText(t).width, bx = align === 'right' ? x - tw : x;
    c.fillStyle = 'rgba(255,255,255,0.9)'; c.fillRect(bx - 3 * k, y - 11 * k, tw + 6 * k, 22 * k);
    c.fillStyle = '#3a3850'; c.fillText(t, x, y);
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  };
  nm(st.ax[0], gx + gw - 8 * k, clamp(Y0, gy + 14 * k, gy + gh - 14 * k) - 14 * k, 'right');
  nm(st.ax[1], clamp(X0, gx + 4 * k, gx + gw - 60 * k) + 10 * k, gy + 16 * k, 'left');
  // The curves.
  const cs = curves(im, g, z), dots = [];
  c.lineCap = 'round'; c.lineJoin = 'round';
  for (const cv of cs.list) {
    if (cv.pt) { dots.push(cv); continue; }
    c.beginPath();
    for (const sg of cv.segs) {
      for (let j = 0; j + 1 < sg.length; j += 2) {
        const X = mx2g(g, v, sg[j]), Y = my2g(g, v, sg[j + 1]);
        if (j === 0) c.moveTo(X, Y); else c.lineTo(X, Y);
      }
    }
    const lw = LWof(st, cv.i);
    c.lineWidth = lw * k; c.strokeStyle = cv.c; c.stroke();
    // A piecewise function's ends: filled where the point is part of the piece, open where it isn't.
    if (cv.ends) for (const [ex, ey, open] of cv.ends) {
      const X = mx2g(g, v, ex), Y = my2g(g, v, ey), rad = Math.max(3.6, lw * 1.7) * k;
      if (X < g.graph[0] - rad || X > g.graph[0] + g.graph[2] + rad || Y < g.graph[1] - rad || Y > g.graph[1] + g.graph[3] + rad) continue;
      c.beginPath(); c.arc(X, Y, rad, 0, Math.PI * 2);
      c.fillStyle = open ? '#fff' : cv.c; c.fill();
      c.lineWidth = Math.max(1.4, lw * 0.8) * k; c.strokeStyle = cv.c; c.stroke();
    }
  }
  // Points typed in as points, over the curves: each with its coordinates in a box when its Label box is ticked.
  for (const cv of dots) {
    const X = mx2g(g, v, cv.pt[0]), Y = my2g(g, v, cv.pt[1]);
    c.beginPath(); c.arc(X, Y, 5.5 * k, 0, Math.PI * 2); c.fillStyle = cv.c; c.fill();
    c.lineWidth = 1.5 * k; c.strokeStyle = '#fff'; c.stroke();
  }
  for (const cv of dots) if (st.ex[cv.i] && st.ex[cv.i].lab) coordBox(c, g, k, mx2g(g, v, cv.pt[0]), my2g(g, v, cv.pt[1]), `(${M.fmt(cv.pt[0], 4)}, ${M.fmt(cv.pt[1], 4)})`, PFS(st) * k);
  // Points of interest (on the board itself, where they can be pointed at).
  if (main) { const r = rt(im); r.g = g; r.cs = cs; r.z = z; drawPois(c, im, g, z); }
  // Degrees, when angles are in degrees.
  const u = g.u || k;
  if (st.deg) {
    rr(c, gx + 8 * u, gy + gh - 28 * u, 42 * u, 20 * u, 10 * u); c.fillStyle = 'rgba(255,255,255,0.95)'; c.fill();
    c.lineWidth = px; c.strokeStyle = '#d6d2e3'; c.stroke();
    uiText(c, 'DEG', gx + 29 * u, gy + gh - 18 * u, 10.5 * u, NAVY, 700, 'center');
  }
  // Zoom buttons.
  const zu = g.zu || u;
  if (!still) for (const [r, t] of [[g.zin, '+'], [g.zout, '−'], [g.home, '⌂']]) {
    rr(c, r[0], r[1], r[2], r[3], 6 * zu); c.fillStyle = 'rgba(255,255,255,0.95)'; c.fill(); c.lineWidth = px; c.strokeStyle = '#d6d2e3'; c.stroke();
    uiText(c, t, r[0] + r[2] / 2, r[1] + r[3] / 2 + (t === '⌂' ? 0 : -zu), (t === '⌂' ? 15 : 19) * zu, NAVY, 600, 'center');
  }
  c.restore();
  return cs;
}

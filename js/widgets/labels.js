// Labels: each ticked curve's equation, with the sliders' numbers in it
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import './points.js?v=51';
import { clamp, M } from './core.js?v=51';
import { LFS } from './state.js?v=51';
import { rt } from './derived.js?v=51';
import { LGAP, MC } from './list.js?v=51';
import { mx2g, my2g } from './geometry.js?v=51';
import { rr } from './draw.js?v=51';

// ---------- labels: each ticked curve's equation, with the sliders' numbers in it ----------
export function labelBox(im, i, k) {
  const r = rt(im), L = r.an.lines[i];
  let b = r.labs.get(i);
  const fz = LFS(im.wg.st);
  if (b && b.k === k && b.f === fz) return b.box;
  let box = null;
  if (L && L.node) {
    const skip = new Set(L.kind === 'fn' && r.an.fns.get(L.name) ? r.an.fns.get(L.name).params : []);
    try { box = M.layout(M.plug(L.node, r.an.scope, skip), MC, fz * k); } catch { box = null; }
  }
  r.labs.set(i, { k, f: fz, box });
  return box;
}
const LPAD = 7;
export const labelSize = (box, k) => [box.w + LPAD * 2 * k, box.a + box.d + LPAD * 2 * k];
// Where a moved label may be: anywhere on the grid, or just outside it (LGAP points beyond its edge at most).
export function labelBounds(g, w, h) {
  const [gx, gy, gw, gh] = g.graph, m = LGAP * g.k;
  return [gx - w - m, gy - h - m, gx + gw + m, gy + gh + m];
}
// The curve's points on the board that show on the grid.
function* shown(g, v, cv) {
  const [gx, gy, gw, gh] = g.graph;
  for (const sg of cv.segs) {
    for (let j = 0; j + 1 < sg.length; j += 2) {
      const X = mx2g(g, v, sg[j]), Y = my2g(g, v, sg[j + 1]);
      if (X >= gx && X <= gx + gw && Y >= gy && Y <= gy + gh) yield [X, Y];
    }
  }
}
// Where each label goes. One nobody has moved sits on the grid beside its curve; a moved one stays where it was put
// (in graph numbers, so it travels with the grid), but never further than just outside the grid.
export function placeLabels(im, g, cs) {
  const st = im.wg.st, v = st.v, k = g.k, [gx, gy, gw, gh] = g.graph;
  const boxes = [], pad = LPAD * k;
  for (const cv of cs.list) {
    if (cv.pt || !cv.segs.length) continue;
    const e = st.ex[cv.i];
    if (!e || !e.lab) continue;
    const box = labelBox(im, cv.i, k);
    if (!box) continue;
    const [w, h] = labelSize(box, k);
    let x, y, lead = null;
    if (e.lb) {
      const [x0, y0, x1, y1] = labelBounds(g, w, h);
      x = clamp(mx2g(g, v, e.lb[0]) - w / 2, x0, x1); y = clamp(my2g(g, v, e.lb[1]) - h / 2, y0, y1);
      const cx = x + w / 2, cy = y + h / 2;
      let best = Infinity;
      for (const [X, Y] of shown(g, v, cv)) { const d = (X - cx) ** 2 + (Y - cy) ** 2; if (d < best) { best = d; lead = [X, Y]; } }
    } else {
      // Beside the curve, toward the right of the grid where there's a point of it to sit by.
      let at = null;
      if (cv.kind === 'y') {
        let best = Infinity;
        const tx = gx + gw * 0.75;
        for (const [X, Y] of shown(g, v, cv)) { const d = Math.abs(X - tx) + (Y < gy + h + 4 * k ? gw : 0); if (d < best) { best = d; at = [X, Y]; } }
      } else {
        let best = -Infinity;
        for (const [X, Y] of shown(g, v, cv)) { const d = (X - gx) / gw - (Y - gy) / gh; if (d > best) { best = d; at = [X, Y]; } }
      }
      if (!at) continue;
      x = at[0] + 10 * k; y = at[1] - h - 8 * k;
      if (x + w > gx + gw - 48 * k) x = at[0] - w - 10 * k;
      x = clamp(x, gx + 4 * k, Math.max(gx + 4 * k, gx + gw - w - 48 * k)); y = clamp(y, gy + 4 * k, Math.max(gy + 4 * k, gy + gh - h - 4 * k));   // clear of the zoom buttons
      for (let tries = 0; tries < 6 && boxes.some(b => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y); tries++) y = clamp(y + h + 4 * k, gy + 4 * k, Math.max(gy + 4 * k, gy + gh - h - 4 * k));
    }
    boxes.push({ i: cv.i, x, y, w, h, lead, c: e.c, box, pad });
  }
  return boxes;
}
export function drawLabels(c, boxes, k, z) {
  const px = 1 / z;
  for (const b of boxes) {
    if (b.lead) {
      const cx = clamp(b.lead[0], b.x, b.x + b.w), cy = clamp(b.lead[1], b.y, b.y + b.h);
      if (Math.hypot(b.lead[0] - cx, b.lead[1] - cy) > 6 * k) {
        c.save();
        c.setLineDash([5 * k, 5 * k]); c.lineWidth = Math.max(px, 1.6 * k); c.strokeStyle = b.c;
        c.beginPath(); c.moveTo(cx, cy); c.lineTo(b.lead[0], b.lead[1]); c.stroke();
        c.restore();
        c.beginPath(); c.arc(b.lead[0], b.lead[1], 3.5 * k, 0, Math.PI * 2); c.fillStyle = b.c; c.fill();
      }
    }
    rr(c, b.x, b.y, b.w, b.h, 6 * k); c.fillStyle = 'rgba(255,255,255,0.94)'; c.fill();
    c.lineWidth = Math.max(px, 1.2 * k); c.strokeStyle = b.c + '66'; c.stroke();
    c.fillStyle = b.c; c.strokeStyle = b.c;
    b.box.draw(c, b.x + b.pad, b.y + b.pad + b.box.a);
  }
}

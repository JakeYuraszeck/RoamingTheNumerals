// What's under a tap, and the equations' own window
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import { barButtons, pill, rr, topBar, uiText } from './draw.js?v=51';
import { MUTED, UI } from './core.js?v=51';
import { DEF, ES } from './state.js?v=51';
import { canOf, rt } from './derived.js?v=51';
import { drawList, hitList, listGeom, listMax, MC, TB } from './list.js?v=51';
import { geom, inR, mx2g, my2g } from './geometry.js?v=51';
import { dotAt, nearCurve } from './points.js?v=51';

// ---------- what's under a tap ----------
// Returns { r: what, i: which line } or null. r: lab | dk* | the list's (with where: 'dock') | dockhdr | top |
// zin | zout | home | poi (p: the point) | curve (id: its line's) | axx | axy | graph.
export function hit(im, x, y, z, edit, o = {}) {
  const r = rt(im), lbx = r.lbx;
  for (let j = lbx.length - 1; j >= 0; j--) { const b = lbx[j]; if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return { r: 'lab', i: b.i, box: b }; }
  const g = geom(im, edit, o), k = g.k, wg = im.wg;
  if (g.grip && inR(x, y, g.grip)) return { r: 'dkgrip' };
  if (g.dock && inR(x, y, g.dock)) {
    for (const b of g.dkb) if (inR(x, y, b.rect, 2 * k)) return { r: b.r };
    if (g.list) { const h = hitList(g.list, x, y); if (h) return { ...h, where: 'dock' }; }
    return { r: 'dockhdr' };
  }
  if (x < im.x || y < im.y || x > im.x + im.w || y > im.y + im.h) return null;
  if (inR(x, y, g.top)) return { r: 'top' };
  if (g.calc) return { r: 'list' };
  for (const n of ['zin', 'zout', 'home']) if (inR(x, y, g[n], 2 * k)) return { r: n };
  const d = dotAt(im, x, y, z);
  if (d) return { r: 'poi', p: d.p };
  const id = nearCurve(im, x, y, z);
  if (id) return { r: 'curve', id };
  const v = wg.st.v, X0 = mx2g(g, v, 0), Y0 = my2g(g, v, 0), near = 14 / z;
  if (Math.abs(y - Y0) <= near) return { r: 'axx' };
  if (Math.abs(x - X0) <= near) return { r: 'axy' };
  return { r: 'graph' };
}
// Is a board point on the grid itself (for writing that stays with the grid)?
export function onGrid(im, x, y, edit, o) { return inR(x, y, geom(im, edit, o).graph); }
// Where the graph's name sits (for the typing box over it while it's renamed).
export function titleRect(im, o) {
  const g = geom(im, null, o), k = g.k, r = g.title;
  return { x: r[0], y: r[1], w: r[2], h: r[3], fs: 15 * g.u };
}

// ---------- the equations' own window ----------
export function eqsGeom(eim, gim, edit, o = {}) {
  const k = eim.wg.k, u = k * (gim ? ES(gim.wg.st) : DEF.es), tb = Math.min(TB * u, eim.h * 0.4), sl = !!eim.wg.sl;
  const g = { k, u, top: [eim.x, eim.y, eim.w, tb], btns: [], sl };
  if (o.host && gim && !sl) {
    MC.font = `700 ${15 * u}px ${UI}`;
    g.btns = barButtons([['dkpanel', 'To panel'], ['dkdock', 'Under the grid']], eim.x + eim.w - 8 * u, eim.x + 14 * u + MC.measureText('Equations').width + 10 * u, eim.y + 7 * u, tb - 14 * u, u);
  }
  if (gim) {
    const rect = [eim.x, eim.y + tb, eim.w, eim.h - tb], ed = edit && edit.where === 'apart' && edit.at === eim.id ? edit : null, sc = sl ? 0 : gim.wg.st.sc || 0;
    g.list = listGeom(gim, rect, k, sc, ed, sl ? false : canOf(gim, o), !o.host, sl ? 'sl' : null);
    const max = listMax(g.list);
    if (sc > max) g.list = listGeom(gim, rect.slice(), k, max, ed, sl ? false : canOf(gim, o), !o.host, sl ? 'sl' : null);
  }
  return g;
}
export function drawEqs(c, eim, gim, o = {}) {
  const z = o.z || 1, k = eim.wg.k, px = 1 / z, g = eqsGeom(eim, gim, o.edit, o);
  c.save();
  rr(c, eim.x, eim.y, eim.w, eim.h, 8 * k); c.fillStyle = '#fff'; c.fill();
  c.clip();
  if (g.list) drawList(c, gim, g.list, o);
  else uiText(c, 'Its graph has gone from the board.', eim.x + 16 * k, eim.y + g.top[3] + 24 * k, 13 * k, MUTED);
  topBar(c, g.top[0], g.top[1], g.top[2], g.top[3], g.sl ? 'Sliders' : 'Equations', g.u, px);
  for (const b of g.btns) pill(c, b.rect, b.t, b.u, px, false);
  c.restore();
  rr(c, eim.x, eim.y, eim.w, eim.h, 8 * k); c.lineWidth = Math.max(px * 1.5, k * 1.2); c.strokeStyle = o.border || '#cfcbe0'; c.stroke();
}
export function hitEqs(eim, gim, x, y, z, edit, o = {}) {
  if (x < eim.x || y < eim.y || x > eim.x + eim.w || y > eim.y + eim.h) return null;
  if (!gim) return null;
  const g = eqsGeom(eim, gim, edit, o);
  for (const b of g.btns) if (inR(x, y, b.rect, 2)) return { r: b.r };
  if (inR(x, y, g.top)) return { r: 'top' };
  const h = hitList(g.list, x, y);
  return h ? { ...h, where: 'apart', at: eim.id } : null;
}

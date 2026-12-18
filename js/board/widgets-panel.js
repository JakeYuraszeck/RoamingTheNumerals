// The teacher's Widgets panel: the graph picked, its settings, and its list
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import {
  eqsOf, isEqs, isGraph, placeWgEdit, slwOf, wgChanged, wgClose, wgEd, wgEdit, WGG, wgListAct,
} from './widgets.js?v=51';
import { shared } from './shared.js?v=51';
import { PAGE_H, PAGE_W } from './settings.js?v=51';
import { clamp, r2, randCode } from './helpers.js?v=51';
import { role, strokes } from './board-state.js?v=51';
import { imgsChanged, listKeys } from './strokes.js?v=51';
import { drawStrokes } from './layers.js?v=51';
import { images, imgNet, nextBorder, saveImages } from './pictures.js?v=51';

// ---- the teacher's Widgets panel: the graph picked, its settings, and its list when it lives there ----
// The panel follows the widget the teacher picked with the window tool (or last worked).
export function wgCurCheck() {
  const s = shared.imgSel && images.get(shared.imgSel);
  if (s && s.wg) wgSetCur(isEqs(s) ? s.wg.of : s.id);
  if (shared.wgCur && !isGraph(images.get(shared.wgCur))) { shared.wgCur = null; wgNotify(); }
}
export function wgSetCur(id) {
  if (!role.host || shared.wgCur === id) return;
  shared.wgCur = id;
  shared.wgPanelDirty = true;
  wgNotify();
  if (id && shared.wgPanel && shared.wgPanel.use) shared.wgPanel.use(id);
}
let wgNotifyT = 0;
export function wgNotify() {
  if (!shared.wgPanel || wgNotifyT) return;
  wgNotifyT = requestAnimationFrame(() => {
    wgNotifyT = 0;
    const im = shared.wgCur && images.get(shared.wgCur);
    if (!isGraph(im)) { shared.wgPanel.show(null); return; }
    const st = im.wg.st;
    shared.wgPanel.show({ id: im.id, name: WGG().NAME(st), calc: !!st.calc, sv: st.sv || '', loc: WGG().locOf(im), st: { deg: st.deg, grid: st.grid, nums: st.nums, lock: st.lock, slw: slwOf(im.id).length > 0, ax: st.ax.slice(),
      lw: WGG().LW(st), pfs: WGG().PFS(st), es: WGG().ES(st), nfs: WGG().NFS(st), efs: WGG().EFS(st), xs: st.xs || '', ys: st.ys || '' } });
    shared.wgPanelDirty = true;
  });
}
// The list in the panel, in the panel canvas's own points.
export function wgPanelGeom(im) {
  const cv = shared.wgPanel && shared.wgPanel.canvas;
  if (!isGraph(im) || im.id !== shared.wgCur || WGG().locOf(im) !== 'panel' || !cv || !cv.isConnected || !cv.offsetParent) return null;
  const ed = wgEdit && wgEdit.where === 'panel' ? wgEd(im) : null;
  return WGG().listGeom(im, [0, 0, cv.clientWidth || 280, 1e6], 1, 0, ed, true, false);
}
export function wgPanelReveal(lg, i) {
  const row = lg.rows.find(q => q.i === i), cv = shared.wgPanel.canvas, sc = cv.closest('.panel') || cv.parentElement;
  if (!row || !sc) return;
  const cr = cv.getBoundingClientRect(), sr = sc.getBoundingClientRect();
  const top = cr.top + row.y, bot = top + row.h;
  if (top < sr.top + 8) sc.scrollTop -= sr.top + 8 - top;
  else if (bot > sr.bottom - 8) sc.scrollTop += bot - (sr.bottom - 8);
}
export function drawWgPanel() {
  shared.wgPanelDirty = false;
  const im = shared.wgCur && images.get(shared.wgCur), lg = wgPanelGeom(im);
  if (!lg) return;
  const cv = shared.wgPanel.canvas, d = window.devicePixelRatio || 1, w = lg.rect[2], h = Math.max(56, Math.ceil(lg.total));
  lg.rect[3] = h;
  if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); cv.style.height = h + 'px'; }
  const c = cv.getContext('2d');
  c.setTransform(d, 0, 0, d, 0, 0);
  c.clearRect(0, 0, w, h);
  WGG().drawList(c, im, lg, { z: 1, drag: shared.wgDrag && shared.wgDrag.where === 'panel' && shared.wgDrag.id === im.id ? shared.wgDrag : null });
  // Writing on the equations, beside its line here too.
  const keys = listKeys(im), ink = [];
  for (const s of strokes.values()) {
    if (!s.n || s.on !== im.id || !keys.has(s.ok)) continue;
    const eid = keys.get(s.ok), i = im.wg.st.ex.findIndex(e => e.id === eid), row = lg.rows.find(r => r.i === i);
    if (!row) continue;
    const pts = s.n.pts.map((v, j) => (j % 2 ? row.y + v : v)), bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (let j = 0; j + 1 < pts.length; j += 2) { bb[0] = Math.min(bb[0], pts[j]); bb[1] = Math.min(bb[1], pts[j + 1]); bb[2] = Math.max(bb[2], pts[j]); bb[3] = Math.max(bb[3], pts[j + 1]); }
    ink.push({ tool: s.tool, color: s.color, w: s.n.w, pts, ws: s.n.ws ? s.n.ws.slice() : undefined, bb });
  }
  if (ink.length) { c.save(); c.beginPath(); c.rect(0, 0, w, h); c.clip(); drawStrokes(c, null, ink); c.restore(); }
}
// The panel's list: tap to type, drag a slider, drag a line by its dot to move it.
export function wirePanelCanvas(cv) {
  const at = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  cv.addEventListener('mousedown', e => e.preventDefault());       // typing keeps going through a tap here
  cv.addEventListener('pointerdown', e => {
    const im = shared.wgCur && images.get(shared.wgCur), lg = wgPanelGeom(im);
    if (!lg) return;
    const [x, y] = at(e), h = WGG().hitList(lg, x, y);
    if (!h) return;
    if (wgEdit && wgEdit.id === im.id) shared.wgHold = true;
    shared.wgPanelAct = { h, x, y, id: im.id, moved: false };
    if (h.r === 'slider' || h.r === 'dot' || h.r === 'fdot') { try { cv.setPointerCapture(e.pointerId); } catch { /* fine */ } }
    if (h.r === 'slider') { WGG().setSlider(im, h.i, WGG().listSlFrac(lg, h.i, x)); shared.wgPanelAct.moved = true; wgChanged(im); }
  });
  cv.addEventListener('pointermove', e => {
    const a = shared.wgPanelAct, im = a && images.get(a.id);
    if (!isGraph(im)) return;
    const [x, y] = at(e), lg = wgPanelGeom(im);
    if (!lg) return;
    if (a.h.r === 'slider') { WGG().setSlider(im, a.h.i, WGG().listSlFrac(lg, a.h.i, x)); wgChanged(im); return; }
    if ((a.h.r === 'dot' || a.h.r === 'fdot') && (a.moved || Math.hypot(x - a.x, y - a.y) > 6)) {
      a.moved = true;
      shared.wgDrag = { id: im.id, i: a.h.i, where: 'panel', drop: WGG().dropAt(lg, im, a.h.i, x, y) };
      shared.wgPanelDirty = true;
    }
  });
  const up = e => {
    const a = shared.wgPanelAct, dr = shared.wgDrag;
    shared.wgPanelAct = null;
    shared.wgHold = false;
    if (dr && dr.where === 'panel') { shared.wgDrag = null; shared.wgPanelDirty = true; }
    const im = a && images.get(a.id);
    if (!isGraph(im) || e.type === 'pointercancel') return;
    if (a.h.r === 'slider') { WGG().prunePins(im); wgChanged(im, true); return; }
    if (dr && dr.where === 'panel' && dr.drop) { if (wgEdit && wgEdit.id === im.id) wgClose(); WGG().moveTo(im.wg.st, dr.i, dr.drop); wgChanged(im, true); return; }
    const [x, y] = at(e);
    if (a.moved || Math.hypot(x - a.x, y - a.y) > 8) return;
    wgListAct(im, a.h, [x, y], 'panel');
  };
  cv.addEventListener('pointerup', up);
  cv.addEventListener('pointercancel', up);
  // Sideways (a swipe, or shift + wheel) over a line too long for its place slides it; up and down scrolls the panel.
  cv.addEventListener('wheel', e => {
    const im = shared.wgCur && images.get(shared.wgCur), lg = wgPanelGeom(im), dx = e.deltaX || (e.shiftKey ? e.deltaY : 0);
    if (!lg || !dx || Math.abs(dx) < Math.abs(e.shiftKey ? 0 : e.deltaY)) return;
    const [x, y] = at(e), r = WGG().slideRow(im, lg, x, y, dx * (e.deltaMode === 1 ? 20 : 1), true);
    if (r === null) return;
    e.preventDefault();
    if (r) wgChanged(im);
  }, { passive: false });
  const sc = cv.closest('.panel');
  if (sc) sc.addEventListener('scroll', () => { if (wgEdit && wgEdit.where === 'panel') placeWgEdit(); }, { passive: true });
}
// Where the graph's list goes: the panel, hanging under the grid, or a window of its own beside it.
export function wgLoc(im, loc) {
  if (!role.host || !isGraph(im) || im.wg.st.calc || !['panel', 'dock', 'apart'].includes(loc)) return;
  if (wgEdit && wgEdit.id === im.id) wgClose();
  const old = eqsOf(im.id), k = im.wg.k;
  if (loc === 'apart') {
    if (!old.length) {
      const w = 340 * k, h = Math.max(im.h, 240 * k);
      let x = im.x + im.w + 24 * k, y = im.y;
      if (x + w > PAGE_W) { x = im.x - w - 24 * k; }
      if (x < 0) { x = clamp(im.x, 0, Math.max(0, PAGE_W - w)); y = im.y + im.h + 24 * k; }
      const eim = { id: 'T:' + randCode(8), by: 'T', pg: im.pg, ly: im.ly, x: r2(x), y: r2(clamp(y, 0, Math.max(0, PAGE_H - h))), w: r2(w), h: r2(h),
        srcs: [], cur: 0, view: null, wg: { type: 'eqs', of: im.id, k }, bc: nextBorder(), ...(im.lv ? { lv: im.lv } : {}) };
      images.set(eim.id, eim);
      imgNet.put(eim);
    }
  } else if (old.length) {
    for (const q of old) { images.delete(q.id); WGG().forget(q.id); }
    imgNet.del(old.map(q => q.id));
    if (old.some(q => q.id === shared.imgSel)) shared.imgSel = null;
  }
  im.wg.st.loc = loc;
  if (loc === 'dock') im.wg.st.dk = 1;
  saveImages();
  imgsChanged();
  wgChanged(im, true);
  wgNotify();
}

// The student's slider window (a tick in Graph settings): a window beside the graph with a copy of its sliders, to
// move (locked with the graph). Ticked again off, it goes.
export function wgSliderWin(im, on) {
  if (!role.host || !isGraph(im) || im.wg.st.calc) return;
  const old = slwOf(im.id);
  if (on && !old.length) {
    const k = im.wg.k, w = 300 * k, h = Math.min(Math.max(WGG().slwHeight(im, k), 120 * k), 900 * k), gap = 24 * k;
    // Beside the graph on the side its equations window isn't, else under it.
    const busy = eqsOf(im.id)[0];
    let x = im.x + im.w + gap, y = im.y;
    if (busy && busy.x >= im.x + im.w - 1) x = busy.x + busy.w + gap;
    if (x + w > PAGE_W) x = im.x - w - gap;
    if (x < 0) { x = clamp(im.x, 0, Math.max(0, PAGE_W - w)); y = im.y + im.h + gap; }
    const sim = { id: 'T:' + randCode(8), by: 'T', pg: im.pg, ly: im.ly, x: r2(x), y: r2(clamp(y, 0, Math.max(0, PAGE_H - h))), w: r2(w), h: r2(h),
      srcs: [], cur: 0, view: null, wg: { type: 'eqs', of: im.id, k, sl: 1 }, bc: nextBorder(), ...(im.lv ? { lv: im.lv } : {}) };
    images.set(sim.id, sim);
    imgNet.put(sim);
  } else if (!on && old.length) {
    for (const q of old) { images.delete(q.id); WGG().forget(q.id); }
    imgNet.del(old.map(q => q.id));
    if (old.some(q => q.id === shared.imgSel)) shared.imgSel = null;
  } else return;
  saveImages();
  imgsChanged();
  wgNotify();
}

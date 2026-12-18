// The layer panel (the teacher's), opened from the mini map
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { KRAFT, kraftLine, onKraft } from './view.js?v=50';
import { shared } from './shared.js?v=50';
import { ERASER_PX, LASER_MS, PAGE_H, PAGE_W, PAPER } from './settings.js?v=50';
import { $, $$, clamp, el, now } from './helpers.js?v=50';
import {
  cam, curLayer, lasers, lyCount, MAX_LAYERS, me, page, paperOf, rmT, role, strokes,
} from './board-state.js?v=50';
import { imgsChanged, placed } from './strokes.js?v=50';
import { myLaserColor } from './pointer.js?v=50';
import { clearSel } from './selection.js?v=50';
import { images } from './pictures.js?v=50';
import { shapes } from './shapes.js?v=50';
import { closeText, fillClose, fillEdit } from './fill-boxes.js?v=50';
import { cardTree, drawCardsCovers, drawLevel, lvBuckets } from './cards.js?v=50';
import { toast, updatePaperMenu } from './pages.js?v=50';
import { rm, rmScale } from './remarkable.js?v=50';
import { hostBroadcast } from './connection.js?v=50';
import { save } from './adding-files.js?v=50';

// ---------- the layer panel (the teacher's): opens from the mini map ----------
export let lyOpen = false, lyT = -1e9, lyTimer = null, lyBuilt = -1, lyBuiltPg = -1;
export function fillLys() { for (let i = 0; i < page.count; i++) page.lys[i] = lyCount(i); }
// Everything on layer `from` of page pg goes onto layer `to`, and `from` is gone (the layers above move down one).
export function lyMerge(pg, from, to) {
  const n = lyCount(pg);
  if (from === to || from < 0 || to < 0 || from >= n || to >= n || n < 2) return false;
  const fix = o => {
    if (o.pg !== pg) return;
    let l = Math.min(o.ly || 0, n - 1);
    if (l === from) l = to;
    if (l > from) l--;
    if (l) o.ly = l; else delete o.ly;
  };
  for (const o of strokes.values()) fix(o);
  for (const o of images.values()) fix(o);
  for (const o of shapes.values()) fix(o);
  fillLys();
  page.lys[pg] = n - 1;
  imgsChanged();
  return true;
}
export function toggleLayers(on = !lyOpen) {
  if (!role.host) return;
  lyOpen = on;
  $('#layers').hidden = !on;
  document.body.classList.toggle('layers-open', on);
  if (!on) { $('#paper-pop').hidden = true; $('#paper-btn').setAttribute('aria-expanded', 'false'); }
  else { buildLayerCards(); updatePaperMenu(); }
  shared.dirty = true;
}
function buildLayerCards() {
  const box = $('#ly-list'), n = lyCount();
  lyBuilt = n; lyBuiltPg = page.cur;
  box.textContent = '';
  for (let L = n - 1; L >= 0; L--) {
    const b = el('button', { type: 'button', class: 'ly-card', 'data-ly': String(L), title: `Layer ${L + 1}. Drag it onto another layer to merge them.` });
    const c = el('canvas', { 'aria-hidden': 'true' });
    c.style.aspectRatio = `${PAGE_W} / ${PAGE_H}`;
    b.append(c, el('span', { class: 'ly-name' }, `Layer ${L + 1}`));
    b.addEventListener('pointerdown', e => lyDragStart(e, b, L));
    b.addEventListener('click', () => { if (b.dataset.dragged) return; pickLayer(L); });
    box.append(b);
  }
  $('#ly-add').disabled = n >= MAX_LAYERS;
  lyT = -1e9;
  drawLayerCards(now());
}
export function drawLayerCards(t) {
  if (!lyOpen) return;
  if (lyBuilt !== lyCount() || lyBuiltPg !== page.cur) { buildLayerCards(); return; }
  const cur = curLayer();
  for (const b of $$('#ly-list .ly-card')) b.setAttribute('aria-pressed', String(+b.dataset.ly === cur));
  // Like the mini map, redraw them at most a few times a second.
  if (t - lyT < 300) { if (!lyTimer) lyTimer = setTimeout(() => { lyTimer = null; shared.dirty = true; }, 320); return; }
  lyT = t;
  for (const b of $$('#ly-list .ly-card')) {
    const c = b.querySelector('canvas'), L = +b.dataset.ly;
    const cw = Math.round(c.clientWidth * shared.dpr), ch = Math.round(c.clientHeight * shared.dpr);
    if (!cw || !ch) continue;
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
    const x = c.getContext('2d'), k = cw / PAGE_W;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.fillStyle = onKraft ? KRAFT.page : '#fff'; x.fillRect(0, 0, cw, ch);
    x.setTransform(k, 0, 0, k, 0, 0);
    x.save();
    clipSheet(x);
    x.globalAlpha = 0.8;
    drawPaper(x, paperOf(page.cur), [0, 0, PAGE_W, PAGE_H], k);
    x.globalAlpha = 1;
    drawBoard(x, null, false, 1.2 / k, L);
    x.restore();
    if (L === cur) { x.lineWidth = 2 * shared.dpr / k; x.strokeStyle = '#313b88'; x.strokeRect(cam.x, cam.y, shared.W / cam.z, shared.H / cam.z); }
  }
}
// Drag a layer card onto another to merge them; a click (no drag) picks the layer.
function lyDragStart(e, b, L) {
  if (e.button) return;
  const sx = e.clientX, sy = e.clientY;
  let moved = false, over = null;
  try { b.setPointerCapture(e.pointerId); } catch { /* fine */ }
  const others = () => $$('#ly-list .ly-card').filter(c => c !== b);
  const mv = ev => {
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (!moved && Math.hypot(dx, dy) < 6) return;
    moved = true;
    b.classList.add('dragging');
    b.style.transform = `translate(${dx}px, ${dy}px)`;
    over = others().find(c => { const r = c.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom; }) || null;
    for (const c of others()) c.classList.toggle('drop', c === over);
  };
  const up = ev => {
    b.removeEventListener('pointermove', mv); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up);
    if (!moved) return;
    b.dataset.dragged = '1';
    setTimeout(() => { delete b.dataset.dragged; }, 400);
    b.classList.remove('dragging'); b.style.transform = '';
    for (const c of others()) c.classList.remove('drop');
    if (over && ev.type === 'pointerup') mergeLayer(L, +over.dataset.ly);
  };
  b.addEventListener('pointermove', mv); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
}
function pickLayer(L) {
  if (shared.textEdit) closeText();
  if (fillEdit) fillClose();
  shared.lyCur = clamp(L, 0, lyCount() - 1);
  clearSel();
  shared.dirty = true;
}
function addLayer() {
  if (!role.host) return;
  const n = lyCount();
  if (n >= MAX_LAYERS) { toast(`A page can have up to ${MAX_LAYERS} layers.`); return; }
  if (shared.textEdit) closeText();
  if (fillEdit) fillClose();
  fillLys();
  page.lys[page.cur] = n + 1;
  shared.lyCur = n;
  clearSel();
  hostBroadcast({ t: 'page', cur: page.cur, count: page.count, paper: page.paper, lys: page.lys });
  save();
  buildLayerCards();
  shared.dirty = true;
}
function mergeLayer(from, to) {
  if (!role.host || from === to) return;
  if (shared.textEdit) closeText();
  if (fillEdit) fillClose();
  clearSel();
  if (!lyMerge(page.cur, from, to)) return;
  shared.lyCur = to > from ? to - 1 : to;
  hostBroadcast({ t: 'lymerge', pg: page.cur, from, to });
  save();
  buildLayerCards();
  toast(`Merged layer ${from + 1} into layer ${to + 1}.`, 2500);
}
export function buildLayers() {
  $('#minimap').setAttribute('aria-label', 'Map of the page. Click it for the layers and paper.');
  $('#ly-close').addEventListener('click', () => toggleLayers(false));
  $('#ly-add').addEventListener('click', addLayer);
  $('#layers').addEventListener('pointerdown', e => e.stopPropagation());
}
// A quick sketch of a stroke for the mini map.
function drawRough(c, s, minW) {
  const p = s.pts, n = p.length / 2;
  if (!n) return;
  const step = Math.max(1, Math.floor(n / 40));
  c.lineCap = c.lineJoin = 'round';
  inkStyle(c, s);
  c.lineWidth = Math.max(s.w, minW);
  c.beginPath();
  c.moveTo(p[0], p[1]);
  for (let i = step; i < n; i += step) c.lineTo(p[2 * i], p[2 * i + 1]);
  c.lineTo(p[2 * n - 2] + 0.01, p[2 * n - 1]);
  c.stroke();
}

// Ink and pictures stop at the edge of the page.
export function clipSheet(c) { c.beginPath(); c.rect(0, 0, PAGE_W, PAGE_H); c.clip(); }

// The lines and dots of a paper over the board rectangle r = [x0, y0, x1, y1], at k pixels per board unit.
// Returns groups of { color, w, dash, segs: [x1, y1, x2, y2, ...], dots: [x, y, ...], rad }, in board units,
// so the screen, the picture export and the PDF all draw the same paper.
export function paperGroups(kind, r, k) {
  const P = PAPER[kind] || {}, out = [];
  const x0 = Math.max(0, r[0]), y0 = Math.max(0, r[1]), x1 = Math.min(PAGE_W, r[2]), y1 = Math.min(PAGE_H, r[3]);
  if (x1 <= x0 || y1 <= y0) return out;
  const hair = 1 / k;
  const group = (color, w, dash) => { const g = { color, w, dash: dash || null, segs: [], dots: [], rad: 0 }; out.push(g); return g; };
  const each = (step, a, b, fn) => { for (let v = Math.ceil(a / step) * step; v <= b; v += step) fn(v); };
  if (P.grid) {
    const g = P.grid, m = P.major;
    if (g * k >= 4) {
      const minor = group('#e2e5f0', hair), major = m ? group('#c9cfe3', hair) : minor;
      const pick = v => (Math.round(v / g) % m === 0 ? major : minor);
      each(g, x0, x1, x => pick(x).segs.push(x, y0, x, y1));
      each(g, y0, y1, y => pick(y).segs.push(x0, y, x1, y));
    } else if (m && g * m * k >= 4) {
      const major = group('#d5dae9', hair);
      each(g * m, x0, x1, x => major.segs.push(x, y0, x, y1));
      each(g * m, y0, y1, y => major.segs.push(x0, y, x1, y));
    }
  }
  if (P.dots && P.dots * k >= 6) {
    const g = P.dots, d = group('#aeb5cc', 0);
    d.rad = Math.max(0.9 / k, g * 0.04);
    each(g, x0, x1, x => each(g, y0, y1, y => d.dots.push(x, y)));
  }
  if (P.lines) {
    const g = P.lines, top = 2 * g;
    if (g * k >= 3) { const L = group('#c6d1ea', hair * 1.2); each(g, Math.max(top, y0), y1, y => L.segs.push(x0, y, x1, y)); }
    if (P.margin && P.margin >= x0 && P.margin <= x1) group('#eea3aa', hair * 1.5).segs.push(P.margin, Math.max(y0, 0), P.margin, y1);
  }
  if (P.hand && P.hand * k >= 3) {
    // Handwriting practice: a solid top line, a dashed middle line and a solid base line, then room for tails.
    const u = P.hand, set = 3 * u;
    const solid = group('#a6b4d6', hair * 1.3), dashed = group('#c4cde6', hair, [u * 0.22, u * 0.18]);
    for (let s = Math.max(0, Math.floor((y0 - set) / set)) * set + u; s - u <= y1; s += set) {
      solid.segs.push(x0, s, x1, s, x0, s + 2 * u, x1, s + 2 * u);
      dashed.segs.push(x0, s + u, x1, s + u);
    }
  }
  return out;
}
export function drawPaper(c, kind, r, k) {
  for (const g of paperGroups(kind, r, k)) {
    c.strokeStyle = c.fillStyle = onKraft ? kraftLine(g.color) : g.color;
    if (g.segs.length) {
      c.lineWidth = g.w;
      c.setLineDash(g.dash || []);
      c.beginPath();
      for (let i = 0; i < g.segs.length; i += 4) { c.moveTo(g.segs[i], g.segs[i + 1]); c.lineTo(g.segs[i + 2], g.segs[i + 3]); }
      c.stroke();
    }
    if (g.dots.length) {
      c.beginPath();
      for (let i = 0; i < g.dots.length; i += 2) { c.moveTo(g.dots[i] + g.rad, g.dots[i + 1]); c.arc(g.dots[i], g.dots[i + 1], g.rad, 0, Math.PI * 2); }
      c.fill();
    }
  }
  c.setLineDash([]);
}

// The writing on page pg: { loose: [strokes on the board], on: Map(picture id -> [strokes written on it]) }.
export function inkOf(pg = page.cur) {
  placed();
  const loose = [], on = new Map();
  for (const s of strokes.values()) {
    if (s.pg !== pg || s.hid) continue;
    if (s.n) { let l = on.get(s.im); if (!l) on.set(s.im, l = []); l.push(s); } else loose.push(s);
  }
  return { loose, on };
}
// The board, then each card on it (and the cards on those), then the times-table cards and the covers.
// minW: draw quick sketches no thinner than this (the mini map).
// only: draw just that layer (the layer cards).
export function drawBoard(c, v, badges, minW, only = null) {
  const ink = inkOf();
  drawLevel(c, v, minW, only, '', ink, lvBuckets(ink), cardTree());
  if (only === null) drawCardsCovers(c, minW);
}
// Highlighter: a light tint of its color, laid on with "darken", so where it crosses itself (or another stroke of
// the same color) it stays the same color, the way one stroke over itself does. Over white it looks just as before.
const tints = new Map();
export function hlTint(col, strong) {
  const key = col + (strong ? '+' : '');
  let t = tints.get(key);
  if (!t) {
    const m = /^#([0-9a-f]{6})$/i.exec(col), n = m ? parseInt(m[1], 16) : 0, a = strong ? 0.42 : 0.35;
    const mix = v => Math.round(v * a + 255 * (1 - a));
    t = '#' + [n >> 16, (n >> 8) & 255, n & 255].map(v => mix(v).toString(16).padStart(2, '0')).join('');
    tints.set(key, t);
  }
  return t;
}
function inkStyle(c, s) {
  const hl = s.tool === 'hl';
  c.globalAlpha = 1;
  c.globalCompositeOperation = hl ? (onKraft ? 'multiply' : 'darken') : 'source-over';
  c.strokeStyle = c.fillStyle = hl ? hlTint(s.color, onKraft) : s.color;
}
export function drawStrokes(c, v, list, minW) {
  for (const pass of ['hl', 'pen']) {          // highlighter underneath, ink on top
    for (const s of list) {
      if (s.tool !== pass) continue;
      const p = s.w;
      if (v && (s.bb[2] + p < v[0] || s.bb[0] - p > v[2] || s.bb[3] + p < v[1] || s.bb[1] - p > v[3])) continue;
      // Writing on a graph's grid shows only inside the grid; a copy cut off at a card's edge, only inside that.
      if (s.clip) { c.save(); c.beginPath(); c.rect(...s.clip); c.clip(); }
      if (s.kc) { c.save(); c.beginPath(); c.rect(...s.kc); c.clip(); }
      if (minW) drawRough(c, s, minW); else drawStroke(c, s);
      if (s.kc) c.restore();
      if (s.clip) c.restore();
    }
  }
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
}

function drawStroke(c, s) {
  const p = s.pts, n = p.length / 2;
  if (!n) return;
  inkStyle(c, s);
  c.lineWidth = s.w;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.beginPath();
  if (n === 1) {
    c.arc(p[0], p[1], (s.ws ? s.ws[0] : s.w) / 2, 0, Math.PI * 2);
    c.fill();
    return;
  }
  if (s.ws) {
    // Pressure ink: join runs of points with about the same width into one path.
    const ws = s.ws, step = s.w * 0.08;
    let band = Math.round(ws[0] / step);
    c.lineWidth = ws[0];
    c.moveTo(p[0], p[1]);
    for (let i = 1; i < n; i++) {
      const b = Math.round(ws[i] / step);
      c.lineTo(p[2 * i], p[2 * i + 1]);
      if (b !== band) {
        c.stroke();
        band = b;
        c.lineWidth = ws[i];
        c.beginPath();
        c.moveTo(p[2 * i], p[2 * i + 1]);
      }
    }
    c.stroke();
    return;
  }
  c.moveTo(p[0], p[1]);
  for (let i = 1; i < n - 1; i++) {
    const x = p[2 * i], y = p[2 * i + 1];
    c.quadraticCurveTo(x, y, (x + p[2 * i + 2]) / 2, (y + p[2 * i + 3]) / 2);
  }
  c.lineTo(p[2 * n - 2], p[2 * n - 1]);
  c.stroke();
}

export function pushLaser(key, x, y, color) {
  let L = lasers.get(key);
  if (!L) { L = { color, pts: [] }; lasers.set(key, L); }
  L.pts.push([x, y, now()]);
  shared.dirty = true;
}
export function pruneLasers(t) {
  for (const [k, L] of lasers) {
    while (L.pts.length && t - L.pts[0][2] > LASER_MS) L.pts.shift();
    if (!L.pts.length) lasers.delete(k);
  }
}
export function drawLasers(c, t) {
  c.lineCap = 'round';
  for (const L of lasers.values()) {
    const P = L.pts;
    c.strokeStyle = c.fillStyle = L.color;
    for (let i = 1; i < P.length; i++) {
      const a = 1 - (t - P[i][2]) / LASER_MS;
      if (a <= 0) continue;
      c.globalAlpha = a;
      c.lineWidth = (6 * (0.4 + 0.6 * a)) / cam.z;
      c.beginPath(); c.moveTo(P[i - 1][0], P[i - 1][1]); c.lineTo(P[i][0], P[i][1]); c.stroke();
    }
    const h = P[P.length - 1];
    const a = 1 - (t - h[2]) / LASER_MS;
    if (a > 0) { c.globalAlpha = a; c.beginPath(); c.arc(h[0], h[1], 7 / cam.z, 0, Math.PI * 2); c.fill(); }
  }
  c.globalAlpha = 1;
}

// Where the reMarkable pen is hovering (seen by the teacher and the students).
export function drawPointer(c, pt) {
  if (!pt) return;
  const r = 7 / cam.z;
  c.fillStyle = 'rgba(49,59,136,.18)';
  c.strokeStyle = '#313b88';
  c.lineWidth = 2 / cam.z;
  c.beginPath(); c.arc(pt[0], pt[1], r, 0, Math.PI * 2); c.fill(); c.stroke();
  c.fillStyle = '#313b88';
  c.beginPath(); c.arc(pt[0], pt[1], 1.8 / cam.z, 0, Math.PI * 2); c.fill();
}

// The eraser's outline while erasing with a finger or the reMarkable, and while the reMarkable hovers.
// (A mouse shows it through drawHover instead.)
export function drawEraserRings(c) {
  const rings = [];
  if (shared.act && shared.act.kind === 'erase' && shared.act.last && !shared.hover) rings.push([shared.act.last[0], shared.act.last[1], ERASER_PX / cam.z]);
  if (rm.view) {
    const r = ERASER_PX * rmScale();
    if (rm.act && rm.act.kind === 'erase' && rm.act.last) rings.push([rm.act.last[0], rm.act.last[1], r]);
    else if (rm.hover && rmT.tool === 'eraser') rings.push([rm.hover[0], rm.hover[1], r]);
  }
  c.lineWidth = 1.5 / cam.z;
  for (const [x, y, r] of rings) {
    c.fillStyle = 'rgba(84,82,103,.08)';
    c.strokeStyle = '#545267';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); c.stroke();
  }
}

export function drawHover() {
  if (!shared.hover || shared.act && shared.act.kind !== 'erase') return;
  if (me.tool === 'eraser') {
    shared.ctx.strokeStyle = '#545267'; shared.ctx.lineWidth = 1.5;
    shared.ctx.beginPath(); shared.ctx.arc(shared.hover.x, shared.hover.y, ERASER_PX, 0, Math.PI * 2); shared.ctx.stroke();
  } else if (me.tool === 'laser' && !shared.act) {
    shared.ctx.fillStyle = role.host ? '#ff2d55' : myLaserColor();
    shared.ctx.beginPath(); shared.ctx.arc(shared.hover.x, shared.hover.y, 5, 0, Math.PI * 2); shared.ctx.fill();
  }
}

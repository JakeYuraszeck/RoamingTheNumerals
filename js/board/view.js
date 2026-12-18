// The camera, drawing the board, and the mini map
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { placed } from './strokes.js?v=50';
import { shared } from './shared.js?v=50';
import { MAX_Z, MIN_Z, PAGE_H, PAGE_W } from './settings.js?v=50';
import { $, clamp, now } from './helpers.js?v=50';
import { cam, curLayer, lasers, lyCount, page, paperOf, role } from './board-state.js?v=50';
import {
  clipSheet, drawBoard, drawEraserRings, drawHover, drawLasers, drawLayerCards, drawPaper, drawPointer, lyOpen,
  pruneLasers, toggleLayers,
} from './layers.js?v=50';
import { drawPtrs, flushOut } from './pointer.js?v=50';
import { drawPeerSel, selShare } from './selection.js?v=50';
import { drawSelection } from './clipboard.js?v=50';
import { placeText } from './text.js?v=50';
import { fillEdit, placeFill } from './fill-boxes.js?v=50';
import { placeTTCtl } from './times-tables.js?v=50';
import { cardMenu, placeCardMenu, placeCoverBtns } from './cards.js?v=50';
import { drawDraft, drawSnip, placeSkillMenu, skillPend } from './skill-check.js?v=50';
import { placeWgEdit, wgEdit } from './widgets.js?v=50';
import { drawWgPanel, wgCurCheck } from './widgets-panel.js?v=50';
import { placeToolbar } from './toolbar.js?v=50';
import { drawRmFrame, placeRmCursor, rm, rmFit } from './remarkable.js?v=50';
import { boxList, drawBoxes, drawReview, syncFollowers } from './students.js?v=50';
import { save } from './adding-files.js?v=50';
import { applyView, scheduleReport, student } from './student.js?v=50';

// ---------- camera ----------
export const toWorld = (sx, sy) => [sx / cam.z + cam.x, sy / cam.z + cam.y];
export function setCam(x, y, z) {
  // Pages are a fixed size: the middle of the screen always stays on the page.
  const hw = shared.W / 2 / z, hh = shared.H / 2 / z;
  x = clamp(x + hw, 0, PAGE_W) - hw;
  y = clamp(y + hh, 0, PAGE_H) - hh;
  cam.x = x; cam.y = y; cam.z = z;
  shared.dirty = true;
  onCamChange();
}
export function zoomAt(sx, sy, z) {
  z = clamp(z, MIN_Z, MAX_Z);
  const [wx, wy] = toWorld(sx, sy);
  setCam(wx - sx / z, wy - sy / z, z);
}
function onCamChange() {
  $('#zoom-reset').textContent = Math.round(cam.z * 100) + '%';
  if (role.host) { rmFit(); save(); syncFollowers(); } else scheduleReport();
}
export function resize() {
  const oldW = shared.W, oldH = shared.H;
  setFramed();
  shared.dpr = Math.min(window.devicePixelRatio || 1, 3);
  shared.W = shared.cv.clientWidth; shared.H = shared.cv.clientHeight;
  const cr = shared.cv.getBoundingClientRect();
  shared.cvL = cr.left + shared.cv.clientLeft; shared.cvT = cr.top + shared.cv.clientTop;
  shared.cv.width = Math.round(shared.W * shared.dpr); shared.cv.height = Math.round(shared.H * shared.dpr);
  // Turning a phone sideways (or resizing a window) keeps the same spot in the middle of the teacher's screen.
  // A student's keeps the same spot in the top-left corner.
  if (role.host && oldW && oldH && (oldW !== shared.W || oldH !== shared.H)) {
    cam.x += (oldW - shared.W) / 2 / cam.z;
    cam.y += (oldH - shared.H) / 2 / cam.z;
  }
  shared.dirty = true;
  // The student view's frame takes the new shape of the student's screen after their view has come: fit it again.
  if (role.preview && role.pvView && (oldW !== shared.W || oldH !== shared.H)) applyView(role.pvView);
  onCamChange();
  if ($('#toolbar')) placeToolbar();
}
// Students on a computer get the bars in a frame round the board, so nothing sits on top of the writing.
// Phones and tablets keep the whole screen for the board, with the bars floating over it.
export function setFramed() {
  const fine = role.preview && role.dev ? role.dev.fine : !!(window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches);
  const on = !role.host && fine && innerWidth >= 700 && innerHeight >= 420;
  document.body.classList.toggle('framed', on);
}
export const framed = () => document.body.classList.contains('framed');

// ---------- drawing ----------
export function frame() {
  requestAnimationFrame(frame);
  if (shared.act && shared.act.out && shared.act.out.length) flushOut(shared.act);
  if (rm.act && rm.act.out && rm.act.out.length) flushOut(rm.act);
  const t = now();
  if (lasers.size) { pruneLasers(t); shared.dirty = true; }
  if (shared.wgPanel && shared.wgPanelDirty) drawWgPanel();
  if (!shared.dirty) return;
  shared.dirty = false;
  placed();
  if (shared.wgPanel) wgCurCheck();
  onKraft = kraft();

  shared.ctx.setTransform(shared.dpr, 0, 0, shared.dpr, 0, 0);
  shared.ctx.fillStyle = onKraft ? KRAFT.desk : '#e9ebf2';
  shared.ctx.fillRect(0, 0, shared.W, shared.H);
  const px = -cam.x * cam.z, py = -cam.y * cam.z, pw = PAGE_W * cam.z, ph = PAGE_H * cam.z;
  shared.ctx.fillStyle = onKraft ? KRAFT.page : '#fff';
  shared.ctx.fillRect(px, py, pw, ph);
  shared.ctx.strokeStyle = onKraft ? KRAFT.edge : '#cfd3e3'; shared.ctx.lineWidth = 1;
  shared.ctx.strokeRect(Math.round(px) - 0.5, Math.round(py) - 0.5, Math.round(pw) + 1, Math.round(ph) + 1);
  shared.ctx.setTransform(shared.dpr * cam.z, 0, 0, shared.dpr * cam.z, -cam.x * cam.z * shared.dpr, -cam.y * cam.z * shared.dpr);
  const vr = [cam.x, cam.y, cam.x + shared.W / cam.z, cam.y + shared.H / cam.z];
  shared.ctx.save();
  clipSheet(shared.ctx);
  drawPaper(shared.ctx, paperOf(page.cur), vr, cam.z);
  drawBoard(shared.ctx, vr, true);
  shared.ctx.restore();
  drawReview(shared.ctx);
  drawPeerSel(shared.ctx);
  drawSelection(shared.ctx);
  selShare();
  drawDraft(shared.ctx);
  drawSnip(shared.ctx);
  drawLasers(shared.ctx, t);
  drawEraserRings(shared.ctx);
  if (role.host) placeRmCursor();
  else drawPointer(shared.ctx, t - student.cursorT < 4000 ? student.cursor : null);
  shared.ctx.setTransform(shared.dpr, 0, 0, shared.dpr, 0, 0);
  if (role.host) { drawRmFrame(); drawBoxes(); drawPtrs(); }
  drawHover();
  drawMinimap(t);
  if (lyOpen) drawLayerCards(t);
  if (skillPend) placeSkillMenu();
  if (cardMenu) placeCardMenu();
  if (role.host) { placeCoverBtns(); placeTTCtl(); }
  if (shared.textEdit) placeText();
  if (fillEdit) placeFill();
  if (wgEdit) placeWgEdit();
  onKraft = false;                     // pictures and PDFs made from the board stay on white paper
}
// Dark mode, on the teacher's own screen only: the page is brown paper (like Numberphile's), the ink keeps its
// colors, so black is still black and "the red one" is the same red the students see.
export const KRAFT = { page: '#cfab7c', desk: '#25221f', edge: '#5d4a33', line: [84, 56, 26] };
const kraft = () => !!role.host && document.documentElement.dataset.theme === 'dark';
export let onKraft = false;
addEventListener('rtn-theme', () => { mmT = -1e9; shared.dirty = true; });
// A paper line's color on the brown paper: the same line, in a darker brown, as strong as it was on white.
const kraftLines = new Map();
export function kraftLine(col) {
  let v = kraftLines.get(col);
  if (!v) {
    const m = /^#([0-9a-f]{6})$/i.exec(col), n = m ? parseInt(m[1], 16) : 0xa6b4d6;
    const lum = (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255;
    v = `rgba(${KRAFT.line.join(',')},${Math.min(0.75, 0.1 + (1 - lum) * 0.85).toFixed(2)})`;
    kraftLines.set(col, v);
  }
  return v;
}

// ---------- mini map (bottom right): the whole page and where you are on it ----------
let mm = null, mmx = null, mmInk = null, mmT = -1e9, mmTimer = null;
export function setupMinimap() {
  mm = $('#minimap');
  mmx = mm.getContext('2d');
  mmInk = document.createElement('canvas');
  mm.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
  mm.addEventListener('click', () => toggleLayers(true));
}
function drawMinimap(t) {
  if (!mm) return;
  const cw = Math.round(mm.clientWidth * shared.dpr), ch = Math.round(mm.clientHeight * shared.dpr);
  if (!cw || !ch) return;
  if (mm.width !== cw || mm.height !== ch) { mm.width = mmInk.width = cw; mm.height = mmInk.height = ch; mmT = -1e9; }
  const k = cw / PAGE_W;
  // Redrawing the writing is the slow part, so do it at most 4 times a second.
  if (t - mmT >= 250) { mmT = t; drawMapInk(k); }
  else if (!mmTimer) mmTimer = setTimeout(() => { mmTimer = null; shared.dirty = true; }, 260);
  const c = mmx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, cw, ch);
  c.drawImage(mmInk, 0, 0);
  c.setTransform(k, 0, 0, k, 0, 0);
  c.lineWidth = 1.5 * shared.dpr / k;
  if (role.host) {
    for (const st of boxList()) { const v = st.view; c.strokeStyle = st.color; c.strokeRect(v.x, v.y, v.w, v.h); }
    if (rm.view) { c.strokeStyle = 'rgba(49,59,136,.5)'; c.strokeRect(rm.view.x, rm.view.y, rm.view.w, rm.view.h); }
  }
  c.fillStyle = 'rgba(49,59,136,.1)';
  c.fillRect(cam.x, cam.y, shared.W / cam.z, shared.H / cam.z);
  c.strokeStyle = '#313b88';
  c.lineWidth = 2 * shared.dpr / k;
  c.strokeRect(cam.x, cam.y, shared.W / cam.z, shared.H / cam.z);
  if (role.host && lyCount() > 1) {
    c.setTransform(1, 0, 0, 1, 0, 0);
    const label = `Layer ${curLayer() + 1}`;
    c.font = `600 ${11 * shared.dpr}px system-ui, sans-serif`;
    c.fillStyle = 'rgba(49,59,136,.88)';
    c.fillRect(4 * shared.dpr, 4 * shared.dpr, c.measureText(label).width + 10 * shared.dpr, 17 * shared.dpr);
    c.fillStyle = '#fff'; c.textBaseline = 'middle';
    c.fillText(label, 9 * shared.dpr, 12.5 * shared.dpr);
  }
}
function drawMapInk(k) {
  const c = mmInk.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = onKraft ? KRAFT.page : '#fff';
  c.fillRect(0, 0, mmInk.width, mmInk.height);
  c.setTransform(k, 0, 0, k, 0, 0);
  c.save();
  clipSheet(c);
  c.globalAlpha = 0.8;
  drawPaper(c, paperOf(page.cur), [0, 0, PAGE_W, PAGE_H], k);
  c.globalAlpha = 1;
  drawBoard(c, null, false, 1.2 / k);
  c.restore();
}

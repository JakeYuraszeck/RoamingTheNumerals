// A browser tab shared live in a window on the board, and its panel
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './widgets-panel.js?v=50';
import { shared } from './shared.js?v=50';
import { PAGE_H, PAGE_W } from './settings.js?v=50';
import { $, $$, clamp, num, r2, randCode } from './helpers.js?v=50';
import { cam, curLayer, page, role } from './board-state.js?v=50';
import { imgsChanged } from './strokes.js?v=50';
import { clearSel } from './selection.js?v=50';
import {
  contentRect, drawBorder, dropEls, images, imgEl, imgNet, imgSnap, nextBorder, picked, r4, saveImages, stampLv,
} from './pictures.js?v=50';
import { pushUndo } from './pen-path.js?v=50';
import { startShape } from './skill-check.js?v=50';
import { closePops, setTool } from './toolbar.js?v=50';
import { toast } from './pages.js?v=50';
import { students } from './remarkable.js?v=50';
import { pvWins } from './host.js?v=50';
import { hostSendTo } from './connection.js?v=50';
import { visibleArea } from './students.js?v=50';

// ---------- a browser tab, shared live in a window on the board ----------
// The teacher shares a tab (any site, signed in or not) and picks, in the Shared tab panel, the part of it the
// students see. Every 2 seconds, if that part has changed, a sharp picture of it goes to everyone and shows in the
// window; writing on the window stays put. When the sharing stops, the last picture stays, like any picture.
// im.live = { on, cw, ch (the size of the part shown, in the tab's pixels), crop: { x, y, w, h } (parts of the tab) }.
// The newest picture is kept apart from im.srcs (which is saved): it goes into im.srcs every few minutes, and when
// the sharing stops, so a lesson's worth of pictures doesn't pile up in the canvas's folder.
const LIVE_MS = 2000, LIVE_KEEP_MS = 5 * 60000, LIVE_MAX = 1920;
export const pageSrc = im => (im.live ? 'live:' + im.id : im.wg ? 'wg:' + im.id : im.srcs[im.cur]);
export const liveFrames = new Map();      // window id -> { src, el }: the newest picture (everyone)
export const liveMsgs = new Map();        // window id -> the message that sent it, for students who join later (teacher)
export const liveShares = new Map();      // window id -> the sharing behind it (teacher)
let liveCur = null;                // the window the Shared tab panel shows
const liveOpened = new Set();      // ended windows whose link was just opened again, waiting for the tab to be picked
export function cleanLive(o) {
  if (!o || typeof o !== 'object') return null;
  const c = o.crop && typeof o.crop === 'object' ? o.crop : {};
  const x = clamp(num(c.x), 0, 0.98), y = clamp(num(c.y), 0, 0.98);
  return { on: !!o.on, cw: clamp(Math.round(num(o.cw, 1280)), 1, 20000), ch: clamp(Math.round(num(o.ch, 800)), 1, 20000),
    crop: { x: r4(x), y: r4(y), w: r4(clamp(num(c.w, 1), 0.02, 1 - x)), h: r4(clamp(num(c.h, 1), 0.02, 1 - y)) },
    url: cleanUrl(o.url), ...(o.blank ? { blank: true } : {}) };
}
const cleanUrl = u => (typeof u === 'string' && /^https?:\/\/\S+$/i.test(u.trim()) ? u.trim().slice(0, 2000) : undefined);
// What students get of a window: everything but the link the teacher keeps for opening the tab again.
export const forStudents = im => (im.live && im.live.url ? { ...im, live: { ...im.live, url: undefined } } : im);
// The picture to show: the newest one, or (after a reload) the one kept with the canvas.
export function liveEl(im) {
  const f = liveFrames.get(im.id);
  if (f && f.el.complete && f.el.naturalWidth) return f.el;
  if (!im.srcs.length) return null;
  const e = imgEl(im, 0);
  return e.complete && e.naturalWidth ? e : null;
}
export function setLiveFrame(id, src) {
  const old = liveFrames.get(id), e = new Image();
  liveFrames.set(id, { src, el: old ? old.el : e });
  // The old picture stays until the new one is ready, so the window never blinks.
  e.onload = () => { const f = liveFrames.get(id); if (f && f.src === src) { f.el = e; shared.dirty = true; } };
  e.src = src;
}
export function drawLive(c, im) {
  const e = liveEl(im);
  c.save();
  c.beginPath(); c.rect(im.x, im.y, im.w, im.h); c.clip();
  if (e) { c.fillStyle = '#fff'; c.fillRect(im.x, im.y, im.w, im.h); const r = contentRect(im); c.drawImage(e, r.x, r.y, r.w, r.h); }
  else {
    c.fillStyle = '#f4f5fa'; c.fillRect(im.x, im.y, im.w, im.h);
    const fs = clamp(im.w / 26, 10, 34);
    c.fillStyle = '#545267'; c.font = `600 ${fs}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
    const say = im.live.blank ? (role.host ? 'Size this window, then click it and press Share a tab' : 'A shared tab will show here')
      : im.live.on ? 'Shared tab: the first picture is on its way…' : 'Shared tab (the sharing has ended)';
    c.fillText(say, im.x + im.w / 2, im.y + im.h / 2, im.w - 20);
  }
  c.restore();
  drawBorder(c, im);
  if (im.live.on && c === shared.ctx) {
    // A small red LIVE tag in the corner, so everyone knows it's updating.
    const z = cam.z, fs = 10.5 / z, pad = 6 / z, r = 3.5 / z;
    c.save();
    c.font = `800 ${fs}px system-ui, sans-serif`;
    const tw = c.measureText('LIVE').width, w = pad * 2 + r * 2 + 4 / z + tw, h = fs + pad * 1.2;
    const x = im.x + 6 / z, y = im.y + 6 / z;
    c.globalAlpha = 0.92;
    c.fillStyle = '#d62839';
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, w, h, h / 2); else c.rect(x, y, w, h);
    c.fill();
    c.globalAlpha = 1;
    c.fillStyle = '#fff';
    c.beginPath(); c.arc(x + pad + r, y + h / 2, r, 0, Math.PI * 2); c.fill();
    c.textAlign = 'left'; c.textBaseline = 'middle';
    c.fillText('LIVE', x + pad + r * 2 + 4 / z, y + h / 2 + 0.5 / z);
    c.restore();
  }
}

// Share a tab: Chrome asks which one, and a window for it goes on the board. Sharing again into a window whose
// sharing ended (again = its id) keeps the window where it was, its size, the part of the tab it showed, and the
// writing on it; its last picture shows until the first new one comes.
async function liveStart(again) {
  closePops();
  if (!role.host) return;
  const re = typeof again === 'string' ? images.get(again) : null;
  if (re && liveShares.has(re.id)) return;
  const wasBlank = !!(re && re.live && re.live.blank);
  const md = navigator.mediaDevices;
  if (!md || !md.getDisplayMedia) { toast('Sharing a tab needs Chrome or Edge on a computer.', 5000); return; }
  let ctl = null;
  try { ctl = window.CaptureController ? new CaptureController() : null; } catch { ctl = null; }
  let stream;
  try {
    stream = await md.getDisplayMedia({ video: { displaySurface: 'browser', frameRate: { ideal: 5, max: 15 } }, audio: false,
      selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'exclude', ...(ctl ? { controller: ctl } : {}) });
  } catch { return; }                  // turned down
  // Stay here (rather than jumping to the shared tab), so the part to show can be chosen first.
  try { if (ctl && ctl.setFocusBehavior) ctl.setFocusBehavior('no-focus-change'); } catch { /* fine */ }
  const track = stream.getVideoTracks()[0];
  if (!track) return;
  try { track.contentHint = 'text'; } catch { /* fine */ }
  const set = track.getSettings ? track.getSettings() : {};
  const cw = Math.round(set.width || 1280), ch = Math.round(set.height || 800);
  let im;
  if (re && images.get(re.id) === re && re.live) {
    im = re;
    if (im.live.blank) {
      // The whole width of the tab, from the top, as tall as the window's shape allows (or the whole height, narrower).
      const a = (im.h / im.w) * (cw / ch);
      const crop = a <= 1 ? { x: 0, y: 0, w: 1, h: r4(Math.max(0.02, a)) } : { x: 0, y: 0, w: r4(Math.max(0.02, 1 / a)), h: 1 };
      const { blank, ...rest } = im.live;
      im.live = { ...rest, on: true, cw: Math.round(cw * crop.w), ch: Math.round(ch * crop.h), crop };
    } else im.live = { ...im.live, on: true };
    imgNet.put(im);
    saveImages();
    imgsChanged();
  } else {
    const w = Math.min(900, PAGE_W), h = r2(w * ch / cw);
    const cx = cam.x + visibleArea().w / 2 / cam.z, cy = cam.y + shared.H / 2 / cam.z;
    im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined, x: r2(clamp(cx - w / 2, 0, PAGE_W - w)), y: r2(clamp(cy - h / 2, 0, Math.max(0, PAGE_H - h))), w, h,
      srcs: [], cur: 0, view: null, live: { on: true, cw, ch, crop: { x: 0, y: 0, w: 1, h: 1 } }, bc: nextBorder() };
    stampLv(im);
    images.set(im.id, im);
    imgNet.put(im);
    pushUndo({ type: 'imgs', before: [{ id: im.id, im: null }], after: [imgSnap(im.id)] });
    saveImages();
    imgsChanged();
  }
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.srcObject = stream;
  video.play().catch(() => {});
  const sh = { stream, track, video, label: track.label || 'Shared tab', frame: null, reader: null, t: 0, kept: Date.now(), busy: false, sig: null, cropKey: '', src: '' };
  liveShares.set(im.id, sh);
  // The newest frame of the tab, read straight from the sharing: this keeps coming while the teacher is on the
  // shared tab and this one is in the background.
  if (window.MediaStreamTrackProcessor) {
    try {
      const proc = new MediaStreamTrackProcessor({ track: track.clone() });
      sh.reader = proc.readable.getReader();
      (async () => {
        for (;;) {
          let r;
          try { r = await sh.reader.read(); } catch { break; }
          if (r.done) break;
          if (liveShares.get(im.id) !== sh) { r.value.close(); break; }
          if (sh.frame) sh.frame.close();
          sh.frame = r.value;
        }
      })();
    } catch { sh.reader = null; }
  }
  track.addEventListener('ended', () => liveEnd(im.id));
  sh.timer = setInterval(() => liveTick(im.id), 500);
  liveOpened.delete(im.id);
  openLivePanel(im.id);
  toast(re && wasBlank ? 'Sharing that tab in your window. Drag the box in the Shared tab panel to choose what your students see.'
    : re ? 'Sharing again, in the same window, with the same part showing. Drag the box in the Shared tab panel to change it.'
    : 'Sharing that tab. Drag the box in the Shared tab panel to choose what your students see.', 6000);
}
// Share a browser tab, step one: a blank window in the middle of the view, picked with the window tool so its
// corners can size it. Step two is clicking it and pressing Share a tab in its bar (Chrome asks which tab then).
function liveBlank() {
  closePops();
  if (!role.host) return;
  const va = visibleArea();
  const w = r2(Math.min(PAGE_W, va.w * 0.6)), h = r2(w * 0.6);          // its size at 100% zoom
  const cx = cam.x + (va.x + va.w / 2) / cam.z, cy = cam.y + shared.H / 2 / cam.z;
  const im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined,
    x: r2(clamp(cx - w / 2, 0, PAGE_W - w)), y: r2(clamp(cy - h / 2, 0, Math.max(0, PAGE_H - h))), w, h,
    srcs: [], cur: 0, view: null, live: { on: false, blank: true, cw: 1000, ch: 600, crop: { x: 0, y: 0, w: 1, h: 1 } }, bc: nextBorder() };
  stampLv(im);
  images.set(im.id, im);
  imgNet.put(im);
  pushUndo({ type: 'imgs', before: [{ id: im.id, im: null }], after: [imgSnap(im.id)] });
  saveImages();
  imgsChanged();
  setTool('win');
  clearSel();
  shared.imgSel = im.id;
  shared.dirty = true;
  toast('Drag a corner to size the window. Then click it and press Share a tab.', 6000);
}
// Every 2 seconds: a picture of the chosen part, sent only if something in it changed.
function liveTick(id) {
  const sh = liveShares.get(id), im = images.get(id);
  if (!sh || !im || !im.live) return;
  liveCatchUp(id);
  if (sh.busy || Date.now() - sh.t < LIVE_MS) return;
  const f = sh.frame, v = sh.video;
  const src = f || v, vw = f ? f.displayWidth : v.videoWidth, vh = f ? f.displayHeight : v.videoHeight;
  if (!vw || !vh) return;
  const cr = im.live.crop, sx = cr.x * vw, sy = cr.y * vh, sw = Math.max(1, cr.w * vw), shh = Math.max(1, cr.h * vh);
  // The window on the board takes the shape of the part shown.
  const cw = Math.round(sw), ch = Math.round(shh);
  if (cw !== im.live.cw || ch !== im.live.ch) {
    im.live = { ...im.live, cw, ch };
    im.h = r2(im.w * ch / cw);
    imgNet.geom(im); saveImages(); imgsChanged();
    if (liveCur === id) layoutLivePanel();
  }
  const k = Math.min(1, LIVE_MAX / Math.max(sw, shh));
  const c = sh.cv || (sh.cv = document.createElement('canvas'));
  c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(shh * k));
  const x = c.getContext('2d');
  try { x.drawImage(src, sx, sy, sw, shh, 0, 0, c.width, c.height); } catch { return; }
  // Anything changed? A small gray copy is compared with the last one sent.
  const t = sh.tiny || (sh.tiny = document.createElement('canvas'));
  t.width = 192; t.height = Math.max(8, Math.round(192 * c.height / c.width));
  const tx = t.getContext('2d', { willReadFrequently: true });
  tx.drawImage(c, 0, 0, t.width, t.height);
  const d = tx.getImageData(0, 0, t.width, t.height).data, g = new Uint8Array(d.length / 4);
  for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10;
  const key = [cr.x, cr.y, cr.w, cr.h, c.width, c.height].join();
  let changed = !sh.sig || sh.sig.length !== g.length || key !== sh.cropKey;
  if (!changed) for (let i = 0; i < g.length; i++) if (Math.abs(g[i] - sh.sig[i]) > 6) { changed = true; break; }
  sh.t = Date.now();
  if (!changed) { liveKeep(id); return; }
  sh.sig = g; sh.cropKey = key;
  sh.busy = true;
  c.toBlob(b => {
    if (!b) { sh.busy = false; return; }
    const r = new FileReader();
    r.onload = () => { sh.busy = false; if (liveShares.get(id) === sh && typeof r.result === 'string') liveSend(id, r.result); };
    r.onerror = () => { sh.busy = false; };
    r.readAsDataURL(b);
  }, 'image/webp', 0.92);
}
function liveWait(st) {
  const c = st.conn;
  return c ? ((c.dataChannel && c.dataChannel.bufferedAmount) || 0) + (c.bufferSize || 0) * 16000 : Infinity;
}
function liveSend(id, src) {
  const sh = liveShares.get(id), im = images.get(id);
  if (!sh || !im) return;
  sh.src = src;
  setLiveFrame(id, src);
  const msg = { t: 'lvf', id, src };
  liveMsgs.set(id, msg);
  // A student whose line is still busy with the last one gets this one a little later (or a newer one).
  for (const st of [...students.values(), ...pvWins.values()]) {
    if (!st.admitted || !st.conn || !st.conn.open) continue;
    st.lvOwe = st.lvOwe || new Set();
    if (liveWait(st) < 600000) { st.lvOwe.delete(id); hostSendTo(st, msg); } else st.lvOwe.add(id);
  }
  liveKeep(id);
}
function liveCatchUp(id) {
  const msg = liveMsgs.get(id);
  if (!msg) return;
  for (const st of [...students.values(), ...pvWins.values()]) {
    if (!st.lvOwe || !st.lvOwe.has(id) || !st.conn || !st.conn.open) continue;
    if (liveWait(st) < 600000) { st.lvOwe.delete(id); hostSendTo(st, msg); }
  }
}
// Every few minutes the newest picture is kept with the canvas, so a reload doesn't lose it.
function liveKeep(id, now_) {
  const sh = liveShares.get(id), im = images.get(id);
  if (!sh || !im || !sh.src || (!now_ && Date.now() - sh.kept < LIVE_KEEP_MS) || im.srcs[0] === sh.src) return;
  sh.kept = Date.now();
  im.srcs = [sh.src];
  dropEls(id);
  saveImages();
}
// The sharing stopped (Stop sharing, Chrome's own bar, the window deleted, or leaving the board): the last picture stays.
export function liveEnd(id, quiet) {
  const sh = liveShares.get(id);
  if (!sh) return;
  liveShares.delete(id);
  clearInterval(sh.timer);
  try { if (sh.reader) sh.reader.cancel(); } catch { /* fine */ }
  if (sh.frame) { try { sh.frame.close(); } catch { /* fine */ } sh.frame = null; }
  for (const t of sh.stream.getTracks()) t.stop();
  const im = images.get(id);
  if (im && im.live) {
    if (sh.src) { im.srcs = [sh.src]; dropEls(id); }
    im.live = { ...im.live, on: false };
    imgNet.put(im);
    saveImages();
    imgsChanged();
    if (!quiet) toast('Stopped sharing that tab. Its last picture stays; Share again picks up where it left off.', 5000);
  }
  if (liveCur === id) refreshLivePanel();
}

// ---------- the Shared tab panel: the whole tab, and a box for the part students see ----------
// It sits over the other windows on the right, as wide as it needs to be to show the tab in its true shape.
export function openLivePanel(id) {
  liveCur = id;
  $('#live-panel').hidden = false;
  refreshLivePanel();
}
function closeLivePanel() { $('#live-panel').hidden = true; const v = $('#lp-video'); v.pause(); v.srcObject = null; }
export function refreshLivePanel() {
  const p = $('#live-panel');
  if (p.hidden) return;
  const im = liveCur && images.get(liveCur), sh = im && liveShares.get(im.id), v = $('#lp-video'), still = $('#lp-still');
  if (!im || !im.live) { closeLivePanel(); return; }
  $('#lp-name').textContent = sh ? sh.label : 'The sharing has ended';
  $('#lp-name').title = sh ? sh.label : '';
  if (sh) {
    if (v.srcObject !== sh.stream) { v.srcObject = sh.stream; v.play().catch(() => {}); }
    v.hidden = false; still.hidden = true;
  } else {
    v.pause(); v.srcObject = null; v.hidden = true;
    // The last picture is only the part that showed: it sits where that part was in the tab.
    const e = liveEl(im), c = im.live.crop;
    still.hidden = !e; if (e) still.src = e.src;
    Object.assign(still.style, { position: 'absolute', left: c.x * 100 + '%', top: c.y * 100 + '%', width: c.w * 100 + '%', height: c.h * 100 + '%' });
  }
  if (sh) still.removeAttribute('style');
  // Ended: the part that showed stays marked, for sharing again.
  $('#lp-crop').hidden = false;
  $('#lp-crop').classList.toggle('ended', !sh);
  $('#lp-whole').hidden = !sh;
  $('#lp-stop').hidden = !sh;
  const url = im.live.url, opened = liveOpened.has(im.id);
  let host = '';
  try { host = url ? new URL(url).host : ''; } catch { host = ''; }
  $('#lp-again').hidden = !!sh;
  // Always there: it opens the tab's page, or says there is no link to open.
  const op = $('#lp-open');
  op.hidden = false;
  op.disabled = !url;
  op.textContent = url ? 'Open the page' : 'There is no link';
  op.title = url ? url : 'Paste the tab\u2019s link below, and this opens it';
  if (document.activeElement !== $('#lp-url')) $('#lp-url').value = url || '';
  $('#lp-note').textContent = sh
    ? 'Drag the box to choose what your students see; drag its edges or corners to change its size. They get a fresh picture every 2 seconds when it changes.'
    : opened ? `${host || 'The page'} is open in a new tab. Press Share a tab and pick it in the list: it goes back in this window, with the same part showing.`
      : url ? `Open the page opens ${host} in a new tab. Then press Share a tab and pick it: it goes back in this window, with the same part showing.`
        : 'Share a tab: pick the tab in the list, and it goes back in this window with the same part showing. Put the tab’s link below for an Open the page button.';
  layoutLivePanel();
}
// The panel's size: the tab in its true shape, as big as fits.
function layoutLivePanel() {
  const p = $('#live-panel');
  if (p.hidden) return;
  const im = liveCur && images.get(liveCur), sh = im && liveShares.get(im.id);
  if (!im) return;
  const vw = (sh && (sh.video.videoWidth || (sh.frame && sh.frame.displayWidth))) || (im.live.cw / im.live.crop.w) || 1280;
  const vh = (sh && (sh.video.videoHeight || (sh.frame && sh.frame.displayHeight))) || (im.live.ch / im.live.crop.h) || 800;
  const top = p.getBoundingClientRect().top, maxW = Math.min(1100, innerWidth - 24 - 32), maxH = innerHeight - top - 12 - 185;   // room under the tab for the note, the buttons and the link
  let w = maxW, h = w * vh / vw;
  if (h > maxH) { h = Math.max(120, maxH); w = h * vw / vh; }
  const stage = $('#lp-stage');
  stage.style.width = Math.round(w) + 'px'; stage.style.height = Math.round(h) + 'px';
  placeLiveCrop();
}
function placeLiveCrop() {
  const im = liveCur && images.get(liveCur);
  if (!im || !im.live) return;
  const c = im.live.crop, box = $('#lp-crop');
  Object.assign(box.style, { left: c.x * 100 + '%', top: c.y * 100 + '%', width: c.w * 100 + '%', height: c.h * 100 + '%' });
}
// Dragging the box (to move it) or one of its handles (to change its size).
function liveCropDrag(e) {
  const im = liveCur && images.get(liveCur), sh = im && liveShares.get(im.id);
  if (!im || !sh) return;
  e.preventDefault();
  const stage = $('#lp-stage').getBoundingClientRect(), h = e.target.dataset.h || 'move', c0 = { ...im.live.crop };
  const sx = e.clientX, sy = e.clientY, MIN = 0.04;
  const box = $('#lp-crop');
  try { box.setPointerCapture(e.pointerId); } catch { /* fine */ }
  const move = ev => {
    const dx = (ev.clientX - sx) / stage.width, dy = (ev.clientY - sy) / stage.height;
    let { x, y, w, h: hh } = c0;
    if (h === 'move') { x = clamp(x + dx, 0, 1 - w); y = clamp(y + dy, 0, 1 - hh); }
    else {
      if (h.includes('w')) { const nx = clamp(x + dx, 0, x + w - MIN); w += x - nx; x = nx; }
      if (h.includes('e')) w = clamp(w + dx, MIN, 1 - x);
      if (h.includes('n')) { const ny = clamp(y + dy, 0, y + hh - MIN); hh += y - ny; y = ny; }
      if (h.includes('s')) hh = clamp(hh + dy, MIN, 1 - y);
    }
    im.live = { ...im.live, crop: { x: r4(x), y: r4(y), w: r4(w), h: r4(hh) } };
    placeLiveCrop();
  };
  const up = () => {
    box.removeEventListener('pointermove', move);
    box.removeEventListener('pointerup', up);
    box.removeEventListener('pointercancel', up);
    sh.t = 0;                          // show the new part straight away
    liveTick(im.id);
    saveImages();
  };
  box.addEventListener('pointermove', move);
  box.addEventListener('pointerup', up);
  box.addEventListener('pointercancel', up);
}
export function buildLivePanel() {
  for (const b of $$('#tools-pop [data-shape]')) b.addEventListener('click', () => { closePops(); startShape(b.dataset.shape); });
  $('#live-btn').addEventListener('click', liveBlank);
  // Two buttons, because a browser lets a page do only one of these per click: open the page, then share its tab.
  $('#lp-open').addEventListener('click', () => {
    const im = liveCur && images.get(liveCur);
    if (!im || !im.live || !im.live.url) return;
    window.open(im.live.url, '_blank');
    liveOpened.add(im.id);
    refreshLivePanel();
  });
  $('#lp-again').addEventListener('click', () => {
    const im = liveCur && images.get(liveCur);
    if (!im || !im.live || liveShares.has(im.id)) return;
    liveStart(im.id);
  });
  $('#lp-url').addEventListener('change', () => {
    const im = liveCur && images.get(liveCur);
    if (!im || !im.live) return;
    const raw = $('#lp-url').value.trim(), url = cleanUrl(/^[\w-]+(\.[\w-]+)+/.test(raw) && !/^https?:/i.test(raw) ? 'https://' + raw : raw);
    if (raw && !url) { toast('That doesn\u2019t look like a link. Copy it from the tab\u2019s address bar.', 4000); return; }
    im.live = { ...im.live, url };
    liveOpened.delete(im.id);
    saveImages();
    refreshLivePanel();
  });
  $('#lp-close').addEventListener('click', closeLivePanel);
  $('#lp-stop').addEventListener('click', () => { if (liveCur) liveEnd(liveCur); });
  $('#lp-whole').addEventListener('click', () => {
    const im = liveCur && images.get(liveCur), sh = im && liveShares.get(im.id);
    if (!im || !sh) return;
    im.live = { ...im.live, crop: { x: 0, y: 0, w: 1, h: 1 } };
    placeLiveCrop();
    sh.t = 0; liveTick(im.id); saveImages();
  });
  $('#lp-crop').addEventListener('pointerdown', liveCropDrag);
  $('#lp-video').addEventListener('loadedmetadata', layoutLivePanel);
  $('#lp-video').addEventListener('resize', layoutLivePanel);
  addEventListener('resize', layoutLivePanel);
  $('#pic-live').addEventListener('click', () => {
    const im = picked();
    if (!im || !im.live) return;
    if (im.live.blank) liveStart(im.id);            // Chrome asks which tab (this click lets it)
    else openLivePanel(im.id);
  });
}

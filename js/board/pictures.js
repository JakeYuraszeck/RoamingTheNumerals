// Pictures and PDF pages on the board (the teacher adds them; everyone sees them)
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './clipboard.js?v=51';
import { shared } from './shared.js?v=51';
import { MAX_PICTURE_PAGES } from './settings.js?v=51';
import { $, clamp, num, r2, randCode, store } from './helpers.js?v=51';
import { cam, cleanLy, evX, evY, MAX_PAGES, onLayer, page, role } from './board-state.js?v=51';
import { imgsChanged, lvKc } from './strokes.js?v=51';
import { toWorld } from './view.js?v=51';
import { clearSel, sel } from './selection.js?v=51';
import { pushUndo, updateCursor } from './pen-path.js?v=51';
import { lvAt } from './cards.js?v=51';
import { drawWidget, wgClose, wgEdit, WGG } from './widgets.js?v=51';
import { wgNotify } from './widgets-panel.js?v=51';
import {
  cleanLive, drawLive, forStudents, liveEnd, liveShares, openLivePanel, refreshLivePanel,
} from './shared-tab.js?v=51';
import { closePops } from './toolbar.js?v=51';
import { toast } from './pages.js?v=51';
import { students } from './remarkable.js?v=51';
import { pvWins } from './host.js?v=51';
import { hostBroadcast } from './connection.js?v=51';
import { sendImgs } from './students.js?v=51';
import { pdfFiles, save } from './adding-files.js?v=51';

// ---------- pictures and PDF pages (the teacher adds them; everyone sees them) ----------
// A picture is a window on the board (x, y, w, h). It can hold several pages (a PDF, or photos stacked together)
// and shows one at a time. Its view says where the page sits behind the window, so the teacher can crop to part of
// a page, and zoom and scroll inside it: { x, y, s } in window widths (the page's top-left corner and its width).
// With no view, each page fits inside the window.
export const images = new Map();          // id -> { id, by, pg, x, y, w, h, srcs, cur, view }
export const imgEls = new Map();          // 'id#page' -> loaded <img>
shared.imgSel = null;                 // the picture the teacher has selected
export let imgCrop = null, cropStart = null;   // the picture whose window the teacher is choosing, and how it was before
export const SRC_RE = /^data:image\/(png|jpeg|webp);base64,/;
export const r4 = v => Math.round(v * 1e4) / 1e4;
export const cleanView = v => (v && typeof v === 'object'
  ? { x: clamp(num(v.x), -1e3, 1e3), y: clamp(num(v.y), -1e3, 1e3), s: clamp(num(v.s, 1), 0.01, 100) } : null);
const sameSrcs = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
export function mkImage(o) {
  if (!o) return null;
  if (o.wg) {
    const wg = window.RTNWidgets && window.RTNWidgets.clean(o.wg);
    return wg && { id: String(o.id), by: 'T', pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1), x: num(o.x), y: num(o.y),
      w: clamp(num(o.w, 600), 40, 1e5), h: clamp(num(o.h, 400), 40, 1e5), srcs: [], cur: 0, view: null, wg,
      bc: typeof o.bc === 'string' && /^#[0-9a-f]{6}$/i.test(o.bc) ? o.bc : undefined, ly: o.ly ? cleanLy(o.ly) : undefined, ...lvKc(o),
      ...(o.dr ? { dr: 1 } : {}) };     // dr: the student writes on it (set by the teacher), not uses it
  }
  if (o.live) {
    const live = cleanLive(o.live);
    const srcs = (Array.isArray(o.srcs) ? o.srcs : []).filter(v => typeof v === 'string' && SRC_RE.test(v)).slice(0, 1);
    return live && { id: String(o.id), by: 'T', pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1), x: num(o.x), y: num(o.y),
      w: clamp(num(o.w, 100), 2, 1e5), h: clamp(num(o.h, 100), 2, 1e5), srcs, cur: 0, view: null, live,
      bc: typeof o.bc === 'string' && /^#[0-9a-f]{6}$/i.test(o.bc) ? o.bc : undefined, ly: o.ly ? cleanLy(o.ly) : undefined, ...lvKc(o) };
  }
  if (o.web) return null;            // the old web page windows are gone
  const srcs = (Array.isArray(o.srcs) ? o.srcs : [o.src]).filter(v => typeof v === 'string' && SRC_RE.test(v)).slice(0, MAX_PICTURE_PAGES);
  if (!srcs.length) return null;
  return {
    id: String(o.id), by: 'T', pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1),
    x: num(o.x), y: num(o.y), w: clamp(num(o.w, 100), 2, 1e5), h: clamp(num(o.h, 100), 2, 1e5),
    srcs, cur: clamp(Math.round(num(o.cur)), 0, srcs.length - 1), view: cleanView(o.view), toc: cleanToc(o.toc, srcs.length),
    pdf: cleanPdf(o.pdf, srcs.length), bc: typeof o.bc === 'string' && /^#[0-9a-f]{6}$/i.test(o.bc) ? o.bc : undefined,
    ly: o.ly ? cleanLy(o.ly) : undefined,
    ...lvKc(o),
    ...(o.nb ? { nb: 1 } : {}),       // no border: words and math from a question, written on the board as it were
    // The file each page came from (the teacher page's ref), so deleting a file can take its pages off the board.
    refs: Array.isArray(o.refs) && o.refs.length === srcs.length && o.refs.some(r => typeof r === 'string') ? o.refs.map(r => (typeof r === 'string' ? r.slice(0, 400) : null)) : undefined,
  };
}
// A picture made from one PDF remembers it: which file (ref, for the teacher page to find it again),
// how many pages the PDF has, and which of them (counted from 0) are in the picture, in order.
function cleanPdf(d, n) {
  if (!d || typeof d !== 'object' || !Array.isArray(d.pages) || d.pages.length !== n) return undefined;
  const total = clamp(Math.round(num(d.total, 1)), 1, 1e5);
  return { ref: typeof d.ref === 'string' ? d.ref.slice(0, 400) : null, name: String(d.name || '').slice(0, 200), total,
    pages: d.pages.map(v => clamp(Math.round(num(v)), 0, total - 1)) };
}
// A PDF's chapters: title, page (counted from 0 within the picture) and how deep it sits in the outline.
export function cleanToc(t, n) {
  if (!Array.isArray(t)) return undefined;
  const out = t.filter(c => c && typeof c.t === 'string').slice(0, 400)
    .map(c => ({ t: c.t.slice(0, 140), p: clamp(Math.round(num(c.p)), 0, n - 1), d: clamp(Math.round(num(c.d)), 0, 5) }));
  return out.length ? out : undefined;
}
export function imgEl(im, i = im.cur) {
  const key = im.id + '#' + i, src = im.srcs[i];
  let e = imgEls.get(key);
  if (!e || e._src !== src) {
    e = new Image();
    e._src = src;
    e.onload = () => imgsChanged();       // its shape is known now, so writing on it may sit differently
    e.src = src;
    imgEls.set(key, e);
  }
  return e;
}
// A thin border in one of the brand's colors, a different one for each picture and web window.
export function drawBorder(c, im) {
  if (im.nb && !(c === shared.ctx && shared.imgSel === im.id)) return;
  const bw = c === shared.ctx ? 2.5 / cam.z : 3;
  c.save();
  c.globalAlpha = 0.6;
  c.strokeStyle = borderOf(im);
  c.lineWidth = bw;
  c.strokeRect(im.x + bw / 2, im.y + bw / 2, im.w - bw, im.h - bw);
  c.restore();
}
// The brand's colors, for picture borders.
const BORDERS = ['#313b88', '#980453', '#bd1a27', '#505fb8', '#d20875', '#68545f', '#7f0e17', '#8f7483'];
let borderN = -1;
export function borderOf(im) {
  if (BORDERS.includes(im.bc)) return im.bc;
  let h = 0;
  for (let i = 0; i < im.id.length; i++) h = (h * 31 + im.id.charCodeAt(i)) | 0;
  return BORDERS[Math.abs(h) % BORDERS.length];
}
// The next color along, so pictures added one after another never share one.
export function nextBorder() {
  if (borderN < 0) {
    const last = [...images.values()].pop();
    borderN = last ? BORDERS.indexOf(borderOf(last)) : -1;
  }
  borderN = (borderN + 1) % BORDERS.length;
  return BORDERS[borderN];
}
export function dropEls(id) { for (const k of [...imgEls.keys()]) if (k.startsWith(id + '#')) imgEls.delete(k); }
// Where the picture's current page sits on the board (it may reach past the window, which hides the rest).
export function contentRect(im) {
  if (im.wg) return { x: im.x, y: im.y, w: 1000 * im.wg.k, h: im.h };
  const e = im.live ? null : imgEl(im), a = im.live ? im.live.ch / im.live.cw : e.naturalWidth ? e.naturalHeight / e.naturalWidth : im.h / im.w;
  if (!im.view) {
    const w = Math.min(im.w, im.h / a), h = w * a;
    return { x: im.x + (im.w - w) / 2, y: im.y + (im.h - h) / 2, w, h };
  }
  const v = im.view;
  return { x: im.x + v.x * im.w, y: im.y + v.y * im.w, w: v.s * im.w, h: v.s * im.w * a };
}
// Put the page at cr, like a scroll view: a page bigger than the window always covers it, a smaller one stays inside.
function setContent(im, cr) {
  const fit = (p, len, a0, alen) => (len >= alen ? clamp(p, a0 + alen - len, a0) : clamp(p, a0, a0 + alen - len));
  const x = fit(cr.x, cr.w, im.x, im.w), y = fit(cr.y, cr.h, im.y, im.h);
  im.view = { x: r4((x - im.x) / im.w), y: r4((y - im.y) / im.w), s: r4(cr.w / im.w) };
}
export function drawImage(c, im) {
  if (im.live) { drawLive(c, im); return; }
  if (im.wg) { drawWidget(c, im); return; }
  const e = imgEl(im);
  c.save();
  c.beginPath(); c.rect(im.x, im.y, im.w, im.h); c.clip();
  if (e.complete && e.naturalWidth) { const r = contentRect(im); c.drawImage(e, r.x, r.y, r.w, r.h); }
  else { c.fillStyle = '#f1f2f7'; c.fillRect(im.x, im.y, im.w, im.h); }
  c.restore();
  drawBorder(c, im);
}
// Scroll bars along the right and bottom of a picture whose page is bigger than its window (while cropping).
export function scrollBars(im) {
  const cr = contentRect(im), z = cam.z, t = 10 / z, m = 3 / z, out = {};
  if (cr.w > im.w + 0.5) {
    const L = im.w - 2 * m - t, tl = Math.min(L, Math.max(24 / z, L * im.w / cr.w)), f = (im.x - cr.x) / (cr.w - im.w);
    out.h = { track: [im.x + m, im.y + im.h - m - t, L, t], thumb: [im.x + m + (L - tl) * f, im.y + im.h - m - t, tl, t], k: (cr.w - im.w) / Math.max(1e-6, L - tl) };
  }
  if (cr.h > im.h + 0.5) {
    const L = im.h - 2 * m - t, tl = Math.min(L, Math.max(24 / z, L * im.h / cr.h)), f = (im.y - cr.y) / (cr.h - im.h);
    out.v = { track: [im.x + im.w - m - t, im.y + m, t, L], thumb: [im.x + im.w - m - t, im.y + m + (L - tl) * f, t, tl], k: (cr.h - im.h) / Math.max(1e-6, L - tl) };
  }
  return out;
}
export const inBox = (x, y, r, pad = 0) => x >= r[0] - pad && x <= r[0] + r[2] + pad && y >= r[1] - pad && y <= r[1] + r[3] + pad;
export function imageAt(x, y) {
  let hit = null;
  for (const im of images.values()) if (im.pg === page.cur && onLayer(im) && x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h) hit = im;
  return hit;
}
// The picture that a dragged picture would join as new pages: the pointer is over the middle of it.
function stackTarget(x, y, except) {
  let hit = null;
  for (const im of images.values()) {
    if (im.id === except || im.pg !== page.cur || im.live || im.wg || !onLayer(im)) continue;
    if (x >= im.x + im.w * 0.2 && x <= im.x + im.w * 0.8 && y >= im.y + im.h * 0.2 && y <= im.y + im.h * 0.8) hit = im;
  }
  return hit;
}
export const wgCopy = wg => (wg ? JSON.parse(JSON.stringify(wg)) : wg);
export const imgSnap = id => ({ id, im: images.has(id) ? { ...images.get(id), ...(images.get(id).wg ? { wg: wgCopy(images.get(id).wg) } : {}) } : null });
const geomKey = im => JSON.stringify([im.x, im.y, im.w, im.h, im.view, im.cur]);
const CROP_MODES = ['crop', 'pan', 'sbx', 'sby', 'vp'];
// On the selected picture, a corner resizes it and anywhere else inside moves it.
// While cropping, a corner moves that corner of the window (the page stays put), and dragging inside the window,
// or along the scroll bars, scrolls the page behind it.
// The window tool: grab the selected picture or window (move, resize, crop), or pick the one under the pointer.
export function winStart(x, y, pad) {
  if (!role.host || shared.shareSid) return null;
  const g = imgGrab(x, y, pad);
  if (g) return g;
  const im = imageAt(x, y);
  if (!im) { clearSel(); return null; }
  if (shared.imgSel !== im.id) { clearSel(); shared.imgSel = im.id; if (im.live && !$('#live-panel').hidden) openLivePanel(im.id); }
  shared.dirty = true;
  return imgGrab(x, y, pad);
}
export function imgGrab(x, y, pad) {
  const im = role.host && !shared.shareSid && shared.imgSel && images.get(shared.imgSel);
  if (!im || im.pg !== page.cur || sel.ids.size || !onLayer(im)) return null;
  const cs = [[im.x, im.y], [im.x + im.w, im.y], [im.x + im.w, im.y + im.h], [im.x, im.y + im.h]];
  let corner = -1;
  for (let c = 0; c < 4; c++) if (Math.abs(x - cs[c][0]) <= pad && Math.abs(y - cs[c][1]) <= pad) { corner = c; break; }
  const inside = x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h;
  const a = { kind: 'img', id: im.id, corner, sx: x, sy: y, r0: { x: im.x, y: im.y, w: im.w, h: im.h }, cr0: contentRect(im),
    key0: geomKey(im), before: [imgSnap(im.id)], lastSend: 0, target: null };
  if (imgCrop === im.id) {
    if (corner >= 0) return Object.assign(a, { mode: 'crop' });
    const sb = scrollBars(im);
    if (sb.h && inBox(x, y, sb.h.track, pad / 2)) return Object.assign(a, { mode: 'sbx', sb: sb.h });
    if (sb.v && inBox(x, y, sb.v.track, pad / 2)) return Object.assign(a, { mode: 'sby', sb: sb.v });
    return inside ? Object.assign(a, { mode: 'pan' }) : null;
  }
  if (corner >= 0) return Object.assign(a, { mode: 'resize' });
  return inside ? Object.assign(a, { mode: 'move' }) : null;
}
export function imgDrag(a, x, y) {
  const im = images.get(a.id);
  if (!im) return;
  const r = a.r0, dx = x - a.sx, dy = y - a.sy, c = a.corner;
  if (a.mode === 'move') {
    im.x = r2(r.x + dx); im.y = r2(r.y + dy);
    a.target = im.live || im.wg ? null : stackTarget(x, y, im.id);
  } else if (a.mode === 'resize' && im.wg) {
    const [mw, mh] = window.RTNWidgets.graph.minSize(im.wg);
    const ax = c === 0 || c === 3 ? r.x + r.w : r.x, ay = c === 0 || c === 1 ? r.y + r.h : r.y;
    const w = Math.max(mw, Math.abs(x - ax)), h = Math.max(mh, Math.abs(y - ay));
    im.w = r2(w); im.h = r2(h);
    im.x = r2(c === 0 || c === 3 ? ax - w : ax);
    im.y = r2(c === 0 || c === 1 ? ay - h : ay);
  } else if (a.mode === 'resize' && im.live && im.live.blank) {
    // A blank window, waiting for a tab: any shape (the tab will fill it).
    const ax = c === 0 || c === 3 ? r.x + r.w : r.x, ay = c === 0 || c === 1 ? r.y + r.h : r.y;
    const w = Math.max(80, Math.abs(x - ax)), h = Math.max(50, Math.abs(y - ay));
    im.w = r2(w); im.h = r2(h);
    im.x = r2(c === 0 || c === 3 ? ax - w : ax);
    im.y = r2(c === 0 || c === 1 ? ay - h : ay);
  } else if (a.mode === 'resize') {
    // Resize around the opposite corner, keeping the picture's shape.
    const k = r.h / r.w;
    const ax = c === 0 || c === 3 ? r.x + r.w : r.x, ay = c === 0 || c === 1 ? r.y + r.h : r.y;
    const w = Math.max(20, Math.abs(x - ax), Math.abs(y - ay) / k);
    im.w = r2(w); im.h = r2(w * k);
    im.x = r2(c === 0 || c === 3 ? ax - w : ax);
    im.y = r2(c === 0 || c === 1 ? ay - w * k : ay);
  } else if (a.mode === 'crop') {
    // Move one corner of the window; the page behind it stays where it is.
    const ax = c === 0 || c === 3 ? r.x + r.w : r.x, ay = c === 0 || c === 1 ? r.y + r.h : r.y;
    const nx = c === 0 || c === 3 ? Math.min(x, ax - 20) : Math.max(x, ax + 20);
    const ny = c === 0 || c === 1 ? Math.min(y, ay - 20) : Math.max(y, ay + 20);
    im.x = r2(Math.min(ax, nx)); im.y = r2(Math.min(ay, ny));
    im.w = r2(Math.abs(nx - ax)); im.h = r2(Math.abs(ny - ay));
    setContent(im, a.cr0);
  } else {
    const cr = { ...a.cr0 };
    if (a.mode === 'pan') { cr.x += dx; cr.y += dy; }
    else if (a.mode === 'sbx') cr.x -= dx * a.sb.k;
    else cr.y -= dy * a.sb.k;
    setContent(im, cr);
  }
  imgsChanged();
  if (Date.now() - a.lastSend > 40) { a.lastSend = Date.now(); imgNet.geom(im); }
}
export function imgDone(a) {
  const im = images.get(a.id);
  if (!im) return;
  if (a.mode === 'move' && a.target && images.has(a.target.id)) { stackOnto(a, im, images.get(a.target.id)); return; }
  imgNet.geom(im);
  // Cropping counts as one change, saved for undo when the teacher presses Done.
  if (!CROP_MODES.includes(a.mode) && geomKey(im) !== a.key0) pushUndo({ type: 'imgs', before: a.before, after: [imgSnap(a.id)] });
  saveImages();
}
// A picture dropped on the middle of another joins it as new pages.
function stackOnto(a, im, t) {
  const before = [a.before[0], imgSnap(t.id)];
  const n = t.srcs.length;
  if (n + im.srcs.length > MAX_PICTURE_PAGES) { toast(`A picture holds up to ${MAX_PICTURE_PAGES} pages, so these can't stack.`, 4500); imgNet.geom(im); saveImages(); return; }
  const fileRefs = p => p.refs || p.srcs.map(() => (p.pdf && p.pdf.ref) || null);
  const rs = [...fileRefs(t), ...fileRefs(im)];
  t.refs = rs.some(Boolean) ? rs : undefined;
  t.srcs = [...t.srcs, ...im.srcs];
  // Chapters come along, moved to where their pages now are.
  if (t.toc || im.toc) t.toc = cleanToc([...(t.toc || []), ...(im.toc || []).map(c => ({ ...c, p: c.p + n }))], t.srcs.length);
  delete t.pdf;                       // pages from more than one file: no longer one PDF's pages to choose
  t.cur = n;
  images.delete(im.id); dropEls(im.id);
  imgNet.del([im.id]); imgNet.put(t);
  shared.imgSel = t.id;
  pushUndo({ type: 'imgs', before, after: [imgSnap(t.id), { id: im.id, im: null }] });
  saveImages();
  imgsChanged();
  toast(`Added as page ${n + 1} of ${t.srcs.length}. Use the arrows above it to turn its pages.`, 4500);
}
// Put pictures into the state the snapshots describe ({ id, im }, im = null for "not there").
// wg: the widgets' insides come back too (a graph put in place of another from Saved graphs).
export function imgApply(list, wg = false) {
  if (wg && wgEdit && list.some(q => q.id === wgEdit.id)) wgClose();
  for (const { id, im } of list) {
    const cur = images.get(id);
    if (!im) {
      if (cur) {
        images.delete(id); dropEls(id); imgNet.del([id]);
        if (liveShares.has(id)) liveEnd(id, true);
        if (shared.imgSel === id) shared.imgSel = null;
        if (imgCrop === id) { imgCrop = null; cropStart = null; }
      }
      continue;
    }
    const o = { ...im };
    // Undo moves and sizes a widget; what's typed and drawn in it stays as it is now.
    if (o.wg) o.wg = cur && cur.wg && !wg ? cur.wg : wgCopy(o.wg);
    if (wg) WGG().forget(id);
    images.set(id, o);
    if (cur && sameSrcs(cur.srcs, o.srcs) && JSON.stringify(cur.live) === JSON.stringify(o.live) && JSON.stringify(cur.wg) === JSON.stringify(o.wg)) imgNet.geom(o); else imgNet.put(o);
  }
  saveImages();
  imgsChanged();
  refreshLivePanel();
  if (wg) { shared.wgPanelDirty = true; wgNotify(); }
}
export const imgNet = {
  put(im) { if (role.host) for (const st of [...students.values(), ...pvWins.values()]) if (st.admitted) sendImgs(st, [im]); },
  geom(im) { if (role.host) hostBroadcast({ t: 'imgset', id: im.id, x: im.x, y: im.y, w: im.w, h: im.h, cur: im.cur, view: im.view, ...(im.live ? { live: forStudents(im).live } : {}) }); },
  del(ids) { if (role.host) hostBroadcast({ t: 'imgdel', ids }); },
};
export const picked = () => (shared.imgSel && images.get(shared.imgSel)) || null;
// A new picture, graph or window goes on the card (on this screen) where its middle lands.
export function stampLv(im) { const v = lvAt(im.x + im.w / 2, im.y + im.h / 2); if (v) im.lv = v; else delete im.lv; return im; }
export function imgTurn(d) {
  const im = picked();
  if (!im || im.srcs.length < 2) return;
  const cur = clamp(im.cur + d, 0, im.srcs.length - 1);
  if (cur === im.cur) return;
  im.cur = cur;
  imgNet.geom(im);
  saveImages();
  imgsChanged();
}
function imgGoto(n) {
  const im = picked();
  if (!im) return;
  const cur = clamp(n, 0, im.srcs.length - 1);
  if (cur === im.cur) return;
  im.cur = cur;
  imgNet.geom(im);
  saveImages();
  imgsChanged();
}
// The chapters of the PDF(s) in the selected picture, to jump to one.
export function openToc() {
  const im = picked(), pop = $('#toc-pop'), btn = $('#pic-toc');
  if (!im || !im.toc) return;
  if (!pop.hidden) { closePops(); return; }
  closePops();
  const list = $('#toc-list');
  list.replaceChildren();
  // The chapter showing now: the last one that starts on or before this page.
  let here = -1;
  im.toc.forEach((c, i) => { if (c.p <= im.cur) here = i; });
  im.toc.forEach((c, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'toc-item' + (i === here ? ' on' : '');
    b.style.paddingLeft = (10 + c.d * 14) + 'px';
    const t = document.createElement('span'); t.textContent = c.t;
    const pg = document.createElement('span'); pg.className = 'toc-page'; pg.textContent = im.pdf ? 'p. ' + (im.pdf.pages[c.p] + 1) : c.p + 1;
    b.append(t, pg);
    b.addEventListener('click', () => { imgGoto(c.p); closePops(); });
    list.append(b);
  });
  pop.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  const r = btn.getBoundingClientRect();
  Object.assign(pop.style, { left: Math.round(clamp(r.left, 8, innerWidth - pop.offsetWidth - 8)) + 'px', bottom: 'auto', transform: 'none' });
  const below = r.bottom + 6, h = pop.offsetHeight;
  pop.style.top = Math.round(below + h <= innerHeight - 8 ? below : Math.max(8, r.top - 6 - h)) + 'px';
  const on = $('.toc-item.on', list);
  if (on) on.scrollIntoView({ block: 'nearest' });
}
export function zoomContent(im, f, px, py) {
  const cr = contentRect(im);
  const w = clamp(cr.w * f, im.w * 0.1, im.w * 20), k = w / cr.w;
  setContent(im, { x: px - (px - cr.x) * k, y: py - (py - cr.y) * k, w, h: cr.h * k });
  imgNet.geom(im);
  saveImages();
  imgsChanged();
}
// Wheel or trackpad over the picture being cropped: zoom (wheel, pinch) or scroll (two-finger swipe) its page.
export function wheelPicture(e, mouseWheel) {
  const im = images.get(imgCrop || shared.imgSel);
  if (!im) return false;
  const [x, y] = toWorld(evX(e), evY(e));
  if (x < im.x || x > im.x + im.w || y < im.y || y > im.y + im.h) return false;
  if (e.ctrlKey || e.metaKey || mouseWheel) zoomContent(im, Math.exp(-e.deltaY * (e.ctrlKey || e.metaKey ? 0.01 : e.deltaMode === 1 ? 0.05 : 0.0015)), x, y);
  else {
    const cr = contentRect(im);
    setContent(im, { ...cr, x: cr.x - (e.shiftKey ? e.deltaY : e.deltaX) / cam.z, y: cr.y - (e.shiftKey ? 0 : e.deltaY) / cam.z });
    imgNet.geom(im); saveImages(); imgsChanged();
  }
  return true;
}
// Take the page that is showing out into a picture of its own, beside this one.
function imgTakeOut() {
  const im = picked();
  if (!im || im.srcs.length < 2) return;
  endCrop();
  const before = [imgSnap(im.id)];
  const e = imgEl(im), k = e.naturalWidth ? e.naturalHeight / e.naturalWidth : im.h / im.w;
  const out = { id: 'T:' + randCode(8), by: 'T', pg: im.pg, ly: im.ly, x: r2(im.x + im.w + 24), y: im.y, w: im.w, h: r2(im.w * k), srcs: [im.srcs[im.cur]], cur: 0, view: null, bc: nextBorder() };
  const gone = im.cur;
  im.srcs = im.srcs.filter((_, i) => i !== gone);
  if (im.toc) im.toc = cleanToc(im.toc.map(c => ({ ...c, p: c.p > gone ? c.p - 1 : c.p })), im.srcs.length);
  if (im.pdf) {
    out.pdf = { ...im.pdf, pages: [im.pdf.pages[gone]] };
    im.pdf = { ...im.pdf, pages: im.pdf.pages.filter((_, i) => i !== gone) };
    const f = pdfFiles.get(im.id);
    if (f) pdfFiles.set(out.id, f);
  }
  im.cur = Math.min(im.cur, im.srcs.length - 1);
  dropEls(im.id);
  images.set(out.id, out);
  imgNet.put(im); imgNet.put(out);
  pushUndo({ type: 'imgs', before: [...before, { id: out.id, im: null }], after: [imgSnap(im.id), imgSnap(out.id)] });
  shared.imgSel = out.id;
  saveImages();
  imgsChanged();
  toast('Took that page out. It is just to the right.', 3000);
}
export function setCrop(on) {
  if (!on) { endCrop(); return; }
  const im = picked();
  if (!im) return;
  endCrop();
  imgCrop = im.id;
  cropStart = imgSnap(im.id);
  toast('Drag a corner to choose what shows. Drag inside, or along the bars, to scroll. + and − zoom. Press Done when it looks right.', 6000);
  shared.dirty = true;
  updateCursor();
}
export function endCrop() {
  if (!imgCrop) return;
  const id = imgCrop, start = cropStart, im = images.get(id);
  imgCrop = null; cropStart = null;
  if (im && start && start.im && geomKey(im) !== geomKey(start.im)) pushUndo({ type: 'imgs', before: [start], after: [imgSnap(id)] });
  shared.dirty = true;
  updateCursor();
}
// The little bar above the selected picture: page turning and Crop (for a shared tab, its panel instead).
// Everything else is behind ⋯, which stays open or shut as the teacher left it.
shared.picMore = !!store.get('rtn-class-picmore', false);
export function placePicBar(pic, moving) {
  const bar = $('#pic-bar');
  if (!pic || !role.host || moving) { bar.hidden = true; return; }
  bar.hidden = false;
  const multi = pic.srcs.length > 1, crop = imgCrop === pic.id;
  $('#pic-pages').hidden = !multi;
  $('#pic-more').hidden = !shared.picMore;
  $('#pic-more-btn').setAttribute('aria-expanded', String(shared.picMore));
  $('#pic-crop').hidden = !!pic.live || !!pic.wg;
  $('#pic-live').hidden = !pic.live;
  if (pic.live) $('#pic-live').textContent = pic.live.blank ? 'Share a tab' : pic.live.on || liveShares.has(pic.id) ? 'Shared tab…' : 'Share again…';
  $('#pic-live').classList.toggle('pic-go', !!(pic.live && pic.live.blank));
  // A PDF's pages are labeled with their page in the PDF, as Chrome's PDF viewer counts them.
  $('#pic-page').textContent = pic.pdf ? `p. ${pic.pdf.pages[pic.cur] + 1} · ${pic.cur + 1}/${pic.srcs.length}` : `${pic.cur + 1} / ${pic.srcs.length}`;
  $('#pic-page').title = pic.pdf ? `Page ${pic.pdf.pages[pic.cur] + 1} of ${pic.pdf.name || 'the PDF'}; page ${pic.cur + 1} of ${pic.srcs.length} in this picture` : '';
  $('#pic-prev').disabled = pic.cur === 0;
  $('#pic-next').disabled = pic.cur >= pic.srcs.length - 1;
  $('#pic-crop').textContent = crop ? 'Done' : 'Crop';
  $('#pic-crop').setAttribute('aria-pressed', String(crop));
  $('#pic-zoom').hidden = !crop;
  $('#pic-toc').hidden = !pic.toc || crop;
  $('#pic-choose').hidden = !pic.pdf || crop;
  $('#pic-files').hidden = !!pic.live || !!pic.wg || crop || !(shared.hostOpts && shared.hostOpts.upload);
  if (!pic.toc && !$('#toc-pop').hidden) closePops();
  const r = bar.getBoundingClientRect();
  bar.style.left = Math.round(clamp((pic.x - cam.x) * cam.z, 8, Math.max(8, shared.W - r.width - 8))) + 'px';
  bar.style.top = Math.round(Math.max((pic.y - cam.y) * cam.z - r.height - 10, 60)) + 'px';
}
// Pictures are too big for localStorage, so the teacher's browser keeps them in IndexedDB.
export function saveImages() { save(); }
function idb() {
  return idb.p || (idb.p = new Promise((res, rej) => {
    const r = indexedDB.open('rtn-classroom', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function idbGet(k) {
  const db = await idb();
  return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}
async function idbSet(k, v) {
  const db = await idb();
  return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}

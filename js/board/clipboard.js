// Copy and paste
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import {
  clearSel, sel, selBox, selHandles, selList, selPad, selRotHandle, selShapes, shMove,
} from './selection.js?v=51';
import { shared } from './shared.js?v=51';
import { $, clamp, r2, randCode } from './helpers.js?v=51';
import {
  actor, cam, canChooseTools, canErase, curLayer, locks, page, role, shown, strokes,
} from './board-state.js?v=51';
import { anchorPlain, imgsChanged, mkStroke, placed, plain, plainLoose } from './strokes.js?v=51';
import {
  contentRect, images, imgApply, imgCrop, imgEl, imgNet, imgSnap, placePicBar, saveImages, scrollBars, wgCopy,
} from './pictures.js?v=51';
import { pushUndo } from './pen-path.js?v=51';
import { cleanShape, shapes, shCopy } from './shapes.js?v=51';
import { selText } from './fill-boxes.js?v=51';
import { lvAt } from './cards.js?v=51';
import { drawShapeSel, shapeBox, shApply, shNet } from './skill-check.js?v=51';
import { eqsOf, isGraph } from './widgets.js?v=51';
import { liveFrames } from './shared-tab.js?v=51';
import { setTool } from './toolbar.js?v=51';
import { toast } from './pages.js?v=51';
import { rm } from './remarkable.js?v=51';
import { save } from './adding-files.js?v=51';
import { student } from './student.js?v=51';

// ---------- copy and paste ----------
// Copies stay inside the classroom (writing, and for the teacher pictures with their writing). The system
// clipboard only gets a marker, so pasting knows the copy is newer than a picture copied from somewhere else.
export const CLIP_TAG = 'rtn-classroom-copy';
export let clip = null;                  // { strokes: [board-unit strokes], img: picture or null, n: times pasted }
export function copySel() {
  placed();
  const im = role.host && !shared.shareSid && shared.imgSel && images.get(shared.imgSel);
  const shs = selShapes();
  let list = selList();
  if (im && !list.length) list = [...strokes.values()].filter(s => s.n && s.im === im.id && !s.hid);
  if (!im && !shs.length && !list.length) return false;
  clip = { strokes: list.map(plainLoose), img: im ? { ...im, srcs: im.live && liveFrames.get(im.id) ? [liveFrames.get(im.id).src] : im.srcs.slice(), view: im.view && { ...im.view }, live: im.live && { ...im.live, on: false }, wg: wgCopy(im.wg) } : null, shapes: shs.map(shCopy), n: 0 };
  return true;
}
export function copyBtn() {
  if (!copySel()) return;
  try { navigator.clipboard.writeText(CLIP_TAG).catch(() => {}); } catch { /* fine */ }
  toast('Copied. Paste with Ctrl+V, or from the ⋯ menu.', 2500);
  updatePasteBtn();
}
function clipBox(c) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const o of c.strokes) for (let i = 0; i + 1 < o.pts.length; i += 2) {
    b[0] = Math.min(b[0], o.pts[i]); b[1] = Math.min(b[1], o.pts[i + 1]); b[2] = Math.max(b[2], o.pts[i]); b[3] = Math.max(b[3], o.pts[i + 1]);
  }
  for (const sh of c.shapes || []) { const sb = shapeBox(sh); b[0] = Math.min(b[0], sb[0]); b[1] = Math.min(b[1], sb[1]); b[2] = Math.max(b[2], sb[2]); b[3] = Math.max(b[3], sb[3]); }
  const im = c.img;
  if (im) { b[0] = Math.min(b[0], im.x); b[1] = Math.min(b[1], im.y); b[2] = Math.max(b[2], im.x + im.w); b[3] = Math.max(b[3], im.y + im.h); }
  return b;
}
export function pasteClip() {
  if (!clip) { toast('Copy something first: select it, then press Copy.'); return; }
  if (!role.host && (!student.connected || locks.paused)) return;
  if (shared.act) return;
  // A little further along each time; into the middle of the screen if that would land out of sight.
  const b = clipBox(clip);
  clip.n++;
  let dx = 24 * clip.n, dy = 24 * clip.n;
  const cx = (b[0] + b[2]) / 2 + dx, cy = (b[1] + b[3]) / 2 + dy;
  const vx = cam.x + shared.W / 2 / cam.z, vy = cam.y + shared.H / 2 / cam.z;
  if (Math.abs(cx - vx) > shared.W / 2 / cam.z || Math.abs(cy - vy) > shared.H / 2 / cam.z) { dx = vx - (b[0] + b[2]) / 2; dy = vy - (b[1] + b[3]) / 2; }
  dx = r2(dx); dy = r2(dy);
  const parts = [];
  let picId = null;
  // What is pasted goes on the card (on this screen) where the middle of it lands, uncut.
  const pv = lvAt((b[0] + b[2]) / 2 + dx, (b[1] + b[3]) / 2 + dy) || undefined;
  if (clip.img && role.host && !shared.shareSid) {
    const o = clip.img;
    const im = { ...o, id: 'T:' + randCode(8), pg: page.cur, ly: curLayer() || undefined, lv: pv, kc: undefined, x: r2(o.x + dx), y: r2(o.y + dy), srcs: o.srcs.slice(), view: o.view && { ...o.view }, live: o.live && { ...o.live, on: false }, wg: wgCopy(o.wg) };
    if (!im.wg) delete im.wg;
    images.set(im.id, im);
    imgNet.put(im);
    imgsChanged();
    saveImages();
    picId = im.id;
    parts.push({ type: 'imgs', before: [{ id: im.id, im: null }], after: [imgSnap(im.id)] });
  }
  const shIds = [];
  if (clip.shapes && clip.shapes.length && role.host && !shared.shareSid) {
    const made = [];
    for (const o of clip.shapes) {
      const s = cleanShape({ ...shMove(shCopy(o), dx, dy), id: 'S' + randCode(8), pg: page.cur, ly: curLayer(), lv: pv, kc: undefined });
      if (!s) continue;
      shapes.set(s.id, s); shNet.put(s);
      made.push(s);
    }
    if (made.length) {
      save();
      shIds.push(...made.map(s => s.id));
      parts.push({ type: 'shapes', before: made.map(s => ({ id: s.id, sh: null })), after: made.map(s => ({ id: s.id, sh: shCopy(s) })) });
    }
  }
  const list = [];
  for (const o of clip.strokes) {
    const q = { ...o, id: actor() + ':' + randCode(8), by: actor(), pg: page.cur, ly: curLayer(), lv: pv, kc: undefined, pts: o.pts.map((v, i) => r2(v + (i % 2 ? dy : dx))) };
    const s = mkStroke(anchorPlain(q));
    strokes.set(s.id, s);
    list.push(s);
  }
  if (list.length) { shared.net.add(list); parts.push({ type: 'add', ids: list.map(s => s.id) }); }
  if (!parts.length) return;
  pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
  // Select what was pasted, ready to drag into place.
  if (canChooseTools()) {
    const isText = id => shapes.has(id) && shapes.get(id).kind === 'text';
    const oneText = !picId && !list.length && shIds.length === 1 && isText(shIds[0]);
    setTool((picId || oneText) && role.host ? 'win' : 'select');
    clearSel();
    if (picId) shared.imgSel = picId;
    else if (oneText) { shared.shSel = shIds[0]; sel.shapes.add(shIds[0]); }
    else {
      const shs = shIds.filter(id => !isText(id));
      list.forEach(s => sel.ids.add(s.id));
      shs.forEach(id => sel.shapes.add(id));
      if (shs.length === 1 && !list.length) shared.shSel = shs[0];
    }
  }
  shared.dirty = true;
}
export function duplicateSel() { if (copySel()) { pasteClip(); updatePasteBtn(); } }
export function updatePasteBtn() { const b = $('#paste-btn'); if (b) b.hidden = !clip; }

// Share of a stroke's points that fall inside the loop.
export function insideShare(p, poly) {
  let inside = 0;
  const n = p.length / 2;
  for (let i = 0; i < p.length; i += 2) if (pointInPoly(p[i], p[i + 1], poly)) inside++;
  return n ? inside / n : 0;
}
export function pointInPoly(x, y, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
export function deleteSel() {
  if (shared.imgSel && role.host && !shared.shareSid) {
    // The writing on a picture goes with it, rather than moving onto another copy of the same page. A graph's
    // equations window goes with the graph.
    placed();
    const id = shared.imgSel, ids = [id, ...(isGraph(images.get(id)) ? eqsOf(id).map(q => q.id) : [])];
    const before = ids.map(imgSnap), after = ids.map(i => ({ id: i, im: null }));
    const on = [...strokes.values()].filter(s => s.n && ids.includes(s.im));
    imgApply(after);
    const parts = [{ type: 'imgs', before, after }];
    if (on.length) parts.push(removeStrokes(on));
    pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
  }
  const shs = selShapes();
  if (shs.length) {
    const before = shs.map(s => ({ id: s.id, sh: shCopy(s) })), after = shs.map(s => ({ id: s.id, sh: null }));
    shApply(after);
    pushUndo({ type: 'shapes', before, after });
  }
  const list = selList().filter(canErase);
  if (list.length) removeAll(list);
  clearSel();
}
// Take writing off the board in one step that undo can bring back.
export function removeAll(list) { pushUndo(removeStrokes(list)); }
export function removeStrokes(list) {
  list.forEach(s => { strokes.delete(s.id); sel.ids.delete(s.id); });
  shared.net.remove(list);
  shared.dirty = true;
  return { type: 'erase', strokes: list.map(plain) };
}
export function clearMine() {
  if (!role.host && (!student.connected || locks.paused)) return;
  placed();
  const list = [...strokes.values()].filter(s => s.by === actor() && shown(s));
  if (!list.length) { toast('You have not written anything on this page.'); return; }
  removeAll(list);
  toast('Cleared your writing. Press undo to bring it back.');
}
export function drawSelection(c) {
  const lasso = [shared.act, rm.act].find(a => a && a.kind === 'lasso');
  c.lineWidth = 1.5 / cam.z;
  c.strokeStyle = '#313b88';
  c.setLineDash([6 / cam.z, 4 / cam.z]);
  if (lasso && lasso.poly.length >= 4) {
    c.fillStyle = 'rgba(49,59,136,.06)';
    c.beginPath();
    c.moveTo(lasso.poly[0], lasso.poly[1]);
    for (let i = 2; i < lasso.poly.length; i += 2) c.lineTo(lasso.poly[i], lasso.poly[i + 1]);
    c.closePath(); c.fill(); c.stroke();
  }
  const im = shared.imgSel && images.get(shared.imgSel);
  const pic = im && im.pg === page.cur && !sel.ids.size ? im : null;
  const shb = drawShapeSel(c);
  // A text box picked with the window tool is a window: a frame and its width dot, no turning or stretching handles.
  const textWin = !sel.ids.size && sel.shapes.size === 1 && !!selText() && sel.shapes.has(shared.shSel);
  const sb0 = textWin ? null : selBox(), b = sb0 || (pic ? [pic.x, pic.y, pic.x + pic.w, pic.y + pic.h] : null) || shb;
  const btn = $('#sel-bar');
  const drag = [shared.act, rm.act].find(a => a && (a.kind === 'move' || a.kind === 'img' || a.kind === 'scale' || a.kind === 'rot' || a.kind === 'shape'));
  const crop = !!pic && imgCrop === pic.id;
  if (b) {
    const pad = sb0 ? selPad() : 0;
    if (crop) {
      // The whole page, faint, so you can see what the window leaves out.
      const e = pic.live ? { naturalWidth: 0 } : imgEl(pic);
      if (e.naturalWidth) {
        const r = contentRect(pic);
        c.globalAlpha = 0.25; c.drawImage(e, r.x, r.y, r.w, r.h); c.globalAlpha = 1;
        c.setLineDash([]); c.lineWidth = 1 / cam.z; c.strokeStyle = 'rgba(49,59,136,.45)';
        c.strokeRect(r.x, r.y, r.w, r.h);
      }
      c.setLineDash([]); c.lineWidth = 2.5 / cam.z; c.strokeStyle = '#313b88';
    }
    c.strokeRect(b[0] - pad, b[1] - pad, b[2] - b[0] + 2 * pad, b[3] - b[1] + 2 * pad);
    if (pic) {
      // Corner handles: resize the picture (or, while cropping, move that corner of the window).
      c.setLineDash([]);
      const hs = 11 / cam.z;
      c.fillStyle = crop ? '#313b88' : '#fff';
      c.strokeStyle = '#313b88';
      c.lineWidth = 2 / cam.z;
      for (const [hx, hy] of [[pic.x, pic.y], [pic.x + pic.w, pic.y], [pic.x + pic.w, pic.y + pic.h], [pic.x, pic.y + pic.h]]) {
        c.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
        c.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
      }
      if (crop) {
        const sb = scrollBars(pic);
        for (const k of ['h', 'v']) {
          if (!sb[k]) continue;
          c.fillStyle = 'rgba(29,27,46,.12)'; c.fillRect(...sb[k].track);
          c.fillStyle = 'rgba(49,59,136,.8)'; c.fillRect(...sb[k].thumb);
        }
      }
    }
    else if (sb0) {
      // Corner handles on selected writing and shapes: drag one to make it bigger or smaller.
      c.setLineDash([]);
      const hs = 10 / cam.z;
      c.fillStyle = '#fff'; c.strokeStyle = '#313b88'; c.lineWidth = 1.5 / cam.z;
      selHandles(b).forEach(([hx, hy], i) => {
        c.beginPath();
        if (i < 4) c.arc(hx, hy, hs / 2, 0, Math.PI * 2);
        else if (i % 2 === 0) c.rect(hx - hs * 0.8, hy - hs * 0.3, hs * 1.6, hs * 0.6);
        else c.rect(hx - hs * 0.3, hy - hs * 0.8, hs * 0.6, hs * 1.6);
        c.fill(); c.stroke();
      });
      // The turn handle, on a short stem above the middle of the top edge.
      const rh = selRotHandle(b);
      if (rh) {
        c.beginPath(); c.moveTo(rh[0], b[1] - pad); c.lineTo(rh[0], rh[1] + 7 / cam.z); c.stroke();
        c.beginPath(); c.arc(rh[0], rh[1], 7 / cam.z, 0, Math.PI * 2); c.fill(); c.stroke();
        c.beginPath(); c.arc(rh[0], rh[1], 3.5 / cam.z, -Math.PI * 0.9, Math.PI * 0.4); c.stroke();
      }
    }
    const moving = !!drag;
    btn.hidden = moving || !!pic;        // a picture has its own bar
    $('#sel-copy').hidden = $('#sel-dup').hidden = false;
    $('#sel-fliph').hidden = $('#sel-flipv').hidden = textWin;
    if (!btn.hidden) {
      const r = btn.getBoundingClientRect();
      btn.style.left = Math.round(clamp((b[2] + pad - cam.x) * cam.z + shared.cvL - r.width, 8, innerWidth - r.width - 8)) + 'px';
      btn.style.top = Math.round(Math.max((b[1] - pad - cam.y) * cam.z + shared.cvT - r.height - (sb0 && selRotHandle(b) ? 52 : 12), shared.cvT + 8)) + 'px';
    }
  } else btn.hidden = true;
  // Dragging a picture onto the middle of another adds it to that one as new pages.
  const tgt = drag && drag.kind === 'img' && drag.target;
  if (tgt) {
    c.setLineDash([]);
    c.lineWidth = 4 / cam.z;
    c.strokeStyle = '#2a9d55';
    c.strokeRect(tgt.x, tgt.y, tgt.w, tgt.h);
    const fs = 14 / cam.z;
    c.font = `700 ${fs}px system-ui, sans-serif`;
    c.fillStyle = '#2a9d55';
    c.textBaseline = 'bottom';
    c.fillText('Let go to add it as a page', tgt.x, tgt.y - 6 / cam.z);
  }
  placePicBar(pic, !!drag);
  c.setLineDash([]);
}

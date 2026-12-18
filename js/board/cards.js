// Hidden writing (covers) and cards
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { drawTT } from './times-tables.js?v=51';
import { shared } from './shared.js?v=51';
import { PAGE_H, PAGE_W, TEACHER } from './settings.js?v=51';
import { $, $$, clamp, el, now, num, numArr, r2, randCode, store } from './helpers.js?v=51';
import {
  cam, locks, lyCount, lyOf, MAX_PAGES, me, page, paperOf, rmT, role, strokes, tgt,
} from './board-state.js?v=51';
import { cleanKey, cleanRect, imgsChanged, listKeys, mkStroke, placed, plain } from './strokes.js?v=51';
import { KRAFT, onKraft } from './view.js?v=51';
import { drawPaper, drawStrokes, inkOf } from './layers.js?v=51';
import { clearSel } from './selection.js?v=51';
import { drawImage, dropEls, images, imgNet, inBox, wgCopy } from './pictures.js?v=51';
import { cleanShape, drawShape, shapes, shCopy } from './shapes.js?v=51';
import { shapeBox, shNet } from './skill-check.js?v=51';
import { imReach, isGraph } from './widgets.js?v=51';
import { setTool } from './toolbar.js?v=51';
import { toast } from './pages.js?v=51';
import { rm } from './remarkable.js?v=51';
import { hostBroadcast } from './connection.js?v=51';
import { save } from './adding-files.js?v=51';
import { send, student } from './student.js?v=51';

// ---------- hidden writing (covers) and cards ----------
// A cover starts as an area marked out with a box or a free loop (Box / Free form, in Tools). It hides what is under
// it from the students until the teacher reveals it, when it fades away for them. The teacher sees it faded, with a
// Reveal button. It can't be hidden again.
// A card is a part of the board with room round it. The teacher drags a box with the card tool, and everything in
// the box goes onto the card: writing, pictures, graphs, text (what crosses the box's edge is copied onto the card,
// cut off at the edge, and stays on the board too). Closed, a card is that box, where it was made. Opened, it grows
// to the size it had last, with paper of its own covering the board round it, and everything works on it as on the
// board: drag its corners for more (or less) room. Closing it shrinks it back to the box (the cards on it close
// first). Cards can be made on cards. When the teacher opens or closes a card, it opens or closes for both; a student
// (any tool, by a card's open button, × and corners, when allowed) opens and closes cards on their own screen only, and the teacher sees those
// see-through until opening them too.
// Everything says which card it is on (lv: the card's id; none for the board itself), and the tools reach only what
// is on the card (or the board) where they start.
export const covers = new Map();          // id -> { id, pg, poly }
export const coverFades = new Map();      // id -> { c, t0 }: revealed, fading away on a student's screen
// id -> { id, pg, pa: the card it is on ('' for the board), r0: the box [x, y, w, h], r1: its open size (always round
// the box), ot / os: open for the teacher / for the student, anim: { from, t0 } while it grows or shrinks }
export const cards = new Map();
shared.regionFree = store.get('rtn-class-region', 'box') === 'free'; let regionBack = 'pen';
export function markRegion() { for (const b of $$('[data-region]')) b.setAttribute('aria-pressed', String((b.dataset.region === 'free') === shared.regionFree)); }
export function regionTool(t) {
  if (!['cover', 'card'].includes(tgt().tool)) regionBack = tgt().tool;
  setTool(t);
}
const cleanPoly = p => { const a = numArr(p).slice(0, 4000).map(r2); return a.length >= 6 && a.length % 2 === 0 ? a : null; };
export function cleanCover(o) {
  if (!o || typeof o !== 'object') return null;
  const id = cleanKey(o.id), poly = cleanPoly(o.poly);
  return id && poly ? { id, pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1), poly } : null;
}
// The smallest box holding both r and b.
const holdBox = (r, b) => {
  const x0 = Math.min(r[0], b[0]), y0 = Math.min(r[1], b[1]);
  return [x0, y0, Math.max(r[0] + r[2], b[0] + b[2]) - x0, Math.max(r[1] + r[3], b[1] + b[3]) - y0].map(r2);
};
export function cleanCard(o) {
  if (!o || typeof o !== 'object') return null;
  const id = cleanKey(o.id), r0 = cleanRect(o.r0);
  if (!id || !r0) return null;               // the old two-sided cards are gone
  const pa = cleanKey(o.pa);
  return { id, pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1), pa: pa === id ? '' : pa, r0, r1: holdBox(cleanRect(o.r1) || r0, r0),
    ot: !!o.ot, os: !!o.os, anim: null };
}
export const cardWire = c => ({ id: c.id, pg: c.pg, pa: c.pa, r0: c.r0, r1: c.r1, ot: c.ot, os: c.os });
// A student may open, close and resize cards unless the teacher turned that off (in their Limits).
const cardUse = () => role.host || locks.cardUse !== false;
export const cdOpen = c => (role.host ? c.ot : c.os);
const cdRectL = c => (cdOpen(c) ? c.r1 : c.r0);       // where it is (for the tools)
const CD_MS = 260;
// Where it is drawn: on its way from its old size to its new one.
function cdRect(c) {
  const want = cdRectL(c), a = c.anim;
  if (!a) return want;
  const q = (now() - a.t0) / CD_MS;
  if (q >= 1) { c.anim = null; return want; }
  shared.dirty = true;
  if (q <= 0) return a.from;
  const e = q * q * (3 - 2 * q);
  return a.from.map((v, i) => v + (want[i] - v) * e);
}
// The cards on this page by what they are on ('' for the board), each list in the order they are drawn.
export function cardTree() {
  const kids = new Map();
  for (const c of cards.values()) {
    if (c.pg !== page.cur) continue;
    const p = c.pa && cards.has(c.pa) ? c.pa : '';
    let l = kids.get(p);
    if (!l) kids.set(p, l = []);
    l.push(c);
  }
  return kids;
}
// Which card is at (x, y) on this screen: the top one, on the top one... ('' for the board).
export function lvAt(x, y) {
  if (!cards.size) return '';
  const kids = cardTree();
  let lv = '';
  for (let d = 0; d < 40; d++) {
    let hit = null;
    for (const c of kids.get(lv) || []) if (inBox(x, y, cdRectL(c))) hit = c;
    if (!hit) break;
    lv = hit.id;
  }
  return lv;
}
// Which card something is on ('' for the board). Writing on a picture is on the picture's card.
export function lvOf(o) {
  let v = o.lv;
  if (o.n && o.im) { const im = images.get(o.im); if (im) v = im.lv; }
  return v && cards.has(v) ? v : '';
}
// The cards a card is on, outermost first; the cards on it, and on those, and so on.
export function cdAnc(c) {
  const out = [], seen = new Set([c.id]);
  let p = c.pa;
  while (p && cards.has(p) && !seen.has(p)) { seen.add(p); const k = cards.get(p); out.unshift(k); p = k.pa; }
  return out;
}
export function cdDesc(id) {
  const out = [], seen = new Set([id]);
  const walk = p => { for (const c of cards.values()) if (c.pa === p && !seen.has(c.id)) { seen.add(c.id); out.push(c); walk(c.id); } };
  walk(id);
  return out;
}
// Cards opening or closing ([card, open for the teacher, open for the student]). What changes on this screen grows
// or shrinks: when closing, the innermost cards first; when opening, the outermost.
export function cdApply(list) {
  const moving = [];
  for (const [c, ot, os] of list) {
    const was = cdOpen(c), from = cdRect(c);
    c.ot = !!ot; c.os = !!os;
    if (cdOpen(c) !== was) moving.push({ c, from, open: cdOpen(c), d: cdAnc(c).length });
  }
  shared.dirty = true;                 // (the teacher sees a card the student opened, even when nothing moves here)
  if (!moving.length) return;
  const ds = moving.map(m => m.d), lo = Math.min(...ds), hi = Math.max(...ds);
  for (const m of moving) m.c.anim = { from: m.from, t0: now() + (m.open ? m.d - lo : hi - m.d) * CD_MS };
  if (cardMenu && !cards.has(cardMenu.id)) cardMenuHide();
  shared.dirty = true;
}
// Open or close a card from this screen. The teacher's goes for both of them; a student's, for the student only.
// Closing a card closes the cards on it too.
export function cardOpen(c, open) {
  if (!cards.has(c.id)) return;
  if (role.host) {
    const list = open ? [...cdAnc(c), c].map(k => [k, true, true]) : [c, ...cdDesc(c.id)].map(k => [k, false, false]);
    cdApply(list);
    hostBroadcast({ t: 'cardst', l: list.map(([k]) => [k.id, k.ot, k.os]) });
    save();
    return;
  }
  if (!cardUse()) { toast(`${TEACHER} hasn't turned on opening cards.`, 3000); return; }
  cdApply(open ? [[c, c.ot, true]] : [c, ...cdDesc(c.id)].map(k => [k, k.ot, false]));
  if (student.connected) send({ t: 'cardop', id: c.id, open: !!open });
}
// From the teacher: [[id, open for the teacher, open for the student], ...].
export function cardStates(l) {
  const list = [];
  for (const v of Array.isArray(l) ? l.slice(0, 2000) : []) { const c = Array.isArray(v) && cards.get(String(v[0])); if (c) list.push([c, v[1], v[2]]); }
  cdApply(list);
}
// An open card's size: round its box, on the page, and inside the card it is on.
export function cdFit(r, c) {
  const p = c.pa && cards.get(c.pa), b = p ? p.r1 : [0, 0, PAGE_W, PAGE_H], q = holdBox(r, c.r0);
  const x0 = Math.max(b[0], q[0]), y0 = Math.max(b[1], q[1]), x1 = Math.min(b[0] + b[2], q[0] + q[2]), y1 = Math.min(b[1] + b[3], q[1] + q[3]);
  return holdBox([x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0)], c.r0);
}
export function cardSendR1(c) {
  const m = { t: 'cardr1', id: c.id, r1: c.r1 };
  if (role.host) { hostBroadcast(m); save(); } else if (student.connected) send(m);
}
// Dragging corner h of an open card (0 the top left, then clockwise): the opposite corner stays put.
export function cardResize(a, x, y) {
  const c = a.c;
  if (!cards.has(c.id) || !cdOpen(c)) return;
  const r = a.r, fx = a.h === 1 || a.h === 2 ? r[0] : r[0] + r[2], fy = a.h >= 2 ? r[1] : r[1] + r[3];
  c.r1 = cdFit([Math.min(fx, x), Math.min(fy, y), Math.abs(x - fx), Math.abs(y - fy)], c);
  shared.dirty = true;
  if (Date.now() - a.sentT > 50) { a.sentT = Date.now(); cardSendR1(c); }
}
// The open cards on this screen (and the open cards on those), in the order they are drawn.
function cdOpenShown() {
  const kids = cardTree(), out = [];
  const walk = p => { for (const c of kids.get(p) || []) if (cdOpen(c)) { out.push(c); walk(c.id); } };
  walk('');
  return out;
}
// An open card's corners and close button: the teacher's card tool, or any of a student's tools (when allowed).
// A student's closed cards have an open button too.
export const cdHandles = st => (role.host ? st.tool === 'card' : cardUse());
const handlesOn = () => cdHandles(me) || (role.host && rm.enabled && rmT.tool === 'card');
const cdCloseAt = (c, k) => [c.r1[0] + c.r1[2] - 17 * k, c.r1[1] + 17 * k, 10 * k];
const cdOpenAt = (c, k) => { const rad = Math.max(4 * k, Math.min(10 * k, c.r0[2] / 4, c.r0[3] / 4)); return [c.r0[0] + c.r0[2] - rad - 5 * k, c.r0[1] + rad + 5 * k, rad]; };
// The cards this screen shows (open or closed), in the order they are drawn.
function cdShown() {
  const kids = cardTree(), out = [];
  const walk = p => { for (const c of kids.get(p) || []) { out.push(c); if (cdOpen(c)) walk(c.id); } };
  walk('');
  return out;
}
export function cdGrab(x, y, k) {
  const list = role.host ? cdOpenShown() : cdShown();
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i], r = c.r1, xb = cdCloseAt(c, k);
    if (c.anim) continue;
    if (!cdOpen(c)) {
      const ob = cdOpenAt(c, k);
      if (Math.hypot(x - ob[0], y - ob[1]) <= ob[2] + 3 * k) return { c, h: 'o' };
      continue;
    }
    if (Math.hypot(x - xb[0], y - xb[1]) <= xb[2] + 3 * k) return { c, h: 'x' };
    const cs = [[r[0], r[1]], [r[0] + r[2], r[1]], [r[0] + r[2], r[1] + r[3]], [r[0], r[1] + r[3]]];
    for (let j = 0; j < 4; j++) if (Math.hypot(x - cs[j][0], y - cs[j][1]) <= 12 * k) return { c, h: j };
  }
  return null;
}
// Does any point of the stroke land in box R?
function strokeMeets(s, R) {
  const p = s.pts, pad = s.w / 2;
  for (let i = 0; i + 1 < p.length; i += 2) if (inBox(p[i], p[i + 1], R, pad)) return true;
  return false;
}
// The teacher's card tool, dragged into a box (a.a to a.b, started on card a.lv or the board): a new card.
function cardMake(a) {
  const pa = a.lv && cards.has(a.lv) ? a.lv : '', par = pa ? cards.get(pa) : null;
  const B = par ? cdRectL(par) : [0, 0, PAGE_W, PAGE_H];
  const cx = v => clamp(v, B[0], B[0] + B[2]), cy = v => clamp(v, B[1], B[1] + B[3]);
  const x0 = cx(Math.min(a.a[0], a.b[0])), x1 = cx(Math.max(a.a[0], a.b[0])), y0 = cy(Math.min(a.a[1], a.b[1])), y1 = cy(Math.max(a.a[1], a.b[1]));
  const R = [x0, y0, x1 - x0, y1 - y0].map(r2);
  if (R[2] * cam.z < 8 || R[3] * cam.z < 8) return false;
  const id = 'K' + randCode(8), pg = page.cur;
  const inside = b => b[0] >= R[0] - 0.5 && b[1] >= R[1] - 0.5 && b[2] <= R[0] + R[2] + 0.5 && b[3] <= R[1] + R[3] + 0.5;
  const meets = b => b[0] <= R[0] + R[2] && b[2] >= R[0] && b[1] <= R[1] + R[3] && b[3] >= R[1];
  placed();
  const mv = { s: [], i: [], h: [], k: [] }, cps = { s: [], i: [], h: [] }, twin = new Map();
  // Pictures, graphs and windows: inside the box they go onto the card; across its edge, a copy goes on, cut off
  // at the edge (a shared browser tab can't be copied, so it stays on the board).
  for (const im of [...images.values()]) {
    if (im.pg !== pg || lvOf(im) !== pa) continue;
    const b = im.wg ? imReach(im) : [im.x, im.y, im.x + im.w, im.y + im.h];
    if (inside(b)) { im.lv = id; mv.i.push(im.id); continue; }
    if (im.live || !meets(b)) continue;
    const cp = { ...im, id: 'T:' + randCode(8), lv: id, kc: R.slice(), srcs: im.srcs.slice(), view: im.view && { ...im.view }, wg: wgCopy(im.wg) };
    if (!cp.wg) delete cp.wg;
    images.set(cp.id, cp);
    cps.i.push(cp);
    twin.set(im.id, cp);
  }
  for (const s of [...strokes.values()]) {
    if (s.pg !== pg || s.hid || lvOf(s) !== pa) continue;
    if (s.n) {
      // Writing on a picture goes with the picture; on a picture across the edge, a copy goes on the picture's copy.
      const cp = twin.get(s.im);
      if (cp && !cp.wg && strokeMeets(s, R)) {
        const o = { ...plain(s), id: s.by + ':' + randCode(8), on: cp.id };
        delete o.lv; delete o.kc;
        const n = mkStroke(o);
        strokes.set(n.id, n);
        cps.s.push(n);
      }
      continue;
    }
    if (inside(s.bb)) { s.lv = id; mv.s.push(s.id); continue; }
    if (!strokeMeets(s, R)) continue;
    const n = mkStroke({ ...plain(s), id: s.by + ':' + randCode(8), lv: id, kc: R });
    strokes.set(n.id, n);
    cps.s.push(n);
  }
  for (const sh of [...shapes.values()]) {
    if (sh.pg !== pg || lvOf(sh) !== pa) continue;
    const b = shapeBox(sh);
    if (inside(b)) { sh.lv = id; mv.h.push(sh.id); continue; }
    if (!meets(b)) continue;
    const n = cleanShape({ ...shCopy(sh), id: 'S' + randCode(8), lv: id, kc: R });
    if (n) { shapes.set(n.id, n); cps.h.push(n); }
  }
  // Cards inside the box go onto the new card.
  for (const k of cards.values()) {
    const kp = k.pa && cards.has(k.pa) ? k.pa : '';
    if (k.pg === pg && kp === pa && inside([k.r0[0], k.r0[1], k.r0[0] + k.r0[2], k.r0[1] + k.r0[3]])) { k.pa = id; mv.k.push(k.id); }
  }
  const c = { id, pg, pa, r0: R, r1: R.slice(), ot: false, os: false, anim: null };
  const m = Math.max(80, Math.min(R[2], R[3]) * 0.25);
  c.r1 = cdFit([R[0] - m, R[1] - m, R[2] + 2 * m, R[3] + 2 * m], c);
  cards.set(id, c);
  hostBroadcast({ t: 'card', c: cardWire(c) });
  if (mv.s.length || mv.i.length || mv.h.length || mv.k.length) hostBroadcast({ t: 'lvset', to: id, ...mv });
  if (cps.s.length) shared.net.add(cps.s);
  for (const im of cps.i) imgNet.put(im);
  for (const s of cps.h) shNet.put(s);
  imgsChanged();
  // It opens, ready for more room (unless it was made on a closed card).
  if (!par || cdOpen(par)) cardOpen(c, true);
  save();
  return true;
}
// Move things onto card `to` ('' for the board): m.s strokes, m.i pictures, m.h shapes, m.k cards (by id).
export function lvSet(to, m) {
  const ids = k => (Array.isArray(m[k]) ? m[k].slice(0, 40000).map(String) : []);
  const put = o => { if (to) o.lv = to; else delete o.lv; };
  for (const id of ids('s')) { const s = strokes.get(id); if (s) put(s); }
  for (const id of ids('i')) { const im = images.get(id); if (im) put(im); }
  for (const id of ids('h')) { const s = shapes.get(id); if (s) put(s); }
  for (const id of ids('k')) { const c = cards.get(id); if (c && c.id !== to) c.pa = to; }
  imgsChanged();
}
// A card is deleted: what is on it goes back onto what it was on (the copies of things that crossed its edge go,
// since the things themselves are still there).
export function cardDelete(id) {
  const c = cards.get(id);
  if (!c) return;
  const to = c.pa && cards.has(c.pa) ? c.pa : '';
  const mv = { s: [], i: [], h: [], k: [] }, gone = { s: [], i: [], h: [] };
  placed();
  for (const im of images.values()) if (im.lv === id) (im.kc ? gone.i : mv.i).push(im.id);
  const goneImg = new Set(gone.i);
  for (const s of strokes.values()) {
    if (s.n) { if (goneImg.has(s.on)) gone.s.push(s); continue; }
    if (s.lv === id) { if (s.kc) gone.s.push(s); else mv.s.push(s.id); }
  }
  for (const sh of shapes.values()) if (sh.lv === id) (sh.kc ? gone.h : mv.h).push(sh.id);
  for (const k of cards.values()) if (k.pa === id) mv.k.push(k.id);
  lvSet(to, mv);
  for (const s of gone.s) strokes.delete(s.id);
  for (const i of gone.i) { images.delete(i); dropEls(i); }
  for (const h of gone.h) shapes.delete(h);
  cards.delete(id);
  hostBroadcast({ t: 'lvset', to, ...mv });
  if (gone.s.length) shared.net.remove(gone.s);
  if (gone.i.length) imgNet.del(gone.i);
  if (gone.h.length) shNet.del(gone.h);
  hostBroadcast({ t: 'carddel', ids: [id] });
  clearSel();
  imgsChanged();
  save();
  shared.dirty = true;
  toast(to ? 'Deleted the card. What was on it is back on the card it was on.' : 'Deleted the card. What was on it is back on the board.', 3500);
}
function regionPoly(a) {
  if (a.poly && a.poly.length >= 6) return a.poly.map(r2);
  const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), x1 = Math.max(a.a[0], a.b[0]), y1 = Math.max(a.a[1], a.b[1]);
  return [x0, y0, x1, y0, x1, y1, x0, y1].map(r2);
}
export function regionDone(a, tl) {
  shared.dirty = true;
  const poly = regionPoly(a), b = polyBB(poly);
  if ((b[2] - b[0]) * cam.z < 8 || (b[3] - b[1]) * cam.z < 8) {
    // A tap with the card tool: the card there, and what to do with it.
    if (tl === 'card') {
      const id = lvAt(a.a[0], a.a[1]);
      if (id) cardMenuShow(id, a.a[0], a.a[1]);
      else toast('Drag a box round part of the board to make a card, or tap a card to open or close it.', 3500);
    }
    return;
  }
  if (tl === 'cover') {
    // Hiding goes back to the tool from before; the card tool stays on, for more cards.
    shared.fromPen = a.byPen;
    try { setTool(regionBack || 'pen'); } finally { shared.fromPen = false; }
    const c = { id: 'C' + randCode(8), pg: page.cur, poly };
    covers.set(c.id, c);
    hostBroadcast({ t: 'cover', c });
    save();
    toast('Hidden from your student. Press Reveal when it is time.', 3000);
    return;
  }
  if (cardMake(a)) toast('Made a card. Drag its corners for more room; tap it with the card tool to close it.', 4000);
}
function revealCover(id) {
  if (!covers.delete(id)) return;
  hostBroadcast({ t: 'uncover', id });
  save();
  shared.dirty = true;
}
const polyBB = p => {                     // [x0, y0, x1, y1]
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 1 < p.length; i += 2) { b[0] = Math.min(b[0], p[i]); b[1] = Math.min(b[1], p[i + 1]); b[2] = Math.max(b[2], p[i]); b[3] = Math.max(b[3], p[i + 1]); }
  return b;
};
// The card tool's menu for one card, beside it (on the board: it moves with it).
export var cardMenu = null;                 // { id, x, y } in board units (var: setTool can run before this line)
shared.cardHow = () => {};              // the Cards tool's how-to (filled in with the toolbar)
function cardMenuShow(id, x, y) {
  const m = $('#card-menu'), c = cards.get(id);
  if (!c) return;
  cardMenu = { id, x, y };
  const open = cdOpen(c);
  $('.card-m-t', m).textContent = open ? 'This card is open' : c.os ? "Open on your student's screen" : 'This card';
  $('.card-m-open', m).textContent = open ? 'Close it' : 'Open it';
  m.hidden = false;
  placeCardMenu();
  shared.dirty = true;
}
export function cardMenuHide() { cardMenu = null; const m = $('#card-menu'); if (m) m.hidden = true; }
export function placeCardMenu() {
  const m = $('#card-menu');
  if (!cardMenu || m.hidden) return;
  const c = cards.get(cardMenu.id);
  if (!c) { cardMenuHide(); return; }
  const r = m.getBoundingClientRect(), g = 12, b = cdRect(c);
  // Beside its right edge, level with its top; else beside its left edge; else beside the tap.
  let x = (b[0] + b[2] - cam.x) * cam.z + g, y = (b[1] - cam.y) * cam.z;
  if (x + r.width > shared.W - 8) x = (b[0] - cam.x) * cam.z - g - r.width;
  if (x < 8) { x = (cardMenu.x - cam.x) * cam.z + g; y = (cardMenu.y - cam.y) * cam.z - r.height / 2; }
  m.style.left = clamp(x, 8, Math.max(8, shared.W - r.width - 8)) + shared.cvL + 'px';
  m.style.top = clamp(y, 8, Math.max(8, shared.H - r.height - 8)) + shared.cvT + 'px';
}
function polyPath(c, p) {
  c.beginPath();
  c.moveTo(p[0], p[1]);
  for (let i = 2; i + 1 < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
  c.closePath();
}
// What is on each card (and on the board, ''), on this page: { imgs, shs, loose }.
export function lvBuckets(ink) {
  const B = new Map(), get = lv => { let b = B.get(lv); if (!b) B.set(lv, b = { imgs: [], shs: [], loose: [] }); return b; };
  for (const im of images.values()) if (im.pg === page.cur) get(lvOf(im)).imgs.push(im);
  for (const s of shapes.values()) if (s.pg === page.cur) get(lvOf(s)).shs.push(s);
  for (const s of ink.loose) get(lvOf(s)).loose.push(s);
  return B;
}
// What is on one card (or the board), layer by layer: each picture with the writing on it (cut off at the
// picture's edges), the shapes, the writing; then the cards on it.
export function drawLevel(c, v, minW, only, lv, ink, B, kids) {
  const b = B.get(lv), n = lyCount();
  const clipTo = r => { c.save(); c.beginPath(); c.rect(r[0], r[1], r[2], r[3]); c.clip(); };
  if (b) for (let L = 0; L < n; L++) {
    if (only !== null && L !== only) continue;
    const one = n === 1, onLists = [];
    for (const im of b.imgs) {
      if (!one && lyOf(im) !== L) continue;
      // Writing on a graph's equations goes on top of everything in this layer (its list may hang below the
      // graph, or sit in a window of its own); it cuts itself off at the list.
      if (isGraph(im)) { const keys = listKeys(im), l = ink.on.get(im.id); if (l) for (const s of l) if (keys.has(s.ok)) onLists.push(s); }
      if (v) { const q = im.wg ? imReach(im) : [im.x, im.y, im.x + im.w, im.y + im.h]; if (q[0] > v[2] || q[1] > v[3] || q[2] < v[0] || q[3] < v[1]) continue; }
      if (im.kc) clipTo(im.kc);
      drawImage(c, im);
      const list = isGraph(im) ? (ink.on.get(im.id) || []).filter(s => !listKeys(im).has(s.ok)) : ink.on.get(im.id);
      if (list && list.length) {
        clipTo([im.x, im.y, im.w, im.h]);
        drawStrokes(c, v, list, minW);
        c.restore();
      }
      if (im.kc) c.restore();
    }
    if (onLists.length) drawStrokes(c, v, onLists, minW);
    for (const s of b.shs) {
      if (!one && lyOf(s) !== L) continue;
      if (s.kc) clipTo(s.kc);
      drawShape(c, s);
      if (s.kc) c.restore();
    }
    drawStrokes(c, v, one ? b.loose : b.loose.filter(s => lyOf(s) === L), minW);
  }
  for (const k of kids.get(lv) || []) drawCard(c, v, minW, only, k, ink, B, kids);
}
// One card: its paper (with a shadow while open), what is on it, cut off at its edge, and its outline.
function drawCard(c, v, minW, only, k, ink, B, kids) {
  const r = cdRect(k);
  if (v && (r[0] > v[2] || r[1] > v[3] || r[0] + r[2] < v[0] || r[1] + r[3] < v[1])) return;
  const z = c.getTransform().a || 1, px = c === shared.ctx ? shared.dpr : 1, big = cdOpen(k) || !!k.anim;
  c.save();
  if (only === null) {
    if (big) { c.shadowColor = 'rgba(29,27,46,.28)'; c.shadowBlur = 16 * (z > 0.2 ? px : 0.3); c.shadowOffsetY = 4 * (z > 0.2 ? px : 0.3); }
    c.fillStyle = onKraft ? KRAFT.page : '#fff';
    c.fillRect(r[0], r[1], r[2], r[3]);
    c.shadowColor = 'transparent';
  }
  c.beginPath(); c.rect(r[0], r[1], r[2], r[3]); c.clip();
  if (only === null) drawPaper(c, paperOf(page.cur), [r[0], r[1], r[0] + r[2], r[1] + r[3]], z / px);
  drawLevel(c, v, minW, only, k.id, ink, B, kids);
  c.restore();
  if (only !== null) return;
  c.save();
  c.lineWidth = px / z;
  c.strokeStyle = big ? 'rgba(29,27,46,.3)' : 'rgba(49,59,136,.42)';
  c.strokeRect(r[0], r[1], r[2], r[3]);
  c.restore();
  if (c === shared.ctx && cdOpen(k) && !k.anim && handlesOn()) drawCdHandles(c, k);
  if (c === shared.ctx && !cdOpen(k) && !k.anim && !role.host && cardUse()) drawCdOpenBtn(c, k);
}
// A student's closed card: a button in its top right that opens it (two arrows pointing out).
function drawCdOpenBtn(c, k) {
  const u = 1 / cam.z, [x, y, rad] = cdOpenAt(k, u), d = rad * 0.45, h = rad * 0.3;
  c.save();
  c.lineWidth = Math.min(2 * u, rad / 4); c.strokeStyle = '#313b88'; c.fillStyle = '#fff'; c.lineCap = 'round'; c.lineJoin = 'round';
  c.beginPath(); c.arc(x, y, rad, 0, Math.PI * 2); c.fill(); c.stroke();
  c.beginPath();
  c.moveTo(x - d, y + d); c.lineTo(x + d, y - d);
  c.moveTo(x + d - h, y - d); c.lineTo(x + d, y - d); c.lineTo(x + d, y - d + h);
  c.moveTo(x - d + h, y + d); c.lineTo(x - d, y + d); c.lineTo(x - d, y + d - h);
  c.stroke();
  c.restore();
}
// An open card's four corner dots (drag for more or less room) and its close button (top right).
function drawCdHandles(c, k) {
  const u = 1 / cam.z, r = k.r1;
  c.save();
  c.lineWidth = 2 * u; c.strokeStyle = '#313b88'; c.fillStyle = '#fff';
  for (const [x, y] of [[r[0], r[1]], [r[0] + r[2], r[1]], [r[0] + r[2], r[1] + r[3]], [r[0], r[1] + r[3]]]) {
    c.beginPath(); c.arc(x, y, 6 * u, 0, Math.PI * 2); c.fill(); c.stroke();
  }
  const [x, y, rad] = cdCloseAt(k, u), d = rad * 0.42;
  c.beginPath(); c.arc(x, y, rad, 0, Math.PI * 2); c.fill(); c.stroke();
  c.beginPath(); c.moveTo(x - d, y - d); c.lineTo(x + d, y + d); c.moveTo(x + d, y - d); c.lineTo(x - d, y + d);
  c.lineCap = 'round'; c.stroke();
  c.restore();
}
// On the teacher's screen, a card the student has open (and the teacher hasn't): see-through, with a dashed edge.
let ghostCv = null;
function drawGhosts(c, minW) {
  const kids = cardTree(), list = [];
  const walk = p => { for (const k of kids.get(p) || []) { if (k.os && !k.ot) list.push(k); else if (cdOpen(k)) walk(k.id); } };
  walk('');
  if (!list.length) return;
  if (!ghostCv) ghostCv = document.createElement('canvas');
  if (ghostCv.width !== shared.cv.width || ghostCv.height !== shared.cv.height) { ghostCv.width = shared.cv.width; ghostCv.height = shared.cv.height; }
  const g = ghostCv.getContext('2d'), T = c.getTransform(), z = T.a || 1, ink = inkOf(), B = lvBuckets(ink);
  for (const k of list) {
    const r = k.r1;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, ghostCv.width, ghostCv.height);
    g.setTransform(T);
    g.save(); g.beginPath(); g.rect(r[0], r[1], r[2], r[3]); g.clip();
    drawLevel(g, null, minW, null, k.id, ink, B, kids);
    g.restore();
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 0.45;
    c.drawImage(ghostCv, 0, 0);
    c.restore();
    c.save();
    c.setLineDash([7 * shared.dpr / z, 5 * shared.dpr / z]); c.lineWidth = 1.5 * shared.dpr / z; c.strokeStyle = 'rgba(49,59,136,.75)';
    c.strokeRect(r[0], r[1], r[2], r[3]);
    c.restore();
  }
}
export function drawCardsCovers(c, minW) {
  const z = c.getTransform().a || 1;              // canvas pixels per board unit here
  if (c === shared.ctx && role.host && cards.size) drawGhosts(c, minW);
  const t = now();
  const cover = (v, a) => {
    c.save();
    polyPath(c, v.poly);
    if (role.host) {
      c.fillStyle = 'rgba(110,100,170,.16)'; c.fill();
      c.setLineDash([8 / z * shared.dpr, 5 / z * shared.dpr]); c.lineWidth = 2 / z * shared.dpr; c.strokeStyle = 'rgba(90,80,150,.85)'; c.stroke();
    } else {
      c.globalAlpha = a;
      c.fillStyle = '#e6e3f0'; c.fill();
      c.lineWidth = 1.5 / z * shared.dpr; c.strokeStyle = '#b9b4d0'; c.stroke();
      const b = polyBB(v.poly), s = Math.min(b[2] - b[0], b[3] - b[1]) * 0.45;
      if (s * z / shared.dpr > 14) {
        c.fillStyle = '#9c97b8'; c.font = `700 ${Math.min(s, 140)}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText('?', (b[0] + b[2]) / 2, (b[1] + b[3]) / 2);
      }
    }
    c.restore();
  };
  drawTT(c);
  for (const v of covers.values()) if (v.pg === page.cur) cover(v, 1);
  for (const [id, f] of coverFades) {
    const a = 1 - (t - f.t0) / 800;
    if (a <= 0) { coverFades.delete(id); continue; }
    if (f.c.pg === page.cur) cover(f.c, a);
    shared.dirty = true;
  }
}
// The teacher's Reveal button at the top right of each hidden area on the page showing.
export function placeCoverBtns() {
  const box = $('#cover-btns');
  if (!box) return;
  const list = [...covers.values()].filter(v => v.pg === page.cur);
  for (const b of [...box.children]) if (!covers.has(b.dataset.id) || covers.get(b.dataset.id).pg !== page.cur) b.remove();
  for (const v of list) {
    let b = box.querySelector(`[data-id="${v.id}"]`);
    if (!b) {
      b = el('button', { type: 'button', class: 'cover-btn', 'data-id': v.id, title: 'Show this to your student (it fades away for them)' }, 'Reveal');
      b.addEventListener('pointerdown', e => e.stopPropagation());
      b.addEventListener('click', () => revealCover(v.id));
      box.append(b);
    }
    const bb = polyBB(v.poly);
    b.style.left = Math.round(clamp((bb[2] - cam.x) * cam.z + shared.cvL - b.offsetWidth, 4, innerWidth - b.offsetWidth - 4)) + 'px';
    b.style.top = Math.round(Math.max((bb[1] - cam.y) * cam.z + shared.cvT - b.offsetHeight - 4, shared.cvT + 4)) + 'px';
  }
}

// Students: work done while the teacher was away, letting them in, following and sharing views
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { hostBroadcast, hostSendTo, sendStrokes } from './connection.js?v=51';
import { shared } from './shared.js?v=51';
import { LOG, MAX_Z, MIN_Z, TAB_H } from './settings.js?v=51';
import { $, $$, clamp, el, num } from './helpers.js?v=51';
import { cam, page, role, shown, strokes } from './board-state.js?v=51';
import { place, placed, srcKey } from './strokes.js?v=51';
import { setCam, toWorld } from './view.js?v=51';
import { clipSheet, drawStrokes } from './layers.js?v=51';
import { clearSel } from './selection.js?v=51';
import { removeStrokes } from './clipboard.js?v=51';
import { images, SRC_RE } from './pictures.js?v=51';
import { pushUndo } from './pen-path.js?v=51';
import { shapes, shCopy } from './shapes.js?v=51';
import { tt, ttWire } from './times-tables.js?v=51';
import { cards, cardWire, covers } from './cards.js?v=51';
import { shApply } from './skill-check.js?v=51';
import { forStudents, liveMsgs } from './shared-tab.js?v=51';
import { updateToolbar } from './toolbar.js?v=51';
import { toast } from './pages.js?v=51';
import { lsWire, tmWire } from './time.js?v=51';
import { rm, students } from './remarkable.js?v=51';
import { previewSync, pvWins, stuPicsAllowed } from './host.js?v=51';
import { save, setPage } from './adding-files.js?v=51';
import { refreshPanel, selectStudent, setPanel } from './teacher-panel.js?v=51';

// ---------- work a student did while the teacher was away ----------
export const reviews = new Map();         // sid -> { st, list: [strokes, not on the board yet] }
let review = null, reviewAfter = true;
export function showReview() {
  if (!review || !reviews.has(review.st.sid)) review = reviews.values().next().value || null;
  const box = $('#review');
  box.hidden = !review;
  if (!review) { shared.dirty = true; return; }
  placed();
  for (const s of review.list) if (s.n) place(s);
  const pgs = [...new Set(review.list.map(s => s.pg + 1))].sort((a, b) => a - b);
  $('#rv-text').textContent = `${review.st.name} worked on this board while you were away: ${review.list.length} mark${review.list.length > 1 ? 's' : ''} on page ${pgs.join(', ')}.`;
  for (const b of $$('#rv-view button')) b.setAttribute('aria-pressed', String((b.dataset.after === '1') === reviewAfter));
  $('#rv-go').hidden = pgs.includes(page.cur + 1);
  shared.dirty = true;
}
function reviewDone(keep) {
  const r = review;
  if (!r) return;
  reviews.delete(r.st.sid);
  review = null;
  if (keep) {
    const list = r.list.filter(s => !strokes.has(s.id));
    for (const s of list) strokes.set(s.id, s);
    if (list.length) {
      sendStrokes(m => hostBroadcast(m), list);
      pushUndo({ type: 'add', ids: list.map(s => s.id) });
      save();
    }
    hostSendTo(r.st, { t: 'awayok' });
    toast(`Added ${r.st.name}'s work to the board.`, 2500);
  } else {
    hostSendTo(r.st, { t: 'awayno' });
    toast(`Left ${r.st.name}'s work off the board.`, 2500);
  }
  reviewAfter = true;
  showReview();
}
// Drawn on top while the teacher looks at it ("After").
export function drawReview(c) {
  if (!role.host || !review || !reviewAfter) return;
  const list = review.list.filter(s => s.pg === page.cur && !s.hid);
  if (!list.length) return;
  c.save();
  clipSheet(c);
  drawStrokes(c, null, list);
  c.restore();
}
export function buildReview() {
  for (const b of $$('#rv-view button')) b.addEventListener('click', () => { reviewAfter = b.dataset.after === '1'; showReview(); });
  $('#rv-ok').addEventListener('click', () => reviewDone(true));
  $('#rv-no').addEventListener('click', async () => { if (await window.RTNAsk.ask(`Discard ${review ? review.st.name + "'s" : 'this'} work? It can't be brought back.`, { ok: 'Discard', danger: true })) reviewDone(false); });
  $('#rv-go').addEventListener('click', () => { if (review) setPage(review.list[0].pg); });
  $('#review').addEventListener('pointerdown', e => e.stopPropagation());
}

// ---------- a light board first, for slow internet ----------
// A big picture page goes out first as a small copy, so the board opens quickly even on slow wifi;
// the sharp page follows on its own, a little at a time, without holding up the writing.
const BIG_SRC = 150000, PREVIEW_PX = 1000;
const previews = new Map();        // full page -> its small copy (or the page itself, when small already)
function previewOf(src) {
  if (src.length < BIG_SRC) return Promise.resolve(src);
  let p = previews.get(src);
  if (p) return p;
  p = new Promise(done => {
    const e = new Image();
    e.onload = () => {
      try {
        const k = Math.min(1, PREVIEW_PX / Math.max(e.naturalWidth, e.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(e.naturalWidth * k)); c.height = Math.max(1, Math.round(e.naturalHeight * k));
        const x = c.getContext('2d');
        let out = '';
        x.drawImage(e, 0, 0, c.width, c.height);
        out = c.toDataURL('image/webp', 0.6);
        if (!out.startsWith('data:image/webp')) {       // a browser without WebP: JPEG, on white
          x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
          out = c.toDataURL('image/jpeg', 0.65);
        }
        done(SRC_RE.test(out) && out.length < src.length * 0.7 ? out : src);
      } catch { done(src); }
    };
    e.onerror = () => done(src);
    e.src = src;
  });
  previews.set(src, p);
  if (previews.size > 400) previews.delete(previews.keys().next().value);
  return p;
}
// Send pictures to one student: small copies now, sharp pages queued behind. A page goes to each student once:
// a copy of a picture (or another picture with the same page) only names the pages the student already has (refs).
export async function sendImgs(st, list) {
  const conn = st.conn;
  if (!st.have) st.have = new Set();
  for (const im of list) {
    if (!im.srcs.length) { hostSendTo(st, { t: 'img', img: forStudents(im) }); continue; }
    const keys = im.srcs.map(srcKey);
    const small = await Promise.all(im.srcs.map((v, i) => (st.have.has(keys[i]) ? v : previewOf(v))));
    if (st.conn !== conn) return;
    const srcs = [], sharp = [], refs = [];
    im.srcs.forEach((v, i) => {
      const k = keys[i];
      if (st.have.has(k)) { srcs.push(''); refs.push([i, k]); return; }
      st.have.add(k);
      srcs.push(small[i]);
      if (small[i] !== v) { sharp.push([i, k]); st.q.push({ k, src: v }); }
    });
    hostSendTo(st, { t: 'img', img: { ...forStudents(im), srcs }, ...(sharp.length ? { keys: sharp } : {}), ...(refs.length ? { refs } : {}) });
  }
  pump(st);
}
const anyHolds = k => [...images.values()].some(im => im.srcs.some(v => srcKey(v) === k));
// One sharp page at a time, only while little is waiting to go: a ping or a stroke never waits behind a whole PDF.
function pump(st) {
  clearTimeout(st.pumpT);
  const c = st.conn;
  if (!c || !c.open) { st.q = []; return; }
  const waiting = () => ((c.dataChannel && c.dataChannel.bufferedAmount) || 0) + (c.bufferSize || 0) * 16000;
  while (st.q.length && waiting() < 256000) {
    // The sharp page, for every picture showing it; if none still does, it is forgotten, so it goes again if needed.
    const j = st.q.shift();
    if (anyHolds(j.k)) hostSendTo(st, { t: 'imgsrc', k: j.k, src: j.src });
    else if (st.have) st.have.delete(j.k);
  }
  if (st.q.length || waiting() > 0) { st.pumpT = setTimeout(() => pump(st), 250); return; }
  if (st.loading) { st.loading = false; hostSendTo(st, { t: 'loaded' }); refreshPanel(); }
}

export async function welcome(st) {
  const conn = st.conn;
  st.q = []; st.have = new Set(); st.loading = true;
  hostSendTo(st, { t: 'welcome', settings: st.settings, color: st.color, ptrs: shared.showPtrs, pics: stuPicsAllowed(), cv: String(shared.hostOpts.canvas || shared.hostOpts.title || shared.room), page: { cur: page.cur, count: page.count, paper: page.paper, lys: page.lys } });
  // Pictures first, so writing on them lands right: this page's first, then the rest.
  for (const c of cards.values()) hostSendTo(st, { t: 'card', c: cardWire(c) });
  const pics = [...images.values()];
  await sendImgs(st, [...pics.filter(im => im.pg === page.cur), ...pics.filter(im => im.pg !== page.cur)]);
  if (st.conn !== conn) return;
  sendStrokes(m => hostSendTo(st, m), [...strokes.values()]);
  for (const s of shapes.values()) hostSendTo(st, { t: 'shape', s });
  for (const c of covers.values()) hostSendTo(st, { t: 'cover', c });
  if (tt) hostSendTo(st, { t: 'tt', s: ttWire() });
  for (const [id, m] of liveMsgs) { const im = images.get(id); if (im && im.live) hostSendTo(st, m); }
  hostSendTo(st, { t: 'time', tm: tmWire() });
  hostSendTo(st, { t: 'lesson', ls: lsWire() });
  if (st.view && !st.settings.follow) sendView(st); else placeAtMyView(st, !st.settings.follow);
}

export function knock(st) {
  setPanel(true);
  toast(`${st.name} wants to join. Let them in from the Students panel.`, 6000);
  chime();
  refreshPanel();
}

let audio;
export function chime() {
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    const t = audio.currentTime;
    for (const [f, d] of [[660, 0], [880, 0.14]]) {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + d);
      g.gain.exponentialRampToValueAtTime(0.12, t + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.35);
      o.connect(g).connect(audio.destination);
      o.start(t + d); o.stop(t + d + 0.4);
    }
  } catch { /* sound is optional */ }
}

export function admit(st) {
  LOG('student', `${st.name} let in`);
  st.admitted = true;
  welcome(st);
  for (const p of pvWins.values()) if (!p.mirror) previewSync(p);
  selectStudent(st.sid);
  save();
}
export function deny(st) {
  hostSendTo(st, { t: 'denied' });
  const c = st.conn;
  students.delete(st.sid);
  setTimeout(() => { try { c && c.close(); } catch { /* fine */ } }, 300);
  refreshPanel();
}
export async function removeStudent(st) {
  if (!await window.RTNAsk.ask(`Remove ${st.name} from the classroom? Their writing stays on the board.`, { ok: 'Remove', danger: true })) return;
  hostSendTo(st, { t: 'kicked' });
  const c = st.conn;
  if (shared.shareSid === st.sid) setShare(st, false);
  students.delete(st.sid);
  if (shared.selected === st.sid) shared.selected = null;
  setTimeout(() => { try { c && c.close(); } catch { /* fine */ } }, 300);
  refreshPanel(); save(); shared.dirty = true;
}

// Student views are rectangles in board coordinates, shaped like their screen.
export function sendView(st) {
  if (!st.view) return;
  st.dragT = Date.now();
  hostSendTo(st, { t: 'setview', x: st.view.x, y: st.view.y, w: st.view.w });
}
// Bring a student to the teacher's view: the corner of their window lines up with the top-left corner of the
// reMarkable page (or of what the teacher can see), as big as fits. Their own buttons show as outlines in
// their box on the teacher's screen, so the teacher can see what those cover.
// whole: where a student starts, and Bring to my view: all of the teacher's screen (not just the reMarkable page),
// centered on it, so they see everything the teacher sees (and a little more, if their screen is a different shape).
export function placeAtMyView(st, whole = false) {
  const sw = st.sw || 400, sh = st.sh || 700;
  if (whole) {
    const R = { x: cam.x, y: cam.y, w: shared.W / cam.z, h: shared.H / cam.z };
    const k = clamp(Math.max(R.w / sw, R.h / sh), 1 / MAX_Z, 1 / MIN_Z);
    st.view = { x: R.x + (R.w - sw * k) / 2, y: R.y + (R.h - sh * k) / 2, w: sw * k, h: sh * k };
    sendView(st);
    shared.dirty = true;
    save();
    return;
  }
  const R = targetRect();
  const k = clamp(Math.min(R.w / sw, R.h / sh), 1 / MAX_Z, 1 / MIN_Z);   // board units per student pixel
  st.view = { x: R.x, y: R.y, w: sw * k, h: sh * k };
  sendView(st);
  shared.dirty = true;
  save();
}
// Students switched to "Follow" see exactly what the teacher's reMarkable page shows (or the teacher's view),
// and keep up as the teacher moves around.
let followT = 0, followTimer = null;
export function syncFollowers() {
  if (!role.host || followTimer) return;
  followTimer = setTimeout(() => {
    followTimer = null;
    followT = Date.now();
    for (const st of [...students.values(), ...pvWins.values()]) if (st.admitted && st.online && st.settings.follow) placeAtMyView(st);
  }, Math.max(0, 50 - (Date.now() - followT)));
}
export function setFollow(list, on) {
  for (const st of list) {
    st.settings.follow = on;
    hostSendTo(st, { t: 'settings', settings: st.settings });
    if (on && st.online) placeAtMyView(st);
  }
  refreshPanel();
  save();
}
// Write with one student at a time: what the teacher writes now is theirs, so they can erase it.
export function setShare(st, on) {
  for (const o of students.values()) {
    const want = !!(on && o === st);
    if (!!o.settings.share !== want) { o.settings.share = want; hostSendTo(o, { t: 'settings', settings: o.settings }); }
  }
  shared.shareSid = on ? st.sid : null;
  clearSel();
  updateShareBanner();
  refreshPanel();
  updateToolbar();
  save();
  if (on) toast(`Writing as ${st.name}. They can erase what you write now, and you can only erase their writing.`, 5000);
}
export function updateShareBanner() {
  if (!role.host) return;
  const st = shared.shareSid && students.get(shared.shareSid);
  const b = $('#banner');
  b.hidden = !st;
  if (!st) return;
  const stop = el('button', { type: 'button', class: 'banner-btn' }, 'Stop');
  stop.addEventListener('click', () => setShare(st, false));
  b.replaceChildren(el('span', {}, `✍ Writing as ${st.name}`), stop);
}
function targetRect() {
  if (rm.view) return rm.view;
  const tv = visibleView(), m = 12 / cam.z;
  return { x: tv.x + m, y: tv.y + m, w: tv.w - 2 * m, h: tv.h - 2 * m };
}
// The student's buttons and bars that sit over their board: [[x, y, w, h], ...] in their screen pixels.
export const cleanDev = d => (d && typeof d === 'object' ? { fine: !!d.fine, coarse: !!d.coarse,
  tb: d.tb && typeof d.tb === 'object' ? { v: !!d.tb.v, x: clamp(num(d.tb.x), 0, 1), y: clamp(num(d.tb.y), 0, 1) } : null } : null);
export const cleanUi = (u, w, h) => (Array.isArray(u) ? u.slice(0, 24).map(r => (Array.isArray(r) ? [
  clamp(num(r[0]), 0, w), clamp(num(r[1]), 0, h), clamp(num(r[2]), 0, w), clamp(num(r[3]), 0, h)] : null)).filter(r => r && r[2] > 0 && r[3] > 0) : null);
// The part of the teacher's screen not covered by the bars and the Students panel, in screen pixels.
// The part of the board not covered by the panels on the right (Students, and the teacher page's own).
export function visibleArea() {
  let right = 0;
  if (shared.W > 700) for (const p of document.querySelectorAll('.panel')) if (!p.hidden) right = Math.max(right, shared.W - (p.getBoundingClientRect().left - shared.cvL));
  return { x: 0, y: 56, w: shared.W - right, h: shared.H - 56 - 76 };
}
export function visibleView() {
  const a = visibleArea();
  return { x: cam.x + a.x / cam.z, y: cam.y + a.y / cam.z, w: a.w / cam.z, h: a.h / cam.z };
}
export function findStudent(st) {
  const v = st.view;
  if (!v) { toast(`${st.name} has not shown up on the board yet.`); return; }
  const a = visibleArea();
  const z = clamp(Math.min(a.w / (v.w * 1.08), (a.h - 2 * TAB_H) / (v.h * 1.04)), MIN_Z, MAX_Z);
  setCam(v.x + v.w / 2 - (a.x + a.w / 2) / z, v.y + v.h / 2 - (a.y + a.h / 2) / z, z);
}

function boxGeom(st) {
  const v = st.view;
  if (!v) return null;
  const x = (v.x - cam.x) * cam.z, y = (v.y - cam.y) * cam.z, w = v.w * cam.z, h = v.h * cam.z;
  let label = st.name;
  if (st.isRm) {
    if (!rm.bridge) label += ' (helper not running)';
    else if (!rm.pen) label += ' (not connected)';
  } else {
    if (st.settings.lockView) label += ' 🔒';
    if (st.settings.paused) label += ' ✋';
    if (!st.online) label += ' (offline)';
  }
  shared.ctx.font = '600 13px system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
  const tw = shared.ctx.measureText(label).width + 18;
  // Keep the name tab on screen (and on its box), so a box half off the screen can still be dragged.
  const tx = clamp(clamp(x, 4, shared.W - tw - 4), x, Math.max(x, x + w - tw));
  const ty = Math.min(Math.max(y - TAB_H, 56), Math.max(y - TAB_H, y + h - TAB_H));
  return { x, y, w, h, label, tab: { x: tx, y: ty, w: tw, h: TAB_H } };
}
export function boxList() {
  const list = [...students.values()].filter(st => st.admitted && st.view);
  return list;
}

// Every box with its geometry. Name tabs that would sit on top of each other are put side by side.
function boxGeoms() {
  const out = [];
  for (const st of boxList()) {
    const g = boxGeom(st);
    g.st = st;
    for (let moved = true; moved;) {
      moved = false;
      for (const o of out) {
        const a = o.tab, b = g.tab;
        if (Math.abs(a.y - b.y) < TAB_H && b.x < a.x + a.w + 3 && b.x + b.w > a.x) { b.x = a.x + a.w + 3; moved = true; }
      }
    }
    out.push(g);
  }
  return out;
}

export function drawBoxes() {
  for (const g of boxGeoms()) {
    const st = g.st;
    const sel = st.sid === shared.selected;
    shared.ctx.save();
    shared.ctx.globalAlpha = st.online ? 1 : 0.55;
    shared.ctx.fillStyle = st.color;
    shared.ctx.globalAlpha *= 0.05;
    shared.ctx.fillRect(g.x, g.y, g.w, g.h);
    shared.ctx.globalAlpha = st.online ? 1 : 0.55;
    shared.ctx.strokeStyle = st.color;
    shared.ctx.lineWidth = sel ? 3 : 2;
    shared.ctx.setLineDash(st.online ? [] : [7, 5]);
    shared.ctx.strokeRect(g.x, g.y, g.w, g.h);
    shared.ctx.setLineDash([]);
    if (st.ui && st.sw) {
      // What the student's own buttons cover on their screen.
      const k = g.w / st.sw;
      shared.ctx.save();
      shared.ctx.beginPath(); shared.ctx.rect(g.x, g.y, g.w, g.h); shared.ctx.clip();
      shared.ctx.lineWidth = 1.25;
      shared.ctx.setLineDash([4, 3]);
      for (const r of st.ui) {
        const x = g.x + r[0] * k, y = g.y + r[1] * k, w = r[2] * k, h = r[3] * k;
        shared.ctx.globalAlpha = (st.online ? 1 : 0.55) * 0.08;
        shared.ctx.fillRect(x, y, w, h);
        shared.ctx.globalAlpha = (st.online ? 1 : 0.55) * 0.7;
        shared.ctx.beginPath();
        if (shared.ctx.roundRect) shared.ctx.roundRect(x, y, w, h, Math.min(8, h / 2)); else shared.ctx.rect(x, y, w, h);
        shared.ctx.stroke();
      }
      shared.ctx.restore();
      shared.ctx.globalAlpha = st.online ? 1 : 0.55;
    }
    const t = g.tab;
    shared.ctx.beginPath();
    if (shared.ctx.roundRect) shared.ctx.roundRect(t.x, t.y, t.w, t.h, [6, 6, 0, 0]); else shared.ctx.rect(t.x, t.y, t.w, t.h);
    shared.ctx.fill();
    shared.ctx.fillStyle = '#fff';
    shared.ctx.textBaseline = 'middle';
    shared.ctx.fillText(g.label, t.x + 9, t.y + t.h / 2 + 1);
    for (const [cx, cy] of corners(g)) {
      shared.ctx.fillStyle = '#fff';
      shared.ctx.fillRect(cx - 6, cy - 6, 12, 12);
      shared.ctx.lineWidth = 2;
      shared.ctx.strokeRect(cx - 6, cy - 6, 12, 12);
    }
    shared.ctx.restore();
  }
}
const corners = g => [[g.x, g.y], [g.x + g.w, g.y], [g.x + g.w, g.y + g.h], [g.x, g.y + g.h]];   // tl, tr, br, bl

export function hitBox(p) {
  if (!p) return null;
  const list = boxGeoms();
  // Selected box first, then the most recent.
  list.sort((a, b) => (a.st.sid === shared.selected) - (b.st.sid === shared.selected));
  for (let i = list.length - 1; i >= 0; i--) {
    const g = list[i], st = g.st, t = g.tab;
    if (p.x >= t.x && p.x <= t.x + t.w && p.y >= t.y && p.y <= t.y + t.h) return { st, mode: 'move' };
    const cs = corners(g);
    for (let c = 0; c < 4; c++) if (Math.abs(p.x - cs[c][0]) <= 13 && Math.abs(p.y - cs[c][1]) <= 13) return { st, mode: 'resize', corner: c };
  }
  return null;
}

export function boxStart(hit, sp, base) {
  selectStudent(hit.st.sid);
  return { ...base, kind: 'box', st: hit.st, mode: hit.mode, corner: hit.corner, sx: sp.x, sy: sp.y, v0: { ...hit.st.view }, lastSend: 0 };
}
export function moveBox(a, sx, sy) {
  const { st, v0 } = a;
  const v = st.view;
  if (a.mode === 'move') {
    v.x = v0.x + (sx - a.sx) / cam.z;
    v.y = v0.y + (sy - a.sy) / cam.z;
  } else {
    // Resize around the opposite corner, keeping the shape of the student's screen.
    const r = v0.h / v0.w, c = a.corner;
    const ax = c === 0 || c === 3 ? v0.x + v0.w : v0.x;
    const ay = c === 0 || c === 1 ? v0.y + v0.h : v0.y;
    const [px, py] = toWorld(sx, sy);
    const w = clamp(Math.max(Math.abs(px - ax), Math.abs(py - ay) / r), (st.sw || 400) / MAX_Z, (st.sw || 400) / MIN_Z);
    const h = w * r;
    v.w = w; v.h = h;
    v.x = c === 0 || c === 3 ? ax - w : ax;
    v.y = c === 0 || c === 1 ? ay - h : ay;
  }
  st.dragT = Date.now();
  shared.dirty = true;
  if (Date.now() - a.lastSend > 40) { a.lastSend = Date.now(); sendView(st); }
}

export async function clearBoard() {
  // Only the writing: pictures and PDFs stay where they are.
  placed();
  const list = [...strokes.values()].filter(shown), shs = role.host ? [...shapes.values()].filter(s => s.pg === page.cur) : [];
  if (!list.length && !shs.length) { toast('There is no writing on this page.'); return; }
  if (!await window.RTNAsk.ask(`Clear all the writing and math tools on page ${page.cur + 1} for everyone? Pictures and PDFs stay. You can undo this.`, { ok: 'Clear', danger: true })) return;
  const parts = [];
  if (list.length) parts.push(removeStrokes(list));
  if (shs.length) {
    const before = shs.map(s => ({ id: s.id, sh: shCopy(s) })), after = shs.map(s => ({ id: s.id, sh: null }));
    shApply(after);
    parts.push({ type: 'shapes', before, after });
  }
  clearSel();
  pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
}

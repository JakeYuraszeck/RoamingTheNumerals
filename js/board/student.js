// The student's side: connecting to the teacher, and messages from the teacher
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './teacher-panel.js?v=50';
import { shared } from './shared.js?v=50';
import {
  COLOR_SET, COLORS, MAX_PICTURE_PAGES, MAX_Z, MIN_Z, PREFIX, STUDENT_TOOLS, TEACHER,
} from './settings.js?v=50';
import { $, $$, clamp, cleanName, now, num, numArr, randCode } from './helpers.js?v=50';
import {
  awayIds, cam, lasers, locks, me, page, redoStack, role, strokes, undoStack, viewLocked,
} from './board-state.js?v=50';
import {
  addPts, cleanKey, cleanRect, imgsChanged, mkStroke, pageStore, plain, setPts, srcKey, srcKeys,
} from './strokes.js?v=50';
import { resize, setCam, setFramed } from './view.js?v=50';
import { lyMerge, pushLaser } from './layers.js?v=50';
import { cleanXf, moveStrokes, peerSelSet, setW, xfStrokes } from './selection.js?v=50';
import { cleanView, dropEls, images, imgEls, mkImage, SRC_RE } from './pictures.js?v=50';
import { awayKey, endAction, offerAway } from './pen-path.js?v=50';
import { cleanShape, shapes } from './shapes.js?v=50';
import { ttShow } from './times-tables.js?v=50';
import {
  cardMenu, cardMenuHide, cards, cardStates, cdApply, cdFit, cdOpen, cleanCard, cleanCover, coverFades, covers,
  lvSet,
} from './cards.js?v=50';
import { SK_FLASH } from './skill-check.js?v=50';
import { wgTake } from './widgets.js?v=50';
import { cleanLive, liveFrames, setLiveFrame } from './shared-tab.js?v=50';
import { orient, tbPos, updateToolbar } from './toolbar.js?v=50';
import { changePage, hideOverlay, overlay, rtcBroken, setStatus, toast } from './pages.js?v=50';
import { startApp } from './startup.js?v=50';
import { lsApply, tmApply } from './time.js?v=50';
import { sendStrokes, setSigEl, sigEl } from './connection.js?v=50';
import { cleanDev } from './students.js?v=50';
import { setStuPics } from './student-pictures.js?v=50';

// =====================================================================
// STUDENT
// =====================================================================
export const student = { connected: false, gone: false, peer: null, conn: null, retryT: null, slowT: null, tries: 0, lastMsg: 0, name: '', color: '', pendingView: null, cursor: null, cursorT: 0,
  seen: false, away: false, ptrs: false, ptrT: 0, ptrOn: false };
// Once a student has had a board, losing the teacher never covers it: it stays to look at, with a note on top.
function awayNote(text) {
  if (!student.seen) return false;
  hideOverlay();
  const b = $('#banner');
  b.hidden = false;
  b.textContent = text;
  return true;
}

export function send(m) {
  const c = student.conn;
  if (c && c.open) { try { c.send(m); } catch { /* the heartbeat will notice */ } }
}
export const studentNet = {
  begin(s) { send({ t: 'sbegin', s: plain(s) }); },
  pts(id, p) { send({ t: 'spts', id, p }); },
  remove(list) { send({ t: 'erase', ids: list.map(s => s.id) }); },
  add(list) { sendStrokes(send, list); },
  laser(k, p) { send({ t: 'laser', k, p }); },
  move(list, dx, dy) { send({ t: 'smove', ids: list.map(s => s.id), dx, dy }); },
  xf(list, k, ox, oy, dx, dy) { send({ t: 'sxf', ids: list.map(s => s.id), k, ox, oy, dx, dy }); },
  tool(t) { send({ t: 'tool', tool: t }); },
};

export function startStudent(name) {
  role.host = false;
  let sid = sessionStorage.getItem('rtn-class-sid');
  if (!sid) { sid = randCode(10); sessionStorage.setItem('rtn-class-sid', sid); }
  if (role.preview) sid = 'PV' + randCode(8);
  role.sid = sid;
  student.name = name;
  if (!role.preview) sessionStorage.setItem('rtn-class-joined', shared.room);
  startApp();
  setStatus('wait', 'Connecting…');
  overlay('Connecting…', `Finding ${TEACHER}'s classroom.`);
  if (!window.Peer) return;
  makePeer();
  setInterval(() => {
    // A phone that slept or switched apps can lose the connection without telling us.
    // Anything arriving counts, even a piece of a big picture, so slow internet isn't mistaken for a lost connection.
    if (student.conn && student.conn.open && Date.now() - student.lastMsg > 20000) {
      try { student.conn.close(); } catch { /* fine */ }
      lost();
    } else {
      send({ t: 'pong' });              // and the teacher hears from us even while pictures are still coming
      if (student.connected && Date.now() - student.lastMsg > 8000) studentSig(1);
    }
  }, 3000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!student.conn || !student.conn.open) sconnect();
    wakeLock();
  });
}

// While joining is slow, say so, kindly, instead of spinning in silence.
// The same bars the teacher sees, by the status note.
function studentSig(q) {
  let e = $('#sig');
  if (!e) { e = sigEl(0); e.id = 'sig'; $('#status').append(e); }
  setSigEl(e, student.connected ? clamp(q, 0, 3) : 0);
}
function slowNote(text) {
  if (student.connected || student.gone) return;
  if (!awayNote(text)) overlay('Still connecting…', text);
}
function makePeer() {
  if (student.peer && !student.peer.destroyed) { try { student.peer.destroy(); } catch { /* fine */ } }
  const peer = new Peer({ debug: 0 });
  student.peer = peer;
  // The first step (finding the classroom service) can be slow on poor wifi: wait, then start again.
  clearTimeout(student.slowT);
  student.slowT = setTimeout(() => {
    if (student.peer !== peer || peer.open) return;
    slowNote('Your internet seems slow. Still trying… This can take up to a minute.');
    student.slowT = setTimeout(() => { if (student.peer === peer && !peer.open && !student.gone) makePeer(); }, 22000);
  }, 8000);
  peer.on('open', () => { if (student.peer === peer) { clearTimeout(student.slowT); sconnect(); } });
  peer.on('error', err => {
    if (student.gone || student.peer !== peer) return;
    if (err.type === 'peer-unavailable') {
      student.conn = null;
      student.connected = false;
      setStatus('wait', `Waiting for ${TEACHER}`);
      if (!awayNote(student.away ? `${TEACHER} closed this board. You can keep working on it: ${TEACHER} sees your work when this board opens again.` : `Waiting for ${TEACHER}… You can still look around the board.`))
        overlay(`Waiting for ${TEACHER} to let you in…`, `${TEACHER} hasn't opened today's board yet. You'll join as soon as it opens.`);
      clearTimeout(student.retryT);
      student.retryT = setTimeout(sconnect, 3000);
    } else if (err.type === 'browser-incompatible') {
      student.gone = true;
      rtcBroken();
    } else {
      lost();
    }
  });
}

function sconnect() {
  clearTimeout(student.retryT);
  if (student.gone) return;
  const peer = student.peer;
  if (!peer || peer.destroyed) { makePeer(); return; }
  if (peer.disconnected) { try { peer.reconnect(); } catch { /* fine */ } student.retryT = setTimeout(sconnect, 4000); return; }
  if (!peer.open) { student.retryT = setTimeout(sconnect, 1000); return; }
  if (student.conn) { try { student.conn.close(); } catch { /* fine */ } }
  const c = peer.connect(PREFIX + shared.room, { reliable: true, metadata: { sid: role.sid, name: student.name, ...(role.preview ? { preview: true, of: role.of } : {}) } });
  student.conn = c;
  student.tries++;
  clearTimeout(student.slowT);
  student.slowT = setTimeout(() => {
    if (student.conn === c && !c.open) slowNote(student.tries > 1
      ? 'On slow wifi this can take up to a minute. Moving closer to the router can help.'
      : 'Your internet seems slow. Still trying…');
  }, 8000);
  c.on('open', () => {
    if (student.conn !== c) return;
    clearTimeout(student.retryT); clearTimeout(student.slowT);
    student.lastMsg = Date.now();
    // Every piece that arrives shows the line is alive, even halfway through a big picture.
    if (c.dataChannel) c.dataChannel.addEventListener('message', () => { if (student.conn === c) student.lastMsg = Date.now(); });
    c.send({ t: 'hello', sid: role.sid, name: student.name, sw: shared.W, sh: shared.H, ui: myUi(), tz: myTz(), dev: myDev(), ...(role.preview ? { preview: true, of: role.of } : {}) });
  });
  c.on('data', m => { if (student.conn === c) onStudentData(m); });
  c.on('close', () => { if (student.conn === c) lost(); });
  c.on('error', () => { if (student.conn === c) lost(); });
  // Each try waits longer before giving up: 15 s, then 25, 35, up to 45.
  student.retryT = setTimeout(() => { if (student.conn === c && !c.open) { try { c.close(); } catch { /* fine */ } lost(); } }, Math.min(45000, 5000 + student.tries * 10000));
}

function lost() {
  if (student.gone) return;
  student.connected = false;
  studentSig(0);
  student.conn = null;
  shared.act = null;
  setStatus('wait', student.away ? `${TEACHER} left the board` : 'Reconnecting…');
  if (!awayNote(student.away ? `${TEACHER} closed this board. You can keep working on it: ${TEACHER} sees your work when this board opens again.` : 'Reconnecting… You can still look around the board.'))
    overlay(student.seen ? 'Reconnecting…' : 'Still connecting…', !student.seen || student.tries > 2
      ? 'Your internet seems slow. Still trying… This can take up to a minute.' : `Lost the connection to ${TEACHER}'s classroom. Trying again…`);
  clearTimeout(student.retryT); clearTimeout(student.slowT);
  // Wait a little longer after each failed try, so a struggling connection isn't flooded.
  student.retryT = setTimeout(sconnect, Math.min(8000, 1500 * Math.max(1, student.tries)));
}

function leave(title, text) {
  student.gone = true;
  student.connected = false;
  clearTimeout(student.retryT);
  sessionStorage.removeItem('rtn-class-joined');
  try { student.peer.destroy(); } catch { /* fine */ }
  setStatus('bad', 'Not connected');
  overlay(title, text, ['Back to the start', () => { location.href = location.pathname; }], false);
}

function onStudentData(m) {
  if (!m || typeof m !== 'object') return;
  student.lastMsg = Date.now();
  switch (m.t) {
    case 'ping': send({ t: 'pong', ts: m.ts }); studentSig(Math.round(num(m.q))); return;
    case 'waiting':
      student.tries = 0;
      setStatus('wait', 'Waiting to be let in');
      if (!awayNote(`Waiting for ${TEACHER} to let you in to the next board…`)) overlay(`Waiting for ${TEACHER} to let you in…`, 'Hang tight. This usually takes a few seconds.');
      return;
    case 'bye': student.away = true; awayIds.clear(); return;
    case 'awayok': localStorage.removeItem(awayKey()); toast(`${TEACHER} kept the work you did on your own.`, 4000); return;
    case 'awayno': localStorage.removeItem(awayKey()); toast(`${TEACHER} looked at your work and cleared it this time.`, 4000); return;
    case 'ptrs': student.ptrs = !!m.on; if (!student.ptrs) student.ptrOn = false; return;
    case 'welcome':
      strokes.clear(); lasers.clear(); images.clear(); imgEls.clear(); srcKeys.clear(); undoStack.length = 0; redoStack.length = 0;
      tmApply({ on: false });
      lsApply(null);
      shapes.clear(); covers.clear(); coverFades.clear(); cards.clear(); ttShow(null);
      imgsChanged();
      if (m.page) changePage(num(m.page.cur), num(m.page.count, 1), m.page.paper, m.page.lys);
      student.color = m.color || '';
      student.cv = typeof m.cv === 'string' ? m.cv.slice(0, 120) : '';
      awayIds.clear();
      setTimeout(offerAway, 400);
      student.connected = true;
      shared.selSent = '';                       // (what this side has selected goes again)
      student.seen = true;
      student.away = false;
      student.ptrs = !!m.ptrs;
      applySettings(m.settings);
      setStuPics(!!m.pics);
      hideOverlay();
      student.tries = 0;
      setStatus('ok', `With ${TEACHER}`);
      wakeLock();
      break;
    case 'denied': leave('Not right now', `${TEACHER} didn't let you in this time. Check with ${TEACHER}, then try again.`); return;
    case 'kicked': leave('You have left the classroom', `${TEACHER} closed your spot on the board. Thanks for working with me!`); return;
    case 'add': for (const o of m.strokes || []) if (!strokes.has(o.id)) strokes.set(o.id, mkStroke(o)); break;
    case 'begin': if (m.s && !strokes.has(m.s.id)) { const s = mkStroke(m.s); strokes.set(s.id, s); } break;
    case 'pts': { const s = strokes.get(m.id); if (s) addPts(s, numArr(m.p), m.ws ? numArr(m.ws) : null); break; }
    case 'repts': { const s = strokes.get(m.id); if (s) { setW(s, m.w); setPts(s, numArr(m.p), m.ws ? numArr(m.ws) : null); } break; }
    case 'move': moveStrokes((m.ids || []).map(id => strokes.get(id)).filter(Boolean), num(m.dx), num(m.dy)); break;
    case 'xf': { const x = cleanXf(m); xfStrokes((m.ids || []).map(id => strokes.get(id)).filter(Boolean), x.k, x.ox, x.oy, x.dx, x.dy); break; }
    case 'cursor': student.cursor = m.off ? null : [num(m.x), num(m.y)]; student.cursorT = now(); break;
    case 'remove':
      for (const id of m.ids || []) {
        strokes.delete(id);
        if (shared.act && shared.act.kind === 'draw' && shared.act.s.id === id) shared.act = { kind: 'none' };
      }
      break;
    case 'settings': applySettings(m.settings); break;
    case 'img': {
      const o = m.img && typeof m.img === 'object' ? { ...m.img } : null;
      if (!o) break;
      if (Array.isArray(o.srcs)) {
        // Small copies stand in for big pages until the sharp ones arrive: they keep the sharp page's name,
        // so writing on the picture stays tied to the right page. Every page is kept by its name, and a copy
        // of a picture names the pages it shares (refs) instead of sending them again.
        const srcs = o.srcs.slice(0, MAX_PICTURE_PAGES), small = new Map();
        if (Array.isArray(m.keys)) for (const [i, k] of m.keys) if (typeof k === 'string') small.set(i, k.slice(0, 40));
        srcs.forEach((v, i) => {
          if (typeof v !== 'string' || !SRC_RE.test(v)) return;
          const k = small.get(i);
          if (k) { srcKeys.set(v, k); if (!pageStore.has(k)) pageStore.set(k, v); } else pageStore.set(srcKey(v), v);
        });
        if (Array.isArray(m.refs)) for (const [i, k] of m.refs) if (typeof k === 'string' && i >= 0 && i < srcs.length) srcs[i] = pageStore.get(k.slice(0, 40)) || '';
        o.srcs = srcs;
      }
      const im = mkImage(o);
      if (!im) break;
      images.set(im.id, im); imgsChanged();
      break;
    }
    case 'imgsrc': {
      const src = m.src, k = typeof m.k === 'string' ? m.k.slice(0, 40) : '';
      if (!k || typeof src !== 'string' || !SRC_RE.test(src)) break;
      const e = new Image();
      e.onload = () => {         // swapped in only once it is ready, so the picture never blinks; in every copy showing it
        pageStore.set(k, src);
        e._src = src;
        for (const im of images.values()) im.srcs.forEach((v, i) => {
          if (v === src || srcKey(v) !== k) return;
          im.srcs[i] = src;
          imgEls.set(im.id + '#' + i, e);
        });
        shared.dirty = true;
      };
      e.src = src;
      break;
    }
    case 'loaded': break;
    case 'skbox': {
      const pt = v => (Array.isArray(v) && v.length === 2 ? [num(v[0]), num(v[1])] : null);
      const a = pt(m.a), b = pt(m.b);
      if (!a || !b) break;
      shared.skShow = { pg: Math.round(num(m.pg)), a, b, poly: Array.isArray(m.poly) ? numArr(m.poly).slice(0, 2000) : null, k: null, t0: 0 };
      break;
    }
    case 'skflash': if (shared.skShow && SK_FLASH[m.k]) { shared.skShow.k = m.k; shared.skShow.t0 = now(); shared.skShow.say = typeof m.say === 'string' ? m.say.slice(0, 40) : ''; } break;
    case 'skclear': shared.skShow = null; break;
    case 'picsok': setStuPics(!!m.on); break;
    case 'stupicok': toast(`${TEACHER} added your picture to the board.`, 4000); break;
    case 'stupicno': toast(m.off ? `${TEACHER} hasn't turned on adding pictures.` : `${TEACHER} didn't add your picture this time.`, 4000); break;
    case 'pvname':
      if (role.preview && window.parent !== window) window.parent.postMessage({ t: 'pvname', text: m.name ? `Student view: what ${cleanName(m.name) || 'your student'} sees` : 'Student view' }, location.origin);
      break;
    case 'pvdev': if (role.preview) pvDev(m); break;
    case 'imgset': {
      const im = images.get(m.id);
      if (im) {
        im.x = num(m.x); im.y = num(m.y); im.w = clamp(num(m.w, im.w), 2, 1e5); im.h = clamp(num(m.h, im.h), 2, 1e5);
        im.cur = clamp(Math.round(num(m.cur, im.cur)), 0, Math.max(0, im.srcs.length - 1));
        im.view = cleanView(m.view);
        if (im.live && m.live) { const l = cleanLive(m.live); if (l) im.live = l; }
        imgsChanged();
      }
      break;
    }
    case 'time': tmApply(m.tm); scheduleReport(); break;
    case 'lesson': lsApply(m.ls); scheduleReport(); break;
    case 'shape': { const s = cleanShape(m.s); if (s) shapes.set(s.id, s); break; }
    case 'shapedel': for (const id of m.ids || []) shapes.delete(id); break;
    case 'cover': { const c = cleanCover(m.c); if (c) { covers.set(c.id, c); coverFades.delete(c.id); } break; }
    case 'uncover': { const c = covers.get(String(m.id || '')); if (c) { covers.delete(c.id); coverFades.set(c.id, { c, t0: now() }); } break; }
    case 'card': {
      const c = cleanCard(m.c), was = c && cards.get(c.id);
      if (!c) break;
      if (was) { was.pg = c.pg; was.pa = c.pa; was.r0 = c.r0; was.r1 = c.r1; cdApply([[was, c.ot, c.os]]); }
      else { cards.set(c.id, c); if (cdOpen(c)) c.anim = { from: c.r0, t0: now() }; }
      break;
    }
    case 'cardst': cardStates(m.l); break;
    case 'cardr1': {
      const c = cards.get(String(m.id || '')), r = cleanRect(m.r1);
      if (!c || !r) break;
      c.r1 = cdFit(r, c);
      if (shared.act && shared.act.kind === 'cdsize' && shared.act.c === c) shared.act = { kind: 'none', pid: shared.act.pid };     // the teacher wins
      break;
    }
    case 'lvset': lvSet(cleanKey(m.to), m); break;
    case 'carddel': for (const id of m.ids || []) cards.delete(String(id)); if (cardMenu && !cards.has(cardMenu.id)) cardMenuHide(); break;
    case 'tt': {
      const s = m.s, ok = v => Number.isInteger(v) && v >= 0 && v <= 12, n = v => Number.isFinite(v);
      ttShow(s && ok(s.a) && ok(s.b) && Number.isInteger(s.pg) && n(s.x) && n(s.y) && s.w > 0 && s.h > 0
        ? { pg: s.pg, x: s.x, y: s.y, w: s.w, h: s.h, a: s.a, b: s.b, flip: !!s.flip } : null);
      break;
    }
    case 'lvf': { const im = images.get(m.id); if (im && im.live && typeof m.src === 'string' && SRC_RE.test(m.src)) setLiveFrame(m.id, m.src); break; }
    case 'imgdel': for (const id of m.ids || []) { images.delete(id); dropEls(id); liveFrames.delete(id); } imgsChanged(); break;
    case 'wg': { const im = images.get(String(m.id || '')), wg = window.RTNWidgets && window.RTNWidgets.clean(m.wg); if (im && im.wg && wg) wgTake(im, wg); break; }
    case 'lymerge': lyMerge(clamp(Math.round(num(m.pg)), 0, page.count - 1), Math.round(num(m.from)), Math.round(num(m.to))); break;
    case 'page': {
      const was = page.cur;
      changePage(num(m.cur), num(m.count, 1), m.paper, m.lys);
      if (page.cur !== was) toast(`${TEACHER} turned to page ${page.cur + 1}.`, 2000);
      break;
    }
    case 'setview': if (role.preview) role.pvView = m; applyView(m); break;
    case 'laser': {
      const p = numArr(m.p);
      for (let i = 0; i + 1 < p.length; i += 2) pushLaser('T:' + m.k, p[i], p[i + 1], '#ff2d55');
      break;
    }
    case 'selv': peerSelSet('T', m, '#ff2d55'); break;
  }
  shared.dirty = true;
}

function applySettings(s) {
  if (!s) return;
  const wasPaused = locks.paused, wasFollow = locks.follow, wasShare = locks.share;
  locks.follow = !!s.follow;
  locks.share = !!s.share;
  if (locks.follow !== wasFollow) toast(locks.follow ? `Following ${TEACHER}'s view.` : 'You can move around the board again.', 2500);
  if (locks.share && !wasShare) toast(`${TEACHER} is writing with you. You can erase what ${TEACHER} writes now.`, 5000);
  locks.tools = !!s.lockTools;
  locks.view = !!s.lockView;
  locks.cardUse = s.cardUse !== false;
  locks.paused = !!s.paused;
  if (s.tool) {
    me.tool = STUDENT_TOOLS.includes(s.tool.type) ? s.tool.type : 'pen';
    me.color = COLOR_SET.has(s.tool.color) ? s.tool.color : COLORS[0][0];
    me.size = clamp(Math.round(num(s.tool.size, 1)), 0, 2);
  }
  if (viewLocked() && shared.act && (shared.act.kind === 'pan' || shared.act.kind === 'pinch')) shared.act = { kind: 'none' };
  if (locks.paused && shared.act && shared.act.kind === 'draw') endAction();
  $('#banner').hidden = true;
  const pc = $('#paused-chip');
  pc.hidden = !locks.paused;
  pc.title = `${TEACHER} paused your pen for a moment.`;
  scheduleReport();
  if (wasPaused && !locks.paused) toast('Your pen is back on. Go ahead!');
  updateToolbar();
}

export function applyView(m) {
  if (!(num(m.w) > 0)) return;
  if (shared.act && shared.act.kind === 'draw') { student.pendingView = m; return; }   // never yank the board mid-stroke
  if (shared.act && (shared.act.kind === 'pan' || shared.act.kind === 'pinch')) shared.act = { kind: 'none' };
  setCam(num(m.x), num(m.y), clamp(shared.W / num(m.w), MIN_Z, MAX_Z));
}

let reportT = 0, reportTimer = null;
export function scheduleReport() {
  if (reportTimer) return;
  reportTimer = setTimeout(() => {
    reportTimer = null;
    reportT = Date.now();
    if (student.connected) send({ t: 'view', x: cam.x, y: cam.y, w: shared.W / cam.z, h: shared.H / cam.z, sw: shared.W, sh: shared.H, ui: myUi(), dev: myDev() });
  }, Math.max(0, 100 - (Date.now() - reportT)));
}

// The classroom's own buttons and bars that sit on top of this board, as [x, y, w, h] in board-screen pixels,
// so the teacher can see them as outlines. (In the frame on a computer, nothing sits on the board.)
function myUi() {
  const out = [];
  for (const e of [...$$('.topbar > *'), $('#toolbar'), $('#minimap'), $('#banner')]) {
    if (!e || e.hidden) continue;
    const r = e.getBoundingClientRect();
    const x0 = Math.max(r.left - shared.cvL, 0), y0 = Math.max(r.top - shared.cvT, 0), x1 = Math.min(r.right - shared.cvL, shared.W), y1 = Math.min(r.bottom - shared.cvT, shared.H);
    if (x1 - x0 >= 2 && y1 - y0 >= 2) out.push([Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)]);
  }
  return out;
}
export function myTz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } }
// What shapes a student's screen besides its size, for the teacher's exact student view: a mouse or a finger, and
// where they put the toolbar.
function myDev() {
  const mq = q => !!(window.matchMedia && matchMedia(q).matches);
  return { fine: mq('(hover: hover) and (pointer: fine)'), coarse: mq('(pointer: coarse)'), tb: tbPos[orient()] || null };
}
// In the student view window: the student's screen changed (turned, resized, toolbar moved).
function pvDev(m) {
  role.dev = cleanDev(m.dev) || role.dev;
  document.body.classList.toggle('pv-coarse', !!role.dev.coarse);
  if (window.parent !== window) window.parent.postMessage({ t: 'pvshape', sw: num(m.sw), sh: num(m.sh) }, location.origin);
  setFramed();
  resize();
}

async function wakeLock() {
  try { if ('wakeLock' in navigator && document.visibilityState === 'visible') await navigator.wakeLock.request('screen'); } catch { /* optional */ }
}

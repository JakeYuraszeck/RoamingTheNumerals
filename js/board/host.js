// The teacher's side: previews of a student's screen, starting the classroom, students joining
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { rm, rmClaim, rmConnect, students, updateRmMenu } from './remarkable.js?v=50';
import { shared } from './shared.js?v=50';
import {
  BOX_COLORS, COLOR_SET, COLORS, LOG, MAX_Z, MIN_Z, PAPER, PICKABLE, PREFIX, STUDENT_TOOLS,
} from './settings.js?v=50';
import { $, clamp, cleanCode, cleanName, num, store } from './helpers.js?v=50';
import {
  cam, cleanLys, cleanPaper, inks, lasers, lyCount, MAX_PAGES, me, page, rmT, role, strokes,
} from './board-state.js?v=50';
import { imgsChanged, mkStroke } from './strokes.js?v=50';
import { buildLayers, fillLys } from './layers.js?v=50';
import { peerSel } from './selection.js?v=50';
import { images, mkImage } from './pictures.js?v=50';
import { cleanShape, SH_KINDS, shapes } from './shapes.js?v=50';
import { buildTextBar } from './fill-boxes.js?v=50';
import { cards, cleanCard, cleanCover, covers } from './cards.js?v=50';
import { buildLivePanel } from './shared-tab.js?v=50';
import { closePops, tbPos } from './toolbar.js?v=50';
import { buildPaperMenu, fatal, otherTabOpen, rtcBroken, setStatus, toast } from './pages.js?v=50';
import { startApp } from './startup.js?v=50';
import { lesson, lsRender, tmApply, tmRender } from './time.js?v=50';
import { hostBroadcast, hostNetCheck, hostSendTo, onHostData, showSig, sigOf } from './connection.js?v=50';
import { buildReview, placeAtMyView, sendView, updateShareBanner } from './students.js?v=50';
import { doSave, save } from './adding-files.js?v=50';
import { buildPanel, goBack, refreshPanel } from './teacher-panel.js?v=50';

// The teacher's own window on a student's view (the eye on their card in the Students panel): joins like a student,
// is let in by itself, never listed or saved, and can't write. It copies that student: their tools, and exactly the
// part of the board they see, moving whenever they (or "Follow me") move them.
export const pvWins = new Map();       // sid -> a student-like record, with .preview, .want (the student asked for) and .mirror
function mirrorOf(p) {
  if (p && p.want) { const w = students.get(p.want); return w && w.admitted ? w : null; }
  const sel = students.get(shared.selected);
  if (sel && sel.admitted) return sel;
  const list = [...students.values()].filter(s => s.admitted);
  return list.find(s => s.online) || list[0] || null;
}
// The window never follows the teacher itself: it shows the student's own view, so it's where they are.
export const pvSettings = s => ({ ...JSON.parse(JSON.stringify(s)), follow: false, lockView: true });
export function previewSync(p, first) {
  const m = mirrorOf(p);
  p.mirror = m ? m.sid : '';
  p.settings = m ? pvSettings(m.settings) : { tool: { type: 'laser', color: COLORS[0][0], size: 1 }, lockTools: true, lockView: false, paused: false, follow: true };
  p.color = m ? m.color : BOX_COLORS[0];
  p.view = m && m.view ? { ...m.view } : null;
  hostSendTo(p, { t: 'pvname', name: m ? m.name : '' });
  if (m) hostSendTo(p, { t: 'pvdev', sw: m.sw, sh: m.sh, dev: m.dev || null });
  if (first) return;
  hostSendTo(p, { t: 'settings', settings: p.settings });
  if (p.view && !p.settings.follow) sendView(p); else placeAtMyView(p, !p.settings.follow);
}
export function previewsSync() { for (const p of pvWins.values()) previewSync(p); }
export function openPreview(st) {
  closePops();
  if (!st) return;
  const u = new URL('classroom.html', location.href);
  u.searchParams.set('room', shared.room);
  u.searchParams.set('preview', '1');
  u.searchParams.set('of', st.sid);
  // The window takes the shape of the student's screen (smaller, if it wouldn't fit), so it shows just what they see.
  const sw = st.sw || 1100, sh = st.sh || 720;
  u.searchParams.set('sw', String(sw));
  u.searchParams.set('sh', String(sh));
  if (st.dev) { u.searchParams.set('fine', st.dev.fine ? '1' : '0'); u.searchParams.set('coarse', st.dev.coarse ? '1' : '0'); }
  const k = Math.min(1, (screen.availWidth - 40) / sw, (screen.availHeight - 100) / sh);
  const w = window.open(u.href, 'rtn-student-view-' + st.sid, `popup,width=${Math.round(Math.max(320, sw * k))},height=${Math.round(Math.max(240, sh * k))}`);
  if (!w) toast('Your browser blocked the window. Allow pop-ups for this site and try again.', 6000);
}

export const stuPicsAllowed = () => !!(shared.hostOpts && shared.hostOpts.stuPics && shared.hostOpts.stuPics());
function newSettings() {
  const d = shared.stuStart || {};
  return { tool: { type: STUDENT_TOOLS.includes(d.tool) ? d.tool : 'laser', color: COLOR_SET.has(d.color) ? PICKABLE(d.color) : COLORS[0][0], size: [0, 1, 2].includes(d.size) ? d.size : 1 },
    lockTools: 'lockTools' in d ? !!d.lockTools : true, lockView: !!d.lockView, paused: !!d.paused, follow: !!d.follow };
}
export function newStudent(sid, name) {
  const used = new Set([...students.values()].map(s => s.color));
  const color = BOX_COLORS.find(c => !used.has(c)) || BOX_COLORS[students.size % BOX_COLORS.length];
  return {
    sid, name: name || 'Student', color, admitted: false, online: false, conn: null, view: null,
    sw: 0, sh: 0, lastSeen: 0, dragT: 0, q: [], pumpT: null, loading: false,
    // New students start the way the teacher's Settings say: unless changed there, with the laser pointer and their
    // tools locked until the teacher hands them a pen.
    settings: newSettings(),
  };
}

export function startHost(opts) {
  shared.hostOpts = opts;
  // A lesson being designed (opts.solo): the same board, with no students and no connection.
  shared.solo = !!opts.solo;
  document.body.classList.toggle('solo', shared.solo);
  shared.room = cleanCode(opts.room);
  role.host = true;
  role.sid = 'T';
  inks.pen.color = COLORS[1][0];
  { const k = store.get('rtn-class-inks', null); if (k && typeof k === 'object') for (const t of ['pen', 'hl']) {
    if (k[t] && COLOR_SET.has(k[t].color)) inks[t].color = PICKABLE(k[t].color);
    if (k[t] && [0, 1, 2].includes(k[t].size)) inks[t].size = k[t].size;
  } }
  // The teacher's Settings: each canvas opens with these pens, this toolbar spot, and (for a new canvas) this paper.
  const P = opts.prefs && typeof opts.prefs === 'object' ? opts.prefs : null;
  if (P) {
    if (COLOR_SET.has(P.pen)) inks.pen.color = P.pen;
    if (COLOR_SET.has(P.hl)) inks.hl.color = P.hl;
    if ([0, 1, 2].includes(P.penSize)) inks.pen.size = P.penSize;
    if ([0, 1, 2].includes(P.hlSize)) inks.hl.size = P.hlSize;
    shared.tbPref = ['bottom', 'left', 'right'].includes(P.tb) ? P.tb : 'bottom';
    tbPos.p = tbPos.l = null;
    shared.stuStart = P.stu && typeof P.stu === 'object' ? P.stu : null;
    if (num(P.lessonMin) >= 5) shared.lsMin = clamp(Math.round(num(P.lessonMin)), 5, 240);
  }
  { const t = store.get('rtn-class-rmtool', null); if (t && typeof t === 'object') {
    if (['pen', 'hl', 'eraser', 'laser', 'select', 'win', 'hand', 'shape', 'text'].includes(t.tool)) rmT.tool = t.tool;
    if (SH_KINDS.includes(t.shape)) rmT.shape = t.shape;
  } }
  // Settings › The mouse starts with, The reMarkable pen starts with.
  if (P) for (const [o, k] of [[me, 'mouseTool'], [rmT, 'rmTool']]) if (['pen', 'hl', 'eraser', 'laser', 'select', 'win', 'hand'].includes(P[k])) o.tool = P[k];
  document.body.classList.add('is-host');
  const saved = opts.data || null;
  if (saved) {
    for (const o of saved.strokes || []) { const s = mkStroke(o); strokes.set(s.id, s); }
    if (saved.cam) Object.assign(cam, { x: num(saved.cam.x), y: num(saved.cam.y), z: clamp(num(saved.cam.z, 1), MIN_Z, MAX_Z) });
    for (const o of saved.students || []) {
      const st = newStudent(o.sid, o.name);
      Object.assign(st, { color: o.color || st.color, settings: o.settings || st.settings, view: o.view || null, admitted: true });
      if (st.settings.share) { if (shared.shareSid) st.settings.share = false; else shared.shareSid = st.sid; }
      students.set(st.sid, st);
    }
    if (saved.rm) rm.rot = clamp(Math.round(num(saved.rm.rot)), 0, 3);
    if (saved.page) {
      page.count = clamp(Math.round(num(saved.page.count, 1)), 1, MAX_PAGES);
      page.cur = clamp(Math.round(num(saved.page.cur)), 0, page.count - 1);
      page.paper = cleanPaper(saved.page.paper);
      page.lys = cleanLys(saved.page.lys);
    }
  }
  if (P && PAPER[P.paper] && !(saved && saved.page)) page.paper = [P.paper];   // a new canvas: the paper from Settings
  rm.enabled = P ? !!P.rmAuto : true;   // the reMarkable pen is looked for when a canvas opens, if Settings say so
  startApp();
  buildPaperMenu();
  buildLayers();
  buildPanel();
  if (saved && saved.time) tmApply(saved.time);
  else if (saved && Array.isArray(saved.widgets) && saved.widgets[0]) {      // boards saved before: the first of their floating timers
    const w = saved.widgets[0];
    tmApply({ on: true, mode: w.kind, saved: w.saved, [w.kind === 'watch' ? 'watch' : 'timer']: { dur: w.dur, left: w.left, run: w.run } });
  }
  // A lesson that ended hours ago (last week's, say) isn't brought back: the bar is ready to Go again.
  if (saved && saved.lesson && num(saved.lesson.end) > num(saved.lesson.start) && Date.now() - num(saved.lesson.end) < 3 * 3600000) { lesson.start = num(saved.lesson.start); lesson.end = num(saved.lesson.end); lesson.rang = Date.now() >= lesson.end; lesson.on = saved.lesson.on !== false; }
  tmRender(); lsRender();
  for (const o of (saved && saved.images) || []) { const im = mkImage(o); if (im && !images.has(im.id)) images.set(im.id, im); }
  for (const o of (saved && saved.shapes) || []) { const s = cleanShape(o); if (s) shapes.set(s.id, s); }
  for (const o of (saved && saved.covers) || []) { const c = cleanCover(o); if (c) covers.set(c.id, c); }
  for (const o of (saved && saved.cards) || []) { const c = cleanCard(o); if (c) cards.set(c.id, c); }
  // Every layer something sits on is there.
  for (const o of [...strokes.values(), ...images.values(), ...shapes.values()]) if (o.ly && o.ly >= lyCount(o.pg)) { fillLys(); page.lys[o.pg] = o.ly + 1; }
  buildLivePanel();
  // A window whose tab was shared before a reload: the sharing is over, its last kept picture stays.
  for (const im of images.values()) if (im.live && im.live.on) im.live = { ...im.live, on: false };
  buildTextBar();
  buildReview();
  imgsChanged();
  refreshPanel();
  updateShareBanner();
  updateRmMenu();
  rmClaim();
  if (rm.enabled) rmConnect();
  $('#back-btn').addEventListener('click', goBack);
  if (opts.backLabel) { $('#back-btn').textContent = opts.backLabel; $('#back-btn').title = 'Save and go back'; }
  $('#canvas-name').textContent = opts.title || '';
  setStatus('wait', 'Opening the classroom…');
  addEventListener('pagehide', () => { hostBroadcast({ t: 'bye' }); doSave(); });
  setInterval(() => { shared.thumbsDue = true; save(); }, 30000);     // page previews for the dashboard, now and then
  if (shared.solo) { shared.hostStopped = true; setStatus('ok', 'Lesson whiteboard: only you'); return; }

  // Only one tab may host a room, so check for another one first.
  let otherTab = false;
  const bc = 'BroadcastChannel' in window ? new BroadcastChannel('rtn-class-' + shared.room) : null;
  if (bc) {
    bc.onmessage = e => {
      if (e.data === 'who' && shared.hostPeer) bc.postMessage('here');
      else if (e.data === 'here') otherTab = true;
    };
    bc.postMessage('who');
  }
  setTimeout(() => {
    if (otherTab) {
      shared.hostStopped = true;
      otherTabOpen();
      return;
    }
    openHostPeer();
    setInterval(hostWatchdog, 4000);
  }, bc ? 400 : 0);
}

function openHostPeer() {
  if (shared.hostStopped) return;
  if (++shared.hostTries > 25) { shared.hostStopped = true; fatal('Could not open the classroom', 'The connection service is not responding. Check your internet connection and reload.'); return; }
  const peer = new Peer(PREFIX + shared.room, { debug: 0 });
  shared.hostPeer = peer;
  peer.on('open', () => {
    shared.hostTries = 0;
    setStatus('ok', 'Classroom open');
    if (!students.size) toast('Your classroom is open. Copy the link in the Students panel and send it to your student.', 6000);
  });
  peer.on('connection', onHostConnection);
  peer.on('disconnected', () => setStatus('wait', 'Reconnecting…'));
  peer.on('error', err => {
    if (err.type === 'unavailable-id') {
      // Usually the server still remembers this room from a moment ago (a reload). Try again shortly.
      setStatus('wait', 'Reopening the classroom…');
      try { peer.destroy(); } catch { /* fine */ }
    } else if (err.type === 'browser-incompatible') {
      shared.hostStopped = true;
      rtcBroken();
    } else if (err.type !== 'peer-unavailable') {
      setStatus('bad', 'Offline, retrying…');
    }
  });
}

function hostWatchdog() {
  if (shared.hostStopped) return;
  if (!shared.hostPeer || shared.hostPeer.destroyed) openHostPeer();
  else if (shared.hostPeer.disconnected) { try { shared.hostPeer.reconnect(); } catch { /* fine */ } }
  const t = Date.now();
  hostNetCheck();
  for (const st of [...students.values(), ...pvWins.values()]) {
    if (!st.conn) continue;
    if (t - st.lastSeen > 15000) { const c = st.conn; try { c.close(); } catch { /* fine */ } markOffline(st, c); }
    else { hostSendTo(st, { t: 'ping', ts: t, q: sigOf(st) }); showSig(st); }
  }
}

// Students on their way in: the classroom hears of them before their connection is through,
// so the teacher can see someone trying (or failing) on slow or blocked internet.
export const joins = new Map();           // sid -> { name, state: 'trying' | 'failed', conn, t }
function joinGone(sid, conn, failed) {
  const j = joins.get(sid);
  if (!j || j.conn !== conn) return;
  clearTimeout(j.timer);
  if (!failed) { joins.delete(sid); refreshPanel(); return; }
  j.state = 'failed';
  j.timer = setTimeout(() => { if (joins.get(sid) === j) { joins.delete(sid); refreshPanel(); } }, 60000);
  refreshPanel();
}
function onHostConnection(conn) {
  const md = conn.metadata && typeof conn.metadata === 'object' ? conn.metadata : {};
  const sid = String(md.sid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
  if (sid && !md.preview) {
    const old = joins.get(sid);
    if (old) clearTimeout(old.timer);
    const j = { name: cleanName(md.name) || (students.get(sid) || {}).name || 'A student', state: 'trying', conn, t: Date.now() };
    j.timer = setTimeout(() => joinGone(sid, conn, true), 45000);
    joins.set(sid, j);
    refreshPanel();
  }
  conn.on('data', m => { if (sid && m && m.t === 'hello') joinGone(sid, conn, false); onHostData(conn, m); });
  conn.on('close', () => { if (sid) joinGone(sid, conn, true); if (conn._st) markOffline(conn._st, conn); });
  conn.on('error', () => { if (sid) joinGone(sid, conn, true); if (conn._st) markOffline(conn._st, conn); });
}

function markOffline(st, conn) {
  if (st.conn !== conn) return;
  LOG('student', `${st.preview ? 'Student view window' : st.name} disconnected`);
  if (st.preview) { st.conn = null; st.online = false; clearTimeout(st.pumpT); pvWins.delete(st.sid); return; }
  st.conn = null;
  st.online = false;
  st.rtt = 0;
  st.q = []; st.loading = false; clearTimeout(st.pumpT);
  for (const k of [...lasers.keys()]) if (k.startsWith(st.sid + ':')) lasers.delete(k);
  if (peerSel.delete(st.sid)) shared.dirty = true;
  if (!st.admitted) students.delete(st.sid);
  refreshPanel();
  shared.dirty = true;
}

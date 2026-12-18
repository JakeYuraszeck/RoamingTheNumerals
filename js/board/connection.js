// Connections: the teacher's own, their quality, and messages from students
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { newStudent, previewSync, pvSettings, pvWins, stuPicsAllowed } from './host.js?v=50';
import { shared } from './shared.js?v=50';
import { COLOR_SET, COLORS, LOG, STUDENT_TOOLS } from './settings.js?v=50';
import { $, clamp, cleanName, el, now, num, numArr } from './helpers.js?v=50';
import { MAX_PAGES, page, role, strokes } from './board-state.js?v=50';
import { addPts, cleanRect, mkStroke, plain, setPts } from './strokes.js?v=50';
import { pushLaser } from './layers.js?v=50';
import { cleanXf, moveStrokes, peerSelSet, setW, xfStrokes } from './selection.js?v=50';
import { images, SRC_RE } from './pictures.js?v=50';
import { shapes } from './shapes.js?v=50';
import { fillEdit, isFill } from './fill-boxes.js?v=50';
import { cards, cdAnc, cdApply, cdDesc, cdFit } from './cards.js?v=50';
import { isGraph, WGG, wgHeld, wgTake } from './widgets.js?v=50';
import { students } from './remarkable.js?v=50';
import {
  cleanDev, cleanUi, knock, placeAtMyView, reviews, sendView, showReview, syncFollowers, welcome,
} from './students.js?v=50';
import { save } from './adding-files.js?v=50';
import { refreshPanel } from './teacher-panel.js?v=50';
import { askPics } from './student-pictures.js?v=50';

// ---------- the teacher's own connection ----------
// Timed every few seconds: a tiny request to the classroom service (the server that puts students through to
// this computer), along with whether this computer is online and still in touch with that service.
// The same bars the students have, beside "Classroom open".
const myNet = { rtt: 0, busy: false, fails: 0, t: 0 };
export async function hostNetCheck() {
  if (!role.host || myNet.busy || Date.now() - myNet.t < 4000) return;
  myNet.busy = true; myNet.t = Date.now();
  const t0 = performance.now();
  try {
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 4000);
    await fetch(`https://0.peerjs.com/?t=${Date.now()}`, { mode: 'no-cors', cache: 'no-store', signal: ctl.signal });
    clearTimeout(to);
    const r = performance.now() - t0;
    myNet.rtt = myNet.rtt ? myNet.rtt * 0.6 + r * 0.4 : r;
    myNet.fails = 0;
  } catch { myNet.fails++; }
  myNet.busy = false;
  showHostSig();
}
function showHostSig() {
  let e = $('#sig');
  if (!e) { e = sigEl(0); e.id = 'sig'; $('#status').append(e); }
  const lost = !navigator.onLine || !shared.hostPeer || shared.hostPeer.disconnected || shared.hostPeer.destroyed;
  let q, why;
  if (lost || myNet.fails >= 2) { q = 1; why = navigator.onLine ? 'Your connection: trouble reaching the classroom service' : 'Your connection: this computer is offline'; }
  else if (!myNet.rtt) { q = 0; why = ''; }
  else { q = myNet.rtt > 800 ? 1 : myNet.rtt > 300 ? 2 : 3; why = `Your connection: ${SIG_TEXT[q].replace(' connection', '').toLowerCase()} (${Math.round(myNet.rtt)} ms)`; }
  e.dataset.q = q;
  e.hidden = !q;
  e.title = why;
  e.setAttribute('aria-label', why);
}

// ---------- connection quality ----------
// Each ping is timed there and back (a few bytes every 4 s): 3 bars quick, 2 slowish, 1 slow or silent.
export function sigOf(st) {
  if (!st.conn || !st.rtt) return 0;
  if (Date.now() - st.lastSeen > 8000 || st.rtt > 600) return 1;
  return st.rtt > 250 ? 2 : 3;
}
const SIG_TEXT = ['', 'Slow connection', 'OK connection', 'Good connection'];
export function sigEl(q, ms) {
  const e = el('span', { class: 'sig' }, el('i'), el('i'), el('i'));
  setSigEl(e, q, ms);
  return e;
}
export function setSigEl(e, q, ms) {
  e.dataset.q = q;
  e.hidden = !q;
  const t = q ? SIG_TEXT[q] + (ms ? ` (${Math.round(ms)} ms)` : '') : '';
  e.title = t;
  e.setAttribute('aria-label', t);
}
export function showSig(st) {
  const e = document.querySelector(`#roster li[data-sid="${st.sid}"] .sig`);
  if (e) setSigEl(e, sigOf(st), st.rtt);
}

export function hostSendTo(st, msg) {
  if (st.conn && st.conn.open) { try { st.conn.send(msg); } catch { /* the heartbeat will notice */ } }
  if (!st.preview && pvWins.size && (msg.t === 'settings' || msg.t === 'setview')) {
    for (const p of pvWins.values()) {
      if (p.mirror !== st.sid) continue;
      if (msg.t === 'settings') { p.settings = pvSettings(msg.settings); hostSendTo(p, { t: 'settings', settings: p.settings }); }
      if (st.view) { p.view = { ...st.view }; sendView(p); }
    }
  }
}
export function hostBroadcast(msg, except) {
  for (const st of students.values()) if (st.admitted && st !== except) hostSendTo(st, msg);
  for (const p of pvWins.values()) hostSendTo(p, msg);
}
export function sendStrokes(send, list) {
  for (let i = 0; i < list.length; i += 50) send({ t: 'add', strokes: list.slice(i, i + 50).map(plain) });
}
export const hostNet = {
  begin(s) { hostBroadcast({ t: 'begin', s: plain(s) }); save(); },
  pts(id, p, ws) { hostBroadcast(ws ? { t: 'pts', id, p, ws } : { t: 'pts', id, p }); save(); },
  // Everyone sees everyone's writing (each person can still only erase or move their own).
  remove(list) { hostBroadcast({ t: 'remove', ids: list.map(s => s.id) }); save(); },
  add(list) { sendStrokes(m => hostBroadcast(m), list); save(); },
  move(list, dx, dy) { hostBroadcast({ t: 'move', ids: list.map(s => s.id), dx, dy }); save(); },
  xf(list, k, ox, oy, dx, dy) { hostBroadcast({ t: 'xf', ids: list.map(s => s.id), k, ox, oy, dx, dy }); save(); },
  laser(k, p) { hostBroadcast({ t: 'laser', k, p }); },
};

export function onHostData(conn, m) {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'hello') {
    const sid = String(m.sid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
    if (!sid) return;
    if (m.preview) {
      const old = pvWins.get(sid);
      if (old && old.conn && old.conn !== conn) { try { old.conn.close(); } catch { /* fine */ } }
      const p = { ...newStudent(sid, 'Student view'), preview: true, admitted: true, online: true, conn, lastSeen: Date.now() };
      p.sw = clamp(num(m.sw, 400), 100, 5000); p.sh = clamp(num(m.sh, 700), 100, 5000);
      p.want = String(m.of || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
      conn._st = p;
      pvWins.set(sid, p);
      previewSync(p, true);
      welcome(p);
      return;
    }
    let st = students.get(sid);
    if (st && st.conn && st.conn !== conn) { const old = st.conn; st.conn = null; try { old.close(); } catch { /* fine */ } }
    if (!st) { st = newStudent(sid, cleanName(m.name)); students.set(sid, st); }
    st.name = cleanName(m.name) || st.name;
    st.conn = conn; conn._st = st;
    st.online = true; st.lastSeen = Date.now();
    st.sw = clamp(num(m.sw, 400), 100, 5000); st.sh = clamp(num(m.sh, 700), 100, 5000);
    st.ui = cleanUi(m.ui, st.sw, st.sh) || st.ui;
    st.dev = cleanDev(m.dev) || st.dev;
    LOG('student', `${st.name} connected (${st.admitted ? 'let in' : 'waiting'}), screen ${st.sw}×${st.sh}`);
    st.tz = typeof m.tz === 'string' ? m.tz.replace(/[^\w/+-]/g, '').slice(0, 40) : '';
    if (st.admitted) welcome(st);
    else { hostSendTo(st, { t: 'waiting' }); knock(st); }
    refreshPanel();
    return;
  }
  const st = conn._st;
  if (!st || st.conn !== conn) return;
  st.lastSeen = Date.now();
  if (!st.admitted) return;
  if (st.preview) {
    // The student view only looks: it keeps its screen shape up to date, and that's all.
    if (m.t === 'view') {
      const shape = [st.sw, st.sh].join();
      st.sw = clamp(num(m.sw, st.sw), 100, 5000); st.sh = clamp(num(m.sh, st.sh), 100, 5000);
      // Its window changed size: show the same part of the board again, fitted to the new size.
      if (shape !== [st.sw, st.sh].join()) { clearTimeout(st.refitT); st.refitT = setTimeout(() => { if (st.view && !st.settings.follow) sendView(st); else placeAtMyView(st, !st.settings.follow); }, 250); }
    }
    return;
  }
  const own = id => typeof id === 'string' && id.startsWith(st.sid + ':');
  switch (m.t) {
    case 'filltext': {
      const s = shapes.get(String(m.id || ''));
      if (!isFill(s)) break;
      if (st.settings.paused || (fillEdit && fillEdit.id === s.id)) { hostSendTo(st, { t: 'shape', s }); break; }   // paused, or the teacher is typing in it
      s.t = String(m.text == null ? '' : m.text).replace(/[\r\n]+/g, ' ').slice(0, 300);
      hostBroadcast({ t: 'shape', s }, st);
      shared.dirty = true; save();
      break;
    }
    case 'wg': {
      const im = images.get(String(m.id || ''));
      if (!isGraph(im)) break;
      // Paused, locked, or the teacher has hold of it: the teacher's wins.
      if (st.settings.paused || wgHeld === im.id || im.wg.st.lock) { hostSendTo(st, { t: 'wg', id: im.id, wg: im.wg }); break; }
      const wg = window.RTNWidgets.clean(m.wg);
      if (!wg || wg.type !== 'graph') break;
      // The student moves the view, the sliders, the labels and the kept points, and changes the list (not what's
      // in a locked folder); the teacher's settings stay the teacher's.
      wgTake(im, WGG().fromStudent(im.wg, wg));
      hostBroadcast({ t: 'wg', id: im.id, wg: im.wg }, st);
      if (JSON.stringify(im.wg.st.ex) !== JSON.stringify(wg.st.ex)) hostSendTo(st, { t: 'wg', id: im.id, wg: im.wg });
      save();
      break;
    }
    case 'cardop': {
      // A student opens or closes a card on their own screen (the cards on it close too).
      const c = cards.get(String(m.id || ''));
      if (!c) break;
      const back = () => hostSendTo(st, { t: 'cardst', l: [c, ...cdDesc(c.id)].map(k => [k.id, k.ot, k.os]) });
      if (st.settings.paused || st.settings.cardUse === false) { back(); break; }
      const list = m.open ? [...cdAnc(c), c].map(k => [k, k.ot, true]) : [c, ...cdDesc(c.id)].map(k => [k, k.ot, false]);
      cdApply(list);
      hostBroadcast({ t: 'cardst', l: list.map(([k]) => [k.id, k.ot, k.os]) }, st);
      save();
      break;
    }
    case 'cardr1': {
      const c = cards.get(String(m.id || '')), r = cleanRect(m.r1);
      if (!c || !r) break;
      if (st.settings.paused || st.settings.cardUse === false || !c.os || (shared.act && shared.act.kind === 'cdsize' && shared.act.c === c)) { hostSendTo(st, { t: 'cardr1', id: c.id, r1: c.r1 }); break; }
      c.r1 = cdFit(r, c);
      hostBroadcast({ t: 'cardr1', id: c.id, r1: c.r1 }, st);
      shared.dirty = true; save();
      break;
    }
    case 'pong': {
      const r = Date.now() - num(m.ts, -1);
      if (m.ts != null && r >= 0 && r < 60000) { st.rtt = st.rtt ? st.rtt * 0.6 + r * 0.4 : r; showSig(st); }
      break;
    }
    case 'sbegin': {
      const o = m.s || {};
      if (!own(o.id) || strokes.has(o.id)) return;
      if (st.settings.paused) { hostSendTo(st, { t: 'remove', ids: [o.id] }); return; }
      const s = mkStroke({ ...o, by: st.sid, pg: Math.min(num(o.pg), page.count - 1), ly: 0 });
      if (st.settings.lockTools) {
        const t = st.settings.tool;
        s.tool = t.type === 'hl' ? 'hl' : 'pen';
        s.color = t.color;
      }
      strokes.set(s.id, s);
      hostBroadcast({ t: 'begin', s: plain(s) }, st);      // the other students see it too
      shared.dirty = true; save();
      break;
    }
    case 'spts': {
      const s = strokes.get(m.id);
      if (s && s.by === st.sid) {
        const pts = numArr(m.p);
        addPts(s, pts);
        hostBroadcast({ t: 'pts', id: s.id, p: pts }, st);
        shared.dirty = true; save();
      }
      break;
    }
    case 'erase': {
      const ids = [];
      for (const id of m.ids || []) { const s = strokes.get(id); if (s && s.by === st.sid) { strokes.delete(id); ids.push(id); } }
      if (ids.length) hostBroadcast({ t: 'remove', ids }, st);
      shared.dirty = true; save();
      break;
    }
    case 'add': {
      const added = [];
      for (const o of m.strokes || []) if (own(o.id) && !strokes.has(o.id)) { const s = mkStroke({ ...o, by: st.sid, ly: 0 }); strokes.set(s.id, s); added.push(s); }
      if (added.length) sendStrokes(msg => hostBroadcast(msg, st), added);
      shared.dirty = true; save();
      break;
    }
    case 'awaywork': {
      const list = [];
      for (const o of (Array.isArray(m.strokes) ? m.strokes : []).slice(0, 3000)) {
        if (!o || !own(o.id) || strokes.has(o.id)) continue;
        const s = mkStroke({ ...o, by: st.sid, pg: clamp(Math.round(num(o.pg)), 0, page.count - 1), ly: 0 });
        if (s && s.pts) list.push(s);
      }
      if (!list.length) { hostSendTo(st, { t: 'awayno' }); break; }
      reviews.set(st.sid, { st, list });
      showReview();
      break;
    }
    case 'srepts': {
      const s = strokes.get(m.id);
      if (s && s.by === st.sid) {
        const p = numArr(m.p), ws = m.ws ? numArr(m.ws) : null;
        setW(s, m.w);
        setPts(s, p, ws);
        const o = { t: 'repts', id: s.id, p, w: s.n ? s.n.w : s.w };
        if (ws) o.ws = ws;
        hostBroadcast(o, st);
        shared.dirty = true; save();
      }
      break;
    }
    case 'smove': {
      const dx = clamp(num(m.dx), -1e6, 1e6), dy = clamp(num(m.dy), -1e6, 1e6);
      const list = (m.ids || []).map(id => strokes.get(id)).filter(s => s && s.by === st.sid);
      moveStrokes(list, dx, dy);
      if (list.length) hostBroadcast({ t: 'move', ids: list.map(s => s.id), dx, dy }, st);
      save();
      break;
    }
    case 'sxf': {
      const x = cleanXf(m);
      const list = (m.ids || []).map(id => strokes.get(id)).filter(s => s && s.by === st.sid);
      xfStrokes(list, x.k, x.ox, x.oy, x.dx, x.dy);
      if (list.length) hostBroadcast({ t: 'xf', ids: list.map(s => s.id), ...x }, st);
      save();
      break;
    }
    case 'view': {
      const shape = [st.sw, st.sh].join();
      st.sw = clamp(num(m.sw, st.sw), 100, 5000); st.sh = clamp(num(m.sh, st.sh), 100, 5000);
      st.ui = cleanUi(m.ui, st.sw, st.sh) || st.ui;
      const dev = cleanDev(m.dev), devNew = !!dev && JSON.stringify(dev) !== JSON.stringify(st.dev);
      if (devNew) st.dev = dev;
      if (devNew || shape !== [st.sw, st.sh].join()) for (const p of pvWins.values()) if (p.mirror === st.sid) hostSendTo(p, { t: 'pvdev', sw: st.sw, sh: st.sh, dev: st.dev || null });
      // A follower whose screen changed shape (turned sideways, say) gets fitted again.
      if (st.settings.follow && shape !== [st.sw, st.sh].join()) syncFollowers();
      if (Date.now() - st.dragT < 700) return;      // the teacher is moving this box right now
      if (num(m.w) > 0 && num(m.h) > 0) {
        st.view = { x: num(m.x), y: num(m.y), w: num(m.w), h: num(m.h) }; shared.dirty = true; save();
        for (const p of pvWins.values()) if (p.mirror === st.sid) { p.view = { ...st.view }; sendView(p); }
      }
      break;
    }
    case 'ptr':
      st.ptr = m.off ? null : [num(m.x), num(m.y), clamp(Math.round(num(m.pg)), 0, MAX_PAGES - 1)];
      st.ptrT = now();
      if (shared.showPtrs) shared.dirty = true;
      break;
    case 'laser': {
      const p = numArr(m.p);
      const k = st.sid + ':' + String(m.k).slice(0, 12);
      for (let i = 0; i + 1 < p.length; i += 2) pushLaser(k, p[i], p[i + 1], st.color);
      break;
    }
    case 'selv': peerSelSet(st.sid, m, st.color || '#ff2d55'); break;
    case 'stupic': {
      if (!stuPicsAllowed()) { hostSendTo(st, { t: 'stupicno', off: true }); break; }
      const pics = (Array.isArray(m.pics) ? m.pics : []).filter(p => p && typeof p.src === 'string' && SRC_RE.test(p.src)).slice(0, 6)
        .map(p => ({ name: String(p.name || 'Picture').slice(0, 80), src: p.src }));
      if (!pics.length) break;
      // Where they dropped it, if that's the page the teacher is on; otherwise where the teacher is looking.
      const at = Array.isArray(m.at) && Math.round(num(m.pg)) === page.cur ? [num(m.at[0]), num(m.at[1])] : null;
      askPics({ st, pics, at });
      break;
    }
    case 'tool':
      if (!st.settings.lockTools && m.tool) {
        const t = m.tool;
        st.settings.tool = {
          type: STUDENT_TOOLS.includes(t.type) ? t.type : 'pen',
          color: COLOR_SET.has(t.color) ? t.color : COLORS[0][0],
          size: clamp(Math.round(num(t.size, 1)), 0, 2),
        };
        refreshPanel(); save();
      }
      break;
  }
}

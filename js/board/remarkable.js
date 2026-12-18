// The teacher (host) begins here: the students, and the reMarkable pen (teacher only)
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './time.js?v=50';
import { shared } from './shared.js?v=50';
import { LOG, MAX_Z, MIN_Z, RM_ASPECT, RM_PORT } from './settings.js?v=50';
import { $, clamp, num, r2, randCode, store } from './helpers.js?v=50';
import { cam, rmT, role } from './board-state.js?v=50';
import { nat, natW, setPts } from './strokes.js?v=50';
import { setCam, toWorld } from './view.js?v=50';
import { toggleLayers } from './layers.js?v=50';
import { flushOut, PEN } from './pointer.js?v=50';
import { sendRepts } from './selection.js?v=50';
import { toolDown, toolMove, toolUp } from './pen-path.js?v=50';
import { snapPt } from './shapes.js?v=50';
import { closePops, placeToolbar, updateToolbar } from './toolbar.js?v=50';
import { dupTab, toast } from './pages.js?v=50';
import { hostBroadcast } from './connection.js?v=50';
import { visibleArea } from './students.js?v=50';
import { save } from './adding-files.js?v=50';

// =====================================================================
// TEACHER (host)
// =====================================================================
export const students = new Map();       // sid -> student record
shared.showPtrs = !!store.get('rtn-class-ptrs', false);   // the teacher sees where each student's mouse is
shared.selected = null;
shared.hostPeer = null; shared.hostTries = 0; shared.hostStopped = false;

// ---------- reMarkable pen (teacher only) ----------
// A helper on this computer (reMarkable Bridge) reads the pen over USB and sends it here.
// The reMarkable page is a box on the board, drawn and moved like the student boxes.
export const rm = {
  sid: '__rm', name: 'reMarkable', color: '#313b88', isRm: true, online: false,
  settings: { lockView: false, paused: false }, sw: 1000,
  enabled: false, view: null, rot: 0,
  ws: null, bridge: false, pen: false, retryT: null, warned: false,
  act: null, hover: null, lastFlush: 0, lastCursor: 0, scr: null, ui: null, tg: null, penT: 0,
  hello: false, said: '',
};
const rmAspect = () => (rm.rot % 2 ? 1 / RM_ASPECT : RM_ASPECT);

export function rmSetEnabled(on) {
  rm.enabled = on;
  if (on) {
    rm.warned = false;
    rmConnect();
  } else {
    clearTimeout(rm.retryT);
    const ws = rm.ws;
    rm.ws = null;
    if (ws) ws.close();
    rmLink(false, false);
    rmEndStroke();
    rmCursor(null);
  }
  rmFit();
  updateRmMenu();
  save();
  shared.dirty = true;
}

function rmLink(bridge, pen) {
  const had = rm.pen;
  if (bridge !== rm.bridge || pen !== rm.pen) LOG('remarkable', `bridge ${bridge ? 'on' : 'off'}, pen ${pen ? 'connected' : 'not connected'}`);
  rm.bridge = bridge;
  rm.pen = pen;
  rm.online = bridge && pen;
  // The helper keeps retrying a tablet that is asleep or off, so its "connected" can come and go. Say it's lost
  // once, then say it's connected only when the pen actually reaches the page.
  if (pen && !had) rm.hello = true;
  if (rm.enabled && !pen && rm.said === 'on') { rm.said = 'off'; toast('The reMarkable disconnected. It will reconnect by itself when it is back on.', 5000); }
  if (!pen) { rmEndStroke(); rmCursor(null); if (rm.ui) uiPointer('pointercancel', rm.ui.el, rm.ui.pt, 0); rm.ui = null; rmHoverUi(null); }
  updateRmMenu();
  updateToolbar();
  shared.dirty = true;
}

// With the canvas open in more than one tab, the pen writes only in the tab in use: the last one shown or clicked.
const RM_TAB = randCode(8), RM_KEY = 'rtn-rm-tab';
export function rmClaim() { if (!document.hidden && !dupTab) try { localStorage.setItem(RM_KEY, RM_TAB); } catch { /* private mode */ } }
function rmMine() {
  if (document.hidden || dupTab) return false;
  try { const t = localStorage.getItem(RM_KEY); return !t || t === RM_TAB; } catch { return true; }
}
addEventListener('focus', rmClaim);
addEventListener('pointerdown', rmClaim, true);
document.addEventListener('visibilitychange', rmClaim);
addEventListener('pagehide', () => { try { if (localStorage.getItem(RM_KEY) === RM_TAB) localStorage.removeItem(RM_KEY); } catch { /* fine */ } });
function rmLetGo() {
  if (rm.act) rmEndStroke();
  if (rm.ui) { uiPointer('pointercancel', rm.ui.el, rm.ui.pt, 0); rm.ui = null; }
  rmHoverUi(null);
  if (rm.hover) rmCursor(null);
}
export function rmConnect() {
  clearTimeout(rm.retryT);
  if (!rm.enabled || rm.ws) return;
  let ws;
  try { ws = new WebSocket(`ws://127.0.0.1:${RM_PORT}`); } catch { rm.retryT = setTimeout(rmConnect, 3000); return; }
  rm.ws = ws;
  ws.onopen = () => { if (rm.ws === ws) { rm.warned = false; rmLink(true, rm.pen); } };
  ws.onmessage = e => {
    if (rm.ws !== ws) return;
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (m.t === 'status') rmLink(true, !!m.pen);
    else if (!rmMine()) rmLetGo();
    else if (m.t === 'pen') rmPen(m);
    else if (m.t === 'touch') rmTouch(m);
  };
  ws.onclose = () => {
    if (rm.ws !== ws) return;
    rm.ws = null;
    rmLink(false, false);
    if (!rm.warned) {
      rm.warned = true;
      toast('The reMarkable helper is not running on this computer. Start it ("Start reMarkable bridge") and the pen will connect by itself.', 8000);
    }
    rm.retryT = setTimeout(rmConnect, 3000);
  };
}

// Pen coordinates (0 to 1 along each sensor axis) to a spot on the board.
function rmUV(nx, ny) {
  let u = 1 - ny, v = nx;                                  // the reMarkable held sideways
  for (let i = 0; i < rm.rot; i++) [u, v] = [1 - v, u];    // each press of "rotate" turns it a quarter
  return [u, v];
}
function rmToWorld(nx, ny) {
  const [u, v] = rmUV(nx, ny), b = rm.view;
  return [b.x + u * b.w, b.y + v * b.h];
}

function rmPen(m) {
  if (rm.hello && rm.said !== 'on' && (m.prox || m.touch)) { rm.said = 'on'; toast('reMarkable connected. Write away!'); }
  rm.hello = false;
  if (!rm.view) return;
  const nx = num(m.x), ny = num(m.y);
  const [x, y] = rmToWorld(nx, ny), pt = rmToScreen(nx, ny);
  if (m.prox || m.touch) { rm.penT = Date.now(); rm.tg = null; }     // the pen is near: ignore fingers and palms
  if (m.touch) {
    if (rm.ui) { rm.ui.pt = pt; uiPointer('pointermove', rm.ui.el, pt, num(m.p)); shared.dirty = true; return; }   // on a button or panel
    if (!rm.act) {
      const el = uiAt(pt);
      if (el) { rm.ui = { el, pt }; uiPointer('pointerdown', el, pt, num(m.p)); rmCursor(null); rmHoverUi(el); shared.dirty = true; return; }
      closePops(true);
      rmHoverUi(null);
      if (rm.hover) rmCursor(null);
      rmBegin(x, y, num(m.p), pt);
    } else rmMove(x, y, num(m.p), pt);
  } else {
    if (rm.ui) {
      const u = rm.ui;
      rm.ui = null;
      uiPointer('pointerup', u.el, u.pt, 0);
      if (uiAt(u.pt) === u.el) tapUi(u.el, u.pt);
    }
    if (rm.act) rmEndStroke();
    rmHoverUi(m.prox ? uiAt(pt) : null);
    rmCursor(m.prox ? [x, y] : null);
    if (m.prox && shared.draft && shared.draft.st === rmT) shared.draft.hover = snapPt(x, y, false);
  }
}

// Two fingers on the reMarkable move the board: drag them together to pan, spread or pinch to zoom.
// It errs on the side of doing nothing, because a palm on the screen can look like fingers. Once a touch looks
// like a palm, the board stays put until every finger has left the screen. It looks like a palm when:
//  - the pen is near or was used in the last 1.5 seconds
//  - more than two contacts are down
//  - one contact sits alone for more than 0.4s before a second arrives
//  - the contacts change partway through
// Even then, the board only starts moving once the fingers have clearly moved (a small wobble does nothing).
const RM_TOUCH = { penGap: 1500, pairGap: 400, pan: 0.05, pinch: 0.18 };
function rmTouch(m) {
  if (!rm.view || !rm.scr) return;
  const list = Array.isArray(m.pts) ? m.pts : [];
  const t = Date.now();
  if (!list.length) { rm.tg = null; rm.tlock = false; rm.t0 = 0; return; }
  if (!rm.t0) rm.t0 = t;
  const lock = () => { rm.tg = null; rm.tlock = true; };
  if (rm.tlock) return;
  if (list.length > 2 || rm.act || rm.ui || t - rm.penT < RM_TOUCH.penGap) return lock();
  if (list.length < 2) {
    if (rm.tg || t - rm.t0 > RM_TOUCH.pairGap) lock();   // lifted one of two fingers, or one contact waiting alone
    return;
  }
  const pts = list.map(p => rmToScreen(num(p[1]), num(p[2])));
  const ids = list.map(p => p[0]).join(',');
  const mx = (pts[0].x + pts[1].x) / 2, my = (pts[0].y + pts[1].y) / 2;
  const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
  let g = rm.tg;
  if (g && g.ids !== ids) return lock();
  if (!g) {
    if (t - rm.t0 > RM_TOUCH.pairGap) return lock();   // the second contact came long after the first
    rm.tg = { ids, mx, my, d, live: false };
    return;
  }
  if (!g.live) {
    const moved = Math.hypot(mx - g.mx, my - g.my) > RM_TOUCH.pan * rm.scr.w;
    const spread = Math.abs(d / g.d - 1) > RM_TOUCH.pinch;
    if (!moved && !spread) return;
    // Start from here, so the board doesn't jump by the distance the fingers had to move.
    const [wx, wy] = toWorld(mx, my);
    g = rm.tg = { ids, live: true, wx, wy, d0: d, z0: cam.z };
    return;
  }
  const z = clamp(g.z0 * d / g.d0, MIN_Z, MAX_Z);
  setCam(g.wx - mx / z, g.wy - my / z, z);
}

export const rmScale = () => rm.view.w / 1000;   // sizes are tuned for a page about 1000 board units wide
// Firm pressure gives a full line, light pressure a fine one.
export const rmWidth = (base, p) => base * (0.3 + 0.95 * Math.pow(clamp(p, 0, 1), 0.75));

// The pen on the board: the same tools as the mouse (see toolDown), with the pen's own tool, color and thickness.
function rmBegin(x, y, p, pt) {
  rm.act = toolDown(PEN, x, y, pt, { p });
  rm.act.flushT = Date.now();
  shared.dirty = true;
}
function rmMove(x, y, p, pt) { toolMove(rm.act, x, y, pt, { p }); }
export function rmEndStroke() {
  const a = rm.act;
  rm.act = null;
  if (a) toolUp(a);
}

// Like the reMarkable's own notebooks: draw a line, then hold the pen still for a moment. If what you drew is
// roughly straight it becomes a perfect line, and until you lift the pen you can move its far end to adjust it.
const HOLD_MS = 550;
export function armHold(a) {
  clearTimeout(a.holdT);
  a.holdT = setTimeout(() => holdLine(a), HOLD_MS);
}
function holdLine(a) {
  if (a.line || (a.inp && a.inp.pen ? rm.act : shared.act) !== a) return;
  const p = a.s.pts, n = p.length / 2, k = a.inp.k;
  if (n < 3) return;
  const ax = p[0], ay = p[1], bx = a.hx, by = a.hy;
  const L = Math.hypot(bx - ax, by - ay);
  if (L < 15 * k) return;
  let dev = 0, path = 0;
  for (let i = 0; i < n; i++) {
    const x = p[2 * i], y = p[2 * i + 1];
    dev = Math.max(dev, Math.abs((bx - ax) * (ay - y) - (ax - x) * (by - ay)) / L);
    if (i) path += Math.hypot(x - p[2 * i - 2], y - p[2 * i - 1]);
  }
  if (dev > Math.max(0.08 * L, 4 * k) || path > L * 1.25 + 10 * k) return;   // a curve or a letter: leave it alone
  flushOut(a);
  a.out = [];
  if (a.ows) a.ows = [];
  a.line = { ax, ay, w: a.s.ws ? natW(a.s, a.s.ws.reduce((t, w) => t + w, 0) / a.s.ws.length) : 0 };
  lineTo(a, bx, by);
}
export function lineTo(a, x, y) {
  const { ax, ay, w } = a.line;
  let bx = x, by = y;
  const ang = Math.abs(Math.atan2(by - ay, bx - ax) * 180 / Math.PI);
  if (ang < 4 || ang > 176) by = ay;                   // close to level: exactly level
  else if (Math.abs(ang - 90) < 4) bx = ax;            // close to upright: exactly upright
  setPts(a.s, [...nat(a.s, ax, ay), ...nat(a.s, bx, by)], a.s.ws ? [w, w] : null);
  shared.dirty = true;
  if (Date.now() - a.lineT > 33) sendLine(a);
}
export function sendLine(a) {
  a.lineT = Date.now();
  sendRepts(a.s);                    // from a student, to the teacher; from the teacher, to everyone
  if (role.host) save();
}

function rmCursor(pt) {
  const had = !!rm.hover;
  rm.hover = pt;
  shared.dirty = true;
  if (!role.host) return;
  if (pt) {
    if (Date.now() - rm.lastCursor > 33) { rm.lastCursor = Date.now(); hostBroadcast({ t: 'cursor', x: r2(pt[0]), y: r2(pt[1]) }); }
  } else if (had) hostBroadcast({ t: 'cursor', off: 1 });
}

// The reMarkable page is fixed to the teacher's screen, not the board: as big as fits between the
// bars (and the Students panel), in the top-left corner. Moving the board moves it too.
export function rmFit() {
  if (!role.host || !rm.enabled) { rm.view = null; return; }
  const a = visibleArea(), m = 12, k = rmAspect();
  a.h = shared.H - a.y - 4;                       // the toolbar sits inside the bottom of the page, where the pen can reach it
  const w = Math.max(40, Math.min(a.w - 2 * m, (a.h - 2 * m) * k)), h = w / k;
  const scr = { x: a.x + m, y: a.y + m, w, h };
  rm.view = { x: cam.x + scr.x / cam.z, y: cam.y + scr.y / cam.z, w: w / cam.z, h: h / cam.z };
  const old = rm.scr;
  rm.scr = scr;
  if (!old || old.x !== scr.x || old.y !== scr.y || old.w !== scr.w || old.h !== scr.h) placeToolbar();
}
// Where a pen or finger on the reMarkable is, on the teacher's screen.
function rmToScreen(nx, ny) {
  const [u, v] = rmUV(nx, ny), b = rm.scr;
  return { x: b.x + u * b.w, y: b.y + v * b.h };
}
// The classroom's own buttons under the pen (anything but the board itself).
function uiAt(pt) {
  const e = document.elementFromPoint(pt.x, pt.y);
  return e && e !== shared.cv ? e : null;
}
// The same pointer events a mouse sends, so anything the mouse can drag (the toolbar, the layers, a crop box…) the
// pen can drag too. Like a mouse holding its button down, the moves and the lift all go to what the pen first touched.
const RM_PID = 4242;
function uiPointer(type, el, pt, p) {
  try {
    const up = type === 'pointerup' || type === 'pointercancel';
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, pointerId: RM_PID, pointerType: 'pen', isPrimary: true,
      clientX: pt.x + shared.cvL, clientY: pt.y + shared.cvT, button: type === 'pointermove' ? -1 : 0, buttons: up ? 0 : 1, pressure: up ? 0 : clamp(num(p) || 0.5, 0.05, 1) }));
  } catch { /* a browser without PointerEvent: taps still work */ }
}
function tapUi(el, pt) {
  if (el === $('#minimap')) { toggleLayers(true); return; }
  // A box to type in: the pen puts the cursor there, ready for the keyboard.
  const f = el.closest('textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=color]):not([type=file]):not([type=range])');
  if (f) { if (!f.disabled) f.focus(); return; }
  const b = el.closest('button, a, input, label');
  if (!b || b.disabled) return;
  shared.fromPen = true;
  try { b.click(); } finally { shared.fromPen = false; }
}
let rmHoverEl = null;
function rmHoverUi(el) {
  const b = el && el.closest('button, label');
  if (b === rmHoverEl) return;
  if (rmHoverEl) rmHoverEl.classList.remove('rm-hover');
  rmHoverEl = b;
  if (b) b.classList.add('rm-hover');
}
// The reMarkable pen's cursor, drawn above the toolbar so you can see what you are about to tap.
export function placeRmCursor() {
  const el = $('#rm-cursor');
  const pt = rm.ui ? rm.ui.pt : rm.hover ? { x: (rm.hover[0] - cam.x) * cam.z, y: (rm.hover[1] - cam.y) * cam.z } : null;
  el.hidden = !pt;
  if (!pt) return;
  el.style.transform = `translate(${Math.round(pt.x)}px, ${Math.round(pt.y)}px)`;
  el.classList.toggle('down', !!rm.ui);
}
export function drawRmFrame() {
  if (!rm.view) return;
  const v = rm.view;
  const x = Math.round((v.x - cam.x) * cam.z) + 0.5, y = Math.round((v.y - cam.y) * cam.z) + 0.5, w = Math.round(v.w * cam.z), h = Math.round(v.h * cam.z);
  shared.ctx.save();
  shared.ctx.strokeStyle = rm.online ? 'rgba(49,59,136,.45)' : 'rgba(49,59,136,.3)';
  shared.ctx.lineWidth = 1.5;
  shared.ctx.setLineDash(rm.online ? [] : [6, 5]);
  shared.ctx.strokeRect(x, y, w, h);
  if (!rm.online) {
    shared.ctx.font = '600 12px system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
    shared.ctx.fillStyle = '#545267';
    shared.ctx.textBaseline = 'top';
    shared.ctx.fillText(`reMarkable: ${rm.bridge ? 'not connected' : 'helper not running'}`, x + 2, y + h + 4);
  }
  shared.ctx.restore();
}

export function rmRotate() {
  rm.rot = (rm.rot + 1) % 4;
  rmFit();
  shared.dirty = true;
  save();
}

export function updateRmMenu() {
  if (!role.host) return;
  $('#rm-btn').setAttribute('aria-checked', String(rm.enabled));
  $('#rm-status').textContent = !rm.enabled ? '' : !rm.bridge ? 'helper not running' : !rm.pen ? 'not connected' : 'connected';
  $('#rm-rotate').hidden = !rm.enabled;
}

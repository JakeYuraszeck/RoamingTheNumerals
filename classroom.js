/* Roaming the Numerals classroom: a shared whiteboard for lessons.
 *
 * The teacher's browser is the host and keeps the real copy of the board.
 * Students connect straight to it over WebRTC (PeerJS), so the website can
 * stay a static GitHub Pages site. The host decides what each student
 * receives: the teacher's writing and their own, never another student's.
 */
(() => {
  'use strict';

  // ---------- settings ----------
  const TEACHER = 'Jake';
  const PREFIX = 'rtn-classroom-v1-';            // keeps our room ids apart from others on the public PeerJS server
  const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const COLORS = [
    ['#1d1b2e', 'Black'], ['#313b88', 'Blue'], ['#d62839', 'Red'], ['#2a9d55', 'Green'],
    ['#f08c00', 'Orange'], ['#c2185b', 'Pink'], ['#f5c400', 'Yellow'],
  ];
  const COLOR_SET = new Set(COLORS.map(c => c[0]));
  const SIZES = { pen: [2, 4, 8], hl: [14, 24, 36] };   // line thickness on the board, the same at every zoom
  const SIZE_NAMES = ['Thin', 'Medium', 'Thick'];
  const BOX_COLORS = ['#c2185b', '#2a9d55', '#f08c00', '#7b3fb5', '#0089b8', '#d62839'];
  const TOOL_NAMES = { pen: 'pen', hl: 'highlighter', eraser: 'eraser', laser: 'laser pointer', select: 'select tool', hand: 'move tool' };
  const STUDENT_TOOLS = ['pen', 'hl', 'eraser', 'laser', 'select'];
  const MIN_Z = 0.25, MAX_Z = 4;                 // zoom limits: 25% to 400%
  const LASER_MS = 1100;
  const ERASER_PX = 12;
  const TAB_H = 24;
  const RM_PORT = 8765;                          // where the reMarkable bridge listens on the teacher's computer
  const RM_ASPECT = 15340 / 11180;               // width / height of the reMarkable page, held sideways

  // ---------- helpers ----------
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const r2 = v => Math.round(v * 100) / 100;
  const now = () => performance.now();
  const randCode = n => Array.from(crypto.getRandomValues(new Uint32Array(n)), x => ALPHABET[x % ALPHABET.length]).join('');
  const cleanName = n => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
  const numArr = a => (a && a.length < 40000 ? Array.from(a, v => num(v)) : []);
  const el = (tag, attrs = {}, text) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  };

  const params = new URLSearchParams(location.search);
  const room = (params.get('room') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const HOSTED_KEY = 'rtn-class-hosted';
  const BOARD_KEY = 'rtn-class-board-' + room;
  const hosted = () => store.get(HOSTED_KEY, []);

  // ---------- board state (shared by teacher and student) ----------
  const role = { host: false, sid: 'T' };
  const strokes = new Map();       // id -> stroke, in drawing order
  const lasers = new Map();        // key -> { color, pts: [[x, y, time]] }
  const cam = { x: 0, y: 0, z: 1 };   // world point at the top-left of the screen, and zoom
  const me = { tool: 'pen', color: COLORS[0][0], size: 1 };
  const locks = { tools: false, view: false, paused: false };   // set by the teacher, students only
  const undoStack = [], redoStack = [];
  const page = { cur: 0, count: 1 };   // the teacher turns the pages; everyone sees the same one
  const MAX_PAGES = 99;
  const onPage = s => s.pg === page.cur;
  const ptrs = new Map();
  let W = 0, H = 0, dpr = 1, dirty = true;
  let grid = store.get('rtn-class-grid', true);
  let net = null;
  let act = null;                  // what the current pointer gesture is doing
  let hover = null;
  let penSeen = false, spaceDown = false;
  let cv, ctx;

  const viewLocked = () => !role.host && locks.view;
  const canChooseTools = () => role.host || !locks.tools;
  const canErase = s => role.host || s.by === role.sid;

  // ---------- strokes ----------
  function mkStroke(o) {
    const s = {
      id: String(o.id), by: String(o.by), tool: o.tool === 'hl' ? 'hl' : 'pen', pg: clamp(Math.round(num(o.pg, 0)), 0, MAX_PAGES - 1),
      color: COLOR_SET.has(o.color) ? o.color : COLORS[0][0], w: clamp(num(o.w, 2), 0.05, 500),
      pts: [], bb: [Infinity, Infinity, -Infinity, -Infinity],
    };
    if (o.ws) s.ws = [];                    // pressure strokes: one width per point
    addPts(s, numArr(o.pts), o.ws ? numArr(o.ws) : null);
    return s;
  }
  function addPts(s, p, ws) {
    const bb = s.bb;
    for (let i = 0; i + 1 < p.length; i += 2) {
      const x = p[i], y = p[i + 1];
      s.pts.push(x, y);
      if (s.ws) s.ws.push(ws && ws.length > i / 2 ? clamp(ws[i / 2], 0.05, 500) : s.w);
      if (x < bb[0]) bb[0] = x; if (y < bb[1]) bb[1] = y;
      if (x > bb[2]) bb[2] = x; if (y > bb[3]) bb[3] = y;
    }
  }
  const plain = s => {
    const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, w: s.w, pts: s.pts.slice() };
    if (s.ws) o.ws = s.ws.slice();
    return o;
  };

  // ---------- camera ----------
  const toWorld = (sx, sy) => [sx / cam.z + cam.x, sy / cam.z + cam.y];
  function setCam(x, y, z) {
    cam.x = x; cam.y = y; cam.z = z;
    dirty = true;
    onCamChange();
  }
  function zoomAt(sx, sy, z) {
    z = clamp(z, MIN_Z, MAX_Z);
    const [wx, wy] = toWorld(sx, sy);
    setCam(wx - sx / z, wy - sy / z, z);
  }
  function onCamChange() {
    $('#zoom-reset').textContent = Math.round(cam.z * 100) + '%';
    if (role.host) save(); else scheduleReport();
  }
  function resize() {
    const oldW = W, oldH = H;
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = cv.clientWidth; H = cv.clientHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    // Turning a phone sideways (or resizing a window) keeps the same spot in the middle of the screen.
    if (oldW && oldH && (oldW !== W || oldH !== H)) {
      cam.x += (oldW - W) / 2 / cam.z;
      cam.y += (oldH - H) / 2 / cam.z;
    }
    dirty = true;
    onCamChange();
  }

  // ---------- drawing ----------
  function frame() {
    requestAnimationFrame(frame);
    if (act && act.out && act.out.length) flushOut(act);
    if (rm.act && rm.act.out && rm.act.out.length) flushOut(rm.act);
    const t = now();
    if (lasers.size) { pruneLasers(t); dirty = true; }
    if (!dirty) return;
    dirty = false;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    if (grid) drawGrid(ctx, cam, W, H);
    ctx.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, -cam.x * cam.z * dpr, -cam.y * cam.z * dpr);
    drawStrokes(ctx, [cam.x, cam.y, cam.x + W / cam.z, cam.y + H / cam.z]);
    drawSelection(ctx);
    drawLasers(ctx, t);
    drawEraserRings(ctx);
    drawPointer(ctx, role.host ? (me.tool === 'eraser' ? null : rm.hover) : (t - student.cursorT < 4000 ? student.cursor : null));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (role.host) drawBoxes();
    drawHover();
  }

  function drawGrid(c, view, w, h) {
    let g = 40;
    while (g * view.z < 14) g *= 5;
    const step = g * view.z;
    c.strokeStyle = '#e6e8f2';
    c.lineWidth = 1;
    c.beginPath();
    for (let x = (Math.ceil(view.x / g) * g - view.x) * view.z; x < w; x += step) { const X = Math.round(x) + 0.5; c.moveTo(X, 0); c.lineTo(X, h); }
    for (let y = (Math.ceil(view.y / g) * g - view.y) * view.z; y < h; y += step) { const Y = Math.round(y) + 0.5; c.moveTo(0, Y); c.lineTo(w, Y); }
    c.stroke();
  }

  function drawStrokes(c, v) {
    for (const pass of ['hl', 'pen']) {          // highlighter underneath, ink on top
      for (const s of strokes.values()) {
        if (s.tool !== pass || s.pg !== page.cur) continue;
        const p = s.w;
        if (v && (s.bb[2] + p < v[0] || s.bb[0] - p > v[2] || s.bb[3] + p < v[1] || s.bb[1] - p > v[3])) continue;
        drawStroke(c, s);
      }
    }
    c.globalAlpha = 1;
  }

  function drawStroke(c, s) {
    const p = s.pts, n = p.length / 2;
    if (!n) return;
    c.globalAlpha = s.tool === 'hl' ? 0.35 : 1;
    c.strokeStyle = c.fillStyle = s.color;
    c.lineWidth = s.w;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    if (n === 1) {
      c.arc(p[0], p[1], (s.ws ? s.ws[0] : s.w) / 2, 0, Math.PI * 2);
      c.fill();
      return;
    }
    if (s.ws) {
      // Pressure ink: join runs of points with about the same width into one path.
      const ws = s.ws, step = s.w * 0.08;
      let band = Math.round(ws[0] / step);
      c.lineWidth = ws[0];
      c.moveTo(p[0], p[1]);
      for (let i = 1; i < n; i++) {
        const b = Math.round(ws[i] / step);
        c.lineTo(p[2 * i], p[2 * i + 1]);
        if (b !== band) {
          c.stroke();
          band = b;
          c.lineWidth = ws[i];
          c.beginPath();
          c.moveTo(p[2 * i], p[2 * i + 1]);
        }
      }
      c.stroke();
      return;
    }
    c.moveTo(p[0], p[1]);
    for (let i = 1; i < n - 1; i++) {
      const x = p[2 * i], y = p[2 * i + 1];
      c.quadraticCurveTo(x, y, (x + p[2 * i + 2]) / 2, (y + p[2 * i + 3]) / 2);
    }
    c.lineTo(p[2 * n - 2], p[2 * n - 1]);
    c.stroke();
  }

  function pushLaser(key, x, y, color) {
    let L = lasers.get(key);
    if (!L) { L = { color, pts: [] }; lasers.set(key, L); }
    L.pts.push([x, y, now()]);
    dirty = true;
  }
  function pruneLasers(t) {
    for (const [k, L] of lasers) {
      while (L.pts.length && t - L.pts[0][2] > LASER_MS) L.pts.shift();
      if (!L.pts.length) lasers.delete(k);
    }
  }
  function drawLasers(c, t) {
    c.lineCap = 'round';
    for (const L of lasers.values()) {
      const P = L.pts;
      c.strokeStyle = c.fillStyle = L.color;
      for (let i = 1; i < P.length; i++) {
        const a = 1 - (t - P[i][2]) / LASER_MS;
        if (a <= 0) continue;
        c.globalAlpha = a;
        c.lineWidth = (6 * (0.4 + 0.6 * a)) / cam.z;
        c.beginPath(); c.moveTo(P[i - 1][0], P[i - 1][1]); c.lineTo(P[i][0], P[i][1]); c.stroke();
      }
      const h = P[P.length - 1];
      const a = 1 - (t - h[2]) / LASER_MS;
      if (a > 0) { c.globalAlpha = a; c.beginPath(); c.arc(h[0], h[1], 7 / cam.z, 0, Math.PI * 2); c.fill(); }
    }
    c.globalAlpha = 1;
  }

  // Where the reMarkable pen is hovering (seen by the teacher and the students).
  function drawPointer(c, pt) {
    if (!pt) return;
    const r = 7 / cam.z;
    c.fillStyle = 'rgba(49,59,136,.18)';
    c.strokeStyle = '#313b88';
    c.lineWidth = 2 / cam.z;
    c.beginPath(); c.arc(pt[0], pt[1], r, 0, Math.PI * 2); c.fill(); c.stroke();
    c.fillStyle = '#313b88';
    c.beginPath(); c.arc(pt[0], pt[1], 1.8 / cam.z, 0, Math.PI * 2); c.fill();
  }

  // The eraser's outline while erasing with a finger or the reMarkable, and while the reMarkable hovers.
  // (A mouse shows it through drawHover instead.)
  function drawEraserRings(c) {
    const rings = [];
    if (act && act.kind === 'erase' && act.last && !hover) rings.push([act.last[0], act.last[1], ERASER_PX / cam.z]);
    if (rm.view) {
      const r = ERASER_PX * rmScale();
      if (rm.act && rm.act.kind === 'erase' && rm.act.last) rings.push([rm.act.last[0], rm.act.last[1], r]);
      else if (rm.hover && me.tool === 'eraser') rings.push([rm.hover[0], rm.hover[1], r]);
    }
    c.lineWidth = 1.5 / cam.z;
    for (const [x, y, r] of rings) {
      c.fillStyle = 'rgba(84,82,103,.08)';
      c.strokeStyle = '#545267';
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); c.stroke();
    }
  }

  function drawHover() {
    if (!hover || act && act.kind !== 'erase') return;
    if (me.tool === 'eraser') {
      ctx.strokeStyle = '#545267'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(hover.x, hover.y, ERASER_PX, 0, Math.PI * 2); ctx.stroke();
    } else if (me.tool === 'laser' && !act) {
      ctx.fillStyle = role.host ? '#ff2d55' : myLaserColor();
      ctx.beginPath(); ctx.arc(hover.x, hover.y, 5, 0, Math.PI * 2); ctx.fill();
    }
  }

  // ---------- pointer input ----------
  function bindInput() {
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') { hover = null; dirty = true; } });
    cv.addEventListener('contextmenu', e => e.preventDefault());
    cv.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('gesturestart', e => e.preventDefault());   // stop Safari's page zoom
    addEventListener('keydown', onKey);
    addEventListener('keyup', e => { if (e.key === ' ') { spaceDown = false; updateCursor(); } });
  }

  function onDown(e) {
    if (e.pointerType === 'pen') penSeen = true;
    if (e.pointerType === 'mouse' && e.button > 2) return;
    try { cv.setPointerCapture(e.pointerId); } catch { /* fine */ }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    closePops();

    // A second finger turns the gesture into pinch-zoom (and drops a stroke that only just started).
    const touchIds = [...ptrs].filter(([, q]) => q.type === 'touch').map(([id]) => id);
    if (e.pointerType === 'touch' && touchIds.length >= 2) {
      if (act && act.kind === 'draw') {
        if (now() - act.t0 < 350 || act.s.pts.length < 24) cancelStroke(); else endAction();
      } else if (act && act.kind === 'lasso') { act = null; dirty = true; }   // a pinch, not a selection
      else if (act && act.kind !== 'pinch') endAction();
      act = touchIds.length === 2 && !viewLocked() ? startPinch(touchIds) : { kind: 'none' };
      return;
    }
    if (act) return;

    const p = { x: e.clientX, y: e.clientY };
    const wantsPan = e.button === 1 || e.button === 2 || spaceDown || me.tool === 'hand' ||
      (e.pointerType === 'touch' && penSeen);   // with a stylus, fingers move the board (palm rejection)
    if (role.host && !wantsPan) {
      const hit = hitBox(p);
      if (hit) { startBoxDrag(hit, p, e.pointerId); return; }
    }
    if (wantsPan) {
      act = viewLocked() ? { kind: 'none' } : { kind: 'pan', pid: e.pointerId, sx: p.x, sy: p.y, cx: cam.x, cy: cam.y };
      updateCursor();
      return;
    }
    if (!role.host) {
      if (!student.connected) { act = { kind: 'none' }; return; }
      if (locks.paused) { toast(`${TEACHER} has paused your pen for a moment.`); act = { kind: 'none' }; return; }
    }
    if (me.tool === 'pen' || me.tool === 'hl') beginStroke(p, e.pointerId);
    else if (me.tool === 'eraser') { act = { kind: 'erase', pid: e.pointerId, removed: [], last: null }; eraseAt(p); }
    else if (me.tool === 'laser') { act = { kind: 'laser', pid: e.pointerId, key: randCode(6), out: [] }; laserAt(p); }
    else if (me.tool === 'select') {
      const [x, y] = toWorld(p.x, p.y);
      act = Object.assign(selectStart(x, y, 4 / cam.z), { pid: e.pointerId });
      updateCursor();
      dirty = true;
    }
  }

  function onMove(e) {
    const q = ptrs.get(e.pointerId);
    if (q) { q.x = e.clientX; q.y = e.clientY; }
    if (e.pointerType !== 'touch') {
      hover = { x: e.clientX, y: e.clientY };
      if (me.tool === 'eraser' || me.tool === 'laser') dirty = true;
    }
    if (!act) {
      if (e.pointerType !== 'touch') updateCursor(role.host ? hitBox(hover) : null);
      return;
    }
    const mine = e.pointerId === act.pid;
    switch (act.kind) {
      case 'draw': {
        if (!mine) return;
        let list = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
        if (!list.length) list = [e];
        for (const ev of list) addStrokePoint(ev.clientX, ev.clientY);
        break;
      }
      case 'erase': if (mine) eraseAt({ x: e.clientX, y: e.clientY }); break;
      case 'laser': if (mine) laserAt({ x: e.clientX, y: e.clientY }); break;
      case 'lasso':
      case 'move': if (mine) { const [x, y] = toWorld(e.clientX, e.clientY); selectMove(act, x, y, 3 / cam.z); } break;
      case 'pan': if (mine) setCam(act.cx - (e.clientX - act.sx) / cam.z, act.cy - (e.clientY - act.sy) / cam.z, cam.z); break;
      case 'pinch': movePinch(); break;
      case 'box': if (mine) moveBox(e.clientX, e.clientY); break;
    }
  }

  function onUp(e) {
    ptrs.delete(e.pointerId);
    if (e.pointerType === 'touch') { hover = null; dirty = true; }
    if (!act) return;
    if (act.kind === 'pinch' || act.kind === 'none') {
      act = ptrs.size ? { kind: 'none' } : null;   // wait until every finger is up
      return;
    }
    if (e.pointerId === act.pid) endAction();
  }

  function onWheel(e) {
    e.preventDefault();
    if (viewLocked()) return;
    const mouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40);
    if (e.ctrlKey || e.metaKey) zoomAt(e.clientX, e.clientY, cam.z * Math.exp(-e.deltaY * 0.01));   // trackpad pinch
    else if (mouseWheel) zoomAt(e.clientX, e.clientY, cam.z * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
    else setCam(cam.x + (e.shiftKey ? e.deltaY : e.deltaX) / cam.z, cam.y + (e.shiftKey ? 0 : e.deltaY) / cam.z, cam.z);
  }

  function onKey(e) {
    if (e.target.closest && e.target.closest('input, textarea')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; }
    if (role.host && (e.key === 'PageUp' || e.key === 'PageDown')) { e.preventDefault(); setPage(page.cur + (e.key === 'PageDown' ? 1 : -1)); return; }
    if (e.key === ' ') { e.preventDefault(); if (!spaceDown) { spaceDown = true; updateCursor(); } return; }
    if (e.key === 'Escape') { closePops(); clearSel(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel.ids.size) { e.preventDefault(); deleteSel(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = { p: 'pen', h: 'hl', e: 'eraser', l: 'laser', s: 'select', v: 'hand' }[e.key.toLowerCase()];
    if (t) setTool(t);
  }

  function startPinch(ids) {
    const [a, b] = ids.map(id => ptrs.get(id));
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const [wx, wy] = toWorld(mx, my);
    return { kind: 'pinch', ids, wx, wy, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: cam.z };
  }
  function movePinch() {
    const [a, b] = act.ids.map(id => ptrs.get(id));
    if (!a || !b) return;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const z = clamp(act.z0 * (Math.hypot(a.x - b.x, a.y - b.y) || 1) / act.d0, MIN_Z, MAX_Z);
    setCam(act.wx - mx / z, act.wy - my / z, z);
  }

  function beginStroke(p, pid) {
    const tool = me.tool === 'hl' ? 'hl' : 'pen';
    const [x, y] = toWorld(p.x, p.y);
    const s = mkStroke({ id: role.sid + ':' + randCode(8), by: role.sid, pg: page.cur, tool, color: me.color, w: SIZES[tool][me.size], pts: [r2(x), r2(y)] });
    strokes.set(s.id, s);
    act = { kind: 'draw', pid, s, t0: now(), lx: p.x, ly: p.y, out: [] };
    net.begin(s);
    dirty = true;
  }
  function addStrokePoint(sx, sy) {
    if (Math.hypot(sx - act.lx, sy - act.ly) < 1) return;
    act.lx = sx; act.ly = sy;
    const [x, y] = toWorld(sx, sy);
    const p = [r2(x), r2(y)];
    addPts(act.s, p);
    act.out.push(p[0], p[1]);
    dirty = true;
  }
  function cancelStroke() {
    const s = act.s;
    act = null;
    strokes.delete(s.id);
    net.remove([s]);
    dirty = true;
  }
  function flushOut(a) {
    if (!a.out || !a.out.length) return;
    if (a.kind === 'draw') net.pts(a.s.id, a.out, a.ows);
    else if (a.kind === 'laser') net.laser(a.key, a.out);
    a.out = [];
    if (a.ows) a.ows = [];
  }

  function eraseAt(p) {
    const [x, y] = toWorld(p.x, p.y);
    eraseWorld(x, y, ERASER_PX / cam.z, act);
  }
  function eraseWorld(x, y, rad, a) {
    const prev = a.last || [x, y];
    a.last = [x, y];
    const hit = [];
    for (const s of strokes.values()) {
      if (!canErase(s) || !onPage(s)) continue;
      const pad = rad + s.w / 2;
      if (Math.max(x, prev[0]) < s.bb[0] - pad || Math.min(x, prev[0]) > s.bb[2] + pad ||
          Math.max(y, prev[1]) < s.bb[1] - pad || Math.min(y, prev[1]) > s.bb[3] + pad) continue;
      if (strokeNear(s, prev, [x, y], pad)) hit.push(s);
    }
    if (!hit.length) return;
    for (const s of hit) { strokes.delete(s.id); a.removed.push(plain(s)); }
    net.remove(hit);
    dirty = true;
  }
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    const t = L ? clamp(((px - ax) * dx + (py - ay) * dy) / L, 0, 1) : 0;
    return Math.hypot(px - ax - t * dx, py - ay - t * dy);
  }
  function strokeNear(s, a, b, pad) {
    const p = s.pts;
    for (let i = 0; i + 1 < p.length; i += 2) {
      if (segDist(p[i], p[i + 1], a[0], a[1], b[0], b[1]) <= pad) return true;
      if (i + 3 < p.length && segDist(b[0], b[1], p[i], p[i + 1], p[i + 2], p[i + 3]) <= pad) return true;
    }
    return false;
  }

  function myLaserColor() { return role.host ? '#ff2d55' : student.color || '#ff2d55'; }
  function laserAt(p) {
    const [x, y] = toWorld(p.x, p.y);
    laserWorld(x, y, act);
  }
  function laserWorld(x, y, a) {
    pushLaser(role.sid + ':' + a.key, x, y, myLaserColor());
    a.out.push(r2(x), r2(y));
  }

  // ---------- select and move ----------
  // Draw a loop around writing to select it, then drag inside the dashed box to move it.
  // Everyone can select their own writing; the teacher can select anything.
  const sel = { ids: new Set() };
  function selList() {
    const out = [];
    for (const id of sel.ids) { const s = strokes.get(id); if (s) out.push(s); else sel.ids.delete(id); }
    return out;
  }
  function selBox(list = selList()) {
    if (!list.length) return null;
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const s of list) {
      const p = s.w / 2;
      b[0] = Math.min(b[0], s.bb[0] - p); b[1] = Math.min(b[1], s.bb[1] - p);
      b[2] = Math.max(b[2], s.bb[2] + p); b[3] = Math.max(b[3], s.bb[3] + p);
    }
    return b;
  }
  function clearSel() { if (sel.ids.size) { sel.ids.clear(); dirty = true; } }
  function inSel(x, y, pad) {
    const b = selBox();
    return !!b && x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad;
  }
  function selectStart(x, y, pad) {
    if (inSel(x, y, pad)) return { kind: 'move', list: selList(), sx: x, sy: y, ax: 0, ay: 0, pdx: 0, pdy: 0, last: Date.now() };
    clearSel();
    return { kind: 'lasso', poly: [x, y] };
  }
  function selectMove(a, x, y, minStep) {
    if (a.kind === 'lasso') {
      const n = a.poly.length;
      if (Math.hypot(x - a.poly[n - 2], y - a.poly[n - 1]) >= minStep) a.poly.push(x, y);
    } else {
      // Work in whole hundredths so every copy of the board moves by exactly the same amount.
      const dx = r2(r2(x - a.sx) - a.ax), dy = r2(r2(y - a.sy) - a.ay);
      if (!dx && !dy) return;
      moveStrokes(a.list, dx, dy);
      a.ax = r2(a.ax + dx); a.ay = r2(a.ay + dy);
      a.pdx = r2(a.pdx + dx); a.pdy = r2(a.pdy + dy);
      if (Date.now() - a.last > 33) flushMove(a);
    }
    dirty = true;
  }
  function selectEnd(a) {
    if (a.kind === 'lasso') {
      const poly = a.poly;
      if (poly.length >= 6) {
        for (const s of strokes.values()) if (canErase(s) && onPage(s) && insideShare(s.pts, poly) >= 0.6) sel.ids.add(s.id);
      }
      if (!sel.ids.size && poly.length >= 6) toast(role.host ? 'Nothing inside that loop.' : 'You can select and move your own writing.');
    } else {
      flushMove(a);
      if (a.ax || a.ay) pushUndo({ type: 'move', ids: a.list.map(s => s.id), dx: a.ax, dy: a.ay });
    }
    dirty = true;
  }
  function flushMove(a) {
    if (a.pdx || a.pdy) net.move(a.list.filter(s => strokes.has(s.id)), a.pdx, a.pdy);
    a.pdx = a.pdy = 0;
    a.last = Date.now();
  }
  function moveStrokes(list, dx, dy) {
    for (const s of list) {
      const p = s.pts;
      for (let i = 0; i + 1 < p.length; i += 2) { p[i] = r2(p[i] + dx); p[i + 1] = r2(p[i + 1] + dy); }
      s.bb[0] += dx; s.bb[2] += dx; s.bb[1] += dy; s.bb[3] += dy;
    }
    dirty = true;
  }
  // Share of a stroke's points that fall inside the loop.
  function insideShare(p, poly) {
    let inside = 0;
    const n = p.length / 2;
    for (let i = 0; i < p.length; i += 2) if (pointInPoly(p[i], p[i + 1], poly)) inside++;
    return n ? inside / n : 0;
  }
  function pointInPoly(x, y, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
      const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function deleteSel() {
    const list = selList().filter(canErase);
    if (list.length) removeAll(list);
    clearSel();
  }
  // Take writing off the board in one step that undo can bring back.
  function removeAll(list) {
    list.forEach(s => { strokes.delete(s.id); sel.ids.delete(s.id); });
    net.remove(list);
    pushUndo({ type: 'erase', strokes: list.map(plain) });
    dirty = true;
  }
  function clearMine() {
    if (!role.host && (!student.connected || locks.paused)) return;
    const list = [...strokes.values()].filter(s => s.by === role.sid && onPage(s));
    if (!list.length) { toast('You have not written anything on this page.'); return; }
    removeAll(list);
    toast('Cleared your writing. Press undo to bring it back.');
  }
  function drawSelection(c) {
    const lasso = [act, rm.act].find(a => a && a.kind === 'lasso');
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
    const b = selBox();
    const btn = $('#sel-del');
    if (b) {
      const pad = 6 / cam.z;
      c.strokeRect(b[0] - pad, b[1] - pad, b[2] - b[0] + 2 * pad, b[3] - b[1] + 2 * pad);
      const moving = [act, rm.act].some(a => a && a.kind === 'move');
      btn.hidden = moving;
      btn.style.left = Math.round((b[2] + pad - cam.x) * cam.z) + 'px';
      btn.style.top = Math.round(Math.max((b[1] - pad - cam.y) * cam.z, 90)) + 'px';
    } else btn.hidden = true;
    c.setLineDash([]);
  }

  function endAction() {
    const a = act;
    act = null;
    if (!a) return;
    if (a.kind === 'lasso' || a.kind === 'move') selectEnd(a);
    if (a.kind === 'draw') {
      flushOut(a);
      pushUndo({ type: 'add', ids: [a.s.id] });
      if (student.pendingView) { const v = student.pendingView; student.pendingView = null; applyView(v); }
    } else if (a.kind === 'erase' && a.removed.length) pushUndo({ type: 'erase', strokes: a.removed });
    else if (a.kind === 'laser') flushOut(a);
    else if (a.kind === 'box') { sendView(a.st); save(); }
    updateCursor();
    dirty = true;
  }

  function pushUndo(u) {
    u.pg = page.cur;
    undoStack.push(u);
    if (undoStack.length > 300) undoStack.shift();
    redoStack.length = 0;            // something new happened, so there is nothing left to redo
  }
  // Turn a change back. Returns the change that would bring it back again (for redo), or null if nothing was left to change.
  function revert(u) {
    if (u.type === 'add') {
      const list = u.ids.map(id => strokes.get(id)).filter(Boolean);
      if (!list.length) return null;
      list.forEach(s => { strokes.delete(s.id); sel.ids.delete(s.id); });
      net.remove(list);
      return { type: 'erase', strokes: list.map(plain), pg: u.pg };
    }
    if (u.type === 'move') {
      const list = u.ids.map(id => strokes.get(id)).filter(Boolean);
      if (!list.length) return null;
      moveStrokes(list, -u.dx, -u.dy);
      net.move(list, -u.dx, -u.dy);
      return { type: 'move', ids: u.ids, dx: -u.dx, dy: -u.dy, pg: u.pg };
    }
    const list = u.strokes.filter(o => !strokes.has(o.id)).map(mkStroke);
    if (!list.length) return null;
    list.forEach(s => strokes.set(s.id, s));
    net.add(list);
    return { type: 'add', ids: list.map(s => s.id), pg: u.pg };
  }
  // Undo and redo only reach changes on the page everyone is looking at.
  function history(from, to) {
    if (!role.host && (!student.connected || locks.paused)) return;
    if (act) return;
    for (let i = from.length - 1; i >= 0; i--) {
      if (from[i].pg !== page.cur) continue;
      const back = revert(from.splice(i, 1)[0]);
      if (back) { to.push(back); dirty = true; return; }
    }
  }
  const undo = () => history(undoStack, redoStack);
  const redo = () => history(redoStack, undoStack);

  function updateCursor(hit) {
    let c;
    if (act && act.kind === 'pan') c = 'grabbing';
    else if (act && act.kind === 'box') c = act.mode === 'move' ? 'grabbing' : (act.corner % 2 ? 'nesw-resize' : 'nwse-resize');
    else if (hit) c = hit.mode === 'move' ? 'grab' : (hit.corner % 2 ? 'nesw-resize' : 'nwse-resize');
    else if (act && act.kind === 'move') c = 'grabbing';
    else if (spaceDown || me.tool === 'hand') c = viewLocked() ? 'default' : 'grab';
    else if (me.tool === 'select') c = hover && inSel(...toWorld(hover.x, hover.y), 4 / cam.z) ? 'move' : 'default';
    else if (me.tool === 'eraser' || me.tool === 'laser') c = 'none';
    else c = 'crosshair';
    cv.style.cursor = c;
  }

  // ---------- toolbar ----------
  function buildToolbar() {
    for (const b of $$('#tool-buttons [data-tool]')) b.addEventListener('click', () => setTool(b.dataset.tool));
    const sw = $('#swatches');
    for (const [c, n] of COLORS) {
      const b = el('button', { type: 'button', class: 'swatch', 'aria-label': n, title: n, 'data-color': c });
      b.style.setProperty('--c', c);
      b.addEventListener('click', () => { setStyle({ color: c }); closePops(); });
      sw.append(b);
    }
    const sz = $('#sizes');
    SIZE_NAMES.forEach((n, i) => {
      const b = el('button', { type: 'button', class: 'size', 'aria-label': n, title: n, 'data-size': i });
      const d = el('span'); d.style.width = d.style.height = [5, 9, 15][i] + 'px';
      b.append(d);
      b.addEventListener('click', () => setStyle({ size: i }));
      sz.append(b);
    });
    popover($('#style-btn'), $('#style-pop'));
    popover($('#more-btn'), $('#more-pop'));
    $('#undo-btn').addEventListener('click', undo);
    $('#redo-btn').addEventListener('click', redo);
    $('#pdf-btn').addEventListener('click', () => { closePops(); exportPDF(); });
    $('#clear-mine-btn').addEventListener('click', () => { closePops(); clearMine(); });
    $('#fs-btn').addEventListener('click', toggleFullscreen);
    $('#fs-btn').hidden = isStandalone();
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, updateFsBtn);
    $('#sel-del').addEventListener('click', deleteSel);
    $('#grid-btn').addEventListener('click', () => { grid = !grid; store.set('rtn-class-grid', grid); dirty = true; updateToolbar(); });
    $('#save-btn').addEventListener('click', () => { closePops(); exportPNG(); });
    $('#clear-btn').addEventListener('click', () => { closePops(); clearBoard(); });
    $('#zoom-in').addEventListener('click', () => { if (!viewLocked()) zoomAt(W / 2, H / 2, cam.z * 1.25); });
    $('#zoom-out').addEventListener('click', () => { if (!viewLocked()) zoomAt(W / 2, H / 2, cam.z / 1.25); });
    $('#zoom-reset').addEventListener('click', () => { if (!viewLocked()) zoomAt(W / 2, H / 2, 1); });
  }

  function popover(btn, pop) {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const open = pop.hidden;
      closePops();
      pop.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
    });
    pop.addEventListener('pointerdown', e => e.stopPropagation());
  }
  function closePops() {
    for (const p of $$('.pop')) p.hidden = true;
    for (const b of $$('[aria-haspopup]')) b.setAttribute('aria-expanded', 'false');
  }
  document.addEventListener('pointerdown', e => { if (!e.target.closest || !e.target.closest('.pop, [aria-haspopup]')) closePops(); });

  function setTool(t) {
    if (!canChooseTools()) return;
    if (t === 'hand' && viewLocked()) return;
    me.tool = t;
    if (t !== 'select') clearSel();
    toolChanged();
  }
  function setStyle(p) {
    if (!canChooseTools()) return;
    Object.assign(me, p);
    if (p.color && !(me.tool === 'pen' || me.tool === 'hl')) me.tool = 'pen';   // picking a colour means "I want to write"
    toolChanged();
  }
  function toolChanged() {
    updateToolbar();
    if (!role.host && student.connected) net.tool({ type: me.tool, color: me.color, size: me.size });
  }

  function updateToolbar() {
    for (const b of $$('#tool-buttons [data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === me.tool));
    $('[data-tool="hand"]').hidden = viewLocked();
    for (const d of $$('.style-dot')) {
      d.style.setProperty('--c', me.color);
      d.style.setProperty('--s', [8, 12, 17][me.size] + 'px');
    }
    for (const b of $$('#swatches .swatch')) b.setAttribute('aria-pressed', String(b.dataset.color === me.color));
    for (const b of $$('#sizes .size')) b.setAttribute('aria-pressed', String(+b.dataset.size === me.size));
    $('#grid-btn').setAttribute('aria-checked', String(grid));
    const lockedTools = !canChooseTools();
    $('#tool-buttons').hidden = lockedTools;
    $('#style-btn').hidden = lockedTools;
    $('#locked-note').hidden = !lockedTools;
    if (lockedTools) {
      $('#locked-text').textContent = `${TEACHER} picked your ${TOOL_NAMES[me.tool]}`;
      $('#locked-note .style-dot').hidden = !(me.tool === 'pen' || me.tool === 'hl');
    }
    for (const b of $$('#zoom-ctl button')) b.disabled = viewLocked();
    updateCursor();
    dirty = true;
  }

  function exportPNG() {
    const list = [...strokes.values()].filter(onPage);
    if (!list.length) { toast('This page is empty, so there is nothing to save yet.'); return; }
    const bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (const s of list) {
      bb[0] = Math.min(bb[0], s.bb[0] - s.w); bb[1] = Math.min(bb[1], s.bb[1] - s.w);
      bb[2] = Math.max(bb[2], s.bb[2] + s.w); bb[3] = Math.max(bb[3], s.bb[3] + s.w);
    }
    const pad = 40, bx = bb[0] - pad, by = bb[1] - pad, bw = bb[2] - bb[0] + 2 * pad, bh = bb[3] - bb[1] + 2 * pad;
    const k = Math.min(2, 4000 / Math.max(bw, bh));
    const c = document.createElement('canvas');
    c.width = Math.ceil(bw * k); c.height = Math.ceil(bh * k);
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    if (grid) drawGrid(x, { x: bx, y: by, z: k }, c.width, c.height);
    x.setTransform(k, 0, 0, k, -bx * k, -by * k);
    drawStrokes(x, null);
    c.toBlob(blob => {
      download(blob, `classroom-${room}-page${page.cur + 1}-${new Date().toISOString().slice(0, 10)}.png`);
    }, 'image/png');
  }
  function download(blob, name) {
    const a = el('a', { download: name });
    a.href = URL.createObjectURL(blob);
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // Every page with writing on it becomes one PDF page, cropped to the writing. The ink stays sharp at any zoom.
  function exportPDF() {
    const pages = [];
    for (let pg = 0; pg < page.count; pg++) {
      const list = [...strokes.values()].filter(s => s.pg === pg);
      if (list.length) pages.push(list);
    }
    if (!pages.length) { toast('There is no writing to save yet.'); return; }
    const f = v => String(Math.round(v * 100) / 100);
    const rgb = h => [1, 3, 5].map(i => f(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');
    const objs = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /ExtGState /CA 0.35 /ca 0.35 >>'];
    const kids = [];
    for (const list of pages) {
      const bb = [Infinity, Infinity, -Infinity, -Infinity];
      for (const s of list) {
        bb[0] = Math.min(bb[0], s.bb[0] - s.w); bb[1] = Math.min(bb[1], s.bb[1] - s.w);
        bb[2] = Math.max(bb[2], s.bb[2] + s.w); bb[3] = Math.max(bb[3], s.bb[3] + s.w);
      }
      const pad = 30, bx = bb[0] - pad, by = bb[1] - pad, bw = bb[2] - bb[0] + 2 * pad, bh = bb[3] - bb[1] + 2 * pad;
      const k = Math.min(0.75, 14000 / Math.max(bw, bh));      // 0.75 pt per board unit; PDF pages top out near 14400 pt
      const PW = bw * k, PH = bh * k;
      const ops = [`${f(k)} 0 0 ${f(-k)} ${f(-bx * k)} ${f(PH + by * k)} cm`, '1 J 1 j'];
      if (grid) {
        let g = 40;
        while (g * k < 14) g *= 5;
        ops.push('0.902 0.91 0.949 RG', `${f(1 / k)} w`);
        for (let x = Math.ceil(bx / g) * g; x < bx + bw; x += g) ops.push(`${f(x)} ${f(by)} m ${f(x)} ${f(by + bh)} l`);
        for (let y = Math.ceil(by / g) * g; y < by + bh; y += g) ops.push(`${f(bx)} ${f(y)} m ${f(bx + bw)} ${f(y)} l`);
        ops.push('S');
      }
      for (const pass of ['hl', 'pen']) {
        for (const s of list) {
          if (s.tool !== pass) continue;
          const p = s.pts, n = p.length / 2;
          if (!n) continue;
          const ws = s.ws;
          ops.push('q');
          if (s.tool === 'hl') ops.push('/GS1 gs');
          ops.push(`${rgb(s.color)} RG`, `${f(ws ? ws[0] : s.w)} w`, `${f(p[0])} ${f(p[1])} m`);
          if (n === 1) ops.push(`${f(p[0])} ${f(p[1])} l`);      // a dot: a round cap on a zero-length line
          const step = s.w * 0.08;
          let band = ws ? Math.round(ws[0] / step) : 0;
          for (let i = 1; i < n; i++) {
            ops.push(`${f(p[2 * i])} ${f(p[2 * i + 1])} l`);
            if (ws) {
              const b = Math.round(ws[i] / step);
              if (b !== band) { band = b; ops.push('S', `${f(ws[i])} w`, `${f(p[2 * i])} ${f(p[2 * i + 1])} m`); }
            }
          }
          ops.push('S', 'Q');
        }
      }
      const content = ops.join('\n');
      objs.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(PW)} ${f(PH)}] /Resources << /ExtGState << /GS1 3 0 R >> >> /Contents ${objs.length} 0 R >>`);
      kids.push(objs.length);
    }
    objs[1] = `<< /Type /Pages /Kids [${kids.map(n => n + ' 0 R').join(' ')}] /Count ${kids.length} >>`;
    let out = '%PDF-1.4\n';
    const offs = [];
    objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    download(new Blob([out], { type: 'application/pdf' }), `classroom-${room}-${new Date().toISOString().slice(0, 10)}.pdf`);
    toast(pages.length === 1 ? 'Saved 1 page as a PDF.' : `Saved ${pages.length} pages as a PDF.`);
  }

  // ---------- full screen ----------
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  function toggleFullscreen() {
    if (fsElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    const d = document.documentElement;
    const go = d.requestFullscreen || d.webkitRequestFullscreen;
    if (!go) { fullscreenHelp(); return; }
    try {
      const r = go.call(d, { navigationUI: 'hide' });
      if (r && r.catch) r.catch(fullscreenHelp);
      setTimeout(() => { if (!fsElement()) fullscreenHelp(); }, 1200);   // some browsers just ignore the request
    } catch { fullscreenHelp(); }
  }
  function fullscreenHelp() {
    toast('This browser can\'t go full screen from a page. On an iPhone, tap Share, then "Add to Home Screen", and open the classroom from that icon: it fills the whole screen.', 10000);
  }
  function updateFsBtn() {
    const on = !!fsElement(), b = $('#fs-btn');
    b.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
    b.title = on ? 'Leave full screen' : 'Full screen';
    b.querySelector('path').setAttribute('d', on ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5');
    setTimeout(resize, 250);
  }

  // ---------- pages ----------
  function updatePager() {
    $('#page-label').textContent = role.host ? `Page ${page.cur + 1} of ${page.count}` : `Page ${page.cur + 1}`;
    $('#pager').hidden = !role.host && page.count < 2;
    if (role.host) {
      $('#page-prev').disabled = page.cur === 0;
      $('#page-next').disabled = page.cur >= page.count - 1;
    }
  }
  function changePage(cur, count) {
    // Finish anything half-done on the old page first.
    if (act && ['draw', 'erase', 'laser', 'lasso', 'move'].includes(act.kind)) { endAction(); act = { kind: 'none' }; }
    if (role.host && rm.act) rmEndStroke();
    clearSel();
    page.count = clamp(Math.round(count) || 1, 1, MAX_PAGES);
    page.cur = clamp(Math.round(cur) || 0, 0, page.count - 1);
    lasers.clear();
    updatePager();
    dirty = true;
  }

  // ---------- messages on screen ----------
  function setStatus(state, text) { $('#status').dataset.state = state; $('#status-text').textContent = text; }
  function overlay(title, text, btn, spin = true) {
    $('#overlay').hidden = false;
    $('#ov-title').textContent = title;
    $('#ov-text').textContent = text || '';
    $('#ov-spin').hidden = !spin;
    const b = $('#ov-btn');
    b.hidden = !btn;
    if (btn) { b.textContent = btn[0]; b.onclick = btn[1]; }
  }
  const hideOverlay = () => { $('#overlay').hidden = true; };
  function fatal(title, text) { overlay(title, text, ['Reload', () => location.reload()], false); }
  let toastT;
  function toast(text, ms = 3200) {
    const t = $('#toast');
    t.textContent = text; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ---------- start-up shared by both roles ----------
  function startApp() {
    document.body.classList.add('in-app');
    $('#app').hidden = false;
    cv = $('#board');
    ctx = cv.getContext('2d');
    buildToolbar();
    bindInput();
    addEventListener('resize', resize);
    // Some phones report the new size a moment after they finish turning.
    addEventListener('orientationchange', () => setTimeout(resize, 300));
    if (window.visualViewport) visualViewport.addEventListener('resize', () => { if (cv.clientWidth !== W || cv.clientHeight !== H) resize(); });
    resize();
    updateToolbar();
    updatePager();
    requestAnimationFrame(frame);
    if (!window.Peer) fatal('Could not load the classroom', 'Part of the classroom did not download. Check your internet connection and reload the page.');
  }

  // =====================================================================
  // TEACHER (host)
  // =====================================================================
  const students = new Map();       // sid -> student record
  let selected = null;
  let hostPeer = null, hostTries = 0, hostStopped = false;

  // ---------- reMarkable pen (teacher only) ----------
  // A helper on this computer (reMarkable Bridge) reads the pen over USB and sends it here.
  // The reMarkable page is a box on the board, drawn and moved like the student boxes.
  const rm = {
    sid: '__rm', name: 'reMarkable', color: '#313b88', isRm: true, online: false,
    settings: { lockView: false, paused: false }, sw: 1000,
    enabled: false, view: null, rot: 0,
    ws: null, bridge: false, pen: false, retryT: null, warned: false,
    act: null, hover: null, lastFlush: 0, lastCursor: 0,
  };
  const rmAspect = () => (rm.rot % 2 ? 1 / RM_ASPECT : RM_ASPECT);

  function rmSetEnabled(on) {
    rm.enabled = on;
    if (on) {
      if (!rm.view) rmPlaceAtMyView();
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
    updateRmPanel();
    save();
    dirty = true;
  }

  function rmLink(bridge, pen) {
    const had = rm.pen;
    rm.bridge = bridge;
    rm.pen = pen;
    rm.online = bridge && pen;
    if (rm.enabled && pen && !had) toast('reMarkable connected. Write away!');
    else if (rm.enabled && bridge && had && !pen) toast('Lost the reMarkable. Is it awake and plugged in?', 5000);
    if (!pen) { rmEndStroke(); rmCursor(null); }
    updateRmPanel();
    dirty = true;
  }

  function rmConnect() {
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
      else if (m.t === 'pen') rmPen(m);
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
  function rmToWorld(nx, ny) {
    let u = 1 - ny, v = nx;                                  // the reMarkable held sideways
    for (let i = 0; i < rm.rot; i++) [u, v] = [1 - v, u];    // each press of "rotate" turns it a quarter
    const b = rm.view;
    return [b.x + u * b.w, b.y + v * b.h];
  }

  function rmPen(m) {
    if (!rm.view) return;
    const [x, y] = rmToWorld(num(m.x), num(m.y));
    if (m.touch) {
      if (rm.hover) rmCursor(null);
      if (!rm.act) rmBegin(x, y, num(m.p));
      else rmMove(x, y, num(m.p));
    } else {
      if (rm.act) rmEndStroke();
      rmCursor(m.prox ? [x, y] : null);
    }
  }

  const rmScale = () => rm.view.w / 1000;   // sizes are tuned for a page about 1000 board units wide
  // Firm pressure gives a full line, light pressure a fine one.
  const rmWidth = (base, p) => base * (0.3 + 0.95 * Math.pow(clamp(p, 0, 1), 0.75));

  function rmBegin(x, y, p) {
    const t = me.tool;
    if (t === 'eraser') {
      rm.act = { kind: 'erase', removed: [], last: null };
      eraseWorld(x, y, ERASER_PX * rmScale(), rm.act);
    } else if (t === 'laser') {
      rm.act = { kind: 'laser', key: randCode(6), out: [] };
      laserWorld(x, y, rm.act);
    } else if (t === 'select') {
      rm.act = selectStart(x, y, 4 * rmScale());
    } else {
      const tool = t === 'hl' ? 'hl' : 'pen';
      const base = SIZES[tool][me.size];   // same thickness as the mouse pen, however big the reMarkable box is
      const pressure = tool === 'pen';
      const s = mkStroke({
        id: role.sid + ':' + randCode(8), by: role.sid, pg: page.cur, tool, color: me.color,
        w: pressure ? base * 1.25 : base, pts: [r2(x), r2(y)], ws: pressure ? [r2(rmWidth(base, p))] : null,
      });
      strokes.set(s.id, s);
      rm.act = { kind: 'draw', s, base, out: [], ows: pressure ? [] : null, lx: x, ly: y };
      net.begin(s);
    }
    rm.lastFlush = Date.now();
    dirty = true;
  }

  function rmMove(x, y, p) {
    const a = rm.act;
    if (a.kind === 'erase') eraseWorld(x, y, ERASER_PX * rmScale(), a);
    else if (a.kind === 'laser') laserWorld(x, y, a);
    else if (a.kind === 'lasso' || a.kind === 'move') { selectMove(a, x, y, 2 * rmScale()); return; }
    else {
      if (Math.hypot(x - a.lx, y - a.ly) < 0.5 * rmScale()) return;
      a.lx = x; a.ly = y;
      const pt = [r2(x), r2(y)];
      const w = a.ows ? [r2(rmWidth(a.base, p))] : null;
      addPts(a.s, pt, w);
      a.out.push(pt[0], pt[1]);
      if (w) a.ows.push(w[0]);
    }
    // Send at least 30 times a second, even if this tab is not being redrawn.
    if (Date.now() - rm.lastFlush > 33) { rm.lastFlush = Date.now(); flushOut(a); }
    dirty = true;
  }

  function rmEndStroke() {
    const a = rm.act;
    rm.act = null;
    if (!a) return;
    if (a.kind === 'lasso' || a.kind === 'move') { selectEnd(a); return; }
    flushOut(a);
    if (a.kind === 'draw') pushUndo({ type: 'add', ids: [a.s.id] });
    else if (a.kind === 'erase' && a.removed.length) pushUndo({ type: 'erase', strokes: a.removed });
    dirty = true;
  }

  function rmCursor(pt) {
    const had = !!rm.hover;
    rm.hover = pt;
    dirty = true;
    if (!role.host) return;
    if (pt) {
      if (Date.now() - rm.lastCursor > 33) { rm.lastCursor = Date.now(); hostBroadcast({ t: 'cursor', x: r2(pt[0]), y: r2(pt[1]) }); }
    } else if (had) hostBroadcast({ t: 'cursor', off: 1 });
  }

  function rmPlaceAtMyView() {
    rm.view = fitAtCorner(1 / rmAspect(), 1, 1e7);
    dirty = true;
    save();
  }

  function rmRotate() {
    const v = rm.view;
    rm.rot = (rm.rot + 1) % 4;
    if (v) rm.view = { x: v.x + v.w / 2 - v.h / 2, y: v.y + v.h / 2 - v.w / 2, w: v.h, h: v.w };
    dirty = true;
    save();
  }

  function updateRmPanel() {
    if (!role.host) return;
    $('#rm-on').checked = rm.enabled;
    $('#rm-actions').hidden = !rm.enabled;
    $('#rm-state').textContent =
      !rm.enabled ? 'Off. Turn it on to write on the board with the reMarkable pen.'
      : !rm.bridge ? 'The helper is not running on this computer. Start "Start reMarkable bridge".'
      : !rm.pen ? 'Waiting for the reMarkable. Is it awake and plugged in?'
      : 'Connected. Write away!';
  }

  function newStudent(sid, name) {
    const used = new Set([...students.values()].map(s => s.color));
    const color = BOX_COLORS.find(c => !used.has(c)) || BOX_COLORS[students.size % BOX_COLORS.length];
    return {
      sid, name: name || 'Student', color, admitted: false, online: false, conn: null, view: null,
      sw: 0, sh: 0, lastSeen: 0, dragT: 0,
      settings: { tool: { type: 'pen', color: COLORS[0][0], size: 1 }, lockTools: false, lockView: false, paused: false },
    };
  }

  function startHost() {
    role.host = true;
    role.sid = 'T';
    me.color = COLORS[1][0];
    document.body.classList.add('is-host');
    const saved = store.get(BOARD_KEY, null);
    if (saved) {
      for (const o of saved.strokes || []) { const s = mkStroke(o); strokes.set(s.id, s); }
      if (saved.cam) Object.assign(cam, { x: num(saved.cam.x), y: num(saved.cam.y), z: clamp(num(saved.cam.z, 1), MIN_Z, MAX_Z) });
      for (const o of saved.students || []) {
        const st = newStudent(o.sid, o.name);
        Object.assign(st, { color: o.color || st.color, settings: o.settings || st.settings, view: o.view || null, admitted: true });
        students.set(st.sid, st);
      }
      if (saved.rm) {
        const v = saved.rm.view;
        if (v && num(v.w) > 0 && num(v.h) > 0) rm.view = { x: num(v.x), y: num(v.y), w: num(v.w), h: num(v.h) };
        rm.rot = clamp(Math.round(num(saved.rm.rot)), 0, 3);
        rm.enabled = !!saved.rm.enabled;
      }
      if (saved.page) {
        page.count = clamp(Math.round(num(saved.page.count, 1)), 1, MAX_PAGES);
        page.cur = clamp(Math.round(num(saved.page.cur)), 0, page.count - 1);
      }
    }
    startApp();
    buildPanel();
    refreshPanel();
    updateRmPanel();
    if (rm.enabled) rmConnect();
    setStatus('wait', 'Opening the classroom…');
    addEventListener('pagehide', doSave);

    // Only one tab may host a room, so check for another one first.
    let otherTab = false;
    const bc = 'BroadcastChannel' in window ? new BroadcastChannel('rtn-class-' + room) : null;
    if (bc) {
      bc.onmessage = e => {
        if (e.data === 'who' && hostPeer) bc.postMessage('here');
        else if (e.data === 'here') otherTab = true;
      };
      bc.postMessage('who');
    }
    setTimeout(() => {
      if (otherTab) {
        hostStopped = true;
        fatal('This classroom is open in another tab', 'Use the other tab, or close it and reload this one.');
        return;
      }
      openHostPeer();
      setInterval(hostWatchdog, 4000);
    }, bc ? 400 : 0);
  }

  function openHostPeer() {
    if (hostStopped) return;
    if (++hostTries > 25) { hostStopped = true; fatal('Could not open the classroom', 'The connection service is not responding. Check your internet connection and reload.'); return; }
    const peer = new Peer(PREFIX + room, { debug: 0 });
    hostPeer = peer;
    peer.on('open', () => {
      hostTries = 0;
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
        hostStopped = true;
        fatal('This browser cannot run the classroom', 'Please use a recent Chrome, Safari, Edge or Firefox.');
      } else if (err.type !== 'peer-unavailable') {
        setStatus('bad', 'Offline, retrying…');
      }
    });
  }

  function hostWatchdog() {
    if (hostStopped) return;
    if (!hostPeer || hostPeer.destroyed) openHostPeer();
    else if (hostPeer.disconnected) { try { hostPeer.reconnect(); } catch { /* fine */ } }
    const t = Date.now();
    for (const st of students.values()) {
      if (!st.conn) continue;
      if (t - st.lastSeen > 15000) { const c = st.conn; try { c.close(); } catch { /* fine */ } markOffline(st, c); }
      else hostSendTo(st, { t: 'ping' });
    }
  }

  function onHostConnection(conn) {
    conn.on('data', m => onHostData(conn, m));
    conn.on('close', () => { if (conn._st) markOffline(conn._st, conn); });
    conn.on('error', () => { if (conn._st) markOffline(conn._st, conn); });
  }

  function markOffline(st, conn) {
    if (st.conn !== conn) return;
    st.conn = null;
    st.online = false;
    for (const k of [...lasers.keys()]) if (k.startsWith(st.sid + ':')) lasers.delete(k);
    if (!st.admitted) students.delete(st.sid);
    refreshPanel();
    dirty = true;
  }

  function hostSendTo(st, msg) {
    if (st.conn && st.conn.open) { try { st.conn.send(msg); } catch { /* the heartbeat will notice */ } }
  }
  function hostBroadcast(msg) {
    for (const st of students.values()) if (st.admitted) hostSendTo(st, msg);
  }
  function sendStrokes(send, list) {
    for (let i = 0; i < list.length; i += 50) send({ t: 'add', strokes: list.slice(i, i + 50).map(plain) });
  }
  // Teacher strokes go to everyone; a student's strokes only ever go back to that student.
  function route(list, toStudent, toAll) {
    const groups = new Map();
    for (const s of list) { if (!groups.has(s.by)) groups.set(s.by, []); groups.get(s.by).push(s); }
    for (const [by, part] of groups) {
      if (by === 'T') toAll(part);
      else { const st = students.get(by); if (st && st.admitted) toStudent(st, part); }
    }
  }
  const hostNet = {
    begin(s) { hostBroadcast({ t: 'begin', s: plain(s) }); save(); },
    pts(id, p, ws) { hostBroadcast(ws ? { t: 'pts', id, p, ws } : { t: 'pts', id, p }); save(); },
    remove(list) {
      const msg = part => ({ t: 'remove', ids: part.map(s => s.id) });
      route(list, (st, part) => hostSendTo(st, msg(part)), part => hostBroadcast(msg(part)));
      save();
    },
    add(list) {
      route(list, (st, part) => sendStrokes(m => hostSendTo(st, m), part), part => sendStrokes(hostBroadcast, part));
      save();
    },
    move(list, dx, dy) {
      const msg = part => ({ t: 'move', ids: part.map(s => s.id), dx, dy });
      route(list, (st, part) => hostSendTo(st, msg(part)), part => hostBroadcast(msg(part)));
      save();
    },
    laser(k, p) { hostBroadcast({ t: 'laser', k, p }); },
  };

  function onHostData(conn, m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'hello') {
      const sid = String(m.sid || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
      if (!sid) return;
      let st = students.get(sid);
      if (st && st.conn && st.conn !== conn) { const old = st.conn; st.conn = null; try { old.close(); } catch { /* fine */ } }
      if (!st) { st = newStudent(sid, cleanName(m.name)); students.set(sid, st); }
      st.name = cleanName(m.name) || st.name;
      st.conn = conn; conn._st = st;
      st.online = true; st.lastSeen = Date.now();
      st.sw = clamp(num(m.sw, 400), 100, 5000); st.sh = clamp(num(m.sh, 700), 100, 5000);
      if (st.admitted) welcome(st);
      else { hostSendTo(st, { t: 'waiting' }); knock(st); }
      refreshPanel();
      return;
    }
    const st = conn._st;
    if (!st || st.conn !== conn) return;
    st.lastSeen = Date.now();
    if (!st.admitted) return;
    const own = id => typeof id === 'string' && id.startsWith(st.sid + ':');
    switch (m.t) {
      case 'sbegin': {
        const o = m.s || {};
        if (!own(o.id) || strokes.has(o.id)) return;
        if (st.settings.paused) { hostSendTo(st, { t: 'remove', ids: [o.id] }); return; }
        const s = mkStroke({ ...o, by: st.sid, pg: Math.min(num(o.pg), page.count - 1) });
        if (st.settings.lockTools) {
          const t = st.settings.tool;
          s.tool = t.type === 'hl' ? 'hl' : 'pen';
          s.color = t.color;
        }
        strokes.set(s.id, s);
        dirty = true; save();
        break;
      }
      case 'spts': {
        const s = strokes.get(m.id);
        if (s && s.by === st.sid) { addPts(s, numArr(m.p)); dirty = true; save(); }
        break;
      }
      case 'erase':
        for (const id of m.ids || []) { const s = strokes.get(id); if (s && s.by === st.sid) strokes.delete(id); }
        dirty = true; save();
        break;
      case 'add':
        for (const o of m.strokes || []) if (own(o.id) && !strokes.has(o.id)) { const s = mkStroke({ ...o, by: st.sid }); strokes.set(s.id, s); }
        dirty = true; save();
        break;
      case 'smove': {
        const dx = clamp(num(m.dx), -1e6, 1e6), dy = clamp(num(m.dy), -1e6, 1e6);
        moveStrokes((m.ids || []).map(id => strokes.get(id)).filter(s => s && s.by === st.sid), dx, dy);
        save();
        break;
      }
      case 'view':
        st.sw = clamp(num(m.sw, st.sw), 100, 5000); st.sh = clamp(num(m.sh, st.sh), 100, 5000);
        if (Date.now() - st.dragT < 700) return;      // the teacher is moving this box right now
        if (num(m.w) > 0 && num(m.h) > 0) { st.view = { x: num(m.x), y: num(m.y), w: num(m.w), h: num(m.h) }; dirty = true; save(); }
        break;
      case 'laser': {
        const p = numArr(m.p);
        const k = st.sid + ':' + String(m.k).slice(0, 12);
        for (let i = 0; i + 1 < p.length; i += 2) pushLaser(k, p[i], p[i + 1], st.color);
        break;
      }
      case 'tool':
        if (!st.settings.lockTools && m.tool) {
          const t = m.tool;
          st.settings.tool = {
            type: STUDENT_TOOLS.includes(t.type) ? t.type : (t.type === 'hand' ? st.settings.tool.type : 'pen'),
            color: COLOR_SET.has(t.color) ? t.color : COLORS[0][0],
            size: clamp(Math.round(num(t.size, 1)), 0, 2),
          };
          refreshPanel(); save();
        }
        break;
    }
  }

  function welcome(st) {
    hostSendTo(st, { t: 'welcome', settings: st.settings, color: st.color, page: { cur: page.cur, count: page.count } });
    sendStrokes(m => hostSendTo(st, m), [...strokes.values()].filter(s => s.by === 'T' || s.by === st.sid));
    if (st.view) sendView(st); else placeAtMyView(st);
  }

  function knock(st) {
    setPanel(true);
    toast(`${st.name} wants to join. Let them in from the Students panel.`, 6000);
    chime();
    refreshPanel();
  }

  let audio;
  function chime() {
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

  function admit(st) {
    st.admitted = true;
    welcome(st);
    selectStudent(st.sid);
    save();
  }
  function deny(st) {
    hostSendTo(st, { t: 'denied' });
    const c = st.conn;
    students.delete(st.sid);
    setTimeout(() => { try { c && c.close(); } catch { /* fine */ } }, 300);
    refreshPanel();
  }
  function removeStudent(st) {
    if (!confirm(`Remove ${st.name} from the classroom? Their writing stays on the board.`)) return;
    hostSendTo(st, { t: 'kicked' });
    const c = st.conn;
    students.delete(st.sid);
    if (selected === st.sid) selected = null;
    setTimeout(() => { try { c && c.close(); } catch { /* fine */ } }, 300);
    refreshPanel(); save(); dirty = true;
  }

  // Student views are rectangles in board coordinates, shaped like their screen.
  function sendView(st) {
    if (!st.view) return;
    st.dragT = Date.now();
    hostSendTo(st, { t: 'setview', x: st.view.x, y: st.view.y, w: st.view.w });
  }
  function placeAtMyView(st) {
    st.view = fitAtCorner((st.sh || 700) / (st.sw || 400), (st.sw || 400) / MAX_Z, (st.sw || 400) / MIN_Z);
    sendView(st);
    dirty = true;
    save();
  }
  // A box (height / width = a) lined up with the top-left corner of what the teacher can see, as big as fits.
  // Everyone brought to the teacher's view shares that corner, so their writing lines up.
  function fitAtCorner(a, minW, maxW) {
    const tv = visibleView(), mx = 12 / cam.z, my = (TAB_H + 10) / cam.z;
    const w = clamp(Math.min(tv.w - 2 * mx, (tv.h - my - mx) / a), minW, maxW);
    return { x: tv.x + mx, y: tv.y + my, w, h: w * a };
  }
  // The part of the teacher's screen not covered by the bars and the Students panel, in screen pixels.
  function visibleArea() {
    const panel = $('#panel');
    const right = !panel.hidden && W > 700 ? W - panel.getBoundingClientRect().left : 0;
    return { x: 0, y: 56, w: W - right, h: H - 56 - 76 };
  }
  function visibleView() {
    const a = visibleArea();
    return { x: cam.x + a.x / cam.z, y: cam.y + a.y / cam.z, w: a.w / cam.z, h: a.h / cam.z };
  }
  function findStudent(st) {
    const v = st.view;
    if (!v) { toast(`${st.name} has not shown up on the board yet.`); return; }
    const a = visibleArea();
    const z = clamp(Math.min(a.w / (v.w * 1.25), a.h / (v.h * 1.15)), MIN_Z, MAX_Z);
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
    ctx.font = '600 13px system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
    const tw = ctx.measureText(label).width + 18;
    return { x, y, w, h, label, tab: { x, y: Math.max(y - TAB_H, 56), w: tw, h: TAB_H } };
  }
  function boxList() {
    const list = [...students.values()].filter(st => st.admitted && st.view);
    if (rm.enabled && rm.view) list.unshift(rm);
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

  function drawBoxes() {
    for (const g of boxGeoms()) {
      const st = g.st;
      const sel = st.sid === selected;
      ctx.save();
      ctx.globalAlpha = st.online ? 1 : 0.55;
      ctx.fillStyle = st.color;
      ctx.globalAlpha *= 0.05;
      ctx.fillRect(g.x, g.y, g.w, g.h);
      ctx.globalAlpha = st.online ? 1 : 0.55;
      ctx.strokeStyle = st.color;
      ctx.lineWidth = sel ? 3 : 2;
      ctx.setLineDash(st.online ? [] : [7, 5]);
      ctx.strokeRect(g.x, g.y, g.w, g.h);
      ctx.setLineDash([]);
      const t = g.tab;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(t.x, t.y, t.w, t.h, [6, 6, 0, 0]); else ctx.rect(t.x, t.y, t.w, t.h);
      ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(g.label, t.x + 9, t.y + t.h / 2 + 1);
      for (const [cx, cy] of corners(g)) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(cx - 6, cy - 6, 12, 12);
        ctx.lineWidth = 2;
        ctx.strokeRect(cx - 6, cy - 6, 12, 12);
      }
      ctx.restore();
    }
  }
  const corners = g => [[g.x, g.y], [g.x + g.w, g.y], [g.x + g.w, g.y + g.h], [g.x, g.y + g.h]];   // tl, tr, br, bl

  function hitBox(p) {
    if (!p) return null;
    const list = boxGeoms();
    // Selected box first, then the most recent.
    list.sort((a, b) => (a.st.sid === selected) - (b.st.sid === selected));
    for (let i = list.length - 1; i >= 0; i--) {
      const g = list[i], st = g.st, t = g.tab;
      if (p.x >= t.x && p.x <= t.x + t.w && p.y >= t.y && p.y <= t.y + t.h) return { st, mode: 'move' };
      const cs = corners(g);
      for (let c = 0; c < 4; c++) if (Math.abs(p.x - cs[c][0]) <= 13 && Math.abs(p.y - cs[c][1]) <= 13) return { st, mode: 'resize', corner: c };
    }
    return null;
  }

  function startBoxDrag(hit, p, pid) {
    selectStudent(hit.st.sid);
    act = { kind: 'box', pid, st: hit.st, mode: hit.mode, corner: hit.corner, sx: p.x, sy: p.y, v0: { ...hit.st.view }, lastSend: 0 };
    updateCursor();
  }
  function moveBox(sx, sy) {
    const { st, v0 } = act;
    const v = st.view;
    if (act.mode === 'move') {
      v.x = v0.x + (sx - act.sx) / cam.z;
      v.y = v0.y + (sy - act.sy) / cam.z;
    } else {
      // Resize around the opposite corner, keeping the shape of the student's screen.
      const a = v0.h / v0.w, c = act.corner;
      const ax = c === 0 || c === 3 ? v0.x + v0.w : v0.x;
      const ay = c === 0 || c === 1 ? v0.y + v0.h : v0.y;
      const [px, py] = toWorld(sx, sy);
      const w = clamp(Math.max(Math.abs(px - ax), Math.abs(py - ay) / a), (st.sw || 400) / MAX_Z, (st.sw || 400) / MIN_Z);
      const h = w * a;
      v.w = w; v.h = h;
      v.x = c === 0 || c === 3 ? ax - w : ax;
      v.y = c === 0 || c === 1 ? ay - h : ay;
    }
    st.dragT = Date.now();
    dirty = true;
    if (Date.now() - act.lastSend > 40) { act.lastSend = Date.now(); sendView(st); }
  }

  function clearBoard() {
    const list = [...strokes.values()].filter(onPage);
    if (!list.length) { toast('This page is already empty.'); return; }
    if (!confirm(`Clear everything on page ${page.cur + 1} for everyone? You can undo this.`)) return;
    removeAll(list);
  }
  function clearStudent(st) {
    const list = [...strokes.values()].filter(s => s.by === st.sid && onPage(s));
    if (!list.length) { toast(`${st.name} has not written anything on this page.`); return; }
    removeAll(list);
    toast(`Cleared ${st.name}'s writing. Press undo to bring it back.`);
  }

  function setPage(n, count = page.count) {
    n = clamp(n, 0, count - 1);
    if (n === page.cur && count === page.count) return;
    changePage(n, count);
    hostBroadcast({ t: 'page', cur: page.cur, count: page.count });
    save();
  }
  function addPage() {
    if (page.count >= MAX_PAGES) { toast('That is the most pages one classroom can hold.'); return; }
    setPage(page.count, page.count + 1);
    toast(`Added page ${page.count}.`);
  }

  let saveT;
  function save() { if (!role.host) return; clearTimeout(saveT); saveT = setTimeout(doSave, 800); }
  function doSave() {
    const ok = store.set(BOARD_KEY, {
      v: 1,
      cam: { x: cam.x, y: cam.y, z: cam.z },
      strokes: [...strokes.values()].map(plain),
      students: [...students.values()].filter(s => s.admitted).map(s => ({ sid: s.sid, name: s.name, color: s.color, settings: s.settings, view: s.view })),
      rm: { enabled: rm.enabled, view: rm.view, rot: rm.rot },
      page: { cur: page.cur, count: page.count },
    });
    if (!ok && strokes.size) toast('The board is too big to keep in this browser. Save it as a picture from the ⋯ menu.', 6000);
  }

  // ---------- teacher panel ----------
  function buildPanel() {
    const link = `${location.origin}${location.pathname}?room=${room}&join`;
    $('#invite-link').value = link;
    $('#room-code').textContent = room;
    $('#copy-btn').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(link); } catch { $('#invite-link').select(); document.execCommand('copy'); }
      toast('Invite link copied.');
    });
    $('#invite-link').addEventListener('focus', e => e.target.select());
    $('#rm-on').addEventListener('change', e => rmSetEnabled(e.target.checked));
    $('#rm-here').addEventListener('click', rmPlaceAtMyView);
    $('#rm-find').addEventListener('click', () => findStudent(rm));
    $('#rm-rotate').addEventListener('click', rmRotate);
    $('#page-prev').addEventListener('click', () => setPage(page.cur - 1));
    $('#page-next').addEventListener('click', () => setPage(page.cur + 1));
    $('#page-add').addEventListener('click', addPage);
    $('#panel-btn').addEventListener('click', () => setPanel($('#panel').hidden));
    $('#panel-close').addEventListener('click', () => setPanel(false));
    $('#bring-all').addEventListener('click', () => {
      const list = [...students.values()].filter(s => s.admitted && s.online);
      if (rm.enabled) rmPlaceAtMyView();
      if (!list.length && !rm.enabled) { toast('Nobody is in the classroom right now.'); return; }
      list.forEach(placeAtMyView);
    });

    const tools = $('#ctl-tools');
    for (const t of STUDENT_TOOLS) {
      const b = el('button', { type: 'button', 'data-tool': t }, { pen: 'Pen', hl: 'Highlight', eraser: 'Eraser', laser: 'Laser', select: 'Select' }[t]);
      b.addEventListener('click', () => setFor({ tool: { type: t } }));
      tools.append(b);
    }
    const cols = $('#ctl-colors');
    for (const [c, n] of COLORS) {
      const b = el('button', { type: 'button', class: 'swatch', 'aria-label': n, title: n, 'data-color': c });
      b.style.setProperty('--c', c);
      b.addEventListener('click', () => {
        const st = students.get(selected);
        const t = st && st.settings.tool.type;
        setFor({ tool: t === 'pen' || t === 'hl' ? { color: c } : { color: c, type: 'pen' } });
      });
      cols.append(b);
    }
    const sizes = $('#ctl-sizes');
    SIZE_NAMES.forEach((n, i) => {
      const b = el('button', { type: 'button', 'data-size': i }, n);
      b.addEventListener('click', () => setFor({ tool: { size: i } }));
      sizes.append(b);
    });
    $('#ctl-locktools').addEventListener('change', e => setFor({ lockTools: e.target.checked }));
    $('#ctl-lockview').addEventListener('change', e => setFor({ lockView: e.target.checked }));
    $('#ctl-paused').addEventListener('change', e => setFor({ paused: e.target.checked }));
    const withSel = fn => () => { const st = students.get(selected); if (st) fn(st); };
    $('#ctl-find').addEventListener('click', withSel(findStudent));
    $('#ctl-bring').addEventListener('click', withSel(st => { if (!st.online) toast(`${st.name} is offline.`); else placeAtMyView(st); }));
    $('#ctl-clear').addEventListener('click', withSel(clearStudent));
    $('#ctl-remove').addEventListener('click', withSel(removeStudent));
    setPanel(innerWidth > 700);
  }

  function setPanel(open) {
    $('#panel').hidden = !open;
    $('#panel-btn').setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('panel-open', open);
  }

  function selectStudent(sid) {
    selected = sid;
    refreshPanel();
    dirty = true;
  }

  function setFor(patch) {
    const st = students.get(selected);
    if (!st) return;
    if (patch.tool) st.settings.tool = { ...st.settings.tool, ...patch.tool };
    for (const k of ['lockTools', 'lockView', 'paused']) if (k in patch) st.settings[k] = patch[k];
    hostSendTo(st, { t: 'settings', settings: st.settings });
    refreshPanel();
    save();
    dirty = true;
  }

  function refreshPanel() {
    if (!role.host) return;
    dirty = true;
    const list = [...students.values()];
    const waiting = list.filter(s => !s.admitted).length;
    const count = $('#student-count');
    count.textContent = waiting ? `${waiting} waiting` : list.filter(s => s.online).length;
    count.classList.toggle('knock', !!waiting);
    document.title = (waiting ? `(${waiting}) Someone is waiting · ` : '') + 'Classroom | Roaming the Numerals';
    $('#roster-empty').hidden = list.length > 0;

    const ul = $('#roster');
    ul.replaceChildren();
    for (const st of list) {
      const li = el('li', { class: 'st' + (st.online ? '' : ' off') });
      if (st.sid === selected) li.setAttribute('aria-current', 'true');
      const main = el('button', { type: 'button', class: 'st-main' });
      const dot = el('span', { class: 'st-dot' }); dot.style.setProperty('--c', st.color);
      const state = !st.admitted ? 'Wants to join' : st.online ? (st.settings.paused ? 'Pencils down' : 'In class') : 'Offline';
      main.append(dot, el('span', { class: 'st-name' }, st.name), el('span', { class: 'st-state' }, state));
      main.addEventListener('click', () => { if (st.admitted) { selectStudent(st.sid); findStudent(st); } });
      li.append(main);
      if (!st.admitted) {
        const k = el('div', { class: 'st-knock' });
        const yes = el('button', { type: 'button', class: 'admit' }, 'Let in');
        const no = el('button', { type: 'button' }, 'Not now');
        yes.addEventListener('click', () => admit(st));
        no.addEventListener('click', () => deny(st));
        k.append(yes, no);
        li.append(k);
      }
      ul.append(li);
    }

    const st = students.get(selected);
    const show = !!(st && st.admitted);
    $('#ctl').hidden = !show;
    if (!show) return;
    const s = st.settings;
    $('#ctl-title').textContent = `${st.name}'s controls`;
    for (const b of $$('#ctl-tools button')) b.setAttribute('aria-pressed', String(b.dataset.tool === s.tool.type));
    for (const b of $$('#ctl-colors .swatch')) b.setAttribute('aria-pressed', String(b.dataset.color === s.tool.color));
    for (const b of $$('#ctl-sizes button')) b.setAttribute('aria-pressed', String(+b.dataset.size === s.tool.size));
    $('#ctl-locktools').checked = s.lockTools;
    $('#ctl-lockview').checked = s.lockView;
    $('#ctl-paused').checked = s.paused;
  }

  // =====================================================================
  // STUDENT
  // =====================================================================
  const student = { connected: false, gone: false, peer: null, conn: null, retryT: null, lastMsg: 0, name: '', color: '', pendingView: null, cursor: null, cursorT: 0 };

  function send(m) {
    const c = student.conn;
    if (c && c.open) { try { c.send(m); } catch { /* the heartbeat will notice */ } }
  }
  const studentNet = {
    begin(s) { send({ t: 'sbegin', s: plain(s) }); },
    pts(id, p) { send({ t: 'spts', id, p }); },
    remove(list) { send({ t: 'erase', ids: list.map(s => s.id) }); },
    add(list) { sendStrokes(send, list); },
    laser(k, p) { send({ t: 'laser', k, p }); },
    move(list, dx, dy) { send({ t: 'smove', ids: list.map(s => s.id), dx, dy }); },
    tool(t) { send({ t: 'tool', tool: t }); },
  };

  function startStudent(name) {
    role.host = false;
    let sid = sessionStorage.getItem('rtn-class-sid');
    if (!sid) { sid = randCode(10); sessionStorage.setItem('rtn-class-sid', sid); }
    role.sid = sid;
    student.name = name;
    sessionStorage.setItem('rtn-class-joined', room);
    startApp();
    setStatus('wait', 'Connecting…');
    overlay('Connecting…', `Finding ${TEACHER}'s classroom.`);
    if (!window.Peer) return;
    makePeer();
    setInterval(() => {
      // A phone that slept or switched apps can lose the connection without telling us.
      if (student.conn && student.conn.open && Date.now() - student.lastMsg > 13000) {
        try { student.conn.close(); } catch { /* fine */ }
        lost();
      }
    }, 3000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (!student.conn || !student.conn.open) sconnect();
      wakeLock();
    });
  }

  function makePeer() {
    if (student.peer && !student.peer.destroyed) { try { student.peer.destroy(); } catch { /* fine */ } }
    const peer = new Peer({ debug: 0 });
    student.peer = peer;
    peer.on('open', () => { if (student.peer === peer) sconnect(); });
    peer.on('error', err => {
      if (student.gone || student.peer !== peer) return;
      if (err.type === 'peer-unavailable') {
        student.conn = null;
        student.connected = false;
        setStatus('wait', `Waiting for ${TEACHER}`);
        overlay(`Waiting for ${TEACHER}…`, `${TEACHER} hasn't opened this classroom yet. You'll join as soon as it opens.`);
        clearTimeout(student.retryT);
        student.retryT = setTimeout(sconnect, 3000);
      } else if (err.type === 'browser-incompatible') {
        student.gone = true;
        fatal('This browser cannot run the classroom', 'Please use a recent Chrome, Safari, Edge or Firefox.');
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
    const c = peer.connect(PREFIX + room, { reliable: true });
    student.conn = c;
    c.on('open', () => {
      if (student.conn !== c) return;
      clearTimeout(student.retryT);
      student.lastMsg = Date.now();
      c.send({ t: 'hello', sid: role.sid, name: student.name, sw: W, sh: H });
    });
    c.on('data', m => { if (student.conn === c) onStudentData(m); });
    c.on('close', () => { if (student.conn === c) lost(); });
    c.on('error', () => { if (student.conn === c) lost(); });
    student.retryT = setTimeout(() => { if (student.conn === c && !c.open) { try { c.close(); } catch { /* fine */ } lost(); } }, 10000);
  }

  function lost() {
    if (student.gone) return;
    student.connected = false;
    student.conn = null;
    act = null;
    setStatus('wait', 'Reconnecting…');
    overlay('Reconnecting…', `Lost the connection to ${TEACHER}'s classroom. Trying again…`);
    clearTimeout(student.retryT);
    student.retryT = setTimeout(sconnect, 1500);
  }

  function leave(title, text) {
    student.gone = true;
    student.connected = false;
    clearTimeout(student.retryT);
    sessionStorage.removeItem('rtn-class-joined');
    try { student.peer.destroy(); } catch { /* fine */ }
    setStatus('bad', 'Not connected');
    overlay(title, text, ['Back to the website', () => { location.href = 'index.html'; }], false);
  }

  function onStudentData(m) {
    if (!m || typeof m !== 'object') return;
    student.lastMsg = Date.now();
    switch (m.t) {
      case 'ping': send({ t: 'pong' }); return;
      case 'waiting':
        setStatus('wait', 'Waiting to be let in');
        overlay(`Waiting for ${TEACHER} to let you in…`, 'Hang tight. This usually takes a few seconds.');
        return;
      case 'welcome':
        strokes.clear(); lasers.clear(); undoStack.length = 0; redoStack.length = 0;
        if (m.page) changePage(num(m.page.cur), num(m.page.count, 1));
        student.color = m.color || '';
        applySettings(m.settings);
        student.connected = true;
        hideOverlay();
        setStatus('ok', `With ${TEACHER}`);
        wakeLock();
        break;
      case 'denied': leave('Not right now', `${TEACHER} didn't let you in this time. Check with ${TEACHER}, then try again.`); return;
      case 'kicked': leave('You have left the classroom', `${TEACHER} closed your spot on the board. Thanks for working with me!`); return;
      case 'add': for (const o of m.strokes || []) if (!strokes.has(o.id)) strokes.set(o.id, mkStroke(o)); break;
      case 'begin': if (m.s && !strokes.has(m.s.id)) strokes.set(m.s.id, mkStroke(m.s)); break;
      case 'pts': { const s = strokes.get(m.id); if (s) addPts(s, numArr(m.p), m.ws ? numArr(m.ws) : null); break; }
      case 'move': moveStrokes((m.ids || []).map(id => strokes.get(id)).filter(Boolean), num(m.dx), num(m.dy)); break;
      case 'cursor': student.cursor = m.off ? null : [num(m.x), num(m.y)]; student.cursorT = now(); break;
      case 'remove':
        for (const id of m.ids || []) {
          strokes.delete(id);
          if (act && act.kind === 'draw' && act.s.id === id) act = { kind: 'none' };
        }
        break;
      case 'settings': applySettings(m.settings); break;
      case 'page': {
        const was = page.cur;
        changePage(num(m.cur), num(m.count, 1));
        if (page.cur !== was) toast(`${TEACHER} turned to page ${page.cur + 1}.`, 2000);
        break;
      }
      case 'setview': applyView(m); break;
      case 'laser': {
        const p = numArr(m.p);
        for (let i = 0; i + 1 < p.length; i += 2) pushLaser('T:' + m.k, p[i], p[i + 1], '#ff2d55');
        break;
      }
    }
    dirty = true;
  }

  function applySettings(s) {
    if (!s) return;
    const wasPaused = locks.paused;
    locks.tools = !!s.lockTools;
    locks.view = !!s.lockView;
    locks.paused = !!s.paused;
    if (s.tool) {
      me.tool = STUDENT_TOOLS.includes(s.tool.type) ? s.tool.type : 'pen';
      me.color = COLOR_SET.has(s.tool.color) ? s.tool.color : COLORS[0][0];
      me.size = clamp(Math.round(num(s.tool.size, 1)), 0, 2);
    }
    if (locks.view && act && (act.kind === 'pan' || act.kind === 'pinch')) act = { kind: 'none' };
    if (locks.paused && act && act.kind === 'draw') endAction();
    const b = $('#banner');
    b.hidden = !locks.paused;
    b.textContent = `✋ Pencils down. ${TEACHER} paused your pen.`;
    if (wasPaused && !locks.paused) toast('Your pen is back on. Go ahead!');
    updateToolbar();
  }

  function applyView(m) {
    if (!(num(m.w) > 0)) return;
    if (act && act.kind === 'draw') { student.pendingView = m; return; }   // never yank the board mid-stroke
    if (act && (act.kind === 'pan' || act.kind === 'pinch')) act = { kind: 'none' };
    setCam(num(m.x), num(m.y), clamp(W / num(m.w), MIN_Z, MAX_Z));
  }

  let reportT = 0, reportTimer = null;
  function scheduleReport() {
    if (reportTimer) return;
    reportTimer = setTimeout(() => {
      reportTimer = null;
      reportT = Date.now();
      if (student.connected) send({ t: 'view', x: cam.x, y: cam.y, w: W / cam.z, h: H / cam.z, sw: W, sh: H });
    }, Math.max(0, 100 - (Date.now() - reportT)));
  }

  async function wakeLock() {
    try { if ('wakeLock' in navigator && document.visibilityState === 'visible') await navigator.wakeLock.request('screen'); } catch { /* optional */ }
  }

  // =====================================================================
  // ENTRY: which screen to show
  // =====================================================================
  function showLanding() {
    $('#landing').hidden = false;
    const name = $('#land-name');
    name.value = store.get('rtn-class-name', '');
    $('#land-form').addEventListener('submit', e => {
      e.preventDefault();
      const code = $('#land-code').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      const n = cleanName(name.value);
      if (!code || !n) return;
      store.set('rtn-class-name', n);
      sessionStorage.setItem('rtn-class-joined', code);
      location.href = `?room=${code}&join`;
    });
    $('#start-btn').addEventListener('click', () => {
      const code = randCode(6);
      store.set(HOSTED_KEY, [code, ...hosted()].slice(0, 20));
      location.href = `?room=${code}`;
    });
    const ul = $('#my-rooms');
    for (const code of hosted()) {
      const li = el('li');
      li.append(el('a', { href: `?room=${code}` }, `Reopen classroom ${code}`));
      ul.append(li);
    }
    ul.hidden = !ul.children.length;
  }

  function showJoin() {
    $('#join').hidden = false;
    $('#join-code').textContent = room;
    const name = $('#join-name');
    name.value = sessionStorage.getItem('rtn-class-myname') || store.get('rtn-class-name', '');
    const go = () => {
      const n = cleanName(name.value);
      if (!n) { name.focus(); return; }
      store.set('rtn-class-name', n);
      sessionStorage.setItem('rtn-class-myname', n);
      $('#join').hidden = true;
      startStudent(n);
    };
    $('#join-form').addEventListener('submit', e => { e.preventDefault(); go(); });
    // Coming back after a reload (or from the start page): skip straight in.
    if (sessionStorage.getItem('rtn-class-joined') === room && cleanName(name.value)) go();
  }

  if (!room) showLanding();
  else if (!params.has('join') && hosted().includes(room)) { net = hostNet; startHost(); }
  else { net = studentNet; showJoin(); }
})();

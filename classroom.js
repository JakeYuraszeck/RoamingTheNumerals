/* Roaming the Numerals classroom: a shared whiteboard for lessons.
 *
 * The teacher's browser is the host and keeps the real copy of the board.
 * Students connect straight to it over WebRTC (PeerJS), so the website can
 * stay a static GitHub Pages site. The host decides what each student
 * receives: the teacher's writing and their own, never another student's.
 */
(() => {
  'use strict';

  // Browsers keep each file of the site for a while, so right after an update a page can arrive older than this
  // script. If the page doesn't match, load it again, fresh (once).
  const BUILD = '6';
  const pageBuild = document.querySelector('meta[name="rtn-build"]');
  if (!pageBuild || pageBuild.content !== BUILD) {
    const u = new URL(location.href);
    if (u.searchParams.get('fresh') !== BUILD) { u.searchParams.set('fresh', BUILD); location.replace(u.href); return; }
  }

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
  const STUDENT_TOOLS = ['pen', 'hl', 'eraser', 'laser', 'select', 'hand'];
  // Paper for each page. Spacing is in board units (a page is PAGE_W by PAGE_H).
  const PAPER = {
    blank: { name: 'Blank' },
    'grid-s': { name: 'Small grid', grid: 20, major: 5 },
    grid: { name: 'Grid', grid: 40 },
    'grid-l': { name: 'Large grid', grid: 80 },
    'dots-s': { name: 'Small dots', dots: 20 },
    dots: { name: 'Dots', dots: 40 },
    'dots-l': { name: 'Large dots', dots: 80 },
    'lines-n': { name: 'Narrow lines', lines: 40 },
    lines: { name: 'Wide lines', lines: 60 },
    'lines-m': { name: 'Lines and margin', lines: 50, margin: 240 },
    hand: { name: 'Handwriting', hand: 44 },
  };
  const DEFAULT_PAPER = 'grid';
  const MIN_Z = 0.25, MAX_Z = 4;                 // zoom limits: 25% to 400%
  const LASER_MS = 1100;
  const ERASER_PX = 12;
  const TAB_H = 24;
  const PAGE_W = 3200, PAGE_H = 2400;   // every page is a sheet this big, in board units
  const MAX_IMG_PX = 2000;              // pictures are shrunk to at most this many pixels on a side
  const PDFJS = 'https://unpkg.com/pdfjs-dist@4.10.38/build/';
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
  const IMG_KEY = 'rtn-class-img-' + room;
  const hosted = () => store.get(HOSTED_KEY, []);

  // ---------- board state (shared by teacher and student) ----------
  const role = { host: false, sid: 'T' };
  const strokes = new Map();       // id -> stroke, in drawing order
  const lasers = new Map();        // key -> { color, pts: [[x, y, time]] }
  const cam = { x: 0, y: 0, z: 1 };   // world point at the top-left of the screen, and zoom
  const me = { tool: 'pen', color: COLORS[0][0], size: 1 };
  const locks = { tools: false, view: false, paused: false, follow: false };   // set by the teacher, students only
  const undoStack = [], redoStack = [];
  const page = { cur: 0, count: 1, paper: [] };   // the teacher turns the pages and picks their paper; everyone sees the same
  const MAX_PAGES = 99;
  const onPage = s => s.pg === page.cur;
  const paperOf = pg => (PAPER[page.paper[pg]] ? page.paper[pg] : DEFAULT_PAPER);
  const onSheet = (x, y) => x >= 0 && y >= 0 && x <= PAGE_W && y <= PAGE_H;
  const cleanPaper = a => (Array.isArray(a) ? a.slice(0, MAX_PAGES).map(k => (PAPER[k] ? k : DEFAULT_PAPER)) : []);
  const ptrs = new Map();
  let W = 0, H = 0, dpr = 1, dirty = true;
  let net = null;
  let act = null;                  // what the current pointer gesture is doing
  let hover = null;
  let penSeen = false, spaceDown = false;
  let cv, ctx;

  const viewLocked = () => !role.host && (locks.view || locks.follow);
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
  function setPts(s, p, ws) {
    s.pts = [];
    s.bb = [Infinity, Infinity, -Infinity, -Infinity];
    if (s.ws) s.ws = [];
    addPts(s, p, ws);
  }
  const plain = s => {
    const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, w: s.w, pts: s.pts.slice() };
    if (s.ws) o.ws = s.ws.slice();
    return o;
  };

  // ---------- camera ----------
  const toWorld = (sx, sy) => [sx / cam.z + cam.x, sy / cam.z + cam.y];
  function setCam(x, y, z) {
    // Pages are a fixed size: the middle of the screen always stays on the page.
    const hw = W / 2 / z, hh = H / 2 / z;
    x = clamp(x + hw, 0, PAGE_W) - hw;
    y = clamp(y + hh, 0, PAGE_H) - hh;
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
    if (role.host) { rmFit(); save(); syncFollowers(); } else scheduleReport();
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
    if ($('#toolbar')) placeToolbar();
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
    ctx.fillStyle = '#e9ebf2';
    ctx.fillRect(0, 0, W, H);
    const px = -cam.x * cam.z, py = -cam.y * cam.z, pw = PAGE_W * cam.z, ph = PAGE_H * cam.z;
    ctx.fillStyle = '#fff';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = '#cfd3e3'; ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(px) - 0.5, Math.round(py) - 0.5, Math.round(pw) + 1, Math.round(ph) + 1);
    ctx.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, -cam.x * cam.z * dpr, -cam.y * cam.z * dpr);
    const vr = [cam.x, cam.y, cam.x + W / cam.z, cam.y + H / cam.z];
    ctx.save();
    clipSheet(ctx);
    drawPaper(ctx, paperOf(page.cur), vr, cam.z);
    drawImages(ctx, vr, true);
    drawStrokes(ctx, vr);
    ctx.restore();
    drawSelection(ctx);
    drawLasers(ctx, t);
    drawEraserRings(ctx);
    if (role.host) placeRmCursor();
    else drawPointer(ctx, t - student.cursorT < 4000 ? student.cursor : null);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (role.host) { drawRmFrame(); drawBoxes(); }
    drawHover();
    drawMinimap(t);
  }

  // ---------- mini map (bottom right): the whole page and where you are on it ----------
  let mm = null, mmx = null, mmInk = null, mmT = -1e9, mmTimer = null;
  function setupMinimap() {
    mm = $('#minimap');
    mmx = mm.getContext('2d');
    mmInk = document.createElement('canvas');
    const go = e => minimapGo(e.clientX, e.clientY);
    let drag = false;
    mm.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      try { mm.setPointerCapture(e.pointerId); } catch { /* fine */ }
      drag = true; go(e);
    });
    mm.addEventListener('pointermove', e => { if (drag) go(e); });
    for (const ev of ['pointerup', 'pointercancel']) mm.addEventListener(ev, () => { drag = false; });
  }
  function minimapGo(cx, cy) {
    if (viewLocked()) return;
    const r = mm.getBoundingClientRect();
    const x = (cx - r.left) / r.width * PAGE_W, y = (cy - r.top) / r.height * PAGE_H;
    setCam(x - W / 2 / cam.z, y - H / 2 / cam.z, cam.z);
  }
  function drawMinimap(t) {
    if (!mm) return;
    const cw = Math.round(mm.clientWidth * dpr), ch = Math.round(mm.clientHeight * dpr);
    if (!cw || !ch) return;
    if (mm.width !== cw || mm.height !== ch) { mm.width = mmInk.width = cw; mm.height = mmInk.height = ch; mmT = -1e9; }
    const k = cw / PAGE_W;
    // Redrawing the writing is the slow part, so do it at most 4 times a second.
    if (t - mmT >= 250) { mmT = t; drawMapInk(k); }
    else if (!mmTimer) mmTimer = setTimeout(() => { mmTimer = null; dirty = true; }, 260);
    const c = mmx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, cw, ch);
    c.drawImage(mmInk, 0, 0);
    c.setTransform(k, 0, 0, k, 0, 0);
    c.lineWidth = 1.5 * dpr / k;
    if (role.host) {
      for (const st of boxList()) { const v = st.view; c.strokeStyle = st.color; c.strokeRect(v.x, v.y, v.w, v.h); }
      if (rm.view) { c.strokeStyle = 'rgba(49,59,136,.5)'; c.strokeRect(rm.view.x, rm.view.y, rm.view.w, rm.view.h); }
    }
    c.fillStyle = 'rgba(49,59,136,.1)';
    c.fillRect(cam.x, cam.y, W / cam.z, H / cam.z);
    c.strokeStyle = '#313b88';
    c.lineWidth = 2 * dpr / k;
    c.strokeRect(cam.x, cam.y, W / cam.z, H / cam.z);
  }
  function drawMapInk(k) {
    const c = mmInk.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#fff';
    c.fillRect(0, 0, mmInk.width, mmInk.height);
    c.setTransform(k, 0, 0, k, 0, 0);
    c.save();
    clipSheet(c);
    drawImages(c, null);
    c.lineCap = c.lineJoin = 'round';
    for (const s of strokes.values()) {
      if (s.pg !== page.cur) continue;
      const p = s.pts, n = p.length / 2;
      const step = Math.max(1, Math.floor(n / 40));
      c.globalAlpha = s.tool === 'hl' ? 0.35 : 1;
      c.strokeStyle = s.color;
      c.lineWidth = Math.max(s.w, 1.2 / k);
      c.beginPath();
      c.moveTo(p[0], p[1]);
      for (let i = step; i < n; i += step) c.lineTo(p[2 * i], p[2 * i + 1]);
      c.lineTo(p[2 * n - 2] + 0.01, p[2 * n - 1]);
      c.stroke();
    }
    c.globalAlpha = 1;
    c.restore();
  }

  // Ink and pictures stop at the edge of the page.
  function clipSheet(c) { c.beginPath(); c.rect(0, 0, PAGE_W, PAGE_H); c.clip(); }

  // The lines and dots of a paper over the board rectangle r = [x0, y0, x1, y1], at k pixels per board unit.
  // Returns groups of { color, w, dash, segs: [x1, y1, x2, y2, ...], dots: [x, y, ...], rad }, in board units,
  // so the screen, the picture export and the PDF all draw the same paper.
  function paperGroups(kind, r, k) {
    const P = PAPER[kind] || {}, out = [];
    const x0 = Math.max(0, r[0]), y0 = Math.max(0, r[1]), x1 = Math.min(PAGE_W, r[2]), y1 = Math.min(PAGE_H, r[3]);
    if (x1 <= x0 || y1 <= y0) return out;
    const hair = 1 / k;
    const group = (color, w, dash) => { const g = { color, w, dash: dash || null, segs: [], dots: [], rad: 0 }; out.push(g); return g; };
    const each = (step, a, b, fn) => { for (let v = Math.ceil(a / step) * step; v <= b; v += step) fn(v); };
    if (P.grid) {
      const g = P.grid, m = P.major;
      if (g * k >= 4) {
        const minor = group('#e2e5f0', hair), major = m ? group('#c9cfe3', hair) : minor;
        const pick = v => (Math.round(v / g) % m === 0 ? major : minor);
        each(g, x0, x1, x => pick(x).segs.push(x, y0, x, y1));
        each(g, y0, y1, y => pick(y).segs.push(x0, y, x1, y));
      } else if (m && g * m * k >= 4) {
        const major = group('#d5dae9', hair);
        each(g * m, x0, x1, x => major.segs.push(x, y0, x, y1));
        each(g * m, y0, y1, y => major.segs.push(x0, y, x1, y));
      }
    }
    if (P.dots && P.dots * k >= 6) {
      const g = P.dots, d = group('#aeb5cc', 0);
      d.rad = Math.max(0.9 / k, g * 0.04);
      each(g, x0, x1, x => each(g, y0, y1, y => d.dots.push(x, y)));
    }
    if (P.lines) {
      const g = P.lines, top = 2 * g;
      if (g * k >= 3) { const L = group('#c6d1ea', hair * 1.2); each(g, Math.max(top, y0), y1, y => L.segs.push(x0, y, x1, y)); }
      if (P.margin && P.margin >= x0 && P.margin <= x1) group('#eea3aa', hair * 1.5).segs.push(P.margin, Math.max(y0, 0), P.margin, y1);
    }
    if (P.hand && P.hand * k >= 3) {
      // Handwriting practice: a solid top line, a dashed middle line and a solid base line, then room for tails.
      const u = P.hand, set = 3 * u;
      const solid = group('#a6b4d6', hair * 1.3), dashed = group('#c4cde6', hair, [u * 0.22, u * 0.18]);
      for (let s = Math.max(0, Math.floor((y0 - set) / set)) * set + u; s - u <= y1; s += set) {
        solid.segs.push(x0, s, x1, s, x0, s + 2 * u, x1, s + 2 * u);
        dashed.segs.push(x0, s + u, x1, s + u);
      }
    }
    return out;
  }
  function drawPaper(c, kind, r, k) {
    for (const g of paperGroups(kind, r, k)) {
      c.strokeStyle = c.fillStyle = g.color;
      if (g.segs.length) {
        c.lineWidth = g.w;
        c.setLineDash(g.dash || []);
        c.beginPath();
        for (let i = 0; i < g.segs.length; i += 4) { c.moveTo(g.segs[i], g.segs[i + 1]); c.lineTo(g.segs[i + 2], g.segs[i + 3]); }
        c.stroke();
      }
      if (g.dots.length) {
        c.beginPath();
        for (let i = 0; i < g.dots.length; i += 2) { c.moveTo(g.dots[i] + g.rad, g.dots[i + 1]); c.arc(g.dots[i], g.dots[i + 1], g.rad, 0, Math.PI * 2); }
        c.fill();
      }
    }
    c.setLineDash([]);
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

  // Phones and tablets, with or without a stylus (S Pen, Apple Pencil):
  //  - the pen always writes, and while it is near the screen, fingers and palms on their own do nothing;
  //  - with no pen about, one finger writes;
  //  - two fingers move and zoom the board, once they have clearly moved;
  //  - a quick tap with two fingers undoes, with three fingers redoes.
  // A contact as big as a palm (where the browser reports its size) cancels any finger gesture it joins.
  const PALM_PX = 44, PEN_GAP = 2500, TAP_MS = 400, TAP_MOVE = 14;
  let penT = -1e9, penDown = false, tap = null;
  const penNear = () => penDown || now() - penT < PEN_GAP;
  const touchPtrs = () => [...ptrs].filter(([, q]) => q.type === 'touch');

  function onDown(e) {
    const touch = e.pointerType === 'touch';
    if (e.pointerType === 'pen') { penSeen = true; penDown = true; penT = now(); }
    if (e.pointerType === 'mouse' && e.button > 2) return;
    try { cv.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const palm = touch && Math.max(e.width || 0, e.height || 0) > PALM_PX;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, type: e.pointerType, palm });
    closePops(true);
    if (touch) noteTap(palm);
    else if (act && act.touch) dropTouch();     // the pen (or mouse) wins over whatever a finger or palm started

    if (touch) {
      if (act && !act.touch) return;            // the pen is writing: fingers and palms do nothing
      const fingers = touchPtrs(), ids = fingers.map(([id]) => id);
      if (fingers.some(([, q]) => q.palm) || (ids.length === 1 && penNear())) {
        if (act) dropTouch();
        act = { kind: 'none', touch: true };
        return;
      }
      // A second finger turns the gesture into a two-finger move (and drops a stroke that only just started).
      if (ids.length >= 2) {
        if (act && act.kind === 'draw') {
          if (now() - act.t0 < 350 || act.s.pts.length < 24) cancelStroke(); else endAction();
        } else if (act && act.kind === 'lasso') { act = null; dirty = true; }   // a pinch, not a selection
        else if (act && act.kind !== 'pinch' && act.kind !== 'none') endAction();
        act = ids.length === 2 && !viewLocked() ? startPinch(ids) : { kind: 'none' };
        act.touch = true;
        return;
      }
    }
    if (act) return;

    const p = { x: e.clientX, y: e.clientY };
    const wantsPan = e.button === 1 || e.button === 2 || spaceDown || me.tool === 'hand';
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
      act = Object.assign(imgGrab(x, y, 12 / cam.z) || selectStart(x, y, 4 / cam.z), { pid: e.pointerId });
      updateCursor();
      dirty = true;
    }
    if (act && touch) act.touch = true;
  }

  // Whatever a finger or palm was doing stops: a stroke that only just started disappears.
  function dropTouch() {
    const a = act;
    if (!a) return;
    if (a.kind === 'draw') { if (now() - a.t0 < 1000) cancelStroke(); else endAction(); }
    else if (['lasso', 'pan', 'pinch', 'none'].includes(a.kind)) dirty = true;
    else endAction();
    act = null;
  }
  // Two- and three-finger taps: every finger lands within a quarter second, none moves, all lift quickly, no pen or palm.
  function noteTap(palm) {
    const n = touchPtrs().length, t = now();
    if (n === 1 || !tap) tap = { t0: t, max: 0, bad: false };
    tap.max = Math.max(tap.max, n);
    if (palm || penNear() || t - tap.t0 > 250) tap.bad = true;
  }
  function endTap() {
    const tp = tap;
    tap = null;
    if (!tp || tp.bad || now() - tp.t0 > TAP_MS || act) return;
    if (tp.max === 2) { undo(); toast('Undo', 900); }
    else if (tp.max === 3) { redo(); toast('Redo', 900); }
  }

  function onMove(e) {
    const q = ptrs.get(e.pointerId);
    if (q) { q.x = e.clientX; q.y = e.clientY; }
    if (e.pointerType === 'pen') penT = now();
    if (q && q.type === 'touch' && tap && Math.hypot(q.x - q.sx, q.y - q.sy) > TAP_MOVE) tap.bad = true;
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
      case 'img': if (mine) { const [x, y] = toWorld(e.clientX, e.clientY); imgDrag(act, x, y); } break;
      case 'pan': if (mine) setCam(act.cx - (e.clientX - act.sx) / cam.z, act.cy - (e.clientY - act.sy) / cam.z, cam.z); break;
      case 'pinch': movePinch(); break;
      case 'box': if (mine) moveBox(e.clientX, e.clientY); break;
    }
  }

  function onUp(e) {
    ptrs.delete(e.pointerId);
    if (e.pointerType === 'pen') { penDown = false; penT = now(); }
    if (e.pointerType === 'touch') { hover = null; dirty = true; }
    if (act) {
      if (act.kind === 'pinch' || act.kind === 'none') {
        const left = touchPtrs().length;
        act = left ? { kind: 'none', touch: true } : null;   // wait until every finger is up
      } else if (e.pointerId === act.pid) endAction();
    }
    if (e.pointerType === 'touch' && !touchPtrs().length) endTap();
  }

  function onWheel(e) {
    e.preventDefault();
    const mouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40);
    if (imgCrop && role.host && wheelPicture(e, mouseWheel)) return;
    if (viewLocked()) return;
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
    if ((e.key === 'Delete' || e.key === 'Backspace') && (sel.ids.size || imgSel)) { e.preventDefault(); deleteSel(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = { p: 'pen', h: 'hl', e: 'eraser', l: 'laser', s: 'select', v: 'hand' }[e.key.toLowerCase()];
    if (t) setTool(t);
  }

  function startPinch(ids) {
    const [a, b] = ids.map(id => ptrs.get(id));
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const [wx, wy] = toWorld(mx, my);
    return { kind: 'pinch', touch: true, live: false, ids, mx, my, wx, wy, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: cam.z };
  }
  function movePinch() {
    const [a, b] = act.ids.map(id => ptrs.get(id));
    if (!a || !b) return;
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
    if (!act.live) {
      const wary = penNear();
      if (Math.hypot(mx - act.mx, my - act.my) < (wary ? 30 : 12) && Math.abs(d / act.d0 - 1) < (wary ? 0.15 : 0.08)) return;
      act = Object.assign(startPinch(act.ids), { live: true });   // start from here, so the board doesn't jump
      if (tap) tap.bad = true;
      return;
    }
    const z = clamp(act.z0 * d / act.d0, MIN_Z, MAX_Z);
    setCam(act.wx - mx / z, act.wy - my / z, z);
  }

  function beginStroke(p, pid) {
    const tool = me.tool === 'hl' ? 'hl' : 'pen';
    const [x, y] = toWorld(p.x, p.y);
    if (!onSheet(x, y)) { act = { kind: 'none', pid }; return; }     // past the edge of the page: nothing to write on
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
  function clearSel() { endCrop(); if (sel.ids.size || imgSel) { sel.ids.clear(); imgSel = null; dirty = true; } }
  function polySpan(poly) {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let i = 0; i + 1 < poly.length; i += 2) { a = Math.min(a, poly[i]); c = Math.max(c, poly[i]); b = Math.min(b, poly[i + 1]); d = Math.max(d, poly[i + 1]); }
    return Math.max(c - a, d - b);
  }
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
      if (role.host && polySpan(poly) < 10 / cam.z) {
        const im = imageAt(poly[0], poly[1]);
        if (im) { imgSel = im.id; dirty = true; return; }
      }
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
    if (imgSel && role.host) {
      const id = imgSel, before = [imgSnap(id)], after = [{ id, im: null }];
      imgApply(after);
      pushUndo({ type: 'imgs', before, after });
    }
    const list = selList().filter(canErase);
    if (list.length) removeAll(list);
    clearSel();
  }
  // Take writing off the board in one step that undo can bring back.
  function removeAll(list) { pushUndo(removeStrokes(list)); }
  function removeStrokes(list) {
    list.forEach(s => { strokes.delete(s.id); sel.ids.delete(s.id); });
    net.remove(list);
    dirty = true;
    return { type: 'erase', strokes: list.map(plain) };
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
    const im = imgSel && images.get(imgSel);
    const pic = im && im.pg === page.cur && !sel.ids.size ? im : null;
    const b = selBox() || (pic ? [pic.x, pic.y, pic.x + pic.w, pic.y + pic.h] : null);
    const btn = $('#sel-del');
    const drag = [act, rm.act].find(a => a && (a.kind === 'move' || a.kind === 'img'));
    const crop = !!pic && imgCrop === pic.id;
    if (b) {
      const pad = (pic ? 0 : 6) / cam.z;
      if (crop) {
        // The whole page, faint, so you can see what the window leaves out.
        const e = imgEl(pic);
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
      const moving = !!drag;
      btn.hidden = moving || !!pic;        // a picture's Delete is on its own bar
      btn.style.left = Math.round((b[2] + pad - cam.x) * cam.z) + 'px';
      btn.style.top = Math.round(Math.max((b[1] - pad - cam.y) * cam.z, 90)) + 'px';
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

  // ---------- pictures and PDF pages (the teacher adds them; everyone sees them) ----------
  // A picture is a window on the board (x, y, w, h). It can hold several pages (a PDF, or photos stacked together)
  // and shows one at a time. Its view says where the page sits behind the window, so the teacher can crop to part of
  // a page, and zoom and scroll inside it: { x, y, s } in window widths (the page's top-left corner and its width).
  // With no view, each page fits inside the window.
  const images = new Map();          // id -> { id, by, pg, x, y, w, h, srcs, cur, view }
  const imgEls = new Map();          // 'id#page' -> loaded <img>
  let imgSel = null;                 // the picture the teacher has selected
  let imgCrop = null, cropStart = null;   // the picture whose window the teacher is choosing, and how it was before
  const SRC_RE = /^data:image\/(png|jpeg|webp);base64,/;
  const r4 = v => Math.round(v * 1e4) / 1e4;
  const cleanView = v => (v && typeof v === 'object'
    ? { x: clamp(num(v.x), -1e3, 1e3), y: clamp(num(v.y), -1e3, 1e3), s: clamp(num(v.s, 1), 0.01, 100) } : null);
  const sameSrcs = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  function mkImage(o) {
    if (!o) return null;
    const srcs = (Array.isArray(o.srcs) ? o.srcs : [o.src]).filter(v => typeof v === 'string' && SRC_RE.test(v)).slice(0, 60);
    if (!srcs.length) return null;
    return {
      id: String(o.id), by: 'T', pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1),
      x: num(o.x), y: num(o.y), w: clamp(num(o.w, 100), 2, 1e5), h: clamp(num(o.h, 100), 2, 1e5),
      srcs, cur: clamp(Math.round(num(o.cur)), 0, srcs.length - 1), view: cleanView(o.view),
    };
  }
  function imgEl(im, i = im.cur) {
    const key = im.id + '#' + i, src = im.srcs[i];
    let e = imgEls.get(key);
    if (!e || e._src !== src) {
      e = new Image();
      e._src = src;
      e.onload = () => { dirty = true; };
      e.src = src;
      imgEls.set(key, e);
    }
    return e;
  }
  function dropEls(id) { for (const k of [...imgEls.keys()]) if (k.startsWith(id + '#')) imgEls.delete(k); }
  // Where the picture's current page sits on the board (it may reach past the window, which hides the rest).
  function contentRect(im) {
    const e = imgEl(im), a = e.naturalWidth ? e.naturalHeight / e.naturalWidth : im.h / im.w;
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
  function drawImages(c, v, badges) {
    for (const im of images.values()) {
      if (im.pg !== page.cur) continue;
      if (v && (im.x > v[2] || im.y > v[3] || im.x + im.w < v[0] || im.y + im.h < v[1])) continue;
      const e = imgEl(im);
      c.save();
      c.beginPath(); c.rect(im.x, im.y, im.w, im.h); c.clip();
      if (e.complete && e.naturalWidth) { const r = contentRect(im); c.drawImage(e, r.x, r.y, r.w, r.h); }
      else { c.fillStyle = '#f1f2f7'; c.fillRect(im.x, im.y, im.w, im.h); }
      c.restore();
      if (badges && im.srcs.length > 1) drawBadge(c, im);
    }
  }
  // "2 / 5" in the corner of a picture with several pages, so everyone can tell which page is showing.
  function drawBadge(c, im) {
    const z = cam.z, fs = 12 / z, pad = 5 / z, t = `${im.cur + 1} / ${im.srcs.length}`;
    c.font = `600 ${fs}px system-ui, sans-serif`;
    const bw = c.measureText(t).width + 2 * pad, bh = fs + 2 * pad;
    const bx = im.x + im.w - bw - 6 / z, by = im.y + im.h - bh - 6 / z;
    c.globalAlpha = 0.85;
    c.fillStyle = '#1d1b2e';
    c.beginPath();
    if (c.roundRect) c.roundRect(bx, by, bw, bh, 6 / z); else c.rect(bx, by, bw, bh);
    c.fill();
    c.globalAlpha = 1;
    c.fillStyle = '#fff';
    c.textBaseline = 'middle';
    c.fillText(t, bx + pad, by + bh / 2);
  }
  // Scroll bars along the right and bottom of a picture whose page is bigger than its window (while cropping).
  function scrollBars(im) {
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
  const inBox = (x, y, r, pad = 0) => x >= r[0] - pad && x <= r[0] + r[2] + pad && y >= r[1] - pad && y <= r[1] + r[3] + pad;
  function imageAt(x, y) {
    let hit = null;
    for (const im of images.values()) if (im.pg === page.cur && x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h) hit = im;
    return hit;
  }
  // The picture that a dragged picture would join as new pages: the pointer is over the middle of it.
  function stackTarget(x, y, except) {
    let hit = null;
    for (const im of images.values()) {
      if (im.id === except || im.pg !== page.cur) continue;
      if (x >= im.x + im.w * 0.2 && x <= im.x + im.w * 0.8 && y >= im.y + im.h * 0.2 && y <= im.y + im.h * 0.8) hit = im;
    }
    return hit;
  }
  const imgSnap = id => ({ id, im: images.has(id) ? { ...images.get(id) } : null });
  const geomKey = im => JSON.stringify([im.x, im.y, im.w, im.h, im.view, im.cur]);
  const CROP_MODES = ['crop', 'pan', 'sbx', 'sby'];
  // On the selected picture, a corner resizes it and anywhere else inside moves it.
  // While cropping, a corner moves that corner of the window (the page stays put), and dragging inside the window,
  // or along the scroll bars, scrolls the page behind it.
  function imgGrab(x, y, pad) {
    const im = role.host && imgSel && images.get(imgSel);
    if (!im || im.pg !== page.cur || sel.ids.size) return null;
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
  function imgDrag(a, x, y) {
    const im = images.get(a.id);
    if (!im) return;
    const r = a.r0, dx = x - a.sx, dy = y - a.sy, c = a.corner;
    if (a.mode === 'move') {
      im.x = r2(r.x + dx); im.y = r2(r.y + dy);
      a.target = stackTarget(x, y, im.id);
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
    dirty = true;
    if (Date.now() - a.lastSend > 40) { a.lastSend = Date.now(); imgNet.geom(im); }
  }
  function imgDone(a) {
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
    t.srcs = [...t.srcs, ...im.srcs];
    t.cur = n;
    images.delete(im.id); dropEls(im.id);
    imgNet.del([im.id]); imgNet.put(t);
    imgSel = t.id;
    pushUndo({ type: 'imgs', before, after: [imgSnap(t.id), { id: im.id, im: null }] });
    saveImages();
    dirty = true;
    toast(`Added as page ${n + 1} of ${t.srcs.length}. Use the arrows above it to turn its pages.`, 4500);
  }
  // Put pictures into the state the snapshots describe ({ id, im }, im = null for "not there").
  function imgApply(list) {
    for (const { id, im } of list) {
      const cur = images.get(id);
      if (!im) {
        if (cur) {
          images.delete(id); dropEls(id); imgNet.del([id]);
          if (imgSel === id) imgSel = null;
          if (imgCrop === id) { imgCrop = null; cropStart = null; }
        }
        continue;
      }
      const o = { ...im };
      images.set(id, o);
      if (cur && sameSrcs(cur.srcs, o.srcs)) imgNet.geom(o); else imgNet.put(o);
    }
    saveImages();
    dirty = true;
  }
  const imgNet = {
    put(im) { if (role.host) hostBroadcast({ t: 'img', img: im }); },
    geom(im) { if (role.host) hostBroadcast({ t: 'imgset', id: im.id, x: im.x, y: im.y, w: im.w, h: im.h, cur: im.cur, view: im.view }); },
    del(ids) { if (role.host) hostBroadcast({ t: 'imgdel', ids }); },
  };
  const picked = () => (imgSel && images.get(imgSel)) || null;
  function imgTurn(d) {
    const im = picked();
    if (!im || im.srcs.length < 2) return;
    const cur = clamp(im.cur + d, 0, im.srcs.length - 1);
    if (cur === im.cur) return;
    im.cur = cur;
    imgNet.geom(im);
    saveImages();
    dirty = true;
  }
  function zoomContent(im, f, px, py) {
    const cr = contentRect(im);
    const w = clamp(cr.w * f, im.w * 0.1, im.w * 20), k = w / cr.w;
    setContent(im, { x: px - (px - cr.x) * k, y: py - (py - cr.y) * k, w, h: cr.h * k });
    imgNet.geom(im);
    saveImages();
    dirty = true;
  }
  // Wheel or trackpad over the picture being cropped: zoom (wheel, pinch) or scroll (two-finger swipe) its page.
  function wheelPicture(e, mouseWheel) {
    const im = images.get(imgCrop);
    if (!im) return false;
    const [x, y] = toWorld(e.clientX, e.clientY);
    if (x < im.x || x > im.x + im.w || y < im.y || y > im.y + im.h) return false;
    if (e.ctrlKey || e.metaKey || mouseWheel) zoomContent(im, Math.exp(-e.deltaY * (e.ctrlKey || e.metaKey ? 0.01 : e.deltaMode === 1 ? 0.05 : 0.0015)), x, y);
    else {
      const cr = contentRect(im);
      setContent(im, { ...cr, x: cr.x - (e.shiftKey ? e.deltaY : e.deltaX) / cam.z, y: cr.y - (e.shiftKey ? 0 : e.deltaY) / cam.z });
      imgNet.geom(im); saveImages(); dirty = true;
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
    const out = { id: 'T:' + randCode(8), by: 'T', pg: im.pg, x: r2(im.x + im.w + 24), y: im.y, w: im.w, h: r2(im.w * k), srcs: [im.srcs[im.cur]], cur: 0, view: null };
    im.srcs = im.srcs.filter((_, i) => i !== im.cur);
    im.cur = Math.min(im.cur, im.srcs.length - 1);
    dropEls(im.id);
    images.set(out.id, out);
    imgNet.put(im); imgNet.put(out);
    pushUndo({ type: 'imgs', before: [...before, { id: out.id, im: null }], after: [imgSnap(im.id), imgSnap(out.id)] });
    imgSel = out.id;
    saveImages();
    dirty = true;
    toast('Took that page out. It is just to the right.', 3000);
  }
  function setCrop(on) {
    if (!on) { endCrop(); return; }
    const im = picked();
    if (!im) return;
    endCrop();
    imgCrop = im.id;
    cropStart = imgSnap(im.id);
    toast('Drag a corner to choose what shows. Drag inside, or along the bars, to scroll. + and − zoom. Press Done when it looks right.', 6000);
    dirty = true;
    updateCursor();
  }
  function endCrop() {
    if (!imgCrop) return;
    const id = imgCrop, start = cropStart, im = images.get(id);
    imgCrop = null; cropStart = null;
    if (im && start && start.im && geomKey(im) !== geomKey(start.im)) pushUndo({ type: 'imgs', before: [start], after: [imgSnap(id)] });
    dirty = true;
    updateCursor();
  }
  // The little bar above the selected picture: its pages, Crop, zoom while cropping, take a page out, delete.
  function placePicBar(pic, moving) {
    const bar = $('#pic-bar');
    if (!pic || !role.host || moving) { bar.hidden = true; return; }
    bar.hidden = false;
    const multi = pic.srcs.length > 1, crop = imgCrop === pic.id;
    $('#pic-pages').hidden = !multi;
    $('#pic-page').textContent = `${pic.cur + 1} / ${pic.srcs.length}`;
    $('#pic-prev').disabled = pic.cur === 0;
    $('#pic-next').disabled = pic.cur >= pic.srcs.length - 1;
    $('#pic-crop').textContent = crop ? 'Done' : 'Crop';
    $('#pic-crop').setAttribute('aria-pressed', String(crop));
    $('#pic-zoom').hidden = !crop;
    $('#pic-out').hidden = !multi || crop;
    const r = bar.getBoundingClientRect();
    bar.style.left = Math.round(clamp((pic.x - cam.x) * cam.z, 8, Math.max(8, W - r.width - 8))) + 'px';
    bar.style.top = Math.round(Math.max((pic.y - cam.y) * cam.z - r.height - 10, 60)) + 'px';
  }
  // Pictures are too big for localStorage, so the teacher's browser keeps them in IndexedDB.
  let imgSaveT;
  function saveImages() {
    if (!role.host) return;
    clearTimeout(imgSaveT);
    imgSaveT = setTimeout(() => { idbSet(IMG_KEY, [...images.values()]).catch(() => toast('Could not keep the pictures in this browser.')); }, 800);
  }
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

  function endAction() {
    const a = act;
    act = null;
    if (!a) return;
    if (a.kind === 'lasso' || a.kind === 'move') selectEnd(a);
    if (a.kind === 'img') imgDone(a);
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
    if (u.type === 'imgs') { imgApply(u.before); return { type: 'imgs', before: u.after, after: u.before, pg: u.pg }; }
    if (u.type === 'multi') {
      const parts = u.parts.slice().reverse().map(revert).filter(Boolean);
      return parts.length ? { type: 'multi', parts, pg: u.pg } : null;
    }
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
    else if (act && (act.kind === 'move' || act.kind === 'img')) c = act.mode === 'resize' || act.mode === 'crop' ? (act.corner % 2 ? 'nesw-resize' : 'nwse-resize') : 'grabbing';
    else if (spaceDown || me.tool === 'hand') c = viewLocked() ? 'default' : 'grab';
    else if (me.tool === 'select') {
      const [hx, hy] = hover ? toWorld(hover.x, hover.y) : [NaN, NaN];
      const g = hover && imgGrab(hx, hy, 12 / cam.z);
      c = g ? (g.mode === 'move' ? 'move' : g.mode === 'pan' ? 'grab' : g.mode === 'sbx' || g.mode === 'sby' ? 'default' : (g.corner % 2 ? 'nesw-resize' : 'nwse-resize'))
        : hover && inSel(hx, hy, 4 / cam.z) ? 'move' : 'default';
    }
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
      b.addEventListener('click', () => setStyle({ color: c }));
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
    bindGrip();
    $('#pdf-btn').addEventListener('click', () => { closePops(); exportPDF(); });
    $('#clear-mine-btn').addEventListener('click', () => { closePops(); clearMine(); });
    $('#fs-btn').addEventListener('click', toggleFullscreen);
    $('#fs-btn').hidden = isStandalone();
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, updateFsBtn);
    $('#sel-del').addEventListener('click', deleteSel);
    $('#pic-bar').addEventListener('pointerdown', e => e.stopPropagation());
    $('#pic-prev').addEventListener('click', () => imgTurn(-1));
    $('#pic-next').addEventListener('click', () => imgTurn(1));
    $('#pic-crop').addEventListener('click', () => setCrop(!(imgCrop && imgCrop === imgSel)));
    $('#pic-zin').addEventListener('click', () => { const im = picked(); if (im) zoomContent(im, 1.25, im.x + im.w / 2, im.y + im.h / 2); });
    $('#pic-zout').addEventListener('click', () => { const im = picked(); if (im) zoomContent(im, 1 / 1.25, im.x + im.w / 2, im.y + im.h / 2); });
    $('#pic-out').addEventListener('click', imgTakeOut);
    $('#pic-del').addEventListener('click', deleteSel);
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
      if (open) positionPop(pop);
      btn.setAttribute('aria-expanded', String(open));
    });
    pop.addEventListener('pointerdown', e => e.stopPropagation());
  }
  function closePops(keepStyle) {
    for (const p of $$('.pop')) if (!(keepStyle && p.id === 'style-pop')) p.hidden = true;
    for (const b of $$('[aria-haspopup]')) if (!(keepStyle && b.id === 'style-btn')) b.setAttribute('aria-expanded', 'false');
  }
  // Tapping elsewhere closes menus, but the colours stay open until their button is pressed again.
  document.addEventListener('pointerdown', e => { if (!e.target.closest || !e.target.closest('.pop, [aria-haspopup]')) closePops(true); });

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

  // ---------- the toolbar can be dragged anywhere by its grip ----------
  // Dropped near the left or right edge it stands up as a column. Double-tap the grip to put it back.
  let tbPos = store.get('rtn-class-tb', 0) || null;     // { v: column?, x, y: centre as a share of the screen }
  function placeToolbar() {
    const tb = $('#toolbar');
    tb.classList.toggle('vertical', !!(tbPos && tbPos.v));
    tb.style.left = tb.style.top = tb.style.bottom = tb.style.transform = '';
    if (tbPos) {
      const r = tb.getBoundingClientRect();
      const x = clamp(tbPos.x * W - r.width / 2, 4, Math.max(4, W - r.width - 4));
      const y = clamp(tbPos.y * H - r.height / 2, 4, Math.max(4, H - r.height - 4));
      Object.assign(tb.style, { left: x + 'px', top: y + 'px', bottom: 'auto', transform: 'none' });
    } else if (role.host && rm.scr && tb.offsetWidth + 16 <= rm.scr.w) {
      // Inside the bottom of the reMarkable page, so the pen can tap the tools.
      tb.style.left = Math.round(rm.scr.x + rm.scr.w / 2) + 'px';
      tb.style.bottom = Math.round(Math.max(8, H - (rm.scr.y + rm.scr.h) + 8)) + 'px';
    }
    if (!role.host) scheduleReport();
  }
  function bindGrip() {
    const g = $('#tb-grip'), tb = $('#toolbar');
    let d = null, lastTap = 0;
    g.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation();
      closePops();
      try { g.setPointerCapture(e.pointerId); } catch { /* fine */ }
      const r = tb.getBoundingClientRect();
      d = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, moved: false };
    });
    g.addEventListener('pointermove', e => {
      if (!d) return;
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) return;
      d.moved = true;
      const v = e.clientX < 70 || e.clientX > W - 70;
      if (v !== tb.classList.contains('vertical')) {
        tb.classList.toggle('vertical', v);
        const r = tb.getBoundingClientRect();
        const gr = g.getBoundingClientRect();
        d.dx = gr.left - r.left + gr.width / 2; d.dy = gr.top - r.top + gr.height / 2;
      }
      const r = tb.getBoundingClientRect();
      const x = clamp(e.clientX - d.dx, 4, Math.max(4, W - r.width - 4)), y = clamp(e.clientY - d.dy, 4, Math.max(4, H - r.height - 4));
      Object.assign(tb.style, { left: x + 'px', top: y + 'px', bottom: 'auto', transform: 'none' });
    });
    const up = () => {
      if (!d) return;
      const moved = d.moved;
      d = null;
      if (moved) {
        const r = tb.getBoundingClientRect();
        tbPos = { v: tb.classList.contains('vertical'), x: (r.left + r.width / 2) / W, y: (r.top + r.height / 2) / H };
      } else if (Date.now() - lastTap < 450) {
        tbPos = null;
        toast('The toolbar is back in its usual spot.', 2000);
      } else { lastTap = Date.now(); return; }
      store.set('rtn-class-tb', tbPos || 0);
      placeToolbar();
    };
    g.addEventListener('pointerup', up);
    g.addEventListener('pointercancel', up);
  }
  // Pop-ups open next to the toolbar, wherever it is.
  function positionPop(pop) {
    const tbEl = $('#toolbar'), tb = tbEl.getBoundingClientRect(), r = pop.getBoundingClientRect(), m = 8;
    let x, y;
    if (tbEl.classList.contains('vertical')) {
      x = tb.right + m + r.width <= W ? tb.right + m : Math.max(m, tb.left - m - r.width);
      y = clamp(tb.top + tb.height / 2 - r.height / 2, m, Math.max(m, H - r.height - m));
    } else {
      x = clamp(tb.left + tb.width / 2 - r.width / 2, m, Math.max(m, W - r.width - m));
      y = tb.top - m - r.height >= m ? tb.top - m - r.height : Math.min(tb.bottom + m, Math.max(m, H - r.height - m));
    }
    Object.assign(pop.style, { left: x + 'px', top: y + 'px', bottom: 'auto', transform: 'none' });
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
    const lockedTools = !canChooseTools();
    $('#tool-buttons').hidden = lockedTools;
    $('#style-btn').hidden = lockedTools;
    $('#locked-note').hidden = !lockedTools;
    if (lockedTools) {
      $('#locked-text').textContent = `${TEACHER} picked your ${TOOL_NAMES[me.tool]}`;
      $('#locked-note .style-dot').hidden = !(me.tool === 'pen' || me.tool === 'hl');
    }
    for (const b of $$('#zoom-ctl button')) b.disabled = viewLocked();
    if (lockedTools !== updateToolbar.locked) { updateToolbar.locked = lockedTools; if (tbPos) placeToolbar(); }
    updateCursor();
    dirty = true;
  }

  function exportPNG() {
    const list = [...strokes.values()].filter(onPage), pics = [...images.values()].filter(im => im.pg === page.cur);
    if (!list.length && !pics.length) { toast('This page is empty, so there is nothing to save yet.'); return; }
    const bb = contentBox(list, pics, 40);
    const bx = bb[0], by = bb[1], bw = bb[2] - bb[0], bh = bb[3] - bb[1];
    const k = Math.min(2, 4000 / Math.max(bw, bh));
    const c = document.createElement('canvas');
    c.width = Math.ceil(bw * k); c.height = Math.ceil(bh * k);
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.setTransform(k, 0, 0, k, -bx * k, -by * k);
    clipSheet(x);
    drawPaper(x, paperOf(page.cur), [bx, by, bx + bw, by + bh], k);
    drawImages(x, null);
    drawStrokes(x, null);
    c.toBlob(blob => {
      download(blob, `classroom-${room}-page${page.cur + 1}-${new Date().toISOString().slice(0, 10)}.png`);
    }, 'image/png');
  }
  // What is on the page, plus a margin, never reaching past the edge of the page.
  function contentBox(list, pics, pad) {
    const bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (const s of list) {
      bb[0] = Math.min(bb[0], s.bb[0] - s.w); bb[1] = Math.min(bb[1], s.bb[1] - s.w);
      bb[2] = Math.max(bb[2], s.bb[2] + s.w); bb[3] = Math.max(bb[3], s.bb[3] + s.w);
    }
    for (const im of pics) {
      bb[0] = Math.min(bb[0], im.x); bb[1] = Math.min(bb[1], im.y);
      bb[2] = Math.max(bb[2], im.x + im.w); bb[3] = Math.max(bb[3], im.y + im.h);
    }
    const out = [Math.max(0, bb[0] - pad), Math.max(0, bb[1] - pad), Math.min(PAGE_W, bb[2] + pad), Math.min(PAGE_H, bb[3] + pad)];
    if (out[2] - out[0] < 10) { out[0] = Math.max(0, out[0] - 10); out[2] = out[0] + 20; }
    if (out[3] - out[1] < 10) { out[1] = Math.max(0, out[1] - 10); out[3] = out[1] + 20; }
    return out;
  }
  function download(blob, name) {
    const a = el('a', { download: name });
    a.href = URL.createObjectURL(blob);
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  // Every page with writing or pictures becomes one PDF page, cropped to what is on it. Ink stays sharp at any zoom.
  async function exportPDF() {
    const pages = [];
    for (let pg = 0; pg < page.count; pg++) {
      const list = [...strokes.values()].filter(s => s.pg === pg), pics = [...images.values()].filter(im => im.pg === pg);
      if (list.length || pics.length) pages.push({ list, pics, pg });
    }
    if (!pages.length) { toast('There is nothing to save yet.'); return; }
    toast('Making the PDF…', 20000);
    const enc = new TextEncoder();
    const f = v => String(Math.round(v * 100) / 100);
    const rgb = h => [1, 3, 5].map(i => f(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');
    const join = parts => {
      const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
      let i = 0;
      for (const x of parts) { out.set(x, i); i += x.length; }
      return out;
    };
    const objs = [enc.encode('<< /Type /Catalog /Pages 2 0 R >>'), null, enc.encode('<< /Type /ExtGState /CA 0.35 /ca 0.35 >>')];
    const stream = (dict, bytes) => {
      objs.push(join([enc.encode(`<< ${dict} /Length ${bytes.length} >>\nstream\n`), bytes, enc.encode('\nendstream')]));
      return objs.length;
    };
    const kids = [];
    for (const { list, pics, pg } of pages) {
      const bb = contentBox(list, pics, 30);
      const bx = bb[0], by = bb[1], bw = bb[2] - bb[0], bh = bb[3] - bb[1];
      const k = Math.min(0.75, 14000 / Math.max(bw, bh));      // 0.75 pt per board unit; PDF pages top out near 14400 pt
      const PW = bw * k, PH = bh * k;
      const ops = [`${f(k)} 0 0 ${f(-k)} ${f(-bx * k)} ${f(PH + by * k)} cm`, '1 J 1 j', `0 0 ${PAGE_W} ${PAGE_H} re W n`];
      for (const g of paperGroups(paperOf(pg), [bx, by, bx + bw, by + bh], k * 1.4)) {
        ops.push(`${rgb(g.color)} RG`);
        if (g.segs.length) {
          ops.push(`${f(g.w)} w`, g.dash ? `[${g.dash.map(f).join(' ')}] 0 d` : '[] 0 d');
          for (let i = 0; i < g.segs.length; i += 4) ops.push(`${f(g.segs[i])} ${f(g.segs[i + 1])} m ${f(g.segs[i + 2])} ${f(g.segs[i + 3])} l`);
          ops.push('S');
        }
        if (g.dots.length) {
          ops.push(`${f(g.rad * 2)} w`, '[] 0 d');     // a dot: a round cap on a zero-length line
          for (let i = 0; i < g.dots.length; i += 2) ops.push(`${f(g.dots[i])} ${f(g.dots[i + 1])} m ${f(g.dots[i])} ${f(g.dots[i + 1])} l`);
          ops.push('S');
        }
      }
      ops.push('[] 0 d');
      const xo = [];
      for (const im of pics) {
        const jpg = await pictureJpeg(im);
        if (!jpg) continue;
        const n = stream(`/Type /XObject /Subtype /Image /Width ${jpg.w} /Height ${jpg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpg.bytes);
        xo.push(`/Im${n} ${n} 0 R`);
        const r = contentRect(im);
        ops.push(`q ${f(im.x)} ${f(im.y)} ${f(im.w)} ${f(im.h)} re W n ${f(r.w)} 0 0 ${f(-r.h)} ${f(r.x)} ${f(r.y + r.h)} cm /Im${n} Do Q`);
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
      const content = stream('', enc.encode(ops.join('\n')));
      objs.push(enc.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(PW)} ${f(PH)}] /Resources << /ExtGState << /GS1 3 0 R >> /XObject << ${xo.join(' ')} >> >> /Contents ${content} 0 R >>`));
      kids.push(objs.length);
    }
    objs[1] = enc.encode(`<< /Type /Pages /Kids [${kids.map(n => n + ' 0 R').join(' ')}] /Count ${kids.length} >>`);
    const parts = [enc.encode('%PDF-1.4\n')];
    let len = parts[0].length;
    const offs = [];
    objs.forEach((o, i) => {
      offs.push(len);
      for (const x of [enc.encode(`${i + 1} 0 obj\n`), o, enc.encode('\nendobj\n')]) { parts.push(x); len += x.length; }
    });
    parts.push(enc.encode(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
      `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`));
    download(new Blob(parts, { type: 'application/pdf' }), `classroom-${room}-${new Date().toISOString().slice(0, 10)}.pdf`);
    toast(pages.length === 1 ? 'Saved 1 page as a PDF.' : `Saved ${pages.length} pages as a PDF.`);
  }
  // A picture as JPEG bytes on white, for the PDF.
  async function pictureJpeg(im) {
    const e = imgEl(im);
    if (!e.complete || !e.naturalWidth) await new Promise(r => { e.addEventListener('load', r, { once: true }); e.addEventListener('error', r, { once: true }); });
    if (!e.naturalWidth) return null;
    const c = document.createElement('canvas');
    c.width = e.naturalWidth; c.height = e.naturalHeight;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(e, 0, 0);
    const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
    return { w: c.width, h: c.height, bytes: new Uint8Array(await blob.arrayBuffer()) };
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
  function changePage(cur, count, paper) {
    // Finish anything half-done on the old page first.
    if (act && ['draw', 'erase', 'laser', 'lasso', 'move', 'img'].includes(act.kind)) { endAction(); act = { kind: 'none' }; }
    if (role.host && rm.act) rmEndStroke();
    clearSel();
    page.count = clamp(Math.round(count) || 1, 1, MAX_PAGES);
    page.cur = clamp(Math.round(cur) || 0, 0, page.count - 1);
    if (paper) page.paper = cleanPaper(paper);
    lasers.clear();
    updatePaperMenu();
    updatePager();
    dirty = true;
  }

  // ---------- paper (the teacher picks it for each page) ----------
  function buildPaperMenu() {
    const box = $('#papers');
    for (const [key, P] of Object.entries(PAPER)) {
      const b = el('button', { type: 'button', class: 'paper', 'data-paper': key, title: P.name });
      const c = el('canvas', { width: 128, height: 96, 'aria-hidden': 'true' });
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, 128, 96);
      const k = 128 / 640;                                   // a 640 by 480 corner of the page
      x.setTransform(k, 0, 0, k, 0, 0);
      drawPaper(x, key, [0, 0, 640, 480], k * 2);
      b.append(c, el('span', {}, P.name));
      b.addEventListener('click', () => setPaper(key, $('#paper-all').checked));
      box.append(b);
    }
    $('#paper-btn').addEventListener('click', e => {
      e.stopPropagation();
      closePops();
      const pop = $('#paper-pop');
      pop.hidden = false;
      positionPop(pop);
    });
    $('#paper-pop').addEventListener('pointerdown', e => e.stopPropagation());
    updatePaperMenu();
  }
  function setPaper(key, everyPage) {
    if (!role.host || !PAPER[key]) return;
    const list = [];
    for (let i = 0; i < page.count; i++) list[i] = everyPage || i === page.cur ? key : paperOf(i);
    page.paper = list;
    hostBroadcast({ t: 'page', cur: page.cur, count: page.count, paper: page.paper });
    updatePaperMenu();
    save();
    dirty = true;
  }
  function updatePaperMenu() {
    if (!role.host || !$('#papers')) return;
    const cur = paperOf(page.cur);
    for (const b of $$('#papers .paper')) b.setAttribute('aria-pressed', String(b.dataset.paper === cur));
    $('#paper-name').textContent = PAPER[cur].name;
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
    setupMinimap();
    addEventListener('resize', resize);
    // Dropping files: pictures and PDFs for the teacher; never let the browser open the file instead.
    let dropT;
    addEventListener('dragover', e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = role.host ? 'copy' : 'none';
      if (!role.host) return;
      document.body.classList.add('dropping');
      clearTimeout(dropT); dropT = setTimeout(() => document.body.classList.remove('dropping'), 200);
    });
    addEventListener('drop', e => {
      if (!e.dataTransfer || !e.dataTransfer.files.length) return;
      e.preventDefault();
      document.body.classList.remove('dropping');
      if (role.host) insertFiles(e.dataTransfer.files, toWorld(e.clientX, e.clientY));
    });
    addEventListener('paste', e => {
      if (!role.host || (e.target.closest && e.target.closest('input, textarea'))) return;
      const files = e.clipboardData && e.clipboardData.files;
      if (files && files.length) { e.preventDefault(); insertFiles(files, null); }
    });
    // Some phones report the new size a moment after they finish turning.
    addEventListener('orientationchange', () => setTimeout(resize, 300));
    if (window.visualViewport) visualViewport.addEventListener('resize', () => { if (cv.clientWidth !== W || cv.clientHeight !== H) resize(); });
    resize();
    updateToolbar();
    updatePager();
    placeToolbar();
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
    act: null, hover: null, lastFlush: 0, lastCursor: 0, scr: null, ui: null, tg: null, penT: 0,
  };
  const rmAspect = () => (rm.rot % 2 ? 1 / RM_ASPECT : RM_ASPECT);

  function rmSetEnabled(on) {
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
    dirty = true;
  }

  function rmLink(bridge, pen) {
    const had = rm.pen;
    rm.bridge = bridge;
    rm.pen = pen;
    rm.online = bridge && pen;
    if (rm.enabled && pen && !had) toast('reMarkable connected. Write away!');
    else if (rm.enabled && bridge && had && !pen) toast('Lost the reMarkable. Is it awake and plugged in?', 5000);
    if (!pen) { rmEndStroke(); rmCursor(null); rm.ui = null; rmHoverUi(null); }
    updateRmMenu();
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
    if (!rm.view) return;
    const nx = num(m.x), ny = num(m.y);
    const [x, y] = rmToWorld(nx, ny), pt = rmToScreen(nx, ny);
    if (m.prox || m.touch) { rm.penT = Date.now(); rm.tg = null; }     // the pen is near: ignore fingers and palms
    if (m.touch) {
      if (rm.ui) { rm.ui.pt = pt; dirty = true; return; }               // holding the pen on a button: wait for the lift
      if (!rm.act) {
        const el = uiAt(pt);
        if (el) { rm.ui = { el, pt }; rmCursor(null); rmHoverUi(el); dirty = true; return; }
        closePops(true);
        rmHoverUi(null);
        if (rm.hover) rmCursor(null);
        rmBegin(x, y, num(m.p));
      } else rmMove(x, y, num(m.p));
    } else {
      if (rm.ui) {
        const u = rm.ui;
        rm.ui = null;
        if (uiAt(u.pt) === u.el) tapUi(u.el, u.pt);
      }
      if (rm.act) rmEndStroke();
      rmHoverUi(m.prox ? uiAt(pt) : null);
      rmCursor(m.prox ? [x, y] : null);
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
  // A quick tap with two fingers undoes, with three fingers redoes. Strict, so a resting hand never triggers it:
  // every finger lands within a quarter second, none slides, all lift within 0.4s, and the pen is away.
  function rmTap(list, t) {
    if (list.length) {
      const tp = rm.tap || (rm.tap = { t0: t, max: 0, start: new Map(), bad: false });
      if (list.length > tp.max) { if (t - tp.t0 > 250) tp.bad = true; tp.max = list.length; }
      for (const p of list) {
        const x = num(p[1]), y = num(p[2]) * RM_ASPECT, s = tp.start.get(p[0]);
        if (!s) tp.start.set(p[0], [x, y]);
        else if (Math.hypot(x - s[0], y - s[1]) > 0.015) tp.bad = true;
      }
      if (rm.act || rm.ui || t - rm.penT < RM_TOUCH.penGap || (rm.tg && rm.tg.live)) tp.bad = true;
      return;
    }
    const tp = rm.tap;
    rm.tap = null;
    if (!tp || tp.bad || t - tp.t0 > 400) return;
    if (tp.max === 2) { undo(); toast('Undo', 900); }
    else if (tp.max === 3) { redo(); toast('Redo', 900); }
  }
  function rmTouch(m) {
    if (!rm.view || !rm.scr) return;
    const list = Array.isArray(m.pts) ? m.pts : [];
    const t = Date.now();
    rmTap(list, t);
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
      rm.act = imgGrab(x, y, 10 * rmScale()) || selectStart(x, y, 4 * rmScale());
    } else {
      if (!onSheet(x, y)) { rm.act = { kind: 'none' }; return; }   // past the edge of the page
      const tool = t === 'hl' ? 'hl' : 'pen';
      const base = SIZES[tool][me.size];   // same thickness as the mouse pen, however big the reMarkable box is
      const pressure = tool === 'pen';
      const s = mkStroke({
        id: role.sid + ':' + randCode(8), by: role.sid, pg: page.cur, tool, color: me.color,
        w: pressure ? base * 1.25 : base, pts: [r2(x), r2(y)], ws: pressure ? [r2(rmWidth(base, p))] : null,
      });
      strokes.set(s.id, s);
      rm.act = { kind: 'draw', s, base, out: [], ows: pressure ? [] : null, lx: x, ly: y, hx: x, hy: y, line: null, lineT: 0 };
      armHold(rm.act);
      net.begin(s);
    }
    rm.lastFlush = Date.now();
    dirty = true;
  }

  function rmMove(x, y, p) {
    const a = rm.act;
    if (a.kind === 'none') return;
    if (a.kind === 'erase') eraseWorld(x, y, ERASER_PX * rmScale(), a);
    else if (a.kind === 'laser') laserWorld(x, y, a);
    else if (a.kind === 'img') { imgDrag(a, x, y); return; }
    else if (a.kind === 'lasso' || a.kind === 'move') { selectMove(a, x, y, 2 * rmScale()); return; }
    else {
      if (a.line) { lineTo(a, x, y); return; }          // a held line: the pen moves its far end
      if (Math.hypot(x - a.hx, y - a.hy) > 3 * rmScale()) { a.hx = x; a.hy = y; armHold(a); }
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
    if (a.kind === 'img') { imgDone(a); return; }
    clearTimeout(a.holdT);
    flushOut(a);
    if (a.kind === 'draw') {
      if (a.line) sendLine(a);
      pushUndo({ type: 'add', ids: [a.s.id] });
    }
    else if (a.kind === 'erase' && a.removed.length) pushUndo({ type: 'erase', strokes: a.removed });
    dirty = true;
  }

  // Like the reMarkable's own notebooks: draw a line, then hold the pen still for a moment. If what you drew is
  // roughly straight it becomes a perfect line, and until you lift the pen you can move its far end to adjust it.
  const HOLD_MS = 550;
  function armHold(a) {
    clearTimeout(a.holdT);
    a.holdT = setTimeout(() => holdLine(a), HOLD_MS);
  }
  function holdLine(a) {
    if (rm.act !== a || a.line) return;
    const p = a.s.pts, n = p.length / 2, k = rmScale();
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
    a.line = { ax, ay, w: a.s.ws ? r2(a.s.ws.reduce((t, w) => t + w, 0) / a.s.ws.length) : 0 };
    lineTo(a, bx, by);
  }
  function lineTo(a, x, y) {
    const { ax, ay, w } = a.line;
    let bx = x, by = y;
    const ang = Math.abs(Math.atan2(by - ay, bx - ax) * 180 / Math.PI);
    if (ang < 4 || ang > 176) by = ay;                   // close to level: exactly level
    else if (Math.abs(ang - 90) < 4) bx = ax;            // close to upright: exactly upright
    setPts(a.s, [r2(ax), r2(ay), r2(bx), r2(by)], a.s.ws ? [w, w] : null);
    dirty = true;
    if (Date.now() - a.lineT > 33) sendLine(a);
  }
  function sendLine(a) {
    a.lineT = Date.now();
    const s = a.s;
    hostBroadcast(s.ws ? { t: 'repts', id: s.id, p: s.pts.slice(), ws: s.ws.slice() } : { t: 'repts', id: s.id, p: s.pts.slice() });
    save();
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

  // The reMarkable page is fixed to the teacher's screen, not the board: as big as fits between the
  // bars (and the Students panel), in the top-left corner. Moving the board moves it too.
  function rmFit() {
    if (!role.host || !rm.enabled) { rm.view = null; return; }
    const a = visibleArea(), m = 12, k = rmAspect();
    a.h = H - a.y - 4;                       // the toolbar sits inside the bottom of the page, where the pen can reach it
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
    return e && e !== cv ? e : null;
  }
  function tapUi(el, pt) {
    if (el === $('#minimap')) { minimapGo(pt.x, pt.y); return; }
    const b = el.closest('button, a, input, label');
    if (b && !b.disabled) b.click();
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
  function placeRmCursor() {
    const el = $('#rm-cursor');
    const pt = rm.ui ? rm.ui.pt : rm.hover ? { x: (rm.hover[0] - cam.x) * cam.z, y: (rm.hover[1] - cam.y) * cam.z } : null;
    el.hidden = !pt;
    if (!pt) return;
    el.style.transform = `translate(${Math.round(pt.x)}px, ${Math.round(pt.y)}px)`;
    el.classList.toggle('down', !!rm.ui);
  }
  function drawRmFrame() {
    if (!rm.view) return;
    const v = rm.view;
    const x = Math.round((v.x - cam.x) * cam.z) + 0.5, y = Math.round((v.y - cam.y) * cam.z) + 0.5, w = Math.round(v.w * cam.z), h = Math.round(v.h * cam.z);
    ctx.save();
    ctx.strokeStyle = rm.online ? 'rgba(49,59,136,.45)' : 'rgba(49,59,136,.3)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash(rm.online ? [] : [6, 5]);
    ctx.strokeRect(x, y, w, h);
    if (!rm.online) {
      ctx.font = '600 12px system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
      ctx.fillStyle = '#545267';
      ctx.textBaseline = 'top';
      ctx.fillText(`reMarkable: ${rm.bridge ? 'not connected' : 'helper not running'}`, x + 2, y + h + 4);
    }
    ctx.restore();
  }

  function rmRotate() {
    rm.rot = (rm.rot + 1) % 4;
    rmFit();
    dirty = true;
    save();
  }

  function updateRmMenu() {
    if (!role.host) return;
    $('#rm-btn').setAttribute('aria-checked', String(rm.enabled));
    $('#rm-status').textContent = !rm.enabled ? '' : !rm.bridge ? 'helper not running' : !rm.pen ? 'not connected' : 'connected';
    $('#rm-rotate').hidden = !rm.enabled;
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
        rm.rot = clamp(Math.round(num(saved.rm.rot)), 0, 3);
        rm.enabled = !!saved.rm.enabled;
      }
      if (saved.page) {
        page.count = clamp(Math.round(num(saved.page.count, 1)), 1, MAX_PAGES);
        page.cur = clamp(Math.round(num(saved.page.cur)), 0, page.count - 1);
        page.paper = cleanPaper(saved.page.paper);
      }
    }
    startApp();
    buildPaperMenu();
    buildPanel();
    refreshPanel();
    updateRmMenu();
    if (rm.enabled) rmConnect();
    idbGet(IMG_KEY).then(list => {
      for (const o of list || []) { const im = mkImage(o); if (im && !images.has(im.id)) { images.set(im.id, im); imgNet.put(im); } }
      dirty = true;
    }).catch(() => { /* no saved pictures */ });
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
  function hostBroadcast(msg, except) {
    for (const st of students.values()) if (st.admitted && st !== except) hostSendTo(st, msg);
  }
  function sendStrokes(send, list) {
    for (let i = 0; i < list.length; i += 50) send({ t: 'add', strokes: list.slice(i, i + 50).map(plain) });
  }
  const hostNet = {
    begin(s) { hostBroadcast({ t: 'begin', s: plain(s) }); save(); },
    pts(id, p, ws) { hostBroadcast(ws ? { t: 'pts', id, p, ws } : { t: 'pts', id, p }); save(); },
    // Everyone sees everyone's writing (each person can still only erase or move their own).
    remove(list) { hostBroadcast({ t: 'remove', ids: list.map(s => s.id) }); save(); },
    add(list) { sendStrokes(m => hostBroadcast(m), list); save(); },
    move(list, dx, dy) { hostBroadcast({ t: 'move', ids: list.map(s => s.id), dx, dy }); save(); },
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
      st.ins = cleanIns(m.ins, st.sw, st.sh) || st.ins;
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
        hostBroadcast({ t: 'begin', s: plain(s) }, st);      // the other students see it too
        dirty = true; save();
        break;
      }
      case 'spts': {
        const s = strokes.get(m.id);
        if (s && s.by === st.sid) {
          const pts = numArr(m.p);
          addPts(s, pts);
          hostBroadcast({ t: 'pts', id: s.id, p: pts }, st);
          dirty = true; save();
        }
        break;
      }
      case 'erase': {
        const ids = [];
        for (const id of m.ids || []) { const s = strokes.get(id); if (s && s.by === st.sid) { strokes.delete(id); ids.push(id); } }
        if (ids.length) hostBroadcast({ t: 'remove', ids }, st);
        dirty = true; save();
        break;
      }
      case 'add': {
        const added = [];
        for (const o of m.strokes || []) if (own(o.id) && !strokes.has(o.id)) { const s = mkStroke({ ...o, by: st.sid }); strokes.set(s.id, s); added.push(s); }
        if (added.length) sendStrokes(msg => hostBroadcast(msg, st), added);
        dirty = true; save();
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
      case 'view': {
        const shape = [st.sw, st.sh, JSON.stringify(st.ins)].join();
        st.sw = clamp(num(m.sw, st.sw), 100, 5000); st.sh = clamp(num(m.sh, st.sh), 100, 5000);
        st.ins = cleanIns(m.ins, st.sw, st.sh) || st.ins;
        // A follower whose screen changed shape (turned sideways, say) gets fitted again.
        if (st.settings.follow && shape !== [st.sw, st.sh, JSON.stringify(st.ins)].join()) syncFollowers();
        if (Date.now() - st.dragT < 700) return;      // the teacher is moving this box right now
        if (num(m.w) > 0 && num(m.h) > 0) { st.view = { x: num(m.x), y: num(m.y), w: num(m.w), h: num(m.h) }; dirty = true; save(); }
        break;
      }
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
            type: STUDENT_TOOLS.includes(t.type) ? t.type : 'pen',
            color: COLOR_SET.has(t.color) ? t.color : COLORS[0][0],
            size: clamp(Math.round(num(t.size, 1)), 0, 2),
          };
          refreshPanel(); save();
        }
        break;
    }
  }

  function welcome(st) {
    hostSendTo(st, { t: 'welcome', settings: st.settings, color: st.color, page: { cur: page.cur, count: page.count, paper: page.paper } });
    sendStrokes(m => hostSendTo(st, m), [...strokes.values()]);
    for (const im of images.values()) hostSendTo(st, { t: 'img', img: im });
    if (st.view && !st.settings.follow) sendView(st); else placeAtMyView(st);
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
  // Bring a phone to the teacher's view: the part of the phone not covered by its own bars lines up with the
  // top-left corner of the reMarkable page (or of what the teacher can see), as big as fits. So everyone's
  // top-left corner is the same spot, and the phone's logo and buttons never cover it.
  function placeAtMyView(st) {
    const R = targetRect();
    const sw = st.sw || 400, sh = st.sh || 700, i = st.ins || { t: 56, l: 0, r: 0, b: 76 };
    const uw = Math.max(60, sw - i.l - i.r), uh = Math.max(60, sh - i.t - i.b);
    const k = clamp(Math.min(R.w / uw, R.h / uh), 1 / MAX_Z, 1 / MIN_Z);   // board units per phone pixel
    st.view = { x: R.x - i.l * k, y: R.y - i.t * k, w: sw * k, h: sh * k };
    sendView(st);
    dirty = true;
    save();
  }
  // Students switched to "Follow" see exactly what the teacher's reMarkable page shows (or the teacher's view),
  // and keep up as the teacher moves around.
  let followT = 0, followTimer = null;
  function syncFollowers() {
    if (!role.host || followTimer) return;
    followTimer = setTimeout(() => {
      followTimer = null;
      followT = Date.now();
      for (const st of students.values()) if (st.admitted && st.online && st.settings.follow) placeAtMyView(st);
    }, Math.max(0, 50 - (Date.now() - followT)));
  }
  function setFollow(list, on) {
    for (const st of list) {
      st.settings.follow = on;
      hostSendTo(st, { t: 'settings', settings: st.settings });
      if (on && st.online) placeAtMyView(st);
    }
    refreshPanel();
    save();
  }
  function targetRect() {
    if (rm.view) return rm.view;
    const tv = visibleView(), m = 12 / cam.z;
    return { x: tv.x + m, y: tv.y + m, w: tv.w - 2 * m, h: tv.h - 2 * m };
  }
  const cleanIns = (i, w, h) => i && typeof i === 'object'
    ? { t: clamp(num(i.t), 0, h / 2), b: clamp(num(i.b), 0, h / 2), l: clamp(num(i.l), 0, w / 2), r: clamp(num(i.r), 0, w / 2) } : null;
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
    // Keep the name tab on screen (and on its box), so a box half off the screen can still be dragged.
    const tx = clamp(clamp(x, 4, W - tw - 4), x, Math.max(x, x + w - tw));
    const ty = Math.min(Math.max(y - TAB_H, 56), Math.max(y - TAB_H, y + h - TAB_H));
    return { x, y, w, h, label, tab: { x: tx, y: ty, w: tw, h: TAB_H } };
  }
  function boxList() {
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
    const list = [...strokes.values()].filter(onPage), pics = [...images.values()].filter(im => im.pg === page.cur);
    if (!list.length && !pics.length) { toast('This page is already empty.'); return; }
    if (!confirm(`Clear everything on page ${page.cur + 1} for everyone? You can undo this.`)) return;
    const parts = [];
    if (list.length) parts.push(removeStrokes(list));
    if (pics.length) {
      const before = pics.map(im => imgSnap(im.id)), after = pics.map(im => ({ id: im.id, im: null }));
      imgApply(after);
      parts.push({ type: 'imgs', before, after });
    }
    pushUndo({ type: 'multi', parts });
  }

  // ---------- adding pictures and PDFs (drag and drop, paste, or the ⋯ menu) ----------
  let pdfjs = null;
  const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
  async function insertFiles(files, at) {
    const list = [...files].filter(f => /^image\//.test(f.type) || isPdf(f));
    if (!list.length) { toast('You can add pictures and PDFs.'); return; }
    // Each PDF becomes one picture holding its pages; photos added together stack into one picture too.
    const groups = [];
    let photos = null;
    for (const f of list) {
      try {
        if (isPdf(f)) { const pages = await pdfPictures(f); if (pages.length) groups.push(pages); }
        else { const p = await filePicture(f); if (!photos) groups.push(photos = []); photos.push(p); }
      } catch { toast(`Couldn't open ${f.name || 'that file'}. Try a PNG, JPEG or PDF.`, 5000); }
    }
    if (!groups.length) return;
    // About as big as it looks at 100% on screen, but no bigger than most of the view. Several pictures sit side by side.
    const tv = visibleView(), gap = 16 / cam.z;
    let x = at ? at[0] : tv.x + tv.w * 0.08;
    const y = at ? at[1] : tv.y + tv.h * 0.06;
    const added = [];
    for (const g of groups) {
      const p = g[0], k = p.h / p.w;
      const w = Math.min(p.w / cam.z, tv.w * 0.6, tv.h * 0.8 / k);
      const im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, x: r2(x), y: r2(y), w: r2(w), h: r2(w * k), srcs: g.map(q => q.src), cur: 0, view: null };
      images.set(im.id, im);
      imgNet.put(im);
      added.push(im.id);
      x += im.w + gap;
    }
    const pages = groups.reduce((n, g) => n + g.length, 0);
    pushUndo({ type: 'imgs', before: added.map(id => ({ id, im: null })), after: added.map(imgSnap) });
    saveImages();
    setTool('select');
    imgSel = added[0];
    dirty = true;
    toast(pages > added.length
      ? 'Added. Use the arrows above it to turn its pages, and Crop to choose what shows.'
      : 'Added. Drag it to move it, drag a corner to resize it, or press Crop to choose what shows.', 5000);
  }
  function loadImg(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  }
  async function filePicture(f) {
    const url = URL.createObjectURL(f);
    try {
      const i = await loadImg(url);
      return shrink(i, i.naturalWidth || 1000, i.naturalHeight || 750, !/jpe?g/i.test(f.type));
    } finally { URL.revokeObjectURL(url); }
  }
  // Resize to at most MAX_IMG_PX and encode compactly, so it travels quickly to the students.
  function shrink(source, w, h, alpha) {
    const k = Math.min(1, MAX_IMG_PX / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const x = c.getContext('2d');
    if (!alpha) { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
    x.drawImage(source, 0, 0, c.width, c.height);
    let src = c.toDataURL('image/webp', 0.85);
    if (!src.startsWith('data:image/webp')) src = alpha ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.85);
    return { src, w: c.width, h: c.height };
  }
  async function pdfPictures(f) {
    toast(`Opening ${f.name}…`, 30000);
    if (!pdfjs) {
      pdfjs = await import(PDFJS + 'pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
    }
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
    const n = Math.min(doc.numPages, 30), out = [];
    for (let i = 1; i <= n; i++) {
      const pg = await doc.getPage(i);
      const v1 = pg.getViewport({ scale: 1 });
      const vp = pg.getViewport({ scale: Math.min(1600 / v1.width, MAX_IMG_PX / v1.height) });
      const c = document.createElement('canvas');
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: x, viewport: vp }).promise;
      out.push(shrink(c, c.width, c.height, false));
    }
    if (doc.numPages > n) toast(`Added the first ${n} of ${doc.numPages} pages.`, 5000);
    doc.destroy();
    return out;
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
    hostBroadcast({ t: 'page', cur: page.cur, count: page.count, paper: page.paper });
    save();
  }
  function addPage() {
    if (page.count >= MAX_PAGES) { toast('That is the most pages one classroom can hold.'); return; }
    page.paper[page.count] = paperOf(page.cur);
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
      rm: { enabled: rm.enabled, rot: rm.rot },
      page: { cur: page.cur, count: page.count, paper: page.paper },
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
    $('#rm-btn').addEventListener('click', () => rmSetEnabled(!rm.enabled));
    $('#rm-rotate').addEventListener('click', rmRotate);
    $('#insert-btn').addEventListener('click', () => { closePops(); $('#insert-file').click(); });
    $('#insert-file').addEventListener('change', e => { const f = e.target.files; if (f && f.length) insertFiles([...f], null); e.target.value = ''; });
    $('#page-prev').addEventListener('click', () => setPage(page.cur - 1));
    $('#page-next').addEventListener('click', () => setPage(page.cur + 1));
    $('#page-add').addEventListener('click', addPage);
    $('#panel-btn').addEventListener('click', () => setPanel($('#panel').hidden));
    $('#panel-close').addEventListener('click', () => setPanel(false));
    $('#follow-all').addEventListener('click', () => {
      const list = [...students.values()].filter(s => s.admitted);
      if (!list.length) { toast('Nobody is in the classroom right now.'); return; }
      setFollow(list, !list.every(s => s.settings.follow));
    });
    $('#bring-all').addEventListener('click', () => {
      const list = [...students.values()].filter(s => s.admitted && s.online);
      if (!list.length) { toast('Nobody is in the classroom right now.'); return; }
      list.forEach(placeAtMyView);
    });

    const tools = $('#ctl-tools');
    for (const t of STUDENT_TOOLS) {
      const b = el('button', { type: 'button', 'data-tool': t }, { pen: 'Pen', hl: 'Highlight', eraser: 'Eraser', laser: 'Laser', select: 'Select', hand: 'Move' }[t]);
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
    rmFit();
    syncFollowers();
    dirty = true;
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
    const admitted = list.filter(s => s.admitted);
    $('#follow-all').textContent = admitted.length && admitted.every(s => s.settings.follow) ? 'Unlock everyone from my view' : 'Lock everyone to my view';

    const ul = $('#roster');
    ul.replaceChildren();
    for (const st of list) {
      const li = el('li', { class: 'st' + (st.online ? '' : ' off') });
      if (st.sid === selected) li.setAttribute('aria-current', 'true');
      const main = el('button', { type: 'button', class: 'st-main' });
      const dot = el('span', { class: 'st-dot' }); dot.style.setProperty('--c', st.color);
      const state = !st.admitted ? 'Wants to join' : st.online ? (st.settings.paused ? 'Pencils down' : st.settings.follow ? 'Following you' : 'In class') : 'Offline';
      main.append(dot, el('span', { class: 'st-name' }, st.name), el('span', { class: 'st-state' }, state));
      main.addEventListener('click', () => {
        if (!st.admitted) return;
        if (selected === st.sid) { selectStudent(null); return; }      // tap the name again to fold the controls away
        selectStudent(st.sid);
        findStudent(st);
      });
      main.setAttribute('aria-expanded', String(st.sid === selected));
      const row = el('div', { class: 'st-row' });
      row.append(main);
      if (st.admitted) {
        const on = !!st.settings.follow;
        const f = el('button', { type: 'button', class: 'st-follow', role: 'switch', 'aria-checked': String(on),
          title: on ? `${st.name} follows your view. Tap to let them move on their own.` : `Lock ${st.name}'s view to yours: they see what your reMarkable page shows, and follow as you move.` });
        f.append(el('span', { class: 'sw', 'aria-hidden': 'true' }), el('span', {}, 'Follow'));
        f.addEventListener('click', () => setFollow([st], !st.settings.follow));
        row.append(f);
      }
      li.append(row);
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
    $('#ctl').style.setProperty('--st', st.color);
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
      c.send({ t: 'hello', sid: role.sid, name: student.name, sw: W, sh: H, ins: myInsets() });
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
        strokes.clear(); lasers.clear(); images.clear(); imgEls.clear(); undoStack.length = 0; redoStack.length = 0;
        if (m.page) changePage(num(m.page.cur), num(m.page.count, 1), m.page.paper);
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
      case 'repts': { const s = strokes.get(m.id); if (s && s.by === 'T') setPts(s, numArr(m.p), m.ws ? numArr(m.ws) : null); break; }
      case 'move': moveStrokes((m.ids || []).map(id => strokes.get(id)).filter(Boolean), num(m.dx), num(m.dy)); break;
      case 'cursor': student.cursor = m.off ? null : [num(m.x), num(m.y)]; student.cursorT = now(); break;
      case 'remove':
        for (const id of m.ids || []) {
          strokes.delete(id);
          if (act && act.kind === 'draw' && act.s.id === id) act = { kind: 'none' };
        }
        break;
      case 'settings': applySettings(m.settings); break;
      case 'img': { const im = mkImage(m.img); if (im) images.set(im.id, im); break; }
      case 'imgset': {
        const im = images.get(m.id);
        if (im) {
          im.x = num(m.x); im.y = num(m.y); im.w = clamp(num(m.w, im.w), 2, 1e5); im.h = clamp(num(m.h, im.h), 2, 1e5);
          im.cur = clamp(Math.round(num(m.cur, im.cur)), 0, im.srcs.length - 1);
          im.view = cleanView(m.view);
        }
        break;
      }
      case 'imgdel': for (const id of m.ids || []) { images.delete(id); dropEls(id); } break;
      case 'page': {
        const was = page.cur;
        changePage(num(m.cur), num(m.count, 1), m.paper);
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
    const wasPaused = locks.paused, wasFollow = locks.follow;
    locks.follow = !!s.follow;
    if (locks.follow !== wasFollow) toast(locks.follow ? `Following ${TEACHER}'s view.` : 'You can move around the board again.', 2500);
    locks.tools = !!s.lockTools;
    locks.view = !!s.lockView;
    locks.paused = !!s.paused;
    if (s.tool) {
      me.tool = STUDENT_TOOLS.includes(s.tool.type) ? s.tool.type : 'pen';
      me.color = COLOR_SET.has(s.tool.color) ? s.tool.color : COLORS[0][0];
      me.size = clamp(Math.round(num(s.tool.size, 1)), 0, 2);
    }
    if (viewLocked() && act && (act.kind === 'pan' || act.kind === 'pinch')) act = { kind: 'none' };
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
      if (student.connected) send({ t: 'view', x: cam.x, y: cam.y, w: W / cam.z, h: H / cam.z, sw: W, sh: H, ins: myInsets() });
    }, Math.max(0, 100 - (Date.now() - reportT)));
  }

  // How much of this screen the classroom's own bars cover (top, and the toolbar's side), in pixels.
  function myInsets() {
    const tb = $('#toolbar').getBoundingClientRect();
    let top = 0;
    for (const e of $$('.topbar > *')) { const r = e.getBoundingClientRect(); if (r.height) top = Math.max(top, r.bottom); }
    const ins = { t: top + 6, l: 0, r: 0, b: 0 };
    if ($('#toolbar').classList.contains('vertical')) {
      if (tb.left + tb.width / 2 < W / 2) ins.l = tb.right + 6; else ins.r = W - tb.left + 6;
    } else if (tb.top + tb.height / 2 > H / 2) ins.b = Math.max(0, H - tb.top + 6);
    else ins.t = Math.max(ins.t, tb.bottom + 6);
    for (const k in ins) ins[k] = Math.round(ins[k]);
    return ins;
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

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
  const BUILD = '12';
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
  const MAX_PICTURE_PAGES = 60;         // pages one picture can hold (a PDF, or a stack of photos and PDFs)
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
  const cleanCode = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  let room = cleanCode(params.get('room'));
  // The teacher page (teach.html) starts the board itself, with a classroom and canvas from the teacher's folder.
  const TEACH_PAGE = document.body.dataset.page === 'teach';
  let hostOpts = null;           // { room, title, data, save(state), upload(file), back() } from the teacher page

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
  const shown = s => s.pg === page.cur && !s.hid;     // on this page, and not on a picture page that is put away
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
  let cvL = 0, cvT = 0;            // where the board sits on the screen (it has a frame round it for students on a computer)
  const evX = e => e.clientX - cvL, evY = e => e.clientY - cvT;

  const viewLocked = () => !role.host && (locks.view || locks.follow);
  const canChooseTools = () => role.host || !locks.tools;
  // While the teacher writes with a student, the teacher's new writing belongs to that student, and the teacher
  // can erase and move only what that student could.
  let shareSid = null;
  const actor = () => (role.host && shareSid) || role.sid;
  const canErase = s => (role.host && !shareSid) || s.by === actor();

  // ---------- strokes ----------
  // Writing that starts on a picture belongs to the page of the picture showing there. It is kept in that page's own
  // units (the page is 1000 wide), so it moves, grows and scrolls with the page, and hides while another page shows.
  // s.n holds those numbers; s.pts, s.w and s.ws are where they land on the board right now.
  const cleanKey = v => (typeof v === 'string' ? v.replace(/[^\w:.-]/g, '').slice(0, 60) : '');
  function mkStroke(o) {
    const s = {
      id: String(o.id), by: String(o.by), tool: o.tool === 'hl' ? 'hl' : 'pen', pg: clamp(Math.round(num(o.pg, 0)), 0, MAX_PAGES - 1),
      color: COLOR_SET.has(o.color) ? o.color : COLORS[0][0], w: clamp(num(o.w, 2), 0.01, 5000),
      pts: [], bb: [Infinity, Infinity, -Infinity, -Infinity],
    };
    if (o.ws) s.ws = [];                    // pressure strokes: one width per point
    const on = cleanKey(o.on), ok = cleanKey(o.ok);
    if (on && ok) {
      s.on = on; s.ok = ok;
      s.n = { w: s.w, pts: [], ws: o.ws ? [] : null };
      s.hid = true;
      addPts(s, numArr(o.pts), o.ws ? numArr(o.ws) : null);
      place(s);
      return s;
    }
    addPts(s, numArr(o.pts), o.ws ? numArr(o.ws) : null);
    return s;
  }
  // Points in the stroke's own units (board units, or its picture page's units).
  function addPts(s, p, ws) {
    if (s.n) {
      const n = s.n;
      for (let i = 0; i + 1 < p.length; i += 2) {
        n.pts.push(p[i], p[i + 1]);
        if (n.ws) n.ws.push(ws && ws.length > i / 2 ? clamp(ws[i / 2], 0.01, 5000) : n.w);
      }
      if (s.hid) return;
      const L = s.L, q = [], qw = n.ws ? [] : null;
      for (let i = 0; i + 1 < p.length; i += 2) {
        q.push(s.ox + p[i] * L, s.oy + p[i + 1] * L);
        if (qw) qw.push(n.ws[n.ws.length - p.length / 2 + i / 2] * L);
      }
      addWorld(s, q, qw);
      return;
    }
    addWorld(s, p, ws);
  }
  function addWorld(s, p, ws) {
    const bb = s.bb;
    for (let i = 0; i + 1 < p.length; i += 2) {
      const x = p[i], y = p[i + 1];
      s.pts.push(x, y);
      if (s.ws) s.ws.push(ws && ws.length > i / 2 ? (s.n ? ws[i / 2] : clamp(ws[i / 2], 0.05, 500)) : s.w);
      if (x < bb[0]) bb[0] = x; if (y < bb[1]) bb[1] = y;
      if (x > bb[2]) bb[2] = x; if (y > bb[3]) bb[3] = y;
    }
  }
  function setPts(s, p, ws) {
    if (s.n) {
      s.n.pts = [];
      if (s.n.ws) s.n.ws = [];
      const hid = s.hid;
      s.hid = true;                 // collect the points, then place them all at once
      addPts(s, p, ws);
      s.hid = hid;
      place(s);
      return;
    }
    s.pts = [];
    s.bb = [Infinity, Infinity, -Infinity, -Infinity];
    if (s.ws) s.ws = [];
    addPts(s, p, ws);
  }
  // A board point (or width) in the stroke's own units.
  const nat = (s, x, y) => (s.n ? [r2((x - s.ox) / s.L), r2((y - s.oy) / s.L)] : [r2(x), r2(y)]);
  const natW = (s, w) => (s.n ? r2(w / s.L) : w);
  const plain = s => {
    if (s.n) {
      const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, on: s.on, ok: s.ok, w: s.n.w, pts: s.n.pts.slice() };
      if (s.n.ws) o.ws = s.n.ws.slice();
      return o;
    }
    const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, w: s.w, pts: s.pts.slice() };
    if (s.ws) o.ws = s.ws.slice();
    return o;
  };
  // The stroke as it sits on the board right now, not tied to any picture (for copying).
  const plainLoose = s => {
    const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, w: r2(s.w), pts: s.pts.map(r2) };
    if (s.ws) o.ws = s.ws.map(r2);
    return o;
  };

  // ---------- which picture page a stroke is written on ----------
  const srcKeys = new Map();
  // A short name for a picture page, the same on every computer (sampled, since a page is a long string).
  function srcKey(src) {
    let k = srcKeys.get(src);
    if (k) return k;
    let h = 5381;
    const n = src.length, step = Math.max(1, Math.floor(n / 600));
    for (let i = 0; i < n; i += step) h = (Math.imul(h, 33) + src.charCodeAt(i)) | 0;
    k = n.toString(36) + '.' + (h >>> 0).toString(36);
    srcKeys.set(src, k);
    return k;
  }
  const holdsKey = (im, k) => im.srcs.some(v => srcKey(v) === k);
  // The picture holding the stroke's page: its own picture, or one the page has moved to (stacked, or taken out).
  function anchorImg(s) {
    const a = images.get(s.on);
    if (a && a.pg === s.pg && holdsKey(a, s.ok)) return a;
    for (const im of images.values()) if (im.pg === s.pg && holdsKey(im, s.ok)) return im;
    return null;
  }
  function place(s) {
    const im = anchorImg(s);
    s.pts = []; s.bb = [Infinity, Infinity, -Infinity, -Infinity];
    if (s.ws) s.ws = [];
    if (!im || srcKey(im.srcs[im.cur]) !== s.ok) { s.hid = true; s.im = null; return; }
    const cr = contentRect(im), L = cr.w / 1000;
    s.hid = false; s.im = im.id; s.ox = cr.x; s.oy = cr.y; s.L = L;
    s.w = s.n.w * L;
    const p = s.n.pts, q = new Array(p.length);
    for (let i = 0; i + 1 < p.length; i += 2) { q[i] = cr.x + p[i] * L; q[i + 1] = cr.y + p[i + 1] * L; }
    addWorld(s, q, s.n.ws ? s.n.ws.map(w => w * L) : null);
  }
  let anchorsDirty = true;
  function imgsChanged() { anchorsDirty = true; dirty = true; }
  function placed() {
    if (!anchorsDirty) return;
    anchorsDirty = false;
    for (const s of strokes.values()) if (s.n) place(s);
  }
  // A stroke starting at board point (x, y) on this page is written on the picture showing there, if any.
  function anchorFor(x, y) {
    const im = imageAt(x, y);
    return im ? { im, cr: contentRect(im), key: srcKey(im.srcs[im.cur]) } : null;
  }
  // A stroke description in board units, tied to the picture under its first point (if it starts on one).
  function anchorPlain(o) {
    const a = o.pts.length >= 2 && anchorFor(o.pts[0], o.pts[1]);
    if (!a) return o;
    const L = a.cr.w / 1000;
    const out = { ...o, on: a.im.id, ok: a.key, w: r2(o.w / L), pts: o.pts.map((v, i) => r2((v - (i % 2 ? a.cr.y : a.cr.x)) / L)) };
    if (o.ws) out.ws = o.ws.map(w => r2(w / L));
    return out;
  }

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
    setFramed();
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    W = cv.clientWidth; H = cv.clientHeight;
    const cr = cv.getBoundingClientRect();
    cvL = cr.left + cv.clientLeft; cvT = cr.top + cv.clientTop;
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
  // Students on a computer get the bars in a frame round the board, so nothing sits on top of the writing.
  // Phones and tablets keep the whole screen for the board, with the bars floating over it.
  const isPhone = () => !!(window.matchMedia && matchMedia('(pointer: coarse)').matches) && Math.min(innerWidth, innerHeight) < 600;
  function setFramed() {
    const on = !role.host && !!(window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches) && innerWidth >= 700 && innerHeight >= 420;
    document.body.classList.toggle('framed', on);
  }
  const framed = () => document.body.classList.contains('framed');

  // ---------- drawing ----------
  function frame() {
    requestAnimationFrame(frame);
    if (act && act.out && act.out.length) flushOut(act);
    if (rm.act && rm.act.out && rm.act.out.length) flushOut(rm.act);
    const t = now();
    if (lasers.size) { pruneLasers(t); dirty = true; }
    if (!dirty) return;
    dirty = false;
    placed();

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
    drawBoard(ctx, vr, true);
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
    drawBoard(c, null, false, 1.2 / k);
    c.restore();
  }
  // A quick sketch of a stroke for the mini map.
  function drawRough(c, s, minW) {
    const p = s.pts, n = p.length / 2;
    if (!n) return;
    const step = Math.max(1, Math.floor(n / 40));
    c.lineCap = c.lineJoin = 'round';
    c.globalAlpha = s.tool === 'hl' ? 0.35 : 1;
    c.strokeStyle = s.color;
    c.lineWidth = Math.max(s.w, minW);
    c.beginPath();
    c.moveTo(p[0], p[1]);
    for (let i = step; i < n; i += step) c.lineTo(p[2 * i], p[2 * i + 1]);
    c.lineTo(p[2 * n - 2] + 0.01, p[2 * n - 1]);
    c.stroke();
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

  // The writing on page pg: { loose: [strokes on the board], on: Map(picture id -> [strokes written on it]) }.
  function inkOf(pg = page.cur) {
    placed();
    const loose = [], on = new Map();
    for (const s of strokes.values()) {
      if (s.pg !== pg || s.hid) continue;
      if (s.n) { let l = on.get(s.im); if (!l) on.set(s.im, l = []); l.push(s); } else loose.push(s);
    }
    return { loose, on };
  }
  // Each picture with the writing on it (cut off at the picture's edges), then the writing on the board.
  // minW: draw quick sketches no thinner than this (the mini map).
  function drawBoard(c, v, badges, minW) {
    const ink = inkOf();
    for (const im of images.values()) {
      if (im.pg !== page.cur) continue;
      if (v && (im.x > v[2] || im.y > v[3] || im.x + im.w < v[0] || im.y + im.h < v[1])) continue;
      drawImage(c, im);
      const list = ink.on.get(im.id);
      if (list) {
        c.save();
        c.beginPath(); c.rect(im.x, im.y, im.w, im.h); c.clip();
        drawStrokes(c, v, list, minW);
        c.restore();
      }
      if (badges && im.srcs.length > 1) drawBadge(c, im);
    }
    drawStrokes(c, v, ink.loose, minW);
  }
  function drawStrokes(c, v, list, minW) {
    for (const pass of ['hl', 'pen']) {          // highlighter underneath, ink on top
      for (const s of list) {
        if (s.tool !== pass) continue;
        const p = s.w;
        if (v && (s.bb[2] + p < v[0] || s.bb[0] - p > v[2] || s.bb[3] + p < v[1] || s.bb[1] - p > v[3])) continue;
        if (minW) drawRough(c, s, minW); else drawStroke(c, s);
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
    ptrs.set(e.pointerId, { x: evX(e), y: evY(e), sx: evX(e), sy: evY(e), type: e.pointerType, palm });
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

    const p = { x: evX(e), y: evY(e) };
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
    if (q) { q.x = evX(e); q.y = evY(e); }
    if (e.pointerType === 'pen') penT = now();
    if (q && q.type === 'touch' && tap && Math.hypot(q.x - q.sx, q.y - q.sy) > TAP_MOVE) tap.bad = true;
    if (e.pointerType !== 'touch') {
      hover = { x: evX(e), y: evY(e) };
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
        for (const ev of list) addStrokePoint(evX(ev), evY(ev));
        break;
      }
      case 'erase': if (mine) eraseAt({ x: evX(e), y: evY(e) }); break;
      case 'laser': if (mine) laserAt({ x: evX(e), y: evY(e) }); break;
      case 'lasso':
      case 'scale':
      case 'move': if (mine) { const [x, y] = toWorld(evX(e), evY(e)); selectMove(act, x, y, 3 / cam.z); } break;
      case 'img': if (mine) { const [x, y] = toWorld(evX(e), evY(e)); imgDrag(act, x, y); } break;
      case 'pan': if (mine) setCam(act.cx - (evX(e) - act.sx) / cam.z, act.cy - (evY(e) - act.sy) / cam.z, cam.z); break;
      case 'pinch': movePinch(); break;
      case 'box': if (mine) moveBox(evX(e), evY(e)); break;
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
    if (e.ctrlKey || e.metaKey) zoomAt(evX(e), evY(e), cam.z * Math.exp(-e.deltaY * 0.01));   // trackpad pinch
    else if (mouseWheel) zoomAt(evX(e), evY(e), cam.z * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)));
    else setCam(cam.x + (e.shiftKey ? e.deltaY : e.deltaX) / cam.z, cam.y + (e.shiftKey ? 0 : e.deltaY) / cam.z, cam.z);
  }

  function onKey(e) {
    if (e.target.closest && e.target.closest('input, textarea, dialog')) return;
    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); redo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'd') { e.preventDefault(); duplicateSel(); return; }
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
    const s = mkStroke(anchorPlain({ id: actor() + ':' + randCode(8), by: actor(), pg: page.cur, tool, color: me.color, w: SIZES[tool][me.size], pts: [r2(x), r2(y)] }));
    strokes.set(s.id, s);
    act = { kind: 'draw', pid, s, t0: now(), lx: p.x, ly: p.y, out: [] };
    net.begin(s);
    dirty = true;
  }
  function addStrokePoint(sx, sy) {
    if (Math.hypot(sx - act.lx, sy - act.ly) < 1) return;
    act.lx = sx; act.ly = sy;
    const [x, y] = toWorld(sx, sy);
    const p = nat(act.s, x, y);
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
    placed();
    for (const s of strokes.values()) {
      if (!canErase(s) || !shown(s)) continue;
      if (s.n) {
        // Writing on a picture can only be rubbed out where it shows (inside the picture).
        const im = images.get(s.im);
        if (im && !(inBox(x, y, [im.x, im.y, im.w, im.h], rad) || inBox(prev[0], prev[1], [im.x, im.y, im.w, im.h], rad))) continue;
      }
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
  // The corner handle of the selection box at (x, y): 0 top left, 1 top right, 2 bottom right, 3 bottom left.
  function selCorner(x, y, pad) {
    const b = selBox();
    if (!b) return -1;
    const m = 6 / cam.z, cs = [[b[0] - m, b[1] - m], [b[2] + m, b[1] - m], [b[2] + m, b[3] + m], [b[0] - m, b[3] + m]];
    for (let c = 0; c < 4; c++) if (Math.abs(x - cs[c][0]) <= pad && Math.abs(y - cs[c][1]) <= pad) return c;
    return -1;
  }
  function selectStart(x, y, pad) {
    const c = selCorner(x, y, pad * 3);
    if (c >= 0) {
      // Drag a corner to make the writing bigger or smaller, around the opposite corner.
      const list = selList(), b = selBox(list), m = 6 / cam.z;
      const ax = c === 0 || c === 3 ? b[2] + m : b[0] - m, ay = c === 0 || c === 1 ? b[3] + m : b[1] - m;
      return { kind: 'scale', list, corner: c, ax, ay, bw: b[2] - b[0] + 2 * m, bh: b[3] - b[1] + 2 * m, k: 1, snap: list.map(plain) };
    }
    if (inSel(x, y, pad)) return { kind: 'move', list: selList(), sx: x, sy: y, ax: 0, ay: 0, pdx: 0, pdy: 0, last: Date.now() };
    clearSel();
    return { kind: 'lasso', poly: [x, y] };
  }
  function selectMove(a, x, y, minStep) {
    if (a.kind === 'lasso') {
      const n = a.poly.length;
      if (Math.hypot(x - a.poly[n - 2], y - a.poly[n - 1]) >= minStep) a.poly.push(x, y);
    } else if (a.kind === 'scale') {
      const k = r4(clamp(Math.max(Math.abs(x - a.ax) / a.bw, Math.abs(y - a.ay) / a.bh), 0.05, 20));
      if (k === a.k) return;
      a.k = k;
      a.list.forEach((s, i) => { restoreStroke(s, a.snap[i]); xfStrokes([s], k, a.ax, a.ay, 0, 0); });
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
      if (role.host && !shareSid && polySpan(poly) < 10 / cam.z) {
        const im = imageAt(poly[0], poly[1]);
        if (im) { imgSel = im.id; dirty = true; return; }
      }
      if (poly.length >= 6) {
        placed();
        for (const s of strokes.values()) if (canErase(s) && shown(s) && insideShare(s.pts, poly) >= 0.6) sel.ids.add(s.id);
      }
      if (!sel.ids.size && poly.length >= 6) toast(role.host && !shareSid ? 'Nothing inside that loop.' : 'You can select and move your own writing.');
    } else if (a.kind === 'scale') {
      const list = a.list.filter(s => strokes.has(s.id));
      if (a.k !== 1 && list.length) {
        net.xf(list, a.k, r2(a.ax), r2(a.ay), 0, 0);
        pushUndo({ type: 'xf', ids: list.map(s => s.id), k: a.k, ox: r2(a.ax), oy: r2(a.ay), dx: 0, dy: 0 });
      }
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
  function moveStrokes(list, dx, dy) { xfStrokes(list, 1, 0, 0, dx, dy); }
  // Scale writing by k around board point (ox, oy), then shift it by (dx, dy). Writing on a picture is changed in
  // the picture page's own units, so it stays on the page.
  function xfStrokes(list, k, ox, oy, dx, dy) {
    for (const s of list) {
      if (s.n) {
        if (s.hid || !s.L) continue;
        const L = s.L, nox = (ox - s.ox) / L, noy = (oy - s.oy) / L, ndx = dx / L, ndy = dy / L, p = s.n.pts;
        for (let i = 0; i + 1 < p.length; i += 2) {
          p[i] = r2(k === 1 ? p[i] + ndx : nox + (p[i] - nox) * k + ndx);
          p[i + 1] = r2(k === 1 ? p[i + 1] + ndy : noy + (p[i + 1] - noy) * k + ndy);
        }
        if (k !== 1) { s.n.w = clamp(r4(s.n.w * k), 0.01, 5000); if (s.n.ws) s.n.ws = s.n.ws.map(w => clamp(r4(w * k), 0.01, 5000)); }
        place(s);
        continue;
      }
      const p = s.pts;
      if (k === 1) {
        for (let i = 0; i + 1 < p.length; i += 2) { p[i] = r2(p[i] + dx); p[i + 1] = r2(p[i + 1] + dy); }
        s.bb[0] += dx; s.bb[2] += dx; s.bb[1] += dy; s.bb[3] += dy;
        continue;
      }
      const q = [];
      for (let i = 0; i + 1 < p.length; i += 2) q.push(r2(ox + (p[i] - ox) * k + dx), r2(oy + (p[i + 1] - oy) * k + dy));
      const ws = s.ws ? s.ws.map(w => clamp(r4(w * k), 0.05, 500)) : null;
      s.w = clamp(r4(s.w * k), 0.05, 500);
      setPts(s, q, ws);
    }
    dirty = true;
  }
  // Put a stroke back the way a snapshot (from plain) had it.
  function restoreStroke(s, o) {
    if (s.n) s.n.w = o.w; else s.w = o.w;
    setPts(s, o.pts, o.ws || null);
  }
  const cleanXf = m => ({ k: clamp(num(m.k, 1), 0.01, 100), ox: clamp(num(m.ox), -1e6, 1e6), oy: clamp(num(m.oy), -1e6, 1e6), dx: clamp(num(m.dx), -1e6, 1e6), dy: clamp(num(m.dy), -1e6, 1e6) });

  // ---------- copy and paste ----------
  // Copies stay inside the classroom (writing, and for the teacher pictures with their writing). The system
  // clipboard only gets a marker, so pasting knows the copy is newer than a picture copied from somewhere else.
  const CLIP_TAG = 'rtn-classroom-copy';
  let clip = null;                  // { strokes: [board-unit strokes], img: picture or null, n: times pasted }
  function copySel() {
    placed();
    const im = role.host && !shareSid && imgSel && images.get(imgSel);
    let list = selList();
    if (im && !list.length) list = [...strokes.values()].filter(s => s.n && s.im === im.id && !s.hid);
    if (!im && !list.length) return false;
    clip = { strokes: list.map(plainLoose), img: im ? { ...im, srcs: im.srcs.slice(), view: im.view && { ...im.view } } : null, n: 0 };
    return true;
  }
  function copyBtn() {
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
    const im = c.img;
    if (im) { b[0] = Math.min(b[0], im.x); b[1] = Math.min(b[1], im.y); b[2] = Math.max(b[2], im.x + im.w); b[3] = Math.max(b[3], im.y + im.h); }
    return b;
  }
  function pasteClip() {
    if (!clip) { toast('Copy something first: select it, then press Copy.'); return; }
    if (!role.host && (!student.connected || locks.paused)) return;
    if (act) return;
    // A little further along each time; into the middle of the screen if that would land out of sight.
    const b = clipBox(clip);
    clip.n++;
    let dx = 24 * clip.n, dy = 24 * clip.n;
    const cx = (b[0] + b[2]) / 2 + dx, cy = (b[1] + b[3]) / 2 + dy;
    const vx = cam.x + W / 2 / cam.z, vy = cam.y + H / 2 / cam.z;
    if (Math.abs(cx - vx) > W / 2 / cam.z || Math.abs(cy - vy) > H / 2 / cam.z) { dx = vx - (b[0] + b[2]) / 2; dy = vy - (b[1] + b[3]) / 2; }
    dx = r2(dx); dy = r2(dy);
    const parts = [];
    let picId = null;
    if (clip.img && role.host && !shareSid) {
      const o = clip.img;
      const im = { ...o, id: 'T:' + randCode(8), pg: page.cur, x: r2(o.x + dx), y: r2(o.y + dy), srcs: o.srcs.slice(), view: o.view && { ...o.view } };
      images.set(im.id, im);
      imgNet.put(im);
      imgsChanged();
      saveImages();
      picId = im.id;
      parts.push({ type: 'imgs', before: [{ id: im.id, im: null }], after: [imgSnap(im.id)] });
    }
    const list = [];
    for (const o of clip.strokes) {
      const q = { ...o, id: actor() + ':' + randCode(8), by: actor(), pg: page.cur, pts: o.pts.map((v, i) => r2(v + (i % 2 ? dy : dx))) };
      const s = mkStroke(anchorPlain(q));
      strokes.set(s.id, s);
      list.push(s);
    }
    if (list.length) { net.add(list); parts.push({ type: 'add', ids: list.map(s => s.id) }); }
    if (!parts.length) return;
    pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
    // Select what was pasted, ready to drag into place.
    if (canChooseTools()) {
      setTool('select');
      clearSel();
      if (picId) imgSel = picId;
      else list.forEach(s => sel.ids.add(s.id));
    }
    dirty = true;
  }
  function duplicateSel() { if (copySel()) { pasteClip(); updatePasteBtn(); } }
  function updatePasteBtn() { const b = $('#paste-btn'); if (b) b.hidden = !clip; }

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
    if (imgSel && role.host && !shareSid) {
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
    placed();
    const list = [...strokes.values()].filter(s => s.by === actor() && shown(s));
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
    const btn = $('#sel-bar');
    const drag = [act, rm.act].find(a => a && (a.kind === 'move' || a.kind === 'img' || a.kind === 'scale'));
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
      else {
        // Corner handles on selected writing: drag one to make it bigger or smaller.
        c.setLineDash([]);
        const hs = 10 / cam.z;
        c.fillStyle = '#fff'; c.strokeStyle = '#313b88'; c.lineWidth = 1.5 / cam.z;
        for (const [hx, hy] of [[b[0] - pad, b[1] - pad], [b[2] + pad, b[1] - pad], [b[2] + pad, b[3] + pad], [b[0] - pad, b[3] + pad]]) {
          c.beginPath(); c.arc(hx, hy, hs / 2, 0, Math.PI * 2); c.fill(); c.stroke();
        }
      }
      const moving = !!drag;
      btn.hidden = moving || !!pic;        // a picture has its own bar
      if (!btn.hidden) {
        const r = btn.getBoundingClientRect();
        btn.style.left = Math.round(clamp((b[2] + pad - cam.x) * cam.z + cvL - r.width, 8, innerWidth - r.width - 8)) + 'px';
        btn.style.top = Math.round(Math.max((b[1] - pad - cam.y) * cam.z + cvT - r.height - 12, cvT + 8)) + 'px';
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
    const srcs = (Array.isArray(o.srcs) ? o.srcs : [o.src]).filter(v => typeof v === 'string' && SRC_RE.test(v)).slice(0, MAX_PICTURE_PAGES);
    if (!srcs.length) return null;
    return {
      id: String(o.id), by: 'T', pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1),
      x: num(o.x), y: num(o.y), w: clamp(num(o.w, 100), 2, 1e5), h: clamp(num(o.h, 100), 2, 1e5),
      srcs, cur: clamp(Math.round(num(o.cur)), 0, srcs.length - 1), view: cleanView(o.view), toc: cleanToc(o.toc, srcs.length),
      pdf: cleanPdf(o.pdf, srcs.length),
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
  function cleanToc(t, n) {
    if (!Array.isArray(t)) return undefined;
    const out = t.filter(c => c && typeof c.t === 'string').slice(0, 400)
      .map(c => ({ t: c.t.slice(0, 140), p: clamp(Math.round(num(c.p)), 0, n - 1), d: clamp(Math.round(num(c.d)), 0, 5) }));
    return out.length ? out : undefined;
  }
  function imgEl(im, i = im.cur) {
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
  function drawImage(c, im) {
    const e = imgEl(im);
    c.save();
    c.beginPath(); c.rect(im.x, im.y, im.w, im.h); c.clip();
    if (e.complete && e.naturalWidth) { const r = contentRect(im); c.drawImage(e, r.x, r.y, r.w, r.h); }
    else { c.fillStyle = '#f1f2f7'; c.fillRect(im.x, im.y, im.w, im.h); }
    c.restore();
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
    const im = role.host && !shareSid && imgSel && images.get(imgSel);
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
    imgsChanged();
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
    if (n + im.srcs.length > MAX_PICTURE_PAGES) { toast(`A picture holds up to ${MAX_PICTURE_PAGES} pages, so these can't stack.`, 4500); imgNet.geom(im); saveImages(); return; }
    t.srcs = [...t.srcs, ...im.srcs];
    // Chapters come along, moved to where their pages now are.
    if (t.toc || im.toc) t.toc = cleanToc([...(t.toc || []), ...(im.toc || []).map(c => ({ ...c, p: c.p + n }))], t.srcs.length);
    delete t.pdf;                       // pages from more than one file: no longer one PDF's pages to choose
    t.cur = n;
    images.delete(im.id); dropEls(im.id);
    imgNet.del([im.id]); imgNet.put(t);
    imgSel = t.id;
    pushUndo({ type: 'imgs', before, after: [imgSnap(t.id), { id: im.id, im: null }] });
    saveImages();
    imgsChanged();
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
    imgsChanged();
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
  function openToc() {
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
  function zoomContent(im, f, px, py) {
    const cr = contentRect(im);
    const w = clamp(cr.w * f, im.w * 0.1, im.w * 20), k = w / cr.w;
    setContent(im, { x: px - (px - cr.x) * k, y: py - (py - cr.y) * k, w, h: cr.h * k });
    imgNet.geom(im);
    saveImages();
    imgsChanged();
  }
  // Wheel or trackpad over the picture being cropped: zoom (wheel, pinch) or scroll (two-finger swipe) its page.
  function wheelPicture(e, mouseWheel) {
    const im = images.get(imgCrop);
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
    const out = { id: 'T:' + randCode(8), by: 'T', pg: im.pg, x: r2(im.x + im.w + 24), y: im.y, w: im.w, h: r2(im.w * k), srcs: [im.srcs[im.cur]], cur: 0, view: null };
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
    imgSel = out.id;
    saveImages();
    imgsChanged();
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
    // A PDF's pages are labelled with their page in the PDF, as Chrome's PDF viewer counts them.
    $('#pic-page').textContent = pic.pdf ? `p. ${pic.pdf.pages[pic.cur] + 1} · ${pic.cur + 1}/${pic.srcs.length}` : `${pic.cur + 1} / ${pic.srcs.length}`;
    $('#pic-page').title = pic.pdf ? `Page ${pic.pdf.pages[pic.cur] + 1} of ${pic.pdf.name || 'the PDF'}; page ${pic.cur + 1} of ${pic.srcs.length} in this picture` : '';
    $('#pic-prev').disabled = pic.cur === 0;
    $('#pic-next').disabled = pic.cur >= pic.srcs.length - 1;
    $('#pic-crop').textContent = crop ? 'Done' : 'Crop';
    $('#pic-crop').setAttribute('aria-pressed', String(crop));
    $('#pic-zoom').hidden = !crop;
    $('#pic-out').hidden = !multi || crop;
    $('#pic-toc').hidden = !pic.toc || crop;
    $('#pic-choose').hidden = !pic.pdf || crop;
    if (!pic.toc && !$('#toc-pop').hidden) closePops();
    const r = bar.getBoundingClientRect();
    bar.style.left = Math.round(clamp((pic.x - cam.x) * cam.z, 8, Math.max(8, W - r.width - 8))) + 'px';
    bar.style.top = Math.round(Math.max((pic.y - cam.y) * cam.z - r.height - 10, 60)) + 'px';
  }
  // Pictures are too big for localStorage, so the teacher's browser keeps them in IndexedDB.
  function saveImages() { save(); }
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
    if (a.kind === 'lasso' || a.kind === 'move' || a.kind === 'scale') selectEnd(a);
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
    if (u.type === 'xf') {
      const list = u.ids.map(id => strokes.get(id)).filter(Boolean);
      if (!list.length) return null;
      const b = { type: 'xf', ids: u.ids, k: r4(1 / u.k), ox: r2(u.ox + u.dx), oy: r2(u.oy + u.dy), dx: -u.dx, dy: -u.dy, pg: u.pg };
      xfStrokes(list, b.k, b.ox, b.oy, b.dx, b.dy);
      net.xf(list, b.k, b.ox, b.oy, b.dx, b.dy);
      return b;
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
    else if (act && act.kind === 'scale') c = act.corner % 2 ? 'nesw-resize' : 'nwse-resize';
    else if (act && (act.kind === 'move' || act.kind === 'img')) c = act.mode === 'resize' || act.mode === 'crop' ? (act.corner % 2 ? 'nesw-resize' : 'nwse-resize') : 'grabbing';
    else if (spaceDown || me.tool === 'hand') c = viewLocked() ? 'default' : 'grab';
    else if (me.tool === 'select') {
      const [hx, hy] = hover ? toWorld(hover.x, hover.y) : [NaN, NaN];
      const g = hover && imgGrab(hx, hy, 12 / cam.z);
      c = g ? (g.mode === 'move' ? 'move' : g.mode === 'pan' ? 'grab' : g.mode === 'sbx' || g.mode === 'sby' ? 'default' : (g.corner % 2 ? 'nesw-resize' : 'nwse-resize'))
        : !hover ? 'default' : (sc => (sc >= 0 ? (sc % 2 ? 'nesw-resize' : 'nwse-resize') : inSel(hx, hy, 4 / cam.z) ? 'move' : 'default'))(selCorner(hx, hy, 12 / cam.z));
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
    popover($('#tools-btn'), $('#tools-pop'));
    updatePasteBtn();
    $('#undo-btn').addEventListener('click', undo);
    $('#redo-btn').addEventListener('click', redo);
    bindGrip();
    $('#pdf-btn').addEventListener('click', () => { closePops(); exportPDF(); });
    $('#clear-mine-btn').addEventListener('click', () => { closePops(); clearMine(); });
    $('#fs-btn').addEventListener('click', toggleFullscreen);
    $('#fs-btn').hidden = isStandalone();
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, updateFsBtn);
    $('#sel-bar').addEventListener('pointerdown', e => e.stopPropagation());
    $('#sel-copy').addEventListener('click', copyBtn);
    $('#sel-dup').addEventListener('click', duplicateSel);
    $('#sel-del').addEventListener('click', deleteSel);
    $('#pic-copy').addEventListener('click', copyBtn);
    $('#pic-dup').addEventListener('click', duplicateSel);
    $('#paste-btn').addEventListener('click', () => { closePops(); pasteClip(); });
    $('#pic-bar').addEventListener('pointerdown', e => e.stopPropagation());
    $('#pic-prev').addEventListener('click', () => imgTurn(-1));
    $('#pic-next').addEventListener('click', () => imgTurn(1));
    $('#pic-crop').addEventListener('click', () => setCrop(!(imgCrop && imgCrop === imgSel)));
    $('#pic-zin').addEventListener('click', () => { const im = picked(); if (im) zoomContent(im, 1.25, im.x + im.w / 2, im.y + im.h / 2); });
    $('#pic-zout').addEventListener('click', () => { const im = picked(); if (im) zoomContent(im, 1 / 1.25, im.x + im.w / 2, im.y + im.h / 2); });
    $('#pic-out').addEventListener('click', imgTakeOut);
    $('#pic-toc').addEventListener('click', openToc);
    $('#pic-choose').addEventListener('click', imgChoosePages);
    $('#toc-pop').addEventListener('pointerdown', e => e.stopPropagation());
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
  // Students on a phone start with the tools down the left side, out of the way of their writing.
  const tbHome = () => (!role.host && isPhone() ? { v: true, x: 0, y: 0.5 } : null);
  function placeToolbar() {
    const tb = $('#toolbar');
    const pos = framed() ? null : tbPos || tbHome();      // in the frame on a computer, the tools sit in the bottom bar
    tb.classList.toggle('vertical', !!(pos && pos.v));
    tb.style.left = tb.style.top = tb.style.bottom = tb.style.transform = '';
    if (pos) {
      const r = tb.getBoundingClientRect();
      const x = clamp(pos.x * innerWidth - r.width / 2, 4, Math.max(4, innerWidth - r.width - 4));
      const y = clamp(pos.y * innerHeight - r.height / 2, 4, Math.max(4, innerHeight - r.height - 4));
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
    if (lockedTools !== updateToolbar.locked) { updateToolbar.locked = lockedTools; placeToolbar(); }
    updateCursor();
    dirty = true;
  }

  function exportPNG() {
    placed();
    const list = [...strokes.values()].filter(shown), pics = [...images.values()].filter(im => im.pg === page.cur);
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
    drawBoard(x, null);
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
    placed();
    for (let pg = 0; pg < page.count; pg++) {
      const list = [...strokes.values()].filter(s => s.pg === pg && !s.hid), pics = [...images.values()].filter(im => im.pg === pg);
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
      // Each picture, then the writing on it (cut off at its edges), then the writing on the board.
      for (const im of pics) {
        const jpg = await pictureJpeg(im);
        if (jpg) {
          const n = stream(`/Type /XObject /Subtype /Image /Width ${jpg.w} /Height ${jpg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpg.bytes);
          xo.push(`/Im${n} ${n} 0 R`);
          const r = contentRect(im);
          ops.push(`q ${f(im.x)} ${f(im.y)} ${f(im.w)} ${f(im.h)} re W n ${f(r.w)} 0 0 ${f(-r.h)} ${f(r.x)} ${f(r.y + r.h)} cm /Im${n} Do Q`);
        }
        const on = list.filter(s => s.n && s.im === im.id);
        if (on.length) { ops.push(`q ${f(im.x)} ${f(im.y)} ${f(im.w)} ${f(im.h)} re W n`); inkOps(on); ops.push('Q'); }
      }
      inkOps(list.filter(s => !s.n));
      function inkOps(ink) {
        for (const pass of ['hl', 'pen']) for (const s of ink) if (s.tool === pass) strokeOps(s);
      }
      function strokeOps(s) {
        {
          const p = s.pts, n = p.length / 2;
          if (!n) return;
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
    if (act && ['draw', 'erase', 'laser', 'lasso', 'move', 'scale', 'img'].includes(act.kind)) { endAction(); act = { kind: 'none' }; }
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
    if (!$('#app').children.length) $('#app').innerHTML = BOARD_HTML;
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
      if (role.host) insertFiles(e.dataTransfer.files, toWorld(evX(e), evY(e)));
    });
    // Copy, cut and paste: writing (and for the teacher, pictures) inside the classroom; picture files from elsewhere.
    const inField = e => e.target.closest && e.target.closest('input, textarea');
    for (const ev of ['copy', 'cut']) {
      addEventListener(ev, e => {
        if (inField(e) || !copySel()) return;
        e.preventDefault();
        if (e.clipboardData) e.clipboardData.setData('text/plain', CLIP_TAG);
        updatePasteBtn();
        if (ev === 'cut') deleteSel(); else toast('Copied.', 1200);
      });
    }
    addEventListener('paste', e => {
      if (inField(e)) return;
      const d = e.clipboardData, text = d ? d.getData('text/plain') : '', files = d && d.files;
      if (text !== CLIP_TAG && files && files.length) {
        e.preventDefault();
        if (role.host) insertFiles(files, null);
        return;
      }
      if (clip) { e.preventDefault(); pasteClip(); }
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

  // ---------- toolbox: timer, stopwatch and clock ----------
  // The teacher opens them from the toolbox on the toolbar. They float over the board on everyone's screen, and each
  // person can drag their own copy out of the way. Only the teacher starts, stops or closes them. The clock shows
  // each person their own time, and the teacher also sees each student's time.
  const widgets = new Map();       // id -> { id, kind, dur, left, run, at, rang, el, pos }
  const WG = { timer: 'Timer', watch: 'Stopwatch', clock: 'Clock' };
  let wgTimer = null;
  // A timer's time left, or a stopwatch's time so far, in ms. While running, left is the value at time at.
  const wgValue = w => (w.kind === 'timer' ? (w.run ? Math.max(0, w.left - (now() - w.at)) : w.left) : w.run ? w.left + (now() - w.at) : w.left);
  const wgWire = w => ({ id: w.id, kind: w.kind, dur: w.dur, left: Math.round(wgValue(w)), run: w.run });
  function buildWidgets() {
    for (const b of $$('#tools-pop [data-widget]')) b.addEventListener('click', () => { closePops(); addWidget({ kind: b.dataset.widget }); });
  }
  // o: { kind, id?, dur?, left?, run?, saved? (when it was saved, for a timer still running across a reload) }
  function addWidget(o, quiet) {
    const kind = WG[o.kind] ? o.kind : null;
    if (!kind) return;
    if (role.host && !o.id) {
      const same = [...widgets.values()].find(w => w.kind === kind);    // one of each is plenty
      if (same) { same.el.classList.remove('wg-ping'); void same.el.offsetWidth; same.el.classList.add('wg-ping'); return; }
    }
    const id = cleanKey(o.id) || 'W' + randCode(6);
    let w = widgets.get(id);
    if (!w) { w = { id, kind }; widgets.set(id, w); makeWidgetEl(w); }
    w.dur = clamp(num(o.dur, 5 * 60000), 0, 100 * 60000);
    w.left = clamp(num(o.left, kind === 'timer' ? w.dur : 0), 0, 1e9);
    w.run = !!o.run;
    w.at = now();
    if (o.saved && w.run) {
      const gone = clamp(Date.now() - num(o.saved), 0, 1e9);
      w.left = kind === 'timer' ? Math.max(0, w.left - gone) : w.left + gone;
    }
    if (w.kind === 'timer' && w.run && w.left > 0) w.rang = false;
    if (w.kind === 'timer' && !w.run && w.left <= 0) w.rang = true;
    renderWidget(w);
    if (!wgTimer) wgTimer = setInterval(tickWidgets, 100);
    if (role.host && !quiet) wgSend(w);
  }
  function removeWidget(id) {
    const w = widgets.get(id);
    if (!w) return;
    widgets.delete(id);
    w.el.remove();
    if (!widgets.size) { clearInterval(wgTimer); wgTimer = null; }
    if (role.host) { hostBroadcast({ t: 'wgdel', id }); save(); } else scheduleReport();
  }
  function wgSend(w) { hostBroadcast({ t: 'wg', w: wgWire(w) }); save(); }
  function makeWidgetEl(w) {
    const e = el('div', { class: 'widget', 'data-kind': w.kind, role: 'group', 'aria-label': WG[w.kind] });
    const head = el('div', { class: 'wg-head' });
    head.append(el('span', { class: 'wg-title' }, WG[w.kind]));
    if (role.host) {
      const x = el('button', { type: 'button', class: 'wg-x', 'aria-label': `Close the ${WG[w.kind].toLowerCase()}`, title: 'Close (for everyone)' }, '×');
      x.addEventListener('click', () => removeWidget(w.id));
      head.append(x);
    }
    const time = el('div', { class: 'wg-time' }), sub = el('div', { class: 'wg-sub' });
    e.append(head, time, sub);
    if (role.host && w.kind !== 'clock') {
      const ctl = el('div', { class: 'wg-ctl' });
      const btn = (label, fn, cls) => { const b = el('button', { type: 'button', class: cls || '' }, label); b.addEventListener('click', fn); ctl.append(b); return b; };
      if (w.kind === 'timer') {
        btn('−1 min', () => wgSet(w, 'dur', -60000), 'wg-adj');
        btn('+1 min', () => wgSet(w, 'dur', 60000), 'wg-adj');
      }
      btn('Start', () => wgSet(w, w.run ? 'pause' : 'start'), 'wg-go');
      btn('Reset', () => wgSet(w, 'reset'));
      e.append(ctl);
    }
    w.el = e;
    $('#widgets').append(e);
    // Near the top right of the board, below any that are already open (or in the next column along, if full).
    const r = e.getBoundingClientRect(), top = cvT + (framed() ? 12 : 64), others = [...widgets.values()].filter(o => o !== w && o.el);
    let x = cvL + (role.host ? visibleArea().w : W) - r.width - 16, y = top;     // left of the Students panel
    for (let tries = 0; tries < 40; tries++) {
      const hit = others.map(o => o.el.getBoundingClientRect()).find(b => x < b.right + 8 && x + r.width + 8 > b.left && y < b.bottom + 8 && y + r.height + 8 > b.top);
      if (!hit) break;
      y = hit.bottom + 10;
      if (y + r.height > innerHeight - 90) { y = top; x -= r.width + 12; }
    }
    w.pos = { x, y };
    placeWidget(w);
    bindWidgetDrag(w, head);
  }
  function placeWidget(w) {
    const r = w.el.getBoundingClientRect();
    w.pos.x = clamp(w.pos.x, 4, Math.max(4, innerWidth - r.width - 4));
    w.pos.y = clamp(w.pos.y, 4, Math.max(4, innerHeight - r.height - 4));
    w.el.style.left = Math.round(w.pos.x) + 'px';
    w.el.style.top = Math.round(w.pos.y) + 'px';
  }
  function bindWidgetDrag(w, head) {
    let d = null;
    w.el.addEventListener('pointerdown', e => e.stopPropagation());
    head.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      try { head.setPointerCapture(e.pointerId); } catch { /* fine */ }
      d = { dx: e.clientX - w.pos.x, dy: e.clientY - w.pos.y };
    });
    head.addEventListener('pointermove', e => { if (d) { w.pos = { x: e.clientX - d.dx, y: e.clientY - d.dy }; placeWidget(w); } });
    const up = () => { if (d) { d = null; if (!role.host) scheduleReport(); } };
    head.addEventListener('pointerup', up);
    head.addEventListener('pointercancel', up);
  }
  function wgSet(w, what, d) {
    const v = wgValue(w);
    if (what === 'start') {
      w.left = w.kind === 'timer' && v <= 0 ? w.dur : v;
      w.run = true; w.rang = false;
    } else if (what === 'pause') { w.left = v; w.run = false; }
    else if (what === 'reset') { w.run = false; w.left = w.kind === 'timer' ? w.dur : 0; w.rang = false; }
    else if (what === 'dur') {
      if (w.run) return;
      w.dur = clamp(w.dur + d, 60000, 99 * 60000);
      w.left = w.dur; w.rang = false;
    }
    w.at = now();
    renderWidget(w);
    wgSend(w);
  }
  const two = n => String(n).padStart(2, '0');
  function fmtTime(ms, tenths) {
    const t = tenths ? Math.floor(ms / 100) : Math.ceil(ms / 1000) * 10, s = Math.floor(t / 10), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    const main = (h ? `${h}:${two(m)}` : `${m}`) + `:${two(s % 60)}`;
    return tenths ? `${main}.${t % 10}` : main;
  }
  function clockIn(tz) {
    try { return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) }); } catch { return ''; }
  }
  const tzPlace = tz => (tz ? tz.split('/').pop().replace(/_/g, ' ') : '');
  function renderWidget(w) {
    const e = w.el, time = e.querySelector('.wg-time'), sub = e.querySelector('.wg-sub');
    if (w.kind === 'clock') {
      const mine = myTz();
      time.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
      const lines = [mine ? `${tzPlace(mine)} time` : 'Your time'];
      if (role.host) {
        for (const st of students.values()) {
          if (!st.admitted || !st.online || !st.tz) continue;
          lines.push(`${st.name}: ${clockIn(st.tz)}${st.tz !== mine ? ` (${tzPlace(st.tz)})` : ''}`);
        }
      }
      const text = lines.join('\n');
      if (sub.textContent !== text) sub.textContent = text;
      return;
    }
    const v = wgValue(w);
    time.textContent = fmtTime(v, w.kind === 'watch');
    const done = w.kind === 'timer' && v <= 0 && w.dur > 0;
    e.classList.toggle('done', done);
    sub.textContent = w.kind === 'timer' ? (done ? "Time's up!" : w.run ? '' : v === w.dur ? `Set for ${fmtTime(w.dur)}` : 'Paused') : w.run ? '' : v ? 'Paused' : '';
    const go = e.querySelector('.wg-go');
    if (go) go.textContent = w.run ? 'Pause' : done || (w.kind === 'timer' ? v === w.dur : !v) ? 'Start' : 'Resume';
    for (const b of e.querySelectorAll('.wg-adj')) b.disabled = w.run;
  }
  function tickWidgets() {
    for (const w of widgets.values()) {
      if (w.kind === 'timer' && w.run && wgValue(w) <= 0) {
        if (!w.rang) { w.rang = true; chime(); setTimeout(chime, 600); }
        if (role.host) { w.run = false; w.left = 0; w.at = now(); wgSend(w); }
      }
      renderWidget(w);
    }
  }
  addEventListener('resize', () => { for (const w of widgets.values()) placeWidget(w); });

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
      const s = mkStroke(anchorPlain({
        id: actor() + ':' + randCode(8), by: actor(), pg: page.cur, tool, color: me.color,
        w: pressure ? base * 1.25 : base, pts: [r2(x), r2(y)], ws: pressure ? [r2(rmWidth(base, p))] : null,
      }));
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
    else if (a.kind === 'lasso' || a.kind === 'move' || a.kind === 'scale') { selectMove(a, x, y, 2 * rmScale()); return; }
    else {
      if (a.line) { lineTo(a, x, y); return; }          // a held line: the pen moves its far end
      if (Math.hypot(x - a.hx, y - a.hy) > 3 * rmScale()) { a.hx = x; a.hy = y; armHold(a); }
      if (Math.hypot(x - a.lx, y - a.ly) < 0.5 * rmScale()) return;
      a.lx = x; a.ly = y;
      const pt = nat(a.s, x, y);
      const w = a.ows ? [natW(a.s, rmWidth(a.base, p))] : null;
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
    if (a.kind === 'lasso' || a.kind === 'move' || a.kind === 'scale') { selectEnd(a); return; }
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
    a.line = { ax, ay, w: a.s.ws ? natW(a.s, a.s.ws.reduce((t, w) => t + w, 0) / a.s.ws.length) : 0 };
    lineTo(a, bx, by);
  }
  function lineTo(a, x, y) {
    const { ax, ay, w } = a.line;
    let bx = x, by = y;
    const ang = Math.abs(Math.atan2(by - ay, bx - ax) * 180 / Math.PI);
    if (ang < 4 || ang > 176) by = ay;                   // close to level: exactly level
    else if (Math.abs(ang - 90) < 4) bx = ax;            // close to upright: exactly upright
    setPts(a.s, [...nat(a.s, ax, ay), ...nat(a.s, bx, by)], a.s.ws ? [w, w] : null);
    dirty = true;
    if (Date.now() - a.lineT > 33) sendLine(a);
  }
  function sendLine(a) {
    a.lineT = Date.now();
    const s = a.s;
    const o = plain(s);
    hostBroadcast(o.ws ? { t: 'repts', id: s.id, p: o.pts, ws: o.ws } : { t: 'repts', id: s.id, p: o.pts });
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
      // New students start with the laser pointer, and their tools locked until the teacher hands them a pen.
      settings: { tool: { type: 'laser', color: COLORS[0][0], size: 1 }, lockTools: true, lockView: false, paused: false },
    };
  }

  function startHost(opts) {
    hostOpts = opts;
    room = cleanCode(opts.room);
    role.host = true;
    role.sid = 'T';
    me.color = COLORS[1][0];
    document.body.classList.add('is-host');
    const saved = opts.data || null;
    if (saved) {
      for (const o of saved.strokes || []) { const s = mkStroke(o); strokes.set(s.id, s); }
      if (saved.cam) Object.assign(cam, { x: num(saved.cam.x), y: num(saved.cam.y), z: clamp(num(saved.cam.z, 1), MIN_Z, MAX_Z) });
      for (const o of saved.students || []) {
        const st = newStudent(o.sid, o.name);
        Object.assign(st, { color: o.color || st.color, settings: o.settings || st.settings, view: o.view || null, admitted: true });
        if (st.settings.share) { if (shareSid) st.settings.share = false; else shareSid = st.sid; }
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
    buildWidgets();
    for (const o of (saved && saved.widgets) || []) addWidget(o, true);
    for (const o of (saved && saved.images) || []) { const im = mkImage(o); if (im && !images.has(im.id)) images.set(im.id, im); }
    imgsChanged();
    refreshPanel();
    updateShareBanner();
    updateRmMenu();
    if (rm.enabled) rmConnect();
    $('#back-btn').addEventListener('click', goBack);
    $('#canvas-name').textContent = opts.title || '';
    setStatus('wait', 'Opening the classroom…');
    addEventListener('pagehide', () => doSave());
    setInterval(() => { thumbsDue = true; save(); }, 30000);     // page previews for the dashboard, now and then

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
    xf(list, k, ox, oy, dx, dy) { hostBroadcast({ t: 'xf', ids: list.map(s => s.id), k, ox, oy, dx, dy }); save(); },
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
      st.ui = cleanUi(m.ui, st.sw, st.sh) || st.ui;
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
        // A follower whose screen changed shape (turned sideways, say) gets fitted again.
        if (st.settings.follow && shape !== [st.sw, st.sh].join()) syncFollowers();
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
    for (const im of images.values()) hostSendTo(st, { t: 'img', img: im });     // pictures first, so writing on them lands right
    sendStrokes(m => hostSendTo(st, m), [...strokes.values()]);
    for (const w of widgets.values()) hostSendTo(st, { t: 'wg', w: wgWire(w) });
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
    if (shareSid === st.sid) setShare(st, false);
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
  // Bring a student to the teacher's view: the corner of their window lines up with the top-left corner of the
  // reMarkable page (or of what the teacher can see), as big as fits. Their own buttons show as outlines in
  // their box on the teacher's screen, so the teacher can see what those cover.
  function placeAtMyView(st) {
    const R = targetRect();
    const sw = st.sw || 400, sh = st.sh || 700;
    const k = clamp(Math.min(R.w / sw, R.h / sh), 1 / MAX_Z, 1 / MIN_Z);   // board units per student pixel
    st.view = { x: R.x, y: R.y, w: sw * k, h: sh * k };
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
  // Write with one student at a time: what the teacher writes now is theirs, so they can erase it.
  function setShare(st, on) {
    for (const o of students.values()) {
      const want = !!(on && o === st);
      if (!!o.settings.share !== want) { o.settings.share = want; hostSendTo(o, { t: 'settings', settings: o.settings }); }
    }
    shareSid = on ? st.sid : null;
    clearSel();
    updateShareBanner();
    refreshPanel();
    updateToolbar();
    save();
    if (on) toast(`Writing with ${st.name}. They can erase what you write now, and you can only erase their writing.`, 5000);
  }
  function updateShareBanner() {
    if (!role.host) return;
    const st = shareSid && students.get(shareSid);
    const b = $('#banner');
    b.hidden = !st;
    if (!st) return;
    const stop = el('button', { type: 'button', class: 'banner-btn' }, 'Stop');
    stop.addEventListener('click', () => setShare(st, false));
    b.replaceChildren(el('span', {}, `✍ Writing with ${st.name}`), stop);
  }
  function targetRect() {
    if (rm.view) return rm.view;
    const tv = visibleView(), m = 12 / cam.z;
    return { x: tv.x + m, y: tv.y + m, w: tv.w - 2 * m, h: tv.h - 2 * m };
  }
  // The student's buttons and bars that sit over their board: [[x, y, w, h], ...] in their screen pixels.
  const cleanUi = (u, w, h) => (Array.isArray(u) ? u.slice(0, 24).map(r => (Array.isArray(r) ? [
    clamp(num(r[0]), 0, w), clamp(num(r[1]), 0, h), clamp(num(r[2]), 0, w), clamp(num(r[3]), 0, h)] : null)).filter(r => r && r[2] > 0 && r[3] > 0) : null);
  // The part of the teacher's screen not covered by the bars and the Students panel, in screen pixels.
  // The part of the board not covered by the panels on the right (Students, and the teacher page's own).
  function visibleArea() {
    let right = 0;
    if (W > 700) for (const p of document.querySelectorAll('.panel')) if (!p.hidden) right = Math.max(right, W - (p.getBoundingClientRect().left - cvL));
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
      if (st.ui && st.sw) {
        // What the student's own buttons cover on their screen.
        const k = g.w / st.sw;
        ctx.save();
        ctx.beginPath(); ctx.rect(g.x, g.y, g.w, g.h); ctx.clip();
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 3]);
        for (const r of st.ui) {
          const x = g.x + r[0] * k, y = g.y + r[1] * k, w = r[2] * k, h = r[3] * k;
          ctx.globalAlpha = (st.online ? 1 : 0.55) * 0.08;
          ctx.fillRect(x, y, w, h);
          ctx.globalAlpha = (st.online ? 1 : 0.55) * 0.7;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(x, y, w, h, Math.min(8, h / 2)); else ctx.rect(x, y, w, h);
          ctx.stroke();
        }
        ctx.restore();
        ctx.globalAlpha = st.online ? 1 : 0.55;
      }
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
    // Only the writing: pictures and PDFs stay where they are.
    placed();
    const list = [...strokes.values()].filter(shown);
    if (!list.length) { toast('There is no writing on this page.'); return; }
    if (!confirm(`Clear all the writing on page ${page.cur + 1} for everyone? Pictures and PDFs stay. You can undo this.`)) return;
    removeAll(list);
  }

  // ---------- adding pictures and PDFs (drag and drop, paste, or the ⋯ menu) ----------
  let pdfjs = null;
  const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
  // keep: also save the file beside the canvas (not for one that is already in the teacher's folder, like a resource)
  // stack: everything in one picture, in this order: photos and PDFs alike, a PDF's pages one after another.
  // opts.stack: everything in one picture, in this order. opts.refs / opts.picks: for each file, where the teacher
  // page keeps it and the PDF pages chosen last time (the page chooser starts from those).
  async function insertFiles(files, at, keep = true, opts = {}) {
    const stack = !!opts.stack;
    const all = [...files];
    const list = all.filter(f => /^image\//.test(f.type) || isPdf(f));
    if (!list.length) { toast('You can add pictures and PDFs.'); return; }
    const refOf = f => (opts.refs && opts.refs[all.indexOf(f)]) || null, pickOf = f => (opts.picks && opts.picks[all.indexOf(f)]) || null;
    // Each PDF becomes one picture holding its pages; photos added together stack into one picture too.
    // The teacher page keeps the files as they were, and which photos went in together.
    const photoStack = list.filter(f => !isPdf(f)).length > 1 ? randCode(8) : null;
    const saved = new Map();
    if (keep && hostOpts && hostOpts.upload) for (const f of list) {
      saved.set(f, hostOpts.upload(f, isPdf(f) ? null : photoStack).then(n => (n ? 'up:' + n : null), () => null));
    }
    const groups = [];
    let photos = null;
    const pdfs = list.filter(isPdf).length;
    for (const f of list) {
      try {
        if (isPdf(f)) {
          const pages = await pdfForBoard(f, pickOf(f), refOf(f) || saved.get(f));
          if (!pages || !pages.length) continue;
          if (!stack) { groups.push(pages); continue; }
          if (!photos) groups.push(photos = []);
          // In a stack, each PDF's chapters go under its own name when there is more than one PDF.
          const at0 = photos.length;
          const toc = (pages.toc || []).map(c => ({ ...c, p: c.p + at0, d: c.d + (pdfs > 1 ? 1 : 0) }));
          if (pdfs > 1) toc.unshift({ t: (f.name || 'PDF').replace(/\.pdf$/i, ''), p: at0, d: 0 });
          photos.toc = (photos.toc || []).concat(toc);
          photos.push(...pages);
        } else { const p = await filePicture(f); if (!photos) groups.push(photos = []); photos.push(p); }
      } catch { toast(`Couldn't open ${f.name || 'that file'}. Try a PNG, JPEG or PDF.`, 5000); }
    }
    if (!groups.length) return;
    for (const g of groups) if (g.length > MAX_PICTURE_PAGES) {
      toast(`A picture holds up to ${MAX_PICTURE_PAGES} pages, so only the first ${MAX_PICTURE_PAGES} were added.`, 6000);
      const toc = g.toc;
      g.length = MAX_PICTURE_PAGES;
      if (toc) g.toc = toc.filter(c => c.p < MAX_PICTURE_PAGES);
    }
    // About as big as it looks at 100% on screen, but no bigger than most of the view. Several pictures sit side by side.
    const tv = visibleView(), gap = 16 / cam.z;
    let x = at ? at[0] : tv.x + tv.w * 0.08;
    const y = at ? at[1] : tv.y + tv.h * 0.06;
    const added = [];
    for (const g of groups) {
      const p = g[0], k = p.h / p.w;
      const w = Math.min(p.w / cam.z, tv.w * 0.6, tv.h * 0.8 / k);
      const im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, x: r2(x), y: r2(y), w: r2(w), h: r2(w * k), srcs: g.map(q => q.src), cur: 0, view: null };
      const toc = cleanToc(g.toc, im.srcs.length);
      if (toc) im.toc = toc;
      if (g.pdf) {
        im.pdf = { ref: null, name: g.pdf.file.name || 'PDF', total: g.pdf.total, pages: g.pdf.pick };
        pdfFiles.set(im.id, g.pdf.file);
        const ref = refOf(g.pdf.file) || saved.get(g.pdf.file);
        Promise.resolve(ref).then(r => { if (r && im.pdf) { im.pdf.ref = r; saveImages(); } });
      }
      images.set(im.id, im);
      imgNet.put(im);
      imgsChanged();
      added.push(im.id);
      x += im.w + gap;
    }
    const pages = groups.reduce((n, g) => n + g.length, 0);
    pushUndo({ type: 'imgs', before: added.map(id => ({ id, im: null })), after: added.map(imgSnap) });
    saveImages();
    setTool('select');
    imgSel = added[0];
    dirty = true;
    const onePdf = groups.length === 1 && groups[0].pdf;
    toast(onePdf
      ? `Added ${pages} page${pages > 1 ? 's' : ''}. Press Pages… above it to choose different pages, or Chapters to jump around.`
      : pages > added.length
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
  async function loadPdfjs() {
    if (!pdfjs) {
      pdfjs = await import(PDFJS + 'pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
    }
    return pdfjs;
  }
  // A small picture of a PDF's first page, and how many pages it has (for the teacher's list of resources).
  async function pdfCover(f, w = 360) {
    await loadPdfjs();
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
    try {
      const pg = await doc.getPage(1);
      const vp = pg.getViewport({ scale: w / pg.getViewport({ scale: 1 }).width });
      const c = document.createElement('canvas');
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: x, viewport: vp }).promise;
      return { blob: await new Promise(r => c.toBlob(r, 'image/webp', 0.85)), pages: doc.numPages };
    } finally { doc.destroy(); }
  }
  // ---------- a PDF's pages: choose them, then make pictures of them ----------
  const MAX_PDF_PAGES = 30;               // pages one PDF can bring onto a board at a time
  const pdfFiles = new Map();             // picture id → its PDF, while this page is open
  async function openPdf(f) {
    await loadPdfjs();
    return pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
  }
  // "1-5, 9, 12-14" (counted from 1, as Chrome's PDF viewer shows them) → page indices from 0, in order.
  // Anything that can't be read is listed in .bad.
  function parsePages(text, n) {
    const got = new Set(), bad = [];
    const parts = String(text || '').replace(/\s*[-–—]\s*/g, '-').split(/[\s,;]+/).filter(Boolean);
    for (const part of parts) {
      const m = part.match(/^(\d+)(?:-(\d+))?$/);
      let a = m ? +m[1] : 0, b = m && m[2] ? +m[2] : a;
      if (a > b) [a, b] = [b, a];
      if (!m || a < 1 || b > n) { bad.push(part); continue; }
      for (let i = a; i <= b; i++) got.add(i - 1);
    }
    const pages = [...got].sort((x, y) => x - y);
    pages.bad = bad;
    return pages;
  }
  // Page indices back to text: [0,1,2,3,4,8] → "1-5, 9"
  function pagesText(pages) {
    const out = [];
    for (let i = 0; i < pages.length; i++) {
      let j = i;
      while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
      out.push(j > i ? `${pages[i] + 1}-${pages[j] + 1}` : `${pages[i] + 1}`);
      i = j;
    }
    return out.join(', ');
  }
  const allPages = n => Array.from({ length: n }, (_, i) => i);
  // Each chapter's pages: from its first page to just before the next chapter at its level or above.
  function chapterSpans(toc, n) {
    return toc.map((c, i) => {
      let end = n - 1;
      for (let j = i + 1; j < toc.length; j++) if (toc[j].d <= c.d && toc[j].p > c.p) { end = toc[j].p - 1; break; }
      return { ...c, a: c.p, b: Math.max(c.p, end) };
    });
  }
  // The chapters of the pages chosen: each points at its first chosen page (where it sits in the picture).
  function chosenToc(spans, pick) {
    const out = [];
    for (const c of spans) {
      const i = pick.findIndex(p => p >= c.a && p <= c.b);
      if (i >= 0) out.push({ t: c.t, p: i, d: c.d });
    }
    return out;
  }
  // A PDF going onto the board: over 30 pages, or with pages chosen before, the teacher chooses which;
  // otherwise all of it. Null if they cancel.
  async function pdfForBoard(f, preset, ref) {
    toast(`Opening ${f.name || 'the PDF'}…`, 30000);
    const doc = await openPdf(f);
    try {
      const n = doc.numPages;
      let pick = allPages(n);
      if (n > MAX_PDF_PAGES || preset) {
        $('#toast').hidden = true;
        pick = await choosePages(doc, f.name || 'PDF', preset ? parsePages(preset, n) : pick);
        if (!pick) { toast(`Left out ${f.name || 'the PDF'}.`, 2500); return null; }
        Promise.resolve(ref).then(r => { if (r && hostOpts && hostOpts.picked) hostOpts.picked(r, pagesText(pick)); });
      }
      const out = await renderPdfPages(doc, pick, f.name);
      out.pdf = { file: f, total: n, pick };
      return out;
    } finally { doc.destroy(); }
  }
  async function renderPdfPages(doc, pick, name) {
    const out = [];
    for (const [k, i] of pick.entries()) {
      if (pick.length > 3) toast(`Preparing ${name || 'the PDF'}: page ${k + 1} of ${pick.length}…`, 30000);
      const pg = await doc.getPage(i + 1);
      const v1 = pg.getViewport({ scale: 1 });
      const vp = pg.getViewport({ scale: Math.min(1600 / v1.width, MAX_IMG_PX / v1.height) });
      const c = document.createElement('canvas');
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: x, viewport: vp }).promise;
      out.push(shrink(c, c.width, c.height, false));
    }
    const toc = await pdfToc(doc, doc.numPages).catch(() => []);
    out.toc = chosenToc(chapterSpans(toc, doc.numPages), pick);
    return out;
  }
  // Pages… on a PDF picture: choose again; the picture keeps its place and width.
  async function imgChoosePages() {
    const im = picked();
    if (!im || !im.pdf) return;
    endCrop();
    let f = pdfFiles.get(im.id);
    if (!f && im.pdf.ref && hostOpts && hostOpts.pdfFile) f = await hostOpts.pdfFile(im.pdf.ref).catch(() => null);
    if (!f) { toast("This PDF's file can't be found any more, so its pages can't be changed. Add the PDF again instead.", 6000); return; }
    pdfFiles.set(im.id, f);
    let doc;
    try {
      doc = await openPdf(f);
      const pick = await choosePages(doc, im.pdf.name || f.name || 'PDF', im.pdf.pages);
      if (!pick || images.get(im.id) !== im) return;
      const pics = await renderPdfPages(doc, pick, im.pdf.name);
      if (images.get(im.id) !== im) return;
      const before = [imgSnap(im.id)];
      im.srcs = pics.map(q => q.src);
      im.toc = cleanToc(pics.toc, im.srcs.length);
      im.cur = 0; im.view = null;
      im.h = r2(im.w * pics[0].h / pics[0].w);
      im.pdf = { ...im.pdf, total: doc.numPages, pages: pick };
      dropEls(im.id);
      imgNet.put(im);
      pushUndo({ type: 'imgs', before, after: [imgSnap(im.id)] });
      saveImages();
      imgsChanged();
      if (im.pdf.ref && hostOpts && hostOpts.picked) hostOpts.picked(im.pdf.ref, pagesText(pick));
      toast(`Now showing ${pick.length} page${pick.length > 1 ? 's' : ''}: ${pagesText(pick)}.`, 4000);
    } catch { toast("Couldn't open that PDF.", 4000); }
    finally { if (doc) doc.destroy(); }
  }

  // The page chooser: the PDF large, every page small, its chapters, and the pages to add (30 at most).
  // Resolves with the page indices chosen, or null.
  function choosePages(doc, name, preset) {
    const dlg = $('#pp'), n = doc.numPages;
    let at = preset.length ? preset[0] : 0, sel = new Set(preset), done, spans = [];
    const pagesBox = $('#pp-pages'), strip = $('#pp-strip');
    $('#pp-name').textContent = name;
    $('#pp-meta').textContent = `${n} page${n > 1 ? 's' : ''} · up to ${MAX_PDF_PAGES} can go on the board at a time`;
    $('#pp-n').textContent = n;
    pagesBox.value = pagesText([...sel].sort((a, b) => a - b));

    // Small pages, drawn as they scroll into view, one at a time.
    strip.replaceChildren();
    let queue = Promise.resolve();
    const seen = new IntersectionObserver(es => {
      for (const e of es) if (e.isIntersecting) {
        seen.unobserve(e.target);
        const i = +e.target.dataset.i, cv = $('canvas', e.target);
        queue = queue.then(() => drawPage(i, cv, 64, 84)).catch(() => {});
      }
    }, { root: strip, rootMargin: '0px 300px' });
    for (let i = 0; i < n; i++) {
      const b = el('button', { type: 'button', class: 'pp-thumb', 'data-i': i, title: `Page ${i + 1}` });
      const ph = el('canvas', { width: 64, height: 84 });
      ph.style.cssText = 'width:64px;height:84px';            // until it's drawn
      b.append(ph, el('span', {}, String(i + 1)));
      b.addEventListener('click', () => show(i));
      b.addEventListener('dblclick', () => toggle([i]));
      strip.append(b);
      seen.observe(b);
    }
    async function drawPage(i, cv, w, h) {
      const pg = await doc.getPage(i + 1);
      const v1 = pg.getViewport({ scale: 1 }), dpr = devicePixelRatio || 1;
      const vp = pg.getViewport({ scale: Math.min(w / v1.width, h / v1.height) * dpr });
      cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
      cv.style.width = Math.round(vp.width / dpr) + 'px'; cv.style.height = Math.round(vp.height / dpr) + 'px';
      const x = cv.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height);
      const task = pg.render({ canvasContext: x, viewport: vp });
      cv._task = task;
      await task.promise;
    }

    // The page shown large.
    let bigGen = 0;
    async function show(i) {
      at = clamp(i, 0, n - 1);
      $('#pp-at').value = at + 1;
      $('#pp-prev').disabled = at === 0;
      $('#pp-next').disabled = at === n - 1;
      for (const b of $$('.pp-thumb.here', strip)) b.classList.remove('here');
      const t = strip.children[at];
      if (t) { t.classList.add('here'); t.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
      takeBtn();
      const gen = ++bigGen, cv = $('#pp-canvas'), box = $('#pp-big');
      if (cv._task) cv._task.cancel();
      try { await drawPage(at, cv, box.clientWidth - 24, box.clientHeight - 24); } catch { /* replaced by a newer page */ }
      if (gen !== bigGen) return;
    }
    const takeBtn = () => { $('#pp-take').textContent = sel.has(at) ? '✓ Added · remove this page' : '+ Add this page'; $('#pp-take').classList.toggle('on', sel.has(at)); };

    // Chapters, with a box for each to add all its pages.
    const tocBox = $('#pp-toc');
    tocBox.replaceChildren(el('p', { class: 'muted pp-none' }, 'Reading chapters…'));
    pdfToc(doc, n).catch(() => []).then(toc => {
      spans = chapterSpans(toc, n);
      tocBox.replaceChildren();
      if (!spans.length) { tocBox.append(el('p', { class: 'muted pp-none' }, "This PDF doesn't list its chapters. Type the pages below, or use + Add this page.")); return; }
      spans.forEach((c, k) => {
        const row = el('div', { class: 'pp-ch' });
        row.style.paddingLeft = (4 + c.d * 16) + 'px';
        const box = el('input', { type: 'checkbox', 'aria-label': `Add all of ${c.t}` });
        box.dataset.k = k;
        box.addEventListener('change', () => {
          const range = allPages(c.b - c.a + 1).map(i => i + c.a);
          if (box.checked) toggle(range, true); else toggle(range, false);
          show(c.a);
        });
        const go = el('button', { type: 'button', class: 'pp-ch-go', title: `Show ${c.t}` }, c.t);
        go.addEventListener('click', () => show(c.a));
        row.append(box, go, el('span', { class: 'pp-ch-pages' }, c.a === c.b ? `p. ${c.a + 1}` : `pp. ${c.a + 1}–${c.b + 1}`));
        tocBox.append(row);
      });
      refresh(false);
    });

    function toggle(list, on) {
      const add = on == null ? !list.every(i => sel.has(i)) : on;
      for (const i of list) if (add) sel.add(i); else sel.delete(i);
      refresh(true);
    }
    // After any change: the count, the boxes, the small pages; from the text box (typed) or to it.
    function refresh(writeText) {
      const pick = [...sel].sort((a, b) => a - b);
      if (writeText) pagesBox.value = pagesText(pick);
      const bad = writeText ? [] : parsePages(pagesBox.value, n).bad;
      const k = pick.length, over = k > MAX_PDF_PAGES;
      const cnt = $('#pp-count');
      cnt.textContent = bad.length ? `Can't read “${bad[0]}”. Use pages 1 to ${n}, like 1-5, 9`
        : over ? `${k} pages chosen: choose ${MAX_PDF_PAGES} or fewer` : `${k} of ${MAX_PDF_PAGES} pages`;
      cnt.classList.toggle('bad', !!bad.length || over);
      $('#pp-ok').disabled = !!bad.length || over || !k;
      $('#pp-all').hidden = n > MAX_PDF_PAGES;
      for (const b of strip.children) b.classList.toggle('on', sel.has(+b.dataset.i));
      for (const box of $$('input[type=checkbox]', tocBox)) {
        const c = spans[+box.dataset.k];
        let have = 0;
        for (let i = c.a; i <= c.b; i++) if (sel.has(i)) have++;
        box.checked = have === c.b - c.a + 1;
        box.indeterminate = have > 0 && !box.checked;
      }
      takeBtn();
    }

    const finish = v => { if (!done) return; const d = done; done = null; seen.disconnect(); if (dlg.open) dlg.close(); strip.replaceChildren(); d(v); };
    const handlers = [
      [pagesBox, 'input', () => { const p = parsePages(pagesBox.value, n); sel = new Set(p); refresh(false); }],
      [pagesBox, 'change', () => { if (!parsePages(pagesBox.value, n).bad.length) refresh(true); }],
      [pagesBox, 'keydown', e => { if (e.key === 'Enter' && !$('#pp-ok').disabled) { e.preventDefault(); $('#pp-ok').click(); } }],
      [$('#pp-at'), 'change', () => { const v = parseInt($('#pp-at').value, 10); if (v) show(v - 1); else $('#pp-at').value = at + 1; }],
      [$('#pp-prev'), 'click', () => show(at - 1)],
      [$('#pp-next'), 'click', () => show(at + 1)],
      [$('#pp-take'), 'click', () => toggle([at])],
      [$('#pp-all'), 'click', () => { sel = new Set(allPages(n)); refresh(true); }],
      [$('#pp-ok'), 'click', () => finish([...sel].sort((a, b) => a - b))],
      [$('#pp-cancel'), 'click', () => finish(null)],
      [$('#pp-x'), 'click', () => finish(null)],
      [dlg, 'cancel', e => { e.preventDefault(); finish(null); }],
      [dlg, 'keydown', e => {
        if (e.target.closest('input')) return;
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); show(at - 1); }
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); show(at + 1); }
      }],
    ];
    for (const [t, ev, fn] of handlers) t.addEventListener(ev, fn);
    return new Promise(res => {
      done = v => { for (const [t, ev, fn] of handlers) t.removeEventListener(ev, fn); res(v); };
      dlg.showModal();
      refresh(false);
      requestAnimationFrame(() => show(at));
    });
  }
  // The PDF's own outline (its bookmarks), flattened: each chapter's title, first page and depth.
  // Chapters that start past the pages added are left out.
  async function pdfToc(doc, n) {
    const outline = await doc.getOutline();
    const out = [];
    const walk = async (items, d) => {
      for (const it of items || []) {
        if (out.length >= 400) return;
        let p = null;
        try {
          const dest = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest;
          if (Array.isArray(dest)) p = typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0]);
        } catch { /* a link to somewhere else */ }
        const title = String(it.title || '').trim();
        if (p != null && p < n && title) out.push({ t: title, p, d: Math.min(d, 5) });
        await walk(it.items, d + 1);
      }
    };
    await walk(outline, 0);
    return out;
  }
  function clearStudent(st) {
    placed();
    const list = [...strokes.values()].filter(s => s.by === st.sid && shown(s));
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

  // The teacher page keeps the board in the teacher's classroom folder. Saving waits a moment after each change,
  // and never runs two at once.
  let saveT, saving = null, saveAgain = false, saveFailed = false, thumbsDue = true;
  function save() { if (!role.host || !hostOpts) return; clearTimeout(saveT); saveT = setTimeout(doSave, 1500); }
  function boardState() {
    return {
      v: 2,
      cam: { x: cam.x, y: cam.y, z: cam.z },
      strokes: [...strokes.values()].map(plain),
      images: [...images.values()].map(im => ({ ...im })),
      students: [...students.values()].filter(s => s.admitted).map(s => ({ sid: s.sid, name: s.name, color: s.color, settings: s.settings, view: s.view })),
      rm: { enabled: rm.enabled, rot: rm.rot },
      page: { cur: page.cur, count: page.count, paper: page.paper },
      widgets: [...widgets.values()].map(w => ({ ...wgWire(w), saved: Date.now() })),
    };
  }
  async function doSave() {
    clearTimeout(saveT);
    if (!hostOpts) return;
    if (saving) { saveAgain = true; return saving; }
    const thumbs = thumbsDue ? pageThumbs() : null;
    thumbsDue = false;
    saving = (async () => {
      try {
        await hostOpts.save(boardState(), thumbs);
        if (saveFailed) { saveFailed = false; toast('Saving to your classroom folder again.', 2500); }
      } catch (err) {
        if (!saveFailed) toast('Could not save to your classroom folder. Check that it is still there; the board will keep trying.', 8000);
        saveFailed = true;
        clearTimeout(saveT); saveT = setTimeout(doSave, 10000);
      }
    })();
    await saving;
    saving = null;
    if (saveAgain) { saveAgain = false; await doSave(); }
  }
  // A small picture of every page, for the teacher's list of canvases.
  function pageThumbs() {
    placed();
    const out = [], k = 360 / PAGE_W, was = page.cur;
    for (let pg = 0; pg < page.count; pg++) {
      const c = document.createElement('canvas');
      c.width = 360; c.height = Math.round(PAGE_H * k);
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.setTransform(k, 0, 0, k, 0, 0);
      page.cur = pg;                // drawBoard draws the current page
      drawPaper(x, paperOf(pg), [0, 0, PAGE_W, PAGE_H], k);
      drawBoard(x, null, false, 1.2 / k);
      out.push(c);
    }
    page.cur = was;
    return out;
  }
  // Back to the list of classrooms: save first. Students wait until the teacher opens a canvas again.
  async function goBack() {
    thumbsDue = true;
    overlay('Saving…', 'Putting this canvas away.');
    try { await doSave(); } catch { /* doSave reports it */ }
    hostStopped = true;
    try { hostPeer && hostPeer.destroy(); } catch { /* fine */ }
    hostOpts.back();
  }

  // ---------- teacher panel ----------
  function buildPanel() {
    const link = studentLink(room);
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
    $('#ctl-jump').addEventListener('click', withSel(findStudent));
    $('#ctl-follow').addEventListener('change', e => { const st = students.get(selected); if (st) setFollow([st], e.target.checked); });
    $('#ctl-share').addEventListener('change', e => { const st = students.get(selected); if (st) setShare(st, e.target.checked); });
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
      const state = !st.admitted ? 'Wants to join' : st.online ? (st.settings.paused ? 'Pencils down' : st.settings.share ? 'Writing with you' : st.settings.follow ? 'Following you' : 'In class') : 'Offline';
      main.append(dot, el('span', { class: 'st-name' }, st.name), el('span', { class: 'st-state' }, state));
      main.addEventListener('click', () => {
        if (!st.admitted) return;
        if (selected === st.sid) { selectStudent(null); return; }      // tap the name again to fold the controls away
        selectStudent(st.sid);
        findStudent(st);
      });
      main.setAttribute('aria-expanded', String(st.sid === selected));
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
    $('#ctl').style.setProperty('--st', st.color);
    for (const b of $$('#ctl-tools button')) b.setAttribute('aria-pressed', String(b.dataset.tool === s.tool.type));
    for (const b of $$('#ctl-colors .swatch')) b.setAttribute('aria-pressed', String(b.dataset.color === s.tool.color));
    for (const b of $$('#ctl-sizes button')) b.setAttribute('aria-pressed', String(+b.dataset.size === s.tool.size));
    $('#ctl-follow').checked = !!s.follow;
    $('#ctl-share').checked = !!s.share;
    $('#ctl-share-name').textContent = st.name;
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
    xf(list, k, ox, oy, dx, dy) { send({ t: 'sxf', ids: list.map(s => s.id), k, ox, oy, dx, dy }); },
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
        overlay(`Waiting for ${TEACHER} to let you in…`, `${TEACHER} hasn't opened today's board yet. You'll join as soon as it opens.`);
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
      c.send({ t: 'hello', sid: role.sid, name: student.name, sw: W, sh: H, ui: myUi(), tz: myTz() });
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
    overlay(title, text, ['Back to the start', () => { location.href = location.pathname; }], false);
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
        strokes.clear(); lasers.clear(); images.clear(); imgEls.clear(); srcKeys.clear(); undoStack.length = 0; redoStack.length = 0;
        for (const id of [...widgets.keys()]) removeWidget(id);
        imgsChanged();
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
      case 'repts': { const s = strokes.get(m.id); if (s) setPts(s, numArr(m.p), m.ws ? numArr(m.ws) : null); break; }
      case 'move': moveStrokes((m.ids || []).map(id => strokes.get(id)).filter(Boolean), num(m.dx), num(m.dy)); break;
      case 'xf': { const x = cleanXf(m); xfStrokes((m.ids || []).map(id => strokes.get(id)).filter(Boolean), x.k, x.ox, x.oy, x.dx, x.dy); break; }
      case 'cursor': student.cursor = m.off ? null : [num(m.x), num(m.y)]; student.cursorT = now(); break;
      case 'remove':
        for (const id of m.ids || []) {
          strokes.delete(id);
          if (act && act.kind === 'draw' && act.s.id === id) act = { kind: 'none' };
        }
        break;
      case 'settings': applySettings(m.settings); break;
      case 'img': { const im = mkImage(m.img); if (im) { images.set(im.id, im); imgsChanged(); } break; }
      case 'imgset': {
        const im = images.get(m.id);
        if (im) {
          im.x = num(m.x); im.y = num(m.y); im.w = clamp(num(m.w, im.w), 2, 1e5); im.h = clamp(num(m.h, im.h), 2, 1e5);
          im.cur = clamp(Math.round(num(m.cur, im.cur)), 0, im.srcs.length - 1);
          im.view = cleanView(m.view);
          imgsChanged();
        }
        break;
      }
      case 'wg': if (m.w && typeof m.w === 'object') addWidget(m.w, true); scheduleReport(); break;
      case 'wgdel': removeWidget(cleanKey(m.id)); break;
      case 'imgdel': for (const id of m.ids || []) { images.delete(id); dropEls(id); } imgsChanged(); break;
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
    const wasPaused = locks.paused, wasFollow = locks.follow, wasShare = locks.share;
    locks.follow = !!s.follow;
    locks.share = !!s.share;
    if (locks.follow !== wasFollow) toast(locks.follow ? `Following ${TEACHER}'s view.` : 'You can move around the board again.', 2500);
    if (locks.share && !wasShare) toast(`${TEACHER} is writing with you. You can erase what ${TEACHER} writes now.`, 5000);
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
      if (student.connected) send({ t: 'view', x: cam.x, y: cam.y, w: W / cam.z, h: H / cam.z, sw: W, sh: H, ui: myUi() });
    }, Math.max(0, 100 - (Date.now() - reportT)));
  }

  // The classroom's own buttons and bars that sit on top of this board, as [x, y, w, h] in board-screen pixels,
  // so the teacher can see them as outlines. (In the frame on a computer, nothing sits on the board.)
  function myUi() {
    const out = [];
    for (const e of [...$$('.topbar > *'), $('#toolbar'), $('#minimap'), $('#banner'), ...$$('.widget')]) {
      if (!e || e.hidden) continue;
      const r = e.getBoundingClientRect();
      const x0 = Math.max(r.left - cvL, 0), y0 = Math.max(r.top - cvT, 0), x1 = Math.min(r.right - cvL, W), y1 = Math.min(r.bottom - cvT, H);
      if (x1 - x0 >= 2 && y1 - y0 >= 2) out.push([Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)]);
    }
    return out;
  }
  function myTz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } }

  async function wakeLock() {
    try { if ('wakeLock' in navigator && document.visibilityState === 'visible') await navigator.wakeLock.request('screen'); } catch { /* optional */ }
  }

  // =====================================================================
  // ENTRY: which screen to show
  // =====================================================================
  // The board itself, the same on both pages (parts marked host-only show for the teacher alone).
  const BOARD_HTML = `    <canvas id="board" aria-label="Shared whiteboard"></canvas>
    <canvas id="minimap" class="minimap" aria-label="Map of the page. Tap to go there."></canvas>

    <header class="topbar">
      <button id="back-btn" type="button" class="chip back-btn host-only" title="Save and go back to your classrooms">← Classrooms</button>
      <div class="tb-brand"><img src="Logo%20and%20Color%20Pallet/Logo-shape.png" alt="" width="400" height="437"><span>Classroom</span></div>
      <span id="canvas-name" class="canvas-name host-only"></span>
      <span id="status" class="status" data-state="wait"><span class="dot"></span><span id="status-text">Connecting…</span></span>
      <div id="pager" class="pager">
        <button id="page-prev" type="button" class="host-only" aria-label="Previous page" title="Previous page (Page Up)">‹</button>
        <span id="page-label">Page 1</span>
        <button id="page-next" type="button" class="host-only" aria-label="Next page" title="Next page (Page Down)">›</button>
        <button id="page-add" type="button" class="host-only" aria-label="Add a page" title="Add a new page">+</button>
      </div>
      <div class="tb-right">
        <div class="zoom" id="zoom-ctl">
          <button id="zoom-out" type="button" aria-label="Zoom out">−</button>
          <button id="zoom-reset" type="button" title="Back to 100%">100%</button>
          <button id="zoom-in" type="button" aria-label="Zoom in">+</button>
        </div>
        <button id="fs-btn" class="icon-chip" type="button" aria-label="Full screen" title="Full screen"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
        <button id="panel-btn" class="chip host-only" type="button" aria-expanded="false" aria-controls="panel">Students <span id="student-count" class="count">0</span></button>
      </div>
    </header>

    <div id="banner" class="banner" role="status" hidden></div>
    <div id="sel-bar" class="sel-bar" role="toolbar" aria-label="Selected writing" hidden>
      <button id="sel-copy" type="button" title="Copy (Ctrl+C)">Copy</button>
      <button id="sel-dup" type="button" title="Duplicate (Ctrl+D)">Duplicate</button>
      <button id="sel-del" type="button" class="sel-del" title="Delete">Delete</button>
    </div>
    <div id="pic-bar" class="pic-bar host-only" role="toolbar" aria-label="Picture" hidden>
      <span id="pic-pages" class="pic-group"><button id="pic-prev" type="button" aria-label="Previous page of this picture" title="Previous page">‹</button><span id="pic-page" class="pic-page"></span><button id="pic-next" type="button" aria-label="Next page of this picture" title="Next page">›</button></span>
      <button id="pic-choose" type="button" title="Choose which pages of the PDF are in this picture" hidden>Pages…</button>
      <button id="pic-toc" type="button" aria-haspopup="true" aria-expanded="false" title="Jump to a chapter" hidden>Chapters ▾</button>
      <button id="pic-crop" type="button" aria-pressed="false" title="Choose which part of the page shows">Crop</button>
      <span id="pic-zoom" class="pic-group" hidden><button id="pic-zout" type="button" aria-label="Zoom out inside the picture" title="Zoom out">−</button><button id="pic-zin" type="button" aria-label="Zoom in inside the picture" title="Zoom in">+</button></span>
      <button id="pic-out" type="button" title="Take this page out into a picture of its own">Take page out</button>
      <button id="pic-copy" type="button" title="Copy the picture and the writing on it (Ctrl+C)">Copy</button>
      <button id="pic-dup" type="button" title="Duplicate (Ctrl+D)">Duplicate</button>
      <button id="pic-del" type="button" class="pic-del">Delete</button>
    </div>

    <dialog id="pp" class="pp" aria-labelledby="pp-name">
      <div class="pp-head">
        <div class="pp-title"><h2 id="pp-name"></h2><p id="pp-meta"></p></div>
        <button id="pp-x" type="button" class="x" aria-label="Cancel">×</button>
      </div>
      <div class="pp-main">
        <section class="pp-view" aria-label="Pages">
          <div class="pp-nav">
            <button id="pp-prev" type="button" class="chip" aria-label="Previous page">‹</button>
            <label>Page <input id="pp-at" inputmode="numeric" autocomplete="off" aria-label="Page to show"> of <span id="pp-n"></span></label>
            <button id="pp-next" type="button" class="chip" aria-label="Next page">›</button>
            <button id="pp-take" type="button" class="chip pp-take"></button>
          </div>
          <div id="pp-big" class="pp-big"><canvas id="pp-canvas"></canvas></div>
          <div id="pp-strip" class="pp-strip" aria-label="All pages"></div>
        </section>
        <aside class="pp-side" aria-label="Chapters">
          <p class="pop-title">Chapters</p>
          <div id="pp-toc" class="pp-toc"></div>
        </aside>
      </div>
      <div class="pp-foot">
        <label for="pp-pages">Pages to add</label>
        <input id="pp-pages" autocomplete="off" spellcheck="false" placeholder="e.g. 1-5, 9, 12-14">
        <span id="pp-count" class="pp-count" aria-live="polite"></span>
        <button id="pp-all" type="button" class="chip">Whole PDF</button>
        <span class="pp-gap"></span>
        <button id="pp-cancel" type="button" class="chip">Cancel</button>
        <button id="pp-ok" type="button" class="btn pp-ok">Add to canvas</button>
      </div>
    </dialog>

    <div id="toc-pop" class="pop toc-pop host-only" role="dialog" aria-label="Chapters" hidden>
      <p class="pop-title">Chapters</p>
      <div id="toc-list" class="toc-list"></div>
    </div>

    <nav id="toolbar" class="toolbar" aria-label="Drawing tools">
      <button id="tb-grip" type="button" class="tb-grip" aria-label="Move the toolbar" title="Drag to move the toolbar. Double-tap to put it back."><svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg></button>
      <div id="tool-buttons" class="tb-tools">
        <button type="button" data-tool="pen" aria-label="Pen" title="Pen (P)"><svg viewBox="0 0 24 24"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19z"/><path d="M14.5 6.5l3 3"/></svg></button>
        <button type="button" data-tool="hl" aria-label="Highlighter" title="Highlighter (H)"><svg viewBox="0 0 24 24"><path d="M9 14l-4 4v2h5l2-2"/><path d="M9 14l3 3 8-8-3-3z"/><path d="M4 22h16" opacity=".5"/></svg></button>
        <button type="button" data-tool="eraser" aria-label="Eraser" title="Eraser (E)"><svg viewBox="0 0 24 24"><path d="M8 20h12"/><path d="M4.5 15.5l9-9a2 2 0 012.8 0l2.2 2.2a2 2 0 010 2.8L11 19H8z"/><path d="M9.5 10.5l5 5"/></svg></button>
        <button type="button" data-tool="laser" aria-label="Laser pointer" title="Laser pointer (L)"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg></button>
        <button type="button" data-tool="select" aria-label="Select and move" title="Select and move (S): draw a loop around writing, then drag it"><svg viewBox="0 0 24 24"><path d="M5 3.5l12.5 8-5.2 1.4 3 5.6-2.3 1.2-3-5.6L6 17.6z"/></svg></button>
        <button type="button" data-tool="hand" aria-label="Move the board" title="Move the board (V, or hold Space)"><svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/></svg></button>
      </div>
      <button id="style-btn" type="button" class="tb-style" aria-haspopup="true" aria-expanded="false" aria-controls="style-pop" aria-label="Colour and thickness" title="Colour and thickness"><span class="style-dot"></span></button>
      <span id="locked-note" class="locked-note" hidden><span class="style-dot"></span><span id="locked-text"></span></span>
      <button id="tools-btn" type="button" class="host-only" aria-label="Toolbox: timer, stopwatch, clock" title="Toolbox: timer, stopwatch, clock" aria-haspopup="true" aria-expanded="false" aria-controls="tools-pop"><svg viewBox="0 0 24 24"><path d="M3.5 9.5h17v9a1.5 1.5 0 01-1.5 1.5H5a1.5 1.5 0 01-1.5-1.5z"/><path d="M9 9.5V7a1.5 1.5 0 011.5-1.5h3A1.5 1.5 0 0115 7v2.5"/><path d="M3.5 13.5h17M10.5 13.5v2h3v-2"/></svg></button>
      <span class="tb-sep" aria-hidden="true"></span>
      <button id="undo-btn" type="button" aria-label="Undo" title="Undo (Ctrl+Z)"><svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/></svg></button>
      <button id="redo-btn" type="button" aria-label="Redo" title="Redo (Ctrl+Y)"><svg viewBox="0 0 24 24"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/></svg></button>
      <button id="more-btn" type="button" aria-label="More options" title="More options" aria-haspopup="true" aria-expanded="false" aria-controls="more-pop"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg></button>
    </nav>

    <div id="style-pop" class="pop" hidden>
      <div id="swatches" class="swatches" aria-label="Colour"></div>
      <div id="sizes" class="sizes" aria-label="Thickness"></div>
    </div>

    <div id="tools-pop" class="pop menu host-only" hidden>
      <div class="pop-title">Toolbox</div>
      <button type="button" data-widget="timer">Timer <span class="menu-note">counts down</span></button>
      <button type="button" data-widget="watch">Stopwatch</button>
      <button type="button" data-widget="clock">Clock <span class="menu-note">everyone's time</span></button>
    </div>

    <div id="more-pop" class="pop menu" hidden>
      <button id="paste-btn" type="button" hidden>Paste <span class="menu-note">Ctrl+V</span></button>
      <button id="paper-btn" type="button" class="host-only" aria-haspopup="true" aria-expanded="false" aria-controls="paper-pop">Paper <span id="paper-name" class="menu-note"></span></button>
      <button id="insert-btn" type="button" class="host-only">Insert a picture or PDF…</button>
      <button id="rm-btn" type="button" class="host-only" role="menuitemcheckbox" aria-checked="false">reMarkable pen <span id="rm-status" class="menu-note"></span></button>
      <button id="rm-rotate" type="button" class="host-only sub" hidden>Rotate the reMarkable page</button>
      <button id="pdf-btn" type="button">Save all pages as a PDF</button>
      <button id="save-btn" type="button">Save this page as a picture</button>
      <button id="clear-mine-btn" type="button">Clear my writing</button>
      <button id="clear-btn" type="button" class="host-only danger">Clear all writing on this page</button>
    </div>

    <div id="paper-pop" class="pop paper-pop host-only" hidden>
      <div class="pop-title">Paper for this page</div>
      <div id="papers" class="papers"></div>
      <label class="toggle"><input type="checkbox" id="paper-all"> Use it on every page</label>
    </div>

    <aside id="panel" class="panel host-only" aria-label="Students" hidden>
      <div class="panel-head">
        <h2>Students</h2>
        <button id="panel-close" type="button" class="x" aria-label="Hide the students panel">×</button>
      </div>
      <div class="invite-box">
        <p>Room <strong id="room-code"></strong>. Send this link to your student:</p>
        <div class="invite-row">
          <input id="invite-link" readonly aria-label="Invite link">
          <button id="copy-btn" type="button" class="chip">Copy</button>
        </div>
      </div>
      <ul id="roster" class="roster"></ul>
      <p id="roster-empty" class="muted">No students yet.</p>
      <button id="bring-all" type="button" class="wide">Bring everyone to my view</button>
      <button id="follow-all" type="button" class="wide follow-all">Lock everyone to my view</button>

      <section id="ctl" class="ctl" hidden>
        <h3 id="ctl-title" class="ctl-head"></h3>
        <div class="ctl-card">
          <div class="ctl-label">Tool</div>
          <div id="ctl-tools" class="seg"></div>
          <div class="ctl-label">Colour</div>
          <div id="ctl-colors" class="swatches small"></div>
          <div class="ctl-label">Thickness</div>
          <div id="ctl-sizes" class="seg"></div>
        </div>
        <div class="ctl-card">
          <div class="ctl-label">Together</div>
          <div class="ctl-actions one"><button id="ctl-jump" type="button">Jump to their view</button></div>
          <label class="toggle"><input type="checkbox" id="ctl-follow"> Follow me (lock their view to mine)</label>
          <label class="toggle"><input type="checkbox" id="ctl-share"> Write with <span id="ctl-share-name"></span></label>
          <p class="muted toggle-note">What you write becomes theirs, so they can erase it, and you can only erase their writing. One student at a time.</p>
        </div>
        <div class="ctl-card">
          <div class="ctl-label">Limits</div>
          <label class="toggle"><input type="checkbox" id="ctl-locktools"> Lock their tools</label>
          <label class="toggle"><input type="checkbox" id="ctl-lockview"> Lock their view (only you move it)</label>
          <label class="toggle"><input type="checkbox" id="ctl-paused"> Pencils down (pause their pen)</label>
        </div>
        <div class="ctl-card">
          <div class="ctl-label">Actions</div>
          <div class="ctl-actions">
            <button id="ctl-bring" type="button">Bring to my view</button>
            <button id="ctl-clear" type="button">Clear their writing on this page</button>
            <button id="ctl-remove" type="button" class="danger">Remove from class</button>
          </div>
        </div>
        <p class="muted small-print">Drag a student's name tab to move their view. Drag a corner to zoom them in or out.</p>
      </section>
    </aside>

    <div id="widgets" class="widgets"></div>

    <div id="overlay" class="overlay" hidden>
      <div class="overlay-card" role="alertdialog" aria-labelledby="ov-title" aria-describedby="ov-text">
        <div class="spinner" id="ov-spin" aria-hidden="true"></div>
        <h2 id="ov-title"></h2>
        <p id="ov-text"></p>
        <button id="ov-btn" type="button" class="btn" hidden></button>
      </div>
    </div>
    <input id="insert-file" type="file" accept="image/*,application/pdf,.pdf" multiple hidden>
    <div id="rm-cursor" class="rm-cursor" hidden></div>
    <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
  `;
  const studentLink = code => new URL(`classroom.html?room=${code}`, location.href).href;

  // A student who opened the page without a classroom link.
  function showNoRoom() {
    $('#landing').hidden = false;
    $('#land-form').addEventListener('submit', e => {
      e.preventDefault();
      const code = cleanCode($('#land-code').value);
      if (code) location.href = `?room=${code}`;
    });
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
    // Coming back after a reload: skip straight in.
    if (sessionStorage.getItem('rtn-class-joined') === room && cleanName(name.value)) go();
  }

  if (TEACH_PAGE) {
    window.RTNBoard = {
      build: BUILD,
      srcKey, studentLink, randCode, cleanCode,
      host(opts) { net = hostNet; startHost(opts); },
      // Add pictures or PDFs to the board: where they were dropped (screen position), or in view.
      insert(files, clientX, clientY, opts = {}) { insertFiles(files, clientX == null ? null : toWorld(clientX - cvL, clientY - cvT), false, typeof opts === 'boolean' ? { stack: opts } : opts); },
      // A panel opened or closed: the board's free area changed.
      layout() { rmFit(); syncFollowers(); dirty = true; },
      pdfCover,
    };
  } else if (!room) showNoRoom();
  else { net = studentNet; showJoin(); }
})();

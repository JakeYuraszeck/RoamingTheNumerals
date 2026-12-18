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
  const BUILD = '49';
  const pageBuild = document.querySelector('meta[name="rtn-build"]');
  if (!pageBuild || pageBuild.content !== BUILD) {
    const u = new URL(location.href);
    if (u.searchParams.get('fresh') !== BUILD) { u.searchParams.set('fresh', BUILD); location.replace(u.href); return; }
  }

  // The teacher's background log (debug-log.js, on the teaching page only): what the board does, with the time.
  const LOG = (k, m) => { try { if (role.host && window.RTNLog) window.RTNLog.add(k, m); } catch { /* fine */ } };

  // ---------- settings ----------
  const TEACHER = 'Jake';
  const PREFIX = 'rtn-classroom-v1-';            // keeps our room ids apart from others on the public PeerJS server
  const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const COLORS = [
    ['#1d1b2e', 'Black'], ['#313b88', 'Blue'], ['#d62839', 'Red'], ['#2a9d55', 'Green'],
    ['#cd6e14', 'Orange'], ['#8b2fc0', 'Purple'], ['#f5c400', 'Yellow'],
  ];
  const PICKABLE = c => (c === '#c2185b' || c === '#7b3fb5' ? '#8b2fc0' : c);   // a pen color picked before pink became purple
  const COLOR_SET = new Set(COLORS.map(c => c[0]).concat('#f08c00', '#c2185b', '#7b3fb5'));   // and the old orange, pink and purple, for writing from before
  const SIZES = { pen: [2, 4, 8], hl: [14, 24, 36] };   // line thickness on the board, the same at every zoom
  const SIZE_NAMES = ['Thin', 'Medium', 'Thick'];
  const BOX_COLORS = ['#c2185b', '#2a9d55', '#cd6e14', '#7b3fb5', '#0089b8', '#d62839'];
  const TOOL_NAMES = { pen: 'pen', hl: 'highlighter', eraser: 'eraser', laser: 'laser pointer', select: 'select tool', win: 'window tool', hand: 'move tool', text: 'text tool', snip: 'snip tool', skill: 'skill check', cover: 'hide tool', card: 'card tool' };
  const STUDENT_TOOLS = ['pen', 'hl', 'eraser', 'laser', 'select', 'hand'];   // (no window tool: a student's tools work widgets)
  const STUDENT_TOOL_NAMES = { pen: 'Pen', hl: 'Highlight', eraser: 'Eraser', laser: 'Laser', select: 'Select', hand: 'Move' };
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
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    for (const k of kids) if (k != null) e.append(k instanceof Node ? k : String(k));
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
  let hostOpts = null;
  let solo = false;                // a lesson canvas: no students, no connection           // { room, title, data, save(state), upload(file), back() } from the teacher page

  // ---------- board state (shared by teacher and student) ----------
  const role = { host: false, sid: 'T', preview: false };
  const strokes = new Map();       // id -> stroke, in drawing order
  const lasers = new Map();        // key -> { color, pts: [[x, y, time]] }
  const cam = { x: 0, y: 0, z: 1 };   // world point at the top-left of the screen, and zoom
  // The pen and the highlighter each keep their own color and thickness (text and shapes use the pen's).
  const inks = { pen: { color: COLORS[0][0], size: 1 }, hl: { color: '#f5c400', size: 1 } };
  const inkFor = t => inks[t === 'hl' ? 'hl' : 'pen'];
  const me = { tool: 'pen' };
  Object.defineProperties(me, {
    color: { get: () => inkFor(me.tool).color, set: v => { inkFor(me.tool).color = v; }, enumerable: true },
    size: { get: () => inkFor(me.tool).size, set: v => { inkFor(me.tool).size = v; }, enumerable: true },
  });
  // The reMarkable pen keeps its own tool, color and thickness, apart from the mouse's. A tap with the pen on the
  // toolbar changes the pen's; a click with the mouse changes the mouse's.
  const rmT = { tool: 'pen', shape: 'axes' };
  // The pen writes with the same colors and thicknesses as the mouse.
  Object.defineProperties(rmT, { color: { get: () => inkFor(rmT.tool).color, set: v => { inkFor(rmT.tool).color = v; } }, size: { get: () => inkFor(rmT.tool).size, set: v => { inkFor(rmT.tool).size = v; } } });
  let fromPen = false;
  const tgt = () => (fromPen && role.host ? rmT : me);
  const locks = { tools: false, view: false, paused: false, follow: false };   // set by the teacher, students only
  const undoStack = [], redoStack = [];
  const page = { cur: 0, count: 1, paper: [], lys: [] };   // the teacher turns the pages and picks their paper and layers; everyone sees the same
  const MAX_PAGES = 99;
  const onPage = s => s.pg === page.cur;
  const shown = s => s.pg === page.cur && !s.hid;     // on this page, and not on a picture page that is put away
  const paperOf = pg => (PAPER[page.paper[pg]] ? page.paper[pg] : DEFAULT_PAPER);
  const onSheet = (x, y) => x >= 0 && y >= 0 && x <= PAGE_W && y <= PAGE_H;
  const cleanPaper = a => (Array.isArray(a) ? a.slice(0, MAX_PAGES).map(k => (PAPER[k] ? k : DEFAULT_PAPER)) : []);
  // Layers: each page has a stack of them (layer 0 at the bottom). Writing, shapes, pictures and web windows each sit
  // on one. The teacher works on one layer at a time; students always write on the first.
  const MAX_LAYERS = 12;
  const cleanLy = v => clamp(Math.round(num(v)), 0, MAX_LAYERS - 1);
  const cleanLys = a => (Array.isArray(a) ? a.slice(0, MAX_PAGES).map(v => clamp(Math.round(num(v, 1)) || 1, 1, MAX_LAYERS)) : []);
  const lyCount = (pg = page.cur) => clamp(Math.round(num(page.lys[pg], 1)) || 1, 1, MAX_LAYERS);
  let lyCur = 0;
  function curLayer() { return role.host && !shareSid ? Math.min(lyCur, lyCount() - 1) : 0; }
  // Writing on a picture sits on the picture's layer.
  function lyOf(o) {
    if (o.n && o.im) { const im = images.get(o.im); if (im) return Math.min(im.ly || 0, lyCount(o.pg) - 1); }
    return Math.min(o.ly || 0, lyCount(o.pg) - 1);
  }
  // The tools reach only what is on the card (or the board) where they start (lvCur), and only the teacher's own
  // tools keep to one layer.
  let lvCur = '';
  const onLayer = o => lvOf(o) === lvCur && (!(role.host && !shareSid) || lyOf(o) === curLayer());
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
  const canChooseTools = () => role.host || !locks.tools || awayOn();
  // The teacher closed the board but the student is still on it: they can keep working on their own. What they do is
  // kept in their browser and offered to the teacher when that same board opens again.
  const awayOn = () => !role.host && student.away && student.seen && !student.connected;
  const awayIds = new Set();
  // While the teacher writes with a student, the teacher's new writing belongs to that student, and the teacher
  // can erase and move only what that student could.
  let shareSid = null;
  const actor = () => (role.host && shareSid) || role.sid;
  const canErase = s => (role.host && !shareSid) || (s.by === actor() && (!awayOn() || awayIds.has(s.id)));

  // ---------- strokes ----------
  // Writing that starts on a picture belongs to the page of the picture showing there. It is kept in that page's own
  // units (the page is 1000 wide), so it moves, grows and scrolls with the page, and hides while another page shows.
  // Writing that starts on a graph's grid is kept in the graph's own numbers, so it pans and zooms with the grid, and
  // only shows inside the grid (s.g; s.clip). Writing that starts on one of its equations (under the grid, or in their
  // own window) is kept with that line: it scrolls and moves with it, shows only inside the list, and hides while the
  // list is in the teacher's panel (where the teacher still sees it).
  // s.n holds those numbers; s.pts, s.w and s.ws are where they land on the board right now: x = s.ox + n * s.L,
  // y = s.oy + n * s.Ly, widths times s.Lw.
  const cleanKey = v => (typeof v === 'string' ? v.replace(/[^\w:.-]/g, '').slice(0, 60) : '');
  // A box [x, y, w, h] on the board.
  function cleanRect(r) {
    const a = numArr(r).slice(0, 4).map(r2);
    return a.length === 4 && a.every(v => Math.abs(v) <= 1e6) && a[2] > 0 && a[3] > 0 ? a : null;
  }
  // Which card something is on (lv), and, for a copy of something cut off at a card's edge, that edge (kc).
  function lvKc(o) {
    const out = {}, lv = cleanKey(o.lv), kc = cleanRect(o.kc);
    if (lv) out.lv = lv;
    if (kc) out.kc = kc;
    return out;
  }
  function mkStroke(o) {
    const s = {
      id: String(o.id), by: String(o.by), tool: o.tool === 'hl' ? 'hl' : 'pen', pg: clamp(Math.round(num(o.pg, 0)), 0, MAX_PAGES - 1),
      color: COLOR_SET.has(o.color) ? o.color : COLORS[0][0], w: clamp(num(o.w, 2), 0.01, 5000),
      pts: [], bb: [Infinity, Infinity, -Infinity, -Infinity],
    };
    if (o.ly) s.ly = cleanLy(o.ly);
    Object.assign(s, lvKc(o));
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
      const L = s.L, Ly = s.Ly, q = [], qw = n.ws ? [] : null;
      for (let i = 0; i + 1 < p.length; i += 2) {
        q.push(s.ox + p[i] * L, s.oy + p[i + 1] * Ly);
        if (qw) qw.push(n.ws[n.ws.length - p.length / 2 + i / 2] * s.Lw);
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
  // Graph numbers can be tiny or huge: they keep 7 figures rather than 2 places.
  const r7 = v => +(+v).toPrecision(7);
  const nat = (s, x, y) => (s.n ? (s.g ? [r7((x - s.ox) / s.L), r7((y - s.oy) / s.Ly)] : [r2((x - s.ox) / s.L), r2((y - s.oy) / s.Ly)]) : [r2(x), r2(y)]);
  const natW = (s, w) => (s.n ? r2(w / s.Lw) : w);
  const plain = s => {
    if (s.n) {
      const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, on: s.on, ok: s.ok, w: s.n.w, pts: s.n.pts.slice() };
      if (s.n.ws) o.ws = s.n.ws.slice();
      if (s.ly) o.ly = s.ly;
      if (s.lv) o.lv = s.lv;
      if (s.kc) o.kc = s.kc;
      return o;
    }
    const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, w: s.w, pts: s.pts.slice() };
    if (s.ws) o.ws = s.ws.slice();
    if (s.ly) o.ly = s.ly;
    if (s.lv) o.lv = s.lv;
    if (s.kc) o.kc = s.kc;
    return o;
  };
  // The stroke as it sits on the board right now, not tied to any picture (for copying).
  const plainLoose = s => {
    const o = { id: s.id, by: s.by, pg: s.pg, tool: s.tool, color: s.color, w: r2(s.w), pts: s.pts.map(r2) };
    if (s.ws) o.ws = s.ws.map(r2);
    if (s.ly) o.ly = s.ly;
    if (s.lv) o.lv = s.lv;
    if (s.kc) o.kc = s.kc;
    return o;
  };

  // ---------- which picture page a stroke is written on ----------
  const srcKeys = new Map();
  const pageStore = new Map();          // on a student's board: every picture page it has been sent, by name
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
  const gridKey = im => srcKey('wgg:' + im.id);
  const lineKey = (gid, eid) => srcKey('wgl:' + gid + ':' + eid);
  // A graph's lines' keys: key -> the line's id.
  const lineKeys = new Map();
  function listKeys(im) {
    const sig = im.wg.st.ex.map(e => e.id).join();
    let c = lineKeys.get(im.id);
    if (!c || c.sig !== sig) { c = { sig, m: new Map(im.wg.st.ex.map(e => [lineKey(im.id, e.id), e.id])) }; lineKeys.set(im.id, c); }
    return c.m;
  }
  const holdsKey = (im, k) => (im.live || im.wg ? srcKey(pageSrc(im)) === k || (isGraph(im) && (gridKey(im) === k || listKeys(im).has(k))) : im.srcs.some(v => srcKey(v) === k));
  // The picture holding the stroke's page: its own picture, or one the page has moved to (stacked, or taken out).
  function anchorImg(s) {
    const a = images.get(s.on);
    if (a && a.pg === s.pg && holdsKey(a, s.ok)) return a;
    for (const im of images.values()) if (im.pg === s.pg && holdsKey(im, s.ok)) return im;
    return null;
  }
  // How a picture's page, or a graph's grid, lands on the board: { ox, oy, L, Ly, Lw, clip, g }.
  let frames = null;                    // while placing them all: one look at each graph
  function frameOf(im, key) {
    if (isGraph(im) && listKeys(im).has(key)) {
      // One of its lines: where that line's row is now (nowhere while the list isn't on the board, or the line is in
      // a closed folder).
      let lg = frames ? frames.get('L:' + im.id) : undefined;
      if (lg === undefined) { lg = wgBoardList(im); if (frames) frames.set('L:' + im.id, lg); }
      if (!lg) return null;
      const eid = listKeys(im).get(key), i = im.wg.st.ex.findIndex(e => e.id === eid), row = lg.rows.find(r => r.i === i);
      if (!row) return null;
      return { ox: lg.rect[0], oy: row.y, L: lg.k, Ly: lg.k, Lw: lg.k, clip: lg.rect.slice(), g: false };
    }
    if (isGraph(im) && key === gridKey(im)) {
      let f = frames && frames.get(im.id);
      if (!f) {
        const q = WGG().frame(im, wgEd(im), wgO());
        f = { ox: q.ox, oy: q.oy, L: q.Lx, Ly: q.Ly, Lw: im.wg.k, clip: q.clip, g: true };
        if (frames) frames.set(im.id, f);
      }
      return f;
    }
    if (srcKey(pageSrc(im)) !== key) return null;
    const cr = contentRect(im), L = cr.w / 1000;
    return { ox: cr.x, oy: cr.y, L, Ly: L, Lw: L, clip: null, g: false };
  }
  function place(s) {
    const im = anchorImg(s);
    s.pts = []; s.bb = [Infinity, Infinity, -Infinity, -Infinity];
    if (s.ws) s.ws = [];
    const f = im && frameOf(im, s.ok);
    if (!f) { s.hid = true; s.im = null; return; }
    s.hid = false; s.im = im.id; s.ox = f.ox; s.oy = f.oy; s.L = f.L; s.Ly = f.Ly; s.Lw = f.Lw; s.g = f.g; s.clip = f.clip;
    s.w = s.n.w * f.Lw;
    const p = s.n.pts, q = new Array(p.length);
    for (let i = 0; i + 1 < p.length; i += 2) { q[i] = f.ox + p[i] * f.L; q[i + 1] = f.oy + p[i + 1] * f.Ly; }
    addWorld(s, q, s.n.ws ? s.n.ws.map(w => w * f.Lw) : null);
  }
  let anchorsDirty = true;
  function imgsChanged() { anchorsDirty = true; dirty = true; }
  function placed() {
    if (!anchorsDirty) return;
    anchorsDirty = false;
    frames = new Map();
    for (const s of strokes.values()) if (s.n) place(s);
    frames = null;
    wgPanelDirty = true;                 // writing on the equations shows in the panel too
  }
  // A stroke starting at board point (x, y) on this page is written on the picture showing there, if any (or on a
  // graph's grid).
  function anchorFor(x, y) {
    // On a graph's list (under its grid, or its own window): kept with the line there (or the last one, below them).
    const w = window.RTNWidgets && wgAt(x, y), gim = w && !(isEqs(w) && w.wg.sl) && (isEqs(w) ? images.get(w.wg.of) : w);
    if (isGraph(gim)) {
      const G = WGG(), lg = isEqs(w) ? G.eqsGeom(w, gim, wgEd(gim), wgO()).list : G.locOf(gim) === 'dock' ? G.geom(gim, wgEd(gim), wgO()).list : null;
      const R = lg && lg.rect;
      if (R && x >= R[0] && x <= R[0] + R[2] && y >= R[1] && y <= R[1] + R[3] && lg.rows.length) {
        const row = lg.rows.find(r => y >= r.y && y < r.y + r.h) || (y >= lg.rows[lg.rows.length - 1].y ? lg.rows[lg.rows.length - 1] : null);
        if (row) { const key = lineKey(gim.id, gim.wg.st.ex[row.i].id); return { im: gim, key, f: frameOf(gim, key) }; }
      }
    }
    const im = imageAt(x, y);
    if (!im) return null;
    const key = isGraph(im) && WGG().onGrid(im, x, y, wgEd(im), wgO()) ? gridKey(im) : srcKey(pageSrc(im));
    return { im, key, f: frameOf(im, key) };
  }
  // A stroke description in board units, tied to the picture under its first point (if it starts on one).
  function anchorPlain(o) {
    const a = o.pts.length >= 2 && anchorFor(o.pts[0], o.pts[1]);
    if (!a || !a.f) return o;
    const f = a.f, rd = f.g ? r7 : r2;
    const out = { ...o, on: a.im.id, ok: a.key, w: r2(o.w / f.Lw), pts: o.pts.map((v, i) => rd(i % 2 ? (v - f.oy) / f.Ly : (v - f.ox) / f.L)) };
    if (o.ws) out.ws = o.ws.map(w => r2(w / f.Lw));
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
    // Turning a phone sideways (or resizing a window) keeps the same spot in the middle of the teacher's screen.
    // A student's keeps the same spot in the top-left corner.
    if (role.host && oldW && oldH && (oldW !== W || oldH !== H)) {
      cam.x += (oldW - W) / 2 / cam.z;
      cam.y += (oldH - H) / 2 / cam.z;
    }
    dirty = true;
    // The student view's frame takes the new shape of the student's screen after their view has come: fit it again.
    if (role.preview && role.pvView && (oldW !== W || oldH !== H)) applyView(role.pvView);
    onCamChange();
    if ($('#toolbar')) placeToolbar();
  }
  // Students on a computer get the bars in a frame round the board, so nothing sits on top of the writing.
  // Phones and tablets keep the whole screen for the board, with the bars floating over it.
  function setFramed() {
    const fine = role.preview && role.dev ? role.dev.fine : !!(window.matchMedia && matchMedia('(hover: hover) and (pointer: fine)').matches);
    const on = !role.host && fine && innerWidth >= 700 && innerHeight >= 420;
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
    if (wgPanel && wgPanelDirty) drawWgPanel();
    if (!dirty) return;
    dirty = false;
    placed();
    if (wgPanel) wgCurCheck();
    onKraft = kraft();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = onKraft ? KRAFT.desk : '#e9ebf2';
    ctx.fillRect(0, 0, W, H);
    const px = -cam.x * cam.z, py = -cam.y * cam.z, pw = PAGE_W * cam.z, ph = PAGE_H * cam.z;
    ctx.fillStyle = onKraft ? KRAFT.page : '#fff';
    ctx.fillRect(px, py, pw, ph);
    ctx.strokeStyle = onKraft ? KRAFT.edge : '#cfd3e3'; ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(px) - 0.5, Math.round(py) - 0.5, Math.round(pw) + 1, Math.round(ph) + 1);
    ctx.setTransform(dpr * cam.z, 0, 0, dpr * cam.z, -cam.x * cam.z * dpr, -cam.y * cam.z * dpr);
    const vr = [cam.x, cam.y, cam.x + W / cam.z, cam.y + H / cam.z];
    ctx.save();
    clipSheet(ctx);
    drawPaper(ctx, paperOf(page.cur), vr, cam.z);
    drawBoard(ctx, vr, true);
    ctx.restore();
    drawReview(ctx);
    drawPeerSel(ctx);
    drawSelection(ctx);
    selShare();
    drawDraft(ctx);
    drawSnip(ctx);
    drawLasers(ctx, t);
    drawEraserRings(ctx);
    if (role.host) placeRmCursor();
    else drawPointer(ctx, t - student.cursorT < 4000 ? student.cursor : null);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (role.host) { drawRmFrame(); drawBoxes(); drawPtrs(); }
    drawHover();
    drawMinimap(t);
    if (lyOpen) drawLayerCards(t);
    if (skillPend) placeSkillMenu();
    if (cardMenu) placeCardMenu();
    if (role.host) { placeCoverBtns(); placeTTCtl(); }
    if (textEdit) placeText();
    if (fillEdit) placeFill();
    if (wgEdit) placeWgEdit();
    onKraft = false;                     // pictures and PDFs made from the board stay on white paper
  }
  // Dark mode, on the teacher's own screen only: the page is brown paper (like Numberphile's), the ink keeps its
  // colors, so black is still black and "the red one" is the same red the students see.
  const KRAFT = { page: '#cfab7c', desk: '#25221f', edge: '#5d4a33', line: [84, 56, 26] };
  const kraft = () => !!role.host && document.documentElement.dataset.theme === 'dark';
  let onKraft = false;
  addEventListener('rtn-theme', () => { mmT = -1e9; dirty = true; });
  // A paper line's color on the brown paper: the same line, in a darker brown, as strong as it was on white.
  const kraftLines = new Map();
  function kraftLine(col) {
    let v = kraftLines.get(col);
    if (!v) {
      const m = /^#([0-9a-f]{6})$/i.exec(col), n = m ? parseInt(m[1], 16) : 0xa6b4d6;
      const lum = (0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255)) / 255;
      v = `rgba(${KRAFT.line.join(',')},${Math.min(0.75, 0.1 + (1 - lum) * 0.85).toFixed(2)})`;
      kraftLines.set(col, v);
    }
    return v;
  }

  // ---------- mini map (bottom right): the whole page and where you are on it ----------
  let mm = null, mmx = null, mmInk = null, mmT = -1e9, mmTimer = null;
  function setupMinimap() {
    mm = $('#minimap');
    mmx = mm.getContext('2d');
    mmInk = document.createElement('canvas');
    mm.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
    mm.addEventListener('click', () => toggleLayers(true));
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
    if (role.host && lyCount() > 1) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      const label = `Layer ${curLayer() + 1}`;
      c.font = `600 ${11 * dpr}px system-ui, sans-serif`;
      c.fillStyle = 'rgba(49,59,136,.88)';
      c.fillRect(4 * dpr, 4 * dpr, c.measureText(label).width + 10 * dpr, 17 * dpr);
      c.fillStyle = '#fff'; c.textBaseline = 'middle';
      c.fillText(label, 9 * dpr, 12.5 * dpr);
    }
  }
  function drawMapInk(k) {
    const c = mmInk.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = onKraft ? KRAFT.page : '#fff';
    c.fillRect(0, 0, mmInk.width, mmInk.height);
    c.setTransform(k, 0, 0, k, 0, 0);
    c.save();
    clipSheet(c);
    c.globalAlpha = 0.8;
    drawPaper(c, paperOf(page.cur), [0, 0, PAGE_W, PAGE_H], k);
    c.globalAlpha = 1;
    drawBoard(c, null, false, 1.2 / k);
    c.restore();
  }

  // ---------- the layer panel (the teacher's): opens from the mini map ----------
  let lyOpen = false, lyT = -1e9, lyTimer = null, lyBuilt = -1, lyBuiltPg = -1;
  function fillLys() { for (let i = 0; i < page.count; i++) page.lys[i] = lyCount(i); }
  // Everything on layer `from` of page pg goes onto layer `to`, and `from` is gone (the layers above move down one).
  function lyMerge(pg, from, to) {
    const n = lyCount(pg);
    if (from === to || from < 0 || to < 0 || from >= n || to >= n || n < 2) return false;
    const fix = o => {
      if (o.pg !== pg) return;
      let l = Math.min(o.ly || 0, n - 1);
      if (l === from) l = to;
      if (l > from) l--;
      if (l) o.ly = l; else delete o.ly;
    };
    for (const o of strokes.values()) fix(o);
    for (const o of images.values()) fix(o);
    for (const o of shapes.values()) fix(o);
    fillLys();
    page.lys[pg] = n - 1;
    imgsChanged();
    return true;
  }
  function toggleLayers(on = !lyOpen) {
    if (!role.host) return;
    lyOpen = on;
    $('#layers').hidden = !on;
    document.body.classList.toggle('layers-open', on);
    if (!on) { $('#paper-pop').hidden = true; $('#paper-btn').setAttribute('aria-expanded', 'false'); }
    else { buildLayerCards(); updatePaperMenu(); }
    dirty = true;
  }
  function buildLayerCards() {
    const box = $('#ly-list'), n = lyCount();
    lyBuilt = n; lyBuiltPg = page.cur;
    box.textContent = '';
    for (let L = n - 1; L >= 0; L--) {
      const b = el('button', { type: 'button', class: 'ly-card', 'data-ly': String(L), title: `Layer ${L + 1}. Drag it onto another layer to merge them.` });
      const c = el('canvas', { 'aria-hidden': 'true' });
      c.style.aspectRatio = `${PAGE_W} / ${PAGE_H}`;
      b.append(c, el('span', { class: 'ly-name' }, `Layer ${L + 1}`));
      b.addEventListener('pointerdown', e => lyDragStart(e, b, L));
      b.addEventListener('click', () => { if (b.dataset.dragged) return; pickLayer(L); });
      box.append(b);
    }
    $('#ly-add').disabled = n >= MAX_LAYERS;
    lyT = -1e9;
    drawLayerCards(now());
  }
  function drawLayerCards(t) {
    if (!lyOpen) return;
    if (lyBuilt !== lyCount() || lyBuiltPg !== page.cur) { buildLayerCards(); return; }
    const cur = curLayer();
    for (const b of $$('#ly-list .ly-card')) b.setAttribute('aria-pressed', String(+b.dataset.ly === cur));
    // Like the mini map, redraw them at most a few times a second.
    if (t - lyT < 300) { if (!lyTimer) lyTimer = setTimeout(() => { lyTimer = null; dirty = true; }, 320); return; }
    lyT = t;
    for (const b of $$('#ly-list .ly-card')) {
      const c = b.querySelector('canvas'), L = +b.dataset.ly;
      const cw = Math.round(c.clientWidth * dpr), ch = Math.round(c.clientHeight * dpr);
      if (!cw || !ch) continue;
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      const x = c.getContext('2d'), k = cw / PAGE_W;
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.fillStyle = onKraft ? KRAFT.page : '#fff'; x.fillRect(0, 0, cw, ch);
      x.setTransform(k, 0, 0, k, 0, 0);
      x.save();
      clipSheet(x);
      x.globalAlpha = 0.8;
      drawPaper(x, paperOf(page.cur), [0, 0, PAGE_W, PAGE_H], k);
      x.globalAlpha = 1;
      drawBoard(x, null, false, 1.2 / k, L);
      x.restore();
      if (L === cur) { x.lineWidth = 2 * dpr / k; x.strokeStyle = '#313b88'; x.strokeRect(cam.x, cam.y, W / cam.z, H / cam.z); }
    }
  }
  // Drag a layer card onto another to merge them; a click (no drag) picks the layer.
  function lyDragStart(e, b, L) {
    if (e.button) return;
    const sx = e.clientX, sy = e.clientY;
    let moved = false, over = null;
    try { b.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const others = () => $$('#ly-list .ly-card').filter(c => c !== b);
    const mv = ev => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      if (!moved && Math.hypot(dx, dy) < 6) return;
      moved = true;
      b.classList.add('dragging');
      b.style.transform = `translate(${dx}px, ${dy}px)`;
      over = others().find(c => { const r = c.getBoundingClientRect(); return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom; }) || null;
      for (const c of others()) c.classList.toggle('drop', c === over);
    };
    const up = ev => {
      b.removeEventListener('pointermove', mv); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up);
      if (!moved) return;
      b.dataset.dragged = '1';
      setTimeout(() => { delete b.dataset.dragged; }, 400);
      b.classList.remove('dragging'); b.style.transform = '';
      for (const c of others()) c.classList.remove('drop');
      if (over && ev.type === 'pointerup') mergeLayer(L, +over.dataset.ly);
    };
    b.addEventListener('pointermove', mv); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  }
  function pickLayer(L) {
    if (textEdit) closeText();
    if (fillEdit) fillClose();
    lyCur = clamp(L, 0, lyCount() - 1);
    clearSel();
    dirty = true;
  }
  function addLayer() {
    if (!role.host) return;
    const n = lyCount();
    if (n >= MAX_LAYERS) { toast(`A page can have up to ${MAX_LAYERS} layers.`); return; }
    if (textEdit) closeText();
    if (fillEdit) fillClose();
    fillLys();
    page.lys[page.cur] = n + 1;
    lyCur = n;
    clearSel();
    hostBroadcast({ t: 'page', cur: page.cur, count: page.count, paper: page.paper, lys: page.lys });
    save();
    buildLayerCards();
    dirty = true;
  }
  function mergeLayer(from, to) {
    if (!role.host || from === to) return;
    if (textEdit) closeText();
    if (fillEdit) fillClose();
    clearSel();
    if (!lyMerge(page.cur, from, to)) return;
    lyCur = to > from ? to - 1 : to;
    hostBroadcast({ t: 'lymerge', pg: page.cur, from, to });
    save();
    buildLayerCards();
    toast(`Merged layer ${from + 1} into layer ${to + 1}.`, 2500);
  }
  function buildLayers() {
    $('#minimap').setAttribute('aria-label', 'Map of the page. Click it for the layers and paper.');
    $('#ly-close').addEventListener('click', () => toggleLayers(false));
    $('#ly-add').addEventListener('click', addLayer);
    $('#layers').addEventListener('pointerdown', e => e.stopPropagation());
  }
  // A quick sketch of a stroke for the mini map.
  function drawRough(c, s, minW) {
    const p = s.pts, n = p.length / 2;
    if (!n) return;
    const step = Math.max(1, Math.floor(n / 40));
    c.lineCap = c.lineJoin = 'round';
    inkStyle(c, s);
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
      c.strokeStyle = c.fillStyle = onKraft ? kraftLine(g.color) : g.color;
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
  // The board, then each card on it (and the cards on those), then the times-table cards and the covers.
  // minW: draw quick sketches no thinner than this (the mini map).
  // only: draw just that layer (the layer cards).
  function drawBoard(c, v, badges, minW, only = null) {
    const ink = inkOf();
    drawLevel(c, v, minW, only, '', ink, lvBuckets(ink), cardTree());
    if (only === null) drawCardsCovers(c, minW);
  }
  // Highlighter: a light tint of its color, laid on with "darken", so where it crosses itself (or another stroke of
  // the same color) it stays the same color, the way one stroke over itself does. Over white it looks just as before.
  const tints = new Map();
  function hlTint(col, strong) {
    const key = col + (strong ? '+' : '');
    let t = tints.get(key);
    if (!t) {
      const m = /^#([0-9a-f]{6})$/i.exec(col), n = m ? parseInt(m[1], 16) : 0, a = strong ? 0.42 : 0.35;
      const mix = v => Math.round(v * a + 255 * (1 - a));
      t = '#' + [n >> 16, (n >> 8) & 255, n & 255].map(v => mix(v).toString(16).padStart(2, '0')).join('');
      tints.set(key, t);
    }
    return t;
  }
  function inkStyle(c, s) {
    const hl = s.tool === 'hl';
    c.globalAlpha = 1;
    c.globalCompositeOperation = hl ? (onKraft ? 'multiply' : 'darken') : 'source-over';
    c.strokeStyle = c.fillStyle = hl ? hlTint(s.color, onKraft) : s.color;
  }
  function drawStrokes(c, v, list, minW) {
    for (const pass of ['hl', 'pen']) {          // highlighter underneath, ink on top
      for (const s of list) {
        if (s.tool !== pass) continue;
        const p = s.w;
        if (v && (s.bb[2] + p < v[0] || s.bb[0] - p > v[2] || s.bb[3] + p < v[1] || s.bb[1] - p > v[3])) continue;
        // Writing on a graph's grid shows only inside the grid; a copy cut off at a card's edge, only inside that.
        if (s.clip) { c.save(); c.beginPath(); c.rect(...s.clip); c.clip(); }
        if (s.kc) { c.save(); c.beginPath(); c.rect(...s.kc); c.clip(); }
        if (minW) drawRough(c, s, minW); else drawStroke(c, s);
        if (s.kc) c.restore();
        if (s.clip) c.restore();
      }
    }
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }

  function drawStroke(c, s) {
    const p = s.pts, n = p.length / 2;
    if (!n) return;
    inkStyle(c, s);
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
      else if (rm.hover && rmT.tool === 'eraser') rings.push([rm.hover[0], rm.hover[1], r]);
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
    cv.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') { hover = null; dirty = true; wgPoiHover(NaN, NaN); if (!role.host) sendPtr(null); } });
    cv.addEventListener('contextmenu', e => e.preventDefault());
    cv.addEventListener('wheel', onWheel, { passive: false });
    document.addEventListener('gesturestart', e => e.preventDefault());   // stop Safari's page zoom
    addEventListener('keydown', onKey);
    addEventListener('keyup', e => { if (e.key === ' ') { spaceDown = false; updateCursor(); } });
  }

  // Phones and tablets, with or without a stylus (S Pen, Apple Pencil):
  //  - the pen always writes, and while it is near the screen, fingers and palms on their own do nothing;
  //  - with no pen about, one finger writes;
  //  - two fingers move and zoom the board, once they have clearly moved (finger taps do nothing).
  // A contact as big as a palm (where the browser reports its size) cancels any finger gesture it joins.
  // The two inputs that share the tools (see toolDown): the mouse, and the reMarkable pen.
  const MOUSE = { st: me, pen: false, get k() { return 1 / cam.z; } };
  const PEN = { st: rmT, pen: true, get k() { return rmScale(); } };
  const PALM_PX = 44, PEN_GAP = 2500;
  let penT = -1e9, penDown = false;
  const penNear = () => penDown || now() - penT < PEN_GAP;
  const touchPtrs = () => [...ptrs].filter(([, q]) => q.type === 'touch');

  function onDown(e) {
    if (role.preview) return;           // the teacher's student view only looks
    const touch = e.pointerType === 'touch';
    if (e.pointerType === 'pen') { penSeen = true; penDown = true; penT = now(); }
    if (e.pointerType === 'mouse' && e.button > 2) return;
    try { cv.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const palm = touch && Math.max(e.width || 0, e.height || 0) > PALM_PX;
    ptrs.set(e.pointerId, { x: evX(e), y: evY(e), sx: evX(e), sy: evY(e), type: e.pointerType, palm });
    closePops(true);
    if (!touch && act && act.touch) dropTouch();     // the pen (or mouse) wins over whatever a finger or palm started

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
    // The middle or right button, or the space bar, always moves the board.
    if (e.button === 1 || e.button === 2 || spaceDown) {
      act = viewLocked() ? { kind: 'none', pid: e.pointerId, inp: MOUSE } : { kind: 'pan', pid: e.pointerId, inp: MOUSE, sx: p.x, sy: p.y, cx: cam.x, cy: cam.y };
      updateCursor();
      return;
    }
    if (!role.host && me.tool !== 'hand') {
      if (!student.connected && !awayOn()) { act = { kind: 'none' }; return; }
      if (student.connected && locks.paused) { toast(`${TEACHER} has paused your pen for a moment.`); act = { kind: 'none' }; return; }
    }
    if (me.tool === 'text' && role.host) e.preventDefault();
    const [x, y] = toWorld(p.x, p.y);
    act = toolDown(MOUSE, x, y, p, { pid: e.pointerId, free: e.altKey, shift: e.shiftKey });
    if (touch) act.touch = true;
    // A student's tap on a fill-in box opens it for typing, whatever their tool (the pen's tap is seen when it lifts).
    if (!role.host && act.kind !== 'draw' && shapes.size) { const fb = fillAt(x, y); if (fb) act.fillTap = { id: fb.id, sx: p.x, sy: p.y }; }
    updateCursor();
    dirty = true;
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

  function onMove(e) {
    const q = ptrs.get(e.pointerId);
    if (q) { q.x = evX(e); q.y = evY(e); }
    if (e.pointerType === 'pen') penT = now();
    if (e.pointerType !== 'touch') {
      hover = { x: evX(e), y: evY(e) };
      if (me.tool === 'eraser' || me.tool === 'laser') dirty = true;
      if (!role.host) sendPtr(hover);
    }
    if (draft && draft.st !== rmT && e.pointerType !== 'touch') { const [x, y] = toWorld(evX(e), evY(e)); draft.hover = snapPt(x, y, e.altKey); dirty = true; }
    if (!act) {
      if (e.pointerType !== 'touch') { lvCur = lvAt(...toWorld(hover.x, hover.y)); wgPoiHover(...toWorld(hover.x, hover.y)); updateCursor(role.host ? hitBox(hover) : null); }
      return;
    }
    if (act.kind === 'pinch') { movePinch(); return; }
    if (e.pointerId !== act.pid) return;
    if (act.fillTap && Math.hypot(evX(e) - act.fillTap.sx, evY(e) - act.fillTap.sy) > 6) act.fillTap = null;
    // Writing takes every point the mouse or pen passed through since the last move, not only the last one.
    let list = act.kind === 'draw' && e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (!list.length) list = [e];
    for (const ev of list) {
      const sp = { x: evX(ev), y: evY(ev) }, [x, y] = toWorld(sp.x, sp.y);
      toolMove(act, x, y, sp, { free: e.altKey });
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
  }

  function onWheel(e) {
    e.preventDefault();
    const mouseWheel = e.deltaMode === 1 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40);
    if (role.host && imgCrop && wheelPicture(e, mouseWheel)) return;
    if (!(e.ctrlKey || e.metaKey) && wgListWheel(e)) return;      // a list of equations too long for its place
    if (wgUse(...toWorld(evX(e), evY(e))) && wgWheel(e, mouseWheel)) return;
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
    if (draft && e.key === 'Enter') { e.preventDefault(); finishPoly(); return; }
    if (draft && e.key === 'Backspace') { e.preventDefault(); draft.pts.splice(-2); if (!draft.pts.length) draft = null; dirty = true; return; }
    if (e.key === 'Escape') {
      if (skillPend) { skillDrop(); return; }
      // A loop, box or shape still being dragged out stops, and nothing is selected.
      if (act && ['lasso', 'snip', 'mkshape'].includes(act.kind)) { act = { kind: 'none', pid: act.pid }; dirty = true; updateCursor(); return; }
      if (rm.act && ['lasso', 'snip', 'mkshape'].includes(rm.act.kind)) { rm.act = { kind: 'none' }; dirty = true; return; }
      if (draft) { draft = null; dirty = true; return; }
      closePops(); clearSel(); return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && (sel.ids.size || imgSel || shSel)) { e.preventDefault(); deleteSel(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const t = { p: 'pen', h: 'hl', e: 'eraser', l: 'laser', s: 'select', w: 'win', v: 'hand' }[e.key.toLowerCase()];
    if (t && (t !== 'win' || role.host)) setTool(t);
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
      return;
    }
    const z = clamp(act.z0 * d / act.d0, MIN_Z, MAX_Z);
    setCam(act.wx - mx / z, act.wy - my / z, z);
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

  function eraseWorld(x, y, rad, a) {
    const prev = a.last || [x, y];
    a.last = [x, y];
    const hit = [];
    placed();
    for (const s of strokes.values()) {
      if (!canErase(s) || !shown(s) || !onLayer(s)) continue;
      if (s.n) {
        // Writing on a picture can only be rubbed out where it shows (inside the picture; writing on a graph's
        // equations, inside their list, which can hang under the graph or be a window of its own).
        const im = images.get(s.im), box = s.clip || (im && [im.x, im.y, im.w, im.h]);
        if (box && !(inBox(x, y, box, rad) || inBox(prev[0], prev[1], box, rad))) continue;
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
    // Writing on a graph that's off the grid can't be seen, so it isn't erased.
    if (s.clip && (b[0] < s.clip[0] - pad || b[0] > s.clip[0] + s.clip[2] + pad || b[1] < s.clip[1] - pad || b[1] > s.clip[1] + s.clip[3] + pad)) return false;
    for (let i = 0; i + 1 < p.length; i += 2) {
      if (segDist(p[i], p[i + 1], a[0], a[1], b[0], b[1]) <= pad) return true;
      if (i + 3 < p.length && segDist(b[0], b[1], p[i], p[i + 1], p[i + 2], p[i + 3]) <= pad) return true;
    }
    return false;
  }

  // A student's mouse, for the teacher to see (only while the teacher has that switched on). At most 20 times a second.
  let ptrTimer = null;
  function sendPtr(p) {
    if (!student.ptrs || !student.connected) return;
    if (!p) { clearTimeout(ptrTimer); ptrTimer = null; if (student.ptrOn) { student.ptrOn = false; send({ t: 'ptr', off: 1 }); } return; }
    const go = () => {
      ptrTimer = null; student.ptrT = Date.now();
      if (!hover) return;
      const [x, y] = toWorld(hover.x, hover.y);
      student.ptrOn = true;
      send({ t: 'ptr', x: r2(x), y: r2(y), pg: page.cur });
    };
    if (Date.now() - student.ptrT >= 50) go(); else if (!ptrTimer) ptrTimer = setTimeout(go, 50 - (Date.now() - student.ptrT));
  }
  // The teacher's view of each student's mouse: an arrow in their color, with their name.
  function drawPtrs() {
    if (!showPtrs) return;
    const t = now();
    for (const st of students.values()) {
      if (!st.ptr || !st.online || st.ptr[2] !== page.cur || t - st.ptrT > 8000) continue;
      const x = (st.ptr[0] - cam.x) * cam.z, y = (st.ptr[1] - cam.y) * cam.z;
      if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue;
      ctx.save();
      ctx.translate(Math.round(x), Math.round(y));
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(0, 17); ctx.lineTo(4.5, 13); ctx.lineTo(8, 20.5); ctx.lineTo(10.5, 19.3); ctx.lineTo(7.2, 12); ctx.lineTo(12.5, 12); ctx.closePath();
      ctx.fillStyle = st.color; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.font = '600 12px system-ui, -apple-system, "Segoe UI", Arial, sans-serif';
      const tw = ctx.measureText(st.name).width + 12;
      ctx.fillStyle = st.color;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(12, 18, tw, 19, 9); else ctx.rect(12, 18, tw, 19);
      ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
      ctx.fillText(st.name, 18, 28);
      ctx.restore();
    }
  }
  function myLaserColor() { return role.host ? '#ff2d55' : student.color || '#ff2d55'; }
  function laserWorld(x, y, a) {
    pushLaser(role.sid + ':' + a.key, x, y, myLaserColor());
    a.out.push(r2(x), r2(y));
  }

  // ---------- select and move ----------
  // Draw a loop around writing to select it, then drag inside the dashed box to move it.
  // Everyone can select their own writing; the teacher can select anything.
  const sel = { ids: new Set(), shapes: new Set() };
  // The selected math tools (the teacher's): those in a loop, and the one picked on its own.
  function selShapes() {
    if (!role.host || shareSid) return [];
    const out = [];
    for (const id of sel.shapes) { const s = shapes.get(id); if (s && s.pg === page.cur) out.push(s); else sel.shapes.delete(id); }
    if (shSel && !sel.shapes.has(shSel)) { const s = shapes.get(shSel); if (s && s.pg === page.cur) out.push(s); }
    return out;
  }
  function selList() {
    const out = [];
    for (const id of sel.ids) { const s = strokes.get(id); if (s) out.push(s); else sel.ids.delete(id); }
    return out;
  }
  function selBox(list = selList(), shs = selShapes()) {
    if (!list.length && !shs.length) return null;
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const s of list) {
      const p = s.w / 2;
      b[0] = Math.min(b[0], s.bb[0] - p); b[1] = Math.min(b[1], s.bb[1] - p);
      b[2] = Math.max(b[2], s.bb[2] + p); b[3] = Math.max(b[3], s.bb[3] + p);
    }
    for (const s of shs) {
      const sb = shapeBox(s), p = s.w / 2;
      b[0] = Math.min(b[0], sb[0] - p); b[1] = Math.min(b[1], sb[1] - p);
      b[2] = Math.max(b[2], sb[2] + p); b[3] = Math.max(b[3], sb[3] + p);
    }
    return b;
  }
  // ---------- seeing each other select ----------
  // The teacher sees a student's loop (or box) as they draw it with the select tool, and then the dashed box round
  // what they picked, in their color; a student sees the teacher's the same way (in the teacher's red).
  const peerSel = new Map();         // who ('T', or a student's sid) -> { pg, p: the loop or null, b: the box or null, col }
  let selSent = '', selSentT = 0, selSendT = 0;
  function selShare() {
    if (role.preview || (role.host ? !students.size || shareSid : !student.connected)) return;
    const lasso = [act, rm.act].find(a => a && a.kind === 'lasso' && a.poly.length >= 4);
    const box = sel.ids.size || sel.shapes.size ? selBox() : null;
    const m = { t: 'selv', pg: page.cur, p: lasso ? lasso.poly.slice(0, 4000).map(r2) : null, b: box ? box.map(r2) : null };
    const key = JSON.stringify(m);
    if (key === selSent) return;
    const wait = 50 - (Date.now() - selSentT);
    if (wait > 0) { if (!selSendT) selSendT = setTimeout(() => { selSendT = 0; selShare(); }, wait); return; }
    selSent = key; selSentT = Date.now();
    if (role.host) hostBroadcast(m); else send(m);
  }
  function peerSelSet(who, m, col) {
    const p = numArr(m.p), b = numArr(m.b);
    if (p.length < 4 && b.length !== 4) peerSel.delete(who);
    else peerSel.set(who, { pg: Math.round(num(m.pg)), p: p.length >= 4 ? p : null, b: b.length === 4 ? b : null, col });
    dirty = true;
  }
  function drawPeerSel(c) {
    for (const v of peerSel.values()) {
      if (v.pg !== page.cur) continue;
      c.save();
      c.lineWidth = 1.5 / cam.z; c.strokeStyle = v.col; c.setLineDash([6 / cam.z, 4 / cam.z]);
      if (v.p) {
        c.beginPath();
        c.moveTo(v.p[0], v.p[1]);
        for (let i = 2; i + 1 < v.p.length; i += 2) c.lineTo(v.p[i], v.p[i + 1]);
        c.closePath();
        c.globalAlpha = 0.08; c.fillStyle = v.col; c.fill();
        c.globalAlpha = 1; c.stroke();
      }
      if (v.b) { const m = 6 / cam.z, b = v.b; c.strokeRect(b[0] - m, b[1] - m, b[2] - b[0] + 2 * m, b[3] - b[1] + 2 * m); }
      c.restore();
    }
  }
  function clearSel() { endCrop(); if (sel.ids.size || sel.shapes.size || imgSel || shSel) { sel.ids.clear(); sel.shapes.clear(); imgSel = null; shSel = null; dirty = true; } }
  // The round handle above the selection that turns it (the teacher's selections only).
  // How far the selection box sits outside what is selected.
  const selPad = () => (sel.ids.size ? 6 : 22) / cam.z;
  function selRotHandle(b = selBox()) {
    if (!b) return null;
    const m = selPad();
    return [(b[0] + b[2]) / 2, b[1] - m - 28 / cam.z];
  }
  const rotP = (x, y, cx, cy, a) => { const c = Math.cos(a), n = Math.sin(a); return [cx + (x - cx) * c - (y - cy) * n, cy + (x - cx) * n + (y - cy) * c]; };
  // A corner or the turn handle of the selection under the pointer: grabbed before anything else.
  function selHandleGrab(x, y, pad) {
    if (!sel.ids.size && !selShapes().length) return null;
    const h = selRotHandle();
    if ((h && Math.hypot(x - h[0], y - h[1]) <= pad * 3) || selCorner(x, y, pad * 3) >= 0) return selectStart(x, y, pad);
    return null;
  }
  function polySpan(poly) {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let i = 0; i + 1 < poly.length; i += 2) { a = Math.min(a, poly[i]); c = Math.max(c, poly[i]); b = Math.min(b, poly[i + 1]); d = Math.max(d, poly[i + 1]); }
    return Math.max(c - a, d - b);
  }
  function inSel(x, y, pad) {
    const b = selBox();
    return !!b && x >= b[0] - pad && x <= b[2] + pad && y >= b[1] - pad && y <= b[3] + pad;
  }
  // The handles of the selection box: 0 top left, 1 top right, 2 bottom right, 3 bottom left (resize, keeping the
  // shape), then the middles of the sides, 4 top, 5 right, 6 bottom, 7 left (stretch or squish one way).
  function selHandles(b = selBox()) {
    if (!b) return [];
    const m = selPad(), l = b[0] - m, t = b[1] - m, r = b[2] + m, d = b[3] + m, mx = (l + r) / 2, my = (t + d) / 2;
    return [[l, t], [r, t], [r, d], [l, d], [mx, t], [r, my], [mx, d], [l, my]];
  }
  // The handle at (x, y) (the nearest, when they are close together), or -1.
  function selCorner(x, y, pad) {
    let best = -1, bd = Infinity;
    selHandles().forEach(([hx, hy], i) => { const d = Math.max(Math.abs(x - hx), Math.abs(y - hy)); if (d <= pad && d < bd) { bd = d; best = i; } });
    return best;
  }
  // The select tool marks out with a rectangle (the default) or a free-form loop.
  let selFree = store.get('rtn-class-selby', 'rect') === 'free';
  function markSelBy() { for (const b of $$('#sel-pop [data-selby]')) b.setAttribute('aria-pressed', String((b.dataset.selby === 'free') === selFree)); }
  function selectStart(x, y, pad) {
    const h = selRotHandle(), hc = selCorner(x, y, pad * 3), hp = hc >= 0 ? selHandles()[hc] : null;
    if (h && Math.hypot(x - h[0], y - h[1]) <= pad * 3 && (!hp || Math.hypot(x - h[0], y - h[1]) <= Math.hypot(x - hp[0], y - hp[1]))) {
      // Drag the round handle to turn the selection around its middle.
      const list = selList(), shs = selShapes(), b = selBox(list, shs), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
      return { kind: 'rot', list, shs, cx, cy, a0: Math.atan2(y - cy, x - cx), ang: 0, snap: list.map(plain), shSnap: shs.map(shCopy), last: 0 };
    }
    const c = hc;
    if (c >= 0) {
      // Drag a corner to make the writing bigger or smaller, or a side to stretch or squish it, around the far side.
      const list = selList(), shs = selShapes(), hs = selHandles(selBox(list, shs));
      const [ax, ay] = hs[[2, 3, 0, 1, 6, 7, 4, 5][c]], [hx, hy] = hs[c];
      return { kind: 'scale', list, shs, h: c, ax, ay, hx, hy, kx: 1, ky: 1, snap: list.map(plain), shSnap: shs.map(shCopy), last: 0 };
    }
    if (inSel(x, y, pad)) { const shs = selShapes(); return { kind: 'move', list: selList(), shs, shSnap: shs.map(shCopy), sx: x, sy: y, ax: 0, ay: 0, pdx: 0, pdy: 0, last: Date.now() }; }
    clearSel();
    return { kind: 'lasso', poly: [x, y], rect: !selFree, a: [x, y] };
  }
  function selectMove(a, x, y, minStep) {
    if (a.kind === 'lasso' && a.rect) {
      // A rectangle from where it started to here (a tap is no rectangle).
      const [x0, y0] = a.a;
      a.poly = Math.abs(x - x0) * cam.z < 4 && Math.abs(y - y0) * cam.z < 4 ? [x0, y0] : [x0, y0, x, y0, x, y, x0, y];
    } else if (a.kind === 'lasso') {
      const n = a.poly.length;
      if (Math.hypot(x - a.poly[n - 2], y - a.poly[n - 1]) >= minStep) a.poly.push(x, y);
    } else if (a.kind === 'scale') {
      const dx0 = a.hx - a.ax, dy0 = a.hy - a.ay;
      const fx = Math.abs(dx0) > 1e-6 ? (x - a.ax) / dx0 : 1, fy = Math.abs(dy0) > 1e-6 ? (y - a.ay) / dy0 : 1;
      const lim = v => (Math.abs(v) < 0.02 ? (v < 0 ? -0.02 : 0.02) : clamp(v, -20, 20));
      let kx = 1, ky = 1;
      if (a.h < 4) kx = ky = lim(Math.max(fx, fy, 0.02));       // a corner keeps the shape
      else if (a.h === 5 || a.h === 7) kx = lim(fx);             // a side stretches one way; past the far side, it flips
      else ky = lim(fy);
      if (kx === a.kx && ky === a.ky) return;
      a.kx = kx; a.ky = ky;
      const wk = Math.sqrt(Math.abs(kx * ky)), f = (px, py) => [a.ax + (px - a.ax) * kx, a.ay + (py - a.ay) * ky];
      a.list.forEach((s, i) => { restoreStroke(s, a.snap[i]); mapStroke(s, f, wk); });
      shSetAll(a, o => shAffine(o, kx, ky, a.ax, a.ay));
      if (Date.now() - a.last > 50) { a.last = Date.now(); for (const s of a.list) if (strokes.has(s.id)) sendRepts(s); }
    } else if (a.kind === 'rot') {
      const ang = Math.atan2(y - a.cy, x - a.cx) - a.a0;
      if (ang === a.ang) return;
      a.ang = ang;
      a.list.forEach((s, i) => { restoreStroke(s, a.snap[i]); rotStroke(s, ang, a.cx, a.cy); });
      shSetAll(a, o => shRot(o, ang, a.cx, a.cy));
      if (Date.now() - a.last > 50) { a.last = Date.now(); for (const s of a.list) if (strokes.has(s.id)) sendRepts(s); }
    } else {
      // Work in whole hundredths so every copy of the board moves by exactly the same amount.
      const dx = r2(r2(x - a.sx) - a.ax), dy = r2(r2(y - a.sy) - a.ay);
      if (!dx && !dy) return;
      moveStrokes(a.list, dx, dy);
      a.ax = r2(a.ax + dx); a.ay = r2(a.ay + dy);
      if (a.shs && a.shs.length) shSetAll(a, o => shMove(o, a.ax, a.ay));
      a.pdx = r2(a.pdx + dx); a.pdy = r2(a.pdy + dy);
      if (Date.now() - a.last > 33) flushMove(a);
    }
    dirty = true;
  }
  function selectEnd(a) {
    if (a.kind === 'lasso') {
      const poly = a.poly;
      if (poly.length >= 6) {
        placed();
        for (const s of strokes.values()) if (canErase(s) && shown(s) && onLayer(s) && insideShare(s.pts, poly) >= 0.6) sel.ids.add(s.id);
        // Not text boxes: they are windows, moved with the window tool.
        if (role.host && !shareSid) for (const s of shapes.values()) if (s.kind !== 'text' && s.pg === page.cur && onLayer(s) && insideShare(shapeKeyPts(s), poly) >= 0.6) sel.shapes.add(s.id);
        if (sel.shapes.size === 1 && !sel.ids.size) shSel = [...sel.shapes][0];      // one shape: its handles too
      }
      if (!sel.ids.size && !sel.shapes.size && poly.length >= 6) toast(role.host && !shareSid ? `Nothing inside that ${a.rect ? 'box' : 'loop'}.` : 'You can select and move your own writing.');
    } else if (a.kind === 'scale' || a.kind === 'rot') {
      const list = a.list.filter(s => strokes.has(s.id)), parts = [];
      if (a.kind === 'rot' ? a.ang : a.kx !== 1 || a.ky !== 1) {
        if (list.length) {
          for (const s of list) sendRepts(s);
          const snap = new Map(a.snap.map(o => [o.id, o]));
          parts.push({ type: 'pts', before: list.map(s => snap.get(s.id)), after: list.map(plain) });
          save();
        }
        shDone(a, parts);
      }
      if (parts.length) pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
    } else {
      flushMove(a);
      const parts = [];
      if ((a.ax || a.ay) && a.list.length) parts.push({ type: 'move', ids: a.list.map(s => s.id), dx: a.ax, dy: a.ay });
      if (a.ax || a.ay) shDone(a, parts);
      if (parts.length) pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
    }
    dirty = true;
  }
  // Selected shapes follow a move, resize or turn: each is worked out again from where it started.
  function shSetAll(a, f) {
    a.shs.forEach((s, i) => {
      const n = cleanShape({ ...f(shCopy(a.shSnap[i])), id: s.id, pg: s.pg });
      if (n) Object.assign(s, n);
    });
    if (Date.now() - (a.shT || 0) > 50) { a.shT = Date.now(); for (const s of a.shs) if (shapes.has(s.id)) shNet.put(s); }
    dirty = true;
  }
  function shDone(a, parts) {
    const shs = (a.shs || []).filter(s => shapes.has(s.id));
    if (!shs.length) return;
    for (const s of shs) shNet.put(s);
    const before = new Map(a.shSnap.map(o => [o.id, o]));
    parts.push({ type: 'shapes', before: shs.map(s => ({ id: s.id, sh: shCopy(before.get(s.id)) })), after: shs.map(s => ({ id: s.id, sh: shCopy(s) })) });
    save();
  }
  const shMove = (o, dx, dy) => {
    if (o.kind === 'text') { o.x += dx; o.y += dy; }
    else if (o.kind === 'circle') { o.cx += dx; o.cy += dy; }
    else if (o.kind === 'poly') o.pts = o.pts.map((v, i) => v + (i % 2 ? dy : dx));
    else { o.ox += dx; o.oy += dy; }
    return o;
  };
  // Stretch a shape by kx across and ky down around (ax, ay); a minus flips it. Text and circles keep their shape
  // (sized by the overall change) and move with their middle.
  const shAffine = (o, kx, ky, ax, ay) => {
    const X = v => ax + (v - ax) * kx, Y = v => ay + (v - ay) * ky, k = Math.sqrt(Math.abs(kx * ky)), flip = kx * ky < 0;
    if (o.kind === 'text') {
      const b = shapeBox(o), mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2;
      o.x = X(mx) + (o.x - mx) * k; o.y = Y(my) + (o.y - my) * k; o.fs *= k;
      if (o.bw) o.bw *= k;
      if (o.bh) o.bh *= k;
      if (flip && o.rot) o.rot = -o.rot;
    } else if (o.kind === 'circle') { o.cx = X(o.cx); o.cy = Y(o.cy); o.r *= k; }
    else if (o.kind === 'poly') o.pts = o.pts.map((v, i) => (i % 2 ? Y(v) : X(v)));
    else {
      o.ox = X(o.ox); o.oy = Y(o.oy);
      let x0 = o.x0 * Math.abs(kx), x1 = o.x1 * Math.abs(kx), y0 = o.y0 * Math.abs(ky), y1 = o.y1 * Math.abs(ky);
      if (kx < 0) [x0, x1] = [-x1, -x0];
      if (ky < 0) [y0, y1] = [-y1, -y0];
      Object.assign(o, { x0, x1, y0, y1, step: o.step * k });
      if (flip && o.rot) o.rot = -o.rot;
    }
    return o;
  };
  const shRot = (o, ang, cx, cy) => {
    if (o.kind === 'text') { [o.x, o.y] = rotP(o.x, o.y, cx, cy, ang); o.rot = (o.rot || 0) + ang; }
    else if (o.kind === 'circle') [o.cx, o.cy] = rotP(o.cx, o.cy, cx, cy, ang);
    else if (o.kind === 'poly') { const q = []; for (let i = 0; i < o.pts.length; i += 2) q.push(...rotP(o.pts[i], o.pts[i + 1], cx, cy, ang)); o.pts = q; }
    else { [o.ox, o.oy] = rotP(o.ox, o.oy, cx, cy, ang); o.rot = (o.rot || 0) + ang; }
    return o;
  };
  // Turn a stroke by ang around (cx, cy). Writing on a picture is turned in the picture page's own units.
  function rotStroke(s, ang, cx, cy) {
    if (s.hid) return;
    const p = s.pts, q = [];
    for (let i = 0; i + 1 < p.length; i += 2) q.push(...nat(s, ...rotP(p[i], p[i + 1], cx, cy, ang)));
    const ws = s.n ? s.n.ws : s.ws;
    setPts(s, q, ws ? ws.slice() : null);
  }
  // Move every point of a stroke with f (board points in, board points out); wk changes its thickness.
  function mapStroke(s, f, wk = 1) {
    if (s.hid) return;
    const p = s.pts, q = [];
    for (let i = 0; i + 1 < p.length; i += 2) q.push(...nat(s, ...f(p[i], p[i + 1])));
    const ws = s.n ? s.n.ws : s.ws;
    if (wk !== 1) { if (s.n) s.n.w = clamp(r4(s.n.w * wk), 0.01, 5000); else s.w = clamp(r4(s.w * wk), 0.05, 500); }
    setPts(s, q, ws ? ws.map(w => (wk === 1 ? w : clamp(r4(w * wk), 0.01, 5000))) : null);
  }
  // Flip the selection across (h) or upside down, around its middle.
  function flipSel(h) {
    const list = selList().filter(s => strokes.has(s.id)), shs = selShapes(), b = selBox(list, shs);
    if (!b) return;
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, before = list.map(plain);
    const a = { shs, shSnap: shs.map(shCopy) }, parts = [];
    for (const s of list) { mapStroke(s, (x, y) => (h ? [2 * cx - x, y] : [x, 2 * cy - y])); sendRepts(s); }
    if (list.length) { parts.push({ type: 'pts', before, after: list.map(plain) }); save(); }
    if (shs.length) { shSetAll(a, o => shAffine(o, h ? -1 : 1, h ? 1 : -1, cx, cy)); shDone(a, parts); }
    if (parts.length) pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
    dirty = true;
  }
  // Everyone gets a stroke's new points (and thickness).
  function sendRepts(s) {
    const o = plain(s), m = { id: s.id, p: o.pts, w: o.w };
    if (o.ws) m.ws = o.ws;
    if (!role.host) { send({ t: 'srepts', ...m }); return; }
    hostBroadcast({ t: 'repts', ...m });
  }
  function setW(s, w) {
    if (w == null || !isFinite(+w)) return;
    if (s.n) s.n.w = clamp(+w, 0.01, 5000); else s.w = clamp(+w, 0.05, 500);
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
        const L = s.L, Ly = s.Ly, rd = s.g ? r7 : r2, nox = (ox - s.ox) / L, noy = (oy - s.oy) / Ly, ndx = dx / L, ndy = dy / Ly, p = s.n.pts;
        for (let i = 0; i + 1 < p.length; i += 2) {
          p[i] = rd(k === 1 ? p[i] + ndx : nox + (p[i] - nox) * k + ndx);
          p[i + 1] = rd(k === 1 ? p[i + 1] + ndy : noy + (p[i + 1] - noy) * k + ndy);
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
    const shs = selShapes();
    let list = selList();
    if (im && !list.length) list = [...strokes.values()].filter(s => s.n && s.im === im.id && !s.hid);
    if (!im && !shs.length && !list.length) return false;
    clip = { strokes: list.map(plainLoose), img: im ? { ...im, srcs: im.live && liveFrames.get(im.id) ? [liveFrames.get(im.id).src] : im.srcs.slice(), view: im.view && { ...im.view }, live: im.live && { ...im.live, on: false }, wg: wgCopy(im.wg) } : null, shapes: shs.map(shCopy), n: 0 };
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
    for (const sh of c.shapes || []) { const sb = shapeBox(sh); b[0] = Math.min(b[0], sb[0]); b[1] = Math.min(b[1], sb[1]); b[2] = Math.max(b[2], sb[2]); b[3] = Math.max(b[3], sb[3]); }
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
    // What is pasted goes on the card (on this screen) where the middle of it lands, uncut.
    const pv = lvAt((b[0] + b[2]) / 2 + dx, (b[1] + b[3]) / 2 + dy) || undefined;
    if (clip.img && role.host && !shareSid) {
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
    if (clip.shapes && clip.shapes.length && role.host && !shareSid) {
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
    if (list.length) { net.add(list); parts.push({ type: 'add', ids: list.map(s => s.id) }); }
    if (!parts.length) return;
    pushUndo(parts.length === 1 ? parts[0] : { type: 'multi', parts });
    // Select what was pasted, ready to drag into place.
    if (canChooseTools()) {
      const isText = id => shapes.has(id) && shapes.get(id).kind === 'text';
      const oneText = !picId && !list.length && shIds.length === 1 && isText(shIds[0]);
      setTool((picId || oneText) && role.host ? 'win' : 'select');
      clearSel();
      if (picId) imgSel = picId;
      else if (oneText) { shSel = shIds[0]; sel.shapes.add(shIds[0]); }
      else {
        const shs = shIds.filter(id => !isText(id));
        list.forEach(s => sel.ids.add(s.id));
        shs.forEach(id => sel.shapes.add(id));
        if (shs.length === 1 && !list.length) shSel = shs[0];
      }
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
      // The writing on a picture goes with it, rather than moving onto another copy of the same page. A graph's
      // equations window goes with the graph.
      placed();
      const id = imgSel, ids = [id, ...(isGraph(images.get(id)) ? eqsOf(id).map(q => q.id) : [])];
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
    const shb = drawShapeSel(c);
    // A text box picked with the window tool is a window: a frame and its width dot, no turning or stretching handles.
    const textWin = !sel.ids.size && sel.shapes.size === 1 && !!selText() && sel.shapes.has(shSel);
    const sb0 = textWin ? null : selBox(), b = sb0 || (pic ? [pic.x, pic.y, pic.x + pic.w, pic.y + pic.h] : null) || shb;
    const btn = $('#sel-bar');
    const drag = [act, rm.act].find(a => a && (a.kind === 'move' || a.kind === 'img' || a.kind === 'scale' || a.kind === 'rot' || a.kind === 'shape'));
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
        btn.style.left = Math.round(clamp((b[2] + pad - cam.x) * cam.z + cvL - r.width, 8, innerWidth - r.width - 8)) + 'px';
        btn.style.top = Math.round(Math.max((b[1] - pad - cam.y) * cam.z + cvT - r.height - (sb0 && selRotHandle(b) ? 52 : 12), cvT + 8)) + 'px';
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
    if (o.wg) {
      const wg = window.RTNWidgets && window.RTNWidgets.clean(o.wg);
      return wg && { id: String(o.id), by: 'T', pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1), x: num(o.x), y: num(o.y),
        w: clamp(num(o.w, 600), 40, 1e5), h: clamp(num(o.h, 400), 40, 1e5), srcs: [], cur: 0, view: null, wg,
        bc: typeof o.bc === 'string' && /^#[0-9a-f]{6}$/i.test(o.bc) ? o.bc : undefined, ly: o.ly ? cleanLy(o.ly) : undefined, ...lvKc(o),
        ...(o.dr ? { dr: 1 } : {}) };     // dr: the student writes on it (set by the teacher), not uses it
    }
    if (o.live) {
      const live = cleanLive(o.live);
      const srcs = (Array.isArray(o.srcs) ? o.srcs : []).filter(v => typeof v === 'string' && SRC_RE.test(v)).slice(0, 1);
      return live && { id: String(o.id), by: 'T', pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1), x: num(o.x), y: num(o.y),
        w: clamp(num(o.w, 100), 2, 1e5), h: clamp(num(o.h, 100), 2, 1e5), srcs, cur: 0, view: null, live,
        bc: typeof o.bc === 'string' && /^#[0-9a-f]{6}$/i.test(o.bc) ? o.bc : undefined, ly: o.ly ? cleanLy(o.ly) : undefined, ...lvKc(o) };
    }
    if (o.web) return null;            // the old web page windows are gone
    const srcs = (Array.isArray(o.srcs) ? o.srcs : [o.src]).filter(v => typeof v === 'string' && SRC_RE.test(v)).slice(0, MAX_PICTURE_PAGES);
    if (!srcs.length) return null;
    return {
      id: String(o.id), by: 'T', pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1),
      x: num(o.x), y: num(o.y), w: clamp(num(o.w, 100), 2, 1e5), h: clamp(num(o.h, 100), 2, 1e5),
      srcs, cur: clamp(Math.round(num(o.cur)), 0, srcs.length - 1), view: cleanView(o.view), toc: cleanToc(o.toc, srcs.length),
      pdf: cleanPdf(o.pdf, srcs.length), bc: typeof o.bc === 'string' && /^#[0-9a-f]{6}$/i.test(o.bc) ? o.bc : undefined,
      ly: o.ly ? cleanLy(o.ly) : undefined,
      ...lvKc(o),
      ...(o.nb ? { nb: 1 } : {}),       // no border: words and math from a question, written on the board as it were
      // The file each page came from (the teacher page's ref), so deleting a file can take its pages off the board.
      refs: Array.isArray(o.refs) && o.refs.length === srcs.length && o.refs.some(r => typeof r === 'string') ? o.refs.map(r => (typeof r === 'string' ? r.slice(0, 400) : null)) : undefined,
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
  // A thin border in one of the brand's colors, a different one for each picture and web window.
  function drawBorder(c, im) {
    if (im.nb && !(c === ctx && imgSel === im.id)) return;
    const bw = c === ctx ? 2.5 / cam.z : 3;
    c.save();
    c.globalAlpha = 0.6;
    c.strokeStyle = borderOf(im);
    c.lineWidth = bw;
    c.strokeRect(im.x + bw / 2, im.y + bw / 2, im.w - bw, im.h - bw);
    c.restore();
  }
  // The brand's colors, for picture borders.
  const BORDERS = ['#313b88', '#980453', '#bd1a27', '#505fb8', '#d20875', '#68545f', '#7f0e17', '#8f7483'];
  let borderN = -1;
  function borderOf(im) {
    if (BORDERS.includes(im.bc)) return im.bc;
    let h = 0;
    for (let i = 0; i < im.id.length; i++) h = (h * 31 + im.id.charCodeAt(i)) | 0;
    return BORDERS[Math.abs(h) % BORDERS.length];
  }
  // The next color along, so pictures added one after another never share one.
  function nextBorder() {
    if (borderN < 0) {
      const last = [...images.values()].pop();
      borderN = last ? BORDERS.indexOf(borderOf(last)) : -1;
    }
    borderN = (borderN + 1) % BORDERS.length;
    return BORDERS[borderN];
  }
  function dropEls(id) { for (const k of [...imgEls.keys()]) if (k.startsWith(id + '#')) imgEls.delete(k); }
  // Where the picture's current page sits on the board (it may reach past the window, which hides the rest).
  function contentRect(im) {
    if (im.wg) return { x: im.x, y: im.y, w: 1000 * im.wg.k, h: im.h };
    const e = im.live ? null : imgEl(im), a = im.live ? im.live.ch / im.live.cw : e.naturalWidth ? e.naturalHeight / e.naturalWidth : im.h / im.w;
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
    if (im.live) { drawLive(c, im); return; }
    if (im.wg) { drawWidget(c, im); return; }
    const e = imgEl(im);
    c.save();
    c.beginPath(); c.rect(im.x, im.y, im.w, im.h); c.clip();
    if (e.complete && e.naturalWidth) { const r = contentRect(im); c.drawImage(e, r.x, r.y, r.w, r.h); }
    else { c.fillStyle = '#f1f2f7'; c.fillRect(im.x, im.y, im.w, im.h); }
    c.restore();
    drawBorder(c, im);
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
    for (const im of images.values()) if (im.pg === page.cur && onLayer(im) && x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h) hit = im;
    return hit;
  }
  // The picture that a dragged picture would join as new pages: the pointer is over the middle of it.
  function stackTarget(x, y, except) {
    let hit = null;
    for (const im of images.values()) {
      if (im.id === except || im.pg !== page.cur || im.live || im.wg || !onLayer(im)) continue;
      if (x >= im.x + im.w * 0.2 && x <= im.x + im.w * 0.8 && y >= im.y + im.h * 0.2 && y <= im.y + im.h * 0.8) hit = im;
    }
    return hit;
  }
  const wgCopy = wg => (wg ? JSON.parse(JSON.stringify(wg)) : wg);
  const imgSnap = id => ({ id, im: images.has(id) ? { ...images.get(id), ...(images.get(id).wg ? { wg: wgCopy(images.get(id).wg) } : {}) } : null });
  const geomKey = im => JSON.stringify([im.x, im.y, im.w, im.h, im.view, im.cur]);
  const CROP_MODES = ['crop', 'pan', 'sbx', 'sby', 'vp'];
  // On the selected picture, a corner resizes it and anywhere else inside moves it.
  // While cropping, a corner moves that corner of the window (the page stays put), and dragging inside the window,
  // or along the scroll bars, scrolls the page behind it.
  // The window tool: grab the selected picture or window (move, resize, crop), or pick the one under the pointer.
  function winStart(x, y, pad) {
    if (!role.host || shareSid) return null;
    const g = imgGrab(x, y, pad);
    if (g) return g;
    const im = imageAt(x, y);
    if (!im) { clearSel(); return null; }
    if (imgSel !== im.id) { clearSel(); imgSel = im.id; if (im.live && !$('#live-panel').hidden) openLivePanel(im.id); }
    dirty = true;
    return imgGrab(x, y, pad);
  }
  function imgGrab(x, y, pad) {
    const im = role.host && !shareSid && imgSel && images.get(imgSel);
    if (!im || im.pg !== page.cur || sel.ids.size || !onLayer(im)) return null;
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
      a.target = im.live || im.wg ? null : stackTarget(x, y, im.id);
    } else if (a.mode === 'resize' && im.wg) {
      const [mw, mh] = window.RTNWidgets.graph.minSize(im.wg);
      const ax = c === 0 || c === 3 ? r.x + r.w : r.x, ay = c === 0 || c === 1 ? r.y + r.h : r.y;
      const w = Math.max(mw, Math.abs(x - ax)), h = Math.max(mh, Math.abs(y - ay));
      im.w = r2(w); im.h = r2(h);
      im.x = r2(c === 0 || c === 3 ? ax - w : ax);
      im.y = r2(c === 0 || c === 1 ? ay - h : ay);
    } else if (a.mode === 'resize' && im.live && im.live.blank) {
      // A blank window, waiting for a tab: any shape (the tab will fill it).
      const ax = c === 0 || c === 3 ? r.x + r.w : r.x, ay = c === 0 || c === 1 ? r.y + r.h : r.y;
      const w = Math.max(80, Math.abs(x - ax)), h = Math.max(50, Math.abs(y - ay));
      im.w = r2(w); im.h = r2(h);
      im.x = r2(c === 0 || c === 3 ? ax - w : ax);
      im.y = r2(c === 0 || c === 1 ? ay - h : ay);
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
    const fileRefs = p => p.refs || p.srcs.map(() => (p.pdf && p.pdf.ref) || null);
    const rs = [...fileRefs(t), ...fileRefs(im)];
    t.refs = rs.some(Boolean) ? rs : undefined;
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
  // wg: the widgets' insides come back too (a graph put in place of another from Saved graphs).
  function imgApply(list, wg = false) {
    if (wg && wgEdit && list.some(q => q.id === wgEdit.id)) wgClose();
    for (const { id, im } of list) {
      const cur = images.get(id);
      if (!im) {
        if (cur) {
          images.delete(id); dropEls(id); imgNet.del([id]);
          if (liveShares.has(id)) liveEnd(id, true);
          if (imgSel === id) imgSel = null;
          if (imgCrop === id) { imgCrop = null; cropStart = null; }
        }
        continue;
      }
      const o = { ...im };
      // Undo moves and sizes a widget; what's typed and drawn in it stays as it is now.
      if (o.wg) o.wg = cur && cur.wg && !wg ? cur.wg : wgCopy(o.wg);
      if (wg) WGG().forget(id);
      images.set(id, o);
      if (cur && sameSrcs(cur.srcs, o.srcs) && JSON.stringify(cur.live) === JSON.stringify(o.live) && JSON.stringify(cur.wg) === JSON.stringify(o.wg)) imgNet.geom(o); else imgNet.put(o);
    }
    saveImages();
    imgsChanged();
    refreshLivePanel();
    if (wg) { wgPanelDirty = true; wgNotify(); }
  }
  const imgNet = {
    put(im) { if (role.host) for (const st of [...students.values(), ...pvWins.values()]) if (st.admitted) sendImgs(st, [im]); },
    geom(im) { if (role.host) hostBroadcast({ t: 'imgset', id: im.id, x: im.x, y: im.y, w: im.w, h: im.h, cur: im.cur, view: im.view, ...(im.live ? { live: forStudents(im).live } : {}) }); },
    del(ids) { if (role.host) hostBroadcast({ t: 'imgdel', ids }); },
  };
  const picked = () => (imgSel && images.get(imgSel)) || null;
  // A new picture, graph or window goes on the card (on this screen) where its middle lands.
  function stampLv(im) { const v = lvAt(im.x + im.w / 2, im.y + im.h / 2); if (v) im.lv = v; else delete im.lv; return im; }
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
    const im = images.get(imgCrop || imgSel);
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
    const out = { id: 'T:' + randCode(8), by: 'T', pg: im.pg, ly: im.ly, x: r2(im.x + im.w + 24), y: im.y, w: im.w, h: r2(im.w * k), srcs: [im.srcs[im.cur]], cur: 0, view: null, bc: nextBorder() };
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
  // The little bar above the selected picture: page turning and Crop (for a shared tab, its panel instead).
  // Everything else is behind ⋯, which stays open or shut as the teacher left it.
  let picMore = !!store.get('rtn-class-picmore', false);
  function placePicBar(pic, moving) {
    const bar = $('#pic-bar');
    if (!pic || !role.host || moving) { bar.hidden = true; return; }
    bar.hidden = false;
    const multi = pic.srcs.length > 1, crop = imgCrop === pic.id;
    $('#pic-pages').hidden = !multi;
    $('#pic-more').hidden = !picMore;
    $('#pic-more-btn').setAttribute('aria-expanded', String(picMore));
    $('#pic-crop').hidden = !!pic.live || !!pic.wg;
    $('#pic-live').hidden = !pic.live;
    if (pic.live) $('#pic-live').textContent = pic.live.blank ? 'Share a tab' : pic.live.on || liveShares.has(pic.id) ? 'Shared tab…' : 'Share again…';
    $('#pic-live').classList.toggle('pic-go', !!(pic.live && pic.live.blank));
    // A PDF's pages are labeled with their page in the PDF, as Chrome's PDF viewer counts them.
    $('#pic-page').textContent = pic.pdf ? `p. ${pic.pdf.pages[pic.cur] + 1} · ${pic.cur + 1}/${pic.srcs.length}` : `${pic.cur + 1} / ${pic.srcs.length}`;
    $('#pic-page').title = pic.pdf ? `Page ${pic.pdf.pages[pic.cur] + 1} of ${pic.pdf.name || 'the PDF'}; page ${pic.cur + 1} of ${pic.srcs.length} in this picture` : '';
    $('#pic-prev').disabled = pic.cur === 0;
    $('#pic-next').disabled = pic.cur >= pic.srcs.length - 1;
    $('#pic-crop').textContent = crop ? 'Done' : 'Crop';
    $('#pic-crop').setAttribute('aria-pressed', String(crop));
    $('#pic-zoom').hidden = !crop;
    $('#pic-toc').hidden = !pic.toc || crop;
    $('#pic-choose').hidden = !pic.pdf || crop;
    $('#pic-files').hidden = !!pic.live || !!pic.wg || crop || !(hostOpts && hostOpts.upload);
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

  // ---------- one path for the mouse and the reMarkable pen ----------
  // What each tool does is written once, here, for every input: the mouse (or a finger, or a tablet's own pen) and the
  // reMarkable pen. Each input keeps its own tools (the reMarkable pen has its own, apart from the mouse's) and its own
  // action, so the two can work at once; but a tool does the same with either, and a new tool works with both.
  //   inp.st: its tools (me, or rmT for the pen); inp.k: board units that count as one "pixel" of it (how near is near)
  //   sp: the point on the screen (for moving the board and the students' boxes); o.p: pen pressure; o.free: Alt held
  function toolDown(inp, x, y, sp, o = {}) {
    // lv: the card (or the board, '') where this starts; the tool works only on what is on it.
    const lv = lvAt(x, y);
    lvCur = lv;
    const st = inp.st, t = st.tool, k = inp.k, base = { pid: o.pid, inp, lv };
    const none = () => ({ ...base, kind: 'none' });
    // A student's move tool on a widget they use works the widget (like their other tools).
    if (t === 'hand' && (role.host || !wgUse(x, y, st))) return viewLocked() ? none() : { ...base, kind: 'pan', sx: sp.x, sy: sp.y, cx: cam.x, cy: cam.y };
    // A student's box: drag its name tab to move it, a corner to zoom (before anything under it, a graph too).
    if (role.host) { const hit = hitBox(sp); if (hit) return boxStart(hit, sp, base); }
    // An open card's corner (more or less room) or its close button, or a closed card's open button: the teacher's
    // card tool, any of a student's tools.
    if (cards.size && cdHandles(st)) {
      const g = cdGrab(x, y, k);
      if (g) return g.h === 'o' ? { ...base, kind: 'cdtap', c: g.c, sx: x, sy: y } : g.h === 'x' ? { ...base, kind: 'cdx', c: g.c } : { ...base, kind: 'cdsize', c: g.c, h: g.h, r: g.c.r1.slice(), sentT: 0 };
    }
    // The teacher's window tool on a widget's Use / Draw switch (for the student).
    if (role.host && t === 'win') { const sw = wgSwAt(x, y); if (sw) { wgSetDraw(sw, !sw.dr); return none(); } }
    if (wgUse(x, y, st)) { const w = wgDown(x, y, o); if (w) return { ...base, ...w }; if (!role.host) return none(); }
    if (role.host) {
      // A text box is a window: the window tool does everything with it (the select tool leaves it alone).
      // Drag it to move it, drag the dot on its right to make it wider or narrower, or click in it to type, with the
      // cursor where it was clicked (as in Word). Clicking away finishes.
      if (t === 'win') {
        const cur = selText();
        if (cur && cur.pg === page.cur) {
          const hd = shapeHandles(cur)[0];
          if (Math.hypot(x - hd.x, y - hd.y) <= 12 * k) {
            if (textEdit) closeText();
            if (fillEdit) fillClose();
            const s = shapes.get(cur.id);
            if (s) { shSel = s.id; return { ...base, kind: 'shape', id: s.id, h: 'bw', sx: x, sy: y, s0: shCopy(s), last: 0 }; }
          }
        }
        let tx = textAt(x, y, (inp.pen ? 4 : 2) * k);
        if (tx) {
          if (textEdit) { closeText(); tx = shapes.get(tx.id); }
          if (tx) {
            clearSel(); shSel = tx.id; sel.shapes.add(tx.id); dirty = true; updateTextBar();   // its size, in the bar
            return { ...base, kind: 'shape', id: tx.id, h: 'move', sx: x, sy: y, s0: shCopy(tx), last: 0, tap: caretAt(tx, x, y) };
          }
        }
        if (textEdit) { closeText(); clearSel(); updateTextBar(); return none(); }   // clicking away finishes it, as in Word
        if (selText()) { clearSel(); updateTextBar(); }                            // a picked text lets go; a picture may be next
      }
    }
    if (role.host && tt && ttGrip(x, y) && !['laser', 'skill', 'snip', 'cover', 'card', 'shape'].includes(t))
      return { ...base, kind: 'ttsize', sentT: 0 };
    if (role.host && tt && ttIn(x, y) && !['laser', 'skill', 'snip', 'cover', 'card', 'shape'].includes(t))
      return { ...base, kind: 'ttmove', gx: x - tt.at.x, gy: y - tt.at.y, sentT: 0 };
    if (role.host && cardMenu) cardMenuHide();
    if (t === 'pen' || t === 'hl') return strokeStart(inp, x, y, o, base);
    if (t === 'eraser') { const a = { ...base, kind: 'erase', removed: [], last: null }; eraseWorld(x, y, ERASER_PX * k, a); return a; }
    if (t === 'laser') { const a = { ...base, kind: 'laser', key: randCode(6), out: [] }; laserWorld(x, y, a); return a; }
    if (t === 'select') return Object.assign(axesHandleGrab(x, y, 12 * k) || selHandleGrab(x, y, 4 * k) || shapeGrab(x, y, 12 * k) || selectStart(x, y, 4 * k), base);
    if (!role.host) return none();
    if (t === 'shape') {
      const q = snapPt(x, y, !!o.free);
      if (st.shape !== 'poly') return { ...base, kind: 'mkshape', a: q, b: q, free: !!o.free, st };
      polyTap(q, st);
      return none();
    }
    if (t === 'fill') {
      const hit = fillAt(x, y);
      if (hit) return { ...base, kind: 'filltap', id: hit.id };
      return { ...base, kind: 'fbox', a: [x, y], b: [x, y] };
    }
    if (t === 'text') {
      // Drag across where the box goes (or just tap or click), or tap a text to change it; a tap while typing finishes.
      const hit = textAt(x, y, (inp.pen ? 4 : 2) * k);
      if (textEdit) { closeText(); return none(); }
      if (hit) { openText(0, 0, hit, 0, caretAt(hit, x, y)); return none(); }
      return { ...base, kind: 'tbox', a: [x, y], b: [x, y] };
    }
    if (t === 'snip' || t === 'skill' || t === 'cover' || t === 'card') {
      if (t === 'skill') skillDrop();
      return { ...base, kind: 'snip', a: [x, y], b: [x, y], byPen: inp.pen, poly: snipFree(t) ? [x, y] : null };
    }
    if (t === 'win') return Object.assign(winStart(x, y, 12 * k) || { kind: 'none' }, base);
    return none();
  }
  function toolMove(a, x, y, sp, o = {}) {
    const k = a.inp ? a.inp.k : 1 / cam.z;
    if (a.lv != null) lvCur = a.lv;
    switch (a.kind) {
      case 'draw': strokeMove(a, x, y, o.p); break;
      case 'erase': eraseWorld(x, y, ERASER_PX * k, a); break;
      case 'laser': laserWorld(x, y, a); break;
      case 'lasso': case 'scale': case 'rot': case 'move': selectMove(a, x, y, (a.inp && a.inp.pen ? 2 : 3) * k); return;
      case 'img': imgDrag(a, x, y); return;
      case 'wg': wgMove(a, x, y); return;
      case 'shape':
        if (a.tap != null) { if (Math.hypot(x - a.sx, y - a.sy) < 4 * k) return; a.tap = null; }
        shapeDrag(a, x, y, !!o.free); return;
      case 'tbox': case 'fbox': a.b = [x, y]; break;
      case 'snip': a.b = [x, y]; if (a.poly) a.poly.push(x, y); if (a.inp && a.inp.st.tool === 'skill') skNetBox(a); break;
      case 'mkshape': a.b = snapPt(x, y, !!o.free); a.free = !!o.free; break;
      case 'cdsize': cardResize(a, x, y); return;
      case 'cdtap': if (Math.hypot(x - a.sx, y - a.sy) > 6 * k) a.moved = true; return;
      case 'ttsize': {
        // From the bottom-right corner, around the top-left one, keeping the card's shape.
        if (!tt) return;
        const w = r2(clamp(Math.max(x - tt.at.x, (y - tt.at.y) * TT_R), 60 / cam.z, PAGE_W));
        tt.at.w = ttCard.w = w; tt.at.h = ttCard.h = r2(w / TT_R);
        if (Date.now() - a.sentT > 50) { a.sentT = Date.now(); hostBroadcast({ t: 'tt', s: ttWire() }); }
        dirty = true;
        return;
      }
      case 'ttmove': {
        if (!tt) return;
        tt.at.x = ttCard.x = r2(x - a.gx); tt.at.y = ttCard.y = r2(y - a.gy);
        if (Date.now() - a.sentT > 50) { a.sentT = Date.now(); hostBroadcast({ t: 'tt', s: ttWire() }); }
        dirty = true;
        return;
      }
      case 'pan': setCam(a.cx - (sp.x - a.sx) / cam.z, a.cy - (sp.y - a.sy) / cam.z, cam.z); return;
      case 'box': moveBox(a, sp.x, sp.y); return;
      default: return;
    }
    // The pen sends at least 30 times a second, even when this tab isn't being redrawn (the mouse's go every frame).
    if (a.inp && a.inp.pen && Date.now() - (a.flushT || 0) > 33) { a.flushT = Date.now(); flushOut(a); }
    dirty = true;
  }
  function toolUp(a) {
    clearTimeout(a.holdT);
    switch (a.kind) {
      case 'lasso': case 'move': case 'scale': case 'rot': selectEnd(a); break;
      case 'img': imgDone(a); break;
      case 'wg': wgUp(a); break;
      case 'shape': {
        const s = shapes.get(a.id);
        if (a.tap != null) { if (s) openText(0, 0, s, 0, a.tap); break; }
        shapeDone(a);
        break;
      }
      case 'mkshape': fromPen = !!(a.inp && a.inp.pen); try { addShape(shapeFromDrag(a.st.shape, a.a, a.b, a.free), a.st); } finally { fromPen = false; } break;
      case 'snip': snipDone(a); break;
      case 'cdx': if (cards.has(a.c.id) && cdOpen(a.c)) cardOpen(a.c, false); break;
      case 'cdtap': if (!a.moved && cards.has(a.c.id) && !cdOpen(a.c)) cardOpen(a.c, true); break;
      case 'ttmove': if (tt) hostBroadcast({ t: 'tt', s: ttWire() }); break;
      case 'ttsize': if (tt) { hostBroadcast({ t: 'tt', s: ttWire() }); store.set('rtn-class-tt-w', r2(tt.at.w)); } break;
      case 'cdsize': if (cards.has(a.c.id)) cardSendR1(a.c); break;
      case 'tbox': tboxDone(a); break;
      case 'fbox': fboxDone(a); break;
      case 'filltap': { const s = shapes.get(a.id); if (isFill(s)) fillOpen(s); break; }
      case 'draw':
        flushOut(a);
        if (a.line) sendLine(a);
        if (strokes.has(a.s.id)) {
          // A tap with the pen on a fill-in box opens it for typing rather than leaving a dot.
          const s = a.s, b = s.bb, fb = (b[2] - b[0]) * cam.z < 4 && (b[3] - b[1]) * cam.z < 4 ? fillAt((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) : null;
          if (fb) { strokes.delete(s.id); net.remove([s]); fillOpen(fb); break; }
        }
        pushUndo({ type: 'add', ids: [a.s.id] });
        break;
      case 'erase': {
        if (a.removed.length) pushUndo({ type: 'erase', strokes: a.removed });
        break;
      }
      case 'laser': flushOut(a); break;
      case 'box': sendView(a.st); save(); break;
    }
    dirty = true;
  }
  // Writing: the pen and the highlighter. The reMarkable pen also gives its pressure (firm is full, light is fine),
  // and can hold still at the end of a line to make it straight.
  function strokeStart(inp, x, y, o, base) {
    if (!onSheet(x, y)) return { ...base, kind: 'none' };      // past the edge of the page: nothing to write on
    const st = inp.st, tool = st.tool === 'hl' ? 'hl' : 'pen', w = SIZES[tool][st.size];
    const pr = inp.pen && tool === 'pen' && o.p != null;
    const s = mkStroke(anchorPlain({
      id: actor() + ':' + randCode(8), by: actor(), pg: page.cur, ly: curLayer(), lv: base.lv, tool, color: st.color,
      w: pr ? w * 1.25 : w, pts: [r2(x), r2(y)], ws: pr ? [r2(rmWidth(w, o.p))] : null,
    }));
    strokes.set(s.id, s);
    const a = { ...base, kind: 'draw', s, base: w, t0: now(), out: [], ows: pr ? [] : null, lx: x, ly: y, hx: x, hy: y, line: null, lineT: 0 };
    if (inp.pen || !role.host) armHold(a);        // the reMarkable pen, and every student (finger, pencil or mouse)
    net.begin(s);
    dirty = true;
    return a;
  }
  function strokeMove(a, x, y, p) {
    const k = a.inp.k;
    if (a.line) { lineTo(a, x, y); return; }          // a held line: the pen moves its far end
    if ((a.inp.pen || !role.host) && Math.hypot(x - a.hx, y - a.hy) > 3 * k) { a.hx = x; a.hy = y; armHold(a); }
    if (Math.hypot(x - a.lx, y - a.ly) < (a.inp.pen ? 0.5 : 1) * k) return;
    a.lx = x; a.ly = y;
    const q = nat(a.s, x, y), w = a.ows ? [natW(a.s, rmWidth(a.base, p))] : null;
    addPts(a.s, q, w);
    a.out.push(q[0], q[1]);
    if (w) a.ows.push(w[0]);
  }
  // The mouse's action ends (the pen's ends in rmEndStroke).
  function endAction() {
    const a = act;
    act = null;
    if (!a) return;
    toolUp(a);
    if (a.fillTap) { const s = shapes.get(a.fillTap.id); if (isFill(s)) fillOpen(s); }
    if (a.kind === 'draw' && student.pendingView) { const v = student.pendingView; student.pendingView = null; applyView(v); }
    updateCursor();
    dirty = true;
  }

  function pushUndo(u) {
    if (awayOn()) { if (u.type === 'add') for (const id of u.ids) awayIds.add(id); saveAwaySoon(); }
    u.pg = page.cur;
    undoStack.push(u);
    if (undoStack.length > 300) undoStack.shift();
    redoStack.length = 0;            // something new happened, so there is nothing left to redo
  }
  // Turn a change back. Returns the change that would bring it back again (for redo), or null if nothing was left to change.
  function revert(u) {
    if (u.type === 'imgs') { imgApply(u.before, u.wg); return { type: 'imgs', before: u.after, after: u.before, pg: u.pg, wg: u.wg }; }
    if (u.type === 'shapes') { shApply(u.before); return { type: 'shapes', before: u.after, after: u.before, pg: u.pg }; }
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
    if (u.type === 'pts') {
      let any = false;
      for (const o of u.before) { const s = strokes.get(o.id); if (!s) continue; restoreStroke(s, o); sendRepts(s); any = true; }
      if (!any) return null;
      save();
      return { type: 'pts', before: u.after, after: u.before, pg: u.pg };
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
  // What a student did while the teacher was away, kept in their browser: { cv: which board, strokes }.
  const awayKey = () => 'rtn-away-' + room;
  let awayT = null;
  function saveAwaySoon() { clearTimeout(awayT); awayT = setTimeout(saveAway, 300); }
  function saveAway() {
    if (role.host) return;
    placed();
    const list = [...awayIds].map(id => strokes.get(id)).filter(Boolean).map(plain);
    if (!list.length) { localStorage.removeItem(awayKey()); return; }
    store.set(awayKey(), { cv: student.cv || '', at: Date.now(), name: student.name, strokes: list });
  }
  // Back on the same board: offer the teacher what was done meanwhile (they accept it or not).
  function offerAway() {
    const w = store.get(awayKey(), null);
    if (!w || !Array.isArray(w.strokes) || !w.strokes.length) return;
    if (!student.cv || w.cv !== student.cv) return;          // another board: wait for that one to open
    send({ t: 'awaywork', strokes: w.strokes.slice(0, 3000) });
    toast(`${TEACHER} is looking at the work you did on your own.`, 5000);
  }
  function history(from, to) {
    if (!role.host && !awayOn() && (!student.connected || locks.paused)) return;
    if (act) return;
    if (awayOn()) saveAwaySoon();
    for (let i = from.length - 1; i >= 0; i--) {
      if (from[i].pg !== page.cur) continue;
      const back = revert(from.splice(i, 1)[0]);
      if (back) { to.push(back); dirty = true; return; }
    }
  }
  const undo = () => history(undoStack, redoStack);
  const redo = () => history(redoStack, undoStack);

  // The pointer over a selection handle: corners resize, sides stretch.
  const hCursor = h => (h >= 4 ? (h % 2 ? 'ew-resize' : 'ns-resize') : h % 2 ? 'nesw-resize' : 'nwse-resize');
  function updateCursor(hit) {
    let c;
    if (act && act.kind === 'pan') c = 'grabbing';
    else if (act && act.kind === 'box') c = act.mode === 'move' ? 'grabbing' : (act.corner % 2 ? 'nesw-resize' : 'nwse-resize');
    else if (hit) c = hit.mode === 'move' ? 'grab' : (hit.corner % 2 ? 'nesw-resize' : 'nwse-resize');
    else if (act && act.kind === 'scale') c = hCursor(act.h);
    else if (act && act.kind === 'rot') c = 'grabbing';
    else if (act && (act.kind === 'move' || act.kind === 'img')) c = act.mode === 'resize' || act.mode === 'crop' ? (act.corner % 2 ? 'nesw-resize' : 'nwse-resize') : 'grabbing';
    else if (act && act.kind === 'wg') c = ['graph', 'axx', 'axy', 'list'].includes(act.h.r) ? 'grabbing' : 'pointer';
    else if (act && act.kind === 'ttsize') c = 'nwse-resize';
    else if (act && act.kind === 'cdsize') c = act.h % 2 ? 'nesw-resize' : 'nwse-resize';
    else if (cards.size && hover && cdHandles(me) && cdGrab(...toWorld(hover.x, hover.y), 1 / cam.z)) { const g = cdGrab(...toWorld(hover.x, hover.y), 1 / cam.z); c = g.h === 'x' || g.h === 'o' ? 'pointer' : g.h % 2 ? 'nesw-resize' : 'nwse-resize'; }
    else if (act && act.kind === 'ttmove') c = 'grabbing';
    else if (role.host && tt && hover && !['laser', 'skill', 'snip', 'cover', 'card', 'shape'].includes(me.tool) && ttGrip(...toWorld(hover.x, hover.y))) c = 'nwse-resize';
    else if (role.host && tt && hover && !['laser', 'skill', 'snip', 'cover', 'card', 'shape'].includes(me.tool) && ttIn(...toWorld(hover.x, hover.y))) c = 'grab';
    else if (role.host && me.tool === 'win' && hover && wgSwAt(...toWorld(hover.x, hover.y))) c = 'pointer';
    else if (!spaceDown && hover && wgUse(...toWorld(hover.x, hover.y)) && wgHover(...toWorld(hover.x, hover.y))) c = wgHover(...toWorld(hover.x, hover.y));
    else if (spaceDown || me.tool === 'hand') c = viewLocked() ? 'default' : 'grab';
    else if (me.tool === 'win') {
      const [hx, hy] = hover ? toWorld(hover.x, hover.y) : [NaN, NaN];
      const g = hover && imgGrab(hx, hy, 12 / cam.z);
      c = hover && role.host && textAt(hx, hy, 2 / cam.z) ? 'text' : g ? (g.mode === 'move' ? 'move' : g.mode === 'pan' ? 'grab' : g.mode === 'sbx' || g.mode === 'sby' ? 'default' : (g.corner % 2 ? 'nesw-resize' : 'nwse-resize'))
        : hover && imageAt(hx, hy) ? 'pointer' : 'default';
    }
    else if (me.tool === 'select') {
      const [hx, hy] = hover ? toWorld(hover.x, hover.y) : [NaN, NaN];
      c = !hover ? 'default' : (sc => (sc >= 0 ? hCursor(sc) : inSel(hx, hy, 4 / cam.z) ? 'move' : 'default'))(selCorner(hx, hy, 12 / cam.z));
    }
    else if (me.tool === 'eraser' || me.tool === 'laser') c = 'none';
    else if (me.tool === 'text') c = 'text';
    else c = 'crosshair';
    cv.style.cursor = c;
  }

  // ---------- math shapes: coordinate axes, circles and polygons (the teacher makes them; everyone sees them) ----------
  // They stay editable: with the select tool, tap one, then drag its handles (or drag it to move it). Everything goes
  // exactly where it is dragged: nothing snaps.
  const shapes = new Map();          // id -> { id, pg, kind, color, w, ...where it is }
  let shSel = null;                  // the shape the teacher has selected
  let draft = null;                  // a polygon being made: { pts: [x, y, ...], hover: [x, y] }
  const SH_KINDS = ['axes', 'circle', 'poly'];
  const SH_HELP = {
    axes: 'Drag a box where the axes should go, or tap for a standard size.',
    circle: 'Press at the center and drag out to the radius.',
    poly: 'Tap each corner. Tap the first corner again (or press Enter) to finish. Backspace takes the last one back.',
  };
  function cleanShape(o) {
    if (!o || !(SH_KINDS.includes(o.kind) || o.kind === 'text')) return null;
    const c = v => clamp(r2(num(v)), -1e5, 1e5);
    const s = { id: cleanKey(o.id) || 'S' + randCode(8), pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1), kind: o.kind,
      color: COLOR_SET.has(o.color) ? o.color : COLORS[0][0], w: clamp(num(o.w, 4), 0.5, 40) };
    if (o.ly) s.ly = cleanLy(o.ly);
    Object.assign(s, lvKc(o));
    if (o.kind === 'circle') Object.assign(s, { cx: c(o.cx), cy: c(o.cy), r: clamp(r2(num(o.r, 40)), 1, 1e5) });
    else if (o.kind === 'text') {
      // A fill-in box (fill) is a box for one line of words, empty until someone types in it.
      const fill = !!o.fill;
      let t = String(o.t == null ? '' : o.t).replace(/\r/g, '').slice(0, 5000);
      if (fill) t = t.replace(/\n+/g, ' ').slice(0, 300);
      else if (!t.trim()) return null;
      Object.assign(s, { x: c(o.x), y: c(o.y), fs: clamp(r2(num(o.fs, 28)), 4, 2000), t });
      if (fill) { s.fill = 1; s.bw = clamp(r2(num(o.bw, 200)), 8, 1e5); s.bh = clamp(r2(num(o.bh, 40)), 8, 1e5); }
      else if (num(o.bw) > 0) s.bw = clamp(r2(num(o.bw)), 4, 1e5);
      const rot = num(o.rot) % (2 * Math.PI);
      if (Math.abs(rot) > 1e-4 && Math.abs(Math.abs(rot) - 2 * Math.PI) > 1e-4) s.rot = r4(rot);
    }
    else if (o.kind === 'poly') {
      const p = numArr(o.pts).slice(0, 400).map(c);
      if (p.length < 6 || p.length % 2) return null;
      s.pts = p;
    } else {
      const step = clamp(r2(num(o.step, 40)), 5, 1000);
      Object.assign(s, { ox: c(o.ox), oy: c(o.oy), step,
        x0: axEnd(c(o.x0), step, true), x1: axEnd(c(o.x1), step), y0: axEnd(c(o.y0), step, true), y1: axEnd(c(o.y1), step) });
      if (!s.x0 && !s.x1 && !s.y0 && !s.y1) Object.assign(s, { x0: -step, x1: step });
      let rot = num(o.rot) % (2 * Math.PI);
      if (Math.abs(rot) > 1e-4 && Math.abs(Math.abs(rot) - 2 * Math.PI) > 1e-4) s.rot = r4(rot);
    }
    return s;
  }
  const shCopy = s => (s ? { ...s, pts: s.pts ? s.pts.slice() : undefined } : null);
  // The grid the shapes snap to: the page's paper, or 40 if it has none.
  function snapStep() { const P = PAPER[paperOf(page.cur)] || {}; return P.grid || P.dots || 40; }
  const snapPt = (x, y) => [r2(x), r2(y)];

  // Each half of an axis reaches out at least one step, or is gone (0): dragged in past half a step, it goes. With both
  // halves of one axis gone, what is left is a number line.
  function axEnd(v, st, neg) {
    if (neg) return v > -st / 2 ? 0 : r2(Math.min(-st, v));
    return v < st / 2 ? 0 : r2(Math.max(st, v));
  }
  // Dragging the origin along one axis: the ends that are there stay put (at least a step away); a half that is gone
  // stays gone, so it moves with the origin.
  function axMove(o0, e0, e1, h0, h1, d, st, sn) {
    const n = clamp(sn(o0 + d), h0 ? e0 + st : -Infinity, h1 ? e1 - st : Infinity);
    return [n, h0 ? r2(Math.min(-st, e0 - n)) : 0, h1 ? r2(Math.max(st, e1 - n)) : 0];
  }
  // What coordinate axes are drawn with, in board units: lines, arrowheads, and number labels.
  function axesParts(s) {
    const out = { lines: [], tris: [], labels: [] }, st = s.step, w = s.w;
    const L = (x1, y1, x2, y2, lw) => out.lines.push([x1, y1, x2, y2, lw]);
    const a = Math.max(12, w * 3.2), hw = a * 0.45;
    const xa = s.ox + s.x0, xb = s.ox + s.x1, ya = s.oy + s.y0, yb = s.oy + s.y1;
    const hasX = !!(s.x0 || s.x1), hasY = !!(s.y0 || s.y1);
    if (hasX) L(xa, s.oy, xb, s.oy, w);
    if (hasY) L(s.ox, ya, s.ox, yb, w);
    if (s.x1) out.tris.push([xb + a * 0.6, s.oy, xb - a * 0.4, s.oy - hw, xb - a * 0.4, s.oy + hw]);
    if (s.x0) out.tris.push([xa - a * 0.6, s.oy, xa + a * 0.4, s.oy - hw, xa + a * 0.4, s.oy + hw]);
    if (s.y0) out.tris.push([s.ox, ya - a * 0.6, s.ox - hw, ya + a * 0.4, s.ox + hw, ya + a * 0.4]);
    if (s.y1) out.tris.push([s.ox, yb + a * 0.6, s.ox - hw, yb - a * 0.4, s.ox + hw, yb - a * 0.4]);
    const fs = clamp(st * 0.42, 11, 30), tk = Math.min(st * 0.22, 9) + w / 2, tw = Math.max(1, w * 0.7);
    const every = Math.max(1, Math.ceil(fs * 1.5 / st));
    for (let i = Math.ceil(s.x0 / st); i * st <= s.x1; i++) {
      const x = s.ox + i * st;
      if (!i || xb - x < a * 0.7 || x - xa < a * 0.7) continue;
      L(x, s.oy - tk, x, s.oy + tk, tw);
      if (i % every === 0) out.labels.push({ t: String(i), x, y: s.oy + tk + 3, fs, align: 'center', base: 'top' });
    }
    for (let i = Math.ceil(s.y0 / st); i * st <= s.y1; i++) {
      const y = s.oy + i * st;
      if (!i || yb - y < a * 0.7 || y - ya < a * 0.7) continue;
      L(s.ox - tk, y, s.ox + tk, y, tw);
      if (i % every === 0) out.labels.push({ t: String(-i), x: s.ox - tk - 5, y, fs, align: 'right', base: 'middle' });
    }
    // A number line marks its 0 like the other numbers; axes put it in the corner.
    if (hasX && !hasY) { L(s.ox, s.oy - tk, s.ox, s.oy + tk, tw); out.labels.push({ t: '0', x: s.ox, y: s.oy + tk + 3, fs, align: 'center', base: 'top' }); }
    else if (hasY && !hasX) { L(s.ox - tk, s.oy, s.ox + tk, s.oy, tw); out.labels.push({ t: '0', x: s.ox - tk - 5, y: s.oy, fs, align: 'right', base: 'middle' }); }
    else out.labels.push({ t: '0', x: s.ox - 6, y: s.oy + 4, fs, align: 'right', base: 'top' });
    if (s.x1) out.labels.push({ t: 'x', x: xb + a * 0.2, y: s.oy + hw + 4, fs: fs * 1.15, align: 'center', base: 'top', it: true });
    if (s.y0) out.labels.push({ t: 'y', x: s.ox + hw + 6, y: ya - a * 0.2, fs: fs * 1.15, align: 'left', base: 'middle', it: true });
    return out;
  }
  function drawShapes(c, pg = page.cur) { for (const s of shapes.values()) if (s.pg === pg) drawShape(c, s); }
  function drawShape(c, s) {
    c.save();
    c.globalAlpha = 1;
    c.setLineDash([]);
    c.strokeStyle = c.fillStyle = s.color;
    c.lineWidth = s.w;
    c.lineCap = c.lineJoin = 'round';
    if (s.kind === 'text' && s.fill) { drawFill(c, s); c.restore(); return; }
    if (s.kind === 'text') {
      if (textEdit && textEdit.id === s.id) { c.restore(); return; }      // being typed into: the box shows it
      c.translate(s.x, s.y);
      if (s.rot) c.rotate(s.rot);
      c.font = `${s.fs}px ${TEXT_FONT}`;
      c.textBaseline = 'top';
      c.textAlign = 'left';
      textLines(s).forEach((l, i) => c.fillText(l, 0, (i * 1.2 + 0.1) * s.fs));
    } else if (s.kind === 'circle') {
      c.beginPath(); c.arc(s.cx, s.cy, s.r, 0, Math.PI * 2); c.stroke();
      c.beginPath(); c.arc(s.cx, s.cy, Math.max(2.5, s.w * 0.9), 0, Math.PI * 2); c.fill();
    } else if (s.kind === 'poly') {
      const p = s.pts;
      c.beginPath(); c.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
      c.closePath(); c.stroke();
    } else {
      const P = axesParts(s);
      if (s.rot) { c.translate(s.ox, s.oy); c.rotate(s.rot); c.translate(-s.ox, -s.oy); }
      for (const [x1, y1, x2, y2, lw] of P.lines) { c.lineWidth = lw; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); }
      for (const t of P.tris) { c.beginPath(); c.moveTo(t[0], t[1]); c.lineTo(t[2], t[3]); c.lineTo(t[4], t[5]); c.closePath(); c.fill(); }
      for (const l of P.labels) {
        c.font = `${l.it ? 'italic ' : ''}600 ${l.fs}px system-ui, sans-serif`;
        c.textAlign = l.align; c.textBaseline = l.base;
        c.fillText(l.t, l.x, l.y);
      }
    }
    c.restore();
  }
  // The points you can drag on a selected shape.
  // ---------- text (the teacher's): always Times New Roman, in a size the teacher picks ----------
  const TEXT_FONT = '"Times New Roman", Times, serif';
  const TEXT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 56, 64, 72, 96, 128];
  let textSize = clamp(Math.round(num(store.get('rtn-class-textsize', 28), 28)), 8, 400);
  let textEdit = null;               // the text being typed: { ta, id (null for new), x, y, fs, color, rot }
  let measCtx = null;
  // A text box (bw, its width) wraps its words at the edge, like a text box anywhere; text without one doesn't.
  const textLines = s => (s.fill ? [String(s.t)] : s.bw ? wrapText(String(s.t), s.fs, s.bw) : String(s.t).split('\n'));
  const textMeasure = new Map(), textWraps = new Map();
  function wrapText(t, fs, bw) {
    const key = fs + '|' + bw + '|' + t;
    let out = textWraps.get(key);
    if (out) return out;
    if (!measCtx) measCtx = document.createElement('canvas').getContext('2d');
    measCtx.font = `${fs}px ${TEXT_FONT}`;
    const fits = v => measCtx.measureText(v).width <= bw;
    out = [];
    for (const para of t.split('\n')) {
      let line = '';
      for (const tok of para.split(/(\s+)/)) {
        if (!tok) continue;
        if (fits(line + tok) || (!line && /^\s+$/.test(tok))) { line += tok; continue; }
        if (/^\s+$/.test(tok)) { out.push(line); line = ''; continue; }   // spaces at the edge start the next line
        if (line.trim()) out.push(line.replace(/\s+$/, ''));
        line = '';
        // A word longer than the box breaks where it reaches the edge.
        let word = tok;
        while (!fits(word) && word.length > 1) {
          let n = word.length - 1;
          while (n > 1 && !fits(word.slice(0, n))) n--;
          out.push(word.slice(0, n));
          word = word.slice(n);
        }
        line = word;
      }
      out.push(line.replace(/\s+$/, ''));
    }
    if (textWraps.size > 300) textWraps.clear();
    textWraps.set(key, out);
    return out;
  }
  // The width and height of a text shape before it is turned, in board units.
  function textDims(s) {
    if (s.fill) return [s.bw, s.bh];
    const key = s.fs + '|' + (s.bw || '') + '|' + s.t;
    let d = textMeasure.get(key);
    if (d) return d;
    if (!measCtx) measCtx = document.createElement('canvas').getContext('2d');
    measCtx.font = `${s.fs}px ${TEXT_FONT}`;
    let w = 0;
    const L = textLines(s);
    for (const l of L) w = Math.max(w, measCtx.measureText(l).width);
    d = [s.bw ? s.bw : Math.max(w, s.fs * 0.4), L.length * s.fs * 1.2];
    if (textMeasure.size > 500) textMeasure.clear();
    textMeasure.set(key, d);
    return d;
  }
  function textCorners(s) {
    const [w, h] = textDims(s);
    return [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => (s.rot ? rotP(s.x + x, s.y + y, s.x, s.y, s.rot) : [s.x + x, s.y + y]));
  }
  function textAt(x, y, pad = 0) {
    let hit = null;
    for (const s of shapes.values()) if (s.kind === 'text' && s.pg === page.cur && onLayer(s) && shapeNear(s, x, y, pad)) hit = s;
    return hit;
  }
  // Start typing at a board point, or into a text already on the board.
  // Where in a text a point on the board falls: the place between two letters nearest to it, as an index into s.t.
  function caretAt(s, x, y) {
    if (s.rot) [x, y] = rotP(x, y, s.x, s.y, -s.rot);
    const lx = x - s.x, ly = y - s.y, text = String(s.t);
    if (!measCtx) measCtx = document.createElement('canvas').getContext('2d');
    measCtx.font = `${s.fs}px ${TEXT_FONT}`;
    // Every line as shown, with where it starts in the text.
    const rows = [];
    let at = 0;
    for (const para of text.split('\n')) {
      let pos = 0;
      for (const l of s.bw ? wrapText(para, s.fs, s.bw) : [para]) {
        const i = l ? para.indexOf(l, pos) : pos;
        const start = i < 0 ? pos : i;
        rows.push({ l, start: at + start });
        pos = start + l.length;
      }
      at += para.length + 1;
    }
    if (!rows.length) return 0;
    const r = rows[clamp(Math.floor(ly / (s.fs * 1.2)), 0, rows.length - 1)];
    let best = 0, gap = Infinity;
    for (let k = 0; k <= r.l.length; k++) {
      const d = Math.abs(measCtx.measureText(r.l.slice(0, k)).width - lx);
      if (d < gap) { gap = d; best = k; }
    }
    return Math.min(text.length, r.start + best);
  }
  // sh: an existing text to type in; caret: where the cursor goes in it (all of it is selected without one);
  // word: select the word at the caret (a double click).
  function openText(x, y, sh, bw, caret = null, word = false) {
    if (sh && sh.fill) { fillOpen(sh); return; }
    if (!role.host) return;
    closeText();
    const ta = el('textarea', { class: 'text-edit', spellcheck: 'false', 'aria-label': 'Text', rows: '1' });
    ta.value = sh ? sh.t : '';
    textEdit = { ta, id: sh ? sh.id : null, x: sh ? sh.x : r2(x), y: sh ? sh.y : r2(y), fs: sh ? sh.fs : textSize, color: sh ? sh.color : me.color, rot: sh ? sh.rot || 0 : 0,
      bw: sh ? sh.bw || 0 : r2(bw || 0) };
    ta.classList.toggle('boxed', !!textEdit.bw);
    if (sh) { clearSel(); shSel = sh.id; }
    $('#app').append(ta);
    ta.addEventListener('input', placeText);
    // Opened by a click: the next quick clicks on it count on from that one (as in Word), so a double click picks the
    // word and a triple click the paragraph, even though the first click landed on the board.
    let clicks = caret != null ? { n: word ? 2 : 1, t: now() } : null;
    ta.addEventListener('pointerdown', e => {
      e.stopPropagation();
      if (!clicks || e.button !== 0) return;
      if (now() - clicks.t > 450) { clicks = null; return; }
      clicks.n++; clicks.t = now();
      e.preventDefault();
      const v = ta.value;
      let a = ta.selectionStart, b = ta.selectionEnd;
      if (clicks.n === 2) {
        const w = /[\p{L}\p{N}_'’.-]/u;
        while (a > 0 && w.test(v[a - 1])) a--;
        while (b < v.length && w.test(v[b])) b++;
      } else {
        a = v.lastIndexOf('\n', a - 1) + 1;
        b = v.indexOf('\n', b); if (b < 0) b = v.length;
      }
      ta.setSelectionRange(a, b);
    });
    ta.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); closeText(); }
    });
    ta.addEventListener('blur', () => setTimeout(() => { if (textEdit && textEdit.ta === ta && document.activeElement !== ta && !textBarFocus()) closeText(); }, 0));
    placeText();
    setTimeout(() => {
      ta.focus();
      if (!sh) return;
      if (caret == null) { ta.select(); return; }
      let a = caret, b = caret;
      if (word) {
        const v = ta.value, w = /[\p{L}\p{N}_'’.-]/u;
        while (a > 0 && w.test(v[a - 1])) a--;
        while (b < v.length && w.test(v[b])) b++;
      }
      ta.setSelectionRange(a, b);
    }, 0);
    updateTextBar();
    dirty = true;
  }
  const textBarFocus = () => !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#text-bar'));
  function placeText() {
    const t = textEdit;
    if (!t) return;
    const z = cam.z, ta = t.ta, px = t.fs * z;
    if (!measCtx) measCtx = document.createElement('canvas').getContext('2d');
    measCtx.font = `${px}px ${TEXT_FONT}`;
    const lines = t.bw ? wrapText(ta.value, t.fs, t.bw) : ta.value.split('\n');
    let w = 0;
    if (t.bw) w = t.bw * z;
    else for (const l of lines) w = Math.max(w, measCtx.measureText(l).width);
    Object.assign(ta.style, {
      left: cvL + (t.x - cam.x) * z + 'px', top: cvT + (t.y - cam.y) * z + 'px', font: `${px}px ${TEXT_FONT}`, color: t.color,
      width: (t.bw ? Math.ceil(w) : Math.ceil(Math.max(px * 1.5, w + px * 0.6))) + 'px', height: Math.ceil(Math.max(1, lines.length) * px * 1.2 + 2) + 'px',
      transform: t.rot ? `rotate(${t.rot}rad)` : '',
    });
  }
  // ---------- fill-in boxes: the teacher draws a box, and either of you types one line in it ----------
  // The words are as tall as the box (in Times New Roman, like the teacher's text), and get smaller only when they
  // would run past its right edge. The student taps it (with the pen too) to type; it goes to the teacher as typed.
  const FILL_K = 0.72, FILL_PAD = 0.18;
  const isFill = s => !!(s && s.kind === 'text' && s.fill);
  function fillFs(s, t = s.t) {
    let fs = s.bh * FILL_K;
    if (t) {
      if (!measCtx) measCtx = document.createElement('canvas').getContext('2d');
      measCtx.font = `${fs}px ${TEXT_FONT}`;
      const w = measCtx.measureText(String(t)).width, room = s.bw - s.bh * FILL_PAD * 2;
      if (w > room && room > 0) fs = Math.max(2, fs * room / w);
    }
    return fs;
  }
  function fillAt(x, y) {
    let hit = null;
    for (const s of shapes.values()) if (isFill(s) && s.pg === page.cur && onLayer(s) && shapeNear(s, x, y, 0)) hit = s;
    return hit;
  }
  function drawFill(c, s) {
    c.translate(s.x, s.y);
    if (s.rot) c.rotate(s.rot);
    c.beginPath();
    if (c.roundRect) c.roundRect(0, 0, s.bw, s.bh, Math.min(8, s.bh * 0.15)); else c.rect(0, 0, s.bw, s.bh);
    c.fillStyle = 'rgba(255,255,255,.8)'; c.fill();
    c.lineWidth = 1.5 / cam.z; c.strokeStyle = 'rgba(49,59,136,.5)'; c.stroke();
    if ((fillEdit && fillEdit.id === s.id) || !s.t) return;          // being typed into: the box on the screen shows it
    const fs = fillFs(s);
    c.font = `${fs}px ${TEXT_FONT}`; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillStyle = s.color;
    c.fillText(String(s.t), s.bh * FILL_PAD, s.bh / 2 + fs * 0.04);
  }
  let fillEdit = null;               // the fill-in box being typed in: { id, inp, t0 (the words before), sentT, timer }
  function fillOpen(s) {
    if (fillEdit && fillEdit.id === s.id) { fillEdit.inp.focus(); return; }
    fillClose();
    if (textEdit) closeText();
    const inp = el('input', { class: 'fill-edit', type: 'text', spellcheck: 'false', autocomplete: 'off', maxlength: '300', 'aria-label': 'Type here' });
    inp.value = String(s.t || '');
    fillEdit = { id: s.id, inp, t0: inp.value, sentT: 0, timer: 0 };
    $('#app').append(inp);
    inp.addEventListener('input', () => { fillType(); placeFill(); });
    inp.addEventListener('pointerdown', e => e.stopPropagation());
    inp.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); fillClose(); }
    });
    inp.addEventListener('blur', () => setTimeout(() => { if (fillEdit && fillEdit.inp === inp && document.activeElement !== inp) fillClose(); }, 0));
    placeFill();
    setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 0);
    dirty = true;
  }
  function placeFill() {
    const f = fillEdit;
    if (!f) return;
    const s = shapes.get(f.id);
    if (!isFill(s) || s.pg !== page.cur) { fillClose(); return; }
    const z = cam.z, fs = fillFs(s, f.inp.value);
    Object.assign(f.inp.style, {
      left: cvL + (s.x - cam.x) * z + 'px', top: cvT + (s.y - cam.y) * z + 'px', width: s.bw * z + 'px', height: s.bh * z + 'px',
      font: `${fs * z}px ${TEXT_FONT}`, color: s.color, padding: `0 ${s.bh * FILL_PAD * z}px`, transform: s.rot ? `rotate(${s.rot}rad)` : '',
    });
  }
  const fillText = f => f.inp.value.replace(/[\r\n]+/g, ' ').slice(0, 300);
  // As it is typed: the teacher's board sends it on to the student; a student's goes to the teacher (a few a second).
  function fillType() {
    const f = fillEdit, s = f && shapes.get(f.id);
    if (!s) return;
    s.t = fillText(f);
    clearTimeout(f.timer);
    const go = () => {
      f.sentT = Date.now();
      const s2 = shapes.get(f.id);
      if (!s2) return;
      if (role.host) shNet.put(s2); else if (student.connected) send({ t: 'filltext', id: s2.id, text: s2.t });
    };
    if (Date.now() - f.sentT > 120) go(); else f.timer = setTimeout(go, 120);
  }
  function fillClose() {
    const f = fillEdit;
    if (!f) return;
    fillEdit = null;
    clearTimeout(f.timer);
    f.inp.remove();
    const s = shapes.get(f.id);
    if (s) {
      s.t = fillText(f);
      if (role.host) {
        shNet.put(s);
        if (s.t !== f.t0) pushUndo({ type: 'shapes', before: [{ id: s.id, sh: { ...shCopy(s), t: f.t0 } }], after: [{ id: s.id, sh: shCopy(s) }] });
        save();
      } else if (student.connected) send({ t: 'filltext', id: s.id, text: s.t });
    }
    dirty = true;
  }
  // The teacher's Fill-in box tool: drag out the box (its height sets how big the words are).
  function fboxDone(a) {
    const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), w = Math.abs(a.b[0] - a.a[0]), h = Math.abs(a.b[1] - a.a[1]);
    if (w * cam.z < 16 || h * cam.z < 10) { toast('Drag out the box: how tall it is sets how big the words are.'); return; }
    const s = cleanShape({ kind: 'text', fill: 1, id: 'S' + randCode(8), pg: page.cur, ly: curLayer(), lv: a.lv, x: x0, y: y0, bw: w, bh: h, fs: h * FILL_K, t: '', color: COLORS[0][0], w: 1 });
    if (!s) return;
    shapes.set(s.id, s);
    shNet.put(s);
    pushUndo({ type: 'shapes', before: [{ id: s.id, sh: null }], after: [{ id: s.id, sh: shCopy(s) }] });
    save();
    dirty = true;
  }
  // A new text box: as wide as was dragged across, or (after a click) as wide as fits on the screen, within reason.
  function tboxDone(a) {
    const k = (a.inp || MOUSE).k, pen = !!(a.inp && a.inp.pen);
    const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), w = Math.abs(a.b[0] - a.a[0]);
    if (w / k >= 16) { openText(x0, y0, null, Math.max(w, textSize * 2)); return; }
    const right = pen && rm.view ? rm.view.x + rm.view.w - 24 * k : toWorld(W - 24, 0)[0];
    openText(a.a[0], a.a[1], null, clamp(right - a.a[0], textSize * 5, textSize * 22));
  }
  // Done typing: the text goes on the board (or changes, or goes away if it was emptied).
  function closeText() {
    const t = textEdit;
    if (!t) return;
    textEdit = null;
    const text = t.ta.value.replace(/\s+$/, '');
    t.ta.remove();
    if (t.id) {
      const s = shapes.get(t.id);
      // The words or the size changed (a size picked while typing belongs to the text, not only the box).
      if (s && (text !== s.t || t.fs !== s.fs)) {
        const before = shCopy(s);
        if (!text.trim()) { shApply([{ id: s.id, sh: null }]); pushUndo({ type: 'shapes', before: [{ id: s.id, sh: before }], after: [{ id: s.id, sh: null }] }); }
        else { s.t = text; s.fs = t.fs; shNet.put(s); save(); pushUndo({ type: 'shapes', before: [{ id: s.id, sh: before }], after: [{ id: s.id, sh: shCopy(s) }] }); }
      }
    } else if (text.trim()) {
      const s = cleanShape({ kind: 'text', id: 'S' + randCode(8), pg: page.cur, ly: curLayer(), lv: lvAt(t.x + 1, t.y + 1), x: t.x, y: t.y, t: text, fs: t.fs, color: t.color, w: 1, ...(t.bw ? { bw: t.bw } : {}) });
      if (s) {
        shapes.set(s.id, s);
        shNet.put(s);
        pushUndo({ type: 'shapes', before: [{ id: s.id, sh: null }], after: [{ id: s.id, sh: shCopy(s) }] });
        save();
      }
    }
    updateTextBar();
    dirty = true;
  }
  // The size picker, above the toolbar while the text tool is on, or a text is being typed or is selected.
  function selText() { const s = shSel && shapes.get(shSel); return s && s.kind === 'text' ? s : null; }
  function updateTextBar() {
    const bar = $('#text-bar');
    if (!bar) return;
    const on = role.host && (me.tool === 'text' || !!textEdit || (!!selText() && !selText().fill));
    bar.hidden = !on;
    if (!on) return;
    const s = selText(), v = textEdit ? textEdit.fs : s ? s.fs : textSize;
    const sel = $('#tx-size');
    if (![...sel.options].some(o => +o.value === Math.round(v))) {
      for (const o of [...sel.options]) if (o.dataset.extra) o.remove();
      const o = el('option', { value: String(Math.round(v)), 'data-extra': '1' }, String(Math.round(v)));
      sel.append(o);
    }
    sel.value = String(Math.round(v));
    positionPop(bar);
  }
  function setTextSize(v) {
    v = clamp(Math.round(v), 6, 600);
    if (textEdit) { textEdit.fs = v; placeText(); textEdit.ta.focus(); }
    else if (selText()) {
      const s = selText(), before = shCopy(s);
      s.fs = v; shNet.put(s); save();
      pushUndo({ type: 'shapes', before: [{ id: s.id, sh: before }], after: [{ id: s.id, sh: shCopy(s) }] });
    }
    if (!selText() || textEdit) { textSize = v; store.set('rtn-class-textsize', v); }
    updateTextBar();
    dirty = true;
  }
  function stepTextSize(d) {
    const v = textEdit ? textEdit.fs : selText() ? selText().fs : textSize;
    const next = d > 0 ? TEXT_SIZES.find(z => z > v + 0.5) : [...TEXT_SIZES].reverse().find(z => z < v - 0.5);
    setTextSize(next || (d > 0 ? v * 1.25 : v / 1.25));
  }
  function buildTextBar() {
    const sel = $('#tx-size');
    for (const z of TEXT_SIZES) sel.append(el('option', { value: String(z) }, String(z)));
    sel.addEventListener('change', () => setTextSize(+sel.value));
    $('#tx-smaller').addEventListener('click', () => stepTextSize(-1));
    $('#tx-bigger').addEventListener('click', () => stepTextSize(1));
    $('#text-bar').addEventListener('pointerdown', e => { e.stopPropagation(); if (e.target.tagName !== 'SELECT') e.preventDefault(); });
    $('#fill-add').addEventListener('click', () => { closePops(); setTool('fill'); toast('Drag out a box for your student to type in: how tall it is sets how big the words are. Tap a box to type in it yourself. With the window tool (W), drag it to move it, or its corner dot to resize it.', 7000); });
    $('#text-add').addEventListener('click', () => { closePops(); setTool('text'); toast('Drag across where the text box goes (or just click), then type: the words wrap at its edge. With the window tool (W), drag it to move it, drag the dot on its right to make it wider or narrower, or click in it to type.', 7000); });
    $('#snip-add').addEventListener('click', () => { closePops(); snipBack = tgt().tool === 'snip' ? snipBack : tgt().tool; setTool('snip'); toast('Drag a box round what you want: it is copied to your clipboard as a picture.', 5000); });
    for (const b of $$('[data-region]')) b.addEventListener('click', () => { regionFree = b.dataset.region === 'free'; store.set('rtn-class-region', regionFree ? 'free' : 'box'); markRegion(); });
    markRegion();
    const how = () => (regionFree ? 'Draw a loop round' : 'Drag a box round');
    $('#cover-add').addEventListener('click', () => { closePops(); regionTool('cover'); toast(`${how()} the writing to hide it from your student. It shows faded to you, with a Reveal button.`, 5000); });
    cardHow = () => toast('Drag a box round part of the board to make a card (on a card, too). Tap a card to open, close or delete it; drag an open card\'s corners for more room.', 6000);
    for (const b of $$('#card-menu button')) b.addEventListener('click', () => {
      const m = cardMenu;
      cardMenuHide();
      const c = m && cards.get(m.id);
      if (!c) return;
      if (b.dataset.k === 'open') cardOpen(c, !cdOpen(c));
      else if (b.dataset.k === 'del') cardDelete(c.id);
    });
    wireTT();
  }

  // ---------- times-table cards (0 to 12) ----------
  // The teacher picks facts on a 13 × 13 table, colored by how the student did in the classroom's last few sessions.
  // Start shuffles them into a stack; the top card shows to everyone. The teacher flips it, then marks it: Correct
  // sends it to the back of the stack, Wrong puts it one card back (it comes again after the next). End stops.
  let tt = null;                                   // { stack: [[a, b], …], flip, right, wrong, at: {pg, x, y, w, h} } (the teacher's)
  let ttSel = new Set(store.get('rtn-class-tt-sel', []).filter(k => /^\d+x\d+$/.test(k)));
  // The card showing, as both screens draw it on the board: { pg, x, y, w, h, a, b, flip, ft } (ft: when it last flipped).
  let ttCard = null;
  const ttWire = () => (tt && tt.stack.length ? { ...tt.at, a: tt.stack[0][0], b: tt.stack[0][1], flip: tt.flip } : null);
  function ttShow(s) {
    const was = ttCard;
    ttCard = s ? { ...s, ft: was && was.a === s.a && was.b === s.b && !was.flip !== !s.flip ? now() : 0 } : null;
    if (role.host && tt) $('#tt-count').textContent = `${tt.stack.length} card${tt.stack.length === 1 ? '' : 's'} · ${tt.right} right · ${tt.wrong} wrong`;
    dirty = true;
  }
  function ttSend() { const s = ttWire(); ttShow(s); hostBroadcast({ t: 'tt', s }); }
  const ttIn = (x, y) => !!ttCard && ttCard.pg === page.cur && x >= ttCard.x && x <= ttCard.x + ttCard.w && y >= ttCard.y && y <= ttCard.y + ttCard.h;
  const TT_R = 340 / 190;                          // a card's width over its height
  // The teacher's size handle, on the card's bottom-right corner.
  const ttGrip = (x, y) => !!ttCard && ttCard.pg === page.cur && Math.hypot(x - ttCard.x - ttCard.w, y - ttCard.y - ttCard.h) <= 12 / cam.z;
  // Drawn on the board like anything else on the page: it pans and zooms with it. Flipping turns it over (0.4 s).
  function drawTT(c) {
    const k = ttCard;
    if (!k || k.pg !== page.cur) return;
    const z = c.getTransform().a || 1, p = k.ft ? Math.min(1, (now() - k.ft) / 400) : 1;
    if (p < 1) dirty = true;
    const back = p < 0.5 ? !k.flip : k.flip, sx = Math.max(0.02, Math.abs(Math.cos(p * Math.PI)));
    c.save();
    c.translate(k.x + k.w / 2, k.y + k.h / 2);
    c.scale(sx, 1);
    const r = k.h * 0.1;
    c.beginPath(); c.roundRect(-k.w / 2, -k.h / 2, k.w, k.h, r);
    c.shadowColor = 'rgba(29,27,46,.3)'; c.shadowBlur = 16 * (z > 0.2 ? dpr : 0.3); c.shadowOffsetY = 5 * (z > 0.2 ? dpr : 0.3);
    c.fillStyle = back ? '#f3f7ff' : '#fff';
    c.fill();
    c.shadowColor = 'transparent';
    c.lineWidth = 2 / z * dpr; c.strokeStyle = '#d9dbea'; c.stroke();
    const txt = back ? `${k.a} × ${k.b} = ${k.a * k.b}` : `${k.a} × ${k.b}`;
    let fs = k.h * (back ? 0.24 : 0.28);
    c.font = `700 ${fs}px system-ui, sans-serif`;
    const tw = c.measureText(txt).width;
    if (tw > k.w * 0.86) { fs *= k.w * 0.86 / tw; c.font = `700 ${fs}px system-ui, sans-serif`; }
    c.fillStyle = '#1d1b2e'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(txt, 0, fs * 0.04);
    c.restore();
    if (role.host && tt && c === ctx && p >= 1) {
      // Drag this corner to make the card bigger or smaller.
      c.beginPath(); c.arc(k.x + k.w, k.y + k.h, 6 / z * dpr, 0, Math.PI * 2);
      c.fillStyle = '#fff'; c.fill();
      c.lineWidth = 2 / z * dpr; c.strokeStyle = '#313b88'; c.stroke();
    }
  }
  // The teacher's buttons, under the card on the board (they go where it goes).
  function placeTTCtl() {
    const bar = $('#tt-ctl');
    if (!bar) return;
    const k = ttCard, on = !!(k && tt && k.pg === page.cur);
    bar.hidden = !on;
    if (!on) return;
    bar.style.left = Math.round((k.x + k.w / 2 - cam.x) * cam.z + cvL - bar.offsetWidth / 2) + 'px';
    bar.style.top = Math.round((k.y + k.h - cam.y) * cam.z + cvT + 10) + 'px';
  }
  function ttDraw() {
    const stats = hostOpts && hostOpts.facts ? hostOpts.facts.stats() : {}, grid = $('#tt-grid');
    const days = hostOpts && hostOpts.facts ? hostOpts.facts.days() : 0;
    $('#tt-heat').textContent = hostOpts && hostOpts.facts ? `Colors show how your student did in the last ${days} session${days === 1 ? '' : 's'}.` : '';
    $('#tt-key').hidden = !(hostOpts && hostOpts.facts);
    const cells = [el('span', { class: 'tt-x' }, '×')];
    const head = (txt, keys, label) => {
      const b = el('button', { type: 'button', class: 'tt-hd', title: label }, String(txt));
      b.addEventListener('click', () => { const all = keys.every(k => ttSel.has(k)); for (const k of keys) if (all) ttSel.delete(k); else ttSel.add(k); ttDraw(); });
      return b;
    };
    const R13 = [...Array(13).keys()];
    for (const b of R13) cells.push(head(b, R13.map(a => `${a}x${b}`), `Every fact × ${b}`));
    for (const a of R13) {
      cells.push(head(a, R13.map(b => `${a}x${b}`), `Every fact ${a} ×`));
      for (const b of R13) {
        const k = `${a}x${b}`, st = stats[k], n = st ? st[0] + st[1] : 0, p = n ? st[0] / n : -1;
        const lvl = n ? (p >= 0.8 ? 3 : p >= 0.5 ? 2 : 1) : 0;
        const c = el('button', { type: 'button', class: `tt-c tt-k${lvl}`, 'aria-pressed': String(ttSel.has(k)), 'data-k': k, 'data-a': String(a), 'data-b': String(b),
          title: `${a} × ${b} = ${a * b}${n ? ` · ${st[0]} of ${n} right` : ''}` }, String(a * b));
        cells.push(c);
      }
    }
    grid.replaceChildren(...cells);
    ttPickHide();
    ttCount();
  }
  // Dragging across the table marks a block of squares; letting go asks whether to include them or leave them out.
  // A click without a drag turns one square on or off.
  let ttDrag = null, ttPick = null;
  const ttRect = (s, e) => {
    const out = [];
    for (let a = Math.min(s.a, e.a); a <= Math.max(s.a, e.a); a++) for (let b = Math.min(s.b, e.b); b <= Math.max(s.b, e.b); b++) out.push(`${a}x${b}`);
    return out;
  };
  const ttMark = keys => { const on = new Set(keys); for (const c of $$('#tt-grid .tt-c')) c.classList.toggle('tt-drag', on.has(c.dataset.k)); };
  function ttPickHide() { ttPick = null; const p = $('#tt-pick'); if (p) p.hidden = true; ttMark([]); }
  function ttSet(keys, on) {
    for (const k of keys) if (on) ttSel.add(k); else ttSel.delete(k);
    for (const c of $$('#tt-grid .tt-c')) c.setAttribute('aria-pressed', String(ttSel.has(c.dataset.k)));
    ttCount();
  }
  function ttPickShow(keys, x, y) {
    ttPick = keys;
    const d = $('#tt-dlg'), bar = $('#tt-pick'), r = d.getBoundingClientRect(), all = keys.every(k => ttSel.has(k)), none = !keys.some(k => ttSel.has(k));
    $('#tt-pick-n').textContent = `${keys.length} facts`;
    $('#tt-in').disabled = all; $('#tt-out').disabled = none;
    bar.hidden = false;
    const bw = bar.offsetWidth, bh = bar.offsetHeight, top = y - r.top + 16;
    bar.style.left = clamp(x - r.left - bw / 2, 8, r.width - bw - 8) + 'px';
    bar.style.top = d.scrollTop + (top + bh > r.height - 8 ? y - r.top - bh - 16 : top) + 'px';
    (all ? $('#tt-out') : $('#tt-in')).focus();
  }
  function ttCount() {
    store.set('rtn-class-tt-sel', [...ttSel]);
    $('#tt-n').textContent = ttSel.size ? `${ttSel.size} card${ttSel.size === 1 ? '' : 's'}` : 'None picked';
    $('#tt-go').disabled = !ttSel.size;
  }
  function wireTT() {
    const d = $('#tt-dlg');
    if (!d || d.dataset.wired) return;
    d.dataset.wired = '1';
    $('#tt-add').addEventListener('click', () => { closePops(); ttDraw(); d.showModal(); });
    $('#tt-close').addEventListener('click', () => d.close());
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    d.addEventListener('keydown', e => e.stopPropagation());
    const grid = $('#tt-grid'), at = e => { const c = document.elementFromPoint(e.clientX, e.clientY); return c && c.closest ? c.closest('#tt-grid .tt-c') : null; };
    grid.addEventListener('pointerdown', e => {
      const c = e.target.closest('.tt-c');
      if (!c || e.button !== 0) return;
      e.preventDefault();
      ttPickHide();
      const s = { a: +c.dataset.a, b: +c.dataset.b };
      ttDrag = { s, e: s, id: e.pointerId };
      try { grid.setPointerCapture(e.pointerId); } catch { /* fine: the drag still follows the pointer over the grid */ }
      ttMark([c.dataset.k]);
    });
    grid.addEventListener('pointermove', e => {
      if (!ttDrag || e.pointerId !== ttDrag.id) return;
      const c = at(e);
      if (!c || (+c.dataset.a === ttDrag.e.a && +c.dataset.b === ttDrag.e.b)) return;
      ttDrag.e = { a: +c.dataset.a, b: +c.dataset.b };
      ttMark(ttRect(ttDrag.s, ttDrag.e));
    });
    const up = e => {
      if (!ttDrag || e.pointerId !== ttDrag.id) return;
      const keys = ttRect(ttDrag.s, ttDrag.e);
      ttDrag = null;
      if (e.type === 'pointercancel') { ttMark([]); return; }
      if (keys.length === 1) { ttMark([]); ttSet(keys, !ttSel.has(keys[0])); return; }
      ttPickShow(keys, e.clientX, e.clientY);
    };
    grid.addEventListener('pointerup', up);
    grid.addEventListener('pointercancel', up);
    // From the keyboard (Enter or Space on a square): one square on or off.
    grid.addEventListener('click', e => { const c = e.target.closest('.tt-c'); if (c && e.detail === 0) ttSet([c.dataset.k], !ttSel.has(c.dataset.k)); });
    $('#tt-in').addEventListener('click', () => { if (ttPick) ttSet(ttPick, true); ttPickHide(); });
    $('#tt-out').addEventListener('click', () => { if (ttPick) ttSet(ttPick, false); ttPickHide(); });
    // Escape, or a click anywhere else, lets the marked squares go without changing them.
    d.addEventListener('cancel', e => { if (ttPick) { e.preventDefault(); ttPickHide(); } });
    d.addEventListener('pointerdown', e => { if (ttPick && !e.target.closest('#tt-pick, #tt-grid')) ttPickHide(); });
    $('#tt-none').addEventListener('click', () => { ttSel.clear(); ttDraw(); });
    $('#tt-all').addEventListener('click', () => { for (let a = 0; a <= 12; a++) for (let b = 0; b <= 12; b++) ttSel.add(`${a}x${b}`); ttDraw(); });
    $('#tt-go').addEventListener('click', () => {
      const stack = [...ttSel].map(k => k.split('x').map(Number));
      for (let i = stack.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [stack[i], stack[j]] = [stack[j], stack[i]]; }
      if (!stack.length) return;
      // On the page, in the middle of what the student sees (or, with no student here, of what the teacher sees).
      const sv = boxList().map(st => st.view)[0];
      const vx = sv ? sv.x : cam.x, vy = sv ? sv.y : cam.y, vw = sv ? sv.w : W / cam.z, vh = sv ? sv.h : H / cam.z;
      const sw = num(store.get('rtn-class-tt-w', 0));          // the size the teacher last made it (as at 100% zoom)
      const w = r2(Math.min(PAGE_W, sw > 0 ? sw : 544)), h = r2(w / TT_R);
      const at = ttCard && ttCard.pg === page.cur ? { pg: ttCard.pg, x: ttCard.x, y: ttCard.y, w: ttCard.w, h: ttCard.h }
        : { pg: page.cur, x: r2(vx + vw / 2 - w / 2), y: r2(vy + vh / 2 - h / 2), w, h };
      tt = { stack, flip: false, right: 0, wrong: 0, at };
      d.close();
      ttSend();
    });
    $('#tt-turn').addEventListener('click', () => { if (!tt) return; tt.flip = !tt.flip; ttSend(); });
    const mark = ok => {
      if (!tt || !tt.stack.length) return;
      const [a, b] = tt.stack.shift();
      if (ok) { tt.right++; tt.stack.push([a, b]); } else { tt.wrong++; tt.stack.splice(Math.min(1, tt.stack.length), 0, [a, b]); }
      tt.flip = false;
      if (hostOpts && hostOpts.facts) hostOpts.facts.record(a, b, ok);
      ttSend();
    };
    $('#tt-ok').addEventListener('click', () => mark(true));
    $('#tt-miss').addEventListener('click', () => mark(false));
    $('#tt-end').addEventListener('click', () => {
      if (!tt) return;
      const r = tt.right, w = tt.wrong;
      tt = null;
      ttSend();
      if (r + w) toast(`Times-table cards: ${r} right, ${w} wrong.`, 3500);
    });
  }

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
  const covers = new Map();          // id -> { id, pg, poly }
  const coverFades = new Map();      // id -> { c, t0 }: revealed, fading away on a student's screen
  // id -> { id, pg, pa: the card it is on ('' for the board), r0: the box [x, y, w, h], r1: its open size (always round
  // the box), ot / os: open for the teacher / for the student, anim: { from, t0 } while it grows or shrinks }
  const cards = new Map();
  let regionFree = store.get('rtn-class-region', 'box') === 'free', regionBack = 'pen';
  function markRegion() { for (const b of $$('[data-region]')) b.setAttribute('aria-pressed', String((b.dataset.region === 'free') === regionFree)); }
  function regionTool(t) {
    if (!['cover', 'card'].includes(tgt().tool)) regionBack = tgt().tool;
    setTool(t);
  }
  const cleanPoly = p => { const a = numArr(p).slice(0, 4000).map(r2); return a.length >= 6 && a.length % 2 === 0 ? a : null; };
  function cleanCover(o) {
    if (!o || typeof o !== 'object') return null;
    const id = cleanKey(o.id), poly = cleanPoly(o.poly);
    return id && poly ? { id, pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1), poly } : null;
  }
  // The smallest box holding both r and b.
  const holdBox = (r, b) => {
    const x0 = Math.min(r[0], b[0]), y0 = Math.min(r[1], b[1]);
    return [x0, y0, Math.max(r[0] + r[2], b[0] + b[2]) - x0, Math.max(r[1] + r[3], b[1] + b[3]) - y0].map(r2);
  };
  function cleanCard(o) {
    if (!o || typeof o !== 'object') return null;
    const id = cleanKey(o.id), r0 = cleanRect(o.r0);
    if (!id || !r0) return null;               // the old two-sided cards are gone
    const pa = cleanKey(o.pa);
    return { id, pg: clamp(Math.round(num(o.pg)), 0, MAX_PAGES - 1), pa: pa === id ? '' : pa, r0, r1: holdBox(cleanRect(o.r1) || r0, r0),
      ot: !!o.ot, os: !!o.os, anim: null };
  }
  const cardWire = c => ({ id: c.id, pg: c.pg, pa: c.pa, r0: c.r0, r1: c.r1, ot: c.ot, os: c.os });
  // A student may open, close and resize cards unless the teacher turned that off (in their Limits).
  const cardUse = () => role.host || locks.cardUse !== false;
  const cdOpen = c => (role.host ? c.ot : c.os);
  const cdRectL = c => (cdOpen(c) ? c.r1 : c.r0);       // where it is (for the tools)
  const CD_MS = 260;
  // Where it is drawn: on its way from its old size to its new one.
  function cdRect(c) {
    const want = cdRectL(c), a = c.anim;
    if (!a) return want;
    const q = (now() - a.t0) / CD_MS;
    if (q >= 1) { c.anim = null; return want; }
    dirty = true;
    if (q <= 0) return a.from;
    const e = q * q * (3 - 2 * q);
    return a.from.map((v, i) => v + (want[i] - v) * e);
  }
  // The cards on this page by what they are on ('' for the board), each list in the order they are drawn.
  function cardTree() {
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
  function lvAt(x, y) {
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
  function lvOf(o) {
    let v = o.lv;
    if (o.n && o.im) { const im = images.get(o.im); if (im) v = im.lv; }
    return v && cards.has(v) ? v : '';
  }
  // The cards a card is on, outermost first; the cards on it, and on those, and so on.
  function cdAnc(c) {
    const out = [], seen = new Set([c.id]);
    let p = c.pa;
    while (p && cards.has(p) && !seen.has(p)) { seen.add(p); const k = cards.get(p); out.unshift(k); p = k.pa; }
    return out;
  }
  function cdDesc(id) {
    const out = [], seen = new Set([id]);
    const walk = p => { for (const c of cards.values()) if (c.pa === p && !seen.has(c.id)) { seen.add(c.id); out.push(c); walk(c.id); } };
    walk(id);
    return out;
  }
  // Cards opening or closing ([card, open for the teacher, open for the student]). What changes on this screen grows
  // or shrinks: when closing, the innermost cards first; when opening, the outermost.
  function cdApply(list) {
    const moving = [];
    for (const [c, ot, os] of list) {
      const was = cdOpen(c), from = cdRect(c);
      c.ot = !!ot; c.os = !!os;
      if (cdOpen(c) !== was) moving.push({ c, from, open: cdOpen(c), d: cdAnc(c).length });
    }
    dirty = true;                 // (the teacher sees a card the student opened, even when nothing moves here)
    if (!moving.length) return;
    const ds = moving.map(m => m.d), lo = Math.min(...ds), hi = Math.max(...ds);
    for (const m of moving) m.c.anim = { from: m.from, t0: now() + (m.open ? m.d - lo : hi - m.d) * CD_MS };
    if (cardMenu && !cards.has(cardMenu.id)) cardMenuHide();
    dirty = true;
  }
  // Open or close a card from this screen. The teacher's goes for both of them; a student's, for the student only.
  // Closing a card closes the cards on it too.
  function cardOpen(c, open) {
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
  function cardStates(l) {
    const list = [];
    for (const v of Array.isArray(l) ? l.slice(0, 2000) : []) { const c = Array.isArray(v) && cards.get(String(v[0])); if (c) list.push([c, v[1], v[2]]); }
    cdApply(list);
  }
  // An open card's size: round its box, on the page, and inside the card it is on.
  function cdFit(r, c) {
    const p = c.pa && cards.get(c.pa), b = p ? p.r1 : [0, 0, PAGE_W, PAGE_H], q = holdBox(r, c.r0);
    const x0 = Math.max(b[0], q[0]), y0 = Math.max(b[1], q[1]), x1 = Math.min(b[0] + b[2], q[0] + q[2]), y1 = Math.min(b[1] + b[3], q[1] + q[3]);
    return holdBox([x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0)], c.r0);
  }
  function cardSendR1(c) {
    const m = { t: 'cardr1', id: c.id, r1: c.r1 };
    if (role.host) { hostBroadcast(m); save(); } else if (student.connected) send(m);
  }
  // Dragging corner h of an open card (0 the top left, then clockwise): the opposite corner stays put.
  function cardResize(a, x, y) {
    const c = a.c;
    if (!cards.has(c.id) || !cdOpen(c)) return;
    const r = a.r, fx = a.h === 1 || a.h === 2 ? r[0] : r[0] + r[2], fy = a.h >= 2 ? r[1] : r[1] + r[3];
    c.r1 = cdFit([Math.min(fx, x), Math.min(fy, y), Math.abs(x - fx), Math.abs(y - fy)], c);
    dirty = true;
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
  const cdHandles = st => (role.host ? st.tool === 'card' : cardUse());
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
  function cdGrab(x, y, k) {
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
    if (cps.s.length) net.add(cps.s);
    for (const im of cps.i) imgNet.put(im);
    for (const s of cps.h) shNet.put(s);
    imgsChanged();
    // It opens, ready for more room (unless it was made on a closed card).
    if (!par || cdOpen(par)) cardOpen(c, true);
    save();
    return true;
  }
  // Move things onto card `to` ('' for the board): m.s strokes, m.i pictures, m.h shapes, m.k cards (by id).
  function lvSet(to, m) {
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
  function cardDelete(id) {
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
    if (gone.s.length) net.remove(gone.s);
    if (gone.i.length) imgNet.del(gone.i);
    if (gone.h.length) shNet.del(gone.h);
    hostBroadcast({ t: 'carddel', ids: [id] });
    clearSel();
    imgsChanged();
    save();
    dirty = true;
    toast(to ? 'Deleted the card. What was on it is back on the card it was on.' : 'Deleted the card. What was on it is back on the board.', 3500);
  }
  function regionPoly(a) {
    if (a.poly && a.poly.length >= 6) return a.poly.map(r2);
    const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), x1 = Math.max(a.a[0], a.b[0]), y1 = Math.max(a.a[1], a.b[1]);
    return [x0, y0, x1, y0, x1, y1, x0, y1].map(r2);
  }
  function regionDone(a, tl) {
    dirty = true;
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
      fromPen = a.byPen;
      try { setTool(regionBack || 'pen'); } finally { fromPen = false; }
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
    dirty = true;
  }
  const polyBB = p => {                     // [x0, y0, x1, y1]
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 1 < p.length; i += 2) { b[0] = Math.min(b[0], p[i]); b[1] = Math.min(b[1], p[i + 1]); b[2] = Math.max(b[2], p[i]); b[3] = Math.max(b[3], p[i + 1]); }
    return b;
  };
  // The card tool's menu for one card, beside it (on the board: it moves with it).
  var cardMenu = null;                 // { id, x, y } in board units (var: setTool can run before this line)
  var cardHow = () => {};              // the Cards tool's how-to (filled in with the toolbar)
  function cardMenuShow(id, x, y) {
    const m = $('#card-menu'), c = cards.get(id);
    if (!c) return;
    cardMenu = { id, x, y };
    const open = cdOpen(c);
    $('.card-m-t', m).textContent = open ? 'This card is open' : c.os ? "Open on your student's screen" : 'This card';
    $('.card-m-open', m).textContent = open ? 'Close it' : 'Open it';
    m.hidden = false;
    placeCardMenu();
    dirty = true;
  }
  function cardMenuHide() { cardMenu = null; const m = $('#card-menu'); if (m) m.hidden = true; }
  function placeCardMenu() {
    const m = $('#card-menu');
    if (!cardMenu || m.hidden) return;
    const c = cards.get(cardMenu.id);
    if (!c) { cardMenuHide(); return; }
    const r = m.getBoundingClientRect(), g = 12, b = cdRect(c);
    // Beside its right edge, level with its top; else beside its left edge; else beside the tap.
    let x = (b[0] + b[2] - cam.x) * cam.z + g, y = (b[1] - cam.y) * cam.z;
    if (x + r.width > W - 8) x = (b[0] - cam.x) * cam.z - g - r.width;
    if (x < 8) { x = (cardMenu.x - cam.x) * cam.z + g; y = (cardMenu.y - cam.y) * cam.z - r.height / 2; }
    m.style.left = clamp(x, 8, Math.max(8, W - r.width - 8)) + cvL + 'px';
    m.style.top = clamp(y, 8, Math.max(8, H - r.height - 8)) + cvT + 'px';
  }
  function polyPath(c, p) {
    c.beginPath();
    c.moveTo(p[0], p[1]);
    for (let i = 2; i + 1 < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
    c.closePath();
  }
  // What is on each card (and on the board, ''), on this page: { imgs, shs, loose }.
  function lvBuckets(ink) {
    const B = new Map(), get = lv => { let b = B.get(lv); if (!b) B.set(lv, b = { imgs: [], shs: [], loose: [] }); return b; };
    for (const im of images.values()) if (im.pg === page.cur) get(lvOf(im)).imgs.push(im);
    for (const s of shapes.values()) if (s.pg === page.cur) get(lvOf(s)).shs.push(s);
    for (const s of ink.loose) get(lvOf(s)).loose.push(s);
    return B;
  }
  // What is on one card (or the board), layer by layer: each picture with the writing on it (cut off at the
  // picture's edges), the shapes, the writing; then the cards on it.
  function drawLevel(c, v, minW, only, lv, ink, B, kids) {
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
    const z = c.getTransform().a || 1, px = c === ctx ? dpr : 1, big = cdOpen(k) || !!k.anim;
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
    if (c === ctx && cdOpen(k) && !k.anim && handlesOn()) drawCdHandles(c, k);
    if (c === ctx && !cdOpen(k) && !k.anim && !role.host && cardUse()) drawCdOpenBtn(c, k);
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
    if (ghostCv.width !== cv.width || ghostCv.height !== cv.height) { ghostCv.width = cv.width; ghostCv.height = cv.height; }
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
      c.setLineDash([7 * dpr / z, 5 * dpr / z]); c.lineWidth = 1.5 * dpr / z; c.strokeStyle = 'rgba(49,59,136,.75)';
      c.strokeRect(r[0], r[1], r[2], r[3]);
      c.restore();
    }
  }
  function drawCardsCovers(c, minW) {
    const z = c.getTransform().a || 1;              // canvas pixels per board unit here
    if (c === ctx && role.host && cards.size) drawGhosts(c, minW);
    const t = now();
    const cover = (v, a) => {
      c.save();
      polyPath(c, v.poly);
      if (role.host) {
        c.fillStyle = 'rgba(110,100,170,.16)'; c.fill();
        c.setLineDash([8 / z * dpr, 5 / z * dpr]); c.lineWidth = 2 / z * dpr; c.strokeStyle = 'rgba(90,80,150,.85)'; c.stroke();
      } else {
        c.globalAlpha = a;
        c.fillStyle = '#e6e3f0'; c.fill();
        c.lineWidth = 1.5 / z * dpr; c.strokeStyle = '#b9b4d0'; c.stroke();
        const b = polyBB(v.poly), s = Math.min(b[2] - b[0], b[3] - b[1]) * 0.45;
        if (s * z / dpr > 14) {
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
      dirty = true;
    }
  }
  // The teacher's Reveal button at the top right of each hidden area on the page showing.
  function placeCoverBtns() {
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
      b.style.left = Math.round(clamp((bb[2] - cam.x) * cam.z + cvL - b.offsetWidth, 4, innerWidth - b.offsetWidth - 4)) + 'px';
      b.style.top = Math.round(Math.max((bb[1] - cam.y) * cam.z + cvT - b.offsetHeight - 4, cvT + 4)) + 'px';
    }
  }

  // ---------- snip: drag a box on the board, and a picture of it goes to the clipboard ----------
  let snipBack = 'pen';
  // The teacher page asking for a picture of part of the board (the skill checker): { free, resolve }.
  let capture = null;
  function startCapture(o = {}) {
    return new Promise(res => {
      if (capture) capture.resolve(null);
      if (tgt().tool !== 'snip') snipBack = tgt().tool;
      capture = { free: !!o.free, resolve: res };
      setTool('snip');
      dirty = true;
    });
  }
  function endCapture() {
    const cap = capture;
    capture = null;
    if (cap) { cap.resolve(null); if (tgt().tool === 'snip') setTool(snipBack || 'pen'); }
  }
  // A box or loop for the skill check is free form when the Skill check window says so; a snip, when the teacher page asked.
  const snipFree = t => (t === 'skill' ? !!(skillHook && skillHook.free()) : t === 'cover' ? regionFree : !!(capture && capture.free));
  function snipDone(a) {
    const tl = a.byPen ? rmT.tool : me.tool;
    if (tl === 'cover' || tl === 'card') { regionDone(a, tl); return; }
    if (tl === 'skill' && skillHook) { skillSnip(a); return; }
    let x0, y0, w, h;
    if (a.poly && a.poly.length >= 6) {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i + 1 < a.poly.length; i += 2) { b[0] = Math.min(b[0], a.poly[i]); b[1] = Math.min(b[1], a.poly[i + 1]); b[2] = Math.max(b[2], a.poly[i]); b[3] = Math.max(b[3], a.poly[i + 1]); }
      [x0, y0, w, h] = [b[0], b[1], b[2] - b[0], b[3] - b[1]];
    } else {
      a.poly = null;
      x0 = Math.min(a.a[0], a.b[0]); y0 = Math.min(a.a[1], a.b[1]); w = Math.abs(a.b[0] - a.a[0]); h = Math.abs(a.b[1] - a.a[1]);
    }
    const small = w * cam.z < 6 || h * cam.z < 6;
    if (small && capture) { dirty = true; return; }          // missed: the tool stays, to try again
    const cap = capture;
    capture = null;
    fromPen = a.byPen;
    try { setTool(snipBack || 'pen'); } finally { fromPen = false; }
    if (small) { dirty = true; return; }
    const c = snipCanvas(a, x0, y0, w, h);
    if (cap) { c.toBlob(b => cap.resolve(b ? { blob: b, w: c.width, h: c.height, pg: page.cur } : null), 'image/png'); dirty = true; return; }
    const blob = new Promise(res => c.toBlob(res, 'image/png'));
    try {
      if (!navigator.clipboard || !window.ClipboardItem) throw new Error('no clipboard');
      navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
        .then(() => toast('Copied a picture of that part of the board. Paste it anywhere with Ctrl+V.', 3500))
        .catch(() => blob.then(b => { download(b, `snip-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`); toast('The clipboard said no, so the picture was saved as a file instead.', 4500); }));
    } catch {
      blob.then(b => download(b, `snip-${Date.now()}.png`));
      toast('This browser can\'t copy pictures, so it was saved as a file instead.', 4500);
    }
    dirty = true;
  }
  // The part of the board in the box (or loop), as a picture.
  function snipBox(a) {
    if (a.poly && a.poly.length >= 6) {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = 0; i + 1 < a.poly.length; i += 2) { b[0] = Math.min(b[0], a.poly[i]); b[1] = Math.min(b[1], a.poly[i + 1]); b[2] = Math.max(b[2], a.poly[i]); b[3] = Math.max(b[3], a.poly[i + 1]); }
      return [b[0], b[1], b[2] - b[0], b[3] - b[1]];
    }
    a.poly = null;
    return [Math.min(a.a[0], a.b[0]), Math.min(a.a[1], a.b[1]), Math.abs(a.b[0] - a.a[0]), Math.abs(a.b[1] - a.a[1])];
  }
  function snipCanvas(a, x0, y0, w, h) {
    const k = clamp(Math.max(2, dpr), 1, 6000 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const x = c.getContext('2d');
    if (!a.poly) { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
    x.setTransform(k, 0, 0, k, -x0 * k, -y0 * k);
    if (a.poly) {
      // A free-form loop: just what's inside it, on white; the rest of the picture is see-through.
      x.beginPath(); x.moveTo(a.poly[0], a.poly[1]);
      for (let i = 2; i + 1 < a.poly.length; i += 2) x.lineTo(a.poly[i], a.poly[i + 1]);
      x.closePath(); x.clip();
      x.fillStyle = '#fff'; x.fillRect(x0, y0, w, h);
    }
    x.save();
    clipSheet(x);
    drawPaper(x, paperOf(page.cur), [x0, y0, x0 + w, y0 + h], k);
    drawBoard(x, [x0, y0, x0 + w, y0 + h]);
    x.restore();
    return c;
  }

  // ---------- the skill check tool ----------
  // With the Skill check tool, each box or loop drawn on the board stays marked, with a column of choices beside it:
  // a new problem, a correct step, a corrected mistake, a mistake, or discard. The teacher page keeps them.
  let skillHook = null;              // { open(), free(), hasCheck(), pick(kind, { blob, w, h, pg }), praise() } from the teacher page
  let skillPend = null;              // the part picked, waiting for a choice: { a, box, c, pg }
  // Students see the part being picked (in gray), and then a soft flash in the color of what it was marked.
  let skNetT = 0;
  const skWire = a => ({ t: 'skbox', pg: page.cur, a: a.a.map(r2), b: a.b.map(r2), ...(a.poly ? { poly: a.poly.slice(0, 2000).map(r2) } : {}) });
  // The classroom's ⚙ (or the Skill check window) can keep skill checks off the student's screen altogether.
  const skHidden = () => !!(skillHook && skillHook.hidden && skillHook.hidden());
  function skNetBox(a, now_) {
    if (!role.host || skHidden()) return;
    const t = Date.now();
    if (!now_ && t - skNetT < 70) return;
    skNetT = t;
    hostBroadcast(skWire(a));
  }
  function skillSnip(a) {
    const [x0, y0, w, h] = snipBox(a);
    if (w * cam.z < 6 || h * cam.z < 6) { if (role.host && !skHidden()) hostBroadcast({ t: 'skclear' }); dirty = true; return; }      // just a tap: nothing picked
    skNetBox(a, true);
    skillPend = { a, box: [x0, y0, w, h], c: snipCanvas(a, x0, y0, w, h), pg: page.cur };
    const m = $('#skill-menu'), has = skillHook.hasCheck();
    for (const b of $$('button[data-k]', m)) if (b.dataset.k !== 'new' && b.dataset.k !== 'discard') {
      b.disabled = !has;
      b.title = has ? '' : 'Start a new problem first';
    }
    m.hidden = false;
    placeSkillMenu();
    dirty = true;
  }
  function placeSkillMenu() {
    const m = $('#skill-menu');
    if (!skillPend || m.hidden) return;
    const [x0, y0, w, h] = skillPend.box, r = m.getBoundingClientRect(), g = 10;
    let x = (x0 + w - cam.x) * cam.z + g, y = (y0 - cam.y) * cam.z;
    if (x + r.width > W - 8) x = (x0 - cam.x) * cam.z - g - r.width;      // no room on the right: on the left
    m.style.left = clamp(x, 8, Math.max(8, W - r.width - 8)) + cvL + 'px';
    m.style.top = clamp(y, 8, Math.max(8, H - r.height - 8)) + cvT + 'px';
  }
  function skillDrop(quiet) {
    if (!skillPend) return;
    skillPend = null;
    if (!quiet && role.host && !skHidden()) hostBroadcast({ t: 'skclear' });
    $('#skill-menu').hidden = true;
    dirty = true;
  }
  function skillChoose(k) {
    const p = skillPend;
    if (!p || !skillHook) return;
    if (k === 'discard') { skillDrop(); return; }
    if (k !== 'new' && !skillHook.hasCheck()) return;
    if (role.host) {
      const say = k === 'ok' && skillHook.praise ? String(skillHook.praise() || '').slice(0, 40) : '';
      if (!skHidden()) hostBroadcast({ t: 'skflash', k, ...(say ? { say } : {}) });
      // The teacher's own board flashes the same way, with the same praise (handy when sharing the screen).
      if (SK_FLASH[k]) { skShow = { pg: p.pg, a: p.a.a, b: p.a.b, poly: p.a.poly || null, k, t0: now(), say }; dirty = true; }
    }
    skillDrop(true);
    p.c.toBlob(b => { if (b) skillHook.pick(k, { blob: b, w: p.c.width, h: p.c.height, pg: p.pg }); }, 'image/png');
  }
  function buildSkillMenu() {
    const m = $('#skill-menu');
    for (const b of $$('button[data-k]', m)) b.addEventListener('click', () => skillChoose(b.dataset.k));
    m.addEventListener('pointerdown', e => e.stopPropagation());
  }

  // On a student's board: the part the teacher is marking, then the flash. { pg, a, b, poly, k, t0 }
  let skShow = null;
  const SK_FLASH = { new: ['#313b88', ''], ok: ['#2a9d55', '✓'], fix: ['#e0ac00', '✎'], miss: ['#8a8799', '✗'] };
  function drawSkShow(c) {
    const s = skShow;
    if (!s || s.pg !== page.cur) return;
    const x0 = Math.min(s.a[0], s.b[0]), y0 = Math.min(s.a[1], s.b[1]), w = Math.abs(s.b[0] - s.a[0]), h = Math.abs(s.b[1] - s.a[1]);
    let col = '#6b6880', fill = 0.07, line = 0.85, icon = '', v = 1;
    if (s.k) {
      const f = SK_FLASH[s.k] || SK_FLASH.new, p = (now() - s.t0) / (s.say ? 2200 : 1500);
      if (p >= 1) { skShow = null; dirty = true; return; }
      // Up quickly, then a slow fade: once, softly.
      v = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
      col = f[0]; fill = 0.16 * v; line = 0.75 * v; icon = f[1];
      dirty = true;
    }
    const z = cam.z;
    c.save();
    c.beginPath();
    if (s.poly && s.poly.length >= 6) { c.moveTo(s.poly[0], s.poly[1]); for (let i = 2; i + 1 < s.poly.length; i += 2) c.lineTo(s.poly[i], s.poly[i + 1]); c.closePath(); }
    else c.rect(x0, y0, w, h);
    c.fillStyle = col; c.globalAlpha = fill; c.fill();
    c.globalAlpha = line; c.strokeStyle = col; c.lineWidth = 2 / z;
    if (!s.k) c.setLineDash([7 / z, 5 / z]);
    c.stroke();
    c.setLineDash([]);
    if (icon) {
      // A small round mark in the top right corner.
      const b = s.poly && s.poly.length >= 6 ? polyBox(s.poly) : [x0, y0, w, h];
      const r = Math.min(11 / z, Math.min(b[2], b[3]) / 3), pad = Math.min(5 / z, r * 0.5);
      const cx = b[0] + b[2] - r - pad, cy = b[1] + r + pad;
      c.globalAlpha = 0.85 * v;
      c.fillStyle = col;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fff';
      c.font = `700 ${r * 1.25}px system-ui, sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(icon, cx, cy + r * 0.05);
      if (s.say) {
        // A word of praise just above the corner.
        const fs = 16 / z;
        c.font = `700 ${fs}px system-ui, sans-serif`;
        c.textAlign = 'right'; c.textBaseline = 'bottom';
        const tx = b[0] + b[2], ty = b[1] - 6 / z;
        c.globalAlpha = Math.min(1, v * 1.3);
        c.lineJoin = 'round'; c.lineWidth = 4 / z; c.strokeStyle = '#fff';
        c.strokeText(s.say, tx, ty);
        c.fillStyle = col;
        c.fillText(s.say, tx, ty);
      }
    }
    c.restore();
  }
  function polyBox(p) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 1 < p.length; i += 2) { b[0] = Math.min(b[0], p[i]); b[1] = Math.min(b[1], p[i + 1]); b[2] = Math.max(b[2], p[i]); b[3] = Math.max(b[3], p[i + 1]); }
    return [b[0], b[1], b[2] - b[0], b[3] - b[1]];
  }

  function drawSnip(c) {
    drawSkShow(c);
    if (skillPend && skillPend.pg === page.cur) drawSnipShape(c, skillPend.a, true);
    for (const a of [act, rm.act]) {
      if (a && a.kind === 'snip') drawSnipShape(c, a);
      if (a && a.kind === 'fbox' && Math.abs(a.b[0] - a.a[0]) * cam.z >= 4 && Math.abs(a.b[1] - a.a[1]) * cam.z >= 4) {
        // The fill-in box being dragged out, with "Aa" as big as its words will be.
        const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), w = Math.abs(a.b[0] - a.a[0]), h = Math.abs(a.b[1] - a.a[1]);
        c.save();
        c.setLineDash([6 / cam.z, 4 / cam.z]); c.lineWidth = 1.5 / cam.z; c.strokeStyle = 'rgba(49,59,136,.7)';
        c.strokeRect(x0, y0, w, h);
        c.font = `${h * FILL_K}px ${TEXT_FONT}`; c.textBaseline = 'middle'; c.fillStyle = 'rgba(49,59,136,.3)';
        c.fillText('Aa', x0 + h * FILL_PAD, y0 + h / 2);
        c.restore();
      }
      if (a && a.kind === 'tbox' && Math.abs(a.b[0] - a.a[0]) * cam.z >= 4) {
        // The text box being dragged out: its width, and a line's height.
        const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), w = Math.abs(a.b[0] - a.a[0]);
        const h = Math.max(Math.abs(a.b[1] - a.a[1]), textSize * 1.2);
        c.save();
        c.setLineDash([6 / cam.z, 4 / cam.z]); c.lineWidth = 1.5 / cam.z; c.strokeStyle = 'rgba(49,59,136,.7)';
        c.strokeRect(x0, y0, w, h);
        c.restore();
      }
    }
  }
  function drawSnipShape(c, a, held) {
    {
      const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), w = Math.abs(a.b[0] - a.a[0]), h = Math.abs(a.b[1] - a.a[1]);
      c.save();
      c.fillStyle = held ? 'rgba(152,4,83,.07)' : 'rgba(49,59,136,.08)';
      c.setLineDash([7 / cam.z, 5 / cam.z]); c.lineWidth = 2 / cam.z; c.strokeStyle = '#980453';
      if (a.poly) {
        c.beginPath(); c.moveTo(a.poly[0], a.poly[1]);
        for (let i = 2; i + 1 < a.poly.length; i += 2) c.lineTo(a.poly[i], a.poly[i + 1]);
        c.closePath(); c.fill(); c.stroke();
      } else { c.fillRect(x0, y0, w, h); c.strokeRect(x0, y0, w, h); }
      c.restore();
    }
  }

  function shapeHandles(s) {
    if (s.kind === 'text') {
      const [w, h] = textDims(s);
      const hd = { h: 'bw', x: s.x + w, y: s.y + (s.fill ? h : h / 2) };       // a fill-in box: its corner
      if (s.rot) [hd.x, hd.y] = rotP(hd.x, hd.y, s.x, s.y, s.rot);
      return [hd];
    }
    if (s.kind === 'circle') return [{ h: 'c', x: s.cx, y: s.cy }, { h: 'r', x: s.cx + s.r, y: s.cy }];
    if (s.kind === 'poly') { const out = []; for (let i = 0; i < s.pts.length; i += 2) out.push({ h: i / 2, x: s.pts[i], y: s.pts[i + 1] }); return out; }
    const g = 24 / cam.z;
    const hs = [{ h: 'o', x: s.ox, y: s.oy }, { h: 'x0', x: s.ox + (s.x0 || -g), y: s.oy }, { h: 'x1', x: s.ox + (s.x1 || g), y: s.oy },
      { h: 'y0', x: s.ox, y: s.oy + (s.y0 || -g) }, { h: 'y1', x: s.ox, y: s.oy + (s.y1 || g) }];
    if (s.rot) for (const hd of hs) [hd.x, hd.y] = rotP(hd.x, hd.y, s.ox, s.oy, s.rot);
    return hs;
  }
  // Points along a shape, to tell whether a loop drawn with the select tool goes round it.
  function shapeKeyPts(s) {
    if (s.kind === 'circle') { const q = []; for (let i = 0; i < 8; i++) q.push(s.cx + s.r * Math.cos(i * Math.PI / 4), s.cy + s.r * Math.sin(i * Math.PI / 4)); return q; }
    if (s.kind === 'poly') return s.pts;
    if (s.kind === 'text') return textCorners(s).flat();
    return shapeHandles(s).flatMap(hd => [hd.x, hd.y]);
  }
  function shapeBox(s) {
    if (s.kind === 'text') {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of textCorners(s)) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
      return b;
    }
    if (s.kind === 'circle') return [s.cx - s.r, s.cy - s.r, s.cx + s.r, s.cy + s.r];
    if (s.kind === 'poly') { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < s.pts.length; i += 2) { b[0] = Math.min(b[0], s.pts[i]); b[1] = Math.min(b[1], s.pts[i + 1]); b[2] = Math.max(b[2], s.pts[i]); b[3] = Math.max(b[3], s.pts[i + 1]); } return b; }
    if (s.rot) {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of [[s.x0, s.y0], [s.x1, s.y0], [s.x1, s.y1], [s.x0, s.y1]]) {
        const [px, py] = rotP(s.ox + x, s.oy + y, s.ox, s.oy, s.rot);
        b[0] = Math.min(b[0], px); b[1] = Math.min(b[1], py); b[2] = Math.max(b[2], px); b[3] = Math.max(b[3], py);
      }
      return b;
    }
    return [s.ox + s.x0, s.oy + s.y0, s.ox + s.x1, s.oy + s.y1];
  }
  function shapeNear(s, x, y, pad) {
    if (s.kind === 'text') {
      if (s.rot) [x, y] = rotP(x, y, s.x, s.y, -s.rot);
      const [w, h] = textDims(s);
      return x >= s.x - pad && x <= s.x + w + pad && y >= s.y - pad && y <= s.y + h + pad;
    }
    const d = pad + s.w / 2;
    if (s.kind === 'circle') return Math.abs(Math.hypot(x - s.cx, y - s.cy) - s.r) <= d || Math.hypot(x - s.cx, y - s.cy) <= d;
    if (s.kind === 'poly') {
      const p = s.pts, n = p.length;
      for (let i = 0; i < n; i += 2) { const j = (i + 2) % n; if (segDist(x, y, p[i], p[i + 1], p[j], p[j + 1]) <= d) return true; }
      return false;
    }
    if (s.rot) [x, y] = rotP(x, y, s.ox, s.oy, -s.rot);
    return segDist(x, y, s.ox + s.x0, s.oy, s.ox + s.x1, s.oy) <= d + 4 / cam.z || segDist(x, y, s.ox, s.oy + s.y0, s.ox, s.oy + s.y1) <= d + 4 / cam.z;
  }
  const shapeInside = (s, x, y) => (s.kind === 'text' ? shapeNear(s, x, y, 0) : s.kind === 'circle' ? Math.hypot(x - s.cx, y - s.cy) < s.r : s.kind === 'poly' ? pointInPoly(x, y, s.pts) : false);
  // Selected axes: their own handles (the ends of each axis, and the origin) come before the selection's, so an axis
  // can be pulled in, even right away.
  function axesHandleGrab(x, y, pad) {
    if (!role.host || shareSid || !shSel || sel.ids.size || sel.shapes.size > 1) return null;
    const s = shapes.get(shSel);
    if (!s || s.kind !== 'axes' || s.pg !== page.cur) return null;
    for (const hd of shapeHandles(s)) if (Math.hypot(x - hd.x, y - hd.y) <= pad * 1.2) return { kind: 'shape', id: s.id, h: hd.h, sx: x, sy: y, s0: shCopy(s), last: 0 };
    return null;
  }
  // With the select tool: a handle of the selected shape, the selected shape itself, or any shape's outline.
  function shapeGrab(x, y, pad) {
    if (!role.host || shareSid) return null;
    const grab = (s, h) => ({ kind: 'shape', id: s.id, h, sx: x, sy: y, s0: shCopy(s), last: 0 });
    // Text boxes are windows: only the window tool moves them.
    const cur = shSel && shapes.get(shSel) && shapes.get(shSel).kind !== 'text' ? shapes.get(shSel) : null;
    if (cur && cur.pg === page.cur) for (const hd of shapeHandles(cur)) if (Math.hypot(x - hd.x, y - hd.y) <= pad * 1.2) return grab(cur, hd.h);
    if ((sel.ids.size || sel.shapes.size > 1) && inSel(x, y, pad / 3)) return null;
    if (cur && cur.pg === page.cur && (shapeNear(cur, x, y, pad) || shapeInside(cur, x, y))) return grab(cur, 'move');
    let hit = null;
    for (const s of shapes.values()) if (s.kind !== 'text' && s.pg === page.cur && onLayer(s) && shapeNear(s, x, y, pad)) hit = s;
    if (!hit) return null;
    clearSel();
    shSel = hit.id;
    sel.shapes.add(hit.id);
    return grab(hit, 'move');
  }
  function shapeDrag(a, x, y, free) {
    const s = shapes.get(a.id), o = a.s0;
    if (!s) return;
    const g = 0, sn = v => r2(v);
    const dx = x - a.sx, dy = y - a.sy;
    if (a.h === 'move') {
      const mx = sn(dx), my = sn(dy);
      if (s.kind === 'text') { s.x = r2(o.x + dx); s.y = r2(o.y + dy); }
      else if (s.kind === 'circle') { s.cx = r2(o.cx + mx); s.cy = r2(o.cy + my); }
      else if (s.kind === 'poly') s.pts = o.pts.map((v, i) => r2(v + (i % 2 ? my : mx)));
      else { s.ox = r2(o.ox + mx); s.oy = r2(o.oy + my); }
    } else if (s.kind === 'text') {
      if (a.h === 'bw' && o.fill) {
        const [lx, ly] = rotP(x, y, o.x, o.y, -(o.rot || 0));
        s.bw = r2(Math.max(16, lx - o.x)); s.bh = r2(Math.max(10, ly - o.y)); s.fs = r2(s.bh * FILL_K);
      } else if (a.h === 'bw') { const [lx] = rotP(x, y, o.x, o.y, -(o.rot || 0)); s.bw = r2(Math.max(o.fs * 2, lx - o.x)); }
    } else if (s.kind === 'circle') {
      if (a.h === 'c') { s.cx = sn(o.cx + dx); s.cy = sn(o.cy + dy); }
      else s.r = Math.max(g || 4, sn(Math.hypot(x - s.cx, y - s.cy)));
    } else if (s.kind === 'poly') {
      const i = a.h * 2;
      s.pts[i] = sn(o.pts[i] + dx); s.pts[i + 1] = sn(o.pts[i + 1] + dy);
    } else if (o.rot) {
      // Turned axes: the drag is worked out along the axes themselves (no grid to snap to).
      const [lx, ly] = rotP(x, y, o.ox, o.oy, -o.rot), [sx, sy] = rotP(a.sx, a.sy, o.ox, o.oy, -o.rot);
      const ldx = lx - sx, ldy = ly - sy, st = s.step;
      const px = lx - o.ox, py = ly - o.oy;            // the pointer, from the origin, along the axes
      if (a.h === 'o') {
        let nx, ny;
        [nx, s.x0, s.x1] = axMove(0, o.x0, o.x1, o.x0, o.x1, ldx, st, v => v);
        [ny, s.y0, s.y1] = axMove(0, o.y0, o.y1, o.y0, o.y1, ldy, st, v => v);
        [s.ox, s.oy] = rotP(o.ox + nx, o.oy + ny, o.ox, o.oy, o.rot).map(r2);
      } else if (a.h === 'x0') s.x0 = axEnd(px, st, true);
      else if (a.h === 'x1') s.x1 = axEnd(px, st);
      else if (a.h === 'y0') s.y0 = axEnd(py, st, true);
      else s.y1 = axEnd(py, st);
    } else {
      const st = s.step, e = { x0: o.ox + o.x0, x1: o.ox + o.x1, y0: o.oy + o.y0, y1: o.oy + o.y1 };
      if (a.h === 'o') {
        // Move the origin inside the axes; their ends stay put (so you can show just one quadrant).
        [s.ox, s.x0, s.x1] = axMove(o.ox, e.x0, e.x1, o.x0, o.x1, dx, st, sn);
        [s.oy, s.y0, s.y1] = axMove(o.oy, e.y0, e.y1, o.y0, o.y1, dy, st, sn);
      } else if (a.h === 'x0') s.x0 = axEnd(sn(x) - s.ox, st, true);       // in past half a step, that half goes
      else if (a.h === 'x1') s.x1 = axEnd(sn(x) - s.ox, st);
      else if (a.h === 'y0') s.y0 = axEnd(sn(y) - s.oy, st, true);
      else s.y1 = axEnd(sn(y) - s.oy, st);
    }
    // Not everything at once: the last half of the last axis stays.
    if (s.kind === 'axes' && !s.x0 && !s.x1 && !s.y0 && !s.y1) s[a.h] = a.h.endsWith('0') ? -s.step : s.step;
    dirty = true;
    if (Date.now() - a.last > 40) { a.last = Date.now(); shNet.put(s); }
  }
  function shapeDone(a) {
    const s = shapes.get(a.id);
    if (!s) return;
    shNet.put(s);
    if (JSON.stringify(s) !== JSON.stringify(a.s0)) pushUndo({ type: 'shapes', before: [{ id: s.id, sh: a.s0 }], after: [{ id: s.id, sh: shCopy(s) }] });
    save();
  }
  const shNet = {
    put(s) { if (role.host) hostBroadcast({ t: 'shape', s }); },
    del(ids) { if (role.host) hostBroadcast({ t: 'shapedel', ids }); },
  };
  // Put shapes into the state the snapshots describe ({ id, sh }, sh = null for "not there").
  function shApply(list) {
    for (const { id, sh } of list) {
      if (!sh) { if (shapes.delete(id)) shNet.del([id]); if (shSel === id) { shSel = null; updateTextBar(); } continue; }
      const s = shCopy(sh);
      shapes.set(id, s);
      shNet.put(s);
    }
    save();
    dirty = true;
  }
  function addShape(o, st = me) {
    const s = cleanShape({ ...o, id: 'S' + randCode(8), pg: page.cur, ly: curLayer(), lv: lvCur, color: st.color, w: SIZES.pen[st.size] });
    if (!s) return;
    shapes.set(s.id, s);
    shNet.put(s);
    pushUndo({ type: 'shapes', before: [{ id: s.id, sh: null }], after: [{ id: s.id, sh: shCopy(s) }] });
    save();
    // Ready to adjust: the select tool, with the new shape selected.
    setTool('select');
    clearSel();
    shSel = s.id;
    dirty = true;
  }

  // Making a shape: the toolbox picks the kind, then the board is drawn on.
  function startShape(kind) {
    if (!role.host || !SH_KINDS.includes(kind)) return;
    tgt().shape = kind;
    setTool('shape');
    toast(SH_HELP[kind], 6000);
  }
  // One more corner of the polygon being made (st: the mouse's tools or the pen's).
  function polyTap(pt, st) {
    if (draft && draft.st !== st) draft = null;
    if (!draft) draft = { pts: [], st };
    const q = draft.pts, n = q.length;
    // Back on the first corner (or the last one again, a double tap): the polygon is done.
    const near = (i, r) => Math.hypot(pt[0] - q[i], pt[1] - q[i + 1]) <= r;
    if (n >= 6 && (near(0, Math.max(10 / cam.z, 1)) || near(n - 2, 1))) { finishPoly(); return; }
    if (n && near(n - 2, 1)) return;
    q.push(pt[0], pt[1]);
    draft.hover = pt;
    dirty = true;
  }
  function finishPoly() {
    const q = draft && draft.pts, st = (draft && draft.st) || me;
    draft = null;
    if (!q || q.length < 6) { dirty = true; return; }
    fromPen = st === rmT;
    try { addShape({ kind: 'poly', pts: q }, st); } finally { fromPen = false; }
  }
  // The shape a drag from a to b makes.
  function shapeFromDrag(kind, a, b, free) {
    const g = snapStep();
    if (kind === 'circle') {
      let r = Math.hypot(b[0] - a[0], b[1] - a[1]);
      r = r < 4 ? g * 3 : r2(r);
      return { kind, cx: a[0], cy: a[1], r };
    }
    let x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
    if (x1 - x0 < g * 2 && y1 - y0 < g * 2) { x0 = a[0] - g * 8; x1 = a[0] + g * 8; y0 = a[1] - g * 6; y1 = a[1] + g * 6; }
    const ox = r2((x0 + x1) / 2), oy = r2((y0 + y1) / 2);
    return { kind: 'axes', ox, oy, step: g, x0: Math.min(-g, r2(x0 - ox)), x1: Math.max(g, r2(x1 - ox)), y0: Math.min(-g, r2(y0 - oy)), y1: Math.max(g, r2(y1 - oy)) };
  }
  // What is being made, drawn faintly until it is done.
  function drawDraft(c) {
    const mks = [act, rm.act].filter(a => a && a.kind === 'mkshape');
    if (!mks.length && !draft) return;
    c.save();
    c.globalAlpha = 0.6;
    for (const mk of mks) {
      const st = mk.st || me;
      const s = cleanShape({ ...shapeFromDrag(st.shape, mk.a, mk.b, mk.free), color: st.color, w: SIZES.pen[st.size] });
      if (s) drawShape(c, s);
    }
    if (draft && draft.pts.length) {
      const q = draft.pts, h = draft.hover, st = draft.st || me;
      c.strokeStyle = c.fillStyle = st.color;
      c.lineWidth = SIZES.pen[st.size];
      c.lineCap = c.lineJoin = 'round';
      c.beginPath(); c.moveTo(q[0], q[1]);
      for (let i = 2; i < q.length; i += 2) c.lineTo(q[i], q[i + 1]);
      if (h) c.lineTo(h[0], h[1]);
      c.stroke();
      c.globalAlpha = 1;
      for (let i = 0; i < q.length; i += 2) { c.beginPath(); c.arc(q[i], q[i + 1], 4 / cam.z, 0, Math.PI * 2); c.fill(); }
      if (q.length >= 6) {
        c.strokeStyle = '#2a9d55'; c.lineWidth = 2 / cam.z;
        c.beginPath(); c.arc(q[0], q[1], 10 / cam.z, 0, Math.PI * 2); c.stroke();
      }
    }
    c.restore();
  }
  // The selected shape's handles.
  function drawShapeSel(c) {
    const s = shSel && shapes.get(shSel);
    if (!s || s.pg !== page.cur) return null;
    c.save();
    const b = shapeBox(s), pad = 8 / cam.z;
    c.setLineDash([]);
    const hs = 6 / cam.z;
    for (const hd of shapeHandles(s)) {
      c.fillStyle = hd.h === 'move' ? '#313b88' : '#fff'; c.strokeStyle = '#313b88'; c.lineWidth = 2 / cam.z;
      c.beginPath(); c.arc(hd.x, hd.y, hs, 0, Math.PI * 2); c.fill(); c.stroke();
    }
    c.restore();
    return [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
  }

  // ---------- widgets: things to play with on the board (widgets.js knows each kind) ----------
  // A widget sits on the board like a picture. With the window tool, its top bar moves it (the teacher's; a
  // double-click on it renames a graph) and the corners of the picked one size it; everything else on it works it:
  // drag the grid, the sliders and the labels, point at a curve for its points of interest and click one to keep it.
  // Teacher and student both can; while the teacher has hold of something on it, the teacher's way wins. Where the
  // list is on the board (under the grid, or its own window), the student can type in it and change it too, except
  // what's in a folder the teacher has locked. A graph locked for the student can only be looked at.
  // A graph's list (lines, sliders, folders) sits in the teacher's Widgets panel, hanging under its grid, or in a
  // window of its own on the board (an 'eqs' widget). The Widgets panel is the teacher's control center for the graph.
  let wgEdit = null;               // the typing box: { id (the graph), eid (the line), inp, ed, where, at, s0 } or
                                   // { id, i, range: lo | hi | tlo | thi | fname | title, inp, where, at }
                                   // where: dock (under the grid), apart (its window, at), panel, board (its name)
  let wgHeld = null;               // the teacher's: the widget the teacher is dragging something on
  let wgDrag = null;               // a line or folder being moved in a list { id, i, where, at, drop }
  let wgTopTap = null;             // the last press on a graph's top bar (a second one soon after renames it)
  let wgPoi = null;                // the graph whose points of interest the pointer is showing
  const wgTimers = new Map(), wgLast = new Map();
  function WGG() { return window.RTNWidgets.graph; }
  function isGraph(im) { return !!(im && im.wg && im.wg.type === 'graph'); }
  function isEqs(im) { return !!(im && im.wg && im.wg.type === 'eqs'); }
  // Who's working it: the teacher, or a student who may change things now (not while their pen is paused).
  function wgO() { return { host: !!role.host, stu: !role.host && !(student.connected && locks.paused) }; }
  // A graph's equations window (its list in a window of its own), and its student slider window (only its sliders).
  const eqsOf = gid => [...images.values()].filter(q => isEqs(q) && q.wg.of === gid && !q.wg.sl);
  const slwOf = gid => [...images.values()].filter(q => isEqs(q) && q.wg.of === gid && q.wg.sl);
  if (window.RTNWidgets) window.RTNWidgets.graph.hooks.apart = gid => eqsOf(gid).length > 0;
  const wgIdx = () => { const im = wgEdit && images.get(wgEdit.id); return isGraph(im) ? im.wg.st.ex.findIndex(e => e.id === wgEdit.eid) : -1; };
  // What the list draws as being typed: a line (with its editor), or a folder's name.
  function wgEd(im) {
    if (!wgEdit || wgEdit.id !== im.id) return null;
    if (wgEdit.range === 'fname') return { i: -1, name: wgEdit.i, where: wgEdit.where, at: wgEdit.at };
    return wgEdit.range ? null : { i: wgIdx(), ed: wgEdit.ed, where: wgEdit.where, at: wgEdit.at };
  }
  let wgHold = false;              // a press on the widget being typed in: typing carries on through it
  // The teacher's: the graph the Widgets panel shows, and the panel's hooks { canvas, show(info), use(id) }.
  let wgCur = null, wgPanel = null, wgPanelDirty = false, wgPanelAct = null;
  // What a student can work on a graph (the list's parts only come back where they may change them).
  const STU_OK = new Set(['graph', 'axx', 'axy', 'slider', 'lab', 'zin', 'zout', 'home', 'list', 'dockhdr', 'curve', 'poi',
    'row', 'dot', 'fdot', 'del', 'add', 'addf', 'tlo', 'thi', 'slo', 'shi', 'labchk', 'fcaret', 'fname']);
  // On a list, a drag scrolls it (an equations window) unless it starts on a slider or a line's dot.
  const WG_LIST = new Set(['list', 'row', 'dot', 'del', 'add', 'addf', 'tlo', 'thi', 'slo', 'shi', 'labchk', 'fcaret', 'fdot', 'fname', 'flock', 'dockhdr']);
  // The widget under a board point: the topmost one that covers it (a graph covers its list and its labels too).
  function wgAt(x, y) {
    const G = window.RTNWidgets && WGG();
    let hit = null;
    for (const im of images.values()) {
      if (im.pg !== page.cur || !onLayer(im)) continue;
      if (im.wg ? G && G.covers(im, x, y, isGraph(im) ? wgEd(im) : null, wgO()) : x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h) hit = im;
    }
    return hit && hit.wg ? hit : null;
  }
  // The widget a tool works at (x, y): the teacher's window tool on any widget; any of a student's tools on one the
  // teacher has left on Use (on one set to Draw, the student's tools write on it, and it doesn't move).
  function wgUse(x, y, st = me) {
    if (role.host) return st.tool === 'win' ? wgAt(x, y) : null;
    const im = wgAt(x, y);
    return im && !im.dr ? im : null;
  }
  // The switch in a widget's top bar (the teacher's: Use or Draw, for the student; the student's: a word when it's
  // Draw). { rect, u } in board units, or null.
  function wgSw(im) {
    const G = WGG(), O = wgO();
    let top, u, x0;
    if (isEqs(im)) {
      const gim = images.get(im.wg.of);
      if (!isGraph(gim)) return null;
      const g = G.eqsGeom(im, gim, null, O);
      top = g.top; u = g.u;
      WG_MC.font = `700 ${15 * u}px ${WG_UI}`;
      x0 = top[0] + 14 * u + WG_MC.measureText('Equations').width + 12 * u;
    } else {
      const g = G.geom(im, null, O);
      top = g.top; u = g.u;
      x0 = g.title[0] + g.title[2] + 8 * u;
    }
    if (!role.host && !im.dr) return null;
    WG_MC.font = `600 ${12 * u}px ${WG_UI}`;
    const t = role.host ? (im.dr ? 'Student: Draw' : 'Student: Use') : 'Draw on it';
    const h = Math.min(26 * u, top[3] - 12 * u), w = WG_MC.measureText(t).width + 20 * u;
    return { rect: [x0, top[1] + (top[3] - h) / 2, w, h], u, t };
  }
  const WG_MC = document.createElement('canvas').getContext('2d');
  const WG_UI = '"Segoe UI", system-ui, -apple-system, sans-serif';
  function wgSwAt(x, y) {
    if (!role.host || !window.RTNWidgets) return null;
    const im = wgAt(x, y), s = im && wgSw(im);
    return s && x >= s.rect[0] && x <= s.rect[0] + s.rect[2] && y >= s.rect[1] && y <= s.rect[1] + s.rect[3] ? im : null;
  }
  function drawWgSw(c, im) {
    const s = wgSw(im);
    if (!s) return;
    const [x, y, w, h] = s.rect, on = !!im.dr;
    c.save();
    c.beginPath(); c.roundRect(x, y, w, h, h / 2);
    c.fillStyle = on ? '#313b88' : '#fff'; c.fill();
    c.lineWidth = 1 / cam.z; c.strokeStyle = on ? '#313b88' : '#d6d2e3'; c.stroke();
    c.font = `600 ${12 * s.u}px ${WG_UI}`; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillStyle = on ? '#fff' : '#313b88';
    c.fillText(s.t, x + w / 2, y + h / 2);
    c.restore();
  }
  // The teacher sets a widget to Draw (the student's tools write on it) or Use (they work it).
  function wgSetDraw(im, on) {
    if (on) im.dr = 1; else delete im.dr;
    imgNet.put(im);
    saveImages();
    dirty = true;
    toast(on ? 'Your student can write on this widget now (not use it).' : 'Your student can use this widget now (not write on it).', 2500);
  }
  // Where a picture reaches on the board (a graph: its list under it and its labels too).
  function imReach(im) { return isGraph(im) ? WGG().extent(im, wgO()) : [im.x, im.y, im.x + im.w, im.y + im.h]; }
  function drawWidget(c, im) {
    const on = c === ctx, o = { ...wgO(), z: on ? cam.z : 1, border: on && imgSel === im.id ? borderOf(im) : undefined, main: on };
    if (isEqs(im)) {
      const g = images.get(im.wg.of), dr = on && wgDrag && wgDrag.where === 'apart' && wgDrag.at === im.id ? wgDrag : null;
      WGG().drawEqs(c, im, isGraph(g) ? g : null, { ...o, edit: on && isGraph(g) ? wgEd(g) : null, drag: dr });
      if (on) drawWgSw(c, im);
      return;
    }
    const dr = on && wgDrag && wgDrag.id === im.id && wgDrag.where === 'dock' ? wgDrag : null;
    WGG().draw(c, im, { ...o, edit: on ? wgEd(im) : null, drag: dr, naming: on && !!wgEdit && wgEdit.id === im.id && wgEdit.range === 'title' });
    if (on) drawWgSw(c, im);
  }
  // A new widget from the Widgets panel, at the size it is at 100% zoom (whatever the zoom now), centered where it
  // was dropped (or in the middle of the view).
  // type: graph, or calc (a calculator: a graph's list on its own).
  function wgAdd(type, at) {
    if (!role.host || shareSid || !window.RTNWidgets || (type !== 'graph' && type !== 'calc')) return;
    closePops();
    const va = visibleArea(), k = 1, calc = type === 'calc';
    const w0 = calc ? clamp(va.w * 0.3, 320, 440) : clamp(va.w * 0.62, 540, 860), h0 = calc ? w0 * 1.05 : w0 * 0.66;
    let w = w0 * k, h = h0 * k;
    if (w > PAGE_W * 0.9) { const f = PAGE_W * 0.9 / w; w *= f; h *= f; }
    const c = at || [cam.x + (va.x + va.w / 2) / cam.z, cam.y + H / 2 / cam.z];
    const wg = WGG().make(k, w, type);
    const im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined,
      x: r2(clamp(c[0] - w / 2, 0, Math.max(0, PAGE_W - w))), y: r2(clamp(c[1] - h / 2, 0, Math.max(0, PAGE_H - h))), w: r2(w), h: r2(h),
      srcs: [], cur: 0, view: null, wg, bc: nextBorder() };
    stampLv(im);
    images.set(im.id, im);
    imgNet.put(im);
    pushUndo({ type: 'imgs', before: [{ id: im.id, im: null }], after: [imgSnap(im.id)] });
    saveImages();
    imgsChanged();
    setTool('win');
    clearSel();
    imgSel = im.id;
    wgSetCur(im.id);
    dirty = true;
    toast(calc ? 'A calculator. Tap a line to type; each line shows its answer. Grab its top bar to move it.' : 'A graph. Grab its top bar to move it; type its equations in the Widgets panel.', 6000);
  }
  // From Saved graphs: a new graph (or calculator) as it was saved, { k, w, h, st }, at its 100% size, centered at `at`
  // (or in the middle). The view keeps what it showed: it scales with the graph's width.
  function wgFromSaved(sv, at) {
    if (!role.host || shareSid || !window.RTNWidgets || !sv || !sv.st) return;
    const cl = WGG().clean({ type: 'graph', k: 1, st: sv.st });
    if (!cl) return;
    closePops();
    const va = visibleArea(), sw = Math.max(1, +sv.w || 600), f = 1 / clamp(+sv.k || 1, 0.05, 50);
    let w = sw * f, h = Math.max(1, +sv.h || sw * 0.66) * f;
    if (w > PAGE_W * 0.9) { const g = PAGE_W * 0.9 / w; w *= g; h *= g; }
    cl.st.v.sx *= w / sw; cl.st.v.sy *= w / sw;
    const loc = cl.st.loc;
    if (loc === 'apart') cl.st.loc = 'panel';             // its own window comes below
    const c = at || [cam.x + (va.x + va.w / 2) / cam.z, cam.y + H / 2 / cam.z];
    let x = r2(clamp(c[0] - w / 2, 0, Math.max(0, PAGE_W - w))), y = r2(clamp(c[1] - h / 2, 0, Math.max(0, PAGE_H - h)));
    // Not exactly on top of another (adding the same one twice): a step down and to the right.
    for (let n = 0; n < 20 && [...images.values()].some(q => q.pg === page.cur && Math.abs(q.x - x) < 2 && Math.abs(q.y - y) < 2); n++) { x = r2(x + 28); y = r2(y + 28); }
    const im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined, x, y, w: r2(w), h: r2(h),
      srcs: [], cur: 0, view: null, wg: cl, bc: nextBorder() };
    images.set(im.id, im);
    imgNet.put(im);
    if (loc === 'apart') wgLoc(im, 'apart');
    const ids = [im.id, ...eqsOf(im.id).map(q => q.id)];
    pushUndo({ type: 'imgs', before: ids.map(id => ({ id, im: null })), after: ids.map(imgSnap) });
    saveImages();
    imgsChanged();
    setTool('win');
    clearSel();
    imgSel = im.id;
    wgSetCur(im.id);
    dirty = true;
  }
  // A question from the Library's Question bank (questions.js), one version of it: { w, h (its sheet's size), parts:
  // pictures { src, x, y, w, h } (its words and math, with no border) and graphs { st, k, x, y, w, h, lock } }, laid
  // out as on its sheet, a quarter bigger (its words the size of the board's), centered where it was dropped (or in
  // the middle of the view). One undo takes it all off.
  function qAdd(q, at) {
    if (!role.host || shareSid || !q || !Array.isArray(q.parts) || !q.parts.length) return;
    closePops();
    const va = visibleArea(), tv = visibleView(), W0 = Math.max(1, +q.w || 1), H0 = Math.max(1, +q.h || 1);
    const s = 1.25 * Math.min(1, va.w * 0.9 / (W0 * 1.25), PAGE_W * 0.95 / (W0 * 1.25), PAGE_H * 0.95 / (H0 * 1.25));
    const c = at || [tv.x + tv.w / 2, tv.y + tv.h / 2];
    const x0 = clamp(c[0] - W0 * s / 2, 0, Math.max(0, PAGE_W - W0 * s)), y0 = clamp(c[1] - H0 * s / 2, 0, Math.max(0, PAGE_H - H0 * s));
    const added = [];
    for (const p of q.parts) {
      const base = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined,
        x: r2(x0 + (+p.x || 0) * s), y: r2(y0 + (+p.y || 0) * s), w: r2(Math.max(2, +p.w || 2) * s), h: r2(Math.max(2, +p.h || 2) * s), cur: 0, view: null };
      let im = null;
      if (typeof p.src === 'string' && SRC_RE.test(p.src)) im = { ...base, srcs: [p.src], nb: 1 };
      else if (p.st && window.RTNWidgets) {
        const cl = WGG().clean({ type: 'graph', k: clamp((+p.k || 1) * s, 0.05, 50), st: p.st });
        if (!cl) continue;
        cl.st.v.sx *= s; cl.st.v.sy *= s;
        cl.st.loc = 'panel';
        if (p.lock) cl.st.lock = true;
        im = { ...base, srcs: [], wg: cl, bc: nextBorder() };
      }
      if (!im) continue;
      stampLv(im);
      images.set(im.id, im);
      imgNet.put(im);
      added.push(im.id);
    }
    if (!added.length) return;
    pushUndo({ type: 'imgs', before: added.map(id => ({ id, im: null })), after: added.map(imgSnap) });
    saveImages();
    imgsChanged();
    setTool('win');
    clearSel();
    imgSel = added[0];
    dirty = true;
    toast('Added. Its words and math are pictures, and its graphs are graphs: move each, or Undo to take it all off.', 5000);
  }
  // From Saved graphs, in place of a graph on the board (a graph for a graph, a calculator for a calculator): it keeps
  // its place and size, and the view scales to it. Undo puts the old one back.
  function wgReplace(id, sv) {
    const im = images.get(id);
    if (!role.host || !isGraph(im) || !sv || !sv.st) return false;
    const cl = WGG().clean({ type: 'graph', k: im.wg.k, st: sv.st });
    if (!cl || !!cl.st.calc !== !!im.wg.st.calc) return false;
    if (wgEdit && wgEdit.id === id) wgClose();
    const ids = () => [id, ...eqsOf(id).map(q => q.id)];
    const before = ids().map(imgSnap), loc = cl.st.loc, f = im.w / Math.max(1, +sv.w || im.w);
    cl.st.v.sx *= f; cl.st.v.sy *= f;
    cl.st.loc = im.wg.st.loc;                              // where its list goes changes below (its own window comes or goes)
    im.wg.st = cl.st;
    WGG().forget(id);
    if (loc !== im.wg.st.loc) wgLoc(im, loc);
    const all = [...new Set([...before.map(b => b.id), ...ids()])];
    pushUndo({ type: 'imgs', wg: true, before: all.map(q => before.find(b => b.id === q) || { id: q, im: null }), after: all.map(imgSnap) });
    imgNet.put(im);
    saveImages();
    imgsChanged();
    wgChanged(im, true);
    wgNotify();
    dirty = true;
    return true;
  }
  // A graph's list where it is on the board (under the grid, or its own window), or null.
  function wgBoardList(im) {
    const G = WGG(), O = wgO(), ed = wgEd(im), loc = G.locOf(im);
    if (loc === 'dock') return G.geom(im, ed, O).list;
    if (loc === 'apart') { const eim = eqsOf(im.id)[0]; return eim ? G.eqsGeom(eim, im, ed, O).list : null; }
    return null;
  }
  // The list a hit was on, laid out where it is: under the grid, its own window, or the panel.
  function wgLG(im, where, at) {
    const G = WGG(), O = wgO(), ed = wgEd(im);
    if (where === 'panel') return wgPanelGeom(im);
    if (where === 'apart') { const eim = images.get(at); return isEqs(eim) ? G.eqsGeom(eim, im, ed, O).list : null; }
    if (where === 'dock') return G.geom(im, ed, O).list;
    return null;
  }
  // A change to the list by a student: undone (with a word why) if it would change what's in a locked folder.
  // Returns true if it stands.
  function wgStuDo(im, fn) {
    if (role.host) { fn(); return true; }
    const before = JSON.parse(JSON.stringify(im.wg.st));
    fn();
    if (WGG().listOk(before, im.wg.st)) return true;
    im.wg.st = before;
    dirty = true;
    toast(`${TEACHER} has locked what's in that folder.`, 3000);
    return false;
  }
  // The window tool presses on a widget. The top bar moves it (the teacher's: returns null, and the window tool does).
  function wgDown(x, y, o) {
    const im = wgAt(x, y);
    if (!im) return null;
    const G = WGG(), host = !!role.host, O = wgO();
    // The teacher's selected widget: its corners still size it.
    if (host && imgSel === im.id) {
      const pad = 12 / cam.z;
      for (const [cx, cy] of [[im.x, im.y], [im.x + im.w, im.y], [im.x + im.w, im.y + im.h], [im.x, im.y + im.h]]) if (Math.abs(x - cx) <= pad && Math.abs(y - cy) <= pad) return null;
    }
    let gim = im, h;
    if (isEqs(im)) {
      gim = images.get(im.wg.of);
      if (!isGraph(gim)) return null;
      h = G.hitEqs(im, gim, x, y, cam.z, wgEd(gim), O);
    } else h = G.hit(im, x, y, cam.z, wgEd(im), O);
    if (!h) return null;
    if (h.r === 'top') {
      if (!host) return { kind: 'none' };
      // A double-click on a graph's top bar: rename it.
      const t = performance.now(), dbl = isGraph(im) && wgTopTap && wgTopTap.id === im.id && t - wgTopTap.t < 450;
      wgTopTap = dbl ? null : { id: im.id, t };
      return dbl ? { kind: 'wg', id: im.id, h: { r: 'title' }, sx: x, sy: y, ly: y, moved: false } : null;
    }
    if (!host && (gim.wg.st.lock || !O.stu || !STU_OK.has(h.r))) return { kind: 'none' };
    const a = { kind: 'wg', id: gim.id, eq: isEqs(im) ? im.id : undefined, h, sx: x, sy: y, ly: y, v0: { ...gim.wg.st.v }, moved: false };
    if ((h.r === 'axx' || h.r === 'axy') && o.shift) a.ax = G.axisStart(gim, h.r === 'axx' ? 'x' : 'y', x, y, wgEd(gim), O);
    if (h.r === 'lab') a.lab = [h.box.x + h.box.w / 2, h.box.y + h.box.h / 2];
    if (h.r === 'dot' || h.r === 'fdot') a.grip = true;                     // drag a line by its dot to move it
    if (wgEdit && wgEdit.id === gim.id) wgHold = true;
    if (host && ['graph', 'curve', 'poi', 'axx', 'axy', 'slider', 'lab', 'dkgrip'].includes(h.r)) wgHeld = gim.id;
    if (h.r === 'slider') {
      const lg = wgLG(gim, h.where, h.at);
      if (lg) { G.setSlider(gim, h.i, G.listSlFrac(lg, h.i, x)); a.moved = true; wgChanged(gim); }
    }
    if (host) wgSetCur(gim.id);
    return a;
  }
  function wgMove(a, x, y) {
    const im = images.get(a.id);
    if (!isGraph(im)) return;
    const G = WGG(), ed = wgEd(im), O = wgO(), r = a.h.r;
    if (!a.moved && Math.hypot(x - a.sx, y - a.sy) * cam.z < 4) return;
    if (r === 'slider') {
      const lg = wgLG(im, a.h.where, a.h.at);
      if (lg) G.setSlider(im, a.h.i, G.listSlFrac(lg, a.h.i, x));
    } else if (a.grip) {
      // Moving a line (or a folder) up or down its list.
      const lg = wgLG(im, a.h.where, a.h.at);
      if (lg) wgDrag = { id: im.id, i: a.h.i, where: a.h.where, at: a.h.at, drop: G.dropAt(lg, im, a.h.i, x, y) };
      a.moved = true; dirty = true;
      return;
    } else if (WG_LIST.has(r)) {
      // A drag on the list scrolls it (for both: the scroll is shared).
      const eim = a.eq && images.get(a.eq);
      const sc = eim ? G.scrollEqs(eim, im, -(y - a.ly) / eim.wg.k, ed, O) : a.h.where === 'dock' ? G.scrollDock(im, -(y - a.ly) / im.wg.k, ed, O) : false;
      a.ly = y; a.moved = true; dirty = true;
      if (sc) wgChanged(im);
      return;
    } else if (r === 'dkgrip') G.dockTo(im, y, ed, O);
    else if (r === 'lab') G.moveLabel(im, a.h.i, a.lab[0] + x - a.sx, a.lab[1] + y - a.sy, ed, O);
    else if (a.ax) G.axisDrag(im, a.ax, x, y, ed, O);
    else if (r === 'graph' || r === 'curve' || r === 'poi' || r === 'axx' || r === 'axy') G.pan(im, a.v0, x - a.sx, y - a.sy);
    else return;
    a.moved = true;
    wgChanged(im);
  }
  function wgUp(a) {
    if (role.host && wgHeld === a.id) wgHeld = null;
    wgHold = false;
    const im = images.get(a.id);
    const dr = wgDrag;
    wgDrag = null;
    if (!isGraph(im)) return;
    const G = WGG(), h = a.h, ed = wgEd(im), O = wgO();
    // Anything but typing on the line: typing stops.
    const stop = () => { if (wgEdit && !wgEdit.range && document.activeElement !== wgEdit.inp) wgClose(); };
    if (a.moved) {
      if (dr && dr.id === im.id && dr.drop) {
        if (wgEdit && wgEdit.id === im.id) wgClose();
        wgStuDo(im, () => G.moveTo(im.wg.st, dr.i, dr.drop));
        wgChanged(im, true);
        return;
      }
      if (h.r === 'slider' && G.prunePins(im)) dirty = true;      // points the curve has moved off go
      wgChanged(im, true);
      stop();
      return;
    }
    if (wgListAct(im, h, [a.sx, a.sy], h.where, h.at)) return;
    const st = im.wg.st;
    switch (h.r) {
      case 'title': wgRange(im, -1, 'title', 'board'); return;
      case 'zin': G.zoomMid(im, 1.5, ed, O); break;
      case 'zout': G.zoomMid(im, 1 / 1.5, ed, O); break;
      case 'home': G.home(im, ed, O); break;
      // A tap on a curve shows its points (for a finger, which can't point first); on a point, keeps it showing.
      case 'curve': G.focus(im, h.id); wgPoi = im.id; dirty = true; stop(); return;
      case 'poi': G.togglePin(im, h.p); break;
      case 'dkfold': if (!role.host) return; st.dk = st.dk ? 0 : 1; break;
      case 'dkapart': wgLoc(im, 'apart'); return;
      case 'dkpanel': wgLoc(im, 'panel'); return;
      case 'dkdock': wgLoc(im, 'dock'); return;
      default: stop(); return;
    }
    stop();
    wgChanged(im, true);
  }
  // A tap on a list, wherever it is. Returns true if it was one.
  function wgListAct(im, h, tap, where, at) {
    const G = WGG(), st = im.wg.st, e = st.ex[h.i], O = wgO();
    if (!O.host && (!O.stu || st.lock)) return h.r === 'list';
    switch (h.r) {
      case 'row': if (e) wgOpen(im, e.id, tap, where, at); return true;
      case 'add': case 'addf': {
        if (wgEdit) wgClose();
        const t0 = G.listTotal(im);
        if (h.r === 'addf') { const i = G.addFolder(st); G.grow(im, t0); wgChanged(im, true); wgRange(im, i, 'fname', where, at); return true; }
        const i = G.addLine(st, st.ex.length - 1, '', true);
        G.grow(im, t0);
        wgChanged(im, true);
        wgOpen(im, st.ex[i].id, null, where, at);
        return true;
      }
      case 'fdot': if (e) e.h = !e.h; wgChanged(im, true); return true;
      case 'dot': if (e) wgLineMenu(im, h.i, where, tap); return true;
      case 'labchk': if (e) e.lab = !e.lab; wgChanged(im, true); return true;
      case 'flock': if (role.host && e && e.fd) { e.lk = !e.lk; if (!e.lk) delete e.lk; wgChanged(im, true); } return true;
      case 'fcaret': if (wgEdit && wgEdit.id === im.id) wgClose(); if (e) e.cl = !e.cl; wgChanged(im, true); return true;
      case 'fname': wgRange(im, h.i, 'fname', where, at); return true;
      case 'del': {
        if (wgEdit && wgEdit.id === im.id) wgClose();
        const j = st.ex.indexOf(e);
        if (j >= 0) wgStuDo(im, () => { G.delLine(im.wg.st, j); G.pruneSliders(im); G.addSliders(im); });   // a slider still in use comes back (at 1)
        wgChanged(im, true);
        return true;
      }
      case 'tlo': case 'thi': wgRange(im, h.i, h.r, where, at); return true;
      case 'slo': case 'shi': wgRange(im, h.i, h.r === 'slo' ? 'lo' : 'hi', where, at); return true;
      case 'list': if (wgEdit && !wgEdit.range && document.activeElement !== wgEdit.inp) wgClose(); return true;
      default: return false;
    }
  }
  // The wheel over a graph's list (under the grid, or its own window) that is longer than its place scrolls it, for
  // either of us and with any tool: the scroll is shared.
  function wgListWheel(e) {
    if (!window.RTNWidgets) return false;
    const [x, y] = toWorld(evX(e), evY(e)), im = wgAt(x, y);
    if (!im) return false;
    const G = WGG(), O = wgO(), dy = e.deltaY * (e.deltaMode === 1 ? 20 : 1) / cam.z;
    const gim = isEqs(im) ? images.get(im.wg.of) : im;
    if (!isGraph(gim)) return false;
    const ed = wgEd(gim), may = role.host || (O.stu && !gim.wg.st.lock);
    // Sideways (a swipe, or shift + wheel) over a line too long for its place: that line slides, for both of us.
    const sx = e.deltaX || (e.shiftKey ? e.deltaY : 0), sy = e.shiftKey ? 0 : e.deltaY;
    if (sx && Math.abs(sx) >= Math.abs(sy)) {
      const lg = isEqs(im) ? G.eqsGeom(im, gim, ed, O).list : G.locOf(gim) === 'dock' ? G.geom(gim, ed, O).list : null;
      const r = G.slideRow(gim, lg, x, y, sx * (e.deltaMode === 1 ? 20 : 1) / cam.z, may);
      if (r !== null) { if (r) wgChanged(gim); return true; }
    }
    if (isEqs(im)) {
      const h = G.hitEqs(im, gim, x, y, cam.z, ed, O), lg = G.eqsGeom(im, gim, ed, O).list;
      if (!h || h.r === 'top' || h.r.startsWith('dk') || !(lg.total > lg.rect[3] + 1)) return false;
      if (may && G.scrollEqs(im, gim, dy / im.wg.k, ed, O)) wgChanged(gim);
      return true;
    }
    const h = G.hit(im, x, y, cam.z, ed, O);
    if (!h || (h.where !== 'dock' && h.r !== 'dkgrip') || !G.dockScrolls(im, ed, O)) return false;
    if (may && G.scrollDock(im, dy / im.wg.k, ed, O)) wgChanged(im);
    return true;
  }
  // The wheel over a widget with the window tool: zooms the graph; over an equations window, nothing more.
  function wgWheel(e, mouseWheel) {
    const [x, y] = toWorld(evX(e), evY(e)), im = wgAt(x, y);
    if (!im) return false;
    const G = WGG(), O = wgO();
    if (isEqs(im)) return isGraph(images.get(im.wg.of)) && !!G.hitEqs(im, images.get(im.wg.of), x, y, cam.z, wgEd(images.get(im.wg.of)), O);
    const ed = wgEd(im), h = G.hit(im, x, y, cam.z, ed, O);
    if (!h || h.where === 'dock' || h.r === 'dockhdr' || h.r.startsWith('dk')) return false;
    if (h.r === 'top') return true;
    if (!role.host && (im.wg.st.lock || !O.stu)) return true;
    const sp = e.ctrlKey || e.metaKey ? 0.01 : mouseWheel ? (e.deltaMode === 1 ? 0.05 : 0.0015) : 0.004;
    G.zoom(im, x, y, Math.exp(-e.deltaY * sp), ed, O);
    wgChanged(im);
    return true;
  }
  function wgHover(x, y) {
    const im = wgAt(x, y);
    if (!im) return null;
    const G = WGG(), O = wgO();
    let h, gim = im;
    if (isEqs(im)) { gim = images.get(im.wg.of); h = isGraph(gim) ? G.hitEqs(im, gim, x, y, cam.z, wgEd(gim), O) : null; }
    else h = G.hit(im, x, y, cam.z, wgEd(im), O);
    if (!h) return null;
    if (h.r === 'top') return role.host ? 'move' : 'default';
    if (h.r === 'dkgrip') return 'ns-resize';
    if (!role.host && (!STU_OK.has(h.r) || !O.stu || (isGraph(gim) && gim.wg.st.lock))) return 'default';
    if (h.r === 'graph' || h.r === 'curve' || h.r === 'axx' || h.r === 'axy') return 'grab';
    if (h.r === 'lab') return 'move';
    if (h.r === 'list' || h.r === 'dockhdr') return 'default';
    if (h.r === 'row' || h.r === 'fname') return 'text';
    if (h.r === 'dot' || h.r === 'fdot') return 'grab';
    return 'pointer';
  }
  // The pointer moved (with the window tool), or left the board (x is NaN): the curve under it shows its points of
  // interest, on whichever graph it's over.
  function wgPoiHover(x, y) {
    if (!window.RTNWidgets) return;
    const G = WGG(), on = Number.isFinite(x) ? wgUse(x, y) : null, im = isGraph(on) ? on : null;
    if (wgPoi && (!im || im.id !== wgPoi)) { const q = images.get(wgPoi); if (isGraph(q) && G.hoverAt(q, NaN, NaN, cam.z)) dirty = true; wgPoi = null; }
    if (im) { if (G.hoverAt(im, x, y, cam.z)) dirty = true; wgPoi = im.id; }
  }
  // Something on a widget changed: everyone sees it (a few times a second while dragging).
  function wgChanged(im, final) {
    dirty = true;
    anchorsDirty = true;                 // writing on the grid moves with it
    wgPanelDirty = true;
    const id = im.id;
    if (id === wgCur) wgNotify();
    clearTimeout(wgTimers.get(id));
    const go = () => {
      wgTimers.delete(id); wgLast.set(id, Date.now());
      const cur = images.get(id);
      if (!cur || !cur.wg) return;
      const m = { t: 'wg', id, wg: cur.wg };
      if (role.host) { hostBroadcast(m); save(); } else if (student.connected) send(m);
    };
    if (final || Date.now() - (wgLast.get(id) || 0) > 50) go(); else wgTimers.set(id, setTimeout(go, 60));
  }
  // The other person's change arrives. A line being typed in here keeps what's typed.
  function wgTake(im, wg) {
    const f = wgEdit;
    if (f && f.id === im.id && !f.range) {
      const e = wg.st.ex.find(q => q.id === f.eid);
      if (e) e.s = wgText(f);
      else { wgEdit = null; f.inp.remove(); }
    }
    im.wg = wg;
    dirty = true;
    anchorsDirty = true;
    wgPanelDirty = true;
    if (im.id === wgCur) wgNotify();
  }
  const wgText = f => (f.ed ? f.ed.text() : f.inp.value).replace(/[\r\n]+/g, ' ').slice(0, 300);
  // Where a graph's list is being typed in when it's opened without saying.
  function wgWhere(im) {
    const loc = WGG().locOf(im);
    if (loc === 'apart') { const q = eqsOf(im.id)[0]; return q ? ['apart', q.id] : ['panel']; }
    return [loc];
  }
  // May this person change entry i of the list here? (The student: not in the panel, nor what's in a locked folder.)
  // A tap on a line's color dot: a little menu of its color, its thickness, and hiding it. tap: where, in the
  // panel's own canvas (where 'panel') or on the board.
  let wgLM = null;                       // { id, eid, m }
  const WG_THICK_NAMES = ['Thin', 'Normal', 'Thick', 'Thicker'];
  function wgLineMenuHide() { if (wgLM) { wgLM.m.remove(); wgLM = null; } }
  function wgLineMenu(im, i, where, tap) {
    wgLineMenuHide();
    const G = WGG(), e = im.wg.st.ex[i];
    if (!e || e.fd || !G.COLORS) return;
    const line = () => { const im2 = images.get(im.id); return isGraph(im2) ? im2.wg.st.ex.find(q => q.id === e.id) : null; };
    const m = el('div', { class: 'skill-menu wg-lmenu', role: 'menu', 'aria-label': 'This line' });
    const sw = el('div', { class: 'wg-lm-row', 'aria-label': 'Color' }), th = el('div', { class: 'wg-lm-row', 'aria-label': 'Thickness' });
    const show = () => {
      const q = line();
      if (!q) { wgLineMenuHide(); return; }
      for (const b of sw.children) b.classList.toggle('on', b.dataset.c === q.c);
      for (const b of th.children) b.classList.toggle('on', +b.dataset.w === (q.w || 1));
      hide.textContent = q.h ? 'Show this line' : 'Hide this line';
    };
    const set = f => { const q = line(); if (!q) return; f(q); wgChanged(images.get(im.id), true); show(); };
    for (const c of G.COLORS) {
      const b = el('button', { type: 'button', class: 'wg-lm-c', 'data-c': c, 'aria-label': 'This color', style: '--c:' + c });
      b.addEventListener('click', () => set(q => { q.c = c; }));
      sw.append(b);
    }
    G.THICK.forEach((w, k) => {
      const b = el('button', { type: 'button', class: 'wg-lm-w', 'data-w': String(w), title: WG_THICK_NAMES[k], 'aria-label': WG_THICK_NAMES[k], style: '--w:' + Math.max(1, w * 2.6).toFixed(1) + 'px' });
      b.addEventListener('click', () => set(q => { if (w === 1) delete q.w; else q.w = w; }));
      th.append(b);
    });
    const hide = el('button', { type: 'button', class: 'wg-lm-h' });
    hide.addEventListener('click', () => { set(q => { q.h = !q.h; }); wgLineMenuHide(); });
    m.append(sw, th, hide);
    m.addEventListener('pointerdown', ev => ev.stopPropagation());
    $('#app').append(m);
    wgLM = { id: im.id, eid: e.id, m };
    show();
    // Beside the dot: from the panel's canvas, or from the board.
    let x, y;
    if (where === 'panel' && wgPanel && wgPanel.canvas) { const r = wgPanel.canvas.getBoundingClientRect(); x = r.left + tap[0]; y = r.top + tap[1]; }
    else { x = (tap[0] - cam.x) * cam.z + cvL; y = (tap[1] - cam.y) * cam.z + cvT; }
    const r = m.getBoundingClientRect();
    if (x + 14 + r.width > innerWidth - 8) x -= r.width + 28;
    m.style.left = Math.round(clamp(x + 14, 8, innerWidth - r.width - 8)) + 'px';
    m.style.top = Math.round(clamp(y - 20, 8, innerHeight - r.height - 8)) + 'px';
  }
  // It goes when anything else is touched, on Esc, or when the board moves.
  addEventListener('pointerdown', ev => { if (wgLM && !wgLM.m.contains(ev.target)) wgLineMenuHide(); }, true);
  addEventListener('keydown', ev => { if (ev.key === 'Escape') wgLineMenuHide(); }, true);
  addEventListener('wheel', () => wgLineMenuHide(), { capture: true, passive: true });
  function wgMay(im, i, where) {
    if (role.host) return true;
    return where !== 'panel' && WGG().mayEdit(im, i, wgO());
  }
  // Typing in a line: the math editor (mathedit.js) builds it as it's typed, drawn right in the line. A hidden
  // input gives it the keyboard. tap: where the line was tapped, for the cursor.
  function wgOpen(im, eid, tap, where, at) {
    if (!where) [where, at] = wgWhere(im);
    const idx = im.wg.st.ex.findIndex(q => q.id === eid);
    if (!wgMay(im, idx, where)) return;
    if (wgEdit && wgEdit.id === im.id && wgEdit.eid === eid && !wgEdit.range && wgEdit.where === where) {
      if (tap) wgEdit.ed.tap = tap;
      wgEdit.inp.focus();
      dirty = true; wgPanelDirty = true;
      return;
    }
    wgClose();
    if (textEdit) closeText();
    if (fillEdit) fillClose();
    const e = im.wg.st.ex.find(q => q.id === eid);
    if (!e || e.fd) return;
    const inp = el('input', { class: 'wg-keys', type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', 'aria-label': 'Type math here' });
    const ed = new window.MathKit.Editor(e.s);
    if (tap) ed.tap = tap;
    wgEdit = { id: im.id, eid, inp, ed, reveal: true, where, at, s0: e.s };
    $('#app').append(inp);
    ed.attach(inp, {
      change() {
        const f = wgEdit, im2 = f && f.ed === ed && images.get(f.id), e2 = isGraph(im2) && im2.wg.st.ex.find(q => q.id === f.eid);
        if (!e2) return;
        e2.s = wgText(f);
        if (e2.s !== f.s0) { WGG().dropPins(im2.wg.st, e2.id); f.s0 = e2.s; }    // its equation changed: its kept points go
        f.reveal = true;
        wgChanged(im2);
      },
      redraw() { dirty = true; wgPanelDirty = true; },
      // Keys the editor leaves: Enter (a new line), Esc, ↑ ↓ (other lines), Backspace on an empty line (it goes).
      key(ev) {
        if (ev.key === 'Enter') wgNext(1, true);
        else if (ev.key === 'Escape') wgClose();
        else if (ev.key === 'ArrowDown') wgNext(1);
        else if (ev.key === 'ArrowUp') wgNext(-1);
        else if (ev.key === 'Backspace' && ed.empty()) wgNext(-1, false, true);
        else return false;
        return true;
      },
    });
    inp.addEventListener('blur', () => setTimeout(() => { if (!wgHold && wgEdit && wgEdit.inp === inp && document.activeElement !== inp) wgClose(); }, 0));
    wgSetCur(im.id);
    placeWgEdit();
    inp.focus();
    setTimeout(() => { if (wgEdit && wgEdit.inp === inp) inp.focus(); }, 0);
    dirty = true; wgPanelDirty = true;
  }
  // A box to type in over something: a slider's ends (lo, hi), t's range (tlo, thi), a folder's name (fname), or the
  // graph's name (title, the teacher's).
  const WG_NAMES = { lo: 'Smallest value', hi: 'Biggest value', tlo: 'Where t starts', thi: 'Where t ends', fname: 'Folder name', title: 'Name of the graph' };
  function wgRange(im, i, which, where, at) {
    if (which === 'title' ? !role.host : !wgMay(im, i, where)) return;
    wgClose();
    const text = which === 'fname' || which === 'title', maths = which === 'tlo' || which === 'thi';     // t's ends take math
    let val;
    if (which === 'fname') { const e = im.wg.st.ex[i]; if (!e || !e.fd) return; val = e.s; }
    else if (which === 'title') val = WGG().NAME(im.wg.st);
    else {
      const rg = WGG().rangeOf(im, i, which);
      if (!rg) return;
      val = maths ? rg[which === 'thi' ? 1 : 0] : window.MathKit.fmt(which === 'hi' ? rg[1] : rg[0]).replace('−', '-');
    }
    const inp = el('input', { class: 'wg-edit ' + (text ? 'wg-name' : 'wg-num') + (where === 'panel' ? ' in-panel' : ''), type: 'text', inputmode: text || maths ? 'text' : 'decimal', spellcheck: 'false', autocomplete: 'off', maxlength: '40', 'aria-label': WG_NAMES[which] });
    inp.value = val;
    wgEdit = { id: im.id, i, range: which, inp, where: where || 'board', at };
    $('#app').append(inp);
    inp.addEventListener('pointerdown', ev => ev.stopPropagation());
    inp.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter' || ev.key === 'Escape') { ev.preventDefault(); wgClose(); } });
    inp.addEventListener('blur', () => setTimeout(() => { if (wgEdit && wgEdit.inp === inp && document.activeElement !== inp) wgClose(); }, 0));
    placeWgEdit();
    dirty = true; wgPanelDirty = true;
    setTimeout(() => { inp.focus(); inp.select(); }, 0);
  }
  // Done typing: letters with no value yet get sliders, and sliders no line uses any more go. Returns how many were added.
  function wgClose() {
    const f = wgEdit;
    if (!f) return 0;
    wgEdit = null;
    f.inp.remove();
    dirty = true; wgPanelDirty = true;
    const im = images.get(f.id);
    if (!isGraph(im)) return 0;
    const G = WGG(), st = im.wg.st;
    if (f.range === 'fname') {
      const e = st.ex[f.i];
      if (e && e.fd) e.s = f.inp.value.replace(/[\r\n]+/g, ' ').trim().slice(0, 40) || 'Folder';
      wgChanged(im, true);
      return 0;
    }
    if (f.range === 'title') {
      const t = f.inp.value.replace(/[\r\n]+/g, ' ').trim().slice(0, 40);
      st.name = t === (st.calc ? 'Calculator' : 'Graph') ? '' : t;
      wgChanged(im, true);
      wgNotify();
      return 0;
    }
    if (f.range === 'tlo' || f.range === 'thi') {
      // A number or math (2pi, a + 1); a letter with no value yet gets a slider.
      G.setRange(im, f.i, f.range, f.inp.value);
      G.addSliders(im); G.pruneSliders(im);
      wgChanged(im, true);
      return 0;
    }
    if (f.range) {
      const L = window.MathKit.analyze([f.inp.value]).lines[0];
      if (L && L.kind === 'value') G.setRange(im, f.i, f.range, L.value);
      wgChanged(im, true);
      return 0;
    }
    const i = st.ex.findIndex(q => q.id === f.eid);
    let n = 0;
    if (i >= 0) {
      st.ex[i].s = wgText(f);
      if (st.ex[i].s !== f.s0) G.dropPins(st, f.eid);
      const t0 = G.listTotal(im);
      n = G.addSliders(im); G.pruneSliders(im);
      G.grow(im, t0);
    }
    wgChanged(im, true);
    return n;
  }
  // Enter: a new line under this one. ↑ ↓: the line above or below. Backspace on an empty line: it goes.
  function wgNext(d, enter, drop) {
    const f = wgEdit, im = f && images.get(f.id);
    if (!isGraph(im) || f.range) return;
    const G = WGG(), st = im.wg.st, eid = f.eid, where = f.where, at = f.at, empty = !wgText(f).trim(), ro = !role.host;
    wgClose();
    const i = st.ex.findIndex(q => q.id === eid);
    if (i < 0) return;
    if (enter) {
      if (empty) return;
      const t0 = G.listTotal(im), j = G.addLine(st, i);
      G.grow(im, t0);
      wgChanged(im, true);
      wgOpen(im, st.ex[j].id, null, where, at);
      return;
    }
    if (drop) {
      const p = G.nextShown(im, i, -1, ro);
      if (p < 0) return;
      const pid = st.ex[p].id;
      G.delLine(st, i);
      wgChanged(im, true);
      wgOpen(im, pid, null, where, at);
      return;
    }
    const j = G.nextShown(im, i, d, ro);
    if (j >= 0) wgOpen(im, st.ex[j].id, null, where, at);
  }
  function placeWgEdit() {
    const f = wgEdit, im = f && images.get(f.id);
    if (!isGraph(im)) { wgClose(); return; }
    const G = WGG(), O = wgO(), ed = wgEd(im), i = f.range ? -1 : wgIdx();
    let r = null;
    if (f.where === 'board') {
      if (im.pg !== page.cur) { wgClose(); return; }
      r = G.titleRect(im, O);
    } else {
      if (f.where !== 'panel' && im.pg !== page.cur) { wgClose(); return; }
      const lg = wgLG(im, f.where, f.at);
      if (!lg) { wgClose(); return; }
      if (!f.range && i >= 0 && f.reveal) {
        f.reveal = false;
        if (f.where === 'panel') wgPanelReveal(lg, i);
        else if (f.where === 'apart') { if (G.revealEqs(images.get(f.at), im, i, ed, O)) wgChanged(im); placeWgEdit(); return; }
        else if (f.where === 'dock' && G.revealDock(im, i, ed, O)) { wgChanged(im); placeWgEdit(); return; }
      }
      r = f.range ? G.listBoxRect(lg, f.i, f.range) : G.listEditRect(lg, i);
    }
    if (!r) { wgClose(); return; }
    if (f.where === 'panel') {
      const cv = wgPanel.canvas, cr = cv.getBoundingClientRect(), sc = (cv.closest('.panel') || cv).getBoundingClientRect();
      const top = cr.top + r.y, out = top < sc.top || top + r.h > sc.bottom;
      Object.assign(f.inp.style, { left: cr.left + r.x + 'px', top: top + 'px', width: r.w + 'px', height: r.h + 'px', fontSize: r.fs + 'px', visibility: out ? 'hidden' : '' });
      return;
    }
    const z = cam.z;
    Object.assign(f.inp.style, { left: cvL + (r.x - cam.x) * z + 'px', top: cvT + (r.y - cam.y) * z + 'px', width: r.w * z + 'px', height: r.h * z + 'px', fontSize: r.fs * z + 'px' });
    // Scrolled out of the list: out of sight too.
    f.inp.style.visibility = r.clip && (r.y < r.clip[1] - 1 || r.y + r.h > r.clip[1] + r.clip[3] + 1) ? 'hidden' : '';
  }
  // ---- the teacher's Widgets panel: the graph picked, its settings, and its list when it lives there ----
  // The panel follows the widget the teacher picked with the window tool (or last worked).
  function wgCurCheck() {
    const s = imgSel && images.get(imgSel);
    if (s && s.wg) wgSetCur(isEqs(s) ? s.wg.of : s.id);
    if (wgCur && !isGraph(images.get(wgCur))) { wgCur = null; wgNotify(); }
  }
  function wgSetCur(id) {
    if (!role.host || wgCur === id) return;
    wgCur = id;
    wgPanelDirty = true;
    wgNotify();
    if (id && wgPanel && wgPanel.use) wgPanel.use(id);
  }
  let wgNotifyT = 0;
  function wgNotify() {
    if (!wgPanel || wgNotifyT) return;
    wgNotifyT = requestAnimationFrame(() => {
      wgNotifyT = 0;
      const im = wgCur && images.get(wgCur);
      if (!isGraph(im)) { wgPanel.show(null); return; }
      const st = im.wg.st;
      wgPanel.show({ id: im.id, name: WGG().NAME(st), calc: !!st.calc, sv: st.sv || '', loc: WGG().locOf(im), st: { deg: st.deg, grid: st.grid, nums: st.nums, lock: st.lock, slw: slwOf(im.id).length > 0, ax: st.ax.slice(),
        lw: WGG().LW(st), pfs: WGG().PFS(st), es: WGG().ES(st), nfs: WGG().NFS(st), efs: WGG().EFS(st), xs: st.xs || '', ys: st.ys || '' } });
      wgPanelDirty = true;
    });
  }
  // The list in the panel, in the panel canvas's own points.
  function wgPanelGeom(im) {
    const cv = wgPanel && wgPanel.canvas;
    if (!isGraph(im) || im.id !== wgCur || WGG().locOf(im) !== 'panel' || !cv || !cv.isConnected || !cv.offsetParent) return null;
    const ed = wgEdit && wgEdit.where === 'panel' ? wgEd(im) : null;
    return WGG().listGeom(im, [0, 0, cv.clientWidth || 280, 1e6], 1, 0, ed, true, false);
  }
  function wgPanelReveal(lg, i) {
    const row = lg.rows.find(q => q.i === i), cv = wgPanel.canvas, sc = cv.closest('.panel') || cv.parentElement;
    if (!row || !sc) return;
    const cr = cv.getBoundingClientRect(), sr = sc.getBoundingClientRect();
    const top = cr.top + row.y, bot = top + row.h;
    if (top < sr.top + 8) sc.scrollTop -= sr.top + 8 - top;
    else if (bot > sr.bottom - 8) sc.scrollTop += bot - (sr.bottom - 8);
  }
  function drawWgPanel() {
    wgPanelDirty = false;
    const im = wgCur && images.get(wgCur), lg = wgPanelGeom(im);
    if (!lg) return;
    const cv = wgPanel.canvas, d = window.devicePixelRatio || 1, w = lg.rect[2], h = Math.max(56, Math.ceil(lg.total));
    lg.rect[3] = h;
    if (cv.width !== Math.round(w * d) || cv.height !== Math.round(h * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); cv.style.height = h + 'px'; }
    const c = cv.getContext('2d');
    c.setTransform(d, 0, 0, d, 0, 0);
    c.clearRect(0, 0, w, h);
    WGG().drawList(c, im, lg, { z: 1, drag: wgDrag && wgDrag.where === 'panel' && wgDrag.id === im.id ? wgDrag : null });
    // Writing on the equations, beside its line here too.
    const keys = listKeys(im), ink = [];
    for (const s of strokes.values()) {
      if (!s.n || s.on !== im.id || !keys.has(s.ok)) continue;
      const eid = keys.get(s.ok), i = im.wg.st.ex.findIndex(e => e.id === eid), row = lg.rows.find(r => r.i === i);
      if (!row) continue;
      const pts = s.n.pts.map((v, j) => (j % 2 ? row.y + v : v)), bb = [Infinity, Infinity, -Infinity, -Infinity];
      for (let j = 0; j + 1 < pts.length; j += 2) { bb[0] = Math.min(bb[0], pts[j]); bb[1] = Math.min(bb[1], pts[j + 1]); bb[2] = Math.max(bb[2], pts[j]); bb[3] = Math.max(bb[3], pts[j + 1]); }
      ink.push({ tool: s.tool, color: s.color, w: s.n.w, pts, ws: s.n.ws ? s.n.ws.slice() : undefined, bb });
    }
    if (ink.length) { c.save(); c.beginPath(); c.rect(0, 0, w, h); c.clip(); drawStrokes(c, null, ink); c.restore(); }
  }
  // The panel's list: tap to type, drag a slider, drag a line by its dot to move it.
  function wirePanelCanvas(cv) {
    const at = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('mousedown', e => e.preventDefault());       // typing keeps going through a tap here
    cv.addEventListener('pointerdown', e => {
      const im = wgCur && images.get(wgCur), lg = wgPanelGeom(im);
      if (!lg) return;
      const [x, y] = at(e), h = WGG().hitList(lg, x, y);
      if (!h) return;
      if (wgEdit && wgEdit.id === im.id) wgHold = true;
      wgPanelAct = { h, x, y, id: im.id, moved: false };
      if (h.r === 'slider' || h.r === 'dot' || h.r === 'fdot') { try { cv.setPointerCapture(e.pointerId); } catch { /* fine */ } }
      if (h.r === 'slider') { WGG().setSlider(im, h.i, WGG().listSlFrac(lg, h.i, x)); wgPanelAct.moved = true; wgChanged(im); }
    });
    cv.addEventListener('pointermove', e => {
      const a = wgPanelAct, im = a && images.get(a.id);
      if (!isGraph(im)) return;
      const [x, y] = at(e), lg = wgPanelGeom(im);
      if (!lg) return;
      if (a.h.r === 'slider') { WGG().setSlider(im, a.h.i, WGG().listSlFrac(lg, a.h.i, x)); wgChanged(im); return; }
      if ((a.h.r === 'dot' || a.h.r === 'fdot') && (a.moved || Math.hypot(x - a.x, y - a.y) > 6)) {
        a.moved = true;
        wgDrag = { id: im.id, i: a.h.i, where: 'panel', drop: WGG().dropAt(lg, im, a.h.i, x, y) };
        wgPanelDirty = true;
      }
    });
    const up = e => {
      const a = wgPanelAct, dr = wgDrag;
      wgPanelAct = null;
      wgHold = false;
      if (dr && dr.where === 'panel') { wgDrag = null; wgPanelDirty = true; }
      const im = a && images.get(a.id);
      if (!isGraph(im) || e.type === 'pointercancel') return;
      if (a.h.r === 'slider') { WGG().prunePins(im); wgChanged(im, true); return; }
      if (dr && dr.where === 'panel' && dr.drop) { if (wgEdit && wgEdit.id === im.id) wgClose(); WGG().moveTo(im.wg.st, dr.i, dr.drop); wgChanged(im, true); return; }
      const [x, y] = at(e);
      if (a.moved || Math.hypot(x - a.x, y - a.y) > 8) return;
      wgListAct(im, a.h, [x, y], 'panel');
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    // Sideways (a swipe, or shift + wheel) over a line too long for its place slides it; up and down scrolls the panel.
    cv.addEventListener('wheel', e => {
      const im = wgCur && images.get(wgCur), lg = wgPanelGeom(im), dx = e.deltaX || (e.shiftKey ? e.deltaY : 0);
      if (!lg || !dx || Math.abs(dx) < Math.abs(e.shiftKey ? 0 : e.deltaY)) return;
      const [x, y] = at(e), r = WGG().slideRow(im, lg, x, y, dx * (e.deltaMode === 1 ? 20 : 1), true);
      if (r === null) return;
      e.preventDefault();
      if (r) wgChanged(im);
    }, { passive: false });
    const sc = cv.closest('.panel');
    if (sc) sc.addEventListener('scroll', () => { if (wgEdit && wgEdit.where === 'panel') placeWgEdit(); }, { passive: true });
  }
  // Where the graph's list goes: the panel, hanging under the grid, or a window of its own beside it.
  function wgLoc(im, loc) {
    if (!role.host || !isGraph(im) || im.wg.st.calc || !['panel', 'dock', 'apart'].includes(loc)) return;
    if (wgEdit && wgEdit.id === im.id) wgClose();
    const old = eqsOf(im.id), k = im.wg.k;
    if (loc === 'apart') {
      if (!old.length) {
        const w = 340 * k, h = Math.max(im.h, 240 * k);
        let x = im.x + im.w + 24 * k, y = im.y;
        if (x + w > PAGE_W) { x = im.x - w - 24 * k; }
        if (x < 0) { x = clamp(im.x, 0, Math.max(0, PAGE_W - w)); y = im.y + im.h + 24 * k; }
        const eim = { id: 'T:' + randCode(8), by: 'T', pg: im.pg, ly: im.ly, x: r2(x), y: r2(clamp(y, 0, Math.max(0, PAGE_H - h))), w: r2(w), h: r2(h),
          srcs: [], cur: 0, view: null, wg: { type: 'eqs', of: im.id, k }, bc: nextBorder(), ...(im.lv ? { lv: im.lv } : {}) };
        images.set(eim.id, eim);
        imgNet.put(eim);
      }
    } else if (old.length) {
      for (const q of old) { images.delete(q.id); WGG().forget(q.id); }
      imgNet.del(old.map(q => q.id));
      if (old.some(q => q.id === imgSel)) imgSel = null;
    }
    im.wg.st.loc = loc;
    if (loc === 'dock') im.wg.st.dk = 1;
    saveImages();
    imgsChanged();
    wgChanged(im, true);
    wgNotify();
  }

  // The student's slider window (a tick in Graph settings): a window beside the graph with a copy of its sliders, to
  // move (locked with the graph). Ticked again off, it goes.
  function wgSliderWin(im, on) {
    if (!role.host || !isGraph(im) || im.wg.st.calc) return;
    const old = slwOf(im.id);
    if (on && !old.length) {
      const k = im.wg.k, w = 300 * k, h = Math.min(Math.max(WGG().slwHeight(im, k), 120 * k), 900 * k), gap = 24 * k;
      // Beside the graph on the side its equations window isn't, else under it.
      const busy = eqsOf(im.id)[0];
      let x = im.x + im.w + gap, y = im.y;
      if (busy && busy.x >= im.x + im.w - 1) x = busy.x + busy.w + gap;
      if (x + w > PAGE_W) x = im.x - w - gap;
      if (x < 0) { x = clamp(im.x, 0, Math.max(0, PAGE_W - w)); y = im.y + im.h + gap; }
      const sim = { id: 'T:' + randCode(8), by: 'T', pg: im.pg, ly: im.ly, x: r2(x), y: r2(clamp(y, 0, Math.max(0, PAGE_H - h))), w: r2(w), h: r2(h),
        srcs: [], cur: 0, view: null, wg: { type: 'eqs', of: im.id, k, sl: 1 }, bc: nextBorder(), ...(im.lv ? { lv: im.lv } : {}) };
      images.set(sim.id, sim);
      imgNet.put(sim);
    } else if (!on && old.length) {
      for (const q of old) { images.delete(q.id); WGG().forget(q.id); }
      imgNet.del(old.map(q => q.id));
      if (old.some(q => q.id === imgSel)) imgSel = null;
    } else return;
    saveImages();
    imgsChanged();
    wgNotify();
  }

  // ---------- a browser tab, shared live in a window on the board ----------
  // The teacher shares a tab (any site, signed in or not) and picks, in the Shared tab panel, the part of it the
  // students see. Every 2 seconds, if that part has changed, a sharp picture of it goes to everyone and shows in the
  // window; writing on the window stays put. When the sharing stops, the last picture stays, like any picture.
  // im.live = { on, cw, ch (the size of the part shown, in the tab's pixels), crop: { x, y, w, h } (parts of the tab) }.
  // The newest picture is kept apart from im.srcs (which is saved): it goes into im.srcs every few minutes, and when
  // the sharing stops, so a lesson's worth of pictures doesn't pile up in the canvas's folder.
  const LIVE_MS = 2000, LIVE_KEEP_MS = 5 * 60000, LIVE_MAX = 1920;
  const pageSrc = im => (im.live ? 'live:' + im.id : im.wg ? 'wg:' + im.id : im.srcs[im.cur]);
  const liveFrames = new Map();      // window id -> { src, el }: the newest picture (everyone)
  const liveMsgs = new Map();        // window id -> the message that sent it, for students who join later (teacher)
  const liveShares = new Map();      // window id -> the sharing behind it (teacher)
  let liveCur = null;                // the window the Shared tab panel shows
  const liveOpened = new Set();      // ended windows whose link was just opened again, waiting for the tab to be picked
  function cleanLive(o) {
    if (!o || typeof o !== 'object') return null;
    const c = o.crop && typeof o.crop === 'object' ? o.crop : {};
    const x = clamp(num(c.x), 0, 0.98), y = clamp(num(c.y), 0, 0.98);
    return { on: !!o.on, cw: clamp(Math.round(num(o.cw, 1280)), 1, 20000), ch: clamp(Math.round(num(o.ch, 800)), 1, 20000),
      crop: { x: r4(x), y: r4(y), w: r4(clamp(num(c.w, 1), 0.02, 1 - x)), h: r4(clamp(num(c.h, 1), 0.02, 1 - y)) },
      url: cleanUrl(o.url), ...(o.blank ? { blank: true } : {}) };
  }
  const cleanUrl = u => (typeof u === 'string' && /^https?:\/\/\S+$/i.test(u.trim()) ? u.trim().slice(0, 2000) : undefined);
  // What students get of a window: everything but the link the teacher keeps for opening the tab again.
  const forStudents = im => (im.live && im.live.url ? { ...im, live: { ...im.live, url: undefined } } : im);
  // The picture to show: the newest one, or (after a reload) the one kept with the canvas.
  function liveEl(im) {
    const f = liveFrames.get(im.id);
    if (f && f.el.complete && f.el.naturalWidth) return f.el;
    if (!im.srcs.length) return null;
    const e = imgEl(im, 0);
    return e.complete && e.naturalWidth ? e : null;
  }
  function setLiveFrame(id, src) {
    const old = liveFrames.get(id), e = new Image();
    liveFrames.set(id, { src, el: old ? old.el : e });
    // The old picture stays until the new one is ready, so the window never blinks.
    e.onload = () => { const f = liveFrames.get(id); if (f && f.src === src) { f.el = e; dirty = true; } };
    e.src = src;
  }
  function drawLive(c, im) {
    const e = liveEl(im);
    c.save();
    c.beginPath(); c.rect(im.x, im.y, im.w, im.h); c.clip();
    if (e) { c.fillStyle = '#fff'; c.fillRect(im.x, im.y, im.w, im.h); const r = contentRect(im); c.drawImage(e, r.x, r.y, r.w, r.h); }
    else {
      c.fillStyle = '#f4f5fa'; c.fillRect(im.x, im.y, im.w, im.h);
      const fs = clamp(im.w / 26, 10, 34);
      c.fillStyle = '#545267'; c.font = `600 ${fs}px system-ui, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
      const say = im.live.blank ? (role.host ? 'Size this window, then click it and press Share a tab' : 'A shared tab will show here')
        : im.live.on ? 'Shared tab: the first picture is on its way…' : 'Shared tab (the sharing has ended)';
      c.fillText(say, im.x + im.w / 2, im.y + im.h / 2, im.w - 20);
    }
    c.restore();
    drawBorder(c, im);
    if (im.live.on && c === ctx) {
      // A small red LIVE tag in the corner, so everyone knows it's updating.
      const z = cam.z, fs = 10.5 / z, pad = 6 / z, r = 3.5 / z;
      c.save();
      c.font = `800 ${fs}px system-ui, sans-serif`;
      const tw = c.measureText('LIVE').width, w = pad * 2 + r * 2 + 4 / z + tw, h = fs + pad * 1.2;
      const x = im.x + 6 / z, y = im.y + 6 / z;
      c.globalAlpha = 0.92;
      c.fillStyle = '#d62839';
      c.beginPath();
      if (c.roundRect) c.roundRect(x, y, w, h, h / 2); else c.rect(x, y, w, h);
      c.fill();
      c.globalAlpha = 1;
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(x + pad + r, y + h / 2, r, 0, Math.PI * 2); c.fill();
      c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText('LIVE', x + pad + r * 2 + 4 / z, y + h / 2 + 0.5 / z);
      c.restore();
    }
  }

  // Share a tab: Chrome asks which one, and a window for it goes on the board. Sharing again into a window whose
  // sharing ended (again = its id) keeps the window where it was, its size, the part of the tab it showed, and the
  // writing on it; its last picture shows until the first new one comes.
  async function liveStart(again) {
    closePops();
    if (!role.host) return;
    const re = typeof again === 'string' ? images.get(again) : null;
    if (re && liveShares.has(re.id)) return;
    const wasBlank = !!(re && re.live && re.live.blank);
    const md = navigator.mediaDevices;
    if (!md || !md.getDisplayMedia) { toast('Sharing a tab needs Chrome or Edge on a computer.', 5000); return; }
    let ctl = null;
    try { ctl = window.CaptureController ? new CaptureController() : null; } catch { ctl = null; }
    let stream;
    try {
      stream = await md.getDisplayMedia({ video: { displaySurface: 'browser', frameRate: { ideal: 5, max: 15 } }, audio: false,
        selfBrowserSurface: 'exclude', surfaceSwitching: 'include', systemAudio: 'exclude', ...(ctl ? { controller: ctl } : {}) });
    } catch { return; }                  // turned down
    // Stay here (rather than jumping to the shared tab), so the part to show can be chosen first.
    try { if (ctl && ctl.setFocusBehavior) ctl.setFocusBehavior('no-focus-change'); } catch { /* fine */ }
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    try { track.contentHint = 'text'; } catch { /* fine */ }
    const set = track.getSettings ? track.getSettings() : {};
    const cw = Math.round(set.width || 1280), ch = Math.round(set.height || 800);
    let im;
    if (re && images.get(re.id) === re && re.live) {
      im = re;
      if (im.live.blank) {
        // The whole width of the tab, from the top, as tall as the window's shape allows (or the whole height, narrower).
        const a = (im.h / im.w) * (cw / ch);
        const crop = a <= 1 ? { x: 0, y: 0, w: 1, h: r4(Math.max(0.02, a)) } : { x: 0, y: 0, w: r4(Math.max(0.02, 1 / a)), h: 1 };
        const { blank, ...rest } = im.live;
        im.live = { ...rest, on: true, cw: Math.round(cw * crop.w), ch: Math.round(ch * crop.h), crop };
      } else im.live = { ...im.live, on: true };
      imgNet.put(im);
      saveImages();
      imgsChanged();
    } else {
      const w = Math.min(900, PAGE_W), h = r2(w * ch / cw);
      const cx = cam.x + visibleArea().w / 2 / cam.z, cy = cam.y + H / 2 / cam.z;
      im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined, x: r2(clamp(cx - w / 2, 0, PAGE_W - w)), y: r2(clamp(cy - h / 2, 0, Math.max(0, PAGE_H - h))), w, h,
        srcs: [], cur: 0, view: null, live: { on: true, cw, ch, crop: { x: 0, y: 0, w: 1, h: 1 } }, bc: nextBorder() };
      stampLv(im);
      images.set(im.id, im);
      imgNet.put(im);
      pushUndo({ type: 'imgs', before: [{ id: im.id, im: null }], after: [imgSnap(im.id)] });
      saveImages();
      imgsChanged();
    }
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    video.play().catch(() => {});
    const sh = { stream, track, video, label: track.label || 'Shared tab', frame: null, reader: null, t: 0, kept: Date.now(), busy: false, sig: null, cropKey: '', src: '' };
    liveShares.set(im.id, sh);
    // The newest frame of the tab, read straight from the sharing: this keeps coming while the teacher is on the
    // shared tab and this one is in the background.
    if (window.MediaStreamTrackProcessor) {
      try {
        const proc = new MediaStreamTrackProcessor({ track: track.clone() });
        sh.reader = proc.readable.getReader();
        (async () => {
          for (;;) {
            let r;
            try { r = await sh.reader.read(); } catch { break; }
            if (r.done) break;
            if (liveShares.get(im.id) !== sh) { r.value.close(); break; }
            if (sh.frame) sh.frame.close();
            sh.frame = r.value;
          }
        })();
      } catch { sh.reader = null; }
    }
    track.addEventListener('ended', () => liveEnd(im.id));
    sh.timer = setInterval(() => liveTick(im.id), 500);
    liveOpened.delete(im.id);
    openLivePanel(im.id);
    toast(re && wasBlank ? 'Sharing that tab in your window. Drag the box in the Shared tab panel to choose what your students see.'
      : re ? 'Sharing again, in the same window, with the same part showing. Drag the box in the Shared tab panel to change it.'
      : 'Sharing that tab. Drag the box in the Shared tab panel to choose what your students see.', 6000);
  }
  // Share a browser tab, step one: a blank window in the middle of the view, picked with the window tool so its
  // corners can size it. Step two is clicking it and pressing Share a tab in its bar (Chrome asks which tab then).
  function liveBlank() {
    closePops();
    if (!role.host) return;
    const va = visibleArea();
    const w = r2(Math.min(PAGE_W, va.w * 0.6)), h = r2(w * 0.6);          // its size at 100% zoom
    const cx = cam.x + (va.x + va.w / 2) / cam.z, cy = cam.y + H / 2 / cam.z;
    const im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined,
      x: r2(clamp(cx - w / 2, 0, PAGE_W - w)), y: r2(clamp(cy - h / 2, 0, Math.max(0, PAGE_H - h))), w, h,
      srcs: [], cur: 0, view: null, live: { on: false, blank: true, cw: 1000, ch: 600, crop: { x: 0, y: 0, w: 1, h: 1 } }, bc: nextBorder() };
    stampLv(im);
    images.set(im.id, im);
    imgNet.put(im);
    pushUndo({ type: 'imgs', before: [{ id: im.id, im: null }], after: [imgSnap(im.id)] });
    saveImages();
    imgsChanged();
    setTool('win');
    clearSel();
    imgSel = im.id;
    dirty = true;
    toast('Drag a corner to size the window. Then click it and press Share a tab.', 6000);
  }
  // Every 2 seconds: a picture of the chosen part, sent only if something in it changed.
  function liveTick(id) {
    const sh = liveShares.get(id), im = images.get(id);
    if (!sh || !im || !im.live) return;
    liveCatchUp(id);
    if (sh.busy || Date.now() - sh.t < LIVE_MS) return;
    const f = sh.frame, v = sh.video;
    const src = f || v, vw = f ? f.displayWidth : v.videoWidth, vh = f ? f.displayHeight : v.videoHeight;
    if (!vw || !vh) return;
    const cr = im.live.crop, sx = cr.x * vw, sy = cr.y * vh, sw = Math.max(1, cr.w * vw), shh = Math.max(1, cr.h * vh);
    // The window on the board takes the shape of the part shown.
    const cw = Math.round(sw), ch = Math.round(shh);
    if (cw !== im.live.cw || ch !== im.live.ch) {
      im.live = { ...im.live, cw, ch };
      im.h = r2(im.w * ch / cw);
      imgNet.geom(im); saveImages(); imgsChanged();
      if (liveCur === id) layoutLivePanel();
    }
    const k = Math.min(1, LIVE_MAX / Math.max(sw, shh));
    const c = sh.cv || (sh.cv = document.createElement('canvas'));
    c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(shh * k));
    const x = c.getContext('2d');
    try { x.drawImage(src, sx, sy, sw, shh, 0, 0, c.width, c.height); } catch { return; }
    // Anything changed? A small gray copy is compared with the last one sent.
    const t = sh.tiny || (sh.tiny = document.createElement('canvas'));
    t.width = 192; t.height = Math.max(8, Math.round(192 * c.height / c.width));
    const tx = t.getContext('2d', { willReadFrequently: true });
    tx.drawImage(c, 0, 0, t.width, t.height);
    const d = tx.getImageData(0, 0, t.width, t.height).data, g = new Uint8Array(d.length / 4);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = (d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10;
    const key = [cr.x, cr.y, cr.w, cr.h, c.width, c.height].join();
    let changed = !sh.sig || sh.sig.length !== g.length || key !== sh.cropKey;
    if (!changed) for (let i = 0; i < g.length; i++) if (Math.abs(g[i] - sh.sig[i]) > 6) { changed = true; break; }
    sh.t = Date.now();
    if (!changed) { liveKeep(id); return; }
    sh.sig = g; sh.cropKey = key;
    sh.busy = true;
    c.toBlob(b => {
      if (!b) { sh.busy = false; return; }
      const r = new FileReader();
      r.onload = () => { sh.busy = false; if (liveShares.get(id) === sh && typeof r.result === 'string') liveSend(id, r.result); };
      r.onerror = () => { sh.busy = false; };
      r.readAsDataURL(b);
    }, 'image/webp', 0.92);
  }
  function liveWait(st) {
    const c = st.conn;
    return c ? ((c.dataChannel && c.dataChannel.bufferedAmount) || 0) + (c.bufferSize || 0) * 16000 : Infinity;
  }
  function liveSend(id, src) {
    const sh = liveShares.get(id), im = images.get(id);
    if (!sh || !im) return;
    sh.src = src;
    setLiveFrame(id, src);
    const msg = { t: 'lvf', id, src };
    liveMsgs.set(id, msg);
    // A student whose line is still busy with the last one gets this one a little later (or a newer one).
    for (const st of [...students.values(), ...pvWins.values()]) {
      if (!st.admitted || !st.conn || !st.conn.open) continue;
      st.lvOwe = st.lvOwe || new Set();
      if (liveWait(st) < 600000) { st.lvOwe.delete(id); hostSendTo(st, msg); } else st.lvOwe.add(id);
    }
    liveKeep(id);
  }
  function liveCatchUp(id) {
    const msg = liveMsgs.get(id);
    if (!msg) return;
    for (const st of [...students.values(), ...pvWins.values()]) {
      if (!st.lvOwe || !st.lvOwe.has(id) || !st.conn || !st.conn.open) continue;
      if (liveWait(st) < 600000) { st.lvOwe.delete(id); hostSendTo(st, msg); }
    }
  }
  // Every few minutes the newest picture is kept with the canvas, so a reload doesn't lose it.
  function liveKeep(id, now_) {
    const sh = liveShares.get(id), im = images.get(id);
    if (!sh || !im || !sh.src || (!now_ && Date.now() - sh.kept < LIVE_KEEP_MS) || im.srcs[0] === sh.src) return;
    sh.kept = Date.now();
    im.srcs = [sh.src];
    dropEls(id);
    saveImages();
  }
  // The sharing stopped (Stop sharing, Chrome's own bar, the window deleted, or leaving the board): the last picture stays.
  function liveEnd(id, quiet) {
    const sh = liveShares.get(id);
    if (!sh) return;
    liveShares.delete(id);
    clearInterval(sh.timer);
    try { if (sh.reader) sh.reader.cancel(); } catch { /* fine */ }
    if (sh.frame) { try { sh.frame.close(); } catch { /* fine */ } sh.frame = null; }
    for (const t of sh.stream.getTracks()) t.stop();
    const im = images.get(id);
    if (im && im.live) {
      if (sh.src) { im.srcs = [sh.src]; dropEls(id); }
      im.live = { ...im.live, on: false };
      imgNet.put(im);
      saveImages();
      imgsChanged();
      if (!quiet) toast('Stopped sharing that tab. Its last picture stays; Share again picks up where it left off.', 5000);
    }
    if (liveCur === id) refreshLivePanel();
  }

  // ---------- the Shared tab panel: the whole tab, and a box for the part students see ----------
  // It sits over the other windows on the right, as wide as it needs to be to show the tab in its true shape.
  function openLivePanel(id) {
    liveCur = id;
    $('#live-panel').hidden = false;
    refreshLivePanel();
  }
  function closeLivePanel() { $('#live-panel').hidden = true; const v = $('#lp-video'); v.pause(); v.srcObject = null; }
  function refreshLivePanel() {
    const p = $('#live-panel');
    if (p.hidden) return;
    const im = liveCur && images.get(liveCur), sh = im && liveShares.get(im.id), v = $('#lp-video'), still = $('#lp-still');
    if (!im || !im.live) { closeLivePanel(); return; }
    $('#lp-name').textContent = sh ? sh.label : 'The sharing has ended';
    $('#lp-name').title = sh ? sh.label : '';
    if (sh) {
      if (v.srcObject !== sh.stream) { v.srcObject = sh.stream; v.play().catch(() => {}); }
      v.hidden = false; still.hidden = true;
    } else {
      v.pause(); v.srcObject = null; v.hidden = true;
      // The last picture is only the part that showed: it sits where that part was in the tab.
      const e = liveEl(im), c = im.live.crop;
      still.hidden = !e; if (e) still.src = e.src;
      Object.assign(still.style, { position: 'absolute', left: c.x * 100 + '%', top: c.y * 100 + '%', width: c.w * 100 + '%', height: c.h * 100 + '%' });
    }
    if (sh) still.removeAttribute('style');
    // Ended: the part that showed stays marked, for sharing again.
    $('#lp-crop').hidden = false;
    $('#lp-crop').classList.toggle('ended', !sh);
    $('#lp-whole').hidden = !sh;
    $('#lp-stop').hidden = !sh;
    const url = im.live.url, opened = liveOpened.has(im.id);
    let host = '';
    try { host = url ? new URL(url).host : ''; } catch { host = ''; }
    $('#lp-again').hidden = !!sh;
    // Always there: it opens the tab's page, or says there is no link to open.
    const op = $('#lp-open');
    op.hidden = false;
    op.disabled = !url;
    op.textContent = url ? 'Open the page' : 'There is no link';
    op.title = url ? url : 'Paste the tab\u2019s link below, and this opens it';
    if (document.activeElement !== $('#lp-url')) $('#lp-url').value = url || '';
    $('#lp-note').textContent = sh
      ? 'Drag the box to choose what your students see; drag its edges or corners to change its size. They get a fresh picture every 2 seconds when it changes.'
      : opened ? `${host || 'The page'} is open in a new tab. Press Share a tab and pick it in the list: it goes back in this window, with the same part showing.`
        : url ? `Open the page opens ${host} in a new tab. Then press Share a tab and pick it: it goes back in this window, with the same part showing.`
          : 'Share a tab: pick the tab in the list, and it goes back in this window with the same part showing. Put the tab’s link below for an Open the page button.';
    layoutLivePanel();
  }
  // The panel's size: the tab in its true shape, as big as fits.
  function layoutLivePanel() {
    const p = $('#live-panel');
    if (p.hidden) return;
    const im = liveCur && images.get(liveCur), sh = im && liveShares.get(im.id);
    if (!im) return;
    const vw = (sh && (sh.video.videoWidth || (sh.frame && sh.frame.displayWidth))) || (im.live.cw / im.live.crop.w) || 1280;
    const vh = (sh && (sh.video.videoHeight || (sh.frame && sh.frame.displayHeight))) || (im.live.ch / im.live.crop.h) || 800;
    const top = p.getBoundingClientRect().top, maxW = Math.min(1100, innerWidth - 24 - 32), maxH = innerHeight - top - 12 - 185;   // room under the tab for the note, the buttons and the link
    let w = maxW, h = w * vh / vw;
    if (h > maxH) { h = Math.max(120, maxH); w = h * vw / vh; }
    const stage = $('#lp-stage');
    stage.style.width = Math.round(w) + 'px'; stage.style.height = Math.round(h) + 'px';
    placeLiveCrop();
  }
  function placeLiveCrop() {
    const im = liveCur && images.get(liveCur);
    if (!im || !im.live) return;
    const c = im.live.crop, box = $('#lp-crop');
    Object.assign(box.style, { left: c.x * 100 + '%', top: c.y * 100 + '%', width: c.w * 100 + '%', height: c.h * 100 + '%' });
  }
  // Dragging the box (to move it) or one of its handles (to change its size).
  function liveCropDrag(e) {
    const im = liveCur && images.get(liveCur), sh = im && liveShares.get(im.id);
    if (!im || !sh) return;
    e.preventDefault();
    const stage = $('#lp-stage').getBoundingClientRect(), h = e.target.dataset.h || 'move', c0 = { ...im.live.crop };
    const sx = e.clientX, sy = e.clientY, MIN = 0.04;
    const box = $('#lp-crop');
    try { box.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const move = ev => {
      const dx = (ev.clientX - sx) / stage.width, dy = (ev.clientY - sy) / stage.height;
      let { x, y, w, h: hh } = c0;
      if (h === 'move') { x = clamp(x + dx, 0, 1 - w); y = clamp(y + dy, 0, 1 - hh); }
      else {
        if (h.includes('w')) { const nx = clamp(x + dx, 0, x + w - MIN); w += x - nx; x = nx; }
        if (h.includes('e')) w = clamp(w + dx, MIN, 1 - x);
        if (h.includes('n')) { const ny = clamp(y + dy, 0, y + hh - MIN); hh += y - ny; y = ny; }
        if (h.includes('s')) hh = clamp(hh + dy, MIN, 1 - y);
      }
      im.live = { ...im.live, crop: { x: r4(x), y: r4(y), w: r4(w), h: r4(hh) } };
      placeLiveCrop();
    };
    const up = () => {
      box.removeEventListener('pointermove', move);
      box.removeEventListener('pointerup', up);
      box.removeEventListener('pointercancel', up);
      sh.t = 0;                          // show the new part straight away
      liveTick(im.id);
      saveImages();
    };
    box.addEventListener('pointermove', move);
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
  }
  function buildLivePanel() {
    for (const b of $$('#tools-pop [data-shape]')) b.addEventListener('click', () => { closePops(); startShape(b.dataset.shape); });
    $('#live-btn').addEventListener('click', liveBlank);
    // Two buttons, because a browser lets a page do only one of these per click: open the page, then share its tab.
    $('#lp-open').addEventListener('click', () => {
      const im = liveCur && images.get(liveCur);
      if (!im || !im.live || !im.live.url) return;
      window.open(im.live.url, '_blank');
      liveOpened.add(im.id);
      refreshLivePanel();
    });
    $('#lp-again').addEventListener('click', () => {
      const im = liveCur && images.get(liveCur);
      if (!im || !im.live || liveShares.has(im.id)) return;
      liveStart(im.id);
    });
    $('#lp-url').addEventListener('change', () => {
      const im = liveCur && images.get(liveCur);
      if (!im || !im.live) return;
      const raw = $('#lp-url').value.trim(), url = cleanUrl(/^[\w-]+(\.[\w-]+)+/.test(raw) && !/^https?:/i.test(raw) ? 'https://' + raw : raw);
      if (raw && !url) { toast('That doesn\u2019t look like a link. Copy it from the tab\u2019s address bar.', 4000); return; }
      im.live = { ...im.live, url };
      liveOpened.delete(im.id);
      saveImages();
      refreshLivePanel();
    });
    $('#lp-close').addEventListener('click', closeLivePanel);
    $('#lp-stop').addEventListener('click', () => { if (liveCur) liveEnd(liveCur); });
    $('#lp-whole').addEventListener('click', () => {
      const im = liveCur && images.get(liveCur), sh = im && liveShares.get(im.id);
      if (!im || !sh) return;
      im.live = { ...im.live, crop: { x: 0, y: 0, w: 1, h: 1 } };
      placeLiveCrop();
      sh.t = 0; liveTick(im.id); saveImages();
    });
    $('#lp-crop').addEventListener('pointerdown', liveCropDrag);
    $('#lp-video').addEventListener('loadedmetadata', layoutLivePanel);
    $('#lp-video').addEventListener('resize', layoutLivePanel);
    addEventListener('resize', layoutLivePanel);
    $('#pic-live').addEventListener('click', () => {
      const im = picked();
      if (!im || !im.live) return;
      if (im.live.blank) liveStart(im.id);            // Chrome asks which tab (this click lets it)
      else openLivePanel(im.id);
    });
  }

  // ---------- toolbar ----------
  function buildToolbar() {
    for (const b of $$('#tool-buttons [data-tool]')) b.addEventListener('click', () => toolButton(b.dataset.tool));
    for (const b of $$('#sel-pop [data-selby]')) b.addEventListener('click', () => {
      selFree = b.dataset.selby === 'free';
      store.set('rtn-class-selby', selFree ? 'free' : 'rect');
      markSelBy();
    });
    buildSkillMenu();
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
    $('#sel-fliph').addEventListener('click', () => flipSel(true));
    $('#sel-flipv').addEventListener('click', () => flipSel(false));
    $('#sel-del').addEventListener('click', deleteSel);
    $('#pic-copy').addEventListener('click', copyBtn);
    $('#pic-dup').addEventListener('click', duplicateSel);
    $('#paste-btn').addEventListener('click', () => { closePops(); pasteClip(); });
    $('#stu-pic-btn').addEventListener('click', () => { closePops(); $('#stu-pic-file').click(); });
    $('#stu-pic-file').addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) studentPics(f, null); });
    $('#pic-bar').addEventListener('pointerdown', e => e.stopPropagation());
    $('#pic-prev').addEventListener('click', () => imgTurn(-1));
    $('#pic-next').addEventListener('click', () => imgTurn(1));
    $('#pic-crop').addEventListener('click', () => setCrop(!(imgCrop && imgCrop === imgSel)));
    $('#pic-zin').addEventListener('click', () => { const im = picked(); if (im) zoomContent(im, 1.25, im.x + im.w / 2, im.y + im.h / 2); });
    $('#pic-zout').addEventListener('click', () => { const im = picked(); if (im) zoomContent(im, 1 / 1.25, im.x + im.w / 2, im.y + im.h / 2); });
    $('#pic-more-btn').addEventListener('click', () => { picMore = !picMore; store.set('rtn-class-picmore', picMore); dirty = true; });
    $('#pic-toc').addEventListener('click', openToc);
    $('#pic-choose').addEventListener('click', imgChoosePages);
    $('#pic-files').addEventListener('click', () => { const im = picked(); if (im) savePictureToFiles(im); });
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
    for (const p of $$('.pop')) if (!(keepStyle && (p.id === 'style-pop' || p.id === 'sel-pop'))) p.hidden = true;
    for (const b of $$('[aria-haspopup]')) if (!(keepStyle && b.id === 'style-btn')) b.setAttribute('aria-expanded', 'false');
  }
  // Tapping elsewhere closes menus, but the colors stay open until their button is pressed again.
  document.addEventListener('pointerdown', e => { if (!e.target.closest || !e.target.closest('.pop, [aria-haspopup]')) closePops(true); });

  function setTool(t) {
    if (!canChooseTools()) return;
    if ((t === 'skill' || t === 'card' || t === 'fill') && !role.host) t = 'select';
    if (t === 'win' && !role.host) t = 'pen';                 // students have no window tool: their tools work widgets
    if (t === 'skill' && !skillHook) return;
    if (capture && t !== 'snip') { const cap = capture; capture = null; cap.resolve(null); }
    if (t !== 'skill') skillDrop();
    if (t !== 'card') cardMenuHide();
    if (t === 'skill' && skillHook) skillHook.open();
    const was = tgt().tool;
    if (textEdit && t !== 'text') closeText();
    if (t === 'hand' && viewLocked() && !fromPen) return;
    if (t !== 'shape' && draft && (draft.st || me) === tgt()) { draft = null; dirty = true; }
    tgt().tool = t;
    if (t !== was || (t !== 'select' && t !== 'win')) clearSel();
    if (!(t === 'pen' || t === 'hl')) closeStyle();
    if (t !== 'select') $('#sel-pop').hidden = true;
    toolChanged();
  }
  // Pressing the pen or highlighter opens its colors; they stay open until that tool's button is pressed again.
  function closeStyle() { $('#style-pop').hidden = true; }
  // Which ink the open colors are for: 'pen', 'hl', or null when they're closed.
  function styleFor() { const p = $('#style-pop'); return !p.hidden && (p.dataset.for === 'pen' || p.dataset.for === 'hl') ? p.dataset.for : null; }
  function toolButton(t) {
    if (t === 'card' && role.host) {
      if (tgt().tool !== t) { regionTool('card'); cardHow(); }
      return;
    }
    if (t === 'select' && canChooseTools()) {
      // Like the colors: Rectangle or Free form, open until the select button is pressed again.
      const pop = $('#sel-pop'), same = tgt().tool === t;
      if (same && !pop.hidden) { pop.hidden = true; return; }
      if (!same) setTool(t);
      for (const p of $$('.pop')) if (p !== pop) p.hidden = true;
      markSelBy();
      pop.hidden = false;
      positionPop(pop, $('#tool-buttons [data-tool="select"]'));
      return;
    }
    if ((t === 'pen' || t === 'hl') && canChooseTools()) {
      const pop = $('#style-pop'), same = tgt().tool === t;
      if (same && !pop.hidden) { closeStyle(); return; }
      if (!same) setTool(t);
      for (const p of $$('.pop')) if (p !== pop) p.hidden = true;
      pop.hidden = false;
      pop.dataset.for = t;
      positionPop(pop, $(`#tool-buttons [data-tool="${t}"]`));
      updateToolbar();
      return;
    }
    setTool(t);
  }
  function setStyle(p) {
    if (!canChooseTools()) return;
    if (textEdit && p.color) { textEdit.color = p.color; placeText(); setTimeout(() => textEdit && textEdit.ta.focus(), 0); }
    const T = tgt(), forT = styleFor();
    // The colors belong to the tool whose button opened them (the reMarkable's highlighter, say), not the mouse's.
    const ink = forT ? inks[forT] : inkFor(T.tool);
    if (p.color) ink.color = p.color;
    if (p.size != null) ink.size = p.size;
    const sh = role.host && shSel && shapes.get(shSel);
    if (sh) {
      // A selected shape takes the color or thickness picked.
      const before = shCopy(sh);
      if (p.color) sh.color = p.color;
      if (p.size != null && sh.kind !== 'text') sh.w = SIZES.pen[p.size];
      shNet.put(sh); save();
      pushUndo({ type: 'shapes', before: [{ id: sh.id, sh: before }], after: [{ id: sh.id, sh: shCopy(sh) }] });
      updateToolbar();
      return;
    }
    if (p.color && !(T.tool === 'pen' || T.tool === 'hl')) T.tool = forT || 'pen';   // picking a color means "I want to write"
    toolChanged();
  }
  function toolChanged() {
    LOG('tool', `mouse: ${me.tool} ${inkFor(me.tool).color} size ${inkFor(me.tool).size} · reMarkable: ${rmT.tool}`);
    if (role.host) { store.set('rtn-class-rmtool', rmT); store.set('rtn-class-inks', inks); }
    updateToolbar();
    if (!role.host && student.connected) net.tool({ type: me.tool, color: me.color, size: me.size });
  }

  // ---------- the toolbar can be dragged anywhere by its grip ----------
  // Dropped near the left or right edge it stands up as a column. Double-tap the grip to put it back.
  // Where it was put, for an upright screen (p) and a wide one (l): { v: column?, x, y: center as a share of the screen }
  const tbPos = { p: store.get('rtn-class-tb-p', 0) || null, l: store.get('rtn-class-tb-l', 0) || null };
  const orient = () => (innerWidth >= innerHeight ? 'l' : 'p');
  // The teacher's toolbar goes where Settings say (the bottom, unless chosen otherwise); a student's stands on the left
  // of a wide screen.
  let tbPref = null, stuStart = null;
  const tbHome = () => (role.host && tbPref ? (tbPref === 'bottom' ? null : { v: true, x: tbPref === 'right' ? 1 : 0, y: 0.5, home: true })
    : orient() === 'l' ? { v: true, x: 0, y: 0.5, home: true } : null);
  function placeToolbar() {
    const tb = $('#toolbar');
    // In the frame on a computer, the tools sit in the bottom bar. The student view puts them where the student has them.
    let pos = framed() ? null : (role.preview && role.dev ? role.dev.tb : tbPos[orient()]) || tbHome();
    tb.classList.toggle('vertical', !!(pos && pos.v));
    tb.style.left = tb.style.top = tb.style.bottom = tb.style.transform = '';
    if (pos && pos.home && role.host && rm.scr && tb.offsetHeight + 16 <= rm.scr.h) {
      // Inside the left (or right) of the reMarkable page, so the pen can tap the tools.
      Object.assign(tb.style, { left: Math.round(pos.x ? rm.scr.x + rm.scr.w - tb.offsetWidth - 8 : rm.scr.x + 8) + 'px', top: Math.round(rm.scr.y + rm.scr.h / 2 - tb.offsetHeight / 2) + 'px', bottom: 'auto', transform: 'none' });
      pos = false;
    }
    if (pos) {
      const r = tb.getBoundingClientRect();
      const x = clamp(pos.x * innerWidth - r.width / 2, 4, Math.max(4, innerWidth - r.width - 4));
      const y = clamp(pos.y * innerHeight - r.height / 2, 4, Math.max(4, innerHeight - r.height - 4));
      Object.assign(tb.style, { left: x + 'px', top: y + 'px', bottom: 'auto', transform: 'none' });
    } else if (pos === null && role.host && rm.scr && tb.offsetWidth + 16 <= rm.scr.w) {
      // Inside the bottom of the reMarkable page, so the pen can tap the tools.
      tb.style.left = Math.round(rm.scr.x + rm.scr.w / 2) + 'px';
      tb.style.bottom = Math.round(Math.max(8, H - (rm.scr.y + rm.scr.h) + 8)) + 'px';
    }
    // Windows open on the right (Students, Notes…): a column of tools there steps out to their left.
    if (tb.classList.contains('vertical') && document.body.classList.contains('panel-open') && innerWidth > 700) {
      const r = tb.getBoundingClientRect(), pw = parseFloat(getComputedStyle(document.body).getPropertyValue('--panels-w')) || 332;
      const edge = innerWidth - pw - 12 - 8;
      if (r.right > edge) Object.assign(tb.style, { left: Math.round(Math.max(4, edge - r.width)) + 'px', transform: 'none' });
    }
    // A window open on the left (the teacher page's skill check): the tools step out from under it.
    if (leftInset) {
      const r = tb.getBoundingClientRect();
      if (r.left < leftInset && r.bottom > 60) tb.style.left = Math.round(parseFloat(getComputedStyle(tb).left) + leftInset - r.left) + 'px';
    }
    if (!role.host) scheduleReport();
  }
  let leftInset = 0;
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
        tbPos[orient()] = { v: tb.classList.contains('vertical'), x: (r.left + r.width / 2) / W, y: (r.top + r.height / 2) / H };
      } else if (Date.now() - lastTap < 450) {
        tbPos[orient()] = null;
        toast('The toolbar is back in its usual spot.', 2000);
      } else { lastTap = Date.now(); return; }
      store.set('rtn-class-tb-' + orient(), tbPos[orient()] || 0);
      placeToolbar();
    };
    g.addEventListener('pointerup', up);
    g.addEventListener('pointercancel', up);
  }
  // Pop-ups open next to the toolbar, wherever it is.
  function positionPop(pop, near) {
    const tbEl = $('#toolbar'), r = pop.getBoundingClientRect(), m = 8;
    let tb = tbEl.getBoundingClientRect();
    // Next to one button: over it (or beside it, on an upright toolbar).
    if (near && !near.hidden) { const b = near.getBoundingClientRect(); tb = tbEl.classList.contains('vertical') ? { left: tb.left, right: tb.right, top: b.top, bottom: b.bottom, width: tb.width, height: b.height } : { left: b.left, right: b.right, top: tb.top, bottom: tb.bottom, width: b.width, height: tb.height }; }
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
    const pen = role.host && rm.enabled;
    const mark = (b, on) => b.toggleAttribute('data-rm', !!(pen && on));
    for (const b of $$('#tool-buttons [data-tool]')) { b.setAttribute('aria-pressed', String(b.dataset.tool === me.tool)); mark(b, b.dataset.tool === rmT.tool); }
    $('#tools-btn').setAttribute('aria-pressed', String(['shape', 'text', 'fill', 'snip', 'cover'].includes(me.tool)));
    mark($('#tools-btn'), ['shape', 'text', 'fill', 'snip', 'cover'].includes(rmT.tool));
    for (const [id, t] of [['#text-add', 'text'], ['#fill-add', 'fill'], ['#snip-add', 'snip'], ['#cover-add', 'cover']]) { const b = $(id); if (b) { b.setAttribute('aria-pressed', String(me.tool === t)); mark(b, rmT.tool === t); } }
    for (const b of $$('#tools-pop [data-shape]')) { b.setAttribute('aria-pressed', String(me.tool === 'shape' && me.shape === b.dataset.shape)); mark(b, rmT.tool === 'shape' && rmT.shape === b.dataset.shape); }
    $('[data-tool="hand"]').hidden = viewLocked();
    for (const d of $$('.style-dot')) {
      d.style.setProperty('--c', me.color);
      d.style.setProperty('--s', [8, 12, 17][me.size] + 'px');
    }
    // Each pen shows its own color, under its icon.
    for (const t of ['pen', 'hl']) { const b = $(`#tool-buttons [data-tool="${t}"]`); if (b) b.style.setProperty('--pen-c', inks[t].color); }
    const sf = styleFor(), sty = sf ? inks[sf] : inkFor(me.tool);
    $('#style-pop').classList.toggle('for-hl', (sf || me.tool) === 'hl');
    for (const b of $$('#swatches .swatch')) b.setAttribute('aria-pressed', String(b.dataset.color === sty.color));
    for (const b of $$('#sizes .size')) b.setAttribute('aria-pressed', String(+b.dataset.size === sty.size));
    const lockedTools = !canChooseTools();
    $('#tool-buttons').hidden = lockedTools;
    $('#style-btn').hidden = true;
    if (lockedTools) closeStyle();
    const sk = $('#tool-buttons [data-tool="skill"]');
    if (sk) sk.hidden = !skillHook;
    $('#locked-note').hidden = !lockedTools;
    if (lockedTools) {
      $('#locked-text').textContent = `${TEACHER} picked your ${TOOL_NAMES[me.tool]}`;
      $('#locked-note .style-dot').hidden = !(me.tool === 'pen' || me.tool === 'hl');
    }
    for (const b of $$('#zoom-ctl button')) b.disabled = viewLocked();
    updateTextBar();
    if (lockedTools !== updateToolbar.locked) { updateToolbar.locked = lockedTools; placeToolbar(); }
    updateCursor();
    dirty = true;
  }

  function exportPNG() {
    placed();
    const list = [...strokes.values()].filter(shown), pics = [...images.values()].filter(im => im.pg === page.cur), shs = [...shapes.values()].filter(sh => sh.pg === page.cur);
    if (!list.length && !pics.length && !shs.length) { toast('This page is empty, so there is nothing to save yet.'); return; }
    const bb = contentBox(list, pics, 40, shs);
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
  function contentBox(list, pics, pad, shs = []) {
    const bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (const sh of shs) {
      const b = shapeBox(sh), m = sh.kind === 'axes' ? sh.step + 20 : sh.w;
      bb[0] = Math.min(bb[0], b[0] - m); bb[1] = Math.min(bb[1], b[1] - m); bb[2] = Math.max(bb[2], b[2] + m); bb[3] = Math.max(bb[3], b[3] + m);
    }
    for (const s of list) {
      bb[0] = Math.min(bb[0], s.bb[0] - s.w); bb[1] = Math.min(bb[1], s.bb[1] - s.w);
      bb[2] = Math.max(bb[2], s.bb[2] + s.w); bb[3] = Math.max(bb[3], s.bb[3] + s.w);
    }
    for (const im of pics) {
      const q = im.wg ? imReach(im) : [im.x, im.y, im.x + im.w, im.y + im.h];
      bb[0] = Math.min(bb[0], q[0]); bb[1] = Math.min(bb[1], q[1]);
      bb[2] = Math.max(bb[2], q[2]); bb[3] = Math.max(bb[3], q[3]);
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
  // A page with cards comes first with every card closed, then once for each way its cards can be open (a card opens
  // only on an open card): each card is a link to the page where it is open, and an open card back to where it is
  // closed.
  async function exportPDF() {
    const pages = [];
    placed();
    for (let pg = 0; pg < page.count; pg++) {
      const list = [...strokes.values()].filter(s => s.pg === pg && !s.hid), pics = [...images.values()].filter(im => im.pg === pg), shs = [...shapes.values()].filter(sh => sh.pg === pg);
      const byLy = (a, b) => lyOf(a) - lyOf(b);
      list.sort(byLy); pics.sort(byLy); shs.sort(byLy);
      const cds = [...cards.values()].filter(c => c.pg === pg);
      if (list.length || pics.length || shs.length) pages.push({ list, pics, shs, pg, cds });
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
    const objs = [enc.encode('<< /Type /Catalog /Pages 2 0 R >>'), null, enc.encode('<< /Type /ExtGState /BM /Darken >>'),
      enc.encode('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'), enc.encode('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>'),
      enc.encode('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>')];
    const stream = (dict, bytes) => {
      objs.push(join([enc.encode(`<< ${dict} /Length ${bytes.length} >>\nstream\n`), bytes, enc.encode('\nendstream')]));
      return objs.length;
    };
    // Every PDF page there will be, so the links can point at pages not made yet: { P, open: the open cards' ids }.
    const out = [];
    let capped = false;
    for (const P of pages) {
      const ids = new Set(P.cds.map(c => c.id));
      P.paOf = c => (c.pa && ids.has(c.pa) ? c.pa : '');
      const combos = cardCombos(P.cds, P.paOf);
      if (combos.capped) capped = true;
      P.idx = new Map();
      for (const s of combos) { P.idx.set(s.slice().sort().join(), out.length); out.push({ P, open: new Set(s) }); }
    }
    const pageObj = out.map(() => { objs.push(null); return objs.length; });
    const pics = new Map();            // picture id -> its image's object number (each picture goes in once)
    const wgPics = new Map();          // widget id -> { n, r: where it goes } or null
    const kids = [];
    for (let pi = 0; pi < out.length; pi++) {
      const { P, open } = out[pi], { list, shs, pg, cds } = P;
      // The same size for every way the cards are open: room for each card open.
      const bb = contentBox(list, P.pics, 30, shs);
      for (const c of cds) for (const r of [c.r0, c.r1]) { bb[0] = Math.min(bb[0], r[0] - 12); bb[1] = Math.min(bb[1], r[1] - 12); bb[2] = Math.max(bb[2], r[0] + r[2] + 12); bb[3] = Math.max(bb[3], r[1] + r[3] + 12); }
      bb[0] = Math.max(0, bb[0]); bb[1] = Math.max(0, bb[1]); bb[2] = Math.min(PAGE_W, bb[2]); bb[3] = Math.min(PAGE_H, bb[3]);
      const bx = bb[0], by = bb[1], bw = bb[2] - bb[0], bh = bb[3] - bb[1];
      const k = Math.min(0.75, 14000 / Math.max(bw, bh));      // 0.75 pt per board unit; PDF pages top out near 14400 pt
      const PW = bw * k, PH = bh * k;
      const ops = [`${f(k)} 0 0 ${f(-k)} ${f(-bx * k)} ${f(PH + by * k)} cm`, '1 J 1 j', `0 0 ${PAGE_W} ${PAGE_H} re W n`];
      const rect = r => `${f(r[0])} ${f(r[1])} ${f(r[2])} ${f(r[3])} re`;
      const paperOps = r => {
        for (const g of paperGroups(paperOf(pg), r, k * 1.4)) {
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
      };
      paperOps([bx, by, bx + bw, by + bh]);
      const links = [];
      // What is on the board (lv '') or on one card: each picture, then the writing on it (cut off at its edges), the
      // shapes, the writing; then the cards on it (clip: where they can be seen, for their links).
      const levelOps = async (lv, clip) => {
        for (const im of P.pics) {
          if (lvOf(im) !== lv) continue;
          if (im.kc) ops.push(`q ${rect(im.kc)} W n`);
          if (im.wg) { await widgetOps(im); if (im.kc) ops.push('Q'); continue; }
          let n = pics.get(im.id);
          if (n === undefined) {
            const jpg = await pictureJpeg(im);
            n = jpg ? stream(`/Type /XObject /Subtype /Image /Width ${jpg.w} /Height ${jpg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpg.bytes) : 0;
            pics.set(im.id, n);
          }
          if (n) {
            const r = contentRect(im);
            ops.push(`q ${f(im.x)} ${f(im.y)} ${f(im.w)} ${f(im.h)} re W n ${f(r.w)} 0 0 ${f(-r.h)} ${f(r.x)} ${f(r.y + r.h)} cm /Im${n} Do Q`);
          }
          const on = list.filter(s => s.n && s.im === im.id);
          if (on.length) { ops.push(`q ${f(im.x)} ${f(im.y)} ${f(im.w)} ${f(im.h)} re W n`); inkOps(on); ops.push('Q'); }
          if (im.kc) ops.push('Q');
        }
        for (const sh of shs) {
          if (lvOf(sh) !== lv) continue;
          if (sh.kc) ops.push(`q ${rect(sh.kc)} W n`);
          shapeOps(sh);
          if (sh.kc) ops.push('Q');
        }
        inkOps(list.filter(s => !s.n && lvOf(s) === lv));
        for (const c of cds) {
          if (P.paOf(c) !== lv) continue;
          const on = open.has(c.id), r = on ? c.r1 : c.r0;
          ops.push('q', `${rect(r)} W n`, '1 1 1 rg', `${rect(r)} f`);
          paperOps([r[0], r[1], r[0] + r[2], r[1] + r[3]]);
          const x0 = Math.max(r[0], clip[0]), y0 = Math.max(r[1], clip[1]), x1 = Math.min(r[0] + r[2], clip[2]), y1 = Math.min(r[1] + r[3], clip[3]);
          if (x1 > x0 && y1 > y0) {
            const next = new Set(open);
            if (on) { next.delete(c.id); for (const d of cdDesc(c.id)) next.delete(d.id); } else next.add(c.id);
            const to = P.idx.get([...next].sort().join());
            if (to !== undefined) links.push({ r: [x0, y0, x1, y1], to });
          }
          await levelOps(c.id, [x0, y0, x1, y1]);
          ops.push('Q', `q 0.6 0.63 0.78 RG ${f(1 / k)} w ${rect(r)} S Q`);
        }
      };
      // A widget (a graph, a calculator, a graph's list in its own window): drawn as on the board, then put in as a
      // picture with see-through parts; the writing on it stays sharp (on a graph's list: not cut off at the graph).
      async function widgetOps(im) {
        let w = wgPics.get(im.id);
        if (w === undefined) {
          w = await widgetImage(im);
          if (w) {
            const sm = w.alpha ? stream(`/Type /XObject /Subtype /Image /Width ${w.w} /Height ${w.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, w.alpha) : 0;
            w.n = stream(`/Type /XObject /Subtype /Image /Width ${w.w} /Height ${w.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${w.flate ? 'FlateDecode' : 'DCTDecode'}${sm ? ` /SMask ${sm} 0 R` : ''}`, w.bytes);
            pics.set(im.id, w.n);
            w.alpha = w.bytes = null;
          }
          wgPics.set(im.id, w);
        }
        if (w) ops.push(`q ${f(w.r[2])} 0 0 ${f(-w.r[3])} ${f(w.r[0])} ${f(w.r[1] + w.r[3])} cm /Im${w.n} Do Q`);
        const on = list.filter(s => s.n && s.im === im.id), keys = isGraph(im) ? listKeys(im) : null;
        const inside = keys ? on.filter(s => !keys.has(s.ok)) : on, onList = keys ? on.filter(s => keys.has(s.ok)) : [];
        if (inside.length) { ops.push(`q ${f(im.x)} ${f(im.y)} ${f(im.w)} ${f(im.h)} re W n`); inkOps(inside); ops.push('Q'); }
        if (onList.length) inkOps(onList);
      }
      await levelOps('', [bx, by, bx + bw, by + bh]);
      function shapeOps(sh) {
        ops.push('q', `${rgb(sh.color)} RG ${rgb(sh.color)} rg`, `${f(sh.w)} w`);
        if (sh.kind === 'text' && sh.fill) {
          const co = Math.cos(sh.rot || 0), si = Math.sin(sh.rot || 0), fs = fillFs(sh), pad = sh.bh * FILL_PAD;
          ops.push(`${f(co)} ${f(si)} ${f(-si)} ${f(co)} ${f(sh.x)} ${f(sh.y)} cm`, '0.56 0.58 0.76 RG 1 w', `0 0 ${f(sh.bw)} ${f(sh.bh)} re S`);
          if (sh.t) ops.push(`BT /F3 ${f(fs)} Tf 1 0 0 -1 ${f(pad)} ${f(sh.bh / 2 + fs * 0.33)} Tm (${pdfText(sh.t)}) Tj ET`);
        } else if (sh.kind === 'text') {
          const co = Math.cos(sh.rot || 0), si = Math.sin(sh.rot || 0);
          textLines(sh).forEach((l, i) => {
            const ly = (i * 1.2 + 0.9) * sh.fs;
            ops.push(`BT /F3 ${f(sh.fs)} Tf ${f(co)} ${f(si)} ${f(si)} ${f(-co)} ${f(sh.x - si * ly)} ${f(sh.y + co * ly)} Tm (${pdfText(l)}) Tj ET`);
          });
        } else if (sh.kind === 'circle') {
          const { cx, cy, r } = sh, k = 0.5523 * r;
          ops.push(`${f(cx + r)} ${f(cy)} m ${f(cx + r)} ${f(cy + k)} ${f(cx + k)} ${f(cy + r)} ${f(cx)} ${f(cy + r)} c ${f(cx - k)} ${f(cy + r)} ${f(cx - r)} ${f(cy + k)} ${f(cx - r)} ${f(cy)} c`,
            `${f(cx - r)} ${f(cy - k)} ${f(cx - k)} ${f(cy - r)} ${f(cx)} ${f(cy - r)} c ${f(cx + k)} ${f(cy - r)} ${f(cx + r)} ${f(cy - k)} ${f(cx + r)} ${f(cy)} c S`);
          const d = Math.max(2.5, sh.w * 0.9);
          ops.push(`${f(d * 2)} w ${f(cx)} ${f(cy)} m ${f(cx)} ${f(cy)} l S`);
        } else if (sh.kind === 'poly') {
          const q = sh.pts;
          ops.push(`${f(q[0])} ${f(q[1])} m ` + Array.from({ length: q.length / 2 - 1 }, (_, i) => `${f(q[2 * i + 2])} ${f(q[2 * i + 3])} l`).join(' ') + ' h S');
        } else {
          const P = axesParts(sh);
          if (sh.rot) {
            const co = Math.cos(sh.rot), si = Math.sin(sh.rot);
            ops.push(`${f(co)} ${f(si)} ${f(-si)} ${f(co)} ${f(sh.ox - sh.ox * co + sh.oy * si)} ${f(sh.oy - sh.ox * si - sh.oy * co)} cm`);
          }
          for (const [x1, y1, x2, y2, lw] of P.lines) ops.push(`${f(lw)} w ${f(x1)} ${f(y1)} m ${f(x2)} ${f(y2)} l S`);
          for (const t of P.tris) ops.push(`${f(t[0])} ${f(t[1])} m ${f(t[2])} ${f(t[3])} l ${f(t[4])} ${f(t[5])} l h f`);
          for (const l of P.labels) {
            const wd = l.t.length * l.fs * 0.556, x = l.align === 'right' ? l.x - wd : l.align === 'center' ? l.x - wd / 2 : l.x;
            const y = l.base === 'top' ? l.y + l.fs * 0.75 : l.y + l.fs * 0.35;
            ops.push(`BT /${l.it ? 'F2' : 'F1'} ${f(l.fs)} Tf 1 0 0 -1 ${f(x)} ${f(y)} Tm (${pdfText(l.t)}) Tj ET`);
          }
        }
        ops.push('Q');
      }
      function inkOps(ink) {
        for (const pass of ['hl', 'pen']) for (const s of ink) if (s.tool === pass) strokeOps(s);
      }
      function strokeOps(s) {
        {
          const p = s.pts, n = p.length / 2;
          if (!n) return;
          const ws = s.ws;
          ops.push('q');
          if (s.kc) ops.push(`${rect(s.kc)} W n`);       // a copy cut off at a card's edge
          if (s.tool === 'hl') ops.push('/GS1 gs');
          ops.push(`${rgb(s.tool === 'hl' ? hlTint(s.color) : s.color)} RG`, `${f(ws ? ws[0] : s.w)} w`, `${f(p[0])} ${f(p[1])} m`);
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
      // The links, on top of one another in drawing order (a card on an open card is over it).
      const annots = links.map(({ r, to }) => {
        const q = [(r[0] - bx) * k, PH - (r[3] - by) * k, (r[2] - bx) * k, PH - (r[1] - by) * k];
        objs.push(enc.encode(`<< /Type /Annot /Subtype /Link /Rect [${q.map(f).join(' ')}] /Border [0 0 0] /Dest [${pageObj[to]} 0 R /Fit] >>`));
        return objs.length + ' 0 R';
      });
      const xo = [...pics.values()].filter(Boolean).map(n => `/Im${n} ${n} 0 R`);
      objs[pageObj[pi] - 1] = enc.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(PW)} ${f(PH)}] /Resources << /ExtGState << /GS1 3 0 R >> /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> /XObject << ${xo.join(' ')} >> >> /Contents ${content} 0 R${annots.length ? ` /Annots [${annots.join(' ')}]` : ''} >>`);
      kids.push(pageObj[pi]);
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
    toast((kids.length === 1 ? 'Saved 1 page as a PDF.' : `Saved ${kids.length} pages as a PDF.`) + (capped ? ' A page had too many cards to show every way they open, so some are left out.' : ''), capped ? 6000 : 3000);
  }
  // Every way the cards on one page can be open (each a list of the open cards' ids), all closed first. A card opens
  // only on an open card (or the board). At most 64 ways a page.
  function cardCombos(cds, paOf, cap = 64) {
    const kids = new Map();
    for (const c of cds) { const p = paOf(c); if (!kids.has(p)) kids.set(p, []); kids.get(p).push(c); }
    let capped = false;
    const ways = (p, d) => {
      let all = [[]];
      for (const c of kids.get(p) || []) {
        const inner = d < 30 ? ways(c.id, d + 1) : [[]], next = [];
        for (const w of all) {
          if (next.length >= cap) { capped = true; break; }
          next.push(w);
          for (const i of inner) { if (next.length >= cap) { capped = true; break; } next.push([...w, c.id, ...i]); }
        }
        all = next;
      }
      return all;
    };
    const out = ways('', 0);
    out.capped = capped;
    return out;
  }
  // Text for a PDF string: plain characters only, with ( ) and \ escaped.
  const pdfText = t => String(t).replace(/[^\x20-\x7e]/g, '?').replace(/[()\\]/g, m => '\\' + m).slice(0, 2000);
  // A widget as a picture for the PDF, drawn as on the board at about 300 dots an inch (less for a very big one):
  // { w, h, r: the part of the board it covers, bytes, flate, alpha (its see-through parts, or null) }.
  async function widgetImage(im) {
    try {
      const q = imReach(im), pad = 6, r = [q[0] - pad, q[1] - pad, q[2] - q[0] + pad * 2, q[3] - q[1] + pad * 2];
      if (!(r[2] > 0 && r[3] > 0)) return null;
      const s = Math.min(4, Math.sqrt(9e6 / (r[2] * r[3]))), w = Math.max(1, Math.ceil(r[2] * s)), h = Math.max(1, Math.ceil(r[3] * s));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const x = c.getContext('2d');
      x.setTransform(w / r[2], 0, 0, h / r[3], -r[0] * w / r[2], -r[1] * h / r[3]);
      drawWidget(x, im);
      if (typeof CompressionStream !== 'function') {           // no way to pack it see-through here: on white
        x.globalCompositeOperation = 'destination-over'; x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
        const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92));
        return { w, h, r, bytes: new Uint8Array(await blob.arrayBuffer()), flate: false, alpha: null };
      }
      const d = x.getImageData(0, 0, w, h).data, rgb = new Uint8Array(w * h * 3), a = new Uint8Array(w * h);
      let solid = true;
      for (let i = 0, j = 0, k = 0; i < d.length; i += 4, j += 3, k++) { rgb[j] = d[i]; rgb[j + 1] = d[i + 1]; rgb[j + 2] = d[i + 2]; a[k] = d[i + 3]; if (d[i + 3] !== 255) solid = false; }
      const pack = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
      return { w, h, r, bytes: await pack(rgb), flate: true, alpha: solid ? null : await pack(a) };
    } catch { return null; }
  }
  // A picture as JPEG bytes on white, for the PDF.
  async function pictureJpeg(im) {
    const e = im.live ? liveEl(im) : imgEl(im);
    if (!e) return null;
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

  // ---------- a picture with its writing, as a PDF in the classroom's files ----------
  // Every page of the picture (a PDF's pages, or a stack of photos), with what was written on each page drawn in.
  async function savePictureToFiles(im) {
    if (im.live || im.wg || !hostOpts || !hostOpts.upload) return;
    toast('Making the PDF…', 2000);
    try {
      placed();
      const pages = [];
      for (let i = 0; i < im.srcs.length; i++) {
        const e = imgEl(im, i);
        if (!e.complete || !e.naturalWidth) await new Promise(r => { e.addEventListener('load', r, { once: true }); e.addEventListener('error', r, { once: true }); });
        if (!e.naturalWidth) continue;
        const key = srcKey(im.srcs[i]);
        const ink = [...strokes.values()].filter(s => s.n && s.pg === im.pg && s.ok === key && (s.on === im.id || anchorImg(s) === im));
        // The page at its own size (at most 2400 across); writing is kept in thousandths of the page's width.
        const k = Math.min(1, 2400 / e.naturalWidth), cw = Math.round(e.naturalWidth * k), ch = Math.round(e.naturalHeight * k);
        const c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        const x = c.getContext('2d');
        x.fillStyle = '#fff'; x.fillRect(0, 0, cw, ch);
        x.drawImage(e, 0, 0, cw, ch);
        x.setTransform(cw / 1000, 0, 0, cw / 1000, 0, 0);
        const list = ink.map(s => {
          const o = { tool: s.tool, color: s.color, w: s.n.w, pts: s.n.pts, ws: s.n.ws || null, bb: [-Infinity, -Infinity, Infinity, Infinity] };
          return o;
        });
        drawStrokes(x, null, list);
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
        pages.push({ w: cw, h: ch, bytes: new Uint8Array(await blob.arrayBuffer()) });
      }
      if (!pages.length) { toast('Could not read the pages of that picture.', 4000); return; }
      const base = (im.pdf && im.pdf.name ? im.pdf.name.replace(/\.pdf$/i, '') : 'Picture') + ' (with writing)';
      const file = new File([imagesPdf(pages)], base.slice(0, 120) + '.pdf', { type: 'application/pdf' });
      await hostOpts.upload(file);
      toast(`Saved "${file.name}" to this classroom's Files.`, 4000);
    } catch { toast('Could not save that PDF.', 4000); }
  }
  // A PDF of whole-page pictures (JPEG), each page a letter-size width.
  function imagesPdf(pages) {
    const enc = new TextEncoder(), objs = [null, null], kids = [];
    for (const pg of pages) {
      const PW = 612, PH = Math.round(612 * pg.h / pg.w * 100) / 100;
      objs.push([enc.encode(`<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\nstream\n`), pg.bytes, enc.encode('\nendstream')]);
      const img = objs.length, body = enc.encode(`q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`);
      objs.push([enc.encode(`<< /Length ${body.length} >>\nstream\n`), body, enc.encode('\nendstream')]);
      const content = objs.length;
      objs.push([enc.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${content} 0 R >>`)]);
      kids.push(objs.length);
    }
    objs[0] = [enc.encode('<< /Type /Catalog /Pages 2 0 R >>')];
    objs[1] = [enc.encode(`<< /Type /Pages /Kids [${kids.map(n => n + ' 0 R').join(' ')}] /Count ${kids.length} >>`)];
    const parts = [enc.encode('%PDF-1.4\n')], offs = [];
    let len = parts[0].length;
    objs.forEach((o, i) => {
      offs.push(len);
      for (const x of [enc.encode(`${i + 1} 0 obj\n`), ...o, enc.encode('\nendobj\n')]) { parts.push(x); len += x.length; }
    });
    parts.push(enc.encode(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
      `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`));
    return new Blob(parts, { type: 'application/pdf' });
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
    b.title = on ? (navigator.keyboard && navigator.keyboard.lock ? 'Leave full screen (or hold Esc)' : 'Leave full screen') : 'Full screen';
    b.querySelector('path').setAttribute('d', on ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5');
    // In full screen, Esc belongs to the board: Chrome and Edge then leave full screen only when Esc is held down
    // (they say so at the top). Other browsers have no such lock, and a press of Esc leaves full screen as before.
    const kb = navigator.keyboard;
    if (kb && kb.lock) { if (on) kb.lock(['Escape']).catch(() => {}); else kb.unlock(); }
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
  function changePage(cur, count, paper, lys) {
    // Finish anything half-done on the old page first.
    if (act && ['draw', 'erase', 'laser', 'lasso', 'move', 'scale', 'rot', 'img', 'shape'].includes(act.kind)) { endAction(); act = { kind: 'none' }; }
    if (act && act.kind === 'mkshape') act = { kind: 'none' };
    draft = null;
    if (role.host && rm.act) rmEndStroke();
    clearSel();
    page.count = clamp(Math.round(count) || 1, 1, MAX_PAGES);
    page.cur = clamp(Math.round(cur) || 0, 0, page.count - 1);
    if (paper) page.paper = cleanPaper(paper);
    if (lys) page.lys = cleanLys(lys);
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
      const pop = $('#paper-pop');
      pop.hidden = !pop.hidden;
      $('#paper-btn').setAttribute('aria-expanded', String(!pop.hidden));
    });
    $('#paper-pop').addEventListener('pointerdown', e => e.stopPropagation());
    updatePaperMenu();
  }
  function setPaper(key, everyPage) {
    if (!role.host || !PAPER[key]) return;
    const list = [];
    for (let i = 0; i < page.count; i++) list[i] = everyPage || i === page.cur ? key : paperOf(i);
    page.paper = list;
    hostBroadcast({ t: 'page', cur: page.cur, count: page.count, paper: page.paper, lys: page.lys });
    updatePaperMenu();
    save();
    dirty = true;
  }
  function updatePaperMenu() {
    if (!role.host || !$('#papers')) return;
    const cur = paperOf(page.cur);
    for (const b of $$('#papers .paper')) b.setAttribute('aria-pressed', String(b.dataset.paper === cur));
    $('#paper-name').textContent = PAPER[cur].name;
    const c = $('#ly-paper-c');
    if (c) {
      const x = c.getContext('2d'), k = c.width / 800;
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.setTransform(k, 0, 0, k, 0, 0);
      drawPaper(x, cur, [0, 0, 800, 800 * c.height / c.width], k);
    }
    dirty = true;
  }

  // ---------- messages on screen ----------
  function setStatus(state, text) { $('#status').dataset.state = state; $('#status-text').textContent = text; $('#status').title = text; }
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
  // The browser wouldn't make a live connection. PeerJS checks only once, as the page loads, so a fresh load usually
  // fixes it: do that by itself, once. It happens when the computer is short on memory or the browser has a great
  // many connections open, not because of the browser itself, whatever PeerJS calls it.
  function rtcBroken() {
    LOG('error', 'The browser would not start a live connection (PeerJS: browser-incompatible)');
    const KEY = 'rtn-rtc-reload', t = Date.now();
    let last = 0;
    try { last = +sessionStorage.getItem(KEY) || 0; } catch { /* fine */ }
    if (t - last > 120000 && window.RTCPeerConnection) {
      try { sessionStorage.setItem(KEY, String(t)); } catch { /* fine */ }
      overlay('Starting the connection again…', "The live connection didn't start, so the page is reloading.");
      setTimeout(() => location.reload(), 1200);
      return;
    }
    fatal(window.RTCPeerConnection ? 'The live connection would not start' : 'This browser cannot run the classroom',
      window.RTCPeerConnection
        ? "The browser refused to open a live connection. This usually means the computer is short on memory or has many tabs open. Close tabs you aren't using, then press Reload."
        : 'Please use a recent Chrome, Safari, Edge or Firefox.');
  }
  function fatal(title, text) { overlay(title, text, ['Reload', () => location.reload()], false); }
  // This classroom is open in another tab (a room is hosted by one tab): this one stays out of the way (it never saves), with a way back to the classroom.
  let dupTab = false;
  function otherTabOpen() {
    dupTab = true;
    const back = hostOpts && hostOpts.back;
    overlay('This classroom is open in another tab', back ? 'Another tab has this classroom (one of its whiteboards) open. Use that tab, or go back to the classroom from here.' : 'Use the other tab, or close it and reload this one.',
      back ? ['Back to the classroom', () => back()] : ['Reload', () => location.reload()], false);
    const b2 = $('#ov-btn2');
    b2.hidden = false;
    b2.textContent = back ? 'Try again' : 'Close';
    b2.onclick = () => (back ? location.reload() : window.close());
  }
  let toastT;
  function toast(text, ms = 3200) {
    LOG('message', text);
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
    // In a narrow window the top bar takes a second row: the windows on the right move down to make room.
    const bar = $('.topbar');
    if (bar && window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty('--tb-x', Math.max(0, Math.round(bar.getBoundingClientRect().height) - 56) + 'px')).observe(bar);
    buildToolbar();
    buildTime();
    bindInput();
    setupMinimap();
    addEventListener('resize', resize);
    // Dropping files: pictures and PDFs for the teacher; never let the browser open the file instead.
    let dropT;
    addEventListener('dragover', e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = role.host || stuPicsOn ? 'copy' : 'none';
      if (!role.host) return;
      document.body.classList.add('dropping');
      clearTimeout(dropT); dropT = setTimeout(() => document.body.classList.remove('dropping'), 200);
    });
    addEventListener('drop', e => {
      if (!e.dataTransfer || !e.dataTransfer.files.length) return;
      e.preventDefault();
      document.body.classList.remove('dropping');
      if (role.host) insertFiles(e.dataTransfer.files, toWorld(evX(e), evY(e)));
      else if (!role.preview) studentPics([...e.dataTransfer.files], toWorld(evX(e), evY(e)));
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
        else if (!role.preview) studentPics([...files], null);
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

  // ---------- time: timer, stopwatch and clock, in one place in the top bar ----------
  // The teacher always has the chip in the top bar. Setting a timer (or starting the stopwatch) shows it in every
  // student's top bar too, until the teacher hides it again. The clock shows each person their own time.
  const TM_MODES = { timer: 'Timer', watch: 'Stopwatch', clock: 'Clock' };
  const TM_STEP = 30000;                    // the timer goes up and down in half minutes
  const TM_MAX = 99 * 60000;
  const tm = { on: false, mode: 'timer', timer: { dur: 5 * 60000, left: 5 * 60000, run: false, at: 0, rang: false }, watch: { left: 0, run: false, at: 0 } };
  let tmTick = null;
  // A timer's time left, or a stopwatch's time so far, in ms. While running, left is the value at time at.
  const tmValue = k => {
    const w = tm[k];
    if (k === 'timer') return w.run ? Math.max(0, w.left - (now() - w.at)) : w.left;
    return w.run ? w.left + (now() - w.at) : w.left;
  };
  const tmWire = () => ({ on: tm.on, mode: tm.mode, timer: { dur: tm.timer.dur, left: Math.round(tmValue('timer')), run: tm.timer.run },
    watch: { left: Math.round(tmValue('watch')), run: tm.watch.run } });
  // o: what tmWire gives, plus saved (when it was saved, so a running timer keeps counting across a reload).
  function tmApply(o) {
    if (!o || typeof o !== 'object') return;
    tm.on = !!o.on;
    tm.mode = TM_MODES[o.mode] ? o.mode : 'timer';
    const gone = o.saved ? clamp(Date.now() - num(o.saved), 0, 1e9) : 0;
    const t = o.timer || {}, w = o.watch || {};
    tm.timer.dur = clamp(num(t.dur, 5 * 60000), 0, TM_MAX);
    tm.timer.run = !!t.run;
    tm.timer.left = clamp(num(t.left, tm.timer.dur) - (tm.timer.run ? gone : 0), 0, 1e9);
    tm.timer.at = now();
    tm.timer.rang = !tm.timer.run && tm.timer.left <= 0;
    tm.watch.run = !!w.run;
    tm.watch.left = clamp(num(w.left) + (tm.watch.run ? gone : 0), 0, 1e9);
    tm.watch.at = now();
    tmRender();
  }
  function tmSend() { if (role.host) { hostBroadcast({ t: 'time', tm: tmWire() }); save(); } }
  function buildTime() {
    if (!role.host) {
      for (const c of [$('#time-chip'), $('#lesson-bar')]) { c.classList.add('view-only'); c.tabIndex = -1; c.removeAttribute('aria-haspopup'); }
      setInterval(lsRender, 1000);
      return;
    }
    const open = e => {
      e.stopPropagation();
      const pop = $('#time-pop'), was = pop.hidden;
      closePops();
      if (was) openTimePop();
    };
    $('#time-chip').addEventListener('click', open);
    $('#lesson-bar').addEventListener('click', e => { if (!lesson.end) { e.stopPropagation(); closePops(); lsGo(); } else open(e); });
    $('#ls-go').addEventListener('click', lsGo);
    $('#time-pop').addEventListener('pointerdown', e => e.stopPropagation());
    for (const b of $$('#tm-modes [data-mode]')) b.addEventListener('click', () => { tm.mode = b.dataset.mode; tmRender(); tmSend(); });
    for (const b of $$('#tm-presets [data-sec]')) b.addEventListener('click', () => tmSet('set', +b.dataset.sec * 1000));
    $('#tm-less').addEventListener('click', () => tmSet('adj', -TM_STEP));
    $('#tm-more').addEventListener('click', () => tmSet('adj', TM_STEP));
    $('#tm-go').addEventListener('click', () => tmSet(tm[tm.mode].run ? 'pause' : 'start'));
    $('#tm-reset').addEventListener('click', () => tmSet('reset'));
    $('#tm-show').addEventListener('click', () => { tm.on = !tm.on; tmRender(); tmSend(); });
    // The lesson bar: when the lesson ends, typed as a time of day or picked as minutes from now.
    $('#ls-form').addEventListener('submit', e => { e.preventDefault(); lsSetAt($('#ls-end').value); });
    for (const b of $$('#ls-quick [data-lmin]')) b.addEventListener('click', () => lsSet(Date.now(), Date.now() + +b.dataset.lmin * 60000));
    $('#ls-clear').addEventListener('click', () => lsSet(0, 0));
    $('#ls-show').addEventListener('click', () => { lesson.rang = true; lsSet(lesson.start, lesson.end, !lesson.on); });
    setInterval(lsRender, 1000);
  }
  function openTimePop() {
    const pop = $('#time-pop'), b = $('#time-chip').getBoundingClientRect();
    pop.hidden = false;
    $('#time-chip').setAttribute('aria-expanded', 'true');
    tmRender();
    lsRender();
    const r = pop.getBoundingClientRect();
    Object.assign(pop.style, { left: Math.round(clamp(b.left + b.width / 2 - r.width / 2, 8, innerWidth - r.width - 8)) + 'px', top: Math.round(b.bottom + 8) + 'px', bottom: 'auto', transform: 'none' });
  }
  function tmSet(what, d) {
    let k = tm.mode;
    if (what === 'set') { k = tm.mode = 'timer'; }
    if (k === 'clock') return;
    const w = tm[k], v = tmValue(k);
    if (what === 'set') {
      // Picking a time starts the timer straight away, and shows it to the students.
      w.dur = clamp(d, TM_STEP, TM_MAX); w.left = w.dur; w.run = true; w.rang = false; tm.on = true;
    } else if (what === 'start') {
      w.left = k === 'timer' && v <= 0 ? w.dur : v; w.run = true; tm.on = true;
      if (k === 'timer') w.rang = false;
    } else if (what === 'pause') { w.left = v; w.run = false; }
    else if (what === 'reset') { w.run = false; w.left = k === 'timer' ? w.dur : 0; if (k === 'timer') w.rang = false; }
    else if (what === 'adj') {
      if (k !== 'timer') return;
      // Half a minute more or less: on the time left while it runs, and on the time it is set for.
      w.left = clamp(Math.round(v / 1000) * 1000 + d, 0, TM_MAX);
      w.dur = clamp(w.run ? Math.max(w.dur + d, w.left) : w.left, TM_STEP, TM_MAX);
      if (!w.run) w.left = Math.max(w.left, TM_STEP);
      if (w.left > 0) w.rang = false;
    }
    w.at = now();
    tmRender();
    tmSend();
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
  function tmRender() {
    const chip = $('#time-chip');
    if (!chip) return;
    // The teacher always has the chip; students see it while the teacher shows it.
    chip.hidden = !role.host && !tm.on;
    chip.classList.toggle('off', role.host && !tm.on);
    chip.title = role.host ? (tm.on ? 'Your students see this too' : 'Only you see this. Set a time to show it to your students.') : '';
    if (!role.host && !tm.on) { $('#time-pop').hidden = true; chip.setAttribute('aria-expanded', 'false'); }
    const live = tm.on || role.host;
    if (live && !tmTick) tmTick = setInterval(tmTickFn, 100);
    if (!live && tmTick) { clearInterval(tmTick); tmTick = null; }
    const k = tm.mode, v = k === 'clock' ? 0 : tmValue(k);
    const done = k === 'timer' && v <= 0 && tm.timer.dur > 0;
    const text = k === 'clock' ? new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : fmtTime(v, k === 'watch');
    $('#time-val').textContent = text;
    $('#time-kind').textContent = TM_MODES[k];
    chip.dataset.mode = k;
    chip.classList.toggle('done', done);
    chip.classList.toggle('paused', k !== 'clock' && !tm[k].run && !done && (k === 'timer' ? v !== tm.timer.dur : v > 0));
    if (!role.host || $('#time-pop').hidden) return;
    for (const b of $$('#tm-modes [data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === k));
    $('#tm-big').textContent = k === 'clock' ? new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : text;
    $('#tm-big').classList.toggle('done', done);
    $('#tm-timer').hidden = k !== 'timer';
    $('#tm-ctl').hidden = k === 'clock';
    $('#tm-clock').hidden = k !== 'clock';
    let sub = '';
    if (k === 'timer') sub = done ? "Time's up!" : tm.timer.run ? 'Counting down' : v === tm.timer.dur ? `Set for ${fmtTime(tm.timer.dur)}` : 'Paused';
    else if (k === 'watch') sub = tm.watch.run ? 'Running' : v ? 'Paused' : '';
    $('#tm-sub').textContent = sub;
    $('#tm-show').textContent = tm.on ? 'Hide it from students' : 'Show it to students';
    $('#tm-show').classList.toggle('tm-away', tm.on);
    $('#tm-note').textContent = tm.on ? 'Your students see this in their top bar.' : 'Only you see this. Picking a time, or Start, shows it to your students.';
    if (k !== 'clock') {
      const w = tm[k];
      $('#tm-go').textContent = w.run ? 'Pause' : done || (k === 'timer' ? v === w.dur : !v) ? 'Start' : 'Resume';
      $('#tm-less').disabled = tmValue('timer') <= 0;
    } else {
      const mine = myTz(), lines = [`You: ${clockIn(mine)}${mine ? ` (${tzPlace(mine)})` : ''}`];
      for (const st of students.values()) {
        if (!st.admitted || !st.online || !st.tz) continue;
        lines.push(`${st.name}: ${clockIn(st.tz)}${st.tz !== mine ? ` (${tzPlace(st.tz)})` : ''}`);
      }
      const t = lines.join('\n');
      if ($('#tm-clock').textContent !== t) $('#tm-clock').textContent = t;
    }
  }
  function tmTickFn() {
    if (tm.timer.run && tmValue('timer') <= 0) {
      if (!tm.timer.rang) { tm.timer.rang = true; if (tm.on || role.host) { chime(); setTimeout(chime, 600); } }
      if (role.host) { tm.timer.run = false; tm.timer.left = 0; tm.timer.at = now(); tmSend(); }
    }
    tmRender();
  }

  // ---------- the lesson bar: fills up until the lesson is over ----------
  // The teacher sets when the lesson ends. Everyone sees the bar fill from when it was set until then.
  // Times travel as "how long, and how far along", since the teacher's and students' clocks may not agree.
  const lesson = { start: 0, end: 0, rang: true, on: true };
  let lsMin = 50;                   // Go starts a lesson this long (Settings › Lesson length)
  // Go: the lesson starts now. Starting the lesson bar is how the teacher page counts lessons taught.
  function lsGo() { lsSet(Date.now(), Date.now() + lsMin * 60000); }
  const lsWire = () => (lesson.end ? { dur: lesson.end - lesson.start, done: Date.now() - lesson.start, on: lesson.on } : { dur: 0 });
  function lsApply(o) {
    if (!o || !(num(o.dur) > 0)) { lesson.start = lesson.end = 0; lsRender(); return; }
    lesson.on = o.on !== false;
    lesson.start = Date.now() - clamp(num(o.done), 0, 1e9);
    lesson.end = lesson.start + clamp(num(o.dur), 60000, 24 * 3600000);
    lesson.rang = Date.now() >= lesson.end;
    lsRender();
  }
  function lsSet(start, end, on = true) {
    if (!role.host) return;
    const was = lesson.start;
    if (end && start) { LOG('lesson', `Lesson ${start === was ? 'changed' : 'started'}: ${Math.round((end - start) / 60000)} min`); if (hostOpts && hostOpts.lesson) hostOpts.lesson({ start, end }); }
    else if (was) { LOG('lesson', 'Lesson bar cleared'); if (hostOpts && hostOpts.lesson) hostOpts.lesson({ start: was, cleared: Date.now() }); }
    lesson.start = start; lesson.end = end; lesson.rang = !end || Date.now() >= end; lesson.on = on;
    hostBroadcast({ t: 'lesson', ls: lsWire() });
    save();
    lsRender();
  }
  // "15:30" from the time box: today at that time (or tomorrow, if it is a little after midnight now and that time is today's evening).
  function lsSetAt(v) {
    const m = /^(\d{1,2}):(\d{2})/.exec(v || '');
    if (!m) { toast('Pick the time the lesson ends.'); return; }
    const d = new Date();
    d.setHours(+m[1], +m[2], 0, 0);
    if (d.getTime() <= Date.now()) { toast('That time has already passed. Pick a later one.'); return; }
    lsSet(Date.now(), d.getTime());
  }
  const lsLeft = ms => {
    const m = Math.ceil(ms / 60000);
    return m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
  };
  function lsRender() {
    const bar = $('#lesson-bar');
    if (!bar) return;
    // The teacher always has the bar: with no lesson set, it's the Go button.
    bar.hidden = role.host ? false : !lesson.end || !lesson.on;
    bar.classList.toggle('off', role.host && (!lesson.on || !lesson.end));
    bar.classList.toggle('ls-ready', role.host && !lesson.end);
    if (role.host && !$('#time-pop').hidden) {
      $('#ls-clear').hidden = !lesson.end;
      $('#ls-show').hidden = !lesson.end;
      $('#ls-show').textContent = lesson.on ? 'Hide it from students' : 'Show it to students';
      $('#ls-show').className = 'link-btn ' + (lesson.on ? 'tm-away' : 'tm-show');
      const at = lesson.end && new Date(lesson.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      $('#ls-go').textContent = `Go: start a ${lsMin} min lesson now`;
      $('#ls-note').textContent = lesson.end ? `${Date.now() >= lesson.end ? 'Ended' : 'Ends'} at ${at}. ${lesson.on ? 'Your students see the bar.' : 'Only you see the bar.'}` : 'Set when the lesson ends: a bar fills up until then.';
    }
    if (!lesson.end) {
      bar.style.setProperty('--p', '0%');
      bar.classList.remove('done');
      const go = role.host ? `Go · ${lsMin} min lesson` : '';
      if ($('#lb-text').textContent !== go) $('#lb-text').textContent = go;
      bar.title = role.host ? `Start a ${lsMin} minute lesson now. Your students see the bar fill up.` : '';
      return;
    }
    const t = Date.now(), p = clamp((t - lesson.start) / Math.max(1, lesson.end - lesson.start), 0, 1), done = t >= lesson.end;
    bar.style.setProperty('--p', (p * 100).toFixed(2) + '%');
    bar.classList.toggle('done', done);
    const text = done ? 'Lesson complete' : `Lesson · ${lsLeft(lesson.end - t)} left`;
    if ($('#lb-text').textContent !== text) $('#lb-text').textContent = text;
    bar.title = done ? 'The lesson is over' : `The lesson ends at ${new Date(lesson.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    if (done && !lesson.rang) { lesson.rang = true; chime(); }
  }

  // =====================================================================
  // TEACHER (host)
  // =====================================================================
  const students = new Map();       // sid -> student record
  let showPtrs = !!store.get('rtn-class-ptrs', false);   // the teacher sees where each student's mouse is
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
    hello: false, said: '',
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
    dirty = true;
  }

  // With the canvas open in more than one tab, the pen writes only in the tab in use: the last one shown or clicked.
  const RM_TAB = randCode(8), RM_KEY = 'rtn-rm-tab';
  function rmClaim() { if (!document.hidden && !dupTab) try { localStorage.setItem(RM_KEY, RM_TAB); } catch { /* private mode */ } }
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
      if (rm.ui) { rm.ui.pt = pt; uiPointer('pointermove', rm.ui.el, pt, num(m.p)); dirty = true; return; }   // on a button or panel
      if (!rm.act) {
        const el = uiAt(pt);
        if (el) { rm.ui = { el, pt }; uiPointer('pointerdown', el, pt, num(m.p)); rmCursor(null); rmHoverUi(el); dirty = true; return; }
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
      if (m.prox && draft && draft.st === rmT) draft.hover = snapPt(x, y, false);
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

  const rmScale = () => rm.view.w / 1000;   // sizes are tuned for a page about 1000 board units wide
  // Firm pressure gives a full line, light pressure a fine one.
  const rmWidth = (base, p) => base * (0.3 + 0.95 * Math.pow(clamp(p, 0, 1), 0.75));

  // The pen on the board: the same tools as the mouse (see toolDown), with the pen's own tool, color and thickness.
  function rmBegin(x, y, p, pt) {
    rm.act = toolDown(PEN, x, y, pt, { p });
    rm.act.flushT = Date.now();
    dirty = true;
  }
  function rmMove(x, y, p, pt) { toolMove(rm.act, x, y, pt, { p }); }
  function rmEndStroke() {
    const a = rm.act;
    rm.act = null;
    if (a) toolUp(a);
  }

  // Like the reMarkable's own notebooks: draw a line, then hold the pen still for a moment. If what you drew is
  // roughly straight it becomes a perfect line, and until you lift the pen you can move its far end to adjust it.
  const HOLD_MS = 550;
  function armHold(a) {
    clearTimeout(a.holdT);
    a.holdT = setTimeout(() => holdLine(a), HOLD_MS);
  }
  function holdLine(a) {
    if (a.line || (a.inp && a.inp.pen ? rm.act : act) !== a) return;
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
    sendRepts(a.s);                    // from a student, to the teacher; from the teacher, to everyone
    if (role.host) save();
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
  // The same pointer events a mouse sends, so anything the mouse can drag (the toolbar, the layers, a crop box…) the
  // pen can drag too. Like a mouse holding its button down, the moves and the lift all go to what the pen first touched.
  const RM_PID = 4242;
  function uiPointer(type, el, pt, p) {
    try {
      const up = type === 'pointerup' || type === 'pointercancel';
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, view: window, pointerId: RM_PID, pointerType: 'pen', isPrimary: true,
        clientX: pt.x + cvL, clientY: pt.y + cvT, button: type === 'pointermove' ? -1 : 0, buttons: up ? 0 : 1, pressure: up ? 0 : clamp(num(p) || 0.5, 0.05, 1) }));
    } catch { /* a browser without PointerEvent: taps still work */ }
  }
  function tapUi(el, pt) {
    if (el === $('#minimap')) { toggleLayers(true); return; }
    // A box to type in: the pen puts the cursor there, ready for the keyboard.
    const f = el.closest('textarea, input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=color]):not([type=file]):not([type=range])');
    if (f) { if (!f.disabled) f.focus(); return; }
    const b = el.closest('button, a, input, label');
    if (!b || b.disabled) return;
    fromPen = true;
    try { b.click(); } finally { fromPen = false; }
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

  // The teacher's own window on a student's view (the eye on their card in the Students panel): joins like a student,
  // is let in by itself, never listed or saved, and can't write. It copies that student: their tools, and exactly the
  // part of the board they see, moving whenever they (or "Follow me") move them.
  const pvWins = new Map();       // sid -> a student-like record, with .preview, .want (the student asked for) and .mirror
  function mirrorOf(p) {
    if (p && p.want) { const w = students.get(p.want); return w && w.admitted ? w : null; }
    const sel = students.get(selected);
    if (sel && sel.admitted) return sel;
    const list = [...students.values()].filter(s => s.admitted);
    return list.find(s => s.online) || list[0] || null;
  }
  // The window never follows the teacher itself: it shows the student's own view, so it's where they are.
  const pvSettings = s => ({ ...JSON.parse(JSON.stringify(s)), follow: false, lockView: true });
  function previewSync(p, first) {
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
  function previewsSync() { for (const p of pvWins.values()) previewSync(p); }
  function openPreview(st) {
    closePops();
    if (!st) return;
    const u = new URL('classroom.html', location.href);
    u.searchParams.set('room', room);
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

  const stuPicsAllowed = () => !!(hostOpts && hostOpts.stuPics && hostOpts.stuPics());
  function newSettings() {
    const d = stuStart || {};
    return { tool: { type: STUDENT_TOOLS.includes(d.tool) ? d.tool : 'laser', color: COLOR_SET.has(d.color) ? PICKABLE(d.color) : COLORS[0][0], size: [0, 1, 2].includes(d.size) ? d.size : 1 },
      lockTools: 'lockTools' in d ? !!d.lockTools : true, lockView: !!d.lockView, paused: !!d.paused, follow: !!d.follow };
  }
  function newStudent(sid, name) {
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

  function startHost(opts) {
    hostOpts = opts;
    // A lesson being designed (opts.solo): the same board, with no students and no connection.
    solo = !!opts.solo;
    document.body.classList.toggle('solo', solo);
    room = cleanCode(opts.room);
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
      tbPref = ['bottom', 'left', 'right'].includes(P.tb) ? P.tb : 'bottom';
      tbPos.p = tbPos.l = null;
      stuStart = P.stu && typeof P.stu === 'object' ? P.stu : null;
      if (num(P.lessonMin) >= 5) lsMin = clamp(Math.round(num(P.lessonMin)), 5, 240);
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
        if (st.settings.share) { if (shareSid) st.settings.share = false; else shareSid = st.sid; }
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
    setInterval(() => { thumbsDue = true; save(); }, 30000);     // page previews for the dashboard, now and then
    if (solo) { hostStopped = true; setStatus('ok', 'Lesson whiteboard: only you'); return; }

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
        otherTabOpen();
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
        rtcBroken();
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
    hostNetCheck();
    for (const st of [...students.values(), ...pvWins.values()]) {
      if (!st.conn) continue;
      if (t - st.lastSeen > 15000) { const c = st.conn; try { c.close(); } catch { /* fine */ } markOffline(st, c); }
      else { hostSendTo(st, { t: 'ping', ts: t, q: sigOf(st) }); showSig(st); }
    }
  }

  // Students on their way in: the classroom hears of them before their connection is through,
  // so the teacher can see someone trying (or failing) on slow or blocked internet.
  const joins = new Map();           // sid -> { name, state: 'trying' | 'failed', conn, t }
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
    if (peerSel.delete(st.sid)) dirty = true;
    if (!st.admitted) students.delete(st.sid);
    refreshPanel();
    dirty = true;
  }

  // ---------- the teacher's own connection ----------
  // Timed every few seconds: a tiny request to the classroom service (the server that puts students through to
  // this computer), along with whether this computer is online and still in touch with that service.
  // The same bars the students have, beside "Classroom open".
  const myNet = { rtt: 0, busy: false, fails: 0, t: 0 };
  async function hostNetCheck() {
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
    const lost = !navigator.onLine || !hostPeer || hostPeer.disconnected || hostPeer.destroyed;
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
  function sigOf(st) {
    if (!st.conn || !st.rtt) return 0;
    if (Date.now() - st.lastSeen > 8000 || st.rtt > 600) return 1;
    return st.rtt > 250 ? 2 : 3;
  }
  const SIG_TEXT = ['', 'Slow connection', 'OK connection', 'Good connection'];
  function sigEl(q, ms) {
    const e = el('span', { class: 'sig' }, el('i'), el('i'), el('i'));
    setSigEl(e, q, ms);
    return e;
  }
  function setSigEl(e, q, ms) {
    e.dataset.q = q;
    e.hidden = !q;
    const t = q ? SIG_TEXT[q] + (ms ? ` (${Math.round(ms)} ms)` : '') : '';
    e.title = t;
    e.setAttribute('aria-label', t);
  }
  function showSig(st) {
    const e = document.querySelector(`#roster li[data-sid="${st.sid}"] .sig`);
    if (e) setSigEl(e, sigOf(st), st.rtt);
  }

  function hostSendTo(st, msg) {
    if (st.conn && st.conn.open) { try { st.conn.send(msg); } catch { /* the heartbeat will notice */ } }
    if (!st.preview && pvWins.size && (msg.t === 'settings' || msg.t === 'setview')) {
      for (const p of pvWins.values()) {
        if (p.mirror !== st.sid) continue;
        if (msg.t === 'settings') { p.settings = pvSettings(msg.settings); hostSendTo(p, { t: 'settings', settings: p.settings }); }
        if (st.view) { p.view = { ...st.view }; sendView(p); }
      }
    }
  }
  function hostBroadcast(msg, except) {
    for (const st of students.values()) if (st.admitted && st !== except) hostSendTo(st, msg);
    for (const p of pvWins.values()) hostSendTo(p, msg);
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
        dirty = true; save();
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
        if (st.settings.paused || st.settings.cardUse === false || !c.os || (act && act.kind === 'cdsize' && act.c === c)) { hostSendTo(st, { t: 'cardr1', id: c.id, r1: c.r1 }); break; }
        c.r1 = cdFit(r, c);
        hostBroadcast({ t: 'cardr1', id: c.id, r1: c.r1 }, st);
        dirty = true; save();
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
        for (const o of m.strokes || []) if (own(o.id) && !strokes.has(o.id)) { const s = mkStroke({ ...o, by: st.sid, ly: 0 }); strokes.set(s.id, s); added.push(s); }
        if (added.length) sendStrokes(msg => hostBroadcast(msg, st), added);
        dirty = true; save();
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
          dirty = true; save();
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
          st.view = { x: num(m.x), y: num(m.y), w: num(m.w), h: num(m.h) }; dirty = true; save();
          for (const p of pvWins.values()) if (p.mirror === st.sid) { p.view = { ...st.view }; sendView(p); }
        }
        break;
      }
      case 'ptr':
        st.ptr = m.off ? null : [num(m.x), num(m.y), clamp(Math.round(num(m.pg)), 0, MAX_PAGES - 1)];
        st.ptrT = now();
        if (showPtrs) dirty = true;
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

  // ---------- work a student did while the teacher was away ----------
  const reviews = new Map();         // sid -> { st, list: [strokes, not on the board yet] }
  let review = null, reviewAfter = true;
  function showReview() {
    if (!review || !reviews.has(review.st.sid)) review = reviews.values().next().value || null;
    const box = $('#review');
    box.hidden = !review;
    if (!review) { dirty = true; return; }
    placed();
    for (const s of review.list) if (s.n) place(s);
    const pgs = [...new Set(review.list.map(s => s.pg + 1))].sort((a, b) => a - b);
    $('#rv-text').textContent = `${review.st.name} worked on this board while you were away: ${review.list.length} mark${review.list.length > 1 ? 's' : ''} on page ${pgs.join(', ')}.`;
    for (const b of $$('#rv-view button')) b.setAttribute('aria-pressed', String((b.dataset.after === '1') === reviewAfter));
    $('#rv-go').hidden = pgs.includes(page.cur + 1);
    dirty = true;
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
  function drawReview(c) {
    if (!role.host || !review || !reviewAfter) return;
    const list = review.list.filter(s => s.pg === page.cur && !s.hid);
    if (!list.length) return;
    c.save();
    clipSheet(c);
    drawStrokes(c, null, list);
    c.restore();
  }
  function buildReview() {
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
  async function sendImgs(st, list) {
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

  async function welcome(st) {
    const conn = st.conn;
    st.q = []; st.have = new Set(); st.loading = true;
    hostSendTo(st, { t: 'welcome', settings: st.settings, color: st.color, ptrs: showPtrs, pics: stuPicsAllowed(), cv: String(hostOpts.canvas || hostOpts.title || room), page: { cur: page.cur, count: page.count, paper: page.paper, lys: page.lys } });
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
    LOG('student', `${st.name} let in`);
    st.admitted = true;
    welcome(st);
    for (const p of pvWins.values()) if (!p.mirror) previewSync(p);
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
  async function removeStudent(st) {
    if (!await window.RTNAsk.ask(`Remove ${st.name} from the classroom? Their writing stays on the board.`, { ok: 'Remove', danger: true })) return;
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
  // whole: where a student starts, and Bring to my view: all of the teacher's screen (not just the reMarkable page),
  // centered on it, so they see everything the teacher sees (and a little more, if their screen is a different shape).
  function placeAtMyView(st, whole = false) {
    const sw = st.sw || 400, sh = st.sh || 700;
    if (whole) {
      const R = { x: cam.x, y: cam.y, w: W / cam.z, h: H / cam.z };
      const k = clamp(Math.max(R.w / sw, R.h / sh), 1 / MAX_Z, 1 / MIN_Z);
      st.view = { x: R.x + (R.w - sw * k) / 2, y: R.y + (R.h - sh * k) / 2, w: sw * k, h: sh * k };
      sendView(st);
      dirty = true;
      save();
      return;
    }
    const R = targetRect();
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
      for (const st of [...students.values(), ...pvWins.values()]) if (st.admitted && st.online && st.settings.follow) placeAtMyView(st);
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
    if (on) toast(`Writing as ${st.name}. They can erase what you write now, and you can only erase their writing.`, 5000);
  }
  function updateShareBanner() {
    if (!role.host) return;
    const st = shareSid && students.get(shareSid);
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
  const cleanDev = d => (d && typeof d === 'object' ? { fine: !!d.fine, coarse: !!d.coarse,
    tb: d.tb && typeof d.tb === 'object' ? { v: !!d.tb.v, x: clamp(num(d.tb.x), 0, 1), y: clamp(num(d.tb.y), 0, 1) } : null } : null);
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

  function boxStart(hit, sp, base) {
    selectStudent(hit.st.sid);
    return { ...base, kind: 'box', st: hit.st, mode: hit.mode, corner: hit.corner, sx: sp.x, sy: sp.y, v0: { ...hit.st.view }, lastSend: 0 };
  }
  function moveBox(a, sx, sy) {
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
    dirty = true;
    if (Date.now() - a.lastSend > 40) { a.lastSend = Date.now(); sendView(st); }
  }

  async function clearBoard() {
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

  // ---------- iPhone photos (HEIC): made into JPEGs on the way in, since most browsers can't show them ----------
  // The converter is big (about 3 MB), so it only downloads the first time a HEIC photo comes in.
  const HEIC_LIB = 'https://unpkg.com/heic-to@1.6.7/dist/iife/heic-to.js';
  const isHeic = f => !!f && (/^image\/hei[cf]/i.test(f.type || '') || /\.(heic|heif)$/i.test(f.name || ''));
  let heicLib = null;
  function loadHeic() {
    return heicLib || (heicLib = new Promise((res, rej) => {
      const sc = document.createElement('script');
      sc.src = HEIC_LIB;
      sc.onload = () => (typeof window.HeicTo === 'function' ? res(window.HeicTo) : rej(new Error('no converter')));
      sc.onerror = () => { heicLib = null; rej(new Error('could not load')); };
      document.head.append(sc);
    }));
  }
  // The same list with each HEIC photo swapped for a JPEG (null where one couldn't be converted), in the same order.
  async function convertHeic(files, say = toast) {
    const list = [...files], n = list.filter(isHeic).length;
    if (!n) return list;
    say(`Converting ${n} iPhone photo${n > 1 ? 's' : ''} (HEIC)…`, 60000);
    let conv;
    try { conv = await loadHeic(); } catch {
      say('Couldn\'t load the HEIC converter. Check your internet connection and try again.', 6000);
      return list.map(f => (isHeic(f) ? null : f));
    }
    let failed = 0;
    const out = [];
    for (const f of list) {
      if (!isHeic(f)) { out.push(f); continue; }
      try {
        const blob = await conv({ blob: f, type: 'image/jpeg', quality: 0.9 });
        const name = (f.name || 'photo').replace(/\.(heic|heif)$/i, '') + '.jpg';
        out.push(new File([blob], name, { type: 'image/jpeg', lastModified: f.lastModified || Date.now() }));
      } catch { failed++; out.push(null); }
    }
    if (failed) say(`Couldn't convert ${failed} of the HEIC photo${n > 1 ? 's' : ''}. Try exporting ${failed > 1 ? 'them' : 'it'} as JPEG from Photos.`, 6000);
    return out;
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
    const had = [...files].some(isHeic);
    const all = await convertHeic(files);
    const list = all.filter(f => f && (/^image\//.test(f.type) || isPdf(f)));
    if (!list.length) { if (!had) toast('You can add pictures and PDFs.'); return; }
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
          const pages = await pdfForBoard(f, pickOf(f), refOf(f) || saved.get(f), !!opts.choose);
          if (!pages || !pages.length) continue;
          for (const q of pages) q.ref = refOf(f) || saved.get(f) || null;
          if (!stack) { groups.push(pages); continue; }
          if (!photos) groups.push(photos = []);
          // In a stack, each PDF's chapters go under its own name when there is more than one PDF.
          const at0 = photos.length;
          const toc = (pages.toc || []).map(c => ({ ...c, p: c.p + at0, d: c.d + (pdfs > 1 ? 1 : 0) }));
          if (pdfs > 1) toc.unshift({ t: (f.name || 'PDF').replace(/\.pdf$/i, ''), p: at0, d: 0 });
          photos.toc = (photos.toc || []).concat(toc);
          photos.push(...pages);
        } else { const p = await filePicture(f); p.ref = refOf(f) || saved.get(f) || null; if (!photos) groups.push(photos = []); photos.push(p); }
      } catch { toast(`Couldn't open ${f.name || 'that file'}. Try a PNG, JPEG or PDF.`, 5000); }
    }
    if (!groups.length) return;
    for (const g of groups) if (g.length > MAX_PICTURE_PAGES) {
      toast(`A picture holds up to ${MAX_PICTURE_PAGES} pages, so only the first ${MAX_PICTURE_PAGES} were added.`, 6000);
      const toc = g.toc;
      g.length = MAX_PICTURE_PAGES;
      if (toc) g.toc = toc.filter(c => c.p < MAX_PICTURE_PAGES);
    }
    // The size it would be at 100% zoom, whatever the zoom now: its own size, but no bigger than most of the board
    // area at 100%. Several pictures sit side by side, centered where they were dropped (or in the middle of the view).
    const va = visibleArea(), tv = visibleView(), gap = 16;
    const sizes = groups.map(g => {
      const p = g[0], k = p.h / p.w;
      const w = Math.min(p.w, va.w * 0.6, va.h * 0.8 / k, PAGE_W);
      return [w, w * k];
    });
    const rowW = sizes.reduce((n, s) => n + s[0], 0) + gap * (sizes.length - 1), rowH = Math.max(...sizes.map(s => s[1]));
    const c = at || [tv.x + tv.w / 2, tv.y + tv.h / 2];
    let x = clamp(c[0] - rowW / 2, 0, Math.max(0, PAGE_W - rowW));
    const y0 = clamp(c[1] - rowH / 2, 0, Math.max(0, PAGE_H - rowH));
    const added = [];
    for (const [gi, g] of groups.entries()) {
      const [w, h] = sizes[gi], y = y0 + (rowH - h) / 2;
      const im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined, x: r2(x), y: r2(y), w: r2(w), h: r2(h), srcs: g.map(q => q.src), cur: 0, view: null, bc: nextBorder() };
      const toc = cleanToc(g.toc, im.srcs.length);
      if (toc) im.toc = toc;
      if (g.pdf) {
        im.pdf = { ref: null, name: g.pdf.file.name || 'PDF', total: g.pdf.total, pages: g.pdf.pick };
        pdfFiles.set(im.id, g.pdf.file);
        const ref = refOf(g.pdf.file) || saved.get(g.pdf.file);
        Promise.resolve(ref).then(r => { if (r && im.pdf) { im.pdf.ref = r; saveImages(); } });
      }
      const rr = g.map(q => q.ref || null);
      if (rr.some(Boolean)) Promise.all(rr).then(rs => { if (images.get(im.id) === im && im.srcs.length === rs.length) { im.refs = rs.map(r => (typeof r === 'string' ? r : null)); saveImages(); } }, () => {});
      stampLv(im);
      images.set(im.id, im);
      imgNet.put(im);
      imgsChanged();
      added.push(im.id);
      x += im.w + gap;
    }
    const pages = groups.reduce((n, g) => n + g.length, 0);
    pushUndo({ type: 'imgs', before: added.map(id => ({ id, im: null })), after: added.map(imgSnap) });
    saveImages();
    setTool('win');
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
  // One page of a PDF as a picture, w wide (for the teacher's Resources page: selecting a question on a page).
  // The same File object keeps its opened PDF and the pages already drawn, so paging back and forth stays quick.
  const pdfOpened = new WeakMap();
  async function pdfPage(f, i = 0, w = 1400) {
    await loadPdfjs();
    if (!pdfOpened.has(f)) pdfOpened.set(f, { doc: f.arrayBuffer().then(b => pdfjs.getDocument({ data: new Uint8Array(b) }).promise), pages: new Map() });
    const o = pdfOpened.get(f), doc = await o.doc, n = Math.max(1, Math.min(doc.numPages, i + 1)), k = n + '@' + w;
    if (!o.pages.has(k)) o.pages.set(k, (async () => {
      const pg = await doc.getPage(n);
      const vp = pg.getViewport({ scale: w / pg.getViewport({ scale: 1 }).width });
      const c = document.createElement('canvas');
      c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      await pg.render({ canvasContext: x, viewport: vp }).promise;
      return new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
    })().catch(e => { o.pages.delete(k); throw e; }));
    return { blob: await o.pages.get(k), pages: doc.numPages };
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
  // A PDF going onto the board: over 30 pages, with pages chosen before, or from the teacher's files (choose), the
  // teacher chooses which first; otherwise all of it. Null if they cancel.
  async function pdfForBoard(f, preset, ref, choose = false) {
    toast(`Opening ${f.name || 'the PDF'}…`, 30000);
    const doc = await openPdf(f);
    try {
      const n = doc.numPages;
      let pick = allPages(n);
      if (n > MAX_PDF_PAGES || preset || (choose && n > 1)) {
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
    LOG('page', `page ${n + 1} of ${count}`);
    changePage(n, count);
    hostBroadcast({ t: 'page', cur: page.cur, count: page.count, paper: page.paper, lys: page.lys });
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
      page: { cur: page.cur, count: page.count, paper: page.paper, lys: page.lys },
      time: { ...tmWire(), saved: Date.now() },
      lesson: lesson.end ? { start: lesson.start, end: lesson.end, on: lesson.on } : null,
      shapes: [...shapes.values()].map(shCopy),
      covers: [...covers.values()],
      cards: [...cards.values()].map(cardWire),
    };
  }
  async function doSave() {
    clearTimeout(saveT);
    if (!hostOpts || dupTab) return;
    if (saving) { saveAgain = true; return saving; }
    const thumbs = thumbsDue ? pageThumbs() : null;
    thumbsDue = false;
    saving = (async () => {
      try {
        await hostOpts.save(boardState(), thumbs);
        if (saveFailed) { saveFailed = false; toast('Saving to your classroom folder again.', 2500); }
      } catch (err) {
        LOG('save', `Board save failed: ${err && err.message ? err.message : err}`);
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
    const out = [], k = 640 / PAGE_W, was = page.cur;    // big enough to read in a lesson's look at a canvas
    for (let pg = 0; pg < page.count; pg++) {
      const c = document.createElement('canvas');
      c.width = 640; c.height = Math.round(PAGE_H * k);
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
    overlay('Saving…', 'Putting this whiteboard away.');
    for (const id of [...liveShares.keys()]) liveEnd(id, true);   // shared tabs stop; their last pictures stay
    hostBroadcast({ t: 'bye' });           // students keep this board on their screen until the next one opens
    try { await doSave(); } catch { /* doSave reports it */ }
    await new Promise(r => setTimeout(r, 150));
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
      for (const st of list) placeAtMyView(st, true);   // all of the teacher's screen
    });

    const tools = $('#ctl-tools');
    for (const t of STUDENT_TOOLS) {
      const b = el('button', { type: 'button', 'data-tool': t }, STUDENT_TOOL_NAMES[t]);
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
    $('#ctl-carduse').addEventListener('change', e => setFor({ cardUse: e.target.checked }));
    const withSel = fn => () => { const st = students.get(selected); if (st) fn(st); };
    $('#ctl-jump').addEventListener('click', withSel(findStudent));
    $('#show-ptrs').checked = showPtrs;
    $('#show-ptrs').addEventListener('change', e => {
      showPtrs = e.target.checked;
      store.set('rtn-class-ptrs', showPtrs);
      hostBroadcast({ t: 'ptrs', on: showPtrs });
      if (!showPtrs) for (const st of students.values()) st.ptr = null;
      dirty = true;
    });
    $('#ctl-follow').addEventListener('change', e => { const st = students.get(selected); if (st) setFollow([st], e.target.checked); });
    $('#ctl-share').addEventListener('change', e => { const st = students.get(selected); if (st) setShare(st, e.target.checked); });
    $('#ctl-bring').addEventListener('click', withSel(st => { if (!st.online) toast(`${st.name} is offline.`); else placeAtMyView(st, true); }));
    $('#ctl-clear').addEventListener('click', withSel(clearStudent));
    $('#ctl-remove').addEventListener('click', withSel(removeStudent));
    setPanel(!solo && innerWidth > 700);
  }

  function setPanel(open) {
    if (solo) open = false;
    $('#panel').hidden = !open;
    $('#panel-btn').setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('panel-open', open);
    rmFit();
    syncFollowers();
    placeToolbar();
    dirty = true;
  }

  function selectStudent(sid) {
    const was = selected;
    selected = sid;
    if (was !== sid) previewsSync();
    refreshPanel();
    dirty = true;
  }

  function setFor(patch) {
    const st = students.get(selected);
    if (!st) return;
    if (patch.tool) st.settings.tool = { ...st.settings.tool, ...patch.tool };
    for (const k of ['lockTools', 'lockView', 'paused', 'cardUse']) if (k in patch) st.settings[k] = patch[k];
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
    const joinText = j => j.state === 'failed' ? "Couldn't connect: slow or blocked internet" : 'Trying to connect…';
    for (const [sid, j] of joins) {
      if (students.has(sid)) continue;          // a student already on the list shows it on their own line
      const li = el('li', { class: 'st off joining' });
      const main = el('div', { class: 'st-main' });
      main.append(el('span', { class: 'st-dot' }), el('span', { class: 'st-name' }, j.name), el('span', { class: 'st-state' }, joinText(j)));
      li.append(main);
      ul.append(li);
    }
    $('#roster-empty').hidden = list.length > 0 || joins.size > 0;
    for (const st of list) {
      const li = el('li', { class: 'st' + (st.online ? '' : ' off') });
      li.dataset.sid = st.sid;
      if (st.sid === selected) li.setAttribute('aria-current', 'true');
      const main = el('button', { type: 'button', class: 'st-main' });
      const dot = el('span', { class: 'st-dot' }); dot.style.setProperty('--c', st.color);
      const j = !st.online && joins.get(st.sid);
      const state = j ? joinText(j) : !st.admitted ? 'Wants to join' : st.online ? (st.loading ? 'Loading the board…' : st.settings.paused ? 'Pencils down' : st.settings.share ? 'You write as them' : st.settings.follow ? 'Following you' : 'In class') : 'Offline';
      main.append(dot, el('span', { class: 'st-name' }, st.name), el('span', { class: 'st-state' }, state));
      if (st.online && st.admitted) main.append(sigEl(sigOf(st), st.rtt));
      main.addEventListener('click', () => {
        if (!st.admitted) return;
        selectStudent(selected === st.sid ? null : st.sid);      // tap the name again to fold the controls away
      });
      main.setAttribute('aria-expanded', String(st.sid === selected));
      if (st.admitted) {
        // The eye: what this student sees, in a window of its own.
        const row = el('div', { class: 'st-row' });
        const eye = el('button', { type: 'button', class: 'st-view', 'aria-label': `See what ${st.name} sees`, title: `Open ${st.name}'s view in its own window. It moves with their screen.` });
        eye.innerHTML = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
        eye.addEventListener('click', () => openPreview(st));
        row.append(main, eye);
        li.append(row);
      } else li.append(main);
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
    $('#ctl-carduse').checked = s.cardUse !== false;
  }

  // =====================================================================
  // STUDENT
  // =====================================================================
  const student = { connected: false, gone: false, peer: null, conn: null, retryT: null, slowT: null, tries: 0, lastMsg: 0, name: '', color: '', pendingView: null, cursor: null, cursorT: 0,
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
    if (role.preview) sid = 'PV' + randCode(8);
    role.sid = sid;
    student.name = name;
    if (!role.preview) sessionStorage.setItem('rtn-class-joined', room);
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
    const c = peer.connect(PREFIX + room, { reliable: true, metadata: { sid: role.sid, name: student.name, ...(role.preview ? { preview: true, of: role.of } : {}) } });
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
      c.send({ t: 'hello', sid: role.sid, name: student.name, sw: W, sh: H, ui: myUi(), tz: myTz(), dev: myDev(), ...(role.preview ? { preview: true, of: role.of } : {}) });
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
    act = null;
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
        selSent = '';                       // (what this side has selected goes again)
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
          if (act && act.kind === 'draw' && act.s.id === id) act = { kind: 'none' };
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
          dirty = true;
        };
        e.src = src;
        break;
      }
      case 'loaded': break;
      case 'skbox': {
        const pt = v => (Array.isArray(v) && v.length === 2 ? [num(v[0]), num(v[1])] : null);
        const a = pt(m.a), b = pt(m.b);
        if (!a || !b) break;
        skShow = { pg: Math.round(num(m.pg)), a, b, poly: Array.isArray(m.poly) ? numArr(m.poly).slice(0, 2000) : null, k: null, t0: 0 };
        break;
      }
      case 'skflash': if (skShow && SK_FLASH[m.k]) { skShow.k = m.k; skShow.t0 = now(); skShow.say = typeof m.say === 'string' ? m.say.slice(0, 40) : ''; } break;
      case 'skclear': skShow = null; break;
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
        if (act && act.kind === 'cdsize' && act.c === c) act = { kind: 'none', pid: act.pid };     // the teacher wins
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
    locks.cardUse = s.cardUse !== false;
    locks.paused = !!s.paused;
    if (s.tool) {
      me.tool = STUDENT_TOOLS.includes(s.tool.type) ? s.tool.type : 'pen';
      me.color = COLOR_SET.has(s.tool.color) ? s.tool.color : COLORS[0][0];
      me.size = clamp(Math.round(num(s.tool.size, 1)), 0, 2);
    }
    if (viewLocked() && act && (act.kind === 'pan' || act.kind === 'pinch')) act = { kind: 'none' };
    if (locks.paused && act && act.kind === 'draw') endAction();
    $('#banner').hidden = true;
    const pc = $('#paused-chip');
    pc.hidden = !locks.paused;
    pc.title = `${TEACHER} paused your pen for a moment.`;
    scheduleReport();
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
      if (student.connected) send({ t: 'view', x: cam.x, y: cam.y, w: W / cam.z, h: H / cam.z, sw: W, sh: H, ui: myUi(), dev: myDev() });
    }, Math.max(0, 100 - (Date.now() - reportT)));
  }

  // The classroom's own buttons and bars that sit on top of this board, as [x, y, w, h] in board-screen pixels,
  // so the teacher can see them as outlines. (In the frame on a computer, nothing sits on the board.)
  function myUi() {
    const out = [];
    for (const e of [...$$('.topbar > *'), $('#toolbar'), $('#minimap'), $('#banner')]) {
      if (!e || e.hidden) continue;
      const r = e.getBoundingClientRect();
      const x0 = Math.max(r.left - cvL, 0), y0 = Math.max(r.top - cvT, 0), x1 = Math.min(r.right - cvL, W), y1 = Math.min(r.bottom - cvT, H);
      if (x1 - x0 >= 2 && y1 - y0 >= 2) out.push([Math.round(x0), Math.round(y0), Math.round(x1 - x0), Math.round(y1 - y0)]);
    }
    return out;
  }
  function myTz() { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } }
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

  // =====================================================================
  // ENTRY: which screen to show
  // =====================================================================
  // The board itself, the same on both pages (parts marked host-only show for the teacher alone).
  const BOARD_HTML = `    <canvas id="board" aria-label="Shared whiteboard"></canvas>
    <canvas id="minimap" class="minimap" aria-label="Map of the page"></canvas>
    <div id="layers" class="layers host-only" role="dialog" aria-label="Layers and paper" hidden>
      <div class="ly-top"><b>Layers</b><button id="ly-close" type="button" class="ly-x" aria-label="Close the layers">×</button></div>
      <p class="ly-hint">Click a layer to work on it. Drag one onto another to merge them.</p>
      <div id="ly-list" class="ly-list"></div>
      <button id="ly-add" type="button" class="chip ly-add">+ New layer</button>
      <button id="paper-btn" type="button" class="ly-paper" aria-expanded="false" aria-controls="paper-pop" title="Paper for this page"><canvas id="ly-paper-c" width="320" height="110" aria-hidden="true"></canvas><span>Paper: <span id="paper-name"></span></span></button>
      <div id="paper-pop" class="ly-papers paper-pop" hidden>
        <div class="pop-title">Paper for this page</div>
        <div id="papers" class="papers"></div>
        <label class="toggle"><input type="checkbox" id="paper-all"> Use it on every page</label>
      </div>
    </div>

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
      <button id="time-chip" type="button" class="time-chip" aria-haspopup="true" aria-expanded="false" aria-controls="time-pop" hidden><span id="time-kind" class="time-kind"></span><span id="time-val" class="time-val"></span></button>
      <button id="lesson-bar" type="button" class="lesson-bar" aria-haspopup="true" aria-controls="time-pop" hidden><span class="lb-fill" aria-hidden="true"></span><span id="lb-text" class="lb-text"></span></button>
      <span id="paused-chip" class="paused-chip" role="status" hidden>✋ Pencils down</span>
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
    <div id="review" class="review host-only" role="dialog" aria-label="Work done while you were away" hidden>
      <p id="rv-text" class="rv-text"></p>
      <div class="rv-row">
        <div id="rv-view" class="seg rv-view" role="group" aria-label="Show"><button type="button" data-after="0">Before</button><button type="button" data-after="1">After</button></div>
        <button id="rv-go" type="button" class="chip" hidden>Go to that page</button>
        <button id="rv-no" type="button" class="chip rv-no">Discard</button>
        <button id="rv-ok" type="button" class="chip rv-ok">Accept changes</button>
      </div>
    </div>
    <div id="sel-bar" class="sel-bar" role="toolbar" aria-label="Selected writing" hidden>
      <button id="sel-copy" type="button" title="Copy (Ctrl+C)">Copy</button>
      <button id="sel-dup" type="button" title="Duplicate (Ctrl+D)">Duplicate</button>
      <button id="sel-fliph" type="button" title="Flip left to right" aria-label="Flip left to right">⇋ Flip</button>
      <button id="sel-flipv" type="button" title="Flip upside down" aria-label="Flip upside down">⇵ Flip</button>
      <button id="sel-del" type="button" class="sel-del" title="Delete">Delete</button>
    </div>
    <div id="pic-bar" class="pic-bar host-only" role="toolbar" aria-label="Picture" hidden>
      <span id="pic-pages" class="pic-group"><button id="pic-prev" type="button" aria-label="Previous page of this picture" title="Previous page">‹</button><span id="pic-page" class="pic-page"></span><button id="pic-next" type="button" aria-label="Next page of this picture" title="Next page">›</button></span>
      <button id="pic-crop" type="button" aria-pressed="false" title="Choose which part of the page shows">Crop</button>
      <span id="pic-zoom" class="pic-group" hidden><button id="pic-zout" type="button" aria-label="Zoom out inside the picture" title="Zoom out">−</button><button id="pic-zin" type="button" aria-label="Zoom in inside the picture" title="Zoom in">+</button></span>
      <button id="pic-live" type="button" title="Choose which part of the shared tab shows" hidden>Shared tab…</button>
      <button id="pic-more-btn" type="button" class="pic-more-btn" aria-expanded="false" aria-label="More for this picture" title="More">⋯</button>
      <span id="pic-more" class="pic-more" hidden>
        <button id="pic-choose" type="button" title="Choose which pages of the PDF are in this picture" hidden>Pages…</button>
        <button id="pic-toc" type="button" aria-haspopup="true" aria-expanded="false" title="Jump to a chapter" hidden>Chapters ▾</button>
        <button id="pic-files" type="button" title="Save every page, with the writing on it, as a PDF in this classroom's Files" hidden>Save to Files</button>
        <button id="pic-copy" type="button" title="Copy the picture and the writing on it (Ctrl+C)">Copy</button>
        <button id="pic-dup" type="button" title="Duplicate (Ctrl+D)">Duplicate</button>
        <button id="pic-del" type="button" class="pic-del">Delete</button>
      </span>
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
        <button id="pp-ok" type="button" class="btn pp-ok">Add to whiteboard</button>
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
        <button type="button" data-tool="select" aria-label="Select writing" title="Select writing and math (S): drag a box (or draw a loop) around it, then drag, turn or resize it"><svg viewBox="0 0 24 24"><rect x="2.5" y="3" width="13" height="10.5" rx="1" stroke-dasharray="2.2 2.4"/><path d="M14.6 13.6l3.5 1.3 4.2 4.2a1.5 1.5 0 01-2.1 2.1l-4.2-4.2z"/><path d="M18.1 14.9l-2.1 2.1"/></svg></button>
        <button type="button" data-tool="win" class="host-only" aria-label="Window tool" title="Move, size and crop pictures, PDFs and shared tabs, and use widgets (W)"><svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="15" height="12" rx="1.5"/><path d="M3 8.5h15"/><path d="M14.5 14.5l6 6M20.5 16.5v4h-4"/></svg></button>
        <button type="button" data-tool="card" class="host-only" aria-label="Cards" title="Cards: drag a box round part of the board to make a card with room round it. Tap a card to open, close or delete it"><svg viewBox="0 0 24 24"><rect x="7" y="3.6" width="13.4" height="10.4" rx="2"/><path d="M4 8.2v9.6a2 2 0 002 2h11.2"/></svg></button>
        <button type="button" data-tool="skill" class="host-only" aria-label="Skill check" title="Skill check: mark the problem, then each step" hidden><svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg></button>
        <button type="button" data-tool="hand" aria-label="Move the board" title="Move the board (V, or hold Space)"><svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/></svg></button>
      </div>
      <button id="style-btn" type="button" class="tb-style" aria-haspopup="true" aria-expanded="false" aria-controls="style-pop" aria-label="Color and thickness" title="Color and thickness"><span class="style-dot"></span></button>
      <span id="locked-note" class="locked-note" hidden><span class="style-dot"></span><span id="locked-text"></span></span>
      <button id="tools-btn" type="button" class="host-only" aria-label="Toolbox: math tools, text, snip" title="Toolbox: math tools, text, snip" aria-haspopup="true" aria-expanded="false" aria-controls="tools-pop"><svg viewBox="0 0 24 24"><path d="M3.5 9.5h17v9a1.5 1.5 0 01-1.5 1.5H5a1.5 1.5 0 01-1.5-1.5z"/><path d="M9 9.5V7a1.5 1.5 0 011.5-1.5h3A1.5 1.5 0 0115 7v2.5"/><path d="M3.5 13.5h17M10.5 13.5v2h3v-2"/></svg></button>
      <span class="tb-sep" aria-hidden="true"></span>
      <button id="undo-btn" type="button" aria-label="Undo" title="Undo (Ctrl+Z)"><svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/></svg></button>
      <button id="redo-btn" type="button" aria-label="Redo" title="Redo (Ctrl+Y)"><svg viewBox="0 0 24 24"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/></svg></button>
      <button id="more-btn" type="button" aria-label="More options" title="More options" aria-haspopup="true" aria-expanded="false" aria-controls="more-pop"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg></button>
    </nav>

    <div id="skill-menu" class="skill-menu host-only" role="menu" aria-label="What this is" hidden>
      <button type="button" data-k="new" class="sk-m-new">New problem</button>
      <button type="button" data-k="ok" class="sk-m-ok">Correct step</button>
      <button type="button" data-k="fix" class="sk-m-fix">Corrected mistake</button>
      <button type="button" data-k="miss" class="sk-m-miss">Mistake</button>
      <button type="button" data-k="discard" class="sk-m-x">Discard</button>
    </div>

    <div id="card-menu" class="skill-menu card-menu host-only" role="menu" aria-label="Card" hidden>
      <p class="card-m-t"></p>
      <button type="button" data-k="open" class="card-m-open">Open it</button>
      <button type="button" data-k="del" class="card-m-del" title="What is on it goes back on the board">Delete card</button>
      <button type="button" data-k="x" class="sk-m-x">Never mind</button>
    </div>

    <div id="style-pop" class="pop" hidden>
      <div id="swatches" class="swatches" aria-label="Color"></div>
      <div id="sizes" class="sizes" aria-label="Thickness"></div>
    </div>

    <div id="sel-pop" class="pop sel-pop" hidden>
      <div class="region-pick" role="group" aria-label="Select with">
        <button type="button" data-selby="rect" aria-pressed="true">Rectangle</button><button type="button" data-selby="free" aria-pressed="false">Free form</button>
      </div>
    </div>

    <div id="tools-pop" class="pop menu host-only" hidden>
      <div class="pop-title">Math</div>
      <button type="button" data-shape="axes" title="Drag a box"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V3M3 12h18"/><path d="M9.6 5.4L12 3l2.4 2.4M18.6 9.6L21 12l-2.4 2.4"/><path d="M7.5 10.8v2.4M16.5 10.8v2.4M10.8 7.5h2.4M10.8 16.5h2.4"/></svg>Coordinate axes</button>
      <button type="button" data-shape="circle" title="The center, then the radius"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 12h8.5"/><circle cx="12" cy="12" r=".6" fill="currentColor"/></svg>Circle</button>
      <button type="button" data-shape="poly" title="Tap each corner"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l8.6 6.2-3.3 10.2H6.7L3.4 9.4z"/></svg>Polygon</button>
      <button type="button" id="tt-add" title="0 to 12"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.8" y="5.5" width="18.4" height="13" rx="2.6"/><path d="M9.6 9.6l4.8 4.8M14.4 9.6l-4.8 4.8"/></svg>Times-table cards</button>
      <div class="pop-title menu-sep">On the board</div>
      <button type="button" id="text-add" title="Times New Roman"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7V4.5h14V7M12 4.5v15M9 19.5h6"/></svg>Text</button>
      <button type="button" id="fill-add" title="A box your student types in"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.8" y="6.5" width="18.4" height="11" rx="2.2"/><path d="M6.6 9.6v4.8"/><path d="M10 15h7" opacity=".55"/></svg>Fill-in box</button>
      <button type="button" id="snip-add" title="Copy part of the board"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6.5" cy="7" r="2.6"/><circle cx="6.5" cy="17" r="2.6"/><path d="M8.7 8.4L20 16.5M8.7 15.6L20 7.5"/></svg>Snip</button>
      <button type="button" id="live-btn" title="Live, in a window"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.8" y="4.5" width="18.4" height="15" rx="2.2"/><path d="M2.8 8.6h18.4"/><path d="M10.2 11.6l4.6 2.7-4.6 2.7z"/></svg>Share a browser tab</button>
      <div class="pop-title menu-sep">Hide</div>
      <div class="region-pick" role="group" aria-label="Mark out with">
        <button type="button" data-region="box">Box</button><button type="button" data-region="free">Free form</button>
      </div>
      <button type="button" id="cover-add" title="Reveal it later"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.6 12S6 5.8 12 5.8 21.4 12 21.4 12 18 18.2 12 18.2 2.6 12 2.6 12z"/><circle cx="12" cy="12" r="2.7"/><path d="M4.5 19.5l15-15"/></svg>Hide writing</button>
    </div>
    <div id="cover-btns" class="cover-btns host-only"></div>
    <dialog id="tt-dlg" class="tt-dlg host-only" aria-labelledby="tt-h">
      <div class="tt-head"><h2 id="tt-h">Times-table cards</h2><button type="button" id="tt-close" class="x" aria-label="Close">×</button></div>
      <p class="tt-note">Pick the facts to practice: click a square, or drag across several and choose to include them or leave them out. A number along the top or side picks its whole row or column. <span id="tt-heat"></span></p>
      <div id="tt-grid" class="tt-grid"></div>
      <div id="tt-pick" class="tt-pick" hidden><span id="tt-pick-n"></span><button type="button" id="tt-in" class="tt-in">Include</button><button type="button" id="tt-out">Leave out</button></div>
      <div id="tt-key" class="tt-key"><span><i class="tt-k0"></i>Not practiced</span><span><i class="tt-k1"></i>Under half right</span><span><i class="tt-k2"></i>Half or more</span><span><i class="tt-k3"></i>4 in 5 or more</span></div>
      <div class="tt-foot"><button type="button" id="tt-none" class="chip">Clear</button><button type="button" id="tt-all" class="chip">All</button><span id="tt-n" class="tt-n"></span><button type="button" id="tt-go" class="btn">Start</button></div>
    </dialog>
    <div id="tt-ctl" class="tt-ctl host-only" hidden>
      <button type="button" id="tt-turn">Flip</button><button type="button" id="tt-ok" class="tt-ok">Correct</button><button type="button" id="tt-miss" class="tt-miss">Wrong</button><button type="button" id="tt-end">End</button>
      <span id="tt-count" class="tt-count"></span>
    </div>
    <div id="text-bar" class="text-bar host-only" role="toolbar" aria-label="Text size" hidden>
      <span class="tx-label">Text size</span>
      <button id="tx-smaller" type="button" aria-label="Smaller text" title="Smaller">A−</button>
      <select id="tx-size" aria-label="Text size"></select>
      <button id="tx-bigger" type="button" aria-label="Bigger text" title="Bigger">A+</button>
    </div>

    <div id="time-pop" class="pop time-pop host-only" hidden>
      <div id="tm-modes" class="seg tm-modes" role="group" aria-label="Kind">
        <button type="button" data-mode="timer">Timer</button><button type="button" data-mode="watch">Stopwatch</button><button type="button" data-mode="clock">Clock</button>
      </div>
      <div id="tm-big" class="tm-big"></div>
      <div id="tm-sub" class="tm-sub"></div>
      <div id="tm-timer" class="tm-timer">
        <div id="tm-presets" class="tm-presets"><button type="button" data-sec="30">½</button><button type="button" data-sec="60">1</button><button type="button" data-sec="120">2</button><button type="button" data-sec="180">3</button><button type="button" data-sec="300">5</button><button type="button" data-sec="600">10</button><button type="button" data-sec="900">15</button><span>min</span></div>
        <div class="tm-adj"><button id="tm-less" type="button">−30 s</button><button id="tm-more" type="button">+30 s</button></div>
      </div>
      <div id="tm-ctl" class="tm-ctl"><button id="tm-go" type="button" class="tm-go">Start</button><button id="tm-reset" type="button">Reset</button></div>
      <div id="tm-clock" class="tm-clock" hidden></div>
      <p id="tm-note" class="muted tm-note"></p>
      <button id="tm-show" type="button" class="link-btn tm-show"></button>
      <div class="tm-lesson">
        <div class="pop-title">Lesson bar</div>
        <button id="ls-go" type="button" class="ls-go"></button>
        <form id="ls-form" class="tm-lrow"><label>Ends at <input id="ls-end" type="time"></label><button type="submit">Set</button></form>
        <div id="ls-quick" class="tm-presets"><button type="button" data-lmin="30">30</button><button type="button" data-lmin="45">45</button><button type="button" data-lmin="60">60</button><button type="button" data-lmin="90">90</button><span>min from now</span></div>
        <p id="ls-note" class="tm-sub ls-note"></p>
        <button id="ls-show" type="button" class="link-btn tm-show" hidden>Show it to students</button>
        <button id="ls-clear" type="button" class="link-btn tm-away" hidden>Clear the lesson bar</button>
      </div>
    </div>

    <div id="more-pop" class="pop menu" hidden>
      <button id="paste-btn" type="button" hidden>Paste <span class="menu-note">Ctrl+V</span></button>
      <button id="insert-btn" type="button" class="host-only">Insert a picture or PDF…</button>
      <button id="rm-btn" type="button" class="host-only" role="menuitemcheckbox" aria-checked="false">reMarkable pen <span id="rm-status" class="menu-note"></span></button>
      <button id="rm-rotate" type="button" class="host-only sub" hidden>Rotate the reMarkable page</button>
      <button id="stu-pic-btn" type="button" hidden>Add a picture…</button>
      <button id="pdf-btn" type="button">Save all pages as a PDF</button>
      <button id="save-btn" type="button">Save this page as a picture</button>
      <button id="clear-mine-btn" type="button">Clear my writing</button>
      <button id="clear-btn" type="button" class="host-only danger">Clear all writing on this page</button>
    </div>


    <aside id="live-panel" class="live-panel host-only" aria-label="Shared tab" hidden>
      <div class="lp-head">
        <h2>Shared tab</h2>
        <span id="lp-name" class="lp-name"></span>
        <button id="lp-close" type="button" class="x" aria-label="Hide the shared tab panel">×</button>
      </div>
      <div id="lp-stage" class="lp-stage">
        <video id="lp-video" muted playsinline></video>
        <img id="lp-still" alt="" hidden>
        <div id="lp-crop" class="lp-crop" role="application" aria-label="The part your students see">
          <i data-h="nw"></i><i data-h="n"></i><i data-h="ne"></i><i data-h="e"></i><i data-h="se"></i><i data-h="s"></i><i data-h="sw"></i><i data-h="w"></i>
        </div>
      </div>
      <p id="lp-note" class="muted lp-note"></p>
      <div class="lp-row">
        <button id="lp-whole" type="button" class="chip">Whole tab</button>
        <button id="lp-stop" type="button" class="chip lp-stop">Stop sharing</button>
        <button id="lp-open" type="button" class="chip">Open the page</button>
        <button id="lp-again" type="button" class="chip lp-again" hidden>Share a tab</button>
      </div>
      <label class="lp-link">Link <input id="lp-url" type="url" placeholder="The tab's link, so Share again can open it" autocomplete="off" spellcheck="false"></label>
    </aside>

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
      <label class="toggle ptr-toggle"><input type="checkbox" id="show-ptrs"> See students' mouse pointers</label>

      <section id="ctl" class="ctl" hidden>
        <h3 id="ctl-title" class="ctl-head"></h3>
        <div class="ctl-card">
          <div class="ctl-label">Tool</div>
          <div id="ctl-tools" class="seg"></div>
          <div class="ctl-label">Color</div>
          <div id="ctl-colors" class="swatches small"></div>
          <div class="ctl-label">Thickness</div>
          <div id="ctl-sizes" class="seg"></div>
        </div>
        <div class="ctl-card">
          <div class="ctl-label">Together</div>
          <label class="toggle"><input type="checkbox" id="ctl-follow"> Follow me (lock their view to mine)</label>
          <label class="toggle"><input type="checkbox" id="ctl-share"> Write as <span id="ctl-share-name"></span></label>
        </div>
        <div class="ctl-card">
          <div class="ctl-label">Limits</div>
          <label class="toggle"><input type="checkbox" id="ctl-locktools"> Lock their tools</label>
          <label class="toggle"><input type="checkbox" id="ctl-lockview"> Lock their view (only you move it)</label>
          <label class="toggle"><input type="checkbox" id="ctl-paused"> Pencils down (pause their pen)</label>
          <label class="toggle"><input type="checkbox" id="ctl-carduse"> They can open and resize cards</label>
        </div>
        <div class="ctl-card">
          <div class="ctl-label">Actions</div>
          <div class="ctl-actions">
            <button id="ctl-jump" type="button">Find them on the board</button>
            <button id="ctl-bring" type="button">Bring to my view</button>
            <button id="ctl-clear" type="button">Clear their writing on this page</button>
            <button id="ctl-remove" type="button" class="danger">Remove from class</button>
          </div>
        </div>
        <p class="muted small-print">Drag a student's name tab to move their view. Drag a corner to zoom them in or out.</p>
      </section>
    </aside>


    <div id="overlay" class="overlay" hidden>
      <div class="overlay-card" role="alertdialog" aria-labelledby="ov-title" aria-describedby="ov-text">
        <div class="spinner" id="ov-spin" aria-hidden="true"></div>
        <h2 id="ov-title"></h2>
        <p id="ov-text"></p>
        <button id="ov-btn" type="button" class="btn" hidden></button>
        <button id="ov-btn2" type="button" class="btn btn-outline ov-btn2" hidden></button>
      </div>
    </div>
    <input id="insert-file" type="file" accept="image/*,.heic,.heif,application/pdf,.pdf" multiple hidden>
    <input id="stu-pic-file" type="file" accept="image/*,.heic,.heif" multiple hidden>
    <div id="rm-cursor" class="rm-cursor" hidden></div>
    <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
  `;
  const studentLink = code => new URL(`classroom.html?room=${code}`, location.href).href;

  // ---------- pictures from a student, when the classroom allows it: each waits for the teacher to accept it ----------
  let stuPicsOn = false;
  function setStuPics(on) {
    stuPicsOn = !!on && !role.host && !role.preview;
    const b = $('#stu-pic-btn');
    if (b) b.hidden = !stuPicsOn;
  }
  async function studentPics(files, at) {
    const imgs = files.filter(f => f && (/^image\//.test(f.type) || isHeic(f)));
    if (!imgs.length) return;
    if (!stuPicsOn) { toast(`${TEACHER} hasn't turned on adding pictures.`, 4000); return; }
    if (!student.connected) { toast(`You're not connected to ${TEACHER} right now. Try again in a moment.`, 4000); return; }
    toast(imgs.length > 1 ? 'Getting your pictures ready…' : 'Getting your picture ready…', 3000);
    const pics = [];
    for (const f of (await convertHeic(imgs.slice(0, 6))).filter(f => f && /^image\//.test(f.type))) {
      try { const p = await filePicture(f); pics.push({ name: String(f.name || 'Picture').slice(0, 80), src: p.src }); } catch { /* skipped */ }
    }
    if (!pics.length) { toast("That picture couldn't be opened. Try a PNG or a JPEG.", 4000); return; }
    send({ t: 'stupic', id: randCode(8), pics, pg: page.cur, ...(at ? { at: [r2(at[0]), r2(at[1])] } : {}) });
    toast(`Sent to ${TEACHER}. It goes on the board once ${TEACHER} accepts it.`, 5000);
  }

  // ---------- on the teacher's board: a student's pictures, waiting to be accepted ----------
  const picAsks = [];
  function askPics(r) {
    picAsks.push(r);
    LOG('student', `${r.st.name} sent ${r.pics.length} picture${r.pics.length > 1 ? 's' : ''} to add`);
    showPicAsk();
  }
  function showPicAsk() {
    let box = $('#sp-ask');
    const r = picAsks[0];
    if (!r) { if (box) box.hidden = true; return; }
    if (!box) {
      box = el('div', { id: 'sp-ask', class: 'sp-ask', role: 'alertdialog', 'aria-labelledby': 'sp-ask-h' });
      box.addEventListener('pointerdown', e => e.stopPropagation());
      box.addEventListener('keydown', e => e.stopPropagation());
      document.body.append(box);
    }
    box.hidden = false;
    const n = r.pics.length;
    const strip = el('div', { class: 'sp-ask-pics' });
    for (const p of r.pics) { const i = el('img', { alt: p.name }); i.src = p.src; strip.append(i); }
    const yes = el('button', { type: 'button', class: 'btn' }, 'Add to the board');
    const no = el('button', { type: 'button', class: 'btn btn-outline' }, 'Not now');
    yes.addEventListener('click', () => picAnswer(true));
    no.addEventListener('click', () => picAnswer(false));
    const row = el('div', { class: 'sp-ask-row' });
    row.append(no, yes);
    const kids = [el('h2', { id: 'sp-ask-h' }, `${r.st.name} wants to add ${n > 1 ? `${n} pictures` : 'a picture'}`), strip,
      el('p', { class: 'sp-ask-note' }, `${n > 1 ? 'They go' : 'It goes'} on the board and into this classroom's files.`)];
    if (picAsks.length > 1) kids.push(el('p', { class: 'sp-ask-note' }, `${picAsks.length - 1} more waiting after this.`));
    kids.push(row);
    box.replaceChildren(...kids);
    yes.focus();
  }
  async function picAnswer(ok) {
    const r = picAsks.shift();
    showPicAsk();
    if (!r) return;
    hostSendTo(r.st, { t: ok ? 'stupicok' : 'stupicno' });
    LOG('student', `${ok ? 'Added' : 'Turned down'} ${r.st.name}'s picture`);
    if (!ok) return;
    try {
      const files = await Promise.all(r.pics.map(async p => {
        const b = await (await fetch(p.src)).blob();
        const ext = (b.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        return new File([b], `${r.st.name} - ${p.name.replace(/[.][a-z0-9]+$/i, '')}.${ext}`.replace(/[/:*?"<>|]+/g, ' '), { type: b.type });
      }));
      await insertFiles(files, r.at);
    } catch { toast("Couldn't add that picture.", 4000); }
  }

  // A student who opened the page without a classroom link.
  function showNoRoom() {
    $('#landing').hidden = false;
    $('#land-form').addEventListener('submit', e => {
      e.preventDefault();
      const code = cleanCode($('#land-code').value);
      if (code) location.href = `?room=${code}`;
    });
  }

  // The teacher's student view: the window holds the student's page in a frame exactly the size of their screen
  // (shrunk to fit), laid out as on their device (a tablet's toolbar, their toolbar's spot), so it shows just what they see.
  function showPreviewFrame() {
    document.title = 'Student view | Roaming the Numerals';
    let sw = clamp(num(params.get('sw'), 1100), 200, 5000), sh = clamp(num(params.get('sh'), 720), 200, 5000);
    const u = new URL(location.href);
    u.searchParams.set('inner', '1');
    document.body.classList.add('pv-outer');
    const tag = el('div', { id: 'pv-tag', class: 'pv-tag', title: 'This window shows what your student sees. It can\'t write on the board.' }, 'Student view');
    const f = el('iframe', { class: 'pv-frame', title: 'What your student sees' });
    f.src = u.href;
    document.body.append(f, tag);
    const fit = () => {
      const k = Math.min(innerWidth / sw, innerHeight / sh);
      Object.assign(f.style, { width: sw + 'px', height: sh + 'px', transform: `translate(-50%, -50%) scale(${k})` });
      // With room beside the student's screen, the label sits there, off their buttons.
      const side = (innerWidth - sw * k) / 2;
      tag.classList.toggle('pv-side', side >= 150);
      tag.style.maxWidth = side >= 150 ? Math.floor(side - 20) + 'px' : '';
    };
    addEventListener('resize', fit);
    fit();
    addEventListener('message', e => {
      if (e.origin !== location.origin || e.source !== f.contentWindow || !e.data || typeof e.data !== 'object') return;
      const m = e.data;
      if (m.t === 'pvshape') { sw = clamp(num(m.sw, sw), 200, 5000); sh = clamp(num(m.sh, sh), 200, 5000); fit(); }
      else if (m.t === 'pvname' && typeof m.text === 'string') tag.textContent = m.text.slice(0, 120);
    });
  }
  function showJoin() {
    if (params.get('preview') === '1') {
      if (params.get('inner') !== '1' && window.top === window) { showPreviewFrame(); return; }
      role.preview = true;
      role.of = String(params.get('of') || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
      role.dev = { fine: params.get('fine') !== '0', coarse: params.get('coarse') === '1', tb: null };
      document.body.classList.toggle('pv-coarse', role.dev.coarse);
      document.title = 'Student view | Roaming the Numerals';
      startStudent('Student view');
      return;
    }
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
      // For the teacher's Settings: the pen colors, sizes and papers to choose from.
      colors: COLORS, sizeNames: SIZE_NAMES, studentTools: STUDENT_TOOLS.map(t => [t, STUDENT_TOOL_NAMES[t]]), papers: Object.entries(PAPER).map(([k, v]) => [k, v.name]), defaultPaper: DEFAULT_PAPER,
      srcKey, studentLink, randCode, cleanCode, convertHeic, isHeic,
      host(opts) { net = hostNet; startHost(opts); },
      // Save now (with page previews), before leaving the page some other way than the back button.
      async saveNow() { thumbsDue = true; await doSave(); },
      // Add pictures or PDFs to the board: where they were dropped (screen position), or in view.
      insert(files, clientX, clientY, opts = {}) { insertFiles(files, clientX == null ? null : toWorld(clientX - cvL, clientY - cvT), false, typeof opts === 'boolean' ? { stack: opts } : opts); },
      // A panel opened or closed: the board's free area changed.
      layout() { rmFit(); syncFollowers(); placeToolbar(); dirty = true; wgPanelDirty = true; },
      pdfCover, pdfPage, imagesPdf,
      // A widget from the Widgets panel: where it was dropped (screen position), or in the middle of the view.
      addWidget(type, clientX, clientY) { wgAdd(type, clientX == null ? null : toWorld(clientX - cvL, clientY - cvT)); },
      widgets: () => (window.RTNWidgets ? window.RTNWidgets.list : []),
      // The Widgets panel: hooks { canvas (where the graph's equations are drawn when they're in the panel),
      // show(info: the graph it's for, or null), use(id: a graph was flipped to Use, or its equations came to the panel) }.
      wgPanel(h) { wgPanel = h || null; if (h && h.canvas) wirePanelCanvas(h.canvas); wgNotify(); wgPanelDirty = true; },
      // A setting from the panel: { deg, grid, nums, lock, ax: [x name, y name], lw, pfs (coordinates' size), es (the graph's controls' size), nfs, efs (sizes), xs, ys
      // (the grid's steps, as typed; '' is automatic) }.
      wgSet(id, patch) {
        const im = images.get(id);
        if (!isGraph(im) || !patch) return;
        const st = im.wg.st;
        for (const k of ['deg', 'grid', 'nums', 'lock']) if (k in patch) st[k] = !!patch[k];
        const R = { lw: [0.5, 12], pfs: [1, 40], es: [0.6, 3], nfs: [8, 32], efs: [12, 44] };
        for (const k in R) if (k in patch && Number.isFinite(+patch[k])) st[k] = clamp(+patch[k], R[k][0], R[k][1]);
        for (const k of ['xs', 'ys']) if (k in patch) { const t = String(patch[k] || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 16); if (t) st[k] = t; else delete st[k]; }
        if (Array.isArray(patch.ax)) st.ax = patch.ax.slice(0, 2).map(t => String(t || '').replace(/[\r\n]+/g, ' ').slice(0, 24));
        if ('sv' in patch) { if (/^[A-Za-z0-9]{1,16}$/.test(patch.sv || '')) st.sv = patch.sv; else delete st.sv; }   // the saved graph it came from
        wgChanged(im, true);
      },
      // Saved graphs (teach.js keeps them, for every classroom): a graph as it is now ({ k, w, h, st }), one added from
      // them (at a point on the screen, or in the middle), or one put in place of a graph on the board (undo puts it back).
      wgGet(id) { const im = images.get(id); return isGraph(im) ? { k: im.wg.k, w: im.w, h: im.h, st: wgCopy(im.wg).st } : null; },
      wgAddSaved(sv, clientX, clientY) { wgFromSaved(sv, clientX == null ? null : toWorld(clientX - cvL, clientY - cvT)); },
      // A version of a question from the Question bank (questions.js boardParts): where it was dropped, or in view.
      addQuestion(q, clientX, clientY) { qAdd(q, clientX == null ? null : toWorld(clientX - cvL, clientY - cvT)); },
      wgReplace(id, sv) { return wgReplace(id, sv); },
      wgLoc(id, loc) { wgLoc(images.get(id), loc); },
      wgSliderWin(id, on) { wgSliderWin(images.get(id), !!on); },
      // The panel was shown or hidden, or got wider: its list is drawn again.
      wgRedraw() { wgPanelDirty = true; if (wgEdit && wgEdit.where === 'panel') placeWgEdit(); },
      // A picture of part of the board: the teacher drags a box (or, free, a loop). Resolves { blob, w, h, pg }, or
      // null if another tool was picked instead.
      capture: startCapture,
      // How much of the left side a window covers (0: none), so the toolbar keeps clear of it.
      leftInset(px) { leftInset = Math.max(0, Math.round(px) || 0); placeToolbar(); },
      cancelCapture: endCapture,
      // The Skill check tool on the toolbar: hooks { open(), free(), hasCheck(), pick(kind, { blob, w, h, pg }) }.
      skillTool(h) { skillHook = h || null; if (!h && tgt().tool === 'skill') setTool('pen'); skillDrop(); updateToolbar(); },
      // The classroom's ⚙ turned pictures from students on or off.
      stuPicsChanged() { hostBroadcast({ t: 'picsok', on: stuPicsAllowed() }); },
      // A file is being deleted: the pictures on this board made from it ({ id, pg, here: on the page showing }).
      fileUses(refs) {
        const set = new Set(refs), out = [];
        for (const im of images.values()) {
          if ((im.pdf && set.has(im.pdf.ref)) || (im.refs || []).some(r => set.has(r))) out.push({ id: im.id, pg: im.pg, here: im.pg === page.cur });
        }
        return out;
      },
      // ...and off the board they go: a picture all from that file goes; a stack loses just that file's pages.
      dropFile(refs) {
        const set = new Set(refs), gone = [];
        for (const im of [...images.values()]) {
          const rs = im.refs || im.srcs.map(() => (im.pdf && im.pdf.ref) || null);
          if (!rs.some(r => set.has(r))) continue;
          const keep = rs.map((r, i) => i).filter(i => !set.has(rs[i]));
          if (!keep.length) { images.delete(im.id); dropEls(im.id); gone.push(im.id); continue; }
          im.srcs = keep.map(i => im.srcs[i]);
          im.refs = keep.map(i => rs[i]);
          im.cur = clamp(im.cur, 0, im.srcs.length - 1);
          delete im.toc; delete im.pdf;
          dropEls(im.id);
          imgNet.put(im);
        }
        if (gone.length) imgNet.del(gone);
        if (imgSel && !images.has(imgSel)) imgSel = null;
        saveImages();
        imgsChanged();
        dirty = true;
      },
      // The classroom's ⚙ changed how its student starts: new students start so, and `patch` (what changed) reaches
      // the students already let in.
      studentStart(stu, patch) {
        stuStart = stu && typeof stu === 'object' ? stu : null;
        if (!patch) return;
        const list = [...students.values()].filter(s => s.admitted);
        for (const st of list) {
          const t = st.settings.tool;
          if ('tool' in patch && STUDENT_TOOLS.includes(patch.tool)) t.type = patch.tool;
          if ('color' in patch && COLOR_SET.has(patch.color)) t.color = patch.color;
          if ('size' in patch && [0, 1, 2].includes(patch.size)) t.size = patch.size;
          for (const k of ['lockTools', 'lockView', 'paused']) if (k in patch) st.settings[k] = !!patch[k];
          hostSendTo(st, { t: 'settings', settings: st.settings });
        }
        if ('follow' in patch && list.length) setFollow(list, !!patch.follow);
        refreshPanel();
        save();
        dirty = true;
      },
      // The Skill check window says a problem is (or isn't) going: the step choices are grayed out without one.
      skillChanged() { if (skillPend) { const has = skillHook && skillHook.hasCheck(); for (const b of $$('#skill-menu button[data-k]')) if (!['new', 'discard'].includes(b.dataset.k)) b.disabled = !has; } },
    };
  } else if (!room) showNoRoom();
  else { net = studentNet; showJoin(); }
})();

/* Roaming the Numerals: widgets, things to play with that sit on the whiteboard.
 *
 * A widget lives on the board like a picture (classroom.js moves, sizes, saves and shares it). This file knows what
 * each kind of widget looks like and what a tap or drag on it does. Everything is in board units, drawn by the board
 * itself, so writing can go on top of it and it zooms with the board.
 *
 * The graph: a top bar (grab it to move the graph; double-click its name to rename it) over a coordinate grid. Its
 * list of equations, sliders and folders (folders can hold folders, three deep) sits in one of three places: the
 * teacher's Widgets panel (the first place), hanging under the grid (as long as the list is), or a window of its own
 * on the board (an 'eqs' widget tied to the graph). The same list code draws it in all three. A curve whose Label box
 * is ticked carries its equation, which can be dragged to just outside the graph. Point at a curve and its points of
 * interest show (highest and lowest points, where it meets the axes and other curves); click one to keep its
 * coordinates showing.
 *
 * The calculator: a window holding just a list, like the graph's equations in their own window but standing alone.
 * It is a graph underneath (st.calc), so its list types, scrolls, shares and locks the same way; it draws no grid.
 *
 * window.RTNWidgets = { list, graph, clean }
 */
(() => {
  'use strict';
  const M = window.MathKit;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const fin = (v, d) => (Number.isFinite(+v) ? +v : d);
  const COLORS = ['#c2185b', '#313b88', '#2a9d55', '#cd6e14', '#7b3fb5', '#0089b8', '#1d1b2e'];
  // A line's own thickness, as a part of the graph's line thickness (Graph settings scales them all): thin to thicker.
  const THICK = [0.5, 1, 1.75, 2.5];
  const LWof = (st, i) => LW(st) * ((st.ex[i] && st.ex[i].w) || 1);
  const UI = '"Segoe UI", system-ui, -apple-system, sans-serif';
  const INK = '#1d1b2e', MUTED = '#7d7a90', LINE = '#e6e4ef', NAVY = '#232b6b', MAG = '#980453', FAINT = '#b9b6c8', GREY = '#4a475c';
  const LOCS = ['panel', 'dock', 'apart'];
  const MAXD = 3;                  // folders go three deep

  // ---------- the graph's state (shared between teacher and student, and saved) ----------
  // { type: 'graph', k (board units per screen point when made),
  //   st: { name (its title; '' is "Graph"),
  //   ex: the list, in order. A line: { id, s (the text), c (color), h (hidden), au (a slider made for a letter),
  //     lab (its label shows), w (its own thickness: 0.5, 1.75 or 2.5 times the graph's; none: 1), lb ([x, y]: where its label was moved to, in graph numbers), tr ([lo, hi]: t's range,
  //     for a curve drawn with t), in (the folder it's in), hx (how far a line too long for its place is slid
  //     sideways, in points: the same for teacher and student) }. A folder: { id, fd: true, s (its name), h (everything
  //     in it hidden), cl (closed), lk (locked: the student can't change what's in it), in }. A folder's lines (and
  //     folders) come straight after it.
  //   v: { cx, cy, sx, sy } (the middle of the view, and board units per 1 on each axis), deg, sl: { letter: [lo, hi] },
  //   n (next color), loc (where the list is: panel, dock, apart), dk (under the grid: 0 folded, 1 open),
  //   grid (grid lines), nums (numbers on the axes), ax ([x-axis name, y-axis name]), lock (the student can look but
  //   not change anything), pins ([{ a, b, x, y }]: points of interest kept showing, on line a (and b, where two
  //   meet)), sc (how far the list is scrolled, in points: the same for teacher and student), dh (the height of the
  //   list under the grid, in points; none: as tall as the list), lw (curves' thickness), xs, ys (the grid's steps, as
  //   typed: '' is automatic, pi/2 counts in π), lfs (labels' size), nfs (the axes' numbers' size), efs (the
  //   equations' size), pl (1: a typed point's coordinates show only with its Label box ticked) } }
  //   A calculator has calc: true (its list is always in it: loc 'dock').
  // An equations window: { type: 'eqs', of (the graph's id), k, sl (1: the student's slider window, with only the
  // graph's sliders in it) }.
  function make(k, gw, kind) {
    const s = clamp(gw / 20, 1e-3, 1e6);
    const wg = { type: 'graph', k, st: { name: '', ex: [{ id: 'e1', s: '', c: COLORS[0] }], v: { cx: 0, cy: 0, sx: s, sy: s }, deg: false, sl: {}, n: 1,
      loc: 'panel', dk: 1, grid: true, nums: true, ax: ['', ''], lock: false, pins: [], pl: 1 } };
    if (kind === 'calc') { wg.st.calc = true; wg.st.loc = 'dock'; }
    // The teacher's own default sizes (Set default sizes), if any: a new one starts with them.
    const d = NEW_SIZES[kind === 'calc' ? 'calc' : 'graph'];
    if (d) for (const q of SIZE_KEYS) if (Number.isFinite(d[q])) wg.st[q] = d[q];
    return wg;
  }
  // The sizes a new graph or calculator starts with, from the teacher's settings: { graph: { es, lw, pfs, nfs, efs }, calc }.
  const SIZE_KEYS = ['es', 'lw', 'pfs', 'nfs', 'efs'];
  const SIZE_R = { es: [0.6, 3], lw: [0.5, 12], pfs: [1, 40], nfs: [8, 32], efs: [12, 44] };
  const NEW_SIZES = { graph: null, calc: null };
  function newSizes(o) {
    for (const kind of ['graph', 'calc']) {
      const s = o && o[kind] && typeof o[kind] === 'object' ? o[kind] : null, out = {};
      if (s) for (const q of SIZE_KEYS) if (Number.isFinite(+s[q])) out[q] = clamp(+s[q], SIZE_R[q][0], SIZE_R[q][1]);
      NEW_SIZES[kind] = s && Object.keys(out).length ? out : null;
    }
  }
  const NAME = st => st.name || (st.calc ? 'Calculator' : 'Graph');
  const ID_RE = /^[A-Za-z0-9]{1,12}$/;
  const pair = (r, lo, hi) => (Array.isArray(r) && r.length === 2 && Number.isFinite(+r[0]) && Number.isFinite(+r[1]) ? [clamp(+r[0], lo, hi), clamp(+r[1], lo, hi)] : null);
  const oneLine = (t, n) => String(t == null ? '' : t).replace(/[\r\n]+/g, ' ').slice(0, n);
  function clean(o) {
    if (!o || typeof o !== 'object') return null;
    if (o.type === 'eqs') {
      const of = typeof o.of === 'string' ? o.of.replace(/[^\w:.-]/g, '').slice(0, 60) : '';
      return of ? { type: 'eqs', of, k: clamp(fin(o.k, 1), 0.05, 50), ...(o.sl ? { sl: 1 } : {}) } : null;
    }
    if (o.type !== 'graph') return null;
    const st = o.st && typeof o.st === 'object' ? o.st : {};
    const seen = new Set();
    const ex = (Array.isArray(st.ex) ? st.ex : []).slice(0, 80).filter(e => e && typeof e === 'object').map((e, i) => {
      let id = ID_RE.test(String(e.id)) ? String(e.id) : 'e' + i;
      while (seen.has(id)) id = 'e' + i + Math.floor(Math.random() * 1e4);
      seen.add(id);
      const out = e.fd ? { id, fd: true, s: oneLine(e.s, 40) } : { id, s: oneLine(e.s, 300), c: COLORS.includes(e.c) ? e.c : COLORS[i % COLORS.length] };
      if (e.h) out.h = true;
      if (typeof e.in === 'string' && ID_RE.test(e.in)) out.in = e.in;
      if (e.fd) {
        if (e.cl) out.cl = true;
        if (e.lk) out.lk = true;
        return out;
      }
      if (e.au) out.au = true;
      if (THICK.includes(+e.w) && +e.w !== 1) out.w = +e.w;       // its own thickness (times the graph's line thickness)
      if (e.lab || (st.lab === true && e.lb)) out.lab = true;     // (a graph from before: a label it moved still shows)
      const lb = pair(e.lb, -1e12, 1e12);
      if (lb) out.lb = lb;
      if (Array.isArray(e.tr) && e.tr.length === 2) {           // t's range: each end a number, or math as typed
        const [a, b] = e.tr.map(q => (typeof q === 'string' ? oneLine(q, 40).trim() || null : q != null && Number.isFinite(+q) ? clamp(+q, -1e9, 1e9) : null));
        if (a != null && b != null && (typeof a === 'string' || typeof b === 'string' || b > a)) out.tr = [a, b];
      }
      if (Number.isFinite(+e.hx) && +e.hx > 0) out.hx = Math.min(+e.hx, 1e5);    // a long line slid sideways
      return out;
    });
    if (!ex.some(e => !e.fd)) ex.push({ id: 'e1' + (seen.has('e1') ? Date.now() % 1e4 : ''), s: '', c: COLORS[0] });
    const v = st.v && typeof st.v === 'object' ? st.v : {};
    const sl = {};
    if (st.sl && typeof st.sl === 'object') for (const [k, r] of Object.entries(st.sl).slice(0, 60)) {
      if (/^[A-Za-zα-ωθ](_[A-Za-z0-9]+)?$/.test(k) && Array.isArray(r) && r.length === 2) {
        const lo = fin(r[0], -10), hi = fin(r[1], 10);
        if (hi > lo) sl[k] = [lo, hi];
      }
    }
    const ax = Array.isArray(st.ax) ? st.ax : [];
    const pins = (Array.isArray(st.pins) ? st.pins : []).slice(0, 40).filter(p => p && typeof p.a === 'string' && ID_RE.test(p.a) && Number.isFinite(+p.x) && Number.isFinite(+p.y))
      .map(p => { const q = { a: String(p.a), x: clamp(+p.x, -1e15, 1e15), y: clamp(+p.y, -1e15, 1e15) }; if (typeof p.b === 'string' && ID_RE.test(p.b)) q.b = p.b; return q; });
    const out = {
      type: 'graph', k: clamp(fin(o.k, 1), 0.05, 50),
      st: {
        name: oneLine(st.name, 40), ex, sl, deg: !!st.deg, n: clamp(Math.round(fin(st.n, ex.length)), 0, 1e6),
        v: { cx: clamp(fin(v.cx, 0), -1e12, 1e12), cy: clamp(fin(v.cy, 0), -1e12, 1e12), sx: clamp(fin(v.sx, 30), 1e-9, 1e9), sy: clamp(fin(v.sy, 30), 1e-9, 1e9) },
        loc: LOCS.includes(st.loc) ? st.loc : 'panel', dk: st.dk === 0 ? 0 : 1,
        grid: st.grid !== false, nums: st.nums !== false, ax: [oneLine(ax[0], 24), oneLine(ax[1], 24)], lock: !!st.lock, pins,
      },
    };
    const S = out.st, opt = (q, lo, hi) => { if (st[q] != null && st[q] !== '' && Number.isFinite(+st[q])) S[q] = clamp(+st[q], lo, hi); };
    S.sc = clamp(fin(st.sc, 0), 0, 1e6);
    opt('dh', 40, 5000); opt('lw', 0.5, 12); opt('lfs', 10, 72); opt('pfs', 1, 40); opt('es', 0.6, 3); opt('nfs', 8, 32); opt('efs', 12, 44);
    for (const q of ['xs', 'ys']) if (typeof st[q] === 'string' && st[q].trim()) S[q] = oneLine(st[q], 16).trim();
    if (typeof st.sv === 'string' && /^[A-Za-z0-9]{1,16}$/.test(st.sv)) S.sv = st.sv;     // the saved graph it came from
    if (st.calc) { S.calc = true; S.loc = 'dock'; S.dk = 1; delete S.dh; }
    // pl: a typed point shows its coordinates only when its Label box is ticked. A graph from before that always
    // showed them: its points get their box ticked, once, so they look the same.
    if (!st.pl) { try { M.analyze(texts(S)).lines.forEach((L, i) => { if (L && L.kind === 'point' && S.ex[i] && !S.ex[i].fd) S.ex[i].lab = true; }); } catch { /* leave them */ } }
    S.pl = 1;
    tidy(S);
    return out;
  }
  // The settings, or what they are when not set.
  // The sizes a graph starts with (the teacher's choice): controls 100%, lines 2, coordinates 10pt, numbers 14pt, equations 18pt.
  const DEF = { es: 1, lw: 2, pfs: 10, nfs: 14, efs: 18 };
  // Label size sets the coordinates at points, and the equations on the curves grow with it (24pt at the usual 10pt).
  // Label size: the coordinates at points and the equations' labels on the curves, the same size.
  const LW = st => st.lw || DEF.lw, PFS = st => st.pfs || DEF.pfs, LFS = st => PFS(st);
  const ES = st => st.es || DEF.es, NFS = st => st.nfs || DEF.nfs, EFS = st => st.efs || DEF.efs;
  // Everything in a folder comes straight after it, and folders go three deep: anything marked for a folder
  // anywhere else leaves it.
  function tidy(st) {
    const stack = [];
    for (const e of st.ex) {
      const at = e.in ? stack.indexOf(e.in) : -1;
      if (at < 0) delete e.in;
      stack.length = at + 1;
      if (e.fd) {
        if (stack.length >= MAXD) { stack.length = MAXD - 1; if (stack.length) e.in = stack[stack.length - 1]; else delete e.in; }
        stack.push(e.id);
      }
    }
  }
  // For each entry: how deep it is (d), the folders it's in (up), and whether one of them is closed (cl), hidden (h)
  // or locked (lk; a locked folder counts itself).
  function walk(st) {
    const W = [], stack = [];
    for (const e of st.ex) {
      const at = e.in ? stack.findIndex(q => q.id === e.in) : -1;
      stack.length = at + 1;
      const w = { d: stack.length, up: stack.map(q => q.id), cl: stack.some(q => q.cl), h: stack.some(q => q.h), lk: stack.some(q => q.lk) };
      if (e.fd) { w.lk = w.lk || !!e.lk; stack.push({ id: e.id, cl: !!e.cl, h: !!e.h, lk: !!e.lk }); }
      W.push(w);
    }
    return W;
  }
  // Where entry i's folder (or line) ends: the index after it and everything in it.
  function blockEnd(st, i, W) {
    let j = i + 1;
    if (st.ex[i] && st.ex[i].fd) while (j < st.ex.length && W[j].d > W[i].d) j++;
    return j;
  }
  // What the math sees: a folder is a blank line.
  const texts = st => st.ex.map(e => (e.fd ? '' : e.s));
  // Is line i drawn? Not when it, or a folder it's in, is hidden.
  const hiddenAt = (st, i, W) => { const e = st.ex[i]; return !e || e.fd || !!e.h || W[i].h; };

  // ---------- what's worked out from the state (kept per widget, never sent) ----------
  const rts = new Map();
  function rt(im) {
    let r = rts.get(im.id);
    if (!r) rts.set(im.id, r = { scroll: 0, lbx: [], dots: [], focus: null, hot: null });
    if (!im.wg || im.wg.type !== 'graph') return r;
    const st = im.wg.st, key = JSON.stringify([texts(st), st.deg]);
    if (r.key !== key) {
      r.key = key;
      r.an = M.analyze(texts(st), { deg: st.deg });
      r.cc = new Map();
      r.labs = new Map();
      r.pk = null;
    }
    return r;
  }
  function forget(id) { rts.delete(id); }
  // Is the graph's own window of equations on the board? (classroom.js answers; without it, the list is in the panel.)
  const hooks = { apart: () => false };
  const locOf = im => (im.wg.st.calc ? 'dock' : im.wg.st.loc === 'apart' && !hooks.apart(im.id) ? 'panel' : im.wg.st.loc);
  // o: { host (the teacher), stu (a student who may change things now) }. Who can change the list here, and whether
  // locked folders hold (they hold for the student).
  const canOf = (im, o) => !!o.host || (!!o.stu && !im.wg.st.lock);

  // ---------- the list: lines, sliders and folders (the same wherever it is) ----------
  const RH = 52, SUB = 18, ADD = 44, FS = 21, TB = 40, DH = 34, IND = 20, SLT = 34, FH = 42, LGAP = 40;
  // Lines are measured on a canvas of their own (sizes don't depend on where they're drawn).
  const MC = document.createElement('canvas').getContext('2d');
  const labelable = L => ['y', 'x', 'implicit', 'param', 'point'].includes(L.kind) || (L.kind === 'fn' && L.plot);
  // rect: where the list goes; k: board units per point there (1 in the panel); scroll: in points; edit: what's being
  // typed here, { i, ed } (a line) or { name: i } (a folder's name); can: lines can be typed, added, moved and taken
  // away here; ro: locked folders hold (the student's).
  // The Label tick box: at the right of the equation's line, just left of its ×.
  const LCW = 58;
  const labBox = (lx, lw, y, m, k, del) => [lx + lw - (del ? 40 : 14) * k - LCW * k, y + m / 2 - 8 * k, LCW * k, 16 * k];
  // only 'sl': just the sliders (the student's slider window): no folders, no other lines, nothing to type in.
  function listGeom(gim, rect, k, scroll, edit, can, ro, only) {
    const r = rt(gim), st = gim.wg.st, W = walk(st), [lx, ly, lw] = rect, ef = EFS(st), fsz = ef * k, rh = RH * ef / 21;   // rows as tall as their equations' size
    const rows = [];
    let y = ly - scroll * k;
    st.ex.forEach((e, i) => {
      const w = W[i];
      if (only && (e.fd || (r.an.lines[i] || {}).kind !== 'slider')) return;
      if (w.cl && !(edit && edit.i === i) && !only) return;
      const ind = only ? 0 : w.d * IND * k, lock = !!ro && w.lk;
      if (e.fd) {
        let n = 0;
        for (let j = i + 1; j < st.ex.length && W[j].d > w.d; j++) if (!st.ex[j].fd) n++;
        rows.push({ i, fd: true, y, m: FH * k, h: FH * k, n, d: w.d, ind, ro: lock });
        y += FH * k;
        return;
      }
      const L = r.an.lines[i] || {}, mx = lx + ind + 44 * k;
      // Always the equations' size from the settings, and always tall enough for the whole equation: a line too
      // long for its place slides sideways (hx) instead of getting smaller.
      const bx = edit && edit.i === i && edit.ed ? edit.ed.box(MC, fsz) : M.mathBox(e.s, MC, fsz);
      const m = Math.max(rh * k, bx.a + bx.d + 18 * k * ef / 21);
      let hh = m / k;
      const row = { i, y, m, bx, L, d: w.d, ind, ro: lock };
      const sub = y + m + 4 * k;
      if (L.kind === 'slider' && !(edit && edit.i === i)) {
        // lo ——●—— hi, under a = 1.
        const ty = y + m + (SLT / 2 - 6) * k, x0 = mx + 44 * k, x1 = Math.max(x0 + 40 * k, lx + lw - 56 * k);
        row.sl = { ty, x0, x1, lo: [x0 - 50 * k, ty - 11 * k, 44 * k, 22 * k], hi: [x1 + 6 * k, ty - 11 * k, 44 * k, 22 * k] };
        hh += SLT;
      } else if (L.kind === 'param') {
        // 0 ≤ t ≤ 1 underneath, each end a number to tap; then its Label box.
        hh += SUB + 6;
        const [lo, hi] = e.tr || [0, 1], fs = 13 * k;
        MC.font = `${fs}px ${UI}`;
        const a = trShow(lo), b = trShow(hi), mid = ' ≤ t ≤ ', wa = MC.measureText(a).width, wm = MC.measureText(mid).width, wb = MC.measureText(b).width;
        row.tr = { fs, y: sub + 9 * k, a, b, mid, lo: [mx - 4 * k, sub, wa + 8 * k, 18 * k], mx: mx + wa + 2 * k, hi: [mx + wa + wm, sub, wb + 8 * k, 18 * k] };
        row.lc = labBox(lx, lw, y, m, k, can && !lock);
      } else if (L.kind === 'error' || L.kind === 'ineq' || ((L.kind === 'value' || L.kind === 'define') && Number.isFinite(L.value))) hh += SUB;
      if (st.calc) delete row.lc;
      else if (labelable(L) && e.s.trim() && !row.lc) row.lc = labBox(lx, lw, y, m, k, can && !lock);
      // Where the math goes, and how wide its place is.
      row.mx = mx;
      row.mw = lw - ind - (can && !lock ? 72 : 52) * k - (row.lc ? (LCW + 6) * k : 0);
      row.h = hh * k;
      rows.push(row);
      y += hh * k;
    });
    const u = k * ES(st), add = can ? [lx, y, lw, ADD * u] : null;
    const total = y + (can ? ADD * u : 12 * k) - (ly - scroll * k);
    return { k, u, rect, rows, add, total, scroll, can, ro: !!ro, edit, fs: fsz, calc: !!st.calc, only: only || null };
  }
  // o: { z, drag: { i, drop } (a line or folder being moved: where it would land) }
  function drawList(c, gim, lg, o = {}) {
    const k = lg.k, [lx, ly, lw, lh] = lg.rect, px = 1 / (o.z || 1), st = gim.wg.st;
    const drag = o.drag && st.ex[o.drag.i] ? o.drag : null;
    let moving = null;
    if (drag) { const W = walk(st); moving = new Set(st.ex.slice(drag.i, blockEnd(st, drag.i, W)).map(e => e.id)); }
    c.save();
    c.beginPath(); c.rect(lx, ly, lw, lh); c.clip();
    c.fillStyle = '#fff'; c.fillRect(lx, ly, lw, lh);
    for (const row of lg.rows) {
      if (row.y > ly + lh || row.y + row.h < ly) continue;
      if (moving && moving.has(st.ex[row.i].id)) c.globalAlpha = 0.35;
      if (row.fd) drawFolder(c, gim, lg, row, px); else drawRow(c, gim, lg, row, px);
      c.globalAlpha = 1;
    }
    if (lg.add) {
      const u = lg.u || k;
      uiText(c, '+  Add a line', lg.add[0] + 16 * u, lg.add[1] + lg.add[3] / 2, 14 * u, NAVY, 600);
      uiText(c, '+  Folder', lg.add[0] + lg.add[2] - 16 * u, lg.add[1] + lg.add[3] / 2, 14 * u, NAVY, 600, 'right');
    }
    if (!lg.rows.length && !lg.add) uiText(c, lg.only ? 'No sliders yet' : 'No equations yet', lx + 16 * k, ly + 22 * k, 13 * k, FAINT);
    if (lg.total > lh + k) {
      const f = lh / lg.total, th = Math.max(24 * k, lh * f), ty = ly + (lh - th) * clamp(lg.scroll * k / (lg.total - lh), 0, 1);
      rr(c, lx + lw - 6 * k, ty, 4 * k, th, 2 * k); c.fillStyle = 'rgba(35,43,107,0.28)'; c.fill();
    }
    if (drag && drag.drop) {
      const d = drag.drop, x0 = lx + d.ind + 10 * k;
      rr(c, x0, d.y - 2 * k, lx + lw - 10 * k - x0, 4 * k, 2 * k); c.fillStyle = MAG; c.fill();
    }
    c.restore();
  }
  function folderIcon(c, x, y, k, col, filled) {
    c.beginPath();
    c.moveTo(x, y + 2 * k); c.lineTo(x + 6 * k, y + 2 * k); c.lineTo(x + 8 * k, y + 4.5 * k); c.lineTo(x + 18 * k, y + 4.5 * k);
    c.lineTo(x + 18 * k, y + 15 * k); c.lineTo(x, y + 15 * k); c.closePath();
    if (filled) { c.fillStyle = col; c.fill(); } else { c.lineWidth = 1.8 * k; c.strokeStyle = col; c.stroke(); }
  }
  // A padlock, shut or open, its middle at (x, y).
  function padlock(c, x, y, k, col, shut) {
    c.lineWidth = 1.8 * k; c.strokeStyle = col;
    c.beginPath();
    if (shut) c.arc(x, y - 3 * k, 4 * k, Math.PI, 0);
    else c.arc(x + 4 * k, y - 4 * k, 4 * k, Math.PI * 1.05, Math.PI * 1.95);
    c.stroke();
    if (!shut) { c.beginPath(); c.moveTo(x + 8 * k, y - 4 * k); c.lineTo(x + 8 * k, y - 2 * k); c.stroke(); }
    rr(c, x - 6 * k, y - 2 * k, 12 * k, 9 * k, 2 * k); c.fillStyle = col; c.fill();
  }
  function drawFolder(c, gim, lg, row, px) {
    const k = lg.k, e = gim.wg.st.ex[row.i], [lx, , lw] = lg.rect, top = row.y, cy = top + row.h / 2, x = lx + row.ind;
    const editing = lg.edit && lg.edit.name === row.i, host = !lg.ro;
    c.fillStyle = '#f7f6fb'; c.fillRect(lx, top, lw, row.h);
    guides(c, lx, top, row.h, row.d, k);
    c.fillStyle = LINE; c.fillRect(x, top + row.h - px, lw - row.ind, px);
    uiText(c, e.cl ? '▸' : '▾', x + 13 * k, cy, 14 * k, MUTED, 400, 'center');
    folderIcon(c, x + 26 * k, cy - 9 * k, k, NAVY, !e.h);
    if (!editing) {
      c.save(); c.beginPath(); c.rect(x + 50 * k, top, Math.max(0, lw - row.ind - 120 * k), row.h); c.clip();
      uiText(c, e.s || 'Folder', x + 52 * k, cy, 15 * k, NAVY, 700);
      c.font = `700 ${15 * k}px ${UI}`;
      const nw = c.measureText(e.s || 'Folder').width;
      uiText(c, row.n === 1 ? '1 line' : `${row.n} lines`, x + 60 * k + nw, cy, 12 * k, MUTED);
      c.restore();
    }
    // Its lock: the teacher's to flip; the student sees it shut.
    if (e.lk || host) padlock(c, lx + lw - 50 * k, cy, k, e.lk ? NAVY : FAINT, !!e.lk);
    if (lg.can && !row.ro) uiText(c, '×', lx + lw - 20 * k, cy, 20 * k, '#a3a0b5', 400, 'center');
  }
  // The thin lines down the left that show which folder a row is in.
  function guides(c, lx, top, h, d, k) {
    c.fillStyle = '#dcd8ea';
    for (let q = 0; q < d; q++) c.fillRect(lx + 12 * k + q * IND * k, top, 2 * k, h);
  }
  function drawRow(c, gim, lg, row, px) {
    const k = lg.k, e = gim.wg.st.ex[row.i], L = row.L || {}, [lx, , lw] = lg.rect, ind = row.ind;
    const top = row.y, editing = lg.edit && lg.edit.i === row.i, can = lg.can && !row.ro;
    if (editing) { c.fillStyle = 'rgba(152,4,83,0.05)'; c.fillRect(lx, top, lw, row.h); c.fillStyle = MAG; c.fillRect(lx, top, 3 * k, row.h); }
    guides(c, lx, top, row.h, row.d, k);
    c.fillStyle = LINE; c.fillRect(lx + ind, top + row.h - px, lw - ind, px);
    // The color dot: filled when it's drawn, a ring when it's hidden. Lines that draw nothing get a number.
    const cx = lx + ind + 22 * k, cy = top + row.m / 2;
    if (draws(L) && !lg.calc) {
      c.beginPath(); c.arc(cx, cy, 8 * k, 0, Math.PI * 2);
      if (e.h) { c.lineWidth = 2 * k; c.strokeStyle = e.c; c.stroke(); } else { c.fillStyle = e.c; c.fill(); }
    } else if (!lg.only) uiText(c, String(row.i + 1), cx, cy, 11 * k, FAINT, 600, 'center');
    // The math.
    const mx = row.mx, mw = row.mw, fs = lg.fs, bx = row.bx, m = row.m;
    const base = top + (m - (bx.a + bx.d)) / 2 + bx.a;
    c.save();
    c.beginPath(); c.rect(mx - 4 * k, top, mw + 8 * k, row.h); c.clip();
    c.fillStyle = INK; c.strokeStyle = INK;
    const ed = editing && lg.edit.ed;
    if (ed) {
      // Being typed in: drawn with its cursor; a long line slides sideways to keep the cursor in sight.
      // It starts where the line was slid to (the tap that opened it lands there); then it follows the cursor.
      let ox = ed.slid ? ed.ox || 0 : (e.hx || 0) * k;
      ed.slid = true;
      if (ed.caretRel != null) {
        const cr = ed.caretRel;
        if (cr - ox > mw - 6 * k) ox = cr - mw + 6 * k;
        if (cr - ox < 6 * k) ox = cr - 6 * k;
      }
      ox = clamp(ox, 0, Math.max(0, bx.w - mw + 8 * k));
      ed.ox = ox;
      if (ox > 0.01) e.hx = ox / k; else delete e.hx;          // done typing, it stays where it was left
      ed.draw(c, mx - ox, base, fs, bx);
      if (ed.tap) { ed.hit(ed.tap[0], ed.tap[1]); ed.tap = null; }
      const r = ed.drawCaret(c, INK);
      if (r) ed.caretRel = r.x - (mx - ox);
    } else if (e.s.trim()) {
      // Too long for its place: slid sideways as far as it was swiped, with a fade on the side there's more.
      const ox = rowSlide(row, e, k);
      bx.draw(c, mx - ox, base);
      const fw = 26 * k;
      for (const [on, x0, x1] of [[ox > 0.5, mx - 4 * k, mx - 4 * k + fw], [bx.w - ox > mw + 0.5, mx + mw + 4 * k, mx + mw + 4 * k - fw]]) {
        if (!on) continue;
        const gr = c.createLinearGradient(x0, 0, x1, 0);
        gr.addColorStop(0, '#fff'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        c.fillStyle = gr; c.fillRect(Math.min(x0, x1), top, fw, row.h);
      }
    } else uiText(c, can ? 'Tap to type' : '', mx, top + m / 2, 14 * k, FAINT);
    c.restore();
    // A note under it. A value works itself out: 2 + 3 underneath says = 5.
    if ((L.kind === 'value' || L.kind === 'define') && Number.isFinite(L.value) && e.s.trim())
      uiText(c, '= ' + M.fmt(L.value), lx + lw - (can ? 34 : 14) * k, top + row.m + (SUB / 2 - 4) * k, 15 * k, INK, 600, 'right');
    const note = L.kind === 'error' ? L.error : L.kind === 'ineq' ? 'Shading comes in a later version' : '';
    if (note && e.s.trim()) uiText(c, note, mx, top + row.m + (SUB / 2 - 4) * k, 12 * k, L.kind === 'error' ? '#c0392b' : MUTED);
    if (row.sl) {
      // The slider's track, with its ends (tap one to change it).
      const s = row.sl, val = Number.isFinite(L.value) ? L.value : 0, [lo, hi] = slRange(gim.wg.st, L.name, val), f = clamp((val - lo) / (hi - lo), 0, 1);
      for (const [r, t, al] of [[s.lo, M.fmt(lo), 'right'], [s.hi, M.fmt(hi), 'left']]) {
        if (can || (lg.only && !lg.ro)) { rr(c, r[0], r[1], r[2], r[3], 4 * k); c.fillStyle = '#f3f1f9'; c.fill(); }
        uiText(c, t, al === 'right' ? r[0] + r[2] - 4 * k : r[0] + 4 * k, r[1] + r[3] / 2, 12 * k, MUTED, 600, al);
      }
      rr(c, s.x0, s.ty - 2.5 * k, s.x1 - s.x0, 5 * k, 2.5 * k); c.fillStyle = '#e3e1ee'; c.fill();
      rr(c, s.x0, s.ty - 2.5 * k, (s.x1 - s.x0) * f, 5 * k, 2.5 * k); c.fillStyle = e.c; c.fill();
      c.beginPath(); c.arc(s.x0 + (s.x1 - s.x0) * f, s.ty, 9 * k, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill();
      c.lineWidth = 2.5 * k; c.strokeStyle = e.c; c.stroke();
    }
    if (row.tr) {
      const t = row.tr;
      for (const [r, s] of [[t.lo, t.a], [t.hi, t.b]]) {
        rr(c, r[0], r[1], r[2], r[3], 4 * k); c.fillStyle = can ? '#f3f1f9' : '#fff'; c.fill();
        uiText(c, s, r[0] + r[2] / 2, t.y, t.fs, INK, 600, 'center');
      }
      c.font = `${t.fs}px ${UI}`;
      uiText(c, t.mid, t.mx + 4 * k, t.y, t.fs, MUTED);
    }
    if (row.lc) {
      // Label ☐: tick it and the curve carries its equation.
      const [bx0, by0] = row.lc, b = 12 * k;
      rr(c, bx0, by0 + 2 * k, b, b, 2.5 * k);
      if (e.lab) { c.fillStyle = can ? NAVY : MUTED; c.fill(); c.lineWidth = 1.8 * k; c.strokeStyle = '#fff'; c.beginPath(); c.moveTo(bx0 + 2.5 * k, by0 + 8 * k); c.lineTo(bx0 + 5 * k, by0 + 10.5 * k); c.lineTo(bx0 + 9.5 * k, by0 + 5 * k); c.stroke(); }
      else { c.lineWidth = 1.3 * k; c.strokeStyle = can ? '#9b97b0' : FAINT; c.stroke(); }
      uiText(c, 'Label', bx0 + b + 6 * k, by0 + 2 * k + b / 2, 12 * k, can ? MUTED : FAINT, 600);
    }
    if (can) uiText(c, '×', lx + lw - 20 * k, top + row.m / 2, 20 * k, '#a3a0b5', 400, 'center');
  }
  // What a tap on the list means: { r, i }. r: del | dot | row | tlo | thi | slider | slo | shi | labchk | fcaret |
  // fdot | fname | flock | add | addf | list. Where nothing may be changed, only slider (or list).
  // How far a line too long for its place is slid sideways now, in board units (never past its end).
  const rowSlide = (row, e, k) => clamp((e.hx || 0) * k, 0, Math.max(0, row.bx.w - row.mw + 8 * k));
  // A sideways swipe (or shift + wheel) of dx board units over the list at (x, y): a line too long for its place
  // slides, the same for teacher and student. null: not over such a line. Otherwise whether it moved (may: may this
  // person slide it; if not, the swipe is still used up).
  function slideRow(gim, lg, x, y, dx, may) {
    if (!lg) return null;
    const [lx, ly, lw, lh] = lg.rect;
    if (x < lx || x > lx + lw || y < ly || y > ly + lh) return null;
    const row = lg.rows.find(r => !r.fd && y >= r.y && y < r.y + r.m);
    if (!row || (lg.edit && lg.edit.i === row.i) || row.bx.w - row.mw + 8 * lg.k <= 0.5) return null;
    const e = gim.wg.st.ex[row.i];
    if (!may || !e) return false;
    const was = rowSlide(row, e, lg.k), n = clamp(was + dx, 0, row.bx.w - row.mw + 8 * lg.k);
    if (Math.abs(n - was) < 0.01) return false;
    if (n > 0.01) e.hx = n / lg.k; else delete e.hx;
    return true;
  }
  function hitList(lg, x, y) {
    const k = lg.k, [lx, ly, lw, lh] = lg.rect;
    if (x < lx || x > lx + lw || y < ly || y > ly + lh) return null;
    for (const row of lg.rows) {
      if (y < row.y || y > row.y + row.h) continue;
      if (row.sl && Math.abs(y - row.sl.ty) < 15 * k && x >= row.sl.x0 - 12 * k && x <= row.sl.x1 + 12 * k) return { r: 'slider', i: row.i };
      if (row.fd && !lg.ro && x > lx + lw - 64 * k && x <= lx + lw - 38 * k) return { r: 'flock', i: row.i };
      // The slider window: the sliders move; only the teacher changes their ends.
      if (lg.only) return row.sl && !lg.ro && inR(x, y, row.sl.lo, 2 * k) ? { r: 'slo', i: row.i } : row.sl && !lg.ro && inR(x, y, row.sl.hi, 2 * k) ? { r: 'shi', i: row.i } : { r: 'list' };
      if (!lg.can || row.ro) return { r: 'list' };
      const x0 = lx + row.ind;
      if (row.fd) {
        if (x > lx + lw - 38 * k) return { r: 'del', i: row.i };
        if (x < x0 + 24 * k) return { r: 'fcaret', i: row.i };
        if (x < x0 + 48 * k) return { r: 'fdot', i: row.i };
        return { r: 'fname', i: row.i };
      }
      if (row.sl && inR(x, y, row.sl.lo, 2 * k)) return { r: 'slo', i: row.i };
      if (row.sl && inR(x, y, row.sl.hi, 2 * k)) return { r: 'shi', i: row.i };
      if (x > lx + lw - 38 * k && y < row.y + row.m) return { r: 'del', i: row.i };
      if (x < x0 + 40 * k && y < row.y + row.m && !lg.calc) return { r: 'dot', i: row.i };
      if (row.tr && inR(x, y, row.tr.lo, 3 * k)) return { r: 'tlo', i: row.i };
      if (row.tr && inR(x, y, row.tr.hi, 3 * k)) return { r: 'thi', i: row.i };
      if (row.lc && inR(x, y, row.lc, 4 * k)) return { r: 'labchk', i: row.i };
      return { r: 'row', i: row.i };
    }
    if (lg.add && inR(x, y, lg.add)) return { r: x > lg.add[0] + lg.add[2] - 120 * (lg.u || k) ? 'addf' : 'add' };
    return { r: 'list' };
  }
  // Where the line being typed sits (for the typing box over it).
  function listEditRect(lg, i) {
    const k = lg.k, row = lg.rows.find(r => r.i === i);
    if (!row || row.fd) return null;
    return { x: lg.rect[0] + row.ind + 40 * k, y: row.y + 4 * k, w: lg.rect[2] - row.ind - 70 * k - (row.lc ? (LCW + 6) * k : 0), h: row.m - 8 * k, fs: 16 * k, clip: lg.rect };
  }
  // Where a number to type sits: a slider's ends (lo, hi), t's range (tlo, thi), or a folder's name (fname).
  function listBoxRect(lg, i, which) {
    const k = lg.k, row = lg.rows.find(r => r.i === i);
    if (!row) return null;
    let r = null;
    if (which === 'fname' && row.fd) return { x: lg.rect[0] + row.ind + 48 * k, y: row.y + 6 * k, w: Math.max(80 * k, lg.rect[2] - row.ind - 116 * k), h: row.h - 12 * k, fs: 15 * k, clip: lg.rect };
    if ((which === 'lo' || which === 'hi') && row.sl) r = which === 'lo' ? row.sl.lo : row.sl.hi;
    if ((which === 'tlo' || which === 'thi') && row.tr) r = which === 'tlo' ? row.tr.lo : row.tr.hi;
    return r ? { x: r[0], y: r[1], w: Math.max(r[2], (which === 'tlo' || which === 'thi' ? 96 : 44) * k), h: r[3], fs: 12 * k, clip: lg.rect } : null;
  }
  // Scroll so line i shows whole. Returns the new scroll.
  function listReveal(lg, i) {
    const row = lg.rows.find(q => q.i === i), k = lg.k;
    let s = lg.scroll;
    if (!row) return s;
    const top = lg.rect[1], bot = lg.rect[1] + lg.rect[3];
    if (row.y < top) s -= (top - row.y) / k;
    else if (row.y + row.h > bot) s += (row.y + row.h - bot) / k;
    return Math.max(0, s);
  }
  const listMax = lg => Math.max(0, (lg.total - lg.rect[3]) / lg.k);
  const draws = L => ['y', 'x', 'implicit', 'point', 'param'].includes(L.kind) || (L.kind === 'fn' && L.plot);
  // A slider's track: how far along a point is (0 to 1).
  function listSlFrac(lg, i, x) {
    const row = lg.rows.find(r => r.i === i);
    return row && row.sl ? (x - row.sl.x0) / (row.sl.x1 - row.sl.x0) : 0;
  }
  // A line (or a folder, with all that's in it) being dragged up or down the list: where it would land.
  // Returns { ahead (the id it goes in front of; null for the end), into (a folder's id, or null), y, ind }, or null
  // where it can't go (into itself, too deep, or into a locked folder for the student). Further right, deeper in.
  function dropAt(lg, gim, i, x, y) {
    const st = gim.wg.st, me = st.ex[i], k = lg.k, lx = lg.rect[0];
    if (!me) return null;
    const W = walk(st), end = blockEnd(st, i, W), mine = j => j >= i && j < end;
    const R = lg.rows.filter(r => !mine(r.i));
    let g = R.length;
    for (let j = 0; j < R.length; j++) if (y < R[j].y + R[j].h / 2) { g = j; break; }
    const pe = g > 0 ? R[g - 1] : null, ne = g < R.length ? R[g] : null;
    const pf = pe && pe.fd && !st.ex[pe.i].cl ? st.ex[pe.i] : null;    // an open folder just above: it goes in
    const chain = pe ? [...W[pe.i].up, ...(pf ? [pf.id] : [])] : [];
    const maxD = chain.length, minD = Math.min(maxD, ne ? ne.d : 0);
    let d = pf ? maxD : clamp(Math.floor((x - lx - 12 * k) / (IND * k)), minD, maxD);
    if (me.fd) {
      // A folder and the folders in it, three deep at most.
      let sub = 1;
      for (let j = i + 1; j < end; j++) if (st.ex[j].fd) sub = Math.max(sub, W[j].d - W[i].d + 1);
      d = Math.min(d, MAXD - sub);
      if (d < minD) return null;
    }
    const into = d ? chain[d - 1] : null;
    if (lg.ro && chain.slice(0, d).some(id => { const f = st.ex.find(q => q.id === id); return f && f.lk; })) return null;
    const yy = ne ? ne.y : R.length ? R[R.length - 1].y + R[R.length - 1].h : lg.rect[1];
    return { ahead: ne ? st.ex[ne.i].id : null, into, y: yy, ind: d * IND * k };
  }
  function moveTo(st, i, drop) {
    const me = st.ex[i];
    if (!me || !drop) return;
    const W = walk(st), items = st.ex.slice(i, blockEnd(st, i, W));
    if (drop.into && items.some(q => q.id === drop.into)) return;
    if (drop.into) me.in = drop.into; else delete me.in;
    const rest = st.ex.filter(q => !items.includes(q));
    let at = drop.ahead ? rest.findIndex(q => q.id === drop.ahead) : -1;
    if (at < 0) at = rest.length;
    rest.splice(at, 0, ...items);
    st.ex = rest;
    tidy(st);
  }

  // ---------- where everything is on the graph (board units) ----------
  // The graph's own rectangle is the top bar and the grid. The list, when it's under the grid, hangs below that,
  // as long as it needs to be.
  function geom(im, edit, o = {}) {
    // u: the size of the graph's own controls (its title, buttons, the list's header), which the teacher can change.
    const k = im.wg.k, st = im.wg.st, u = k * ES(st);
    const w = im.w, h = im.h, tb = Math.min(TB * u, h * 0.4);
    const g = { k, u, top: [im.x, im.y, w, tb], graph: [im.x, im.y + tb, w, h - tb] };
    MC.font = `700 ${15 * u}px ${UI}`;
    g.title = [im.x + 6 * u, im.y + 6 * u, clamp(MC.measureText(NAME(st)).width + 18 * u, 120 * u, Math.max(120 * u, w - 200 * u)), tb - 12 * u];
    if (st.calc) {
      // A calculator: the top bar, and the list filling the rest (scrolling inside it).
      const top = im.y + tb, hh = Math.max(0, h - tb), ed = edit && edit.where === 'dock' ? edit : null, can = canOf(im, o);
      let lg = listGeom(im, [im.x, top, w, 1e9], k, st.sc || 0, ed, can, !o.host);
      const max = Math.max(0, (lg.total - hh) / k);
      if ((st.sc || 0) > max) lg = listGeom(im, [im.x, top, w, 1e9], k, max, ed, can, !o.host);
      lg.rect[3] = hh;
      g.calc = true; g.graph = [im.x, top, 0, 0]; g.list = lg; g.dock = [im.x, top, w, hh]; g.dkb = [];
      return g;
    }
    if (locOf(im) === 'dock') {
      const top = im.y + h + DH * u, ed = edit && edit.where === 'dock' ? edit : null, can = canOf(im, o);
      let lg = null, vis = 0;
      if (st.dk) {
        lg = listGeom(im, [im.x, top, w, 1e9], k, st.sc || 0, ed, can, !o.host);
        vis = st.dh != null ? Math.min(st.dh * k, lg.total) : lg.total;
        const max = Math.max(0, (lg.total - vis) / k);
        if ((st.sc || 0) > max) lg = listGeom(im, [im.x, top, w, 1e9], k, max, ed, can, !o.host);
        lg.rect[3] = vis;
        // Its bottom edge (the teacher's): drag it to make the list taller or shorter.
        if (o.host) g.grip = [im.x, top + vis - 7 * k, w, 14 * k];
      }
      g.dock = [im.x, im.y + h, w, DH * u + vis];
      g.list = lg;
      // Its buttons (the teacher's), from the right.
      g.dkb = [];
      if (o.host) {
        const n = st.ex.filter(e => !e.fd && e.s.trim()).length;
        MC.font = `700 ${13 * u}px ${UI}`;
        const x0 = im.x + 14 * u + MC.measureText(`Equations${n ? ` (${n})` : ''}`).width + 10 * u;
        g.dkb = barButtons([['dkpanel', 'To panel'], ['dkapart', 'Own window'], ['dkfold', st.dk ? 'Hide' : 'Show']], im.x + w - 8 * u, x0, g.dock[1] + 5 * u, DH * u - 10 * u, u);
      }
    }
    // Zoom buttons in the grid's top right.
    // Zoom buttons: as big as the controls, but never longer than the grid is tall.
    const zu = g.zu = Math.max(k * 0.5, Math.min(u, g.graph[3] / 122));
    const bs = 30 * zu, bx = g.graph[0] + g.graph[2] - bs - 10 * zu, by = g.graph[1] + 10 * zu;
    g.zin = [bx, by, bs, bs]; g.zout = [bx, by + bs + 6 * zu, bs, bs]; g.home = [bx, by + 2 * (bs + 6 * zu), bs, bs];
    return g;
  }
  const inR = (x, y, r, pad = 0) => !!r && x >= r[0] - pad && x <= r[0] + r[2] + pad && y >= r[1] - pad && y <= r[1] + r[3] + pad;
  // Everything the graph covers on the board: its rectangle, the list under it, and its labels. [x0, y0, x1, y1]
  function extent(im, o) {
    let x0 = im.x, y0 = im.y, x1 = im.x + im.w, y1 = im.y + im.h;
    if (im.wg.type === 'graph') {
      const g = geom(im, null, o);
      if (g.dock) y1 = Math.max(y1, g.dock[1] + g.dock[3]);
      for (const b of rt(im).lbx) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
    }
    return [x0, y0, x1, y1];
  }
  // Is a board point on the graph somewhere (its rectangle, the list under it, a label)?
  function covers(im, x, y, edit, o) {
    if (x >= im.x && x <= im.x + im.w && y >= im.y && y <= im.y + im.h) return true;
    if (im.wg.type !== 'graph') return false;
    if (rt(im).lbx.some(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)) return true;
    const g = geom(im, edit, o);
    return !!g.dock && inR(x, y, g.dock);
  }

  // Board point <-> graph number.
  const gx2m = (g, v, bx) => v.cx + (bx - (g.graph[0] + g.graph[2] / 2)) / v.sx;
  const gy2m = (g, v, by) => v.cy - (by - (g.graph[1] + g.graph[3] / 2)) / v.sy;
  const mx2g = (g, v, mx) => g.graph[0] + g.graph[2] / 2 + (mx - v.cx) * v.sx;
  const my2g = (g, v, my) => g.graph[1] + g.graph[3] / 2 - (my - v.cy) * v.sy;
  // What the grid shows, in graph numbers.
  function viewOf(g, v) {
    const xmin = gx2m(g, v, g.graph[0]), xmax = gx2m(g, v, g.graph[0] + g.graph[2]);
    const ymax = gy2m(g, v, g.graph[1]), ymin = gy2m(g, v, g.graph[1] + g.graph[3]);
    return { xmin, xmax, ymin, ymax, xr: xmax - xmin, yr: ymax - ymin };
  }
  // How graph numbers land on the board: x = ox + mx * Lx, y = oy + my * Ly (for writing on the grid).
  function frame(im, edit, o) {
    const g = geom(im, edit, o), v = im.wg.st.v;
    return { ox: g.graph[0] + g.graph[2] / 2 - v.cx * v.sx, oy: g.graph[1] + g.graph[3] / 2 + v.cy * v.sy, Lx: v.sx, Ly: -v.sy, clip: g.graph.slice() };
  }

  // ---------- sliders ----------
  function slRange(st, name, val) {
    const r = st.sl[name];
    if (r) return [Math.min(r[0], val), Math.max(r[1], val)];
    const m = Math.max(10, Math.ceil(Math.abs(val) / 10) * 10);
    return [-m, m];
  }
  // A value for a spot on the track, rounded to a step that suits the range (−10 to 10: tenths).
  function slValue(lo, hi, f) {
    const v = lo + clamp(f, 0, 1) * (hi - lo), step = Math.pow(10, Math.floor(Math.log10((hi - lo) / 100)));
    return Math.round(v / step) * step;
  }
  const numText = v => M.fmt(v, 6).replace('−', '-');

  // ---------- grid steps ----------
  function niceStep(px, target) {
    const raw = target / px, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
    const n = m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10;
    return { step: n * p, minor: n === 2 ? 4 : 5 };
  }
  // A step typed in the settings (pi/2, 0.5, 2π...), or the automatic one when it's blank, can't be read, or would
  // draw far too many lines. { step, minor, pi (count in π) }
  const stepCache = new Map();
  function stepFor(t, px, k, span) {
    if (t) {
      let v = stepCache.get(t);
      if (v === undefined) {
        const L = M.analyze([t]).lines[0];
        v = L && L.kind === 'value' && Number.isFinite(L.value) && L.value > 0 ? L.value : null;
        stepCache.set(t, v);
      }
      if (v && span / v <= 2000) { const pi = /π|pi/i.test(t); return { step: v, minor: pi ? 4 : 5, pi }; }
    }
    return niceStep(px, 90 * k);
  }
  // A number as a part of π: π/2, 3π/4, −2π (a plain number when it isn't one).
  function piLabel(v) {
    const f = v / Math.PI;
    for (let d = 1; d <= 12; d++) {
      const n = Math.round(f * d);
      if (Math.abs(f * d - n) > 1e-6) continue;
      if (n === 0) return '0';
      let a = Math.abs(n), b = d, x = a, y = b;
      while (y) [x, y] = [y, x % y];
      a /= x; b /= x;
      return (n < 0 ? '−' : '') + (a === 1 ? '' : a) + 'π' + (b === 1 ? '' : '/' + b);
    }
    return M.fmt(v, 4);
  }
  function label(v, step) {
    if (Math.abs(v) < step * 1e-6) return '0';
    const a = Math.abs(v);
    if (a >= 1e6 || a < 1e-5) return v.toExponential(1).replace('-', '−').replace('e+', 'e');
    const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    return String(+v.toFixed(d)).replace('-', '−');      // 2, not 2.0, among 1.6 and 2.4
  }

  // ---------- curves ----------
  // Sampled in graph numbers, again only when the lines, the view or the size change.
  // The ends of a piecewise function's pieces: at each place it goes from one piece to the next, a filled dot where
  // the point itself belongs to a piece, an open one where a piece stops short of it; none where they simply join.
  // cuts: [a before, a after, the piece before]; at(a): the value there (pwMark() then says which piece). Returns
  // [[a, value, open]].
  function pieceEnds(cuts, at, eps, tol) {
    const out = [], fin = Number.isFinite, pick = a => { const v = at(a); return [v, M.pwMark()]; };
    for (const [b0, b1, p0] of cuts) {
      let lo = b0, hi = b1;
      for (let q = 0; q < 60 && hi - lo > eps * 1e-3; q++) { const m = (lo + hi) / 2; if (pick(m)[1] === p0) lo = m; else hi = m; }
      // The boundary: the simplest number between lo and hi (x < 3 ends at 3, not 2.9999999).
      let c = hi;
      for (let d = 0; d <= 12; d++) { const f = 10 ** d, q = Math.ceil(lo * f) / f; if (q <= hi) { c = q; break; } }
      const [yc, pc] = pick(c), [yl, pl] = pick(c - eps), [yr, pr] = pick(c + eps);
      const inL = fin(yc) && pc === pl, inR = fin(yc) && pc === pr, near = (u, w) => fin(u) && fin(w) && Math.abs(u - w) < tol;
      if ((inL || inR) && near(yl, yr)) continue;                      // the pieces meet: no dots
      if (inL || inR) {
        out.push([c, yc, false]);
        const other = inL ? yr : yl;
        if (fin(other) && !near(other, yc)) out.push([c, other, true]);
      } else {
        if (fin(yl)) out.push([c, yl, true]);
        if (fin(yr) && !near(yr, yl)) out.push([c, yr, true]);
      }
    }
    return out;
  }
  function curves(im, g, z) {
    const r = rt(im), st = im.wg.st, v = st.v, an = r.an, W = walk(st);
    const key = JSON.stringify([r.key, v, Math.round(g.graph[2]), Math.round(g.graph[3]), Math.round(Math.log2(z) * 2), st.ex.map((e, i) => (hiddenAt(st, i, W) ? 1 : 0) + (e.tr ? e.tr.join() : '') + e.c)]);   // a line's color too: it can change
    const hit = r.cc.get(key);
    if (hit) return hit;
    const out = { key, list: [] };
    const { xmin, xmax, ymin, ymax, xr, yr } = viewOf(g, v), scope = an.scope;
    const nx = clamp(Math.round(g.graph[2] * z * 1.5), 200, 2400), ny = clamp(Math.round(g.graph[3] * z * 1.5), 200, 2400);
    out.nx = nx; out.ny = ny;
    const s = Object.create(scope);
    const lim = 50 * Math.max(xr, yr);
    an.lines.forEach((L, i) => {
      const e = st.ex[i];
      if (!e || hiddenAt(st, i, W)) return;
      const fn = L.kind === 'y' || (L.kind === 'fn' && L.plot) ? L.f : L.kind === 'x' ? L.f : null;
      if (fn) {
        const alongY = L.kind === 'x';
        const a0 = alongY ? ymin : xmin, a1 = alongY ? ymax : xmax, n = alongY ? ny : nx, span = alongY ? xr : yr;
        const segs = [];
        let cur = null, pa = NaN, pv = NaN, pp = 0;
        const at = a => { if (alongY) s.y = a; else s.x = a; M.pwMark(); try { return fn(s); } catch { return NaN; } };
        const cuts = [];                    // where a piecewise function goes from one piece to the next: [a before, a after]
        for (let j = 0; j <= n; j++) {
          const a = a0 + (a1 - a0) * j / n, val = at(a), pc = M.pwMark();
          const ok = Number.isFinite(val);
          if (j && pc !== pp && cuts.length < 40) cuts.push([pa, a, pp]);
          if (ok && cur && pc !== pp) { segs.push(cur); cur = null; }     // a piecewise function: the next piece
          if (ok && cur && Number.isFinite(pv) && Math.abs(val - pv) > span * 0.5) {
            // A big jump: a break (tan at 90°) unless the middle lies between.
            const mid = at((a + pa) / 2);
            if (!(Number.isFinite(mid) && mid >= Math.min(val, pv) - span * 0.01 && mid <= Math.max(val, pv) + span * 0.01)) { segs.push(cur); cur = null; }
          }
          if (ok) {
            const c = clamp(val, -lim + (alongY ? (xmin + xmax) / 2 : (ymin + ymax) / 2), lim + (alongY ? (xmin + xmax) / 2 : (ymin + ymax) / 2));
            if (!cur) cur = [];
            if (alongY) cur.push(c, a); else cur.push(a, c);
          } else if (cur) { segs.push(cur); cur = null; }
          pa = a; pv = val; pp = pc;
        }
        if (cur) segs.push(cur);
        const ends = pieceEnds(cuts, at, (a1 - a0) * 1e-9, span * 1e-6);
        delete s.x; delete s.y;
        out.list.push({ i, kind: L.kind === 'fn' ? 'y' : L.kind, c: e.c, segs, ends: ends.map(([a, val, open]) => (alongY ? [val, a, open] : [a, val, open])) });
      } else if (L.kind === 'param') {
        // (f(t), g(t)) for t from lo to hi.
        const [t0, t1] = trVals(im, i), n = 1200, segs = [];
        if (!Number.isFinite(t0) || !Number.isFinite(t1)) return;
        let cur = null, px = NaN, py = NaN;
        for (let j = 0; j <= n; j++) {
          s.t = t0 + (t1 - t0) * j / n;
          let X, Y;
          try { X = L.px(s); Y = L.py(s); } catch { X = NaN; }
          const ok = Number.isFinite(X) && Number.isFinite(Y);
          if (ok && cur && (Math.abs(X - px) > xr * 0.5 || Math.abs(Y - py) > yr * 0.5)) { segs.push(cur); cur = null; }
          if (ok) { if (!cur) cur = []; cur.push(clamp(X, xmin - lim, xmax + lim), clamp(Y, ymin - lim, ymax + lim)); }
          else if (cur) { segs.push(cur); cur = null; }
          px = X; py = Y;
        }
        if (cur) segs.push(cur);
        delete s.t;
        out.list.push({ i, kind: 'param', c: e.c, segs });
      } else if (L.kind === 'implicit') {
        const cols = clamp(Math.round(g.graph[2] * z / 5), 40, 220), rows = clamp(Math.round(g.graph[3] * z / 5), 30, 180);
        const F = new Float64Array((cols + 1) * (rows + 1));
        for (let j = 0; j <= rows; j++) for (let q = 0; q <= cols; q++) {
          s.x = xmin + xr * q / cols; s.y = ymax - yr * j / rows;
          let f; try { f = L.F(s); } catch { f = NaN; }
          F[j * (cols + 1) + q] = f;
        }
        const segs = [], dx = xr / cols, dy = yr / rows;
        const lerp = (a, b) => (Math.abs(a - b) < 1e-300 ? 0.5 : a / (a - b));
        for (let j = 0; j < rows; j++) for (let q = 0; q < cols; q++) {
          const i0 = j * (cols + 1) + q, a = F[i0], b = F[i0 + 1], c = F[i0 + cols + 2], d = F[i0 + cols + 1];
          if (![a, b, c, d].every(Number.isFinite)) continue;
          const x0 = xmin + q * dx, y0 = ymax - j * dy, pts = [];
          if ((a > 0) !== (b > 0)) pts.push(x0 + lerp(a, b) * dx, y0);
          if ((b > 0) !== (c > 0)) pts.push(x0 + dx, y0 - lerp(b, c) * dy);
          if ((d > 0) !== (c > 0)) pts.push(x0 + lerp(d, c) * dx, y0 - dy);
          if ((a > 0) !== (d > 0)) pts.push(x0, y0 - lerp(a, d) * dy);
          if (pts.length === 4) segs.push(pts.slice(0, 4));
          else if (pts.length === 8) { segs.push(pts.slice(0, 4)); segs.push(pts.slice(4, 8)); }
        }
        delete s.x; delete s.y;
        out.list.push({ i, kind: 'implicit', c: e.c, segs, thin: true });
      } else if (L.kind === 'point') {
        let px = NaN, py = NaN;
        try { px = L.px(s); py = L.py(s); } catch { /* not a point */ }
        if (Number.isFinite(px) && Number.isFinite(py)) out.list.push({ i, kind: 'point', c: e.c, pt: [px, py] });
      }
    });
    if (r.cc.size > 4) r.cc.delete(r.cc.keys().next().value);   // the board, the mini map, page pictures
    r.cc.set(key, out);
    return out;
  }

  // ---------- points of interest: highest and lowest points, where a curve meets the axes and other curves ----------
  // Worked out for what the grid shows, again only when the curves change. Each: { x, y, a (its line's id), b (the
  // other line's, where two meet) }.
  function bisect(F, a, b) {
    let fa = F(a);
    if (!Number.isFinite(fa)) return null;
    for (let q = 0; q < 70; q++) {
      const m = (a + b) / 2, fm = F(m);
      if (!Number.isFinite(fm)) return null;
      if ((fm < 0) === (fa < 0)) { a = m; fa = fm; } else b = m;
    }
    return (a + b) / 2;
  }
  function golden(F, a, b, max) {
    const R = (Math.sqrt(5) - 1) / 2, f = x => { const v = F(x); return Number.isFinite(v) ? (max ? -v : v) : Infinity; };
    let c = b - R * (b - a), d = a + R * (b - a), fc = f(c), fd = f(d);
    for (let q = 0; q < 80; q++) {
      if (fc < fd) { b = d; d = c; fd = fc; c = b - R * (b - a); fc = f(c); } else { a = c; c = d; fc = fd; d = a + R * (b - a); fd = f(d); }
    }
    return (a + b) / 2;
  }
  function pois(im, g, z) {
    const r = rt(im), cs = curves(im, g, z);
    if (r.pk === cs.key) return r.pl;
    const st = im.wg.st, an = r.an, s = Object.create(an.scope), V = viewOf(g, st.v), out = [];
    const { xmin, xmax, ymin, ymax, xr, yr } = V;
    const add = p => {
      if (!(p.x >= xmin && p.x <= xmax && p.y >= ymin && p.y <= ymax) || out.length > 400) return;
      if (Math.abs(p.x) < xr * 1e-9) p.x = 0;
      if (Math.abs(p.y) < yr * 1e-9) p.y = 0;
      for (const q of out) if (q.a === p.a && q.b === p.b && Math.abs(q.x - p.x) < xr * 1e-5 && Math.abs(q.y - p.y) < yr * 1e-5) return;
      out.push(p);
    };
    const idOf = i => st.ex[i].id;
    const fnOf = (cv, axis) => {
      const f = an.lines[cv.i].f;
      return a => { if (axis) s.y = a; else s.x = a; try { return f(s); } catch { return NaN; } };
    };
    const C = cs.list.filter(cv => !cv.pt && cv.segs.length);
    for (const cv of C) {
      const id = idOf(cv.i);
      if (cv.kind === 'y' || cv.kind === 'x') {
        // A function: where it's 0, its turning points, and where it meets the other axis.
        const along = cv.kind === 'x', F = fnOf(cv, along), span = along ? xr : yr;
        const P = (a, val) => (along ? { x: val, y: a } : { x: a, y: val });
        let n = 0;
        for (const sg of cv.segs) {
          const A = [], Vv = [];
          for (let j = 0; j + 1 < sg.length; j += 2) { A.push(along ? sg[j + 1] : sg[j]); Vv.push(along ? sg[j] : sg[j + 1]); }
          for (let j = 0; j < A.length && n < 60; j++) {
            if (j + 1 < A.length) {
              if (Vv[j] === 0) { if (Vv[j + 1] !== 0 && (j === 0 || Vv[j - 1] !== 0)) { add({ ...P(A[j], 0), a: id }); n++; } }
              else if (Vv[j + 1] !== 0 && (Vv[j] < 0) !== (Vv[j + 1] < 0)) {
                const x0 = bisect(F, A[j], A[j + 1]);
                if (x0 != null && Math.abs(F(x0)) < span * 1e-6) { add({ ...P(x0, 0), a: id }); n++; }
              }
            }
            if (j > 0 && j + 1 < A.length) {
              const up = Vv[j] > Vv[j - 1] && Vv[j] >= Vv[j + 1], dn = Vv[j] < Vv[j - 1] && Vv[j] <= Vv[j + 1];
              if (up || dn) {
                const am = golden(F, A[j - 1], A[j + 1], up), fv = F(am);
                if (Number.isFinite(fv)) { add({ ...P(am, fv), a: id }); n++; if (Math.abs(fv) < span * 1e-7) add({ ...P(am, 0), a: id }); }
              }
            }
          }
        }
        const f0 = F(0);
        if (Number.isFinite(f0)) add({ ...P(0, f0), a: id });
        delete s.x; delete s.y;
      } else {
        // Drawn with t, or an equation like a circle's: where its line crosses the axes.
        for (const sg of cv.segs) for (let j = 0; j + 3 < sg.length; j += 2) {
          const x0 = sg[j], y0 = sg[j + 1], x1 = sg[j + 2], y1 = sg[j + 3];
          if ((y0 < 0) !== (y1 < 0)) { const t = y0 / (y0 - y1); add({ x: x0 + t * (x1 - x0), y: 0, a: id }); }
          if ((x0 < 0) !== (x1 < 0)) { const t = x0 / (x0 - x1); add({ x: 0, y: y0 + t * (y1 - y0), a: id }); }
        }
      }
    }
    // Where two curves meet.
    if (C.length <= 10) {
      for (let p = 0; p < C.length; p++) for (let q = p + 1; q < C.length; q++) {
        const A = C[p], B = C[q], a = idOf(A.i), b = idOf(B.i);
        if ((A.kind === 'y' || A.kind === 'x') && A.kind === B.kind) {
          const along = A.kind === 'x', FA = fnOf(A, along), FB = fnOf(B, along), span = along ? xr : yr;
          const a0 = along ? ymin : xmin, a1 = along ? ymax : xmax, n = 800, D = t => FA(t) - FB(t);
          let pa = a0, pA = FA(pa), pB = FB(pa), cnt = 0;
          for (let j = 1; j <= n && cnt < 30; j++) {
            const t = a0 + (a1 - a0) * j / n, tA = FA(t), tB = FB(t);
            if ([pA, pB, tA, tB].every(Number.isFinite) && Math.abs(tA - pA) < span * 0.5 && Math.abs(tB - pB) < span * 0.5) {
              const d0 = pA - pB, d1 = tA - tB;
              if (d0 === 0 || (d0 < 0) !== (d1 < 0)) {
                const m = d0 === 0 ? pa : bisect(D, pa, t);
                if (m != null && Math.abs(D(m)) < span * 1e-6) { const v = FA(m); add({ ...(along ? { x: v, y: m } : { x: m, y: v }), a, b }); cnt++; }
              }
            }
            pa = t; pA = tA; pB = tB;
          }
          delete s.x; delete s.y;
        } else crossLines(A, B, V, (x, y) => add({ x, y, a, b }));
      }
    }
    r.pk = cs.key; r.pl = out;
    return out;
  }
  // Where two drawn lines cross (in graph numbers), found piece by piece.
  function crossLines(A, B, V, put) {
    const N = 48, cw = V.xr / N, ch = V.yr / N, cells = new Map();
    const cell = (x, y) => [clamp(Math.floor((x - V.xmin) / cw), 0, N - 1), clamp(Math.floor((y - V.ymin) / ch), 0, N - 1)];
    const each = (cv, fn) => { for (const sg of cv.segs) for (let j = 0; j + 3 < sg.length; j += 2) fn(sg[j], sg[j + 1], sg[j + 2], sg[j + 3]); };
    each(B, (x0, y0, x1, y1) => {
      const [c0, r0] = cell(Math.min(x0, x1), Math.min(y0, y1)), [c1, r1] = cell(Math.max(x0, x1), Math.max(y0, y1));
      if ((c1 - c0) * (r1 - r0) > 64) return;
      for (let c = c0; c <= c1; c++) for (let q = r0; q <= r1; q++) { const k = c * N + q; let l = cells.get(k); if (!l) cells.set(k, l = []); l.push([x0, y0, x1, y1]); }
    });
    let n = 0;
    each(A, (x0, y0, x1, y1) => {
      if (n > 40) return;
      const [c0, r0] = cell(Math.min(x0, x1), Math.min(y0, y1)), [c1, r1] = cell(Math.max(x0, x1), Math.max(y0, y1));
      if ((c1 - c0) * (r1 - r0) > 64) return;
      const seen = new Set();
      for (let c = c0; c <= c1; c++) for (let q = r0; q <= r1; q++) for (const s of cells.get(c * N + q) || []) {
        if (seen.has(s)) continue;
        seen.add(s);
        const [u0, v0, u1, v1] = s, dx = x1 - x0, dy = y1 - y0, ex = u1 - u0, ey = v1 - v0, den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-300) continue;
        const t = ((u0 - x0) * ey - (v0 - y0) * ex) / den, w = ((u0 - x0) * dy - (v0 - y0) * dx) / den;
        if (t >= 0 && t <= 1 && w >= 0 && w <= 1) { put(x0 + t * dx, y0 + t * dy); n++; }
      }
    });
  }
  // The points kept showing that still match a point of interest (a pin whose curve moved shows no more).
  function pinned(im, g, z, P) {
    const st = im.wg.st, V = viewOf(g, st.v), tx = V.xr / 300, ty = V.yr / 300, out = [];
    for (const pin of st.pins || []) {
      let best = null;
      for (const p of P) if (p.a === pin.a && (p.b || null) === (pin.b || null) && Math.abs(p.x - pin.x) < tx && Math.abs(p.y - pin.y) < ty) { best = p; break; }
      if (best) out.push({ pin, p: best });
    }
    return out;
  }
  function poiText(p, V) {
    const f = (v, span) => M.fmt(Math.abs(v) < span * 1e-9 ? 0 : v, 4);
    return `(${f(p.x, V.xr)}, ${f(p.y, V.yr)})`;
  }
  // The dots: the pointed-at curve's points (gray rings), the one under the pointer, and those kept showing.
  function drawPois(c, im, g, z) {
    const r = rt(im), st = im.wg.st, v = st.v, k = g.k, V = viewOf(g, v), P = pois(im, g, z), dots = [];
    const pins = pinned(im, g, z, P), pset = new Set(pins.map(q => q.p));
    for (const q of pins) dots.push({ p: q.p, pin: true });
    if (r.focus) for (const p of P) if ((p.a === r.focus || p.b === r.focus) && !pset.has(p)) dots.push({ p, pin: false });
    r.dots = [];
    for (const d of dots) {
      const X = mx2g(g, v, d.p.x), Y = my2g(g, v, d.p.y), hot = r.hot && r.hot.a === d.p.a && r.hot.b === d.p.b && r.hot.x === d.p.x && r.hot.y === d.p.y;
      r.dots.push({ X, Y, p: d.p, pin: d.pin });
      c.beginPath(); c.arc(X, Y, (hot ? 6 : 5) * k, 0, Math.PI * 2);
      if (d.pin || hot) { c.fillStyle = GREY; c.fill(); }
      else { c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2 * k; c.strokeStyle = '#8f8ca3'; c.stroke(); }
      if (d.pin || hot) coordBox(c, g, k, X, Y, poiText(d.p, V), PFS(st) * k);
    }
  }
  // A point's coordinates in a small white box beside it (to its upper right, or wherever the graph has room).
  function coordBox(c, g, k, X, Y, t, fs) {
    c.font = `600 ${fs}px ${UI}`;
    const pad = fs * 0.46, tw = c.measureText(t).width + 2 * pad, th = fs * 1.7, gap = 7 * k + fs * 0.15;
    let bx = X + gap, by = Y - th - gap;
    if (bx + tw > g.graph[0] + g.graph[2] - 4 * k) bx = X - tw - gap;
    if (by < g.graph[1] + 4 * k) by = Y + gap;
    rr(c, bx, by, tw, th, fs * 0.38); c.fillStyle = 'rgba(255,255,255,0.95)'; c.fill();
    c.lineWidth = k; c.strokeStyle = '#cfcbe0'; c.stroke();
    uiText(c, t, bx + pad, by + th / 2, fs, GREY, 600);
  }
  // The curve nearest a board point (within a few screen points), or null: its line's id.
  function nearCurve(im, x, y, z) {
    const r = rt(im), g = r.g, cs = r.cs;
    if (!g || !cs || !inR(x, y, g.graph)) return null;
    const v = im.wg.st.v, lim = 10 / z;
    let best = lim * lim, id = null;
    for (const cv of cs.list) {
      if (cv.pt) continue;
      for (const sg of cv.segs) {
        let px = mx2g(g, v, sg[0]), py = my2g(g, v, sg[1]);
        for (let j = 2; j + 1 < sg.length; j += 2) {
          const qx = mx2g(g, v, sg[j]), qy = my2g(g, v, sg[j + 1]), dx = qx - px, dy = qy - py, L2 = dx * dx + dy * dy;
          const t = L2 ? clamp(((x - px) * dx + (y - py) * dy) / L2, 0, 1) : 0, ex = px + t * dx - x, ey = py + t * dy - y, d = ex * ex + ey * ey;
          if (d < best) { best = d; id = im.wg.st.ex[cv.i].id; }
          px = qx; py = qy;
        }
      }
    }
    return id;
  }
  // The pointer moved over the graph (or left it: x is NaN): which curve's points show, and which dot is under it.
  // Returns true when that changed.
  function hoverAt(im, x, y, z) {
    const r = rt(im), was = JSON.stringify([r.focus, r.hot]);
    r.hot = null;
    if (Number.isFinite(x)) {
      const dot = dotAt(im, x, y, z);
      // A point just clicked off stays off until the pointer leaves it.
      if (dot) { if (!(r.quiet && samePoi(r.quiet, dot.p))) { r.quiet = null; r.hot = dot.p; } }
      else { r.quiet = null; r.focus = nearCurve(im, x, y, z); }
    } else { r.focus = null; r.quiet = null; }
    return JSON.stringify([r.focus, r.hot]) !== was;
  }
  const samePoi = (p, q) => p.a === q.a && (p.b || null) === (q.b || null) && p.x === q.x && p.y === q.y;
  function focus(im, id) { const r = rt(im), was = r.focus; r.focus = id || null; return was !== r.focus; }
  function dotAt(im, x, y, z) {
    const r = rt(im), lim = Math.max(9 / z, 7 * im.wg.k);
    let best = null, bd = lim * lim;
    for (const d of r.dots) { const q = (d.X - x) ** 2 + (d.Y - y) ** 2; if (q <= bd) { bd = q; best = d; } }
    return best;
  }
  // A dot clicked: its coordinates stay showing (for both), or stop showing if they were.
  function togglePin(im, p) {
    const st = im.wg.st, r = rt(im), g = r.g;
    if (!g) return;
    const V = viewOf(g, st.v), tx = V.xr / 300, ty = V.yr / 300;
    st.pins = st.pins || [];
    const j = st.pins.findIndex(q => q.a === p.a && (q.b || null) === (p.b || null) && Math.abs(q.x - p.x) < tx && Math.abs(q.y - p.y) < ty);
    if (j >= 0) { st.pins.splice(j, 1); r.hot = null; r.quiet = p; }      // its coordinates go now, not when the pointer moves off
    else { const q = { a: p.a, x: p.x, y: p.y }; if (p.b) q.b = p.b; st.pins.push(q); if (st.pins.length > 40) st.pins.shift(); }
  }
  // A line's equation changed (or it went): its kept points go.
  function dropPins(st, id) { if (st.pins) st.pins = st.pins.filter(q => q.a !== id && q.b !== id); }
  // After a slider moves: kept points on the grid that no longer match a point of interest go.
  function prunePins(im) {
    const st = im.wg.st, r = rt(im);
    if (!st.pins || !st.pins.length || !r.g) return 0;
    const g = geom(im, null, {}), z = r.z || 1, V = viewOf(g, st.v), P = pois(im, g, z), ok = new Set(pinned(im, g, z, P).map(q => q.pin)), n = st.pins.length;
    st.pins = st.pins.filter(q => ok.has(q) || !(q.x >= V.xmin && q.x <= V.xmax && q.y >= V.ymin && q.y <= V.ymax));
    return n - st.pins.length;
  }

  // ---------- labels: each ticked curve's equation, with the sliders' numbers in it ----------
  function labelBox(im, i, k) {
    const r = rt(im), L = r.an.lines[i];
    let b = r.labs.get(i);
    const fz = LFS(im.wg.st);
    if (b && b.k === k && b.f === fz) return b.box;
    let box = null;
    if (L && L.node) {
      const skip = new Set(L.kind === 'fn' && r.an.fns.get(L.name) ? r.an.fns.get(L.name).params : []);
      try { box = M.layout(M.plug(L.node, r.an.scope, skip), MC, fz * k); } catch { box = null; }
    }
    r.labs.set(i, { k, f: fz, box });
    return box;
  }
  const LPAD = 7;
  const labelSize = (box, k) => [box.w + LPAD * 2 * k, box.a + box.d + LPAD * 2 * k];
  // Where a moved label may be: anywhere on the grid, or just outside it (LGAP points beyond its edge at most).
  function labelBounds(g, w, h) {
    const [gx, gy, gw, gh] = g.graph, m = LGAP * g.k;
    return [gx - w - m, gy - h - m, gx + gw + m, gy + gh + m];
  }
  // The curve's points on the board that show on the grid.
  function* shown(g, v, cv) {
    const [gx, gy, gw, gh] = g.graph;
    for (const sg of cv.segs) {
      for (let j = 0; j + 1 < sg.length; j += 2) {
        const X = mx2g(g, v, sg[j]), Y = my2g(g, v, sg[j + 1]);
        if (X >= gx && X <= gx + gw && Y >= gy && Y <= gy + gh) yield [X, Y];
      }
    }
  }
  // Where each label goes. One nobody has moved sits on the grid beside its curve; a moved one stays where it was put
  // (in graph numbers, so it travels with the grid), but never further than just outside the grid.
  function placeLabels(im, g, cs) {
    const st = im.wg.st, v = st.v, k = g.k, [gx, gy, gw, gh] = g.graph;
    const boxes = [], pad = LPAD * k;
    for (const cv of cs.list) {
      if (cv.pt || !cv.segs.length) continue;
      const e = st.ex[cv.i];
      if (!e || !e.lab) continue;
      const box = labelBox(im, cv.i, k);
      if (!box) continue;
      const [w, h] = labelSize(box, k);
      let x, y, lead = null;
      if (e.lb) {
        const [x0, y0, x1, y1] = labelBounds(g, w, h);
        x = clamp(mx2g(g, v, e.lb[0]) - w / 2, x0, x1); y = clamp(my2g(g, v, e.lb[1]) - h / 2, y0, y1);
        const cx = x + w / 2, cy = y + h / 2;
        let best = Infinity;
        for (const [X, Y] of shown(g, v, cv)) { const d = (X - cx) ** 2 + (Y - cy) ** 2; if (d < best) { best = d; lead = [X, Y]; } }
      } else {
        // Beside the curve, toward the right of the grid where there's a point of it to sit by.
        let at = null;
        if (cv.kind === 'y') {
          let best = Infinity;
          const tx = gx + gw * 0.75;
          for (const [X, Y] of shown(g, v, cv)) { const d = Math.abs(X - tx) + (Y < gy + h + 4 * k ? gw : 0); if (d < best) { best = d; at = [X, Y]; } }
        } else {
          let best = -Infinity;
          for (const [X, Y] of shown(g, v, cv)) { const d = (X - gx) / gw - (Y - gy) / gh; if (d > best) { best = d; at = [X, Y]; } }
        }
        if (!at) continue;
        x = at[0] + 10 * k; y = at[1] - h - 8 * k;
        if (x + w > gx + gw - 48 * k) x = at[0] - w - 10 * k;
        x = clamp(x, gx + 4 * k, Math.max(gx + 4 * k, gx + gw - w - 48 * k)); y = clamp(y, gy + 4 * k, Math.max(gy + 4 * k, gy + gh - h - 4 * k));   // clear of the zoom buttons
        for (let tries = 0; tries < 6 && boxes.some(b => x < b.x + b.w && x + w > b.x && y < b.y + b.h && y + h > b.y); tries++) y = clamp(y + h + 4 * k, gy + 4 * k, Math.max(gy + 4 * k, gy + gh - h - 4 * k));
      }
      boxes.push({ i: cv.i, x, y, w, h, lead, c: e.c, box, pad });
    }
    return boxes;
  }
  function drawLabels(c, boxes, k, z) {
    const px = 1 / z;
    for (const b of boxes) {
      if (b.lead) {
        const cx = clamp(b.lead[0], b.x, b.x + b.w), cy = clamp(b.lead[1], b.y, b.y + b.h);
        if (Math.hypot(b.lead[0] - cx, b.lead[1] - cy) > 6 * k) {
          c.save();
          c.setLineDash([5 * k, 5 * k]); c.lineWidth = Math.max(px, 1.6 * k); c.strokeStyle = b.c;
          c.beginPath(); c.moveTo(cx, cy); c.lineTo(b.lead[0], b.lead[1]); c.stroke();
          c.restore();
          c.beginPath(); c.arc(b.lead[0], b.lead[1], 3.5 * k, 0, Math.PI * 2); c.fillStyle = b.c; c.fill();
        }
      }
      rr(c, b.x, b.y, b.w, b.h, 6 * k); c.fillStyle = 'rgba(255,255,255,0.94)'; c.fill();
      c.lineWidth = Math.max(px, 1.2 * k); c.strokeStyle = b.c + '66'; c.stroke();
      c.fillStyle = b.c; c.strokeStyle = b.c;
      b.box.draw(c, b.x + b.pad, b.y + b.pad + b.box.a);
    }
  }

  // ---------- drawing ----------
  function rr(c, x, y, w, h, r) { c.beginPath(); c.roundRect ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h); }
  function uiText(c, s, x, y, fs, col, weight = 400, align = 'left') {
    c.font = `${weight} ${fs}px ${UI}`; c.fillStyle = col; c.textAlign = align; c.textBaseline = 'middle'; c.fillText(s, x, y);
    c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  }
  // Buttons in a bar, from its right end; smaller where they'd run into the bar's title (which ends at x0).
  function barButtons(list, x1, x0, y, h, u) {
    MC.font = `600 ${12 * u}px ${UI}`;
    const need = list.reduce((a, [, t]) => a + MC.measureText(t).width + 24 * u, 0), f = Math.max(0.45, Math.min(1, (x1 - x0) / need));
    const bu = u * f, bh = Math.max(14 * bu, h * f), by = y + (h - bh) / 2, out = [];
    MC.font = `600 ${12 * bu}px ${UI}`;
    let x = x1;
    for (const [r, t] of list) {
      const bw = MC.measureText(t).width + 18 * bu;
      x -= bw;
      out.push({ r, t, u: bu, rect: [x, by, bw, bh] });
      x -= 6 * bu;
    }
    return out;
  }
  function pill(c, rect, t, k, px, on) {
    rr(c, rect[0], rect[1], rect[2], rect[3], rect[3] / 2); c.fillStyle = on ? NAVY : '#fff'; c.fill();
    c.lineWidth = px; c.strokeStyle = '#d6d2e3'; c.stroke();
    uiText(c, t, rect[0] + rect[2] / 2, rect[1] + rect[3] / 2, 12 * k, on ? '#fff' : NAVY, 600, 'center');
  }
  function topBar(c, x, y, w, h, title, k, px) {
    c.fillStyle = '#f6f5fb'; c.fillRect(x, y, w, h);
    c.fillStyle = LINE; c.fillRect(x, y + h - px, w, px * 1.2);
    if (title) uiText(c, title, x + 14 * k, y + h / 2, 15 * k, NAVY, 700);
  }
  // o: { z (board zoom), edit (what's being typed), naming (its name is being typed), drag (a line being moved in the
  //   list under it), border, host, stu, main (drawn on the board itself) }
  function draw(c, im, o = {}) {
    const z = o.z || 1, wg = im.wg, st = wg.st, k = wg.k, g = geom(im, o.edit, o), px = 1 / z, main = o.main !== false;
    const R = 8 * k, under = !!g.dock && !g.calc;
    if (g.calc) {
      c.save();
      rr(c, im.x, im.y, im.w, im.h, R); c.fillStyle = '#fff'; c.fill();
      c.clip();
      drawList(c, im, g.list, o);
      const [tx, ty, tw, th] = g.top;
      topBar(c, tx, ty, tw, th, o.naming ? '' : NAME(st), g.u, px);
      if (st.lock) uiText(c, 'Locked for the student', tx + tw - 12 * g.u, ty + th / 2, 11.5 * g.u, MUTED, 600, 'right');
      c.restore();
      rr(c, im.x, im.y, im.w, im.h, R); c.lineWidth = Math.max(px * 1.5, k * 1.2); c.strokeStyle = o.border || '#cfcbe0'; c.stroke();
      if (main) rt(im).lbx = [];
      return;
    }
    // The graph: top bar and grid.
    c.save();
    rr(c, im.x, im.y, im.w, im.h, under ? [R, R, 0, 0] : R); c.fillStyle = '#fff'; c.fill();
    c.clip();
    const cs = drawGraph(c, im, g, z, main, !!o.still);
    const [tx, ty, tw, th] = g.top;
    topBar(c, tx, ty, tw, th, o.naming ? '' : NAME(st), g.u, px);
    if (st.lock) uiText(c, 'Locked for the student', tx + tw - 12 * g.u, ty + th / 2, 11.5 * g.u, MUTED, 600, 'right');
    c.restore();
    // The list, hanging under the grid.
    if (under) {
      const [dx, dy, dw, dh] = g.dock;
      c.save();
      rr(c, dx, dy, dw, dh, [0, 0, R, R]); c.fillStyle = '#fff'; c.fill();
      c.clip();
      const u = g.u;
      c.fillStyle = '#f6f5fb'; c.fillRect(dx, dy, dw, DH * u);
      c.fillStyle = LINE; c.fillRect(dx, dy, dw, px * 1.2); c.fillRect(dx, dy + DH * u - px, dw, px);
      const n = st.ex.filter(e => !e.fd && e.s.trim()).length;
      uiText(c, `Equations${n ? ` (${n})` : ''}`, dx + 14 * u, dy + DH * u / 2, 13 * u, NAVY, 700);
      for (const b of g.dkb) pill(c, b.rect, b.t, b.u, px, false);
      if (g.list) drawList(c, im, g.list, o);
      if (g.grip) { const gb = g.grip; rr(c, gb[0] + gb[2] / 2 - 22 * k, gb[1] + gb[3] / 2 - 2 * k, 44 * k, 4 * k, 2 * k); c.fillStyle = '#c9c5da'; c.fill(); }
      c.restore();
    }
    // The edge, around all of it.
    rr(c, im.x, im.y, im.w, im.h + (under ? g.dock[3] : 0), R); c.lineWidth = Math.max(px * 1.5, k * 1.2); c.strokeStyle = o.border || '#cfcbe0'; c.stroke();
    // The labels, on top of everything (they may sit just off the graph).
    const boxes = placeLabels(im, g, cs);
    drawLabels(c, boxes, k, z);
    if (main) rt(im).lbx = boxes.map(b => ({ i: b.i, x: b.x, y: b.y, w: b.w, h: b.h }));
  }
  // still: a picture of it (a question's graph), without the zoom buttons.
  function drawGraph(c, im, g, z, main, still) {
    const [gx, gy, gw, gh] = g.graph, st = im.wg.st, v = st.v, k = g.k, px = 1 / z;
    c.save();
    c.beginPath(); c.rect(gx, gy, gw, gh); c.clip();
    c.fillStyle = '#fff'; c.fillRect(gx, gy, gw, gh);
    const { xmin, xmax, ymin, ymax } = viewOf(g, v);
    const xs = stepFor(st.xs, v.sx, k, xmax - xmin), ys = stepFor(st.ys, v.sy, k, ymax - ymin);
    // Minor, then major lines (minor ones only where they're far enough apart to see).
    const lines = (step, minor, along, col, w) => {
      const s = step / minor, a0 = along ? xmin : ymin, a1 = along ? xmax : ymax;
      if ((a1 - a0) / s > 600 || s * (along ? v.sx : v.sy) < 5 * k) return;
      c.beginPath();
      for (let q = Math.ceil(a0 / s); q * s <= a1; q++) {
        if (q % minor === 0 && col !== '#c9c7d6') continue;
        const m = q * s;
        if (along) { const X = mx2g(g, v, m); c.moveTo(X, gy); c.lineTo(X, gy + gh); } else { const Y = my2g(g, v, m); c.moveTo(gx, Y); c.lineTo(gx + gw, Y); }
      }
      c.lineWidth = w; c.strokeStyle = col; c.stroke();
    };
    if (st.grid) {
      lines(xs.step, xs.minor, true, '#f0eff6', px);
      lines(ys.step, ys.minor, false, '#f0eff6', px);
      lines(xs.step, 1, true, '#c9c7d6', px);
      lines(ys.step, 1, false, '#c9c7d6', px);
    }
    // Axes.
    const X0 = mx2g(g, v, 0), Y0 = my2g(g, v, 0);
    c.lineWidth = Math.max(px * 1.4, 1.4 * k); c.strokeStyle = '#3a3850';
    c.beginPath();
    if (Y0 >= gy && Y0 <= gy + gh) { c.moveTo(gx, Y0); c.lineTo(gx + gw, Y0); }
    if (X0 >= gx && X0 <= gx + gw) { c.moveTo(X0, gy); c.lineTo(X0, gy + gh); }
    c.stroke();
    // Numbers on the axes (kept inside the edge when an axis is off to one side).
    const fs = NFS(st) * k;
    if (st.nums) {
      c.font = `${fs}px ${UI}`; c.fillStyle = GREY;
      const ly = clamp(Y0 + 4 * k, gy + 2 * k, gy + gh - fs - 4 * k);
      c.textBaseline = 'top'; c.textAlign = 'center';
      // How far apart the numbers go: as close as they fit, so smaller numbers fit more of them (on the faint lines
      // too); too big for every line, every second (or fifth...) one.
      const every = (S, px, need) => {
        const sub = S.step / S.minor;
        if (sub * px >= need) return sub;
        if (S.minor === 4 && 2 * sub * px >= need) return 2 * sub;
        return S.step * Math.max(1, Math.ceil(need / (S.step * px)));
      };
      const ex = every(xs, v.sx, fs * 3.2), ey = every(ys, v.sy, fs * 3.2);   // the same spacing on both axes
      for (let q = Math.ceil(xmin / ex); q * ex <= xmax; q++) {
        const m = q * ex;
        if (q === 0) continue;
        const X = mx2g(g, v, m), t = xs.pi ? piLabel(m) : label(m, ex);
        const tw = c.measureText(t).width;
        c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(X - tw / 2 - 2 * k, ly, tw + 4 * k, fs + 2 * k);
        c.fillStyle = GREY; c.fillText(t, X, ly + k);
      }
      c.textAlign = 'right'; c.textBaseline = 'middle';
      const lx = clamp(X0 - 6 * k, gx + fs * 3.4, gx + gw - 6 * k);
      for (let q = Math.ceil(ymin / ey); q * ey <= ymax; q++) {
        const m = q * ey;
        if (q === 0) continue;
        const Y = my2g(g, v, m), t = ys.pi ? piLabel(m) : label(m, ey);
        const tw = c.measureText(t).width;
        c.fillStyle = 'rgba(255,255,255,0.85)'; c.fillRect(lx - tw - 2 * k, Y - fs / 2 - k, tw + 4 * k, fs + 2 * k);
        c.fillStyle = GREY; c.fillText(t, lx, Y);
      }
      if (X0 >= gx && X0 <= gx + gw && Y0 >= gy && Y0 <= gy + gh) { c.textAlign = 'right'; c.textBaseline = 'top'; c.fillText('0', X0 - 4 * k, Y0 + 4 * k); }
      c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    }
    // The axes' names, at the right end of the x-axis and the top of the y-axis.
    const nm = (t, x, y, align) => {
      if (!t) return;
      c.font = `italic ${17 * k}px "Times New Roman", Times, serif`; c.textAlign = align; c.textBaseline = 'middle';
      const tw = c.measureText(t).width, bx = align === 'right' ? x - tw : x;
      c.fillStyle = 'rgba(255,255,255,0.9)'; c.fillRect(bx - 3 * k, y - 11 * k, tw + 6 * k, 22 * k);
      c.fillStyle = '#3a3850'; c.fillText(t, x, y);
      c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    };
    nm(st.ax[0], gx + gw - 8 * k, clamp(Y0, gy + 14 * k, gy + gh - 14 * k) - 14 * k, 'right');
    nm(st.ax[1], clamp(X0, gx + 4 * k, gx + gw - 60 * k) + 10 * k, gy + 16 * k, 'left');
    // The curves.
    const cs = curves(im, g, z), dots = [];
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (const cv of cs.list) {
      if (cv.pt) { dots.push(cv); continue; }
      c.beginPath();
      for (const sg of cv.segs) {
        for (let j = 0; j + 1 < sg.length; j += 2) {
          const X = mx2g(g, v, sg[j]), Y = my2g(g, v, sg[j + 1]);
          if (j === 0) c.moveTo(X, Y); else c.lineTo(X, Y);
        }
      }
      const lw = LWof(st, cv.i);
      c.lineWidth = lw * k; c.strokeStyle = cv.c; c.stroke();
      // A piecewise function's ends: filled where the point is part of the piece, open where it isn't.
      if (cv.ends) for (const [ex, ey, open] of cv.ends) {
        const X = mx2g(g, v, ex), Y = my2g(g, v, ey), rad = Math.max(3.6, lw * 1.7) * k;
        if (X < g.graph[0] - rad || X > g.graph[0] + g.graph[2] + rad || Y < g.graph[1] - rad || Y > g.graph[1] + g.graph[3] + rad) continue;
        c.beginPath(); c.arc(X, Y, rad, 0, Math.PI * 2);
        c.fillStyle = open ? '#fff' : cv.c; c.fill();
        c.lineWidth = Math.max(1.4, lw * 0.8) * k; c.strokeStyle = cv.c; c.stroke();
      }
    }
    // Points typed in as points, over the curves: each with its coordinates in a box when its Label box is ticked.
    for (const cv of dots) {
      const X = mx2g(g, v, cv.pt[0]), Y = my2g(g, v, cv.pt[1]);
      c.beginPath(); c.arc(X, Y, 5.5 * k, 0, Math.PI * 2); c.fillStyle = cv.c; c.fill();
      c.lineWidth = 1.5 * k; c.strokeStyle = '#fff'; c.stroke();
    }
    for (const cv of dots) if (st.ex[cv.i] && st.ex[cv.i].lab) coordBox(c, g, k, mx2g(g, v, cv.pt[0]), my2g(g, v, cv.pt[1]), `(${M.fmt(cv.pt[0], 4)}, ${M.fmt(cv.pt[1], 4)})`, PFS(st) * k);
    // Points of interest (on the board itself, where they can be pointed at).
    if (main) { const r = rt(im); r.g = g; r.cs = cs; r.z = z; drawPois(c, im, g, z); }
    // Degrees, when angles are in degrees.
    const u = g.u || k;
    if (st.deg) {
      rr(c, gx + 8 * u, gy + gh - 28 * u, 42 * u, 20 * u, 10 * u); c.fillStyle = 'rgba(255,255,255,0.95)'; c.fill();
      c.lineWidth = px; c.strokeStyle = '#d6d2e3'; c.stroke();
      uiText(c, 'DEG', gx + 29 * u, gy + gh - 18 * u, 10.5 * u, NAVY, 700, 'center');
    }
    // Zoom buttons.
    const zu = g.zu || u;
    if (!still) for (const [r, t] of [[g.zin, '+'], [g.zout, '−'], [g.home, '⌂']]) {
      rr(c, r[0], r[1], r[2], r[3], 6 * zu); c.fillStyle = 'rgba(255,255,255,0.95)'; c.fill(); c.lineWidth = px; c.strokeStyle = '#d6d2e3'; c.stroke();
      uiText(c, t, r[0] + r[2] / 2, r[1] + r[3] / 2 + (t === '⌂' ? 0 : -zu), (t === '⌂' ? 15 : 19) * zu, NAVY, 600, 'center');
    }
    c.restore();
    return cs;
  }

  // ---------- what's under a tap ----------
  // Returns { r: what, i: which line } or null. r: lab | dk* | the list's (with where: 'dock') | dockhdr | top |
  // zin | zout | home | poi (p: the point) | curve (id: its line's) | axx | axy | graph.
  function hit(im, x, y, z, edit, o = {}) {
    const r = rt(im), lbx = r.lbx;
    for (let j = lbx.length - 1; j >= 0; j--) { const b = lbx[j]; if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return { r: 'lab', i: b.i, box: b }; }
    const g = geom(im, edit, o), k = g.k, wg = im.wg;
    if (g.grip && inR(x, y, g.grip)) return { r: 'dkgrip' };
    if (g.dock && inR(x, y, g.dock)) {
      for (const b of g.dkb) if (inR(x, y, b.rect, 2 * k)) return { r: b.r };
      if (g.list) { const h = hitList(g.list, x, y); if (h) return { ...h, where: 'dock' }; }
      return { r: 'dockhdr' };
    }
    if (x < im.x || y < im.y || x > im.x + im.w || y > im.y + im.h) return null;
    if (inR(x, y, g.top)) return { r: 'top' };
    if (g.calc) return { r: 'list' };
    for (const n of ['zin', 'zout', 'home']) if (inR(x, y, g[n], 2 * k)) return { r: n };
    const d = dotAt(im, x, y, z);
    if (d) return { r: 'poi', p: d.p };
    const id = nearCurve(im, x, y, z);
    if (id) return { r: 'curve', id };
    const v = wg.st.v, X0 = mx2g(g, v, 0), Y0 = my2g(g, v, 0), near = 14 / z;
    if (Math.abs(y - Y0) <= near) return { r: 'axx' };
    if (Math.abs(x - X0) <= near) return { r: 'axy' };
    return { r: 'graph' };
  }
  // Is a board point on the grid itself (for writing that stays with the grid)?
  function onGrid(im, x, y, edit, o) { return inR(x, y, geom(im, edit, o).graph); }
  // Where the graph's name sits (for the typing box over it while it's renamed).
  function titleRect(im, o) {
    const g = geom(im, null, o), k = g.k, r = g.title;
    return { x: r[0], y: r[1], w: r[2], h: r[3], fs: 15 * g.u };
  }

  // ---------- the equations' own window ----------
  function eqsGeom(eim, gim, edit, o = {}) {
    const k = eim.wg.k, u = k * (gim ? ES(gim.wg.st) : DEF.es), tb = Math.min(TB * u, eim.h * 0.4), sl = !!eim.wg.sl;
    const g = { k, u, top: [eim.x, eim.y, eim.w, tb], btns: [], sl };
    if (o.host && gim && !sl) {
      MC.font = `700 ${15 * u}px ${UI}`;
      g.btns = barButtons([['dkpanel', 'To panel'], ['dkdock', 'Under the grid']], eim.x + eim.w - 8 * u, eim.x + 14 * u + MC.measureText('Equations').width + 10 * u, eim.y + 7 * u, tb - 14 * u, u);
    }
    if (gim) {
      const rect = [eim.x, eim.y + tb, eim.w, eim.h - tb], ed = edit && edit.where === 'apart' && edit.at === eim.id ? edit : null, sc = sl ? 0 : gim.wg.st.sc || 0;
      g.list = listGeom(gim, rect, k, sc, ed, sl ? false : canOf(gim, o), !o.host, sl ? 'sl' : null);
      const max = listMax(g.list);
      if (sc > max) g.list = listGeom(gim, rect.slice(), k, max, ed, sl ? false : canOf(gim, o), !o.host, sl ? 'sl' : null);
    }
    return g;
  }
  function drawEqs(c, eim, gim, o = {}) {
    const z = o.z || 1, k = eim.wg.k, px = 1 / z, g = eqsGeom(eim, gim, o.edit, o);
    c.save();
    rr(c, eim.x, eim.y, eim.w, eim.h, 8 * k); c.fillStyle = '#fff'; c.fill();
    c.clip();
    if (g.list) drawList(c, gim, g.list, o);
    else uiText(c, 'Its graph has gone from the board.', eim.x + 16 * k, eim.y + g.top[3] + 24 * k, 13 * k, MUTED);
    topBar(c, g.top[0], g.top[1], g.top[2], g.top[3], g.sl ? 'Sliders' : 'Equations', g.u, px);
    for (const b of g.btns) pill(c, b.rect, b.t, b.u, px, false);
    c.restore();
    rr(c, eim.x, eim.y, eim.w, eim.h, 8 * k); c.lineWidth = Math.max(px * 1.5, k * 1.2); c.strokeStyle = o.border || '#cfcbe0'; c.stroke();
  }
  function hitEqs(eim, gim, x, y, z, edit, o = {}) {
    if (x < eim.x || y < eim.y || x > eim.x + eim.w || y > eim.y + eim.h) return null;
    if (!gim) return null;
    const g = eqsGeom(eim, gim, edit, o);
    for (const b of g.btns) if (inR(x, y, b.rect, 2)) return { r: b.r };
    if (inR(x, y, g.top)) return { r: 'top' };
    const h = hitList(g.list, x, y);
    return h ? { ...h, where: 'apart', at: eim.id } : null;
  }

  // ---------- changes (each changes im.wg.st; classroom.js shares them) ----------
  const newId = () => 'e' + Date.now().toString(36).slice(-5) + Math.floor(Math.random() * 1296).toString(36);
  function newLine(st, s = '') {
    const c = COLORS[st.n % COLORS.length];
    st.n++;
    return { id: newId(), s, c };
  }
  // A new line after entry i: in the folder i is in (or in i, an open folder; past all of i, a closed one).
  // top: at the end, in no folder.
  function addLine(st, after = st.ex.length - 1, s = '', top = false) {
    const e = newLine(st, s), p = st.ex[after];
    let at = st.ex.length;
    if (!top && p) {
      const W = walk(st);
      if (p.fd && !p.cl) { e.in = p.id; at = after + 1; }
      else { if (p.in) e.in = p.in; at = blockEnd(st, after, W); }
    }
    st.ex.splice(at, 0, e);
    tidy(st);
    return st.ex.indexOf(e);
  }
  function addFolder(st) {
    st.ex.push({ id: newId(), fd: true, s: 'Folder' });
    return st.ex.length - 1;
  }
  // A line goes; a folder goes and what was in it moves up a level.
  function delLine(st, i) {
    const e = st.ex[i];
    if (!e) return;
    st.ex.splice(i, 1);
    if (e.fd) for (const q of st.ex) if (q.in === e.id) { if (e.in) q.in = e.in; else delete q.in; }
    dropPins(st, e.id);
    if (!st.ex.some(q => !q.fd)) st.ex.push(newLine(st));
    tidy(st);
  }
  // The next line after i that can be typed in (not a folder, not in a closed one; for the student, not in a locked
  // one), or -1.
  function nextShown(im, i, d, ro) {
    const st = im.wg.st, W = walk(st);
    for (let j = i + d; j >= 0 && j < st.ex.length; j += d) if (!st.ex[j].fd && !W[j].cl && !(ro && W[j].lk)) return j;
    return -1;
  }
  // Can this entry be changed by this person? (A student can't change what's in a locked folder.)
  function mayEdit(im, i, o) {
    if (o.host) return true;
    if (!o.stu || im.wg.st.lock) return false;
    const W = walk(im.wg.st);
    return !!W[i] && !W[i].lk;
  }
  // Letters used but never given a value become sliders (at the end of the list).
  function addSliders(im) {
    const r = rt(im), st = im.wg.st, free = [...new Set([...r.an.free, ...trLetters(im, true)])].filter(n => n.length === 1 || /^[A-Za-zθ]_/.test(n));
    for (const n of free) { const e = newLine(st, `${n} = 1`); e.au = true; st.ex.push(e); }
    if (free.length) rt(im);
    return free.length;
  }
  // Sliders made for a letter that no line uses any more go.
  function pruneSliders(im) {
    const r = rt(im), st = im.wg.st, used = new Set();
    r.an.lines.forEach(L => {
      if (L.kind === 'slider' || !L.node) return;
      // A function's own input letters (P(t) = …) don't need a slider.
      const fd = L.kind === 'fn' && r.an.fns.get(L.name), own = fd ? fd.params : [];
      for (const n of M.letters(fd ? L.node.b : L.node)) if (!own.includes(n)) used.add(n);
    });
    for (const n of trLetters(im, false)) used.add(n);              // letters in t's ranges keep their sliders
    let gone = 0;
    for (let i = st.ex.length - 1; i >= 0; i--) {
      const L = r.an.lines[i], e = st.ex[i];
      if (e.au && L && L.kind === 'slider' && !used.has(L.name)) { st.ex.splice(i, 1); gone++; }
    }
    if (!st.ex.some(q => !q.fd)) st.ex.push(newLine(st));
    if (gone) { tidy(st); rt(im); }
    return gone;
  }
  function setSlider(im, i, f) {
    const st = im.wg.st, r = rt(im), L = r.an.lines[i];
    if (!L || L.kind !== 'slider') return;
    const [lo, hi] = slRange(st, L.name, L.value);
    if (!st.sl[L.name]) st.sl[L.name] = [lo, hi];
    st.ex[i].s = `${L.name} = ${numText(slValue(lo, hi, f))}`;
  }
  function setRange(im, i, which, val) {
    const st = im.wg.st, r = rt(im), L = r.an.lines[i], e = st.ex[i];
    if (!e) return;
    if (which === 'tlo' || which === 'thi') {
      // A number, or math (2pi, pi/2, a + 1): kept as typed, worked out with the graph's values when it's drawn.
      if (typeof val === 'string') {
        val = val.replace(/[\r\n]+/g, ' ').trim().slice(0, 40);
        const P = M.parse(val);
        if (!val || !P.ok || !P.node || ['rel', 'tuple'].includes(P.node.t)) return;
        const u = M.letters(P.node);
        if (u.has('t') || u.has('x') || u.has('y')) return;
        if (/^-?(\d+\.?\d*|\.\d+)$/.test(val)) val = +val;
      } else if (!Number.isFinite(val)) return;
      const [lo, hi] = e.tr || [0, 1], nr = which === 'tlo' ? [val, hi] : [lo, val];
      const a = trEnd(r.an, st.deg, nr[0]), b = trEnd(r.an, st.deg, nr[1]);
      if (Number.isFinite(a) && Number.isFinite(b) && b <= a) return;     // (a letter with no slider yet: worked out later)
      e.tr = nr;
      return;
    }
    if (!Number.isFinite(val)) return;
    if (!L || L.kind !== 'slider') return;
    const [lo, hi] = slRange(st, L.name, L.value), nr = which === 'lo' ? [val, hi] : [lo, val];
    if (nr[1] > nr[0]) st.sl[L.name] = nr;
  }
  // t's range on a curve drawn with t. Each end is a number or math as typed; trEnd works one out with the graph's
  // own values (NaN where it can't be, yet).
  function trEnd(an, deg, q) {
    if (typeof q === 'number') return q;
    const P = M.parse(q);
    if (!P.ok || !P.node) return NaN;
    try { return +M.compile(P.node, { fns: an.fns, deg })(an.scope); } catch { return NaN; }
  }
  function trVals(im, i) {
    const st = im.wg.st, e = st.ex[i], an = rt(im).an, [a, b] = (e && e.tr) || [0, 1];
    return [trEnd(an, st.deg, a), trEnd(an, st.deg, b)];
  }
  // What an end looks like: a number as usual, math a little tidied (2pi shows 2π).
  const trShow = q => (typeof q === 'number' ? M.fmt(q) : q.replace(/\s+/g, ' ').replace(/pi(?![a-z])/g, 'π').replace(/\*/g, '·').replace(/-/g, '−'));
  const trText = q => (typeof q === 'number' ? M.fmt(q).replace('−', '-') : q);
  // The letters used in the t ranges of curves drawn with t (with free: only those with no value yet).
  function trLetters(im, free) {
    const st = im.wg.st, an = rt(im).an, out = new Set();
    an.lines.forEach((L, i) => {
      const e = st.ex[i];
      if (!L || L.kind !== 'param' || !e || !e.tr) return;
      for (const q of e.tr) {
        if (typeof q !== 'string') continue;
        const P = M.parse(q);
        if (!P.ok || !P.node) continue;
        for (const n of M.letters(P.node)) if (!['t', 'x', 'y'].includes(n) && !(n in M.CONST) && !an.fns.has(n) && (!free || !(n in an.scope))) out.add(n);
      }
    });
    return out;
  }
  function rangeOf(im, i, which) {
    const st = im.wg.st, L = rt(im).an.lines[i], e = st.ex[i];
    if (which === 'tlo' || which === 'thi') return e ? (e.tr || [0, 1]).map(trText) : null;
    return L && L.kind === 'slider' ? slRange(st, L.name, L.value) : null;
  }
  function pan(im, v0, dx, dy) { const v = im.wg.st.v; v.cx = v0.cx - dx / v.sx; v.cy = v0.cy + dy / v.sy; }
  function zoom(im, bx, by, f, edit, o) {
    const g = geom(im, edit, o), v = im.wg.st.v, mx = gx2m(g, v, bx), my = gy2m(g, v, by);
    v.sx = clamp(v.sx * f, 1e-9, 1e9); v.sy = clamp(v.sy * f, 1e-9, 1e9);
    v.cx = mx - (bx - (g.graph[0] + g.graph[2] / 2)) / v.sx;
    v.cy = my + (by - (g.graph[1] + g.graph[3] / 2)) / v.sy;
  }
  function zoomMid(im, f, edit, o) { const g = geom(im, edit, o); zoom(im, g.graph[0] + g.graph[2] / 2, g.graph[1] + g.graph[3] / 2, f, edit, o); }
  function home(im, edit, o) { const g = geom(im, edit, o), v = im.wg.st.v; v.cx = 0; v.cy = 0; v.sx = v.sy = g.graph[2] / 20; }
  // Shift and drag an axis: the number grabbed stays under the pointer, the axis stretches about 0 (or the middle,
  // when 0 is out of view).
  function axisStart(im, axis, bx, by, edit, o) {
    const g = geom(im, edit, o), v = im.wg.st.v;
    if (axis === 'x') {
      const X0 = mx2g(g, v, 0), in0 = X0 >= g.graph[0] && X0 <= g.graph[0] + g.graph[2];
      return { axis, m: gx2m(g, v, bx), A: in0 ? 0 : v.cx, bA: in0 ? X0 : g.graph[0] + g.graph[2] / 2 };
    }
    const Y0 = my2g(g, v, 0), in0 = Y0 >= g.graph[1] && Y0 <= g.graph[1] + g.graph[3];
    return { axis, m: gy2m(g, v, by), A: in0 ? 0 : v.cy, bA: in0 ? Y0 : g.graph[1] + g.graph[3] / 2 };
  }
  function axisDrag(im, a, bx, by, edit, o) {
    const g = geom(im, edit, o), v = im.wg.st.v, d = a.m - a.A;
    if (Math.abs(d) < 1e-12) return;
    if (a.axis === 'x') {
      const s = (bx - a.bA) / d;
      if (!(s > 0)) return;
      v.sx = clamp(s, 1e-9, 1e9);
      v.cx = a.A - (a.bA - (g.graph[0] + g.graph[2] / 2)) / v.sx;
    } else {
      const s = (a.bA - by) / d;
      if (!(s > 0)) return;
      v.sy = clamp(s, 1e-9, 1e9);
      v.cy = a.A + (a.bA - (g.graph[1] + g.graph[3] / 2)) / v.sy;
    }
  }
  // A label dragged: its middle goes to the board point (cx, cy), kept in graph numbers; never further than just
  // outside the grid.
  function moveLabel(im, i, cx, cy, edit, o) {
    const g = geom(im, edit, o), v = im.wg.st.v, e = im.wg.st.ex[i], box = labelBox(im, i, g.k);
    if (!e) return;
    if (box) {
      const [w, h] = labelSize(box, g.k), [x0, y0, x1, y1] = labelBounds(g, w, h);
      cx = clamp(cx, x0 + w / 2, x1 + w / 2); cy = clamp(cy, y0 + h / 2, y1 + h / 2);
    }
    e.lb = [gx2m(g, v, cx), gy2m(g, v, cy)];
  }
  // Scroll the list (in its window, or under the grid) by dy points, or bring line i into sight. The scroll is the
  // graph's, the same for teacher and student. Return true if it moved.
  function scrollTo(gim, lg, sc) {
    const st = gim.wg.st, n = clamp(sc, 0, listMax(lg)), was = st.sc || 0;
    st.sc = n;
    return Math.abs(n - was) > 0.01;
  }
  // How tall the slider window is to show all of a graph's sliders (k: its scale).
  function slwHeight(gim, k) {
    const u = k * ES(gim.wg.st), lg = listGeom(gim, [0, 0, 300 * k, 1e6], k, 0, null, false, true, 'sl');
    return TB * u + Math.max(lg.total, 40 * k) + 8 * k;
  }
  function scrollEqs(eim, gim, dy, edit, o) { if (eim.wg.sl) return false; const g = eqsGeom(eim, gim, edit, o); return !!g.list && scrollTo(gim, g.list, g.list.scroll + dy); }
  function revealEqs(eim, gim, i, edit, o) { const g = eqsGeom(eim, gim, edit, o); return !!g.list && scrollTo(gim, g.list, listReveal(g.list, i)); }
  function scrollDock(gim, dy, edit, o) { const g = geom(gim, edit, o); return !!g.list && scrollTo(gim, g.list, g.list.scroll + dy); }
  function revealDock(gim, i, edit, o) { const g = geom(gim, edit, o); return !!g.list && scrollTo(gim, g.list, listReveal(g.list, i)); }
  // Can the list under the grid scroll (it's longer than its place)?
  function dockScrolls(gim, edit, o) { const g = geom(gim, edit, o); return !!g.list && g.list.total > g.list.rect[3] + g.k; }
  // The bottom of the list under the grid dragged to board height by: the list's new height. Pulled down past the
  // whole list, it goes back to being as tall as the list.
  function dockTo(gim, by, edit, o) {
    const g = geom(gim, edit, o), st = gim.wg.st;
    if (!g.list) return;
    const hh = by - g.list.rect[1];
    if (hh >= g.list.total - 2 * g.k) delete st.dh; else st.dh = clamp(hh / g.k, 60, 5000);
  }
  // How tall the whole list is, in points (to see how much a change added).
  function listTotal(gim) { return listGeom(gim, [0, 0, 400, 1e9], 1, 0, null, true, false).total; }
  // Lines were added: a list under the grid with a height of its own grows by what they added.
  function grow(gim, before) {
    const st = gim.wg.st;
    if (st.dh == null) return;
    const d = listTotal(gim) - before;
    if (d > 0) st.dh = clamp(st.dh + d, 60, 5000);
  }
  // A student's change, as the teacher takes it. The view, the sliders, the labels and the kept points always; the
  // list too, unless the change touches what's in a locked folder (then the list stays the teacher's). The
  // teacher's settings (where the list is, angles, grid, names, locks) stay the teacher's.
  function fromStudent(mine, theirs) {
    const out = JSON.parse(JSON.stringify(mine)), st = out.st, T = theirs.st;
    st.v = { ...T.v };
    st.sc = T.sc || 0;
    st.pins = JSON.parse(JSON.stringify(T.pins || []));
    if (listOk(mine.st, T)) {
      const lk = new Map(mine.st.ex.filter(e => e.fd).map(e => [e.id, !!e.lk]));
      st.ex = JSON.parse(JSON.stringify(T.ex)).map(e => { if (e.fd) { if (lk.get(e.id)) e.lk = true; else delete e.lk; } return e; });
      st.sl = { ...T.sl };
      st.n = Math.max(st.n, T.n);
      if (T.dh != null) st.dh = T.dh; else delete st.dh;      // the list under the grid grew for lines the student added
    } else {
      // Only the sliders' values and where the labels are.
      const an = M.analyze(texts(st)), by = new Map(T.ex.map(e => [e.id, e]));
      st.ex.forEach((e, i) => {
        const t = by.get(e.id);
        if (!t || e.fd || t.fd) return;
        const L = an.lines[i];
        if (L && L.kind === 'slider') {
          const TL = M.analyze([t.s]).lines[0];
          if (TL && TL.kind === 'slider' && TL.name === L.name) e.s = t.s;
        }
        if (t.lb) e.lb = t.lb.slice(); else delete e.lb;
        if (t.hx) e.hx = t.hx; else delete e.hx;
      });
    }
    tidy(st);
    return out;
  }
  // Does the student's list leave what's in locked folders as the teacher has it? (Sliders may move, labels too.)
  function listOk(A, T) {
    const W = walk(A), by = new Map(T.ex.map(e => [e.id, e])), locked = [];
    const sl = s => { const L = M.analyze([s]).lines[0]; return L && L.kind === 'slider' ? 'slider:' + L.name : s; };
    for (let i = 0; i < A.ex.length; i++) {
      if (!W[i].lk) continue;
      const e = A.ex[i], t = by.get(e.id);
      if (!t || !!t.fd !== !!e.fd || (t.in || '') !== (e.in || '') || !!t.h !== !!e.h || !!t.cl !== !!e.cl || !!t.lab !== !!e.lab) return false;
      if (!e.fd && (t.c !== e.c || (t.w || 1) !== (e.w || 1))) return false;
      if (e.fd ? t.s !== e.s : sl(t.s) !== sl(e.s)) return false;
      if (!e.fd && JSON.stringify(t.tr || null) !== JSON.stringify(e.tr || null)) return false;
      locked.push(e.id);
    }
    // In the same order, with nothing new put in a locked folder.
    const lockedFolders = new Set(A.ex.filter((e, i) => e.fd && W[i].lk).map(e => e.id)), set = new Set(locked);
    const order = T.ex.filter(e => set.has(e.id)).map(e => e.id);
    if (order.join() !== locked.join()) return false;
    return !T.ex.some(e => !set.has(e.id) && e.in && lockedFolders.has(e.in));
  }
  // The smallest it can be, in board units.
  const minSize = wg => (wg.type === 'eqs' || (wg.st && wg.st.calc) ? [240 * wg.k, 150 * wg.k] : [360 * wg.k, 240 * wg.k]);

  const graph = {
    make, clean, draw, hit, geom, frame, onGrid, titleRect, extent, covers, forget, rt, minSize, locOf, hooks,
    listGeom, drawList, hitList, slideRow, listEditRect, listBoxRect, listReveal, listSlFrac, dropAt, moveTo,
    drawEqs, hitEqs, eqsGeom, scrollEqs, slwHeight, revealEqs, scrollDock, revealDock, dockScrolls, dockTo, listTotal, grow,
    addLine, addFolder, delLine, nextShown, mayEdit, addSliders, pruneSliders, setSlider, setRange, rangeOf,
    pan, zoom, zoomMid, home, axisStart, axisDrag, moveLabel, fromStudent,
    hoverAt, focus, togglePin, dropPins, prunePins, listOk, LW, PFS, ES, NFS, EFS, NAME, COLORS, THICK,
  };
  window.RTNWidgets = {
    list: [{ type: 'graph', name: 'Graph', note: 'Type equations and see them drawn. Letters become sliders.' },
      { type: 'calc', name: 'Calculator', note: 'Work things out: each line shows its answer. Letters become sliders.' }],
    graph,
    newSizes,
    clean(o) { return o && (o.type === 'graph' || o.type === 'eqs') ? clean(o) : null; },
  };
})();

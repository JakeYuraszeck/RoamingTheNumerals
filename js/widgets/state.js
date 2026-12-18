// The graph's state (shared between teacher and student, and saved)
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import { clamp, COLORS, fin, LOCS, M, MAXD, THICK } from './core.js?v=51';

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
export function make(k, gw, kind) {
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
export function newSizes(o) {
  for (const kind of ['graph', 'calc']) {
    const s = o && o[kind] && typeof o[kind] === 'object' ? o[kind] : null, out = {};
    if (s) for (const q of SIZE_KEYS) if (Number.isFinite(+s[q])) out[q] = clamp(+s[q], SIZE_R[q][0], SIZE_R[q][1]);
    NEW_SIZES[kind] = s && Object.keys(out).length ? out : null;
  }
}
export const NAME = st => st.name || (st.calc ? 'Calculator' : 'Graph');
const ID_RE = /^[A-Za-z0-9]{1,12}$/;
const pair = (r, lo, hi) => (Array.isArray(r) && r.length === 2 && Number.isFinite(+r[0]) && Number.isFinite(+r[1]) ? [clamp(+r[0], lo, hi), clamp(+r[1], lo, hi)] : null);
const oneLine = (t, n) => String(t == null ? '' : t).replace(/[\r\n]+/g, ' ').slice(0, n);
export function clean(o) {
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
export const DEF = { es: 1, lw: 2, pfs: 10, nfs: 14, efs: 18 };
// Label size sets the coordinates at points, and the equations on the curves grow with it (24pt at the usual 10pt).
// Label size: the coordinates at points and the equations' labels on the curves, the same size.
export const LW = st => st.lw || DEF.lw, PFS = st => st.pfs || DEF.pfs, LFS = st => PFS(st);
export const ES = st => st.es || DEF.es, NFS = st => st.nfs || DEF.nfs, EFS = st => st.efs || DEF.efs;
// Everything in a folder comes straight after it, and folders go three deep: anything marked for a folder
// anywhere else leaves it.
export function tidy(st) {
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
export function walk(st) {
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
export function blockEnd(st, i, W) {
  let j = i + 1;
  if (st.ex[i] && st.ex[i].fd) while (j < st.ex.length && W[j].d > W[i].d) j++;
  return j;
}
// What the math sees: a folder is a blank line.
export const texts = st => st.ex.map(e => (e.fd ? '' : e.s));
// Is line i drawn? Not when it, or a folder it's in, is hidden.
export const hiddenAt = (st, i, W) => { const e = st.ex[i]; return !e || e.fd || !!e.h || W[i].h; };

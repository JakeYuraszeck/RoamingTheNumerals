// Probability trees: parts of the math branch, each branch with its chance
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import './substitute.js?v=51';
import { M } from './core.js?v=51';
import { numVal, R0, R1, radd, rat, rdiv, rsub } from './exact.js?v=51';

// ---------- probability trees: part of the math branches, each branch with its chance ----------
// In the math each split is ⟪branch¦branch¦…⟫ (js/math/mathedit.js reads it into a part that branches). A branch's chance is
// as typed (1/4, 0.25 or 25%), or not set: the branches not set share what's left evenly. Each time the question is
// made, one branch is picked at each split, by those chances (and then at each split inside that branch).
export function readChance(t) {
  let s = String(t == null ? '' : t).replace(/\s+/g, '');
  const pct = s.endsWith('%');
  if (pct) s = s.slice(0, -1);
  const m = /^(\d{1,9})\/(\d{1,9})$/.exec(s), v = m ? null : numVal(s);
  let r = m ? rat(+m[1], +m[2]) : v && v.re;
  if (r && pct) r = rdiv(r, rat(100));
  return r && r.n >= 0 && r.n <= r.d ? r : null;
}
// Each branch's chance (exact), whether it was set, and what they all add to.
export function chances(ps) {
  const got = ps.map(t => (t == null ? null : readChance(t)));
  let sum = R0, blank = 0;
  for (const r of got) { if (r) sum = radd(sum, r) || sum; else blank++; }
  const left = rsub(R1, sum);
  const each = blank ? (left && left.n > 0 ? rdiv(left, rat(blank)) : R0) : null;
  const out = got.map(r => r || each);
  const total = out.reduce((a, r) => radd(a, r) || a, R0);
  return { ps: out, set: got.map(r => !!r), total, ok: total.n === total.d };
}
export const psOf = f => (f.p && f.p.length === f.blocks.length ? f.p : f.blocks.map(() => null));
export const ratStr = r => (r.d === 1 ? String(r.n) : `${r.n}/${r.d}`);
// ----- a split that comes after another -----
// In the same math (lv: its splits, M.forksOf), a split can come after another: f.on is that one's name (its f.id),
// and f.g says, for each of f's branches, which of that one's branches it goes under (they're kept in that order).
export const gOf = f => f.blocks.map((_, j) => (f.on && f.g && f.g[j]) || 0);
export function afterOf(lv, f) {
  if (!f.on) return null;
  const a = lv.find(x => x.id === f.on);
  return a && a !== f ? a : null;
}
export const afterIt = (lv, f) => (f.id ? lv.filter(x => x !== f && afterOf(lv, x) === f) : []);
// Whether a comes after f (or after one that does, and on).
export function comesAfter(lv, a, f) {
  for (let t = afterOf(lv, a), n = 0; t && n <= lv.length; t = afterOf(lv, t), n++) if (t === f) return true;
  return false;
}
// Where branches under branch gi of the split it comes after go: after those under gi and before.
export function groupEnd(f, gi) { const g = gOf(f); let at = g.length; while (at > 0 && g[at - 1] > gi) at--; return at; }
function copyBlock(q, f) {
  const b = { items: M.fromText(M.toText(q)).items, node: f };
  for (const x of b.items) if (x.t !== 'c') x.parent = b;
  return b;
}
// A branch q put into split f at at (o: its chance p, description d, the branch g it goes under if f comes after a
// split). The splits that come after f get branches under it: copies of those under o.from (one of f's branches).
export function addBr(lv, f, at, q, o = {}) {
  const n = f.blocks.length, d = f.d && f.d.length === n ? f.d : null, g = gOf(f);
  f.p = psOf(f).slice(); f.p.splice(at, 0, o.p == null ? null : o.p);
  if (d || o.d) { f.d = (d || f.blocks.map(() => null)).slice(); f.d.splice(at, 0, o.d || null); }
  if (f.on) { g.splice(at, 0, o.g || 0); f.g = g; }
  q.node = f;
  f.blocks.splice(at, 0, q);
  for (const x of afterIt(lv, f)) {
    x.g = gOf(x).map(v => (v >= at ? v + 1 : v));
    if (!o.from) continue;
    const s = f.blocks.indexOf(o.from), xg = gOf(x);
    for (const b2 of x.blocks.filter((_, j) => xg[j] === s)) {
      const j2 = x.blocks.indexOf(b2);
      addBr(lv, x, groupEnd(x, at), copyBlock(b2, x), { p: psOf(x)[j2], d: x.d && x.d[j2], g: at, from: b2 });
    }
  }
}
// Branch j of split f taken off, with the branches under it of the splits that come after f.
export function dropBr(lv, f, j) {
  for (const x of afterIt(lv, f)) {
    for (let i = x.blocks.length - 1; i >= 0; i--) if (gOf(x)[i] === j) dropBr(lv, x, i);
    x.g = gOf(x).map(v => (v > j ? v - 1 : v));
  }
  const g = gOf(f);
  f.p = psOf(f).slice(); f.p.splice(j, 1);
  if (f.d) { f.d = f.d.length === f.blocks.length ? f.d.slice() : f.blocks.map(() => null); f.d.splice(j, 1); if (!f.d.some(Boolean)) delete f.d; }
  if (f.on) { g.splice(j, 1); f.g = g; }
  f.blocks.splice(j, 1);
}
// Split f comes after split a: its branches (and what comes after them) under each of a's branches.
export function hang(lv, f, a) {
  if (!a.id) { let n = 1; while (lv.some(x => x.id === 's' + n)) n++; a.id = 's' + n; }
  const own = f.blocks.slice();
  f.on = a.id; f.g = own.map(() => 0);
  for (let k = 1; k < a.blocks.length; k++) {
    for (const q of own) {
      const j = f.blocks.indexOf(q);
      addBr(lv, f, f.blocks.length, copyBlock(q, f), { p: psOf(f)[j], d: f.d && f.d[j], g: k, from: q });
    }
  }
}
// Split f on its own again, with the branches it had under branch keep of the one it came after.
export function unhang(lv, f, keep) {
  const g = gOf(f);
  if (!g.includes(keep)) keep = g[0];
  for (let j = f.blocks.length - 1; j >= 0; j--) if (gOf(f)[j] !== keep) dropBr(lv, f, j);
  delete f.on; delete f.g;
}
// After a change: each name once in its math, and a split that comes after one no longer there (or after one that
// comes after it) on its own again. All through the tree.
export function tidyTree(b) {
  const lv = M.forksOf(b), seen = new Set();
  for (const f of lv) { if (f.id && seen.has(f.id)) delete f.id; else if (f.id) seen.add(f.id); }
  for (const f of lv) {
    if (!f.on) continue;
    const a = afterOf(lv, f);
    if (!a || comesAfter(lv, a, f)) { unhang(lv, f, 0); continue; }
    const m = a.blocks.length;
    for (let j = f.blocks.length - 1; j >= 0 && f.blocks.length > 1; j--) if (gOf(f)[j] >= m) dropBr(lv, f, j);
  }
  for (const f of lv) for (const q of f.blocks) tidyTree(q);
  return b;
}
// A random number from 0 to 1, the same each time for the same seed and key (so a version stays as it is).
export function seeded(seed, key) {
  let h = (seed >>> 0) ^ 0x9e3779b9;
  for (const c of String(key)) h = Math.imul(h ^ c.charCodeAt(0), 2654435761);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Picks a branch at every split (in place), in reading order, but a split that comes after another once that one is
// picked, from the branches under the one picked. picks, if given, gets each pick's chance (scaled, if they don't
// add to 1).
// taken, if given, gets where each branch picked is (a pinKey; where: where this block is).
function settleBlock(b, rnd, picks, taken, where = '') {
  const lv = M.forksOf(b), got = new Map();
  const pick = f => {
    if (got.has(f)) return got.get(f);
    got.set(f, -1);
    const a = afterOf(lv, f), aj = a ? pick(a) : -1, g = gOf(f);
    let js = f.blocks.map((_, j) => j);
    if (aj >= 0) { const sub = js.filter(j => g[j] === aj); if (sub.length) js = sub; }
    const ps = psOf(f), ch = chances(js.map(j => ps[j])), w = ch.ps.map(r => r.n / r.d), tot = w.reduce((s, v) => s + v, 0);
    const at = rnd() * (tot > 0 ? tot : w.length);
    let n = 0;
    for (let acc = 0; n < w.length - 1; n++) { acc += tot > 0 ? w[n] : 1; if (at < acc) break; }
    if (picks) picks.push(tot > 0 ? rdiv(ch.ps[n], ch.total) : rat(1, w.length));
    const here = (where ? where + '/' : '') + lv.indexOf(f) + '.' + js[n];
    if (taken) taken.add(here);
    settleBlock(f.blocks[js[n]], rnd, picks, taken, here);
    got.set(f, js[n]);
    return js[n];
  };
  for (const f of lv) pick(f);
  for (const f of lv) {
    const q = f.blocks[got.get(f)], pb = f.parent, at = pb.items.indexOf(f);
    pb.items.splice(at, 1, ...q.items);
    for (const y of q.items) if (y.t !== 'c') y.parent = pb;
  }
  return b;
}
// Where a branch is, as words: '0.1/2.0' (the 0th split, its branch 1; inside it, the 2nd split, its branch 0).
export const pinKey = path => path.map(([k, j]) => k + '.' + j).join('/');
// Branches always picked (each a pinKey): each split on the way to one gives it a chance of 1, the others 0.
function pinTree(b, pins) {
  for (const p of pins) {
    let blk = b;
    for (const [k, j] of p.split('/').map(s => s.split('.').map(Number))) {
      const f = M.forksOf(blk)[k];
      if (!f || !f.blocks[j]) break;
      f.p = f.blocks.map((_, i) => (i === j ? '1' : '0'));
      blk = f.blocks[j];
    }
  }
  return b;
}
// The math with its tree's branches picked (seed null: at random; pins: branches always picked).
export function settle(text, seed, key, picks, pins, taken) {
  const R = M.fromText(text);
  if (pins && pins.size) pinTree(R, pins);
  return M.toText(settleBlock(R, seed == null ? Math.random : seeded(seed, key), picks, taken));
}

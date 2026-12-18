// Variables: where their values come from
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import { brk, calcNode } from './calc.js?v=51';
import { M } from './core.js?v=51';
import { R0, rat, val } from './exact.js?v=51';
import { isV } from './substitute.js?v=51';

// ---------- variables: where their values come from ----------
// Written in interval notation: [-10, 10], (0, 5], a union [-10, 0) ∪ (0, 10] (U works for ∪), a list {1, 2, 5},
// and \\ {0} to leave numbers out: [-10, 10] \\ {0}. An end (or a number in a list) can be math: [1, 2a], (0, sqrt(b)],
// {a, a^2}: worked out with the other variables' values (each picked first), π and e. ℕ is 1, 2, 3, …; ℝ is picked
// to the tenth, or finer when an end is written finer (0.25: hundredths); ℂ's real and imaginary parts both come from it.
export const SETS = { Z: 'ℤ', N: 'ℕ', R: 'ℝ', C: 'ℂ' };
export const SET_NAMES = { Z: 'ℤ  integers', N: 'ℕ  natural numbers', R: 'ℝ  real numbers', C: 'ℂ  complex (a + bi)' };
export const DEFAULTS = { Z: '[-10, 10]', N: '[1, 10]', R: '[-5, 5]', C: '[-5, 5]' };
const decimals = x => { const m = /\.(\d+)$/.exec(String(x)); return m ? m[1].length : 0; };
const NUM = /^[-+]?(?:\d+\.?\d*|\.\d+)$/;
// Split at the commas not inside brackets.
function commas(t) {
  const out = [];
  let d = 0, at = 0;
  for (let k = 0; k < t.length; k++) {
    const c = t[k];
    if ('([{'.includes(c)) d++;
    else if (')]}'.includes(c)) d--;
    else if (c === ',' && !d) { out.push(t.slice(at, k)); at = k + 1; }
  }
  out.push(t.slice(at));
  return out;
}
// One end, or a number in a list: { x: the number } or { m: math to work out, its letters }, or null.
function readEnd(t) {
  if (NUM.test(t)) return { x: +t, s: t };
  if (!t) return null;
  let r;
  try { r = M.parse(t); } catch { return null; }
  if (!r.ok || !r.node || r.node.t === 'rel' || r.node.t === 'cmp') return null;
  return { m: r.node, s: t, uses: [...M.letters(r.node)].filter(n => !(n in M.CONST)) };
}
// The interval read: { pieces: [{ lo, hi, lo_, hi_ (open ends) }], list, minus (ends as read), dp, uses (the letters
// its math uses) } or { err }.
// Spaces out, but for those inside an end's math (a sqrt(b) is not asqrt(b)).
const squeeze = t => String(t || '').replace(/[−–]/g, '-').replace(/\s+/g, ' ').replace(/\s*([[\](){},∪\\∖])\s*/g, '$1').trim();
export function readIv(text) {
  let s = squeeze(text);
  if (!s) return { err: 'Type an interval, like [-10, 10].' };
  if (/inf|∞/i.test(s)) return { err: 'Both ends need a number: the values come from a bounded interval.' };
  const uses = new Set();
  const end = t => { const e = readEnd(t); if (e && e.uses) for (const n of e.uses) uses.add(n); return e; };
  let minus = [];
  const cut = s.search(/[\\∖]/);
  if (cut >= 0) {
    const m = /^\{(.*)\}$/.exec(s.slice(cut + 1)), xs = m ? commas(m[1]).map(end) : [];
    if (!m || !xs.length || xs.some(x => !x)) return { err: 'After \\ list the numbers to leave out, like \\ {0}.' };
    minus = xs; s = s.slice(0, cut);
  }
  const out = { pieces: [], list: [], minus, dp: 0, uses };
  for (const part of s.split(/∪|(?<=[\])}])(?:U|u|or)(?=[[({])/)) {
    let m = /^([[(])(.+)([\])])$/.exec(part), ends = m && commas(m[2]);
    if (m && ends.length === 2) {
      const lo = end(ends[0]), hi = end(ends[1]);
      if (!lo || !hi) return { err: `In ${part}, "${!lo ? ends[0] : ends[1]}" isn't math I can read.` };
      if (lo.x != null && hi.x != null && lo.x > hi.x) return { err: `In ${part} the smaller number goes first.` };
      out.pieces.push({ lo, hi, lo_: m[1] === '(', hi_: m[3] === ')' });
      out.dp = Math.max(out.dp, decimals(ends[0]), decimals(ends[1]));
      continue;
    }
    m = /^\{(.+)\}$/.exec(part);
    if (m) {
      const xs = commas(m[1]).map(end);
      if (xs.every(Boolean)) { for (const x of xs) { out.list.push(x); out.dp = Math.max(out.dp, decimals(x.s)); } continue; }
    }
    return { err: part ? `"${part}" isn't an interval. Write it like [-10, 10] or (0, 5].` : 'Something is missing next to ∪.' };
  }
  return out;
}
// An end's number, with the values picked so far (sc: letter -> number). NaN when it can't be worked out.
function endAt(e, sc) {
  if (e.x != null) return e.x;
  try { const x = M.compile(e.m, { deg: false })(sc || {}); return Number.isFinite(x) ? x : NaN; } catch { return NaN; }
}
// Tidy as written: ∪ for U, a space after each comma.
const prettyIv = t => {
  const s = squeeze(t).replace(/∪|(?<=[\])}])(?:U|u|or)(?=[[({])/g, ' ∪ ').replace(/[\\∖]/g, ' \\ ');
  let d = 0, out = '';
  for (const c of s) { if ('([{'.includes(c)) d++; else if (')]}'.includes(c)) d--; out += c === ',' && d === 1 ? ', ' : c; }
  return out;
};
// Every value it can take, as whole numbers over 10^dp: how many, and the k-th. sc: the other variables' values.
function valuesOf(v, sc) {
  const iv = readIv(v.iv);
  if (iv.err) return null;
  const whole = v.set === 'Z' || v.set === 'N';
  const dp = whole ? 0 : Math.min(6, v.set === 'R' ? Math.max(1, iv.dp) : iv.dp), sc10 = Math.pow(10, dp);
  const at = x => Math.round(x * sc10 * 1e6) / 1e6;          // x on the grid (not always whole)
  const groups = [];
  for (const p of iv.pieces) {
    const lo = endAt(p.lo, sc), hi = endAt(p.hi, sc);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) continue;
    const L = at(lo), H = at(hi);
    const a = Number.isInteger(L) ? L + (p.lo_ ? 1 : 0) : Math.ceil(L), b = Number.isInteger(H) ? H - (p.hi_ ? 1 : 0) : Math.floor(H);
    if (b >= a) groups.push({ a, n: b - a + 1 });
  }
  for (const e of iv.list) { const x = endAt(e, sc), k = at(x); if (Number.isFinite(x) && Number.isInteger(k)) groups.push({ a: k, n: 1 }); }
  const out = new Set(iv.minus.map(e => at(endAt(e, sc))));
  const ok = k => !out.has(k) && (v.set !== 'N' || k >= 1);
  const n = groups.reduce((t, g) => t + g.n, 0);
  const kth = i => { for (const g of groups) { if (i < g.n) return g.a + i; i -= g.n; } return null; };
  return { n, sc: sc10, dec: dp > 0 || v.set === 'R', ok, kth };
}
export function pick(v, sc) {
  const vs = valuesOf(v, sc);
  if (!vs || !vs.n) return null;
  const one = nz => {
    const good = k => vs.ok(k) && (!nz || k !== 0);
    if (vs.n <= 4000) { const all = []; for (let i = 0; i < vs.n; i++) { const k = vs.kth(i); if (good(k)) all.push(k); } return all.length ? rat(all[Math.floor(Math.random() * all.length)], vs.sc) : null; }
    for (let t = 0; t < 200; t++) { const k = vs.kth(Math.floor(Math.random() * vs.n)); if (good(k)) return rat(k, vs.sc); }
    return null;
  };
  if (v.set === 'C') { const re = one(false), im = one(true); return re && im ? val(re, im, vs.dec) : null; }   // never just a real number
  const r = one(false);
  return r && val(r, R0, vs.dec);
}
// A dependent variable: worked out from the others (d = a^2 + b), not picked. f: its math, as typed.
export const isDep = v => typeof v.f === 'string';
// The letters a variable's interval, or a dependent one's math, uses.
export function varUses(v) {
  if (!isDep(v)) { const iv = readIv(v.iv); return iv.err ? [] : [...iv.uses]; }
  try { const r = M.parse(brk(v.f)); return r.ok && r.node ? [...M.letters(r.node)].filter(n => !(n in M.CONST)) : []; } catch { return []; }
}
// The order variables get their values in: each after the ones it uses. stuck: those that use each other (or
// themselves), which can't get one.
export function varOrder(vars) {
  const by = new Map(vars.map(v => [v.n, v])), done = new Set(), out = [], stuck = new Set();
  const usesOf = v => varUses(v).filter(n => by.has(n));
  let more = true;
  while (more) {
    more = false;
    for (const v of vars) if (!done.has(v.n) && usesOf(v).every(n => done.has(n) && n !== v.n)) { done.add(v.n); out.push(v); more = true; }
  }
  for (const v of vars) if (!done.has(v.n)) stuck.add(v.n);
  return { list: out, stuck };
}
export const numOf = v => (v && !v.im.n ? v.re.n / v.re.d : NaN);
// What's wrong with the letters a variable uses: one that isn't a variable, itself, or a loop.
function usesTrouble(v, vars) {
  const names = new Set(vars.map(x => x.n)), uses = varUses(v);
  for (const n of uses) {
    if (n === v.n) return `${shown(n)} can't use itself.`;
    if (!names.has(n) && !(n === 'i' && isDep(v))) return `${shown(n)} isn't a variable.`;
  }
  const all = vars.map(x => (x.n === v.n ? v : x)), st = varOrder(all).stuck;
  if (!st.has(v.n)) return '';
  // The loop it is in (each needing the next's value first), or the one it waits on that is in one.
  const usesOf = n => { const x = all.find(y => y.n === n); return x ? varUses(x).filter(m => names.has(m)) : []; };
  const path = (from, to, seen = new Set()) => { if (from === to && seen.size) return [to]; if (seen.has(from)) return null; seen.add(from); for (const m of usesOf(from)) { const p = path(m, to, seen); if (p) return [from, ...p]; } return null; };
  const loop = path(v.n, v.n);
  if (loop) return `${[...new Set(loop)].map(shown).join(' and ')} each need the other's value first.`;
  return `${shown(uses.find(n => st.has(n)))} has no value.`;
}
// What's wrong with a variable, if anything. vars: all the question's variables; env: their values now.
export function varTrouble(v, vars, env) {
  const sc = {};
  for (const [n, x] of env.vals) sc[n] = numOf(x);
  if (isDep(v)) {
    if (!v.f.trim()) return 'Type what it equals.';
    let r;
    try { r = M.parse(brk(v.f)); } catch { r = null; }
    if (!r || !r.ok || !r.node) return "That isn't math I can read yet.";
    const u = usesTrouble(v, vars);
    if (u) return u;
    const got = calcNode(v.f, { vals: env.vals, cx: env.cx });
    return got && isV(got) ? '' : "It can't be worked out with the values the others have now.";
  }
  const iv = readIv(v.iv);
  if (iv.err) return iv.err;
  const u = usesTrouble(v, vars);
  if (u) return u;
  for (const n of iv.uses) if (!Number.isFinite(sc[n])) return `${shown(n)} has no value yet.`;
  for (let t = 0; t < 3; t++) if (pick(v, sc)) return '';
  return `No ${{ Z: 'integer', N: 'natural number', R: 'real number', C: 'complex number' }[v.set]} fits here${iv.uses.size ? ' with the values the others have now' : ''}.`;
}
export const defKey = v => JSON.stringify(isDep(v) ? ['f', v.f] : [v.set, v.iv]);
// A variable's name: a letter, maybe with numbers or letters under it (a_1, b_12, a_n, h_{max}: a1 and b12 typed
// as in Desmos, a letter under one after _).
export const NAME = /^[A-Za-z](_[A-Za-z0-9]{1,8})?$/;
const SUBS = '₀₁₂₃₄₅₆₇₈₉';
const SUB_L = { a: 'ₐ', e: 'ₑ', h: 'ₕ', i: 'ᵢ', j: 'ⱼ', k: 'ₖ', l: 'ₗ', m: 'ₘ', n: 'ₙ', o: 'ₒ', p: 'ₚ', r: 'ᵣ', s: 'ₛ', t: 'ₜ', u: 'ᵤ', v: 'ᵥ', x: 'ₓ' };
// As words (a_12 is a₁₂, a_n is aₙ); one with a letter that has no small one under: h_{Q}.
export const shown = n => n.replace(/_([A-Za-z0-9]+)$/, (w, d) => {
  const s = [...d].map(c => (/[0-9]/.test(c) ? SUBS[c] : SUB_L[c]));
  return s.every(Boolean) ? s.join('') : `_{${d}}`;
});
export const asMath = n => n.replace(/_([A-Za-z0-9]+)$/, '_{$1}');
// A name as typed in the letter box: a1, a_1 or a₁ are all a_1; a_n, a_{n} or aₙ are a_n.
export const readName = t => {
  const s = String(t).trim().replace(/[₀-₉]/g, c => String(SUBS.indexOf(c))).replace(/[ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ]/g, c => Object.keys(SUB_L).find(k => SUB_L[k] === c));
  const m = /^([A-Za-z])\s*(?:_\s*\{?\s*([A-Za-z0-9]{1,8})\s*\}?|([0-9]*)|([A-Za-z0-9]{1,8}))$/.exec(s);
  if (!m) return null;
  const d = m[2] || m[3] || (m[4] && t !== s ? m[4] : '');   // a run of letters after one only when typed small (aₙ)
  if (m[4] && !d) return null;
  return d ? m[1] + '_' + d : m[1];
};
// The letters in some math (every branch of a tree's too).
export const varLetters = text => {
  const out = new Set();
  const read = t => { try { const r = M.parse(brk(t)); if (!r.ok || !r.node) return false; for (const n of M.letters(r.node)) if (NAME.test(n)) out.add(n); return true; } catch { return false; } };
  const s = String(text || '');
  if (!s.includes('⟪')) { read(s); return out; }
  // Each branch read on its own (its own splits as 1), and the math around them: a branch like + bx with a 0 by it.
  const blocks = [];
  const all = b => { blocks.push(b); for (const f of M.forksOf(b)) for (const q of f.blocks) all(q); };
  all(M.fromText(s));
  for (const b of blocks) {
    for (const f of M.forksOf(b)) { const pb = f.parent, at = pb.items.indexOf(f); if (at >= 0) pb.items.splice(at, 1, { t: 'c', v: '1' }); }
    const t = M.toText(b);
    if (t.trim()) read(t) || read('0' + t) || read(t + '0') || read('0' + t + '0');
  }
  return out;
};

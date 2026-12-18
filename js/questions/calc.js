// Calculating
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import { settle } from './trees.js?v=51';
import { M } from './core.js?v=51';
import { R0, rat, val } from './exact.js?v=51';
import { calls, fold, hasVar, isV, mapKids, ser, subst, tidy, tidyLite } from './substitute.js?v=51';

// ---------- calculating ----------
// A part to calculate, worked out as the calculator does: exactly when it can be (7, 3/4, 2i), as a decimal when not
// (√8 is 2.8284), and with other letters in it (x), as far as it goes (2a x with a = 3 is 6x). Null: not math.
export const brk = t => String(t).replace(/⟦/g, '(').replace(/⟧/g, ')');
export function calcNode(text, env) {
  let r;
  try { r = M.parse(brk(text)); } catch { return null; }
  if (!r.ok || !r.node) return null;
  const n0 = calls(r.node, env), n = tidy(fold(n0, env, true));
  if (isV(n)) return n;
  const free = [...M.letters(n0)].filter(x => !env.vals.has(x) && !(x in M.CONST) && !(x === 'i' && env.cx));
  if (free.length || n0.t === 'rel' || n0.t === 'cmp') return n;
  const sc = {};
  for (const [k, v] of env.vals) sc[k] = v.im.n ? NaN : v.re.n / v.re.d;
  let x;
  try { x = M.compile(n0, { deg: false })(sc); } catch { return n; }
  if (!Number.isFinite(x)) return n;
  const q = rat(Math.round(x * 1e4), 1e4);
  return q ? { t: 'val', v: val(q, R0, true) } : n;
}
// Each part to calculate, worked out; in the math it is a stand-in letter (Q₉₀₀₁...) that parts maps to what it is.
function calcOut(t, env, parts) {
  const R = M.fromText(t);
  const go = b => {
    for (let k = 0; k < b.items.length; k++) {
      const x = b.items[k];
      if (x.t === 'c') continue;
      if (x.t !== 'calc') { for (const q of x.blocks) go(q); continue; }
      const got = calcNode(M.toText(x.blocks[0]), env);
      let put = x.blocks[0].items;
      if (got) { const name = 'Q_' + (9001 + parts.size); parts.set(name, got); put = M.fromText('Q_{' + name.slice(2) + '}').items; }
      b.items.splice(k, 1, ...put);
      for (const y of put) if (y.t !== 'c') y.parent = b;
      k += put.length - 1;
    }
  };
  go(R);
  return M.toText(R);
}
function putParts(n, parts) {
  if (!n || typeof n !== 'object') return n;
  if (n.t === 'var' && parts.has(n.n)) return parts.get(n.n);
  return mapKids(n, c => putParts(c, parts));
}
// Math with the variables' values in it (and a branch picked at each split: key says which math this is, so it is
// picked the same way until New numbers). work: all of it worked out (a graph's lines); otherwise the numbers are put
// in and tidied, and only the parts to calculate are worked out.
export function fill(text, env, work, key = '') {
  let t = String(text || '');
  if (t.includes('⟪')) {
    // env.taken, if there: math by math, the branches this version took.
    let tk = null;
    if (env.taken) { if (!env.taken.has(key)) env.taken.set(key, new Set()); tk = env.taken.get(key); }
    t = settle(t, env.seed, key, null, env.pins && env.pins.get(key), tk);
  }
  const parts = new Map();
  if (t.includes('⟦')) t = calcOut(t, env, parts);
  if (!t.trim() || (!env.vals.size && !parts.size)) return t;
  let r;
  try { r = M.parse(t); } catch { return t; }
  if (!r.ok || !r.node) return t;
  let n = calls(r.node, env);
  if (!hasVar(n, env) && !parts.size) return t;
  n = putParts(n, parts);
  n = work ? tidy(fold(n, env)) : tidyLite(subst(n, env));
  return ser(n).s;
}

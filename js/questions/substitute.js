// Putting values into math
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import { isReal, numVal, R0, R1, vadd, val, vdiv, vfact, vfn, vmul, vneg, vpow, vsub } from './exact.js?v=50';
import { asMath } from './variables.js?v=50';

// ---------- putting values into math ----------
// MathKit reads the math into a tree; the letters that are variables get their values, then (for a graph's lines,
// and parts to calculate) every part made only of numbers and variables is worked out, and it is tidied: 1x is x,
// + −3 is − 3, 0x goes. Then it is written back as text the math editor reads.
const KIDS = ['a', 'b', 'pw', 'base'], LISTS = ['args', 'items'];
function walkT(n, f) {
  if (!n || typeof n !== 'object') return;
  f(n);
  for (const k of KIDS) if (n[k]) walkT(n[k], f);
  for (const k of LISTS) if (n[k]) for (const c of n[k]) walkT(c, f);
  if (n.rows) for (const r of n.rows) { walkT(r.v, f); if (r.c) walkT(r.c, f); }
}
export function mapKids(n, f) {
  const m = { ...n };
  for (const k of KIDS) if (n[k]) m[k] = f(n[k]);
  for (const k of LISTS) if (n[k]) m[k] = n[k].map(f);
  if (n.rows) m.rows = n.rows.map(r => ({ v: f(r.v), c: r.c ? f(r.c) : null }));
  return m;
}
export const hasVar = (n, env) => { let hit = false; walkT(n, m => { if (m.t === 'var' && env.vals.has(m.n)) hit = true; }); return hit; };
// a(x + 1), with a a variable, is a times (x + 1), not a function.
export function calls(n, env) {
  if (!n || typeof n !== 'object') return n;
  // a(x - h)^2 with a a variable is a times (x - h)^2, not (a(x - h))^2.
  if ((n.t === 'pow' || n.t === 'fact') && n.a && n.a.t === 'call' && env.vals.has(n.a.n) && n.a.args.length === 1) {
    const inner = { ...n, a: { t: 'paren', a: calls(n.a.args[0], env) }, ...(n.t === 'pow' ? { b: calls(n.b, env) } : {}) };
    return { t: 'mul', a: { t: 'var', n: n.a.n }, b: inner, imp: true };
  }
  if (n.t === 'call' && env.vals.has(n.n)) {
    const inner = n.args.length === 1 ? { t: 'paren', a: calls(n.args[0], env) } : { t: 'tuple', items: n.args.map(c => calls(c, env)) };
    return { t: 'mul', a: { t: 'var', n: n.n }, b: inner, imp: true };
  }
  return mapKids(n, c => calls(c, env));
}
function ev(n, env) {
  if (!n) return null;
  switch (n.t) {
    case 'num': return numVal(n.s != null ? n.s : n.v);
    case 'val': return n.v;
    case 'var': return env.vals.get(n.n) || (n.n === 'i' && env.cx ? val(R0, R1) : null);
    case 'neg': { const a = ev(n.a, env); return a && vneg(a); }
    case 'paren': return ev(n.a, env);
    case 'add': case 'sub': case 'mul': case 'div': case 'pow': {
      const a = ev(n.a, env), b = a && ev(n.b, env);
      if (!b) return null;
      return n.t === 'add' ? vadd(a, b) : n.t === 'sub' ? vsub(a, b) : n.t === 'mul' ? vmul(a, b) : n.t === 'div' ? vdiv(a, b) : vpow(a, b);
    }
    case 'abs': { const a = ev(n.a, env); return a && vfn('abs', [a]); }
    case 'fact': { const a = ev(n.a, env); return a && vfact(a); }
    case 'fn': {
      if (n.base) return null;
      const args = n.args.map(x => ev(x, env));
      if (args.some(x => !x)) return null;
      const f = vfn(n.n, args);
      if (!f || !n.pw) return f;
      const p = ev(n.pw, env);
      return p && vpow(f, p);
    }
    default: return null;
  }
}
// all: numbers alone are worked out too (2 + 3 is 5), as a calculator does.
export function fold(n, env, all = false) {
  if (!n || typeof n !== 'object') return n;
  if (n.t !== 'rel' && n.t !== 'cmp' && n.t !== 'num' && (all || hasVar(n, env))) { const v = ev(n, env); if (v) return { t: 'val', v }; }
  return mapKids(n, c => fold(c, env, all));
}
export function subst(n, env) {
  if (!n || typeof n !== 'object') return n;
  if (n.t === 'var' && env.vals.has(n.n)) return { t: 'val', v: env.vals.get(n.n) };
  return mapKids(n, c => subst(c, env));
}
export const isV = n => !!n && n.t === 'val';
const isZero = n => isV(n) && n.v.re.n === 0 && n.v.im.n === 0;
const isOne = n => isV(n) && isReal(n.v) && n.v.re.n === 1 && n.v.re.d === 1;
const isMinusOne = n => isV(n) && isReal(n.v) && n.v.re.n === -1 && n.v.re.d === 1;
// Starts with a minus: −3, −2i, −x, −3x.
function negLike(n) {
  if (!n) return false;
  if (isV(n)) return isReal(n.v) ? n.v.re.n < 0 : n.v.re.n === 0 && n.v.im.n < 0;
  if (n.t === 'neg') return true;
  if (n.t === 'mul' || n.t === 'div') return negLike(n.a);
  return false;
}
function negate(n) {
  if (isV(n)) return { t: 'val', v: vneg(n.v) };
  if (n.t === 'neg') return n.a;
  if (n.t === 'mul' || n.t === 'div') { const a = negate(n.a); return n.t === 'mul' && isOne(a) ? n.b : { ...n, a }; }
  return { t: 'neg', a: n };
}
// A product: its numbers multiplied together and put in front (2·a·x with a = 3 is 6x), when one came from a variable.
function tidyMul(n) {
  const fs = [];
  const flat = m => { if (m.t === 'mul') { flat(m.a); flat(m.b); } else fs.push(m); };
  flat(n);
  if (!fs.some(isV)) return n;
  let k = null;
  const rest = [];
  for (const f of fs) {
    const v = isV(f) ? f.v : f.t === 'num' ? numVal(f.s != null ? f.s : f.v) : null;
    if (!v) { rest.push(f); continue; }
    k = k ? vmul(k, v) : v;
    if (!k) return n;
  }
  if (!rest.length || (k.re.n === 0 && k.im.n === 0)) return { t: 'val', v: k };
  const body = rest.reduce((a, b) => ({ t: 'mul', a, b, imp: true }));
  const kv = { t: 'val', v: k };
  if (isOne(kv)) return body;
  if (isMinusOne(kv)) return { t: 'neg', a: body };
  return { t: 'mul', a: kv, b: body, imp: true };
}
export function tidy(n, one = false) {
  if (!n || typeof n !== 'object') return n;
  if (!one) n = mapKids(n, tidy);
  switch (n.t) {
    case 'paren': return isV(n.a) || n.a.t === 'var' || n.a.t === 'paren' ? n.a : n;
    case 'neg': return isV(n.a) ? { t: 'val', v: vneg(n.a.v) } : n.a.t === 'neg' ? n.a.a : n;
    case 'add':
      if (isZero(n.b)) return n.a;
      if (isZero(n.a)) return n.b;
      return negLike(n.b) ? { t: 'sub', a: n.a, b: negate(n.b) } : n;
    case 'sub':
      if (isZero(n.b)) return n.a;
      if (isZero(n.a)) return tidy({ t: 'neg', a: n.b });
      return negLike(n.b) ? { t: 'add', a: n.a, b: negate(n.b) } : n;
    case 'mul': return tidyMul(n);
    case 'div': return isOne(n.b) ? n.a : n;
    case 'pow': return isOne(n.b) ? n.a : isZero(n.b) && !isZero(n.a) ? { t: 'val', v: val(R1) } : n;
    default: return n;
  }
}
// Tidied, with nothing worked out: signs (+ −3 is − 3), 1x is x, −1x is −x, 0x goes, x¹ is x. Numbers aren't put
// together: a + b stays 3 + 4, and 2a is 2·3.
export function tidyLite(n) {
  if (!n || typeof n !== 'object') return n;
  n = mapKids(n, tidyLite);
  if (n.t !== 'mul') return n.t === 'paren' || n.t === 'neg' || n.t === 'add' || n.t === 'sub' || n.t === 'div' || n.t === 'pow'
    ? (n.t === 'pow' ? (isOne(n.b) ? n.a : n) : tidy(n, true)) : n;
  const fs = [];
  const flat = m => { if (m.t === 'mul') { flat(m.a); flat(m.b); } else fs.push(m); };
  flat(n);
  const nums = fs.filter(f => isV(f) || f.t === 'num');
  if (nums.length !== 1 || !isV(nums[0]) || fs.length < 2) return n;
  const k = nums[0], rest = fs.filter(f => f !== k), body = rest.reduce((a, b) => ({ t: 'mul', a, b, imp: true }));
  if (isZero(k)) return k;
  if (isOne(k)) return body;
  if (isMinusOne(k)) return { t: 'neg', a: body };
  return n;
}
// Text the math editor reads. p: how tightly it holds together (for brackets): 0 and/or, 1 = < >, 2 a sum or
// something with a minus in front, 3 a product, 4 a power, 5 one piece. u: a minus in front of a product (−3x),
// which can lead a product without brackets.
const T = (s, p, u = false) => ({ s, p, neg: s[0] === '-', u });
const wrap = (x, need) => (need ? '(' + x.s + ')' : x.s);
const unp = n => (n && n.t === 'paren' ? n.a : n);
function ratText(r, dec) {
  const sg = r.n < 0 ? '-' : '', n = Math.abs(r.n);
  if (r.d === 1) return sg + n;
  if (dec) {
    let d = r.d;
    while (d % 2 === 0) d /= 2;
    while (d % 5 === 0) d /= 5;
    return sg + String(+(n / r.d).toFixed(d === 1 ? 10 : 4));
  }
  return sg + `{(${n})/(${r.d})}`;
}
export function serVal(v) {
  const { re, im } = v;
  if (!im.n) { const s = ratText(re, v.dec); return T(s, s[0] === '-' ? 2 : 5, true); }
  const ia = { n: Math.abs(im.n), d: im.d }, it = (ia.n === 1 && ia.d === 1 ? '' : ratText(ia, v.dec)) + 'i';
  if (!re.n) return T((im.n < 0 ? '-' : '') + it, im.n < 0 ? 2 : it === 'i' ? 5 : 3, true);
  return T(ratText(re, v.dec) + (im.n < 0 ? '-' : '+') + it, 2);
}
export function ser(n) {
  if (!n) return T('', 5);
  switch (n.t) {
    case 'num': return T(n.s != null ? n.s : String(n.v), 5);
    case 'val': return serVal(n.v);
    case 'var': return T(asMath(n.n), 5);
    case 'neg': { const a = ser(n.a); return T('-' + wrap(a, a.p < 3 || a.neg), 2, true); }
    case 'add': case 'sub': {
      const a = ser(n.a), b = ser(n.b);
      if (n.t === 'add') return T(wrap(a, a.p < 2) + '+' + wrap(b, b.p < 2 || b.neg), 2);
      return T(wrap(a, a.p < 2) + '-' + wrap(b, b.p <= 2 || b.neg), 2); }
    case 'mul': {
      const a = ser(n.a), b = ser(n.b);
      const left = a.p >= 3 || (a.p === 2 && a.u) ? a.s : '(' + a.s + ')', right = wrap(b, b.p < 3 || b.neg);
      const l = left.slice(-1), r = right[0];
      let op = '';
      if (!n.imp || /[0-9.{]/.test(r)) op = '*';
      else if (/[A-Za-z]/.test(l) && /[A-Za-z]/.test(r)) op = ' ';
      const s = left + op + right;
      return s[0] !== '-' ? T(s, 3) : T(s, 2, true);
    }
    case 'div': return T(`{(${ser(unp(n.a)).s})/(${ser(unp(n.b)).s})}`, 5);
    case 'pow': {
      const a = ser(n.a), e = ser(unp(n.b));
      return T(wrap(a, a.p < 5 || a.neg) + (/^(\d+|[A-Za-z])$/.test(e.s) ? '^' + e.s : '^(' + e.s + ')'), 4);
    }
    case 'paren': return n.a && n.a.t === 'div' ? ser(n.a) : T('(' + ser(n.a).s + ')', 5);
    case 'abs': return T('abs(' + ser(n.a).s + ')', 5);
    case 'fact': { const a = ser(n.a); return T(wrap(a, a.p < 5 || a.neg) + '!', 4); }
    case 'tuple': return T('(' + n.items.map(x => ser(x).s).join(',') + ')', 5);
    case 'call': return T(n.n + '(' + n.args.map(x => ser(x).s).join(',') + ')', 5);
    case 'fn': {
      const args = n.args.map(x => ser(x).s);
      if (n.n === 'abs' || n.n === 'sqrt') return T(n.n + '(' + args[0] + ')', 5);
      let s = n.n;
      if (n.base) s += '_{' + ser(n.base).s + '}';
      if (n.pw) { const e = ser(n.pw); s += /^\d+$/.test(e.s) ? '^' + e.s : '^(' + e.s + ')'; }
      return T(s + '(' + args.join(',') + ')', 5);
    }
    case 'rel': return T(ser(n.a).s + n.op + ser(n.b).s, 1);
    case 'cmp': { let s = ser(n.items[0]).s; n.ops.forEach((o, i) => { s += o + ser(n.items[i + 1]).s; }); return T(s, 1); }
    case 'and': case 'or': return T(ser(n.a).s + ' ' + n.t + ' ' + ser(n.b).s, 0);
    case 'pw': return T('cases(' + n.rows.map(r => ser(r.v).s + ':' + (r.c ? ser(r.c).s : '')).join(';') + ')', 5);
    default: return T('', 5);
  }
}

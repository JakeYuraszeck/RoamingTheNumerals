// Exact numbers: fractions, and complex numbers made of them
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import './core.js?v=50';

// ---------- exact numbers: fractions, and complex numbers made of them ----------
const BIG = Number.MAX_SAFE_INTEGER, LIM = 1e9;
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
const mm = (x, y) => { const p = x * y; return Math.abs(p) <= BIG ? p : NaN; };
export function rat(n, d = 1) {
  if (!Number.isInteger(n) || !Number.isInteger(d) || !d) return null;
  if (d < 0) { n = -n; d = -d; }
  const g = gcd(n, d);
  n /= g; d /= g;
  return Math.abs(n) > LIM || d > LIM ? null : { n, d };
}
export const R0 = { n: 0, d: 1 }, R1 = { n: 1, d: 1 };
const rneg = a => a && { n: -a.n, d: a.d };
export const radd = (a, b) => (a && b ? rat(mm(a.n, b.d) + mm(b.n, a.d), mm(a.d, b.d)) : null);
export const rsub = (a, b) => radd(a, rneg(b));
export const rmul = (a, b) => (a && b ? rat(mm(a.n, b.n), mm(a.d, b.d)) : null);
export const rdiv = (a, b) => (a && b && b.n ? rat(mm(a.n, b.d), mm(a.d, b.n)) : null);
// A value: { re, im, dec (it came from a decimal: show it as one) }.
export const val = (re, im = R0, dec = false) => (re && im ? { re, im, dec: !!dec } : null);
export const isReal = v => v.im.n === 0;
const whole = v => isReal(v) && v.re.d === 1;
const vnum = v => v.re.n / v.re.d;
export const vneg = a => val(rneg(a.re), rneg(a.im), a.dec);
export const vadd = (a, b) => val(radd(a.re, b.re), radd(a.im, b.im), a.dec || b.dec);
export const vsub = (a, b) => val(rsub(a.re, b.re), rsub(a.im, b.im), a.dec || b.dec);
export const vmul = (a, b) => val(rsub(rmul(a.re, b.re), rmul(a.im, b.im)), radd(rmul(a.re, b.im), rmul(a.im, b.re)), a.dec || b.dec);
export function vdiv(a, b) {
  const q = radd(rmul(b.re, b.re), rmul(b.im, b.im));
  if (!q || !q.n) return null;
  const t = vmul(a, val(b.re, rneg(b.im)));
  return t && val(rdiv(t.re, q), rdiv(t.im, q), a.dec || b.dec);
}
function vpowInt(a, k) {
  if (Math.abs(k) > 64) return null;
  if (k === 0) return a.re.n === 0 && a.im.n === 0 ? null : val(R1, R0, a.dec);
  let r = val(R1, R0, a.dec);
  for (let i = 0; i < Math.abs(k); i++) { r = vmul(r, a); if (!r) return null; }
  return k < 0 ? vdiv(val(R1, R0, a.dec), r) : r;
}
// The k-th root of a whole number, when it is a whole number (odd roots of negatives too).
function iroot(n, k) {
  if (n < 0) { if (k % 2 === 0) return null; const r = iroot(-n, k); return r == null ? null : -r; }
  const r = Math.round(Math.pow(n, 1 / k));
  for (const c of [r - 1, r, r + 1]) if (c >= 0 && Math.pow(c, k) === n) return c;
  return null;
}
function vroot(a, k) {
  if (!a || !isReal(a) || !Number.isInteger(k) || k < 1 || k > 12) return null;
  const n = iroot(a.re.n, k), d = iroot(a.re.d, k);
  return n == null || d == null ? null : val(rat(n, d), R0, a.dec);
}
export function vpow(a, b) {
  if (!isReal(b)) return null;
  if (b.re.d === 1) return vpowInt(a, b.re.n);
  const r = vroot(a, b.re.d);                // 8^(2/3): the root, then the power
  return r && vpowInt(r, b.re.n);
}
export function vfact(a) {
  if (!whole(a) || a.re.n < 0 || a.re.n > 18) return null;
  let r = 1;
  for (let i = 2; i <= a.re.n; i++) r *= i;
  return val(rat(r));
}
// The functions worked out exactly; any other (sin, ln...) stays as it is, with the numbers put in.
export function vfn(n, args) {
  const a = args[0], real = args.every(isReal);
  switch (n) {
    case 'sqrt': return vroot(a, 2);
    case 'cbrt': return vroot(a, 3);
    case 'nthroot': return whole(args[0]) ? vroot(args[1], args[0].re.n) : null;
    case 'abs': return isReal(a) ? val(a.re.n < 0 ? rneg(a.re) : a.re, R0, a.dec) : vroot(val(radd(rmul(a.re, a.re), rmul(a.im, a.im))), 2);
    case 'floor': case 'ceil': case 'round': return isReal(a) ? val(rat(Math[n](vnum(a)))) : null;
    case 'sign': return isReal(a) ? val(rat(Math.sign(a.re.n))) : null;
    case 'min': case 'max': {
      if (!real) return null;
      let best = a;
      for (const x of args) if (n === 'min' ? vnum(x) < vnum(best) : vnum(x) > vnum(best)) best = x;
      return best;
    }
    case 'mod': {
      const [p, q] = args;
      if (!whole(p) || !whole(q) || !q.re.n) return null;
      return val(rat(p.re.n - q.re.n * Math.floor(p.re.n / q.re.n)));
    }
    case 'nCr': case 'nPr': {
      const [p, q] = args;
      if (!whole(p) || !whole(q) || p.re.n < 0 || p.re.n > 60 || q.re.n < 0) return null;
      const N = p.re.n, K = q.re.n;
      if (K > N) return val(R0);
      let r = R1;
      for (let i = 1; i <= K; i++) r = n === 'nCr' ? rdiv(rmul(r, rat(N - K + i)), rat(i)) : rmul(r, rat(N - i + 1));
      return r && val(r);
    }
    default: return null;
  }
}
export function numVal(s) {
  const m = /^(\d*)\.?(\d*)$/.exec(String(s));
  if (!m || (!m[1] && !m[2]) || m[1].length + m[2].length > 15) return null;
  const r = rat(parseInt((m[1] || '0') + m[2], 10), Math.pow(10, m[2].length));
  return r && val(r, R0, m[2].length > 0);
}

/* Roaming the Numerals: making questions, on the teacher's Resources page (Make a question).
 *
 * A question is a small sheet with text boxes and graphs on it. A text box is typed in the board's text font; $ starts
 * a math box in it, which types the way the calculator and the graph do (mathedit.js). $ again, → at its end, Enter
 * or Esc goes back out to the text. A graph is the board's graph (widgets.js draws it): its lines are typed in the
 * panel beside the sheet, and it is kept as a still picture or stays a graph to move around.
 *
 * Letters can be made variables. An independent one takes its value from ℤ, ℕ, ℝ or ℂ, in a range (intervals and
 * lists joined by ∪, maybe leaving some out); each end is typed as on the calculator, with functions and other variables
 * in it ([1, 2a], (0, √b]). A dependent one is worked out from the others (d = a² + b). Each gets its value after the
 * ones it uses; each time the question is made, they get new values. A math box puts the numbers in, tidied (a + b is 3 + 4, + −3 is − 3, 1x is x, 0x goes),
 * and works out the parts marked to calculate (Calculate: ⟦a + b⟧ is 7; exact when it can be, a decimal when not; a
 * part with other letters in it is worked out as far as it goes). A graph's lines always work out what they can.
 *
 * Part of the math can be a probability tree: the part branches into other ways it can go (and a branch can branch
 * again), each with its chance. Chances start even at each split. Each time the question is made, a branch is picked at
 * every split. The tree is made in a window of its own (Probability tree, beside the math box being typed in).
 *
 * Math in a text box can go in a graph as a line (Graph it, or + From the math in the graph's panel): the line follows
 * the math as it changes, and picks the same branches, until the line is changed itself.
 *
 * Kept in Classroom Data/questions.json: { v: 1, questions: [{ id, name, tags, created, updated, h, vars, items }] }
 *   vars:  [{ n (the letter), set: Z N R C, iv: where its values come from, in interval notation ('[-10, 0) ∪ (0, 10]') }
 *          or, dependent, { n, f: the math it equals }]
 *   items: a text box { id, k: 't', x, y, w, fs, al (c, r: lines centered or to the right), runs: ['text', { m: math, id }] }
 *          (math with a tree in it has each split as ⟪branch¦branch⟫, a chance that was set as ⦃1/4⦄ at its branch's start,
 *          then a description as ⦗…⦘; a part to calculate is ⟦…⟧)
 *          a graph    { id, k: 'g', x, y, w, h, still (1: a picture), wg (the graph's own state, as on the board),
 *                       links ({ line id: the id of the math it follows }) }
 *
 * Questions can have tags, and a board's Library (teach.js) finds them by name or tag, makes a version, and puts it
 * on the board: version(q, m) makes one, view(ver, width) shows it, boardParts(ver) is what the board takes.
 *
 *   window.RTNQuestions.mount(box, { load, save, ask, askText, toast, count, tags (get, set) -> a tag box })
 */
(() => {
  'use strict';
  const M = window.MathKit, WG = window.RTNWidgets, G = WG && WG.graph;
  if (!M || !M.Editor) return;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const fin = (v, d) => (v !== '' && v != null && Number.isFinite(+v) ? +v : d);
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v);
    for (const k of kids) if (k != null) e.append(k instanceof Node ? k : String(k));
    return e;
  };
  const uid = () => Math.random().toString(36).slice(2, 10);
  const dpr = () => clamp(window.devicePixelRatio || 1, 1, 3);
  const INK = '#1d1b2e', MAG = '#980453';
  const SHEET_W = 720;
  const SIZES = [14, 16, 18, 20, 22, 24, 28, 32, 40];
  const ALIGN = { c: 'center', r: 'right' };            // a text box's lines: left unless it says so
  const GO = { host: true };

  // ---------- exact numbers: fractions, and complex numbers made of them ----------
  const BIG = Number.MAX_SAFE_INTEGER, LIM = 1e9;
  const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a || 1; };
  const mm = (x, y) => { const p = x * y; return Math.abs(p) <= BIG ? p : NaN; };
  function rat(n, d = 1) {
    if (!Number.isInteger(n) || !Number.isInteger(d) || !d) return null;
    if (d < 0) { n = -n; d = -d; }
    const g = gcd(n, d);
    n /= g; d /= g;
    return Math.abs(n) > LIM || d > LIM ? null : { n, d };
  }
  const R0 = { n: 0, d: 1 }, R1 = { n: 1, d: 1 };
  const rneg = a => a && { n: -a.n, d: a.d };
  const radd = (a, b) => (a && b ? rat(mm(a.n, b.d) + mm(b.n, a.d), mm(a.d, b.d)) : null);
  const rsub = (a, b) => radd(a, rneg(b));
  const rmul = (a, b) => (a && b ? rat(mm(a.n, b.n), mm(a.d, b.d)) : null);
  const rdiv = (a, b) => (a && b && b.n ? rat(mm(a.n, b.d), mm(a.d, b.n)) : null);
  // A value: { re, im, dec (it came from a decimal: show it as one) }.
  const val = (re, im = R0, dec = false) => (re && im ? { re, im, dec: !!dec } : null);
  const isReal = v => v.im.n === 0;
  const whole = v => isReal(v) && v.re.d === 1;
  const vnum = v => v.re.n / v.re.d;
  const vneg = a => val(rneg(a.re), rneg(a.im), a.dec);
  const vadd = (a, b) => val(radd(a.re, b.re), radd(a.im, b.im), a.dec || b.dec);
  const vsub = (a, b) => val(rsub(a.re, b.re), rsub(a.im, b.im), a.dec || b.dec);
  const vmul = (a, b) => val(rsub(rmul(a.re, b.re), rmul(a.im, b.im)), radd(rmul(a.re, b.im), rmul(a.im, b.re)), a.dec || b.dec);
  function vdiv(a, b) {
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
  function vpow(a, b) {
    if (!isReal(b)) return null;
    if (b.re.d === 1) return vpowInt(a, b.re.n);
    const r = vroot(a, b.re.d);                // 8^(2/3): the root, then the power
    return r && vpowInt(r, b.re.n);
  }
  function vfact(a) {
    if (!whole(a) || a.re.n < 0 || a.re.n > 18) return null;
    let r = 1;
    for (let i = 2; i <= a.re.n; i++) r *= i;
    return val(rat(r));
  }
  // The functions worked out exactly; any other (sin, ln...) stays as it is, with the numbers put in.
  function vfn(n, args) {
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
  function numVal(s) {
    const m = /^(\d*)\.?(\d*)$/.exec(String(s));
    if (!m || (!m[1] && !m[2]) || m[1].length + m[2].length > 15) return null;
    const r = rat(parseInt((m[1] || '0') + m[2], 10), Math.pow(10, m[2].length));
    return r && val(r, R0, m[2].length > 0);
  }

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
  function mapKids(n, f) {
    const m = { ...n };
    for (const k of KIDS) if (n[k]) m[k] = f(n[k]);
    for (const k of LISTS) if (n[k]) m[k] = n[k].map(f);
    if (n.rows) m.rows = n.rows.map(r => ({ v: f(r.v), c: r.c ? f(r.c) : null }));
    return m;
  }
  const hasVar = (n, env) => { let hit = false; walkT(n, m => { if (m.t === 'var' && env.vals.has(m.n)) hit = true; }); return hit; };
  // a(x + 1), with a a variable, is a times (x + 1), not a function.
  function calls(n, env) {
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
  function fold(n, env, all = false) {
    if (!n || typeof n !== 'object') return n;
    if (n.t !== 'rel' && n.t !== 'cmp' && n.t !== 'num' && (all || hasVar(n, env))) { const v = ev(n, env); if (v) return { t: 'val', v }; }
    return mapKids(n, c => fold(c, env, all));
  }
  function subst(n, env) {
    if (!n || typeof n !== 'object') return n;
    if (n.t === 'var' && env.vals.has(n.n)) return { t: 'val', v: env.vals.get(n.n) };
    return mapKids(n, c => subst(c, env));
  }
  const isV = n => !!n && n.t === 'val';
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
  function tidy(n, one = false) {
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
  function tidyLite(n) {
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
  function serVal(v) {
    const { re, im } = v;
    if (!im.n) { const s = ratText(re, v.dec); return T(s, s[0] === '-' ? 2 : 5, true); }
    const ia = { n: Math.abs(im.n), d: im.d }, it = (ia.n === 1 && ia.d === 1 ? '' : ratText(ia, v.dec)) + 'i';
    if (!re.n) return T((im.n < 0 ? '-' : '') + it, im.n < 0 ? 2 : it === 'i' ? 5 : 3, true);
    return T(ratText(re, v.dec) + (im.n < 0 ? '-' : '+') + it, 2);
  }
  function ser(n) {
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
  // ---------- probability trees: part of the math branches, each branch with its chance ----------
  // In the math each split is ⟪branch¦branch¦…⟫ (mathedit.js reads it into a part that branches). A branch's chance is
  // as typed (1/4, 0.25 or 25%), or not set: the branches not set share what's left evenly. Each time the question is
  // made, one branch is picked at each split, by those chances (and then at each split inside that branch).
  function readChance(t) {
    let s = String(t == null ? '' : t).replace(/\s+/g, '');
    const pct = s.endsWith('%');
    if (pct) s = s.slice(0, -1);
    const m = /^(\d{1,9})\/(\d{1,9})$/.exec(s), v = m ? null : numVal(s);
    let r = m ? rat(+m[1], +m[2]) : v && v.re;
    if (r && pct) r = rdiv(r, rat(100));
    return r && r.n >= 0 && r.n <= r.d ? r : null;
  }
  // Each branch's chance (exact), whether it was set, and what they all add to.
  function chances(ps) {
    const got = ps.map(t => (t == null ? null : readChance(t)));
    let sum = R0, blank = 0;
    for (const r of got) { if (r) sum = radd(sum, r) || sum; else blank++; }
    const left = rsub(R1, sum);
    const each = blank ? (left && left.n > 0 ? rdiv(left, rat(blank)) : R0) : null;
    const out = got.map(r => r || each);
    const total = out.reduce((a, r) => radd(a, r) || a, R0);
    return { ps: out, set: got.map(r => !!r), total, ok: total.n === total.d };
  }
  const psOf = f => (f.p && f.p.length === f.blocks.length ? f.p : f.blocks.map(() => null));
  const ratStr = r => (r.d === 1 ? String(r.n) : `${r.n}/${r.d}`);
  // A random number from 0 to 1, the same each time for the same seed and key (so a version stays as it is).
  function seeded(seed, key) {
    let h = (seed >>> 0) ^ 0x9e3779b9;
    for (const c of String(key)) h = Math.imul(h ^ c.charCodeAt(0), 2654435761);
    return () => {
      h = (h + 0x6d2b79f5) | 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // Picks a branch at every split (in place). picks, if given, gets each pick's chance (scaled, if they don't add to 1).
  function settleBlock(b, rnd, picks) {
    for (let k = 0; k < b.items.length; k++) {
      const x = b.items[k];
      if (x.t === 'c') continue;
      if (x.t !== 'fk') { for (const q of x.blocks) settleBlock(q, rnd, picks); continue; }
      const ch = chances(psOf(x)), w = ch.ps.map(r => r.n / r.d), tot = w.reduce((a, v) => a + v, 0);
      const at = rnd() * (tot > 0 ? tot : w.length);
      let j = 0;
      for (let acc = 0; j < w.length - 1; j++) { acc += tot > 0 ? w[j] : 1; if (at < acc) break; }
      if (picks) picks.push(tot > 0 ? rdiv(ch.ps[j], ch.total) : rat(1, w.length));
      const q = x.blocks[j];
      settleBlock(q, rnd, picks);
      b.items.splice(k, 1, ...q.items);
      for (const y of q.items) if (y.t !== 'c') y.parent = b;
      k += q.items.length - 1;
    }
    return b;
  }
  // The math with its tree's branches picked (seed null: at random).
  function settle(text, seed, key, picks) {
    return M.toText(settleBlock(M.fromText(text), seed == null ? Math.random : seeded(seed, key), picks));
  }
  // ---------- calculating ----------
  // A part to calculate, worked out as the calculator does: exactly when it can be (7, 3/4, 2i), as a decimal when not
  // (√8 is 2.8284), and with other letters in it (x), as far as it goes (2a x with a = 3 is 6x). Null: not math.
  const brk = t => String(t).replace(/⟦/g, '(').replace(/⟧/g, ')');
  function calcNode(text, env) {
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
  function fill(text, env, work, key = '') {
    let t = String(text || '');
    if (t.includes('⟪')) t = settle(t, env.seed, key);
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

  // ---------- variables: where their values come from ----------
  // Written in interval notation: [-10, 10], (0, 5], a union [-10, 0) ∪ (0, 10] (U works for ∪), a list {1, 2, 5},
  // and \\ {0} to leave numbers out: [-10, 10] \\ {0}. An end (or a number in a list) can be math: [1, 2a], (0, sqrt(b)],
  // {a, a^2}: worked out with the other variables' values (each picked first), π and e. ℕ is 1, 2, 3, …; ℝ is picked
  // to the tenth, or finer when an end is written finer (0.25: hundredths); ℂ's real and imaginary parts both come from it.
  const SETS = { Z: 'ℤ', N: 'ℕ', R: 'ℝ', C: 'ℂ' };
  const SET_NAMES = { Z: 'ℤ  integers', N: 'ℕ  natural numbers', R: 'ℝ  real numbers', C: 'ℂ  complex (a + bi)' };
  const DEFAULTS = { Z: '[-10, 10]', N: '[1, 10]', R: '[-5, 5]', C: '[-5, 5]' };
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
  function readIv(text) {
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
  function pick(v, sc) {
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
  const isDep = v => typeof v.f === 'string';
  // The letters a variable's interval, or a dependent one's math, uses.
  function varUses(v) {
    if (!isDep(v)) { const iv = readIv(v.iv); return iv.err ? [] : [...iv.uses]; }
    try { const r = M.parse(brk(v.f)); return r.ok && r.node ? [...M.letters(r.node)].filter(n => !(n in M.CONST)) : []; } catch { return []; }
  }
  // The order variables get their values in: each after the ones it uses. stuck: those that use each other (or
  // themselves), which can't get one.
  function varOrder(vars) {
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
  const numOf = v => (v && !v.im.n ? v.re.n / v.re.d : NaN);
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
  function varTrouble(v, vars, env) {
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
  const defKey = v => JSON.stringify(isDep(v) ? ['f', v.f] : [v.set, v.iv]);
  // A variable's name: a letter, maybe with a number under it (a_1, b_12: typed a1 and b12, as in Desmos).
  const NAME = /^[A-Za-z](_[0-9]+)?$/;
  const SUBS = '₀₁₂₃₄₅₆₇₈₉';
  const shown = n => n.replace(/_([0-9]+)$/, (_, d) => [...d].map(c => SUBS[c]).join(''));   // a_12 is a₁₂
  const asMath = n => n.replace(/_([0-9]+)$/, '_{$1}');
  // A name as typed in the letter box: a1, a_1 or a₁ are all a_1.
  const readName = t => {
    const m = /^([A-Za-z])\s*_?\s*\{?\s*([0-9₀-₉]*)\s*\}?$/.exec(String(t).trim());
    if (!m) return null;
    const d = [...m[2]].map(c => SUBS.includes(c) ? String(SUBS.indexOf(c)) : c).join('');
    return d ? m[1] + '_' + d : m[1];
  };
  // The letters in some math (every branch of a tree's too).
  const varLetters = text => {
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

  // ---------- a math box: typed like the calculator and the graph, drawn on a little canvas ----------
  // A $ key that just left a math box: the same press can also arrive as typing, which mustn't start another.
  // Any other key first, and it's a new $.
  let dollarAt = 0;
  // Copying and pasting: text boxes and math carry their words and math (each math box whole, and how it's worked out).
  const CLIP = 'application/x-rtn-question';
  function readClip(e) {
    try { const j = JSON.parse(e.clipboardData.getData(CLIP) || 'null'); return j && Array.isArray(j.runs) ? { runs: cleanRuns(j.runs) } : null; } catch { return null; }
  }
  const mathsOf = runs => runs.filter(r => typeof r === 'object').map(r => r.m);
  const sameDollar = () => { const yes = !!dollarAt && performance.now() - dollarAt < 250; dollarAt = 0; return yes; };
  document.addEventListener('keydown', e => { if (e.key !== '$') dollarAt = 0; }, true);
  // o: { fs, block, minW, ro (only shown), put, hues (the colors of its parts that branch: see mathedit.js), change(f), open(f), close(f),
  //      key(k, f, e) -> true if used, branch(f, part) (given: dragging across some of it makes that part branch),
  //      forkClick(f, part) (a click on a part that branches) }
  // key gets the editor's leftover keys (Enter, Escape, ↑ ↓, Backspace, Tab), and 'out' ($), 'right' (→ at the end),
  // 'left' (← at the start).
  class MField {
    constructor(text, o = {}) {
      this.text = String(text || '');
      this.o = o;
      this.ed = null; this.inp = null;
      this.el = el('span', { class: 'qm-math' + (o.block ? ' block' : '') + (o.ro ? ' ro' : ''), contenteditable: o.ro ? null : 'false' });
      this.el._mf = this;
      this.cv = el('canvas', { 'aria-hidden': 'true' });
      this.el.append(this.cv);
      if (!o.ro) {
        this.el.title = 'Math: click to type in it';
        this.el.addEventListener('pointerdown', e => {
          if (e.button !== 0) return;
          e.preventDefault(); e.stopPropagation();
          const at = ev => { const r = this.cv.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
          // Where on the math, measured before opening it can move the page (its text box's tools show).
          const p0 = at(e);
          this.open({ x: p0[0], y: p0[1] });
          // Dragging selects (or, where it can, makes what's dragged across branch). A click on a part that branches.
          const ed = this.ed;
          ed.dragFrom(...p0);
          const mv = ev => { if (this.ed !== ed) return; ed.dragTo(...at(ev)); this.render(); };
          const up = () => {
            removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
            ed.anchor = null;
            if (this.ed !== ed) return;
            if (ed.sel && this.o.branch) {
              const f = ed.branch();
              if (!f) return;
              this.text = ed.text();
              if (this.o.change) this.o.change(this);
              this.render();
              this.o.branch(this, f);
            } else if (!ed.sel && this.o.forkClick) {
              const f = ed.forkAt(...p0);
              if (f) this.o.forkClick(this, f);
            }
          };
          addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
        });
      }
      this.render();
    }
    get fs() { return this.o.fs || 20; }
    open(at = 'end') {
      if (!this.ed) {
        const ed = this.ed = new M.Editor(this.text);
        ed.hues = this.o.hues || null;
        const inp = this.inp = el('input', { class: 'qm-keys', type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'aria-label': 'Type math here' });
        this.el.append(inp);
        inp.addEventListener('keydown', e => this.pre(e));
        // $ that comes as typing rather than a key (phones, some keyboards): it leaves the box too.
        inp.addEventListener('beforeinput', e => {
          if (typeof e.data !== 'string' || !e.data.includes('$')) return;
          e.preventDefault(); e.stopPropagation();
          if (sameDollar()) return;
          const before = e.data.split('$')[0];
          if (before) { for (const c of before) ed.type(c); this.text = ed.text(); if (this.o.change) this.o.change(this); this.render(); }
          if (this.o.key) this.o.key('out', this, e);
        });
        // Copy: the math (before the editor takes a cut away), for a text box to paste as math. Paste: math copied here.
        const out = e => { e.clipboardData.setData(CLIP, JSON.stringify({ runs: [{ m: ed.copyText() }] })); };
        inp.addEventListener('copy', out, true);
        inp.addEventListener('cut', out, true);
        inp.addEventListener('paste', e => {
          const j = readClip(e), ms = j ? mathsOf(j.runs) : [];
          if (!ms.length) return;
          e.preventDefault(); e.stopImmediatePropagation();
          if (ed.paste(ms.join(' '))) { this.text = ed.text(); if (this.o.change) this.o.change(this); this.render(); }
        }, true);
        ed.attach(inp, {
          change: () => { this.text = ed.text(); if (this.o.change) this.o.change(this); },
          redraw: () => this.render(),
          key: e => !!(this.o.key && this.o.key(e.key, this, e)),
        });
        inp.addEventListener('blur', () => setTimeout(() => { if (this.inp === inp && document.activeElement !== inp) this.close(); }, 0));
        this.el.classList.add('on');
        this.render();
        if (this.o.open) this.o.open(this);
      }
      const ed = this.ed;
      if (at === 'start' || at === 'end') { ed.cur = { b: ed.root, i: at === 'start' ? 0 : ed.root.items.length }; ed.sel = null; }
      else if (at && typeof at === 'object') ed.hit(at.x, at.y);
      this.render();
      this.inp.focus({ preventScroll: true });
    }
    // Keys that leave the box, before the editor sees them.
    pre(e) {
      const ed = this.ed;
      if (!ed || e.isComposing) return;
      const top = ed.cur.b === ed.root && !ed.sel;
      let kind = null;
      if (e.key === '$') { kind = 'out'; dollarAt = performance.now(); }
      else if (e.key === 'ArrowRight' && !e.shiftKey && top && ed.cur.i === ed.root.items.length) kind = 'right';
      else if (e.key === 'ArrowLeft' && !e.shiftKey && top && ed.cur.i === 0) kind = 'left';
      if (!kind) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (this.o.key) this.o.key(kind, this, e);
    }
    close() {
      if (!this.ed) return;
      this.text = this.ed.text();
      const inp = this.inp;
      this.ed = null; this.inp = null;
      inp.remove();
      this.el.classList.remove('on');
      this.render();
      if (this.o.close) this.o.close(this);
    }
    render() {
      const c = this.cv.getContext('2d'), fs = this.fs, k = dpr();
      c.setTransform(1, 0, 0, 1, 0, 0);
      const box = this.ed ? this.ed.box(c, fs) : M.mathBox(this.text, c, fs, this.o.hues);
      const px = Math.round(fs * 0.16), py = Math.round(fs * 0.1);
      const a = Math.max(box.a, fs * 0.72), d = Math.max(box.d, fs * 0.24);
      let w = Math.max(box.w, this.ed || !this.text ? fs * 0.7 : 0) + px * 2;
      if (this.o.minW) w = Math.max(w, this.o.minW);
      const W = Math.ceil(w), H = Math.ceil(a + d + py * 2);
      this.cv.width = Math.ceil(W * k); this.cv.height = Math.ceil(H * k);
      this.cv.style.width = W + 'px'; this.cv.style.height = H + 'px';
      if (!this.o.block) this.el.style.verticalAlign = -(H - (py + a)) + 'px';
      c.setTransform(k, 0, 0, k, 0, 0);
      c.clearRect(0, 0, W, H);
      c.fillStyle = INK; c.strokeStyle = INK;
      if (this.ed) { this.ed.draw(c, px, py + a, fs, box); this.ed.drawCaret(c, MAG); } else box.draw(c, px, py + a);
    }
  }

  // ---------- a text box's words and math ----------
  function putRuns(div, runs, mk) {
    div.replaceChildren();
    for (const r of runs) {
      if (typeof r === 'string') r.split('\n').forEach((part, i) => { if (i) div.append(el('br')); if (part) div.append(document.createTextNode(part)); });
      else div.append(mk(r));
    }
    const last = runs[runs.length - 1];
    if (typeof last === 'string' && last.endsWith('\n')) div.append(el('br'));
    else if (last && typeof last === 'object') div.append(document.createTextNode('​'));
  }
  function readRuns(div) {
    const out = [];
    const push = s => { if (!s) return; if (typeof out[out.length - 1] === 'string') out[out.length - 1] += s; else out.push(s); };
    const walk = node => {
      for (const ch of node.childNodes) {
        if (ch.nodeType === 3) push(ch.data.replace(/​/g, ''));
        else if (ch._mf) { const t = (ch._mf.ed ? ch._mf.ed.text() : ch._mf.text).trim(); if (t) out.push(ch._rid ? { m: t, id: ch._rid } : { m: t }); }
        else if (ch.nodeName === 'BR') push('\n');
        else if (ch.nodeType === 1) { if ((ch.nodeName === 'DIV' || ch.nodeName === 'P') && out.length) push('\n'); walk(ch); }
      }
    };
    walk(div);
    if (div.lastChild && div.lastChild.nodeName === 'BR' && typeof out[out.length - 1] === 'string') {
      const s = out[out.length - 1].replace(/\n$/, '');
      if (s) out[out.length - 1] = s; else out.pop();
    }
    return out;
  }
  // $…$ written out in the words (pasted, or typed before a math box could start) becomes a math box.
  function splitDollars(runs) {
    const out = [];
    const push = s => { if (!s) return; if (typeof out[out.length - 1] === 'string') out[out.length - 1] += s; else out.push(s); };
    for (const r of runs) {
      if (typeof r !== 'string') { out.push(r); continue; }
      r.split(/\$([^$\n]+)\$/).forEach((p, i) => { if (i % 2) { if (p.trim()) out.push({ m: p.trim() }); } else push(p); });
    }
    return out;
  }
  const hasDollars = runs => runs.some(r => typeof r === 'string' && /\$[^$\n]+\$/.test(r));
  // The cursor just before or after a node in a text box.
  function caretBy(div, node, after) {
    if (after && !node.nextSibling) div.append(document.createTextNode('​'));
    div.focus({ preventScroll: true });
    const r = document.createRange();
    if (after) r.setStartAfter(node); else r.setStartBefore(node);
    r.collapse(true);
    const s = getSelection();
    s.removeAllRanges(); s.addRange(r);
  }

  // ---------- saved questions, made safe ----------
  function cleanRuns(r) {
    const out = [];
    for (const x of Array.isArray(r) ? r : []) {
      if (typeof x === 'string') { if (x) out.push(x.slice(0, 4000)); } else if (x && typeof x.m === 'string' && x.m.trim()) out.push(typeof x.id === 'string' && /^[a-z0-9]{1,16}$/.test(x.id) ? { m: x.m.slice(0, 8000), id: x.id } : { m: x.m.slice(0, 8000) });
    }
    return out;
  }
  function cleanVar(v) {
    if (typeof v.f === 'string') return { n: v.n, f: v.f.slice(0, 2000) };
    const set = SETS[v.set] ? v.set : 'Z';
    let iv = typeof v.iv === 'string' ? v.iv.slice(0, 160) : '';
    if (!iv) {                                   // saved before interval notation: from, to, never 0
      let lo = fin(v.lo, -10), hi = fin(v.hi, 10);
      if (lo > hi) [lo, hi] = [hi, lo];
      iv = !v.nz || lo > 0 || hi < 0 ? `[${lo}, ${hi}]` : lo === 0 ? `(0, ${hi}]` : hi === 0 ? `[${lo}, 0)` : `[${lo}, 0) ∪ (0, ${hi}]`;
    }
    return { n: v.n, set, iv };
  }
  function cleanQ(q) {
    if (!q || typeof q !== 'object') return null;
    const now = Date.now();
    const out = { id: /^[a-z0-9]{4,16}$/.test(q.id) ? q.id : uid(), name: String(q.name || 'Question').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Question',
      created: fin(q.created, now), updated: fin(q.updated, now), h: clamp(fin(q.h, 360), 160, 2000), vars: [], items: [] };
    const tags = [];
    for (const t of Array.isArray(q.tags) ? q.tags : []) {
      const v = typeof t === 'string' ? t.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
      if (v && !tags.some(x => x.toLowerCase() === v.toLowerCase()) && tags.length < 30) tags.push(v);
    }
    if (tags.length) out.tags = tags;
    const seen = new Set();
    for (const v of Array.isArray(q.vars) ? q.vars : []) if (v && NAME.test(v.n) && !seen.has(v.n)) { seen.add(v.n); out.vars.push(cleanVar(v)); }
    for (const it of Array.isArray(q.items) ? q.items : []) {
      if (!it || typeof it !== 'object') continue;
      const base = { id: typeof it.id === 'string' && /^[a-z0-9]{1,16}$/.test(it.id) ? it.id : uid(), x: clamp(fin(it.x, 20), 0, SHEET_W - 40), y: clamp(fin(it.y, 20), 0, 4000) };
      if (it.k === 't') out.items.push({ ...base, k: 't', w: clamp(fin(it.w, 320), 60, SHEET_W), fs: clamp(fin(it.fs, 22), 10, 72), ...(ALIGN[it.al] ? { al: it.al } : {}), runs: cleanRuns(it.runs) });
      else if (it.k === 'g' && WG) {
        const wg = WG.clean(it.wg);
        if (wg && wg.type === 'graph' && !wg.st.calc) {
          wg.st.loc = 'panel';
          // Lines that follow math in a text box: line id -> the math's id.
          const links = {};
          if (it.links && typeof it.links === 'object') for (const [l, r] of Object.entries(it.links)) if (wg.st.ex.some(e => e.id === l && !e.fd) && typeof r === 'string' && /^[a-z0-9]{1,16}$/.test(r)) links[l] = r;
          out.items.push({ ...base, k: 'g', w: clamp(fin(it.w, 360), 220, SHEET_W), h: clamp(fin(it.h, 260), 160, 1400), still: it.still ? 1 : 0, wg, ...(Object.keys(links).length ? { links } : {}) });
        }
      }
    }
    return out;
  }

  // ---------- one version of a question (here, and in a board's Library) ----------
  // The values each letter has (m: kept from last time, until a range changes; a new Map is new numbers). Each after
  // the ones it uses, picked again when their values change; a dependent one is worked out from those values.
  function sampleIn(q, m) {
    const { list, stuck } = varOrder(q.vars), sc = {}, got = new Map(), cx = q.vars.some(v => v.set === 'C');
    for (const v of list) {
      const uses = varUses(v).filter(n => got.has(n));
      const k = defKey(v) + uses.map(n => '|' + n + '=' + JSON.stringify(got.get(n))).join(''), had = m.get(v.n);
      if (!had || had.k !== k || !had.v) {
        let x = null;
        if (isDep(v)) { const r = calcNode(v.f, { vals: got, cx }); x = r && isV(r) ? r.v : null; } else x = pick(v, sc);
        m.set(v.n, { k, v: x });
      }
      const x = m.get(v.n).v;
      if (x) { got.set(v.n, x); sc[v.n] = numOf(x); }
    }
    for (const n of stuck) m.set(n, { k: '', v: null });
    for (const n of [...m.keys()]) if (n !== '#' && !q.vars.some(v => v.n === n)) m.delete(n);
    // And how the trees' branches are picked (the same until New numbers).
    if (!m.has('#')) m.set('#', { seed: Math.floor(Math.random() * 4294967296) });
    return m;
  }
  function envIn(q, m) {
    sampleIn(q, m);
    const vals = new Map();
    for (const [n, e] of m) if (n !== '#' && e.v) vals.set(n, e.v);
    return { vals, cx: q.vars.some(v => v.set === 'C'), seed: m.get('#').seed };
  }
  // The math with this id in a text box: { it (the text box), r (the run), k (where it is in the runs) }.
  function runIn(q, id) {
    if (!q || !id) return null;
    for (const it of q.items) if (it.k === 't') { const k = it.runs.findIndex(r => typeof r === 'object' && r.id === id); if (k >= 0) return { it, r: it.runs[k], k }; }
    return null;
  }
  // A graph's state with its lines' values put in (a line following math picks the same branches as its math).
  function filledSt(q, it, env) {
    const st = JSON.parse(JSON.stringify(it.wg.st));
    st.loc = 'panel';
    st.ex.forEach((e, k) => {
      if (e.fd) return;
      const src = it.links && it.links[e.id] ? runIn(q, it.links[e.id]) : null;
      e.s = fill(e.s, env, true, src ? src.it.id + ':' + src.k : it.id + ':g' + k);
    });
    return st;
  }
  const mathKey = (it, k) => it.id + ':' + k;
  // One version: { vals: [[letter as math, value as math] or [letter, null] (no value fits)], h, items: text boxes with
  // their math filled in ({ m }), graphs with their lines filled in ({ st, k: the graph's scale }) }.
  function version(q, m) {
    const env = envIn(q, m);
    return {
      name: q.name, h: q.h,
      vals: q.vars.map(v => { const x = env.vals.get(v.n); return [asMath(v.n), x ? serVal(x).s : null]; }),
      items: q.items.map(it => (it.k === 't'
        ? { k: 't', x: it.x, y: it.y, w: it.w, fs: it.fs, al: it.al || '', runs: it.runs.map((r, k) => (typeof r === 'string' ? r : { m: fill(r.m, env, false, mathKey(it, k)) })) }
        : { k: 'g', x: it.x, y: it.y, w: it.w, h: it.h, still: it.still, kg: it.wg.k, st: filledSt(q, it, env) })),
    };
  }
  // A graph of a version, ready to draw (letters that aren't variables become sliders).
  function verIm(g, id) {
    const im = { id, x: 0, y: 0, w: g.w, h: g.h, wg: { type: 'graph', k: g.kg, st: JSON.parse(JSON.stringify(g.st)) } };
    G.rt(im);
    G.addSliders(im);
    return im;
  }
  // A text box of a version drawn as a picture, laid out as the page lays it out (words wrap at the box's width; math
  // sits on the line; each line left, centered or right). x, y, w, h: where on the sheet (the whole box); k: pixels for
  // each of its pixels. Its words are in the board's text font, so it reads as if written there.
  const TEXT_FONT = '"Times New Roman", Times, serif', PAD_X = 6, PAD_Y = 2;
  function textLay(t) {
    const meas = document.createElement('canvas').getContext('2d'), fs = t.fs;
    meas.font = `${fs}px ${TEXT_FONT}`;
    const L = fs * 1.4, A = fs * 0.891, D = fs * 0.216, half = (L - A - D) / 2;
    // Pieces: words, spaces, math (boxes), line breaks.
    const bits = [];
    for (const r of t.runs) {
      if (typeof r !== 'string') {
        const box = M.mathBox(r.m, meas, fs), px = Math.round(fs * 0.16), py = Math.round(fs * 0.1);
        const a = Math.max(box.a, fs * 0.72), d = Math.max(box.d, fs * 0.24);
        bits.push({ k: 'm', box, w: Math.ceil(box.w + px * 2), up: Math.ceil(py + a), dn: Math.ceil(d + py), px });
        meas.font = `${fs}px ${TEXT_FONT}`;
        continue;
      }
      for (const p of r.replace(/\u200b/g, '').split(/(\n| +)/)) {
        if (!p) continue;
        if (p === '\n') bits.push({ k: 'br' });
        else if (p[0] === ' ') bits.push({ k: 's', t: p, w: meas.measureText(p).width });
        else bits.push({ k: 'w', t: p, w: meas.measureText(p).width });
      }
    }
    // Lines: as much as fits; a word too long for a line on its own breaks anywhere.
    const W = Math.max(10, t.w - PAD_X * 2), lines = [];
    let line = [], lw = 0;
    const end = () => { while (line.length && line[line.length - 1].k === 's') line.pop(); lines.push(line); line = []; lw = 0; };
    for (const b of bits) {
      if (b.k === 'br') { end(); continue; }
      if (b.k === 's') { if (line.length) { line.push(b); lw += b.w; } continue; }
      if (lw + b.w > W + 0.5 && line.length) end();
      if (b.k === 'w' && b.w > W) {
        let s = '';
        for (const ch of b.t) {
          if (meas.measureText(s + ch).width > W && s) { line.push({ k: 'w', t: s, w: meas.measureText(s).width }); end(); s = ''; }
          s += ch;
        }
        b.t = s; b.w = meas.measureText(s).width;
      }
      line.push(b); lw += b.w;
    }
    if (line.length || !lines.length) end();
    let y = PAD_Y, x0 = Infinity, x1 = -Infinity;
    const laid = lines.map(ln => {
      const up = Math.max(A + half, ...ln.filter(b => b.k === 'm').map(b => b.up)), dn = Math.max(D + half, ...ln.filter(b => b.k === 'm').map(b => b.dn));
      const w = ln.reduce((n, b) => n + b.w, 0), x = PAD_X + (t.al === 'c' ? (W - w) / 2 : t.al === 'r' ? W - w : 0);
      if (ln.length) { x0 = Math.min(x0, x); x1 = Math.max(x1, x + w); }
      const o = { ln, base: y + up, x };
      y += up + dn;
      return o;
    });
    if (x0 > x1) { x0 = PAD_X; x1 = PAD_X + 1; }
    // ink: from the first word's left to the longest line's right (with a little room).
    return { laid, fs, H: Math.ceil(y + PAD_Y), x0: Math.max(0, Math.floor(x0 - PAD_X)), x1: Math.min(t.w, Math.ceil(x1 + PAD_X)) };
  }
  function textPic(t, k) {
    const lay = textLay(t), fs = lay.fs, w = lay.x1 - lay.x0, H = lay.H, sc = Math.min(k, 2000 / Math.max(w, H));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w * sc)); cv.height = Math.max(1, Math.round(H * sc));
    const c = cv.getContext('2d');
    c.setTransform(sc, 0, 0, sc, -lay.x0 * sc, 0);
    c.fillStyle = INK; c.strokeStyle = INK;
    for (const { ln, base, x: lx } of lay.laid) {
      let x = lx;
      for (const b of ln) {
        if (b.k === 'w') { c.font = `${fs}px ${TEXT_FONT}`; c.textBaseline = 'alphabetic'; c.fillStyle = INK; c.fillText(b.t, x, base); }
        else if (b.k === 'm') { c.save(); c.fillStyle = INK; c.strokeStyle = INK; b.box.draw(c, x + b.px, base); c.restore(); }
        x += b.w;
      }
    }
    return { src: cv.toDataURL('image/png'), x: t.x + lay.x0, y: t.y, w, h: H };
  }
  // Where a still graph's grid is, in it (the rest of it is not shown).
  const gridOf = im => G.geom(im, null, GO).graph;
  // What of a version shows, on its sheet: [x0, y0, x1, y1].
  function verBounds(ver) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const take = (a, b, c, d) => { x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d); };
    for (const it of ver.items) {
      if (it.k === 't') { if (!it.runs.length) continue; const l = textLay(it); take(it.x + l.x0, it.y, it.x + l.x1, it.y + l.H); }
      else if (it.still && G) { const [gx, gy, gw, gh] = gridOf(verIm(it, 'qb-b')); take(it.x + gx, it.y + gy, it.x + gx + gw, it.y + gy + gh); }
      else take(it.x, it.y, it.x + it.w, it.y + it.h);
    }
    return x0 > x1 ? [0, 0, SHEET_W, ver.h] : [x0, y0, x1, y1];
  }
  // A version as the board takes it: { w, h (its size), parts: pictures { src, x, y, w, h } (its text boxes, just
  // their words and math) and graphs { st, k, x, y, w, h, lock (a still picture: the student can't move it) } },
  // measured from its top left.
  function boardParts(ver) {
    const parts = [];
    for (const it of ver.items) {
      if (it.k === 't') { if (it.runs.length) parts.push(textPic(it, 3.75)); continue; }
      if (!G) continue;
      const im = verIm(it, 'qb-' + parts.length);
      parts.push({ st: im.wg.st, k: it.kg, x: it.x, y: it.y, w: it.w, h: it.h, lock: !!it.still });
    }
    let x0 = Infinity, y0 = Infinity, w = 0, h = 0;
    for (const p of parts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); }
    for (const p of parts) { p.x -= x0; p.y -= y0; w = Math.max(w, p.x + p.w); h = Math.max(h, p.y + p.h); }
    return { w, h, parts };
  }
  // A version shown in a box (width px wide): text boxes as on the sheet, graphs as the question shows them; just
  // what shows, scaled to fit.
  function verView(ver, width) {
    const [bx0, by0, bx1, by1] = verBounds(ver), pad = 4, bw = bx1 - bx0 + pad * 2, bh = by1 - by0 + pad * 2;
    const k = Math.min(1, width / bw);
    const sheet = el('div', { class: 'qm-sheet qm-ver-sheet qb-sheet' });
    sheet.style.width = SHEET_W + 'px'; sheet.style.height = Math.max(ver.h, by1 + pad) + 'px';
    for (const it of ver.items) {
      if (it.k === 't') {
        const node = el('div', { class: 'qi qi-t ro' });
        node.style.left = it.x + 'px'; node.style.top = it.y + 'px'; node.style.width = it.w + 'px';
        const div = el('div', { class: 'qi-text' });
        div.style.fontSize = it.fs + 'px';
        div.style.textAlign = ALIGN[it.al] || '';
        putRuns(div, it.runs, r => new MField(r.m, { fs: it.fs, ro: true }).el);
        node.append(div);
        sheet.append(node);
      } else if (G) {
        // As the question shows it: a still one just its grid, an interactive one with its bar.
        const node = el('div', { class: 'qi qi-g ro' });
        node.style.left = it.x + 'px'; node.style.top = it.y + 'px';
        const im = verIm(it, 'qbv-' + Math.random().toString(36).slice(2, 7)), z = dpr() * k * 1.5;
        const full = el('canvas');
        full.width = Math.round(im.w * z); full.height = Math.round(im.h * z);
        const c = full.getContext('2d');
        c.setTransform(z, 0, 0, z, 0, 0);
        G.draw(c, im, { z: 1, ...GO, main: false, still: !!it.still });
        let out = full, ow = im.w, oh = im.h;
        if (it.still) {
          const [gx, gy, gw, gh] = gridOf(im);
          out = el('canvas');
          out.width = Math.round(gw * z); out.height = Math.round(gh * z);
          out.getContext('2d').drawImage(full, gx * z, gy * z, gw * z, gh * z, 0, 0, gw * z, gh * z);
          ow = gw; oh = gh;
          node.style.left = it.x + gx + 'px'; node.style.top = it.y + gy + 'px';
        }
        out.className = 'qi-cv';
        out.style.width = ow + 'px'; out.style.height = oh + 'px';
        node.append(out);
        sheet.append(node);
      }
    }
    sheet.style.transform = `scale(${k}) translate(${pad - bx0}px, ${pad - by0}px)`;
    sheet.style.transformOrigin = '0 0';
    const wrap = el('div', { class: 'qb-ver' }, sheet);
    wrap.style.width = Math.round(bw * k) + 'px'; wrap.style.height = Math.round(bh * k) + 'px';
    return wrap;
  }

  // ---------- the station ----------
  function mount(box, store) {
    const S = { qs: [], cur: null, sel: null, tool: null, samples: new Map(), views: new Map(), math: null };
    const toast = store.toast || (() => {});
    let saveT = 0, prevT = 0, hintT = 0;
    const save = () => {
      clearTimeout(saveT);
      saveT = setTimeout(() => store.save({ v: 1, questions: S.qs }).catch(() => toast('Could not save your questions.', 5000)), 400);
    };
    const touch = () => { if (S.cur) S.cur.updated = Date.now(); save(); histSoon(); histButtons(); };

    // ----- undo and redo: each question keeps its own steps (a pause in typing ends a step) -----
    const HIST = new Map();             // question id -> { undo: [...], redo: [...], last }
    const qSnap = q => { const { updated, ...rest } = q; return JSON.stringify(rest); };
    const histOf = q => { let h = HIST.get(q.id); if (!h) HIST.set(q.id, h = { undo: [], redo: [], last: qSnap(q) }); return h; };
    let histT = 0;
    function histSoon() { clearTimeout(histT); histT = setTimeout(histNow, 600); }
    function histNow() {
      clearTimeout(histT);
      const q = S.cur;
      if (!q) return;
      const h = histOf(q), t = qSnap(q);
      if (t === h.last) return;
      h.undo.push(h.last); if (h.undo.length > 200) h.undo.shift();
      h.redo.length = 0; h.last = t;
      histButtons();
    }
    function histGo(back) {
      const q = S.cur;
      if (!q) return;
      if (S.math) S.math.close();
      histNow();
      const h = histOf(q), from = back ? h.undo : h.redo, to = back ? h.redo : h.undo;
      if (!from.length) return;
      to.push(h.last);
      h.last = from.pop();
      const was = JSON.parse(h.last), id = q.id;
      for (const k of Object.keys(q)) delete q[k];
      Object.assign(q, was, { id, updated: Date.now() });
      h.last = qSnap(q);
      save();
      S.sel = null; S.tool = null; S.math = null;
      drawList(); drawMain(); drawSide();
    }
    function histButtons() {
      if (!tools || !S.cur) return;
      const h = histOf(S.cur);
      tools._undo.disabled = !h.undo.length && h.last === qSnap(S.cur);
      tools._redo.disabled = !h.redo.length;
    }
    const histBtn = (back) => {
      const b = el('button', { type: 'button', class: 'chip qm-hb', title: back ? 'Undo (Ctrl+Z)' : 'Redo (Ctrl+Y)', 'aria-label': back ? 'Undo' : 'Redo' });
      b.innerHTML = back
        ? '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M7.5 4.5 3.5 8.5l4 4M3.8 8.5h8.2a4.5 4.5 0 0 1 0 9H9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>'
        : '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="m12.5 4.5 4 4-4 4M16.2 8.5H8a4.5 4.5 0 0 0 0 9h3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      b.addEventListener('pointerdown', e => e.preventDefault());
      return b;
    };
    const count = () => { if (store.count) store.count.textContent = String(S.qs.length); };

    box.replaceChildren();
    const listBox = el('nav', { class: 'qm-list', 'aria-label': 'Your questions' });
    const main = el('div', { class: 'qm-main' });
    const side = el('aside', { class: 'qm-side', 'aria-label': 'Variables and graph' });
    box.append(listBox, main, side);

    // ----- the values each letter has now (kept until its range changes, or New numbers) -----
    function envOf(q) {
      let m = S.samples.get(q.id);
      if (!m) S.samples.set(q.id, m = new Map());
      return envIn(q, m);
    }

    // ----- the list of questions -----
    function drawList() {
      count();
      const add = el('button', { type: 'button', class: 'btn qm-new' }, '+ New question');
      add.addEventListener('click', newQuestion);
      const ul = el('ul', { class: 'qm-qs' });
      for (const q of [...S.qs].sort((a, b) => b.updated - a.updated)) {
        const b = el('button', { type: 'button', class: 'qm-q', 'aria-current': q === S.cur ? 'true' : null }, el('span', { class: 'qm-q-name' }, q.name),
          el('span', { class: 'qm-q-when' }, new Date(q.updated).toLocaleDateString([], { month: 'short', day: 'numeric' })),
          q.tags ? el('span', { class: 'qm-q-tags' }, q.tags.join(' · ')) : null);
        b.addEventListener('click', () => openQ(q));
        ul.append(el('li', {}, b));
      }
      listBox.replaceChildren(add, S.qs.length ? ul : el('p', { class: 'muted qm-none' }, 'No questions yet.'));
    }
    function newQuestion() {
      let name = 'Question', n = 2;
      while (S.qs.some(q => q.name === name)) name = `Question ${n++}`;
      const q = { id: uid(), name, created: Date.now(), updated: Date.now(), h: 360, vars: [], items: [] };
      S.qs.push(q);
      save();
      openQ(q);
    }
    function openQ(q) {
      if (S.math) S.math.close();
      histNow();
      S.cur = q; S.sel = null; S.tool = null;
      if (q) histOf(q);                  // how it is now: the first step undoes back to here
      drawList(); drawMain(); drawSide();
    }

    // ----- the sheet, its tools, and one version made with values -----
    let sheet = null, tools = null, verBox = null, sizeSel = null, alignSeg = null;
    function drawMain() {
      const q = S.cur;
      if (!q) {
        const b = el('button', { type: 'button', class: 'btn' }, 'Make a question');
        b.addEventListener('click', newQuestion);
        main.replaceChildren(el('div', { class: 'qm-empty' }, el('p', {}, 'Make your own questions: text, math, and graphs, with variables that get new values each time.'), b));
        sheet = verBox = null;
        return;
      }
      const name = el('input', { class: 'qm-name', type: 'text', maxlength: '80', 'aria-label': 'Name of the question', value: q.name });
      name.addEventListener('change', () => { q.name = name.value.replace(/\s+/g, ' ').trim().slice(0, 80) || 'Question'; name.value = q.name; touch(); drawList(); });
      const copy = el('button', { type: 'button', class: 'chip' }, 'Copy');
      copy.addEventListener('click', () => {
        const c = cleanQ(JSON.parse(JSON.stringify(q)));
        c.id = uid(); c.name = (q.name + ' (copy)').slice(0, 80); c.created = c.updated = Date.now();
        S.qs.push(c); save(); openQ(c);
      });
      const del = el('button', { type: 'button', class: 'chip qm-del' }, 'Delete');
      del.addEventListener('click', async () => {
        if (store.ask && !await store.ask(`Delete the question "${q.name}"?`)) return;
        S.qs = S.qs.filter(x => x !== q);
        S.samples.delete(q.id);
        save();
        S.cur = null;
        openQ([...S.qs].sort((a, b) => b.updated - a.updated)[0] || null);
      });
      const head = el('div', { class: 'qm-head' }, name, copy, del);
      // Its tags (the app's own tag box: the same tags as resources), for finding it from a board's Library.
      const tags = store.tags ? el('div', { class: 'qm-tags' }, store.tags(() => q.tags || [], v => { if (v.length) q.tags = v; else delete q.tags; touch(); drawList(); })) : null;

      // The tools: a text box (click on the sheet), math in a text box, a graph; and a text box's size.
      const tText = el('button', { type: 'button', class: 'chip qm-tool', 'aria-pressed': 'false', title: 'Then click on the sheet where it goes' }, 'T  Text box');
      tText.addEventListener('click', () => setTool(S.tool === 'text' ? null : 'text'));
      const tMath = el('button', { type: 'button', class: 'chip qm-tool', title: 'Math in a text box (or type $ in one)' }, '$  Math');
      tMath.addEventListener('pointerdown', e => e.preventDefault());       // the text box keeps its cursor
      tMath.addEventListener('click', addMath);
      const tGraph = el('button', { type: 'button', class: 'chip qm-tool', disabled: G ? null : 'true' }, '📈  Graph');
      tGraph.addEventListener('click', () => addGraph());
      sizeSel = el('select', { class: 'qm-size', 'aria-label': 'Text size', title: 'Size of the chosen text box' });
      for (const s of SIZES) sizeSel.append(el('option', { value: String(s) }, `${s} pt`));
      sizeSel.addEventListener('change', () => {
        const it = S.sel;
        if (!it || it.k !== 't') return;
        it.fs = +sizeSel.value; touch(); drawSheet(); select(it); preview();
      });
      // Its lines to the left, in the middle, or to the right.
      alignSeg = el('div', { class: 'seg qm-align', role: 'group', 'aria-label': 'Line up the text' });
      for (const [al, t, tip] of [['', 'Left', 'Line up on the left'], ['c', 'Center', 'Center each line'], ['r', 'Right', 'Line up on the right']]) {
        const b = el('button', { type: 'button', title: tip, 'aria-pressed': 'false' }, el('span', { class: 'qm-al qm-al-' + (al || 'l'), 'aria-hidden': 'true' }, el('i'), el('i'), el('i')), t);
        b._al = al;
        b.addEventListener('pointerdown', e => e.preventDefault());       // the text box keeps its cursor
        b.addEventListener('click', () => {
          const it = S.sel;
          if (!it || it.k !== 't') return;
          if (al) it.al = al; else delete it.al;
          const v = S.views.get(it.id);
          if (v) v.text.style.textAlign = ALIGN[al] || '';
          markSel(); touch(); preview();
        });
        alignSeg.append(b);
      }
      const tUndo = histBtn(true), tRedo = histBtn(false);
      tUndo.addEventListener('click', () => histGo(true));
      tRedo.addEventListener('click', () => histGo(false));
      tools = el('div', { class: 'qm-tools', role: 'toolbar', 'aria-label': 'Tools' }, el('div', { class: 'qm-hist' }, tUndo, tRedo), tText, tMath, tGraph, sizeSel, alignSeg,
        el('span', { class: 'qm-tip muted' }, 'In a text box, $ starts math and $ ends it.'));
      tools._text = tText; tools._undo = tUndo; tools._redo = tRedo;
      histButtons();

      sheet = el('div', { class: 'qm-sheet', 'aria-label': 'The question' });
      sheet.addEventListener('pointerdown', e => {
        if (e.target !== sheet) return;
        const r = sheet.getBoundingClientRect();
        if (S.tool === 'text') { e.preventDefault(); addText(e.clientX - r.left, e.clientY - r.top); setTool(null); return; }
        select(null);
      });
      sheet.addEventListener('dblclick', e => {
        if (e.target !== sheet) return;
        const r = sheet.getBoundingClientRect();
        addText(e.clientX - r.left, e.clientY - r.top);
      });
      const wrapS = el('div', { class: 'qm-sheet-wrap' }, sheet);

      const again = el('button', { type: 'button', class: 'btn qm-again' }, 'New numbers');
      again.addEventListener('click', () => { S.samples.delete(q.id); redrawGraphs(); preview(true); });
      verBox = el('div', { class: 'qm-sheet qm-ver-sheet', 'aria-label': 'One version of the question' });
      const vals = el('div', { class: 'qm-vals' });
      verBox._vals = vals;
      const ver = el('section', { class: 'qm-ver', 'aria-label': 'One version' },
        el('div', { class: 'qm-ver-top' }, el('h3', {}, 'One version'), vals, again),
        el('div', { class: 'qm-sheet-wrap' }, verBox));

      main.replaceChildren(head, ...(tags ? [tags] : []), tools, wrapS, ver);
      drawSheet();
      preview(true);
    }
    function setTool(t) {
      S.tool = t;
      if (tools) tools._text.setAttribute('aria-pressed', String(t === 'text'));
      if (sheet) sheet.classList.toggle('placing', t === 'text');
    }

    // ----- what's on the sheet -----
    function drawSheet() {
      const q = S.cur;
      if (!sheet || !q) return;
      S.views.clear();
      sheet.replaceChildren();
      sheet.style.height = q.h + 'px';
      for (const it of q.items) {
        const v = it.k === 't' ? textView(it) : graphView(it);
        S.views.set(it.id, v);
        sheet.append(v.node);
      }
      // The sheet's bottom edge: drag it to make the sheet taller or shorter.
      const grip = el('div', { class: 'qm-grip', role: 'separator', 'aria-label': 'Height of the sheet', title: 'Drag to make the sheet taller or shorter' });
      grip.addEventListener('pointerdown', e => {
        e.preventDefault();
        const y0 = e.clientY, h0 = q.h;
        drag(ev => { q.h = clamp(Math.round(h0 + ev.clientY - y0), 160, 2000); sheet.style.height = q.h + 'px'; }, () => { touch(); preview(); });
      });
      sheet.append(grip);
      markSel();
    }
    function drag(move, end) {
      const mv = e => move(e), up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); if (end) end(); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
    }
    function place(it, node) { node.style.left = it.x + 'px'; node.style.top = it.y + 'px'; }
    // ----- guide lines: a piece being moved or resized snaps to the other pieces' edges and middles (and to the
    // sheet's middle), and to their widths and heights. A line shows each thing it lines up with. Alt: no snapping.
    const SNAP = 6;
    let guides = [];
    const near = (p, q) => Math.abs(p - q) < 0.75;
    function others(skip) {
      const out = [];
      for (const [id, v] of S.views) if (id !== skip) out.push({ x: v.node.offsetLeft, y: v.node.offsetTop, w: v.node.offsetWidth, h: v.node.offsetHeight });
      return out;
    }
    function clearGuides() { for (const g of guides) g.remove(); guides = []; }
    function line(kind, at, a, b) {
      const g = el('div', { class: 'qm-guide ' + kind, 'aria-hidden': 'true' });
      if (kind === 'v') Object.assign(g.style, { left: at + 'px', top: a + 'px', height: (b - a) + 'px' });
      else Object.assign(g.style, { top: at + 'px', left: a + 'px', width: (b - a) + 'px' });
      sheet.append(g); guides.push(g);
    }
    // A bar along a box's top (same width) or side (same height).
    function sameBar(r, kind) {
      const g = el('div', { class: 'qm-guide same ' + kind, 'aria-hidden': 'true' });
      if (kind === 'w') Object.assign(g.style, { left: r.x + 'px', top: r.y - 7 + 'px', width: r.w + 'px' });
      else Object.assign(g.style, { left: r.x + r.w + 4 + 'px', top: r.y + 'px', height: r.h + 'px' });
      sheet.append(g); guides.push(g);
    }
    // The nearest of the targets to any of mine, if it's close enough: how far to shift.
    function nearest(mine, targets) {
      let b = null;
      for (const m of mine) for (const t of targets) { const d = t - m; if (Math.abs(d) <= SNAP && (!b || Math.abs(d) < Math.abs(b))) b = d; }
      return b;
    }
    const xsOf = rs => [SHEET_W / 2, ...rs.flatMap(r => [r.x, r.x + r.w / 2, r.x + r.w])];
    const ysOf = rs => rs.flatMap(r => [r.y, r.y + r.h / 2, r.y + r.h]);
    // b: the box as dragged; how: 'move', 'w' (its right edge) or 'wh' (right and bottom edges). b is snapped in place.
    function snap(b, how, rs, off) {
      clearGuides();
      if (off) return b;
      if (how === 'move') {
        const dx = nearest([b.x, b.x + b.w / 2, b.x + b.w], xsOf(rs)), dy = nearest([b.y, b.y + b.h / 2, b.y + b.h], ysOf(rs));
        if (dx != null) b.x += dx;
        if (dy != null) b.y += dy;
      } else {
        const dw = nearest([b.x + b.w], xsOf(rs).filter(x => x > b.x + 20)), ds = nearest([b.w], rs.map(r => r.w));
        const d = [dw, ds].filter(v => v != null).sort((p, q) => Math.abs(p) - Math.abs(q))[0];
        if (d != null) b.w += d;
        if (how === 'wh') {
          const dh = nearest([b.y + b.h], ysOf(rs).filter(y => y > b.y + 20)), dt = nearest([b.h], rs.map(r => r.h));
          const e = [dh, dt].filter(v => v != null).sort((p, q) => Math.abs(p) - Math.abs(q))[0];
          if (e != null) b.h += e;
        }
      }
      // The lines: each edge or middle of b that something else shares.
      const xs = how === 'move' ? [b.x, b.x + b.w / 2, b.x + b.w] : [b.x + b.w], ys = how === 'move' ? [b.y, b.y + b.h / 2, b.y + b.h] : how === 'wh' ? [b.y + b.h] : [];
      for (const x of xs) {
        const hit = rs.filter(r => [r.x, r.x + r.w / 2, r.x + r.w].some(t => near(t, x)));
        if (hit.length) { const all = [b, ...hit]; line('v', x, Math.min(...all.map(r => r.y)) - 8, Math.max(...all.map(r => r.y + r.h)) + 8); }
        else if (how === 'move' && near(x, SHEET_W / 2) && near(x, b.x + b.w / 2)) line('v', x, 0, S.cur.h);
      }
      for (const y of ys) {
        const hit = rs.filter(r => [r.y, r.y + r.h / 2, r.y + r.h].some(t => near(t, y)));
        if (hit.length) { const all = [b, ...hit]; line('h', y, Math.min(...all.map(r => r.x)) - 8, Math.max(...all.map(r => r.x + r.w)) + 8); }
      }
      if (how !== 'move') {
        const sw = rs.filter(r => near(r.w, b.w));
        if (sw.length) for (const r of [b, ...sw]) sameBar(r, 'w');
        if (how === 'wh') { const sh = rs.filter(r => near(r.h, b.h)); if (sh.length) for (const r of [b, ...sh]) sameBar(r, 'h'); }
      }
      return b;
    }
    function moveBy(e, it, node) {
      e.preventDefault();
      select(it);
      const x0 = e.clientX, y0 = e.clientY, ix = it.x, iy = it.y, rs = others(it.id), w = node.offsetWidth, h = node.offsetHeight;
      drag(ev => {
        const b = snap({ x: ix + ev.clientX - x0, y: iy + ev.clientY - y0, w, h }, 'move', rs, ev.altKey);
        it.x = clamp(Math.round(b.x), 0, SHEET_W - 40);
        it.y = clamp(Math.round(b.y), 0, S.cur.h - 24);
        place(it, node);
      }, () => { clearGuides(); touch(); preview(); });
    }
    function chrome(it, node, label) {
      const x = el('button', { type: 'button', class: 'qi-x', title: `Take this ${label} off`, 'aria-label': `Delete this ${label}` }, '×');
      x.addEventListener('pointerdown', e => e.stopPropagation());
      x.addEventListener('click', () => removeItem(it));
      node.append(x);
      node.addEventListener('pointerdown', () => { if (S.sel !== it) select(it); }, true);
    }
    function removeItem(it) {
      const q = S.cur;
      if (!q) return;
      q.items = q.items.filter(x => x !== it);
      if (S.sel === it) S.sel = null;
      touch(); drawSheet(); drawSide(); preview(); hints();
    }
    function select(it) {
      if (S.sel === it) return;
      S.sel = it;
      markSel();
      drawSide();
    }
    function markSel() {
      for (const [id, v] of S.views) v.node.classList.toggle('on', !!S.sel && S.sel.id === id);
      if (sizeSel) {
        const t = S.sel && S.sel.k === 't' ? S.sel : null;
        sizeSel.classList.toggle('off', !t); sizeSel.inert = !t;        // its room kept: the sheet doesn't move
        if (t) { if (!SIZES.includes(t.fs)) sizeSel.append(el('option', { value: String(t.fs) }, `${t.fs} pt`)); sizeSel.value = String(t.fs); }
      }
      if (alignSeg) {
        const t = S.sel && S.sel.k === 't' ? S.sel : null;
        alignSeg.classList.toggle('off', !t); alignSeg.inert = !t;
        if (t) for (const b of alignSeg.children) b.setAttribute('aria-pressed', String(b._al === (t.al || '')));
      }
    }
    function grow(node) {
      const q = S.cur, b = node.offsetTop + node.offsetHeight + 16;
      if (q && b > q.h) { q.h = Math.min(2000, b); sheet.style.height = q.h + 'px'; }
    }

    // A text box.
    function addText(x, y) {
      const q = S.cur;
      const it = { id: uid(), k: 't', x: clamp(Math.round(x), 0, SHEET_W - 80), y: clamp(Math.round(y - 14), 0, q.h - 30), w: 0, fs: 22, runs: [] };
      it.w = clamp(SHEET_W - it.x - 16, 80, 420);
      q.items.push(it);
      touch(); drawSheet(); select(it);
      const v = S.views.get(it.id);
      if (v) v.text.focus();
      return it;
    }
    function textView(it) {
      const node = el('div', { class: 'qi qi-t' });
      place(it, node);
      node.style.width = it.w + 'px';
      const grip = el('span', { class: 'qi-grip', title: 'Drag to move', 'aria-hidden': 'true' }, '⠿');
      grip.addEventListener('pointerdown', e => moveBy(e, it, node));
      const div = el('div', { class: 'qi-text', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Text box', spellcheck: 'true' });
      div.style.fontSize = it.fs + 'px';
      div.style.textAlign = ALIGN[it.al] || '';
      const sync = () => { it.runs = readRuns(div); touch(); grow(node); followMath(); preview(); hints(); };
      const chip = r => {
        const f = new MField(r.m, {
          fs: it.fs, hues: huesAt(0),
          change: sync,
          forkClick: mf => openTree(mf),
          open: mf => { S.math = mf; select(it); drawMathMode(); },
          close: mf => { if (!mf.text.trim()) mf.el.remove(); if (S.math === mf) S.math = null; drawMathMode(); sync(); },
          key: (k, mf) => {
            if (k === 'out' || k === 'right' || k === 'Enter' || k === 'Escape' || k === 'Tab') { caretBy(div, mf.el, true); return true; }
            if (k === 'left') { caretBy(div, mf.el, false); return true; }
            if (k === 'Backspace' && mf.ed && mf.ed.empty()) { caretBy(div, mf.el, false); mf.el.remove(); return true; }
            if (k === 'Backspace') { if (joinUp(mf.el)) sync(); return true; }      // at its start: onto the line above
            return false;
          },
        });
        f.el._rid = r.id || (r.id = uid());
        return f.el;
      };
      putRuns(div, it.runs, chip);
      div._chip = chip;
      // Backspace at the start of a line: the line break goes, so the line (math and all) joins the one above.
      // node: what is just after the cursor. Words just before it lose their last letter instead.
      const zw = n => n && n.nodeType === 3 && !n.data.replace(/\u200b/g, '');
      function joinUp(node) {
        let p = node.previousSibling;
        while (zw(p)) { const q = p.previousSibling; p.remove(); p = q; }
        if (!p) return false;
        if (p.nodeName === 'BR') { p.remove(); return true; }
        if (p.nodeType === 3) { p.data = p.data.replace(/\u200b+$/, '').replace(/[\s\S]$/u, ''); if (!p.data) p.remove(); return true; }
        return false;
      }
      div.addEventListener('keydown', e => {
        if (e.target !== div) return;                 // a math box's own keys
        const s = getSelection(), r = s.rangeCount ? s.getRangeAt(0) : null;
        if (!r || !div.contains(r.startContainer)) return;
        if (e.key === 'Backspace' && !e.shiftKey && r.collapsed) {
          // Next to a math box, browsers won't take a line break out by themselves: do it here.
          const c = r.startContainer, o = r.startOffset;
          let after;
          if (c.nodeType === 3) { if (c.data.slice(0, o).replace(/\u200b/g, '')) return; after = c; }
          else after = c.childNodes[o] || null;
          let p = after ? after.previousSibling : div.lastChild;
          while (zw(p)) p = p.previousSibling;
          const brk = p && (p.nodeName === 'BR' || (p.nodeType === 3 && /\n\u200b*$/.test(p.data)));
          if (!brk || !(p.nextSibling && (after ? true : false))) return;
          e.preventDefault();
          const mark = after || p.nextSibling;
          if (joinUp(mark)) { caretBy(div, mark, false); sync(); }
          return;
        }
        if (e.key === 'Enter') {
          // One line break of its own (typed ones can come as two, next to a math box).
          e.preventDefault();
          r.deleteContents();
          const br = el('br');
          r.insertNode(br);
          caretBy(div, br, true);
          sync();
        }
        else if (e.key === 'Escape') { e.preventDefault(); div.blur(); }
      });
      // $ starts a math box (as a key, or as typing from a phone).
      div.addEventListener('beforeinput', e => {
        if (e.target !== div) return;
        if (e.inputType !== 'insertText' || e.data !== '$') { dollarAt = 0; return; }
        e.preventDefault();
        if (!sameDollar()) mathHere(div);
      });
      div.addEventListener('input', e => { if (e.target === div) sync(); });
      // Words written with $…$ in them: those parts become math.
      const dollars = () => {
        const runs = readRuns(div);
        if (!hasDollars(runs)) return false;
        it.runs = splitDollars(runs);
        putRuns(div, it.runs, chip);
        touch(); preview(); hints();
        return true;
      };
      // Copying: the words and math picked (whole math boxes), as $…$ for elsewhere; here, as they are.
      function picked() {
        const s = getSelection(), r = s.rangeCount ? s.getRangeAt(0) : null;
        if (!r || r.collapsed || !div.contains(r.commonAncestorContainer)) return null;
        const out = [];
        const push = t => { if (!t) return; if (typeof out[out.length - 1] === 'string') out[out.length - 1] += t; else out.push(t); };
        for (const ch of div.childNodes) {
          if (!r.intersectsNode(ch)) continue;
          if (ch.nodeType === 3) push(ch.data.slice(ch === r.startContainer ? r.startOffset : 0, ch === r.endContainer ? r.endOffset : ch.data.length).replace(/\u200b/g, ''));
          else if (ch._mf) { const t = (ch._mf.ed ? ch._mf.ed.text() : ch._mf.text).trim(); if (t) out.push({ m: t, id: ch._rid }); }
          else if (ch.nodeName === 'BR') push('\n');
          else push(ch.textContent);
        }
        return out.length ? out : null;
      }
      const copyOut = (e, cut) => {
        if (document.activeElement !== div) return;          // a math box copies its own
        const runs = picked();
        if (!runs) return;
        e.preventDefault();
        e.clipboardData.setData('text/plain', runs.map(r => (typeof r === 'string' ? r : '$' + r.m + '$')).join(''));
        e.clipboardData.setData(CLIP, JSON.stringify({ runs }));
        if (cut) { getSelection().getRangeAt(0).deleteContents(); sync(); }
      };
      div.addEventListener('copy', e => copyOut(e, false));
      div.addEventListener('cut', e => copyOut(e, true));
      // Words and math at the cursor.
      function insertRuns(runs) {
        const s = getSelection();
        let r = s.rangeCount ? s.getRangeAt(0) : null;
        if (!r || !div.contains(r.startContainer)) { r = document.createRange(); r.selectNodeContents(div); r.collapse(false); }
        r.deleteContents();
        const nodes = [];
        for (const x of runs) {
          if (typeof x === 'string') x.split('\n').forEach((p, i) => { if (i) nodes.push(el('br')); if (p) nodes.push(document.createTextNode(p)); });
          else nodes.push(chip(x.id && !runOf(S.cur, x.id) ? x : { m: x.m }));     // cut and pasted: the same math (graphs follow it)
        }
        if (!nodes.length) return;
        const frag = document.createDocumentFragment();
        frag.append(...nodes);
        r.insertNode(frag);
        caretBy(div, nodes[nodes.length - 1], true);
        sync();
      }
      div.addEventListener('paste', e => {
        if (document.activeElement !== div) return;          // into a math box: its own
        e.preventDefault();
        const j = readClip(e);
        if (j) { insertRuns(j.runs); return; }
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
        if (dollars()) { div.focus(); const r = document.createRange(); r.selectNodeContents(div); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
      });
      div.addEventListener('focusout', e => { if (!div.contains(e.relatedTarget)) dollars(); });
      div.addEventListener('focus', () => select(it));
      div.addEventListener('blur', () => { if (!readRuns(div).length && !div.contains(document.activeElement)) setTimeout(() => { if (S.cur && S.cur.items.includes(it) && !it.runs.length && document.activeElement !== div && !div.contains(document.activeElement)) removeItem(it); }, 150); });
      // Its right edge: drag to make it wider or narrower.
      const wh = el('span', { class: 'qi-w', title: 'Drag to make it wider or narrower', 'aria-hidden': 'true' });
      wh.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        select(it);
        const x0 = e.clientX, w0 = it.w, rs = others(it.id);
        drag(ev => {
          const b = snap({ x: it.x, y: node.offsetTop, w: w0 + ev.clientX - x0, h: node.offsetHeight }, 'w', rs, ev.altKey);
          it.w = clamp(Math.round(b.w), 60, SHEET_W - it.x); node.style.width = it.w + 'px';
        }, () => { clearGuides(); touch(); grow(node); preview(); });
      });
      node.append(grip, div, wh);
      chrome(it, node, 'text box');
      node.addEventListener('pointerdown', e => { if (e.target === node && e.button === 0) moveBy(e, it, node); });   // its edge, outside the words
      return { node, text: div };
    }
    // Math at the cursor in a text box (a new math box, ready to type in).
    function mathHere(div) {
      const s = getSelection();
      let r = s.rangeCount ? s.getRangeAt(0) : null;
      if (!r || !div.contains(r.startContainer)) { r = document.createRange(); r.selectNodeContents(div); r.collapse(false); }
      const picked = r.toString().replace(/\u200b/g, '').trim();      // words picked first become the math
      r.deleteContents();
      const node = div._chip({ m: picked });
      r.insertNode(node);
      if (!node.nextSibling) div.append(document.createTextNode('​'));
      node._mf.open('end');
    }
    // Just under everything on the sheet: where a new piece goes.
    const below = () => Math.max(10, ...[...S.views.values()].map(v => v.node.offsetTop + v.node.offsetHeight)) + 14;
    function addMath() {
      const a = document.activeElement;
      if (a && a.classList && a.classList.contains('qi-text') && sheet.contains(a)) { mathHere(a); return; }
      let it = S.sel && S.sel.k === 't' ? S.sel : null;
      if (!it) {
        it = addText(24, Math.min(below(), S.cur.h - 40) + 14);
      }
      const v = S.views.get(it.id);
      if (!v) return;
      v.text.focus();
      const r = document.createRange(); r.selectNodeContents(v.text); r.collapse(false);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      mathHere(v.text);
    }

    // A graph: the board's own, drawn by widgets.js. Its lines are typed in the panel beside the sheet. On the sheet it
    // is drawn with the letters' values now; drag its top bar to move it, the grid to move around it.
    function addGraph(open = true) {
      if (!G) return null;
      const q = S.cur, w = 360, h = 260;
      const wg = G.make(0.8, w, 'graph');
      wg.st.loc = 'panel';
      const it = { id: uid(), k: 'g', x: 24, y: S.views.size ? below() : 24, w, h, still: 1, wg };
      q.h = Math.max(q.h, it.y + h + 24);
      q.items.push(it);
      touch(); drawSheet(); select(it); preview();
      if (open) requestAnimationFrame(() => { const r = S.panelRows; if (r && r[0]) r[0].open('end'); });
      return it;
    }
    // ----- math in a text box, as a graph's line: the line follows the math (changing one changes the other's graph) -----
    const runOf = runIn;
    // Lines follow their math. (Math taken away for now leaves its line as it was, still following, for an undo.)
    function followMath() {
      const q = S.cur;
      if (!q) return;
      let moved = false;
      for (const g of q.items) {
        if (g.k !== 'g' || !g.links) continue;
        for (const [l, r] of Object.entries(g.links)) {
          const e = g.wg.st.ex.find(x => x.id === l), src = runOf(q, r);
          if (!e) { delete g.links[l]; continue; }
          if (src && e.s !== src.r.m) { e.s = src.r.m; moved = true; }
        }
        if (!Object.keys(g.links).length) delete g.links;
      }
      if (moved) { redrawSoon(); if (S.sel && S.sel.k === 'g') drawGraphPanel(); }
    }
    // A line in graph g (a new graph if none) with this math. rid: the math it follows (none: a copy, to change freely).
    function mathToGraph(text, rid, g) {
      text = String(text || '').trim();
      if (!text) { toast('Type some math first.'); return; }
      if (!g) g = addGraph(false);
      if (!g) return;
      const st = g.wg.st;
      const e = st.ex.find(x => !x.fd && !x.au && !x.s.trim()) || st.ex[G.addLine(st, st.ex.length - 1, '', true)];
      e.s = text;
      delete e.h;
      if (rid) g.links = { ...(g.links || {}), [e.id]: rid };
      touch();
      if (S.sel !== g) select(g); else drawGraphPanel();
      redrawSoon(); preview(); hints();
      const v = S.views.get(g.id);
      if (v && v.node.scrollIntoView) v.node.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    // The graphs to put math in, as a little menu under a button: each graph, and a new one.
    function graphMenu(menu, put) {
      const graphs = S.cur.items.filter(x => x.k === 'g');
      if (!graphs.length) { put(null); return; }
      if (!menu.hidden) { menu.hidden = true; return; }
      menu.replaceChildren(...graphs.map((g, k) => {
        const b = el('button', { type: 'button', class: 'qm-mi' }, `Graph ${k + 1}`);
        b.addEventListener('pointerdown', e => e.preventDefault());
        b.addEventListener('pointerenter', () => { const v = S.views.get(g.id); if (v) v.node.classList.add('hint'); });
        b.addEventListener('pointerleave', () => { const v = S.views.get(g.id); if (v) v.node.classList.remove('hint'); });
        b.addEventListener('click', () => { menu.hidden = true; const v = S.views.get(g.id); if (v) v.node.classList.remove('hint'); put(g); });
        return b;
      }), (() => {
        const b = el('button', { type: 'button', class: 'qm-mi' }, '+ New graph');
        b.addEventListener('pointerdown', e => e.preventDefault());
        b.addEventListener('click', () => { menu.hidden = true; put(null); });
        return b;
      })());
      menu.hidden = false;
    }
    // The graph as it is drawn: its lines with the values put in (letters that aren't variables become sliders), its
    // view shared (moving around it moves the question's), or a copy of it (for one version).
    function shownIm(it, env, own) {
      const st = filledSt(S.cur, it, env);
      st.v = own ? { ...it.wg.st.v } : it.wg.st.v;
      const im = { id: 'qm-' + it.id + (own ? '-v' : ''), x: 0, y: 0, w: it.w, h: it.h, wg: { ...it.wg, st } };
      G.rt(im);
      G.addSliders(im);
      return im;
    }
    function paint(cv, im, o = {}) {
      const k = dpr();
      cv.width = Math.round(im.w * k); cv.height = Math.round(im.h * k);
      cv.style.width = im.w + 'px'; cv.style.height = im.h + 'px';
      const c = cv.getContext('2d');
      c.setTransform(k, 0, 0, k, 0, 0);
      c.clearRect(0, 0, im.w, im.h);
      G.draw(c, im, { z: 1, ...GO, ...o });
    }
    // Moving around a graph (drag the grid), its + − ⌂ buttons, and the wheel (once it's chosen).
    function steer(cv, getIm, redraw, after, mover) {
      cv.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        const im = getIm(), r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        const h = G.hit(im, x, y, 1, null, GO);
        if (!h) return;
        e.preventDefault();
        if (h.r === 'top') { if (mover) mover(e); return; }
        if (h.r === 'zin' || h.r === 'zout') { G.zoomMid(im, h.r === 'zin' ? 1.5 : 1 / 1.5, null, GO); redraw(); after(); return; }
        if (h.r === 'home') { G.home(im, null, GO); redraw(); after(); return; }
        const v0 = { ...im.wg.st.v }, x0 = e.clientX, y0 = e.clientY;
        cv.classList.add('panning');
        drag(ev => { G.pan(im, v0, ev.clientX - x0, ev.clientY - y0); redraw(); }, () => { cv.classList.remove('panning'); after(); });
      });
      cv.addEventListener('wheel', e => {
        if (!cv.closest('.qi.on')) return;
        e.preventDefault();
        const im = getIm(), r = cv.getBoundingClientRect();
        G.zoom(im, e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15, null, GO);
        redraw(); after();
      }, { passive: false });
    }
    function graphView(it) {
      const node = el('div', { class: 'qi qi-g' });
      place(it, node);
      const cv = el('canvas', { class: 'qi-cv', role: 'img', 'aria-label': 'Graph' });
      const v = { node, cv, im: null };
      v.draw = (fresh = true) => { if (fresh || !v.im) v.im = shownIm(it, envOf(S.cur), false); v.im.w = it.w; v.im.h = it.h; paint(cv, v.im); };
      steer(cv, () => v.im, () => v.draw(false), () => { touch(); preview(); }, e => moveBy(e, it, node));
      const sz = el('span', { class: 'qi-size', title: 'Drag to resize', 'aria-hidden': 'true' });
      sz.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        select(it);
        const x0 = e.clientX, y0 = e.clientY, w0 = it.w, h0 = it.h, rs = others(it.id);
        const dw = node.offsetWidth - it.w, dh = node.offsetHeight - it.h;      // the node around the graph, if any bigger
        drag(ev => {
          const b = snap({ x: it.x, y: it.y, w: w0 + dw + ev.clientX - x0, h: h0 + dh + ev.clientY - y0 }, 'wh', rs, ev.altKey);
          it.w = clamp(Math.round(b.w - dw), 220, SHEET_W - it.x); it.h = clamp(Math.round(b.h - dh), 160, 1400); v.draw(false);
        }, () => { clearGuides(); grow(node); touch(); preview(); });
      });
      const badge = el('span', { class: 'qi-badge' }, it.still ? 'Still picture' : 'Interactive');
      v.badge = badge;
      node.append(cv, sz, badge);
      chrome(it, node, 'graph');
      v.draw();
      return v;
    }
    function redrawGraphs() { for (const v of S.views.values()) if (v.draw) v.draw(); }
    let gTimer = 0;
    const redrawSoon = () => { cancelAnimationFrame(gTimer); gTimer = requestAnimationFrame(redrawGraphs); };

    // ----- one version: every letter given a value -----
    function preview(now) {
      clearTimeout(prevT);
      if (now) drawVersion(); else prevT = setTimeout(drawVersion, 250);
    }
    function drawVersion() {
      const q = S.cur;
      if (!verBox || !q) return;
      const env = envOf(q);
      verBox.style.height = q.h + 'px';
      // The letters' values.
      const vals = verBox._vals;
      vals.replaceChildren();
      for (const v of q.vars) {
        const x = env.vals.get(v.n);
        vals.append(x ? new MField(`${asMath(v.n)}=${serVal(x).s}`, { fs: 15, ro: true }).el : el('span', { class: 'qm-bad' }, `${shown(v.n)}: no value fits`));
      }
      varHeads();
      const out = [];
      for (const it of q.items) {
        if (it.k === 't') {
          const node = el('div', { class: 'qi qi-t ro' });
          place(it, node);
          node.style.width = it.w + 'px';
          const div = el('div', { class: 'qi-text' });
          div.style.fontSize = it.fs + 'px';
          div.style.textAlign = ALIGN[it.al] || '';
          putRuns(div, it.runs, r => new MField(fill(r.m, env, false, mathKey(it, it.runs.indexOf(r))), { fs: it.fs, ro: true }).el);
          node.append(div);
          out.push(node);
        } else if (G) {
          const node = el('div', { class: 'qi qi-g ro' });
          place(it, node);
          const im = shownIm(it, env, true);
          if (it.still) {
            // A still picture: just the grid, as it looks now.
            const full = el('canvas');
            paint(full, im, { main: false, still: true });
            const g = G.geom(im, null, GO), k = dpr(), [gx, gy, gw, gh] = g.graph;
            const pic = el('canvas');
            pic.width = Math.round(gw * k); pic.height = Math.round(gh * k);
            pic.getContext('2d').drawImage(full, gx * k, gy * k, gw * k, gh * k, 0, 0, gw * k, gh * k);
            const img = el('img', { class: 'qi-pic', alt: 'A graph', src: pic.toDataURL('image/png') });
            img.style.width = gw + 'px'; img.style.height = gh + 'px';
            node.style.top = it.y + gy + 'px';
            node.append(img);
          } else {
            const cv = el('canvas', { class: 'qi-cv', role: 'img', 'aria-label': 'Graph: drag to move around it' });
            const redraw = () => paint(cv, im);
            steer(cv, () => im, redraw, () => {});
            redraw();
            node.append(cv);
          }
          out.push(node);
        }
      }
      verBox.replaceChildren(...out);
    }

    // ----- beside the sheet: the math box being typed, the letters, and the chosen graph -----
    const mathBox = el('section', { class: 'qm-pane qm-mode', hidden: true });
    const varBox = el('section', { class: 'qm-pane qm-vars' });
    const graphBox = el('section', { class: 'qm-pane qm-gp', hidden: true });
    side.append(mathBox, varBox, graphBox);
    function drawSide() {
      if (!S.cur) { side.hidden = true; return; }
      side.hidden = false;
      drawMathMode(); drawVars(); drawGraphPanel();
    }
    function drawMathMode() {
      const f = S.math;
      mathBox.hidden = !f;
      if (!f) return;
      // A part to calculate: what's selected (or a new box at the cursor) is worked out the way the calculator does.
      const calc = calcBtn(() => f);
      // Its probability tree: what's selected in it branches (or the window opens on the tree it has).
      const icon = el('span', { class: 'qm-treei', 'aria-hidden': 'true' });
      icon.innerHTML = '<svg viewBox="0 0 18 14" width="18" height="14"><path d="M1.5 7h4.5l5-5h5.5M6 7l5 5h5.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      const tree = el('button', { type: 'button', class: 'chip qm-treeb', title: 'Select part of the math: that part branches into other ways it can go' }, icon, 'Probability tree');
      tree.addEventListener('pointerdown', e => e.preventDefault());       // the math box keeps its selection
      tree.addEventListener('click', () => openTree(f));
      // Into a graph: the whole math as a line that follows it, or just the part selected (a copy).
      const gi = el('span', { class: 'qm-graphi', 'aria-hidden': 'true' });
      gi.innerHTML = '<svg viewBox="0 0 18 16" width="18" height="16"><path d="M2 1v13h15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M3.5 12.5C7 12 8 3.5 11 3.5s3.5 5 5.5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
      const gb = el('button', { type: 'button', class: 'chip qm-graphb', title: 'Graph this math (it follows changes). Select part of it to graph just that part.' }, gi, 'Graph it');
      const menu = el('div', { class: 'qm-menu', hidden: true });
      gb.addEventListener('pointerdown', e => e.preventDefault());
      gb.addEventListener('click', () => {
        const part = f.ed && f.ed.sel ? f.ed.copyText().trim() : '';
        const text = part || (f.ed ? f.ed.text() : f.text), rid = part ? null : f.el._rid;
        if (!text.trim()) { toast('Type some math first.'); return; }
        graphMenu(menu, g => { if (f.ed) f.close(); mathToGraph(text, rid, g); });
      });
      mathBox.replaceChildren(el('h3', {}, 'This math'), el('div', { class: 'qm-mtools' }, calc, tree, el('div', { class: 'qm-mwrap' }, gb, menu)));
    }
    // The Calculate button: on the math box being typed in (which: a function that says).
    function calcBtn(which) {
      const icon = el('span', { class: 'qm-calci', 'aria-hidden': 'true' }, '=');
      const b = el('button', { type: 'button', class: 'chip qm-calcb', title: 'Select part of the math: that part is worked out, as on the calculator (a + b shows 7, not 3 + 4)' }, icon, 'Calculate');
      b.addEventListener('pointerdown', e => e.preventDefault());       // the math box keeps its cursor and selection
      b.addEventListener('click', () => {
        const f = which();
        if (!f || !f.ed) { toast('Click into some math first, and select the part to work out.'); return; }
        f.ed.calc();
        f.text = f.ed.text();
        if (f.o.change) f.o.change(f);
        f.render();
      });
      return b;
    }
    function hints() { clearTimeout(hintT); hintT = setTimeout(drawHints, 300); }
    let hintBox = null;
    function usedLetters(q) {
      const out = new Set();
      for (const it of q.items) {
        if (it.k === 't') { for (const r of it.runs) if (typeof r === 'object') for (const n of varLetters(r.m)) out.add(n); }
        else for (const e of it.wg.st.ex) if (!e.fd) for (const n of varLetters(e.s)) if (n !== 'x' && n !== 'y') out.add(n);
      }
      return out;
    }
    function drawHints() {
      const q = S.cur;
      if (!hintBox || !q) return;
      const free = [...usedLetters(q)].filter(n => !q.vars.some(v => v.n === n)).sort();
      hintBox.replaceChildren();
      hintBox.hidden = !free.length;
      if (!free.length) return;
      hintBox.append(el('span', { class: 'muted' }, 'In your math:'));
      for (const n of free) {
        const b = el('button', { type: 'button', class: 'chip qm-letter', title: `Make ${shown(n)} a variable` }, shown(n));
        b.addEventListener('click', () => addVar(n));
        hintBox.append(b);
      }
    }
    function addVar(n) {
      const q = S.cur;
      if (!n) { const used = new Set(q.vars.map(v => v.n)); n = [...'abcdefghkmnpqrsuvw'].find(c => !used.has(c)) || 'a'; }
      if (q.vars.some(v => v.n === n)) return;
      q.vars.push({ n, set: 'Z', iv: DEFAULTS.Z });
      S.openVar = n;
      touch(); drawVars(); changed();
    }
    const changed = () => { redrawGraphs(); preview(); };
    // ----- Define a variable: a line each (its letter, where its value comes from, its value now); click one to
    // change it. Independent: picked from a range. Dependent: worked out from the others. -----
    const roMath = (t, fs = 16) => new MField(t, { fs, ro: true }).el;
    const RANGE = new WeakMap();          // a variable -> its range as being typed (ends can be mid-typing)
    const KIND = new WeakMap();           // a variable -> what it was as the other kind (to switch back)
    // A range: its parts (an interval or a list each, joined by ∪) and what's left out.
    function rangeOf(v) {
      const had = RANGE.get(v);
      if (had && rangeText(had) === v.iv) return had;
      const iv = readIv(v.iv), rg = { parts: [], ex: null };
      if (iv.err) rg.parts.push({ k: 'iv', lo: '-10', hi: '10', lo_: false, hi_: false });
      else {
        for (const p of iv.pieces) rg.parts.push({ k: 'iv', lo: p.lo.s, hi: p.hi.s, lo_: p.lo_, hi_: p.hi_ });
        if (iv.list.length) rg.parts.push({ k: 'ls', s: iv.list.map(x => x.s).join(',') });
        if (iv.minus.length) rg.ex = iv.minus.map(x => x.s).join(',');
      }
      RANGE.set(v, rg);
      return rg;
    }
    const rangeText = rg => rg.parts.map(p => (p.k === 'iv' ? `${p.lo_ ? '(' : '['}${p.lo}, ${p.hi}${p.hi_ ? ')' : ']'}` : `{${p.s}}`)).join(' ∪ ') + (rg.ex != null ? ` \\ {${rg.ex}}` : '');
    // Where a value comes from, drawn small (for its line).
    function rangeSum(v) {
      const out = el('span', { class: 'qm-vsum' });
      if (isDep(v)) { out.append(el('span', { class: 'qm-vop' }, '='), roMath(v.f || '?')); return out; }
      out.append(el('span', { class: 'qm-vop' }, '∈ ' + SETS[v.set]));
      const rg = rangeOf(v);
      rg.parts.forEach((p, k) => {
        if (k) out.append(el('span', { class: 'qm-vop' }, '∪'));
        if (p.k === 'iv') out.append(el('span', { class: 'qm-vbr' }, p.lo_ ? '(' : '['), roMath(p.lo || '?'), el('span', { class: 'qm-vbr' }, ','), roMath(p.hi || '?'), el('span', { class: 'qm-vbr' }, p.hi_ ? ')' : ']'));
        else out.append(el('span', { class: 'qm-vbr' }, '{'), roMath(p.s || '?'), el('span', { class: 'qm-vbr' }, '}'));
      });
      if (rg.ex != null) out.append(el('span', { class: 'qm-vop' }, '∖ {'), roMath(rg.ex || '?'), el('span', { class: 'qm-vbr' }, '}'));
      return out;
    }
    function drawVars() {
      const q = S.cur;
      if (!q) return;
      const env = envOf(q);
      const list = el('div', { class: 'qm-vlist' });
      S.varRows = [];
      for (const v of q.vars) { const r = varRow(q, v, env); S.varRows.push(r); list.append(r); }
      const add = el('button', { type: 'button', class: 'chip qm-vadd', title: 'A new variable' }, '+ Variable');
      add.addEventListener('click', () => addVar(null));
      hintBox = el('div', { class: 'qm-hints' });
      varBox.replaceChildren(el('div', { class: 'qm-vtop' }, el('h3', {}, 'Define a variable'), add), list, hintBox);
      drawHints();
    }
    // Each variable's line again (its value, its range as typed so far), leaving the one being changed as it is.
    function varHeads() {
      const q = S.cur;
      if (!q || !S.varRows) return;
      const env = envOf(q);
      for (const r of S.varRows) if (r._v && q.vars.includes(r._v)) r._head(env);
    }
    function varRow(q, v, env) {
      const open = S.openVar === v.n;
      const row = el('div', { class: 'qm-v' + (open ? ' open' : '') });
      row._v = v;
      const head = el('button', { type: 'button', class: 'qm-vhd', 'aria-expanded': String(open) });
      head.addEventListener('click', () => { S.openVar = open ? null : v.n; drawVars(); });
      let bad = null;
      row._head = env2 => {
        const t = varTrouble(v, q.vars, env2), x = env2.vals.get(v.n);
        head.replaceChildren(el('span', { class: 'qm-vl' }, roMath(asMath(v.n), 18)), rangeSum(v),
          el('span', { class: 'qm-vval', title: t || null }, x && !t ? roMath('=' + serVal(x).s, 15) : el('span', { class: 'qm-vwarn' }, '!')));
        head.title = t || '';
        row.classList.toggle('bad', !!t);
        if (bad) { bad.textContent = t; bad.hidden = !t; }
      };
      row.append(head);
      if (open) { const ed = varEdit(q, v); bad = ed._bad; row.append(ed); }
      row._head(env);
      return row;
    }
    function varEdit(q, v) {
      const box = el('div', { class: 'qm-ved' });
      const edited = () => { touch(); changed(); varHeads(); hints(); };
      const letter = el('input', { class: 'qm-vn', type: 'text', maxlength: '6', value: shown(v.n), 'aria-label': 'Letter' });
      letter.addEventListener('change', () => {
        const n = readName(letter.value);
        if (!n || q.vars.some(x => x !== v && x.n === n)) { letter.value = shown(v.n); toast(n ? `${shown(n)} is a variable already.` : 'A letter, maybe with a number under it, like a1.'); return; }
        v.n = n; S.openVar = n; letter.value = shown(n); edited();
      });
      letter.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); letter.blur(); } });
      const kind = el('div', { class: 'seg qm-vkind', role: 'group', 'aria-label': 'Kind of variable' });
      for (const [dep, t, tip] of [[false, 'Independent', 'Picked from a range'], [true, 'Dependent', 'Worked out from the other variables']]) {
        const b = el('button', { type: 'button', 'aria-pressed': String(isDep(v) === dep), title: tip }, t);
        b.addEventListener('click', () => {
          if (isDep(v) === dep) return;
          const was = KIND.get(v);
          KIND.set(v, isDep(v) ? { f: v.f } : { set: v.set, iv: v.iv });
          if (dep) { delete v.set; delete v.iv; v.f = was && was.f != null ? was.f : ''; }
          else { delete v.f; v.set = was && was.set ? was.set : 'Z'; v.iv = was && was.iv ? was.iv : DEFAULTS.Z; }
          touch(); changed(); drawVars();
        });
        kind.append(b);
      }
      const x = el('button', { type: 'button', class: 'qm-vx', title: `${shown(v.n)} is a letter again`, 'aria-label': `Stop ${shown(v.n)} being a variable` }, '×');
      x.addEventListener('click', () => { q.vars = q.vars.filter(w => w !== v); S.openVar = null; touch(); drawVars(); changed(); });
      box.append(el('div', { class: 'qm-vline' }, letter, kind, x));
      const fields = [];
      // Each part typed as on the calculator: Tab and Enter go on to the next.
      const field = (text, set, o = {}) => {
        const f = new MField(text, {
          fs: 17, minW: o.minW || 30, block: !!o.block,
          change: mf => { set(mf.text); edited(); },
          key: (k, mf) => {
            if (k === 'Enter' || k === 'Tab') { const nx = fields[fields.indexOf(f) + 1]; mf.close(); if (nx) nx.open('end'); return true; }
            if (k === 'Escape') { mf.inp.blur(); return true; }
            return false;
          },
        });
        f.el.classList.add('qm-vf');
        fields.push(f);
        return f.el;
      };
      if (isDep(v)) {
        box.append(el('div', { class: 'qm-vline qm-vdep' }, el('span', { class: 'qm-vop' }, roMath(asMath(v.n), 18), '='), field(v.f, t => { v.f = t; }, { minW: 140, block: true })));
      } else {
        const sets = el('div', { class: 'seg qm-vsets', role: 'group', 'aria-label': 'Which numbers' });
        for (const [k, t] of Object.entries(SET_NAMES)) {
          const b = el('button', { type: 'button', 'aria-pressed': String(v.set === k), title: t.replace(/^\S+\s+/, '') }, SETS[k]);
          b.addEventListener('click', () => {
            if (v.set === k) return;
            if (v.iv === DEFAULTS[v.set]) v.iv = DEFAULTS[k];       // an untouched range follows the set
            v.set = k;
            touch(); changed(); drawVars();
          });
          sets.append(b);
        }
        box.append(el('div', { class: 'qm-vline' }, sets));
        const rg = rangeOf(v), parts = el('div', { class: 'qm-rg' });
        const save = () => { v.iv = rangeText(rg); RANGE.set(v, rg); edited(); };
        const redraw = () => { fields.length = 0; drawParts(); };
        const bracket = (p, key, closed, opened) => {
          const b = el('button', { type: 'button', class: 'qm-rgb', title: p[key] ? 'Open: the end is left out' : 'Closed: the end is in' }, p[key] ? opened : closed);
          b.addEventListener('click', () => { p[key] = !p[key]; save(); redraw(); });
          return b;
        };
        const drop = f => { const b = el('button', { type: 'button', class: 'qm-lx', 'aria-label': 'Take this part off' }, '×'); b.addEventListener('click', () => { f(); save(); redraw(); }); return b; };
        const more = (t, f) => { const b = el('button', { type: 'button', class: 'qm-rgadd' }, t); b.addEventListener('click', () => { f(); save(); redraw(); const last = fields[fields.length - 1]; if (last) last.open('end'); }); return b; };
        function drawParts() {
          parts.replaceChildren();
          rg.parts.forEach((p, k) => {
            const line = el('div', { class: 'qm-rgp' }, el('span', { class: 'qm-rgu' }, k ? '∪' : ''));
            if (p.k === 'iv') line.append(bracket(p, 'lo_', '[', '('), field(p.lo, t => { p.lo = t; save(); }), el('span', { class: 'qm-rgc' }, ','), field(p.hi, t => { p.hi = t; save(); }), bracket(p, 'hi_', ']', ')'));
            else line.append(el('span', { class: 'qm-rgb fixed' }, '{'), field(p.s, t => { p.s = t; save(); }, { minW: 80 }), el('span', { class: 'qm-rgb fixed' }, '}'));
            if (rg.parts.length > 1) line.append(drop(() => rg.parts.splice(k, 1)));
            parts.append(line);
          });
          if (rg.ex != null) parts.append(el('div', { class: 'qm-rgp' }, el('span', { class: 'qm-rgu' }, '∖'), el('span', { class: 'qm-rgb fixed' }, '{'), field(rg.ex, t => { rg.ex = t; save(); }, { minW: 60 }), el('span', { class: 'qm-rgb fixed' }, '}'), drop(() => { rg.ex = null; })));
          parts.append(el('div', { class: 'qm-rgmore' },
            more('∪ Interval', () => rg.parts.push({ k: 'iv', lo: '', hi: '', lo_: false, hi_: false })),
            more('∪ List', () => rg.parts.push({ k: 'ls', s: '' })),
            rg.ex == null ? more('∖ Leave out', () => { rg.ex = ''; }) : null));
        }
        drawParts();
        box.append(parts);
      }
      box._bad = el('p', { class: 'qm-bad', role: 'alert', hidden: true });
      box.append(box._bad);
      return box;
    }
    // ----- a probability tree: part of the math branches into other ways it can go, each with its chance -----
    // A window over the page. The math is on the left; a part dragged across branches there, and its branches fan out
    // to the right, each with its chance on the way. A branch can branch again. Each split's chances start even.
    // Where the tree is: a path, [[k, j], ...] (the k-th split in the math there, its j-th branch).
    const HUES = ['152,4,83', '21,101,192', '0,137,123', '214,112,0', '106,27,154', '46,125,50'];
    const hueAt = (depth, k) => HUES[(depth * 2 + k) % HUES.length];
    // The colors for math at a depth of the tree: its own splits', then those inside the branch each one shows.
    function huesAt(depth) { return [0, 1, 2, 3].map(d => HUES.map((_, k) => hueAt(depth + d, k))); }
    const TR = { src: null, full: '', hist: [], fut: [], dlg: null, ro: null, seed: 1, clip: '', shown: new Map(), active: null };
    // A step in the tree that can be undone: what it was before.
    function treeStep(before) { TR.hist.push(before); if (TR.hist.length > 100) TR.hist.shift(); TR.fut.length = 0; treeButtons(); }
    function treeGo(back) {
      for (const c of TR.dlg._tree.querySelectorAll('.pt-box')) if (c._mf && c._mf.ed) c._mf.close();   // typing in one: a step first
      const from = back ? TR.hist : TR.fut, to = back ? TR.fut : TR.hist;
      if (!from.length) return;
      to.push(TR.full);
      TR.full = from.pop();
      pushOut(); drawTree(); drawSample(); treeButtons();
    }
    function treeButtons() {
      if (!TR.dlg) return;
      const typing = [...TR.dlg._tree.querySelectorAll('.pt-node')].some(n => n._before != null && n._before !== TR.full);
      TR.dlg._undo.disabled = !TR.hist.length && !typing;
      TR.dlg._redo.disabled = !TR.fut.length;
    }
    const pathKey = path => path.map(x => x.join('.')).join('/');
    function blockAt(R, path) {
      let b = R;
      for (const [k, j] of path) { const f = M.forksOf(b)[k]; if (!f || !f.blocks[j]) return null; b = f.blocks[j]; }
      return b;
    }
    const setItems = (b, items) => { b.items = items; for (const x of items) if (x.t !== 'c') x.parent = b; };
    // A change to the tree: f changes the math at a path in place. keep: it can be undone (Ctrl+Z, outside the math).
    function treeEdit(path, f, keep = true) {
      const R = M.fromText(TR.full), b = blockAt(R, path);
      if (!b || f(b) === false) return false;
      const t = M.toText(R);
      if (t === TR.full) return false;
      const before = TR.full;
      TR.full = t;
      if (keep) treeStep(before);
      pushOut();
      syncCards();
      return true;
    }
    // Each part of the tree shows its math as it is now (a change in a branch shows in the math it branches from).
    // Not the one being typed in: the change came from it.
    function syncCards() {
      if (!TR.dlg) return;
      const R = M.fromText(TR.full);
      for (const n of TR.dlg._tree.querySelectorAll('.pt-node')) {
        const mf = n._card && n._card._mf, b = mf && !mf.ed && blockAt(R, n._path);
        if (!b) continue;
        const t = M.toText(b);
        if (t !== mf.text) { mf.text = t; mf.render(); n._card.classList.toggle('empty', !t.trim()); }
      }
    }
    // The tree's math back in its math box (and the question), as it changes.
    function pushOut() {
      const mf = TR.src;
      if (!mf) return;
      mf.text = TR.full;
      mf.render();
      if (mf.o.change) mf.o.change(mf);
    }
    function treeWin() {
      if (TR.dlg) return TR.dlg;
      const d = TR.dlg = el('dialog', { class: 'pt-dlg', 'aria-labelledby': 'pt-title' });
      const x = el('button', { type: 'button', class: 'x', 'aria-label': 'Close' }, '×');
      x.addEventListener('click', () => { closeTree(); d.close(); });
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('class', 'pt-lines');
      svg.setAttribute('aria-hidden', 'true');
      const tree = el('div', { class: 'pt-tree' });
      tree.append(svg);
      const stage = el('div', { class: 'pt-stage' }, tree);
      // Right-drag moves around the tree.
      stage.addEventListener('contextmenu', e => e.preventDefault());
      stage.addEventListener('pointerdown', e => {
        if (e.button !== 2) return;
        e.preventDefault(); e.stopPropagation();
        const sx = e.clientX, sy = e.clientY, l = stage.scrollLeft, t = stage.scrollTop;
        stage.classList.add('panning');
        const mv = ev => { stage.scrollLeft = l - (ev.clientX - sx); stage.scrollTop = t - (ev.clientY - sy); };
        const up = () => { stage.classList.remove('panning'); removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); };
        addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
      }, true);
      // Define a variable, beside the tree while it's open (the same panel as beside the sheet).
      const vside = el('aside', { class: 'pt-side', 'aria-label': 'Variables' });
      const ver = el('span', { class: 'pt-ver' }), odds = el('span', { class: 'pt-odds muted' });
      const again = el('button', { type: 'button', class: 'chip' }, 'Another');
      again.addEventListener('click', () => { TR.seed = Math.floor(Math.random() * 4294967296); drawSample(); });
      const done = el('button', { type: 'button', class: 'btn pt-done' }, 'Done');
      done.addEventListener('click', () => { closeTree(); d.close(); });
      const un = histBtn(true), re = histBtn(false);
      un.addEventListener('click', () => treeGo(true));
      re.addEventListener('click', () => treeGo(false));
      d._undo = un; d._redo = re;
      d.append(
        el('div', { class: 'pv-head' }, el('h2', { id: 'pt-title' }, 'Probability tree'), el('div', { class: 'qm-hist pt-hist' }, un, re), calcBtn(() => TR.active), x),
        el('p', { class: 'pt-hint muted' }, 'Drag across math to branch it  ·  Click a chance to change it  ·  Right-drag to move around'),
        el('div', { class: 'pt-body' }, stage, vside),
        el('div', { class: 'pt-foot' }, el('span', { class: 'pt-foot-l' }, 'One version'), ver, odds, again, done));
      d._svg = svg; d._tree = tree; d._ver = ver; d._odds = odds; d._side = vside;
      d.addEventListener('close', closeTree);          // Esc too
      // Ctrl+Z, Ctrl+Y (or Ctrl+Shift+Z): undo and redo in the tree. In a branch being typed in, they undo its typing.
      d.addEventListener('keydown', e => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey || e.target.tagName === 'INPUT') return;
        const k = e.key.toLowerCase(), back = k === 'z' && !e.shiftKey, fwd = k === 'y' || (k === 'z' && e.shiftKey);
        if (!back && !fwd) return;
        e.preventDefault();
        treeGo(back);
      });
      TR.ro = new ResizeObserver(() => drawLines());
      box.append(d);
      return d;
    }
    // Opens on a math box's tree. What's selected in it branches first.
    function openTree(mf) {
      if (TR.src) return;
      const ed = mf.ed;
      let fresh = false;
      if (ed && ed.sel && ed.branch()) { mf.text = ed.text(); mf.render(); if (mf.o.change) mf.o.change(mf); fresh = true; }
      const text = ed ? ed.text() : mf.text;
      if (!text.trim()) { toast('Type some math first. Then part of it can branch.'); return; }
      const d = treeWin();
      TR.src = mf; TR.full = text; TR.hist = []; TR.fut = []; TR.shown.clear();
      TR.seed = Math.floor(Math.random() * 4294967296);
      if (ed) mf.close();
      drawTree(); treeButtons();
      d._side.append(varBox);
      d.showModal();
      drawSample();
      // The branch just made waits to be typed in.
      if (fresh) {
        const empty = [...d._tree.querySelectorAll('.pt-box')].filter(b => b._mf && !b._mf.text.trim()).pop();
        if (empty) empty._mf.open('end');
      }
    }
    function closeTree() {
      const mf = TR.src;
      if (!mf) return;
      pushOut();
      TR.src = null;
      TR.ro.disconnect();
      side.insertBefore(varBox, graphBox);           // Define a variable goes back beside the sheet
      [...TR.dlg._tree.children].forEach(c => { if (c !== TR.dlg._svg) c.remove(); });
      if (!mf.text.trim() && mf.o.close) mf.o.close(mf);        // the math all went: so does its box
    }
    function drawTree() {
      const d = TR.dlg;
      TR.ro.disconnect();
      TR.ro.observe(d._tree);
      [...d._tree.children].forEach(c => { if (c !== d._svg) c.remove(); });
      d._tree.append(nodeEl([], M.fromText(TR.full)));
      requestAnimationFrame(drawLines);
    }
    // Draw the part of the tree from a path again (its math, and all that branches from it).
    function redrawNode(path) {
      const old = TR.dlg._tree.querySelector(`.pt-node[data-path="${pathKey(path)}"]`), b = blockAt(M.fromText(TR.full), path);
      if (!old || !b) { drawTree(); return; }
      old.replaceWith(nodeEl(path, b));
      requestAnimationFrame(drawLines);
      drawSample();
    }
    function focusPath(path) {
      const n = TR.dlg._tree.querySelector(`.pt-node[data-path="${pathKey(path)}"]`);
      if (n) n._card._mf.open('end');
    }
    let sampleT = 0;
    const sampleSoon = () => { clearTimeout(sampleT); sampleT = setTimeout(drawSample, 300); };
    // One version of the tree's math, and the chance of getting it this way.
    function drawSample() {
      const d = TR.dlg;
      if (!d || !TR.src) return;
      const picks = [];
      const t = settle(TR.full, TR.seed, 'w', picks);
      d._ver.replaceChildren(new MField(t, { fs: 20, ro: true }).el);
      const p = picks.reduce((a, r) => rmul(a, r) || a, R1);
      d._odds.textContent = picks.length ? `chance ${ratStr(p)}` : '';
    }
    // Some math in the tree (the whole math, or a branch), and the splits in it to its right.
    function nodeEl(path, b) {
      const depth = path.length;
      const node = el('div', { class: 'pt-node', 'data-path': pathKey(path) });
      const card = el('div', { class: 'pt-box' + (depth ? '' : ' root') });
      const kids = el('div', { class: 'pt-kids' });
      node._card = card; node._kids = kids; node._path = path;
      const f = new MField(M.toText(b), {
        fs: depth ? 19 : 22, minW: 36, hues: huesAt(depth),
        open: mf => { node._before = TR.full; TR.active = mf; },
        change: mf => {
          treeEdit(path, bb => setItems(bb, M.fromText(mf.text).items), false);
          card.classList.toggle('empty', !mf.text.trim());
          treeButtons();
          if (M.forksOf(M.fromText(mf.text)).length !== node._n) drawKids(node, path);
          requestAnimationFrame(drawLines);
          sampleSoon();
        },
        close: mf => { if (TR.active === mf) TR.active = null; if (node._before != null && node._before !== TR.full) treeStep(node._before); node._before = null; },
        branch: (mf, fk) => { const k = mf.ed ? M.forksOf(mf.ed.root).indexOf(fk) : -1; if (k >= 0) focusPath([...path, [k, 1]]); },
        forkClick: (mf, fk) => {
          const g = mf.ed && node._kids.children[M.forksOf(mf.ed.root).indexOf(fk)];
          if (!g) return;
          g.classList.remove('flash'); void g.offsetWidth; g.classList.add('flash');
          g.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
        },
        key: (k, mf) => {
          if (k === 'Escape' || (!depth && k === 'Enter')) { mf.inp.blur(); return true; }
          if (!depth) return false;
          const [fk, j] = path[depth - 1], up = path.slice(0, -1);
          if (k === 'Enter') { addBranch(up, fk, j + 1); return true; }
          if (k === 'ArrowDown' || k === 'ArrowUp') { focusPath([...up, [fk, j + (k === 'ArrowDown' ? 1 : -1)]]); return true; }
          if (k === 'Backspace' && mf.ed && mf.ed.empty()) {
            const ub = blockAt(M.fromText(TR.full), up), f0 = ub && M.forksOf(ub)[fk], last = !!f0 && f0.blocks.length === 1;
            mf.close(); dropBranch(up, fk, j);
            focusPath(last ? up : [...up, [fk, Math.max(0, j - 1)]]);
            return true;
          }
          return false;
        },
      });
      card._mf = f;
      card.classList.toggle('empty', !f.text.trim());          // an empty branch: nothing goes there
      card.append(f.el);
      // Copy (this math and all that branches from it), and for a branch, take it off.
      const tools = el('div', { class: 'pt-tools' });
      const cp = el('button', { type: 'button', class: 'pt-tb', title: 'Copy this and its branches', 'aria-label': 'Copy this and its branches' });
      cp.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="5" y="5" width="9" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 3.5V3a1.5 1.5 0 0 0-1.5-1.5h-6A1.5 1.5 0 0 0 2 3v6.5A1.5 1.5 0 0 0 3.5 11H4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
      cp.addEventListener('click', () => copyNode(path));
      tools.append(cp);
      if (depth) {
        const [fk, j] = path[depth - 1];
        const x = el('button', { type: 'button', class: 'pt-tb pt-x', title: 'Take this branch off', 'aria-label': 'Delete this branch' }, '×');
        x.addEventListener('click', () => dropBranch(path.slice(0, -1), fk, j));
        tools.append(x);
      }
      card.append(tools);
      node.append(card, kids);
      TR.ro.observe(card);
      drawKids(node, path, b);
      return node;
    }
    function drawKids(node, path, b) {
      b = b || blockAt(M.fromText(TR.full), path);
      const forks = b ? M.forksOf(b) : [];
      node._n = forks.length;
      node._kids.replaceChildren(...forks.map((fk, k) => forkEl(path, fk, k)));
      node._kids.hidden = !forks.length;
      requestAnimationFrame(drawLines);
    }
    // A split: its branches, each with its chance, and + Branch.
    function forkEl(path, fk, k) {
      const g = el('div', { class: 'pt-fork' });
      g.style.setProperty('--fc', `rgb(${hueAt(path.length, k)})`);
      g._col = hueAt(path.length, k);
      const ch = chances(psOf(fk));
      fk.blocks.forEach((q, j) => g.append(el('div', { class: 'pt-br' }, chanceEl(path, k, j, fk, ch), nodeEl([...path, [k, j]], q), descEl(path, k, j, fk))));
      for (const row of g.querySelectorAll(':scope > .pt-br')) row._desc = row.lastElementChild;
      const add = el('button', { type: 'button', class: 'pt-add', title: 'Another way this part can go' }, '+ Branch');
      add.addEventListener('click', () => addBranch(path, k, fk.blocks.length));
      const paste = el('button', { type: 'button', class: 'pt-add pt-paste', title: 'Paste what you copied as another branch' }, 'Paste branch');
      paste.addEventListener('click', () => pasteBranch(path, k));
      const foot = el('div', { class: 'pt-foot2' }, add, paste);
      if (!ch.ok) foot.append(el('span', { class: 'pt-warn' }, `These chances add to ${ratStr(ch.total)}, not 1. They'll be scaled to fit.`));
      g.append(foot);
      return g;
    }
    function addBranch(path, k, at) {
      treeEdit(path, b => { const f = M.forksOf(b)[k]; if (!f) return false; f.blocks.splice(at, 0, { items: [], node: f }); f.p = psOf(f); f.p.splice(at, 0, null); if (f.d) f.d.splice(at, 0, null); });
      redrawNode(path);
      focusPath([...path, [k, at]]);
    }
    // A branch taken off. Take them all off, and that part doesn't branch any more: the math it showed stays, not
    // highlighted. (Taking off the first branch shows the next one; the math shown before that is what stays.)
    function dropBranch(path, k, j) {
      const key = pathKey(path) + '#' + k;
      treeEdit(path, b => {
        const f = M.forksOf(b)[k];
        if (!f) return false;
        if (j === 0 && f.blocks.length > 1 && f.blocks[0].items.length && !TR.shown.has(key)) TR.shown.set(key, M.toText(f.blocks[0]));
        if (f.blocks.length === 1) {
          const pb = f.parent, at = pb.items.indexOf(f);
          const keep = TR.shown.has(key) ? M.fromText(TR.shown.get(key)).items : f.blocks[0].items;
          TR.shown.delete(key);
          pb.items.splice(at, 1, ...keep);
          for (const x of keep) if (x.t !== 'c') x.parent = pb;
          return;
        }
        f.p = psOf(f);
        f.blocks.splice(j, 1); f.p.splice(j, 1);
        if (f.d) f.d.splice(j, 1);
      });
      redrawNode(path);
    }
    // Copy a part of the tree: its math and all that branches from it. It pastes as a branch anywhere in the tree
    // (Paste branch), or into any math (Ctrl+V), the sheet's too.
    function copyNode(path) {
      const b = blockAt(M.fromText(TR.full), path);
      if (!b) return;
      TR.clip = M.toText(b);
      const put = e => { e.preventDefault(); e.clipboardData.setData(CLIP, JSON.stringify({ runs: [{ m: TR.clip }] })); e.clipboardData.setData('text/plain', TR.clip); };
      document.addEventListener('copy', put, { once: true, capture: true });
      try { document.execCommand('copy'); } catch {}
      document.removeEventListener('copy', put, { capture: true });
      TR.dlg.classList.add('has-clip');
      toast('Copied. Paste branch puts it under any split, or Ctrl+V puts it in any math.');
    }
    function pasteBranch(path, k) {
      if (!TR.clip) return;
      treeEdit(path, b => {
        const f = M.forksOf(b)[k];
        if (!f) return false;
        const q = { items: [], node: f };
        setItems(q, M.fromText(TR.clip).items);
        f.p = psOf(f); f.blocks.push(q); f.p.push(null);
        if (f.d) f.d.push(null);
      });
      redrawNode(path);
    }
    // A branch's description, on its line: as typed, or (on hover) + Note to add one. Click to type it; clear it to
    // take it off.
    const DESC_BAD = /[⟪⟫¦⦃⦄⦗⦘⟦⟧]/g;
    function descEl(path, k, j, fk) {
      const t = fk.d && fk.d[j] ? fk.d[j] : '';
      const b = el('button', { type: 'button', class: 'pt-d' + (t ? '' : ' none'), title: t ? 'Its description. Click to change it.' : 'Add a description to this branch' }, t || '+ Note');
      b.addEventListener('click', () => {
        const inp = el('input', { class: 'pt-d pt-din', type: 'text', maxlength: '80', value: t, placeholder: 'A description', 'aria-label': 'Description of this branch' });
        inp.style.left = b.style.left; inp.style.top = b.style.top;
        const row = b.parentElement;
        b.replaceWith(inp); row._desc = inp;
        inp.focus(); inp.select();
        let gone = false;
        const finish = save => {
          if (gone) return;
          gone = true;
          const v = inp.value.replace(DESC_BAD, '').replace(/\s+/g, ' ').trim().slice(0, 80);
          if (save && v !== t) treeEdit(path, bb => { const f = M.forksOf(bb)[k]; if (!f) return false; f.d = f.d && f.d.length === f.blocks.length ? f.d : f.blocks.map(() => null); f.d[j] = v || null; if (!f.d.some(Boolean)) delete f.d; });
          const pb = blockAt(M.fromText(TR.full), path), nf = pb && M.forksOf(pb)[k];
          const nb = descEl(path, k, j, nf || fk);
          inp.replaceWith(nb); row._desc = nb;
          drawLines();
        };
        inp.addEventListener('keydown', e => {
          if (e.key === 'Enter') { e.preventDefault(); finish(true); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        });
        inp.addEventListener('blur', () => finish(true));
        drawLines();
      });
      return b;
    }
    // A branch's chance on its way: as set (1/4, 0.25, 25%), or its even share (lighter). Click to type it; clear it
    // for an even share again.
    const chanceMath = t => String(t).replace(/^\s*(\d+)\s*\/\s*(\d+)\s*$/, '{($1)/($2)}');
    function chanceEl(path, k, j, fk, ch) {
      const set = ch.set[j], r = ch.ps[j];
      const b = el('button', { type: 'button', class: 'pt-p' + (set ? ' set' : '') + (ch.ok ? '' : ' bad'),
        title: set ? 'Its chance. Clear it for an even share.' : 'An even share. Click to set its chance.', 'aria-label': `Chance ${set ? fk.p[j] : ratStr(r)}` });
      b.append(new MField(set ? chanceMath(fk.p[j]) : chanceMath(ratStr(r)), { fs: 15, ro: true }).el);
      b.addEventListener('click', () => {
        const inp = el('input', { class: 'pt-pin', type: 'text', value: set ? fk.p[j] : '', placeholder: ratStr(r), spellcheck: 'false', autocomplete: 'off', 'aria-label': 'Chance of this branch: like 1/4, 0.25 or 25%' });
        b.replaceWith(inp);
        inp.focus(); inp.select();
        let gone = false;
        const finish = save => {
          if (gone) return;
          const t = inp.value.trim();
          if (save && t && !readChance(t)) { inp.classList.add('bad'); inp.title = 'A chance from 0 to 1: like 1/4, 0.25 or 25%'; return; }
          gone = true;
          if (save) treeEdit(path, bb => { const f = M.forksOf(bb)[k]; if (!f) return false; f.p = psOf(f); f.p[j] = t || null; });
          redrawNode(path);
        };
        inp.addEventListener('input', () => inp.classList.remove('bad'));
        inp.addEventListener('keydown', e => {
          if (e.key === 'Enter') { e.preventDefault(); finish(true); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        });
        inp.addEventListener('blur', () => { if (!gone) { if (inp.classList.contains('bad') || (inp.value.trim() && !readChance(inp.value))) finish(false); else finish(true); } });
      });
      return b;
    }
    // The lines: from each math to its split's chances, then on to each branch, in the split's color.
    function drawLines() {
      const d = TR.dlg;
      if (!d || !d.open) return;
      const tree = d._tree, svg = d._svg, o = tree.getBoundingClientRect();
      svg.setAttribute('width', tree.scrollWidth); svg.setAttribute('height', tree.scrollHeight);
      const at = (e, side) => { const r = e.getBoundingClientRect(); return [(side ? r.right : r.left) - o.left, r.top + r.height / 2 - o.top]; };
      let out = '';
      for (const g of tree.querySelectorAll('.pt-fork')) {
        const card = g.parentElement.parentElement._card;
        if (!card) continue;
        const [x0, y0] = at(card, true), col = g._col;
        for (const row of g.querySelectorAll(':scope > .pt-br')) {
          const pill = row.firstElementChild, node = row.querySelector(':scope > .pt-node'), kid = node && node._card, desc = row._desc;
          if (!kid) continue;
          const [x1, y1] = at(pill, false), [x2, y2] = at(pill, true), [x3, y3] = at(kid, false);
          out += `<path d="M${x0} ${y0}L${x1} ${y1}M${x2} ${y2}L${x3} ${y3}" stroke="rgb(${col})"/>`;
          // Its description sits on the slanted line, halfway along.
          if (desc) { const rr = row.getBoundingClientRect(); desc.style.left = `${(x0 + x1) / 2 - (rr.left - o.left)}px`; desc.style.top = `${(y0 + y1) / 2 - (rr.top - o.top)}px`; }
        }
      }
      svg.innerHTML = out;
    }
    function drawGraphPanel() {
      const it = S.sel && S.sel.k === 'g' ? S.sel : null;
      graphBox.hidden = !it;
      S.panelRows = null;
      if (!it) { graphBox.replaceChildren(); return; }
      const st = it.wg.st, view = S.views.get(it.id);
      const seg = el('div', { class: 'seg qm-seg', role: 'group', 'aria-label': 'How the graph is kept' });
      for (const [still, t] of [[1, 'Still picture'], [0, 'Interactive']]) {
        const b = el('button', { type: 'button', 'aria-pressed': String(it.still === still) }, t);
        b.addEventListener('click', () => {
          it.still = still;
          for (const x of seg.children) x.setAttribute('aria-pressed', String(x === b));
          if (view) view.badge.textContent = still ? 'Still picture' : 'Interactive';
          touch(); preview();
        });
        seg.append(b);
      }
      const ul = el('ol', { class: 'qm-lines' });
      const rows = [];
      const shown = st.ex.map((e, i) => i).filter(i => !st.ex[i].fd && !st.ex[i].au);
      shown.forEach((i, j) => {
        const e = st.ex[i];
        const dot = el('button', { type: 'button', class: 'qm-dot' + (e.h ? ' off' : ''), title: e.h ? 'Show this line' : 'Hide this line', 'aria-label': e.h ? 'Show this line' : 'Hide this line' });
        dot.style.setProperty('--c', e.c || INK);
        dot.addEventListener('click', () => { if (e.h) delete e.h; else e.h = true; touch(); drawGraphPanel(); redrawSoon(); preview(); });
        // A line that follows math in a text box: changing it here makes it its own.
        const src = it.links && it.links[e.id] ? runOf(S.cur, it.links[e.id]) : null;
        const link = src ? el('button', { type: 'button', class: 'qm-link', title: 'Follows math in a text box. Click (or change it here) to make it its own.', 'aria-label': 'Stop following the math' }) : null;
        const unlink = () => { if (it.links) { delete it.links[e.id]; if (!Object.keys(it.links).length) delete it.links; } if (link) link.remove(); };
        if (link) {
          link.innerHTML = '<svg viewBox="0 0 16 16" width="15" height="15"><path d="M6.5 9.5l3-3M7 4.5l1.3-1.3a2.6 2.6 0 0 1 3.7 3.7L10.7 8.2M9 11.5l-1.3 1.3a2.6 2.6 0 0 1-3.7-3.7L5.3 7.8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
          link.addEventListener('click', () => { unlink(); touch(); });
        }
        const f = new MField(e.s, {
          fs: 17, block: true, minW: 200,
          change: mf => { e.s = mf.text; unlink(); touch(); redrawSoon(); preview(); hints(); },
          key: (k, mf) => {
            if (k === 'Enter') { const n = G.addLine(st, i); touch(); drawGraphPanel(); refocusAt(n); return true; }
            if (k === 'ArrowDown' || k === 'ArrowUp') { const r = rows[j + (k === 'ArrowDown' ? 1 : -1)]; if (r) r.open('end'); return true; }
            if (k === 'Backspace' && mf.ed && mf.ed.empty() && shown.length > 1) { G.delLine(st, i); touch(); drawGraphPanel(); redrawSoon(); preview(); const r = S.panelRows && S.panelRows[Math.max(0, j - 1)]; if (r) r.open('end'); return true; }
            if (k === 'Escape') { mf.inp.blur(); return true; }
            return false;
          },
        });
        rows.push(f);
        const x = el('button', { type: 'button', class: 'qm-lx', title: 'Take this line off', 'aria-label': 'Delete this line' }, '×');
        x.addEventListener('click', () => { G.delLine(st, i); touch(); drawGraphPanel(); redrawSoon(); preview(); });
        ul.append(el('li', { class: 'qm-line' + (src ? ' linked' : '') }, dot, f.el, link, x));
      });
      function refocusAt(n) { requestAnimationFrame(() => { const list = st.ex.map((e, i) => i).filter(i => !st.ex[i].fd && !st.ex[i].au); const j = list.indexOf(n); const r = S.panelRows && S.panelRows[j]; if (r) r.open('end'); }); }
      S.panelRows = rows;
      const add = el('button', { type: 'button', class: 'chip' }, '+ Line');
      add.addEventListener('click', () => { const n = G.addLine(st, st.ex.length - 1, '', true); touch(); drawGraphPanel(); refocusAt(n); });
      // Math from the text boxes, picked from a list: its line follows it.
      const from = el('button', { type: 'button', class: 'chip', title: 'Pick math from the text boxes to graph' }, '+ From the math');
      const pick = el('div', { class: 'qm-pick', hidden: true });
      from.addEventListener('click', () => {
        if (!pick.hidden) { pick.hidden = true; return; }
        const have = new Set(Object.values(it.links || {}));
        const runs = [];
        for (const t of S.cur.items) if (t.k === 't') for (const r of t.runs) if (typeof r === 'object' && r.m.trim()) runs.push(r);
        if (!runs.length) { toast('There is no math in the text boxes yet.'); return; }
        pick.replaceChildren(...runs.map(r => {
          const b = el('button', { type: 'button', class: 'qm-pickm' + (have.has(r.id) ? ' had' : ''), title: have.has(r.id) ? 'In this graph already' : 'Graph this' }, roMath(r.m, 15));
          b.addEventListener('click', () => { pick.hidden = true; if (!r.id) r.id = uid(); mathToGraph(r.m, r.id, it); });
          return b;
        }));
        pick.hidden = false;
      });
      graphBox.replaceChildren(el('h3', {}, 'Graph'), seg, ul, el('div', { class: 'qm-gadd' }, add, from), pick);
    }

    // Ctrl+Z undoes, Ctrl+Y (or Ctrl+Shift+Z) redoes, on the question. Not in a math box being typed in, or a field
    // like the name: those undo their own typing.
    document.addEventListener('keydown', e => {
      if (!S.cur || !box.offsetParent || (TR.dlg && TR.dlg.open) || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase(), back = k === 'z' && !e.shiftKey, fwd = k === 'y' || (k === 'z' && e.shiftKey);
      if (!back && !fwd) return;
      const a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
      if (a && a.isContentEditable && !box.contains(a)) return;
      if (!(a && box.contains(a)) && a !== document.body) return;
      e.preventDefault();
      histGo(back);
    });
    // Delete (or Backspace) takes off the chosen text box or graph, when nothing is being typed in.
    document.addEventListener('keydown', e => {
      if (!S.sel || !box.offsetParent || (e.key !== 'Delete' && e.key !== 'Backspace') || (TR.dlg && TR.dlg.open)) return;
      const a = document.activeElement;
      if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
      e.preventDefault();
      removeItem(S.sel);
    });
    addEventListener('resize', () => { if (S.cur && box.offsetParent) redrawGraphs(); });
    // Math boxes inside what's selected in a text box show it.
    document.addEventListener('selectionchange', () => {
      if (!sheet) return;
      const s = getSelection(), r = s.rangeCount ? s.getRangeAt(0) : null, on = !!r && !r.collapsed && sheet.contains(r.commonAncestorContainer);
      for (const m of sheet.querySelectorAll('.qi-text > .qm-math')) m.classList.toggle('picked', on && r.intersectsNode(m));
    });

    drawList(); drawMain(); drawSide();
    Promise.resolve(store.load()).then(j => {
      const list = j && Array.isArray(j.questions) ? j.questions : [];
      S.qs = list.map(cleanQ).filter(Boolean);
      openQ([...S.qs].sort((a, b) => b.updated - a.updated)[0] || null);
    }).catch(() => { drawList(); drawMain(); });
    return { refresh() { if (S.cur) { redrawGraphs(); preview(true); } } };
  }

  window.RTNQuestions = { mount, clean: cleanQ, version, boardParts, view: verView, _: { fill, pick, serVal, settle, chances, varLetters } };
})();

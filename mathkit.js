/* Roaming the Numerals: MathKit, the maths reader shared by the board's widgets.
 *
 *   MathKit.parse(text)          -> { ok, node } or { ok: false, error, at }
 *   MathKit.analyze(texts, o)    -> what each line is (a curve, a slider, a point...) and the functions to draw it
 *   MathKit.layout(node, c, fs)  -> a box to draw neatly on a canvas: { w, a, d, draw(c, x, baseline) }
 *
 * Text is typed the way it is said: 2x, 3sin x, sin^2(x), x^2, sqrt(x), |x|, pi, log_2(x), f(x) = ...
 * A piecewise function: cases(x^2 : x < 0; 2x : 0 ≤ x < 3 and a > 1; 5) (each piece its maths, then : and when it
 * applies; a piece with nothing after the : applies otherwise). Conditions join with and, or.
 * Nothing here runs typed text as code: it is read into a tree and worked out from that.
 */
(() => {
  'use strict';

  // ---------- reading text into tokens ----------
  // Function names, longest first so "arcsin" wins over "sin". (acos is a times cos, as in Desmos: the inverse is
  // written arccos or cos^-1.)
  const FN = ['arcsin', 'arccos', 'arctan', 'arccsc', 'arcsec', 'arccot', 'nthroot', 'sinh', 'cosh', 'tanh',
    'sin', 'cos', 'tan', 'csc', 'sec', 'cot', 'sqrt', 'cbrt', 'floor', 'ceil', 'round', 'sign', 'exp', 'abs', 'mod', 'min', 'max',
    'nCr', 'nPr', 'ln', 'log'];
  const WORDS = [...FN, 'theta', 'pi', 'tau', 'cases', 'and', 'or'].sort((a, b) => b.length - a.length);
  const INVERSE = { sin: 'arcsin', cos: 'arccos', tan: 'arctan', csc: 'arccsc', sec: 'arcsec', cot: 'arccot' };
  const TRIG = new Set(['sin', 'cos', 'tan', 'csc', 'sec', 'cot']);
  const ATRIG = new Set(['arcsin', 'arccos', 'arctan', 'arccsc', 'arcsec', 'arccot']);
  const CONST = { pi: Math.PI, 'π': Math.PI, e: Math.E, tau: 2 * Math.PI, 'τ': 2 * Math.PI };

  function normalise(s) {
    return String(s == null ? '' : s)
      .replace(/[−–—]/g, '-').replace(/[×·⋅∙]/g, '*').replace(/÷/g, '/')
      .replace(/≤|<=|=</g, '≤').replace(/≥|>=|=>/g, '≥')
      .replace(/\*\*/g, '^').replace(/²/g, '^2').replace(/³/g, '^3')
      .replace(/√/g, ' sqrt ').replace(/∛/g, ' cbrt ')
      .replace(/θ/g, ' theta ').replace(/π/g, ' pi ').replace(/τ/g, ' tau ');
  }

  function tokenize(src) {
    const s = normalise(src), out = [];
    let i = 0;
    const isL = ch => /[A-Za-z]/.test(ch);
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (/[0-9.]/.test(ch)) {
        const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
        if (!m) throw err('A lone point', i);
        out.push({ k: 'num', v: parseFloat(m[1]), s: m[1], at: i }); i += m[1].length; continue;
      }
      if (isL(ch)) {
        // A run of letters is split into known words and single letters: "xsinx" is x · sin x.
        let j = i;
        while (j < s.length && isL(s[j])) j++;
        const run = s.slice(i, j);
        let p = 0;
        while (p < run.length) {
          const w = WORDS.find(w => run.startsWith(w, p));
          if (w) {
            const at = i + p;
            if (w === 'pi' || w === 'tau') out.push({ k: 'id', v: w === 'pi' ? 'π' : 'τ', at });
            else if (w === 'theta') out.push({ k: 'id', v: 'θ', at });
            else if (w === 'cases' || w === 'and' || w === 'or') out.push({ k: w, at });
            else out.push({ k: 'fn', v: w, at });
            p += w.length;
          } else { out.push({ k: 'id', v: run[p], at: i + p }); p++; }
        }
        i = j;
        // A subscript on a letter: a_1, b_{12}, x_n, θ_1. A subscripted letter is a letter of its own, used like any
        // other (a slider, a function's name or input). Without brackets it's the digits, or one letter: a_1x is a₁·x.
        // (A log's base is read by the parser.)
        const last = out[out.length - 1];
        let q = i;
        while (s[q] === ' ') q++;
        if (s[q] === '_' && last.k === 'id') {
          const m = /^_(\{\s*([A-Za-z0-9]+)\s*\}|\d+|[A-Za-z])/.exec(s.slice(q));
          if (m) { last.v += '_' + (m[2] || m[1]); i = q + m[0].length; }
        }
        continue;
      }
      if (ch === '_') { out.push({ k: '_', at: i }); i++; continue; }
      if ('≤≥<>='.includes(ch)) { out.push({ k: 'rel', v: ch, at: i }); i++; continue; }
      if ('+-*/^!,|:;'.includes(ch)) { out.push({ k: ch, at: i }); i++; continue; }
      if (ch === '(' || ch === '{' || ch === '[') { out.push({ k: '(', b: ch, at: i }); i++; continue; }
      if (ch === ')' || ch === '}' || ch === ']') { out.push({ k: ')', b: ch, at: i }); i++; continue; }
      throw err(`"${ch}" isn't something I can read`, i);
    }
    return out;
  }
  function err(msg, at) { const e = new Error(msg); e.at = at; e.mk = true; return e; }

  // ---------- reading tokens into a tree ----------
  // Nodes: num, var, neg, add, sub, mul (imp: written side by side), div, pow, fn (name, args, pw), call (name, args),
  // abs, paren, fact, tuple, rel (op, a, b), pw (rows: [{ v, c }], c null: otherwise), and / or (a, b), cmp (ops, items).
  function parse(src) {
    try {
      const text = String(src == null ? '' : src);
      if (!text.trim()) return { ok: true, node: null };
      const toks = tokenize(text);
      const P = new Parser(toks);
      const node = P.top();
      if (P.i < toks.length) throw err(toks[P.i].k === ')' ? 'One bracket too many' : "Something doesn't fit here", toks[P.i].at);
      return { ok: true, node };
    } catch (e) {
      if (!e.mk) throw e;
      return { ok: false, error: e.message, at: e.at };
    }
  }
  class Parser {
    constructor(t) { this.t = t; this.i = 0; this.abs = 0; }
    peek(o = 0) { return this.t[this.i + o]; }
    is(k, o = 0) { const t = this.peek(o); return !!t && t.k === k; }
    take(k) {
      const t = this.peek();
      if (!t || (k && t.k !== k)) throw err(k === ')' ? 'A bracket is missing' : t ? "Something doesn't fit here" : 'Something is missing at the end', t ? t.at : -1);
      this.i++; return t;
    }
    top() {
      const a = this.expr();
      if (this.is('rel')) {
        const op = this.take().v, b = this.expr();
        if (this.is('rel')) throw err('One = or < at a time, for now', this.peek().at);
        return { t: 'rel', op, a, b };
      }
      return a;
    }
    expr() {
      let a = this.term();
      while (this.is('+') || this.is('-')) {
        const op = this.take().k, b = this.term();
        a = { t: op === '+' ? 'add' : 'sub', a, b };
      }
      return a;
    }
    // Can the next token start a factor written right after another (2x, x(x+1), 3sin x)?
    startsFactor() {
      const t = this.peek();
      if (!t) return false;
      if (t.k === '|') return this.abs === 0;
      return t.k === 'num' || t.k === 'id' || t.k === 'fn' || t.k === '(' || t.k === 'cases';
    }
    term() {
      let a = this.unary();
      for (;;) {
        if (this.is('*') || this.is('/')) {
          const op = this.take().k, b = this.unary();
          a = op === '*' ? { t: 'mul', a, b } : { t: 'div', a, b };
        } else if (this.startsFactor()) {
          const b = this.power();
          a = { t: 'mul', a, b, imp: true };
        } else return a;
      }
    }
    unary() {
      if (this.is('-')) { this.take(); return { t: 'neg', a: this.unary() }; }
      if (this.is('+')) { this.take(); return this.unary(); }
      return this.power();
    }
    power() {
      const base = this.postfix();
      if (this.is('^')) { this.take(); return { t: 'pow', a: base, b: this.unary() }; }
      return base;
    }
    postfix() {
      let a = this.primary();
      while (this.is('!')) { this.take(); a = { t: 'fact', a }; }
      return a;
    }
    primary() {
      const t = this.peek();
      if (!t) throw err('Something is missing at the end', -1);
      if (t.k === 'num') { this.i++; return { t: 'num', v: t.v, s: t.s }; }
      if (t.k === 'id') {
        this.i++;
        // f(x): a letter right before a bracket. Whether that's a function or "times" is decided once we know
        // which letters are functions.
        if (this.is('(')) {
          const args = this.args();
          return { t: 'call', n: t.v, args };
        }
        return { t: 'var', n: t.v };
      }
      if (t.k === 'fn') return this.fn();
      if (t.k === 'cases') return this.cases();
      if (t.k === 'and' || t.k === 'or') throw err(`"${t.k}" goes in a piecewise function's condition`, t.at);
      if (t.k === '(') {
        this.i++;
        const a = this.expr();
        if (this.is(',')) {
          const items = [a];
          while (this.is(',')) { this.take(); items.push(this.expr()); }
          this.take(')');
          return { t: 'tuple', items };
        }
        this.take(')');
        return t.b === '{' ? { t: 'paren', a, cb: true } : { t: 'paren', a };
      }
      if (t.k === '|') {
        this.i++; this.abs++;
        const a = this.expr();
        this.abs--;
        this.take('|');
        return { t: 'abs', a };
      }
      throw err(t.k === ')' ? 'A bracket closes before it opens' : "Something doesn't fit here", t.at);
    }
    // cases(maths : condition; maths : condition; maths): the first piece whose condition holds; one with no
    // condition holds otherwise. A piece with nothing in it at all is skipped (a new one, not typed in yet).
    cases() {
      const at = this.take('cases').at;
      this.take('(');
      const rows = [];
      for (;;) {
        const empty = this.is(':') || this.is(';') || this.is(')');
        let v = null, c = null;
        if (!empty) v = this.expr();
        if (this.is(':')) { this.take(); if (!this.is(';') && !this.is(')')) c = this.cond(); }
        if (v) rows.push({ v, c });
        else if (c) throw err('A piece is missing its maths', at);
        if (this.is(';')) { this.take(); continue; }
        this.take(')');
        break;
      }
      if (!rows.length) throw err('A piecewise function needs a piece', at);
      return { t: 'pw', rows };
    }
    cond() {
      let a = this.condAnd();
      while (this.is('or')) { this.take(); a = { t: 'or', a, b: this.condAnd() }; }
      return a;
    }
    condAnd() {
      let a = this.compare();
      while (this.is('and')) { this.take(); a = { t: 'and', a, b: this.compare() }; }
      return a;
    }
    // x < 2, or a chain: 0 ≤ x < 3.
    compare() {
      const items = [this.expr()], ops = [];
      while (this.is('rel')) { ops.push(this.take().v); items.push(this.expr()); }
      if (!ops.length) throw err('A condition needs < > ≤ ≥ or =', this.peek() ? this.peek().at : -1);
      return { t: 'cmp', ops, items };
    }
    args() {
      this.take('(');
      const list = [this.expr()];
      while (this.is(',')) { this.take(); list.push(this.expr()); }
      this.take(')');
      return list;
    }
    fn() {
      let n = this.take('fn').v, pw = null, base = null;
      // log_2(x), log_{10} x
      if (n === 'log' && this.is('_')) {
        this.take();
        if (this.is('(')) { this.take(); base = this.expr(); this.take(')'); }
        else { const b = this.take(); if (b.k === 'num') base = { t: 'num', v: b.v, s: b.s }; else if (b.k === 'id') base = { t: 'var', n: b.v }; else throw err('A base for log is missing', b.at); }
      }
      // sin^2 x is (sin x)^2; sin^-1 x is arcsin x.
      if (this.is('^')) {
        this.take();
        const neg = this.is('-') ? (this.take(), true) : false;
        let e;
        if (this.is('(')) { this.take(); e = this.expr(); this.take(')'); }
        else { const b = this.take(); if (b.k !== 'num') throw err('A power is missing', b.at); e = { t: 'num', v: b.v, s: b.s }; }
        if (neg && e.t === 'num' && e.v === 1 && INVERSE[n]) n = INVERSE[n];
        else pw = neg ? { t: 'neg', a: e } : e;
      }
      let args, pr = false;
      if (this.is('(')) { args = this.args(); pr = true; }
      else {
        // Without brackets, a function takes what comes right after it up to the next + or − or function: sin 2x.
        if (!this.startsFactor() && !this.is('-')) throw err(`${n} needs something to work on`, this.peek() ? this.peek().at : -1);
        let a = this.is('-') ? (this.take(), { t: 'neg', a: this.power() }) : this.power();
        while (this.startsFactor() && !this.is('fn')) a = { t: 'mul', a, b: this.power(), imp: true };
        args = [a];
      }
      const want = { nthroot: 2, mod: 2, nCr: 2, nPr: 2 }[n];
      if (want && args.length !== want) throw err(`${n} needs ${want} things, split by a comma`, -1);
      if (!want && n !== 'min' && n !== 'max' && args.length !== 1) throw err(`${n} takes one thing`, -1);
      return { t: 'fn', n, args, pw, base, pr };
    }
  }

  // ---------- what's in a tree ----------
  function walk(n, f) {
    if (!n || typeof n !== 'object') return;
    f(n);
    for (const k of ['a', 'b', 'pw', 'base']) if (n[k]) walk(n[k], f);
    for (const k of ['args', 'items']) if (n[k]) for (const c of n[k]) walk(c, f);
    if (n.rows) for (const r of n.rows) { walk(r.v, f); if (r.c) walk(r.c, f); }
  }
  function letters(n) { const s = new Set(); walk(n, m => { if (m.t === 'var') s.add(m.n); if (m.t === 'call') s.add(m.n); }); return s; }

  // ---------- working out a tree ----------
  const RAD = Math.PI / 180;
  function gamma(z) {
    if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
    const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61571250210417,
      12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    z -= 1;
    let x = c[0];
    for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
    const t = z + g + 0.5;
    return Math.sqrt(2 * Math.PI) * Math.pow(t, z + 0.5) * Math.exp(-t) * x;
  }
  function fact(v) {
    if (v < 0 && Number.isInteger(v)) return NaN;
    if (Number.isInteger(v) && v <= 170) { let r = 1; for (let i = 2; i <= v; i++) r *= i; return r; }
    return gamma(v + 1);
  }
  // Powers of negative numbers: (−8)^(1/3) is −2, the way it's taught.
  function pow(a, b) {
    if (a >= 0 || Number.isInteger(b)) return Math.pow(a, b);
    for (let q = 3; q <= 15; q += 2) {
      const p = b * q, pr = Math.round(p);
      if (Math.abs(p - pr) < 1e-9) return (pr % 2 ? -1 : 1) * Math.pow(-a, b);
    }
    return NaN;
  }
  const mod = (a, b) => a - b * Math.floor(a / b);
  function choose(n, r) { if (r < 0 || r > n) return 0; return Math.round(fact(n) / (fact(r) * fact(n - r))); }

  // Which pieces of piecewise functions were used since the last pwMark(): a graph doesn't join one piece to the next.
  let pwTrace = 0;
  function pwMark() { const v = pwTrace; pwTrace = 0; return v; }
  const CMP = {
    '<': (a, b) => a < b, '>': (a, b) => a > b, '≤': (a, b) => a <= b, '≥': (a, b) => a >= b,
    '=': (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)),
  };
  // Build a fast function of a scope (an object of letter values) from a tree.
  // env: { fns: name -> { params, body }, deg }
  function compile(n, env, depth = 0) {
    const C = m => compile(m, env, depth);
    switch (n.t) {
      case 'num': { const v = n.v; return () => v; }
      case 'var': {
        const name = n.n;
        if (name in CONST) { const v = CONST[name]; return s => (name in s ? s[name] : v); }
        return s => { const v = s[name]; return v === undefined ? NaN : v; };
      }
      case 'neg': { const a = C(n.a); return s => -a(s); }
      case 'add': { const a = C(n.a), b = C(n.b); return s => a(s) + b(s); }
      case 'sub': { const a = C(n.a), b = C(n.b); return s => a(s) - b(s); }
      case 'mul': { const a = C(n.a), b = C(n.b); return s => a(s) * b(s); }
      case 'div': { const a = C(n.a), b = C(n.b); return s => a(s) / b(s); }
      case 'pow': {
        const a = C(n.a);
        if (n.b.t === 'num') { const v = n.b.v; if (v === 2) return s => { const x = a(s); return x * x; }; return s => pow(a(s), v); }
        const b = C(n.b); return s => pow(a(s), b(s));
      }
      case 'paren': return C(n.a);
      case 'abs': { const a = C(n.a); return s => Math.abs(a(s)); }
      case 'fact': { const a = C(n.a); return s => fact(a(s)); }
      case 'pw': {
        const vs = n.rows.map(r => C(r.v)), cs = n.rows.map(r => (r.c ? C(r.c) : null)), m = vs.length;
        return s => {
          for (let k = 0; k < m; k++) if (!cs[k] || cs[k](s)) { pwTrace = (pwTrace * 7 + k + 1) % 1e9; return vs[k](s); }
          pwTrace = (pwTrace * 7 + 9) % 1e9;
          return NaN;
        };
      }
      case 'and': { const a = C(n.a), b = C(n.b); return s => !!a(s) && !!b(s); }
      case 'or': { const a = C(n.a), b = C(n.b); return s => !!a(s) || !!b(s); }
      case 'cmp': {
        const xs = n.items.map(C), fs = n.ops.map(o => CMP[o]);
        return s => {
          let p = xs[0](s);
          for (let k = 0; k < fs.length; k++) { const q = xs[k + 1](s); if (!fs[k](p, q)) return false; p = q; }
          return true;
        };
      }
      case 'tuple': throw err('A point goes on its own line', -1);
      case 'rel': throw err('Only one = per line', -1);
      case 'call': {
        const f = env.fns && env.fns.get(n.n);
        if (f) {
          if (depth > 40) throw err('A function that uses itself', -1);
          if (f.params.length !== n.args.length) throw err(`${n.n} takes ${f.params.length} thing${f.params.length === 1 ? '' : 's'}`, -1);
          const body = f.compiled || (f.compiled = compile(f.body, env, depth + 1)), args = n.args.map(C), ps = f.params;
          return s => { const s2 = Object.create(s); for (let i = 0; i < ps.length; i++) s2[ps[i]] = args[i](s); return body(s2); };
        }
        // Not a function: a(x + 1) is a times (x + 1).
        if (n.args.length !== 1) throw err(`${n.n} isn't a function`, -1);
        const a = C({ t: 'var', n: n.n }), b = C(n.args[0]);
        return s => a(s) * b(s);
      }
      case 'fn': {
        const args = n.args.map(C), x = args[0], deg = !!env.deg, k = deg ? RAD : 1, ik = deg ? 1 / RAD : 1;
        let f;
        switch (n.n) {
          case 'sin': f = s => Math.sin(x(s) * k); break;
          case 'cos': f = s => Math.cos(x(s) * k); break;
          case 'tan': f = s => Math.tan(x(s) * k); break;
          case 'csc': f = s => 1 / Math.sin(x(s) * k); break;
          case 'sec': f = s => 1 / Math.cos(x(s) * k); break;
          case 'cot': f = s => Math.cos(x(s) * k) / Math.sin(x(s) * k); break;
          case 'arcsin': f = s => Math.asin(x(s)) * ik; break;
          case 'arccos': f = s => Math.acos(x(s)) * ik; break;
          case 'arctan': f = s => Math.atan(x(s)) * ik; break;
          case 'arccsc': f = s => Math.asin(1 / x(s)) * ik; break;
          case 'arcsec': f = s => Math.acos(1 / x(s)) * ik; break;
          case 'arccot': f = s => (Math.PI / 2 - Math.atan(x(s))) * ik; break;
          case 'sinh': f = s => Math.sinh(x(s)); break;
          case 'cosh': f = s => Math.cosh(x(s)); break;
          case 'tanh': f = s => Math.tanh(x(s)); break;
          case 'sqrt': f = s => Math.sqrt(x(s)); break;
          case 'cbrt': f = s => Math.cbrt(x(s)); break;
          case 'nthroot': { const r = args[1]; f = s => pow(r(s), 1 / x(s)); break; }
          case 'ln': f = s => Math.log(x(s)); break;
          case 'log': {
            if (n.base) { const b = C(n.base); f = s => Math.log(x(s)) / Math.log(b(s)); } else f = s => Math.log10(x(s));
            break;
          }
          case 'exp': f = s => Math.exp(x(s)); break;
          case 'abs': f = s => Math.abs(x(s)); break;
          case 'floor': f = s => Math.floor(x(s)); break;
          case 'ceil': f = s => Math.ceil(x(s)); break;
          case 'round': f = s => Math.round(x(s)); break;
          case 'sign': f = s => Math.sign(x(s)); break;
          case 'mod': { const b = args[1]; f = s => mod(x(s), b(s)); break; }
          case 'min': f = s => Math.min(...args.map(g => g(s))); break;
          case 'max': f = s => Math.max(...args.map(g => g(s))); break;
          case 'nCr': { const b = args[1]; f = s => choose(x(s), b(s)); break; }
          case 'nPr': { const b = args[1]; f = s => { const a = x(s), r = b(s); return r < 0 || r > a ? 0 : Math.round(fact(a) / fact(a - r)); }; break; }
          default: throw err(`${n.n} isn't ready yet`, -1);
        }
        if (n.pw) { const p = C(n.pw); return s => pow(f(s), p(s)); }
        return f;
      }
      default: throw err('Something I can\'t work out', -1);
    }
  }

  // ---------- what each line of a list is ----------
  // texts: the lines, in order. o.deg: angles in degrees. Each result:
  //   { kind: 'y' (y = f(x)), 'x' (x = g(y)), 'implicit' (F(x, y) = 0), 'point', 'slider', 'value', 'define',
  //     'fn' (a function; drawn too if it's of x), 'ineq', 'blank', 'error'; f, F, px, py, value, name, error }
  // Also: free (letters used but never given a value: each wants a slider), scope (every value worked out).
  const isNumNode = n => n && (n.t === 'num' || (n.t === 'neg' && n.a.t === 'num'));
  const numOf = n => (n.t === 'num' ? n.v : -n.a.v);
  const XY = new Set(['x', 'y']);
  function analyze(texts, o = {}) {
    const lines = texts.map(t => ({ src: t, ...parse(t) }));
    const fns = new Map(), defs = new Map(), out = [];
    // First, the functions and the letters given a value.
    lines.forEach((L, i) => {
      if (!L.ok || !L.node || L.node.t !== 'rel' || L.node.op !== '=') return;
      const { a, b } = L.node;
      if (a.t === 'call' && a.args.every(p => p.t === 'var') && !XY.has(a.n) && !fns.has(a.n)) {
        fns.set(a.n, { params: a.args.map(p => p.n), body: b, line: i });
      } else if (a.t === 'var' && !XY.has(a.n) && !(a.n in CONST) && !defs.has(a.n)) {
        const used = letters(b);
        if (!used.has('x') && !used.has('y') && !used.has(a.n)) defs.set(a.n, { node: b, line: i, slider: isNumNode(b) });
      }
    });
    const env = { fns, deg: !!o.deg };
    // Values, worked out in whatever order they lean on each other.
    const scope = {};
    const known = n => n in scope || n in CONST || fns.has(n);
    let left = [...defs.keys()], guard = 0;
    while (left.length && guard++ < 50) {
      const next = [];
      for (const k of left) {
        const d = defs.get(k), need = [...letters(d.node)].filter(n => !known(n) && !fns.has(n) && n !== k);
        if (need.some(n => defs.has(n))) { next.push(k); continue; }
        try { scope[k] = compile(d.node, env)(scope); } catch { scope[k] = NaN; }
      }
      if (next.length === left.length) { for (const k of next) scope[k] = NaN; break; }
      left = next;
    }
    const free = new Set();
    // skip: a function's own input letters (P(t) = … : t is its input, never a slider).
    const note = (node, skip) => {
      for (const n of letters(node)) if (!XY.has(n) && !known(n) && !defs.has(n) && !fns.has(n) && !(skip && skip.includes(n))) free.add(n);
    };
    lines.forEach((L, i) => {
      const r = { i, src: L.src, node: L.node || null };
      out.push(r);
      if (!L.ok) { r.kind = 'error'; r.error = L.error; return; }
      const n = L.node;
      if (!n) { r.kind = 'blank'; return; }
      try {
        if (n.t === 'rel' && n.op !== '=') { r.kind = 'ineq'; note(n); return; }
        if (n.t === 'tuple') {
          if (n.items.length !== 2) { r.kind = 'error'; r.error = 'A point has two numbers'; return; }
          const u = new Set([...letters(n.items[0]), ...letters(n.items[1])]);
          // (cos t, sin t): t runs along a range, and it draws a curve (a parametric curve). t isn't a slider then,
          // unless it's been given a value of its own.
          const par = u.has('t') && !defs.has('t');
          for (const m of n.items) for (const q of letters(m)) if (!(par && q === 't') && !XY.has(q) && !known(q) && !defs.has(q) && !fns.has(q)) free.add(q);
          r.kind = par ? 'param' : 'point'; r.px = compile(n.items[0], env); r.py = compile(n.items[1], env);
          if (u.has('x') || u.has('y')) { r.kind = 'error'; r.error = par ? 'Use t, not x or y, to draw a curve this way' : 'A point needs numbers, not x or y'; }
          return;
        }
        if (n.t === 'rel') {
          const { a, b } = n;
          const fd = a.t === 'call' && fns.get(a.n);
          if (fd && fd.line === i) {
            note(b, fd.params);
            r.kind = 'fn'; r.name = a.n;
            const ps = fd.params, f = compile(b, { ...env, fns }), used = letters(b);
            // Drawn when it's a function of x (or of any one letter used like x): f(x) = x^2, P(t) = 2t, h(y) = y + 1.
            if (ps.length === 1 && (!used.has('y') || ps[0] === 'y')) { const p = ps[0]; r.plot = 'y'; r.f = s => { const s2 = Object.create(s); s2[p] = s.x; return f(s2); }; }
            return;
          }
          const dd = a.t === 'var' && defs.get(a.n);
          if (dd && dd.line === i) {
            note(b);
            r.name = a.n; r.value = scope[a.n];
            r.kind = dd.slider ? 'slider' : 'define';
            return;
          }
          note(n);
          const la = letters(a), lb = letters(b);
          if (a.t === 'var' && a.n === 'y' && !lb.has('y')) { r.kind = 'y'; r.f = compile(b, env); return; }
          if (b.t === 'var' && b.n === 'y' && !la.has('y')) { r.kind = 'y'; r.f = compile(a, env); return; }
          if (a.t === 'var' && a.n === 'x' && !lb.has('x')) { r.kind = 'x'; r.f = compile(b, env); return; }
          if (b.t === 'var' && b.n === 'x' && !la.has('x')) { r.kind = 'x'; r.f = compile(a, env); return; }
          if (la.has('x') || la.has('y') || lb.has('x') || lb.has('y')) {
            const fa = compile(a, env), fb = compile(b, env);
            r.kind = 'implicit'; r.F = s => fa(s) - fb(s);
            return;
          }
          r.kind = 'error'; r.error = 'Nothing here to draw';
          return;
        }
        note(n);
        const u = letters(n);
        if (u.has('y') && u.has('x')) { r.kind = 'error'; r.error = 'Add "= …" to draw this'; return; }
        if (u.has('x')) { r.kind = 'y'; r.f = compile(n, env); return; }
        if (u.has('y')) { r.kind = 'x'; r.f = compile(n, env); r.bare = true; return; }
        r.kind = 'value'; r.f = compile(n, env);
      } catch (e) {
        if (!e.mk) throw e;
        r.kind = 'error'; r.error = e.message;
      }
    });
    for (const r of out) if (r.kind === 'value') { try { r.value = r.f(scope); } catch { r.value = NaN; } }
    return { lines: out, free: [...free].sort(), scope, fns, defs };
  }

  // ---------- drawing a tree neatly on a canvas ----------
  // A box: w (width), a (height above the baseline), d (depth below it), draw(c, x, y) with y the baseline.
  // fs: the font size. Colour: whatever fillStyle and strokeStyle the canvas has.
  const SERIF = '"Times New Roman", Times, serif';
  const fontOf = (fs, it) => `${it ? 'italic ' : ''}${fs}px ${SERIF}`;
  function textBox(c, s, fs, it = false, dx = 0) {
    c.font = fontOf(fs, it);
    const w = c.measureText(s).width + dx;
    return { w, a: fs * 0.72, d: fs * 0.22, draw(c2, x, y) { c2.font = fontOf(fs, it); c2.fillText(s, x, y); } };
  }
  function row(boxes) {
    const w = boxes.reduce((t, b) => t + b.w, 0), a = Math.max(0, ...boxes.map(b => b.a)), d = Math.max(0, ...boxes.map(b => b.d));
    return { w, a, d, draw(c, x, y) { let p = x; for (const b of boxes) { b.draw(c, p, y); p += b.w; } } };
  }
  function gap(w) { return { w, a: 0, d: 0, draw() {} }; }
  const OP = { '=': '=', '<': '<', '>': '>', '≤': '≤', '≥': '≥' };
  // Brackets that grow with what they hold.
  function wrap(c, inner, fs, open, close) {
    const tall = inner.a + inner.d > fs * 1.25;
    if (!tall) {
      const L = textBox(c, open, fs), R = textBox(c, close, fs);
      return row([L, inner, R]);
    }
    const a = inner.a + fs * 0.08, d = inner.d + fs * 0.08, bw = fs * 0.32;
    const side = (left, bar) => ({
      w: bw, a, d,
      draw(c2, x, y) {
        c2.save(); c2.lineWidth = Math.max(1, fs * 0.06); c2.lineCap = 'round'; c2.beginPath();
        const top = y - a, bot = y + d, mid = (top + bot) / 2;
        if (bar) { c2.moveTo(x + bw / 2, top); c2.lineTo(x + bw / 2, bot); }
        else if (left) { c2.moveTo(x + bw * 0.8, top); c2.quadraticCurveTo(x + bw * 0.05, mid, x + bw * 0.8, bot); }
        else { c2.moveTo(x + bw * 0.2, top); c2.quadraticCurveTo(x + bw * 0.95, mid, x + bw * 0.2, bot); }
        c2.stroke(); c2.restore();
      },
    });
    const bar = open === '|';
    return row([side(true, bar), inner, side(false, bar)]);
  }
  const strip = n => (n && n.t === 'paren' ? n.a : n);
  // A big { from top to bottom, bw wide, in the canvas's colour.
  function brace(c2, x, top, bot, bw, fs) {
    const mid = (top + bot) / 2, r = Math.min(fs * 0.3, (mid - top) / 2), xr = x + bw * 0.9, xm = x + bw * 0.5, xl = x + bw * 0.08;
    c2.save(); c2.lineWidth = Math.max(1, fs * 0.06); c2.lineCap = 'round'; c2.lineJoin = 'round'; c2.strokeStyle = c2.fillStyle; c2.beginPath();
    c2.moveTo(xr, top); c2.quadraticCurveTo(xm, top, xm, top + r); c2.lineTo(xm, mid - r); c2.quadraticCurveTo(xm, mid, xl, mid);
    c2.quadraticCurveTo(xm, mid, xm, mid + r); c2.lineTo(xm, bot - r); c2.quadraticCurveTo(xm, bot, xr, bot);
    c2.stroke(); c2.restore();
  }
  // A piecewise function's pieces in two columns (the maths, then when) behind a big {. rows: [[maths box, when box]].
  function piecesBox(rows, fs) {
    const gapC = fs * 0.9, lead = fs * 0.3, bw = fs * 0.55, ind = bw + fs * 0.14;
    const vw = Math.max(0, ...rows.map(r => r[0].w)), cw = Math.max(0, ...rows.map(r => r[1].w));
    const H = rows.reduce((t, r) => t + Math.max(r[0].a, r[1].a) + Math.max(r[0].d, r[1].d), 0) + lead * (rows.length - 1);
    const axis = fs * 0.3, pad = fs * 0.08, a = H / 2 + axis + pad, d = H / 2 - axis + pad;
    return {
      w: ind + vw + gapC + cw + fs * 0.1, a, d: Math.max(d, fs * 0.2),
      draw(c2, x, y, rec) {
        brace(c2, x, y - a, y + d, bw, fs);
        let top = y - a + pad;
        for (const [v, w] of rows) {
          const base = top + Math.max(v.a, w.a);
          v.draw(c2, x + ind, base, rec);
          w.draw(c2, x + ind + vw + gapC, base, rec);
          top = base + Math.max(v.d, w.d) + lead;
        }
      },
    };
  }
  // "otherwise", lighter, for a piece with no condition.
  function otherwise(c, fs) {
    const t = textBox(c, 'otherwise', fs * 0.8);
    return { w: t.w, a: t.a, d: t.d, draw(c2, x, y) { c2.save(); c2.globalAlpha *= 0.5; t.draw(c2, x, y); c2.restore(); } };
  }
  function layout(n, c, fs = 20) {
    if (!n) return gap(0);
    const L = m => layout(m, c, fs), sp = fs * 0.22;
    switch (n.t) {
      case 'num': return textBox(c, n.s != null ? n.s : String(n.v), fs);
      case 'var': {
        const [base, sub] = n.n.split('_');
        const up = base === 'π' || base === 'τ' || base === 'θ';
        const b = textBox(c, base, fs, !up);
        if (!sub) return b;
        const s = textBox(c, sub, fs * 0.65);
        return { w: b.w + s.w, a: b.a, d: Math.max(b.d, fs * 0.3), draw(c2, x, y) { b.draw(c2, x, y); s.draw(c2, x + b.w, y + fs * 0.25); } };
      }
      case 'neg': return row([textBox(c, '−', fs), L(n.a)]);
      case 'add': return row([L(n.a), gap(sp), textBox(c, '+', fs), gap(sp), L(n.b)]);
      case 'sub': return row([L(n.a), gap(sp), textBox(c, '−', fs), gap(sp), L(n.b)]);
      case 'mul': return n.imp ? row([L(n.a), gap(fs * 0.04), L(n.b)]) : row([L(n.a), gap(sp * 0.6), textBox(c, '·', fs), gap(sp * 0.6), L(n.b)]);
      case 'div': {
        const k = 0.86, top = layout(strip(n.a), c, fs * k), bot = layout(strip(n.b), c, fs * k);
        const w = Math.max(top.w, bot.w) + fs * 0.3, axis = fs * 0.3, th = Math.max(1, fs * 0.05);
        return {
          w, a: axis + th + top.d + top.a + fs * 0.06, d: -axis + th + bot.a + bot.d + fs * 0.06,
          draw(c2, x, y) {
            const ly = y - axis;
            top.draw(c2, x + (w - top.w) / 2, ly - th - top.d - fs * 0.04);
            bot.draw(c2, x + (w - bot.w) / 2, ly + th + bot.a + fs * 0.04);
            c2.fillRect(x + fs * 0.06, ly - th / 2, w - fs * 0.12, th);
          },
        };
      }
      case 'pow': {
        const b = L(n.a), e = layout(strip(n.b), c, fs * 0.68), rise = Math.max(b.a * 0.55, fs * 0.38);
        return { w: b.w + e.w + fs * 0.04, a: Math.max(b.a, rise + e.a), d: b.d, draw(c2, x, y) { b.draw(c2, x, y); e.draw(c2, x + b.w + fs * 0.04, y - rise); } };
      }
      case 'paren': return n.cb ? L(n.a) : wrap(c, L(n.a), fs, '(', ')');
      case 'abs': return wrap(c, L(n.a), fs, '|', '|');
      case 'fact': return row([L(n.a), textBox(c, '!', fs)]);
      case 'tuple': {
        const parts = [];
        n.items.forEach((m, i) => { if (i) parts.push(textBox(c, ',', fs), gap(sp)); parts.push(L(m)); });
        return wrap(c, row(parts), fs, '(', ')');
      }
      case 'rel': return row([L(n.a), gap(sp * 1.3), textBox(c, OP[n.op] || n.op, fs), gap(sp * 1.3), L(n.b)]);
      case 'pw': return piecesBox(n.rows.map(r => [L(r.v), r.c ? L(r.c) : otherwise(c, fs)]), fs);
      case 'cmp': {
        const parts = [L(n.items[0])];
        n.ops.forEach((o, i) => parts.push(gap(sp * 1.3), textBox(c, OP[o] || o, fs), gap(sp * 1.3), L(n.items[i + 1])));
        return row(parts);
      }
      case 'and': case 'or': return row([L(n.a), gap(sp * 1.6), textBox(c, n.t, fs), gap(sp * 1.6), L(n.b)]);
      case 'call': {
        const parts = [];
        n.args.forEach((m, i) => { if (i) parts.push(textBox(c, ',', fs), gap(sp)); parts.push(L(m)); });
        return row([L({ t: 'var', n: n.n }), wrap(c, row(parts), fs, '(', ')')]);
      }
      case 'fn': {
        if (n.n === 'sqrt' || n.n === 'cbrt' || n.n === 'nthroot') {
          const body = layout(strip(n.n === 'nthroot' ? n.args[1] : n.args[0]), c, fs);
          const idx = n.n === 'cbrt' ? textBox(c, '3', fs * 0.55) : n.n === 'nthroot' ? layout(n.args[0], c, fs * 0.55) : null;
          const pad = fs * 0.12, hook = fs * 0.55, a = body.a + pad + fs * 0.06, d = body.d + fs * 0.04, iw = idx ? Math.max(0, idx.w - hook * 0.45) : 0;
          return {
            w: iw + hook + body.w + fs * 0.12, a, d,
            draw(c2, x, y) {
              const x0 = x + iw;
              c2.save(); c2.lineWidth = Math.max(1, fs * 0.055); c2.lineJoin = 'round'; c2.beginPath();
              c2.moveTo(x0, y - fs * 0.25); c2.lineTo(x0 + hook * 0.25, y - fs * 0.32); c2.lineTo(x0 + hook * 0.55, y + d - fs * 0.04);
              c2.lineTo(x0 + hook * 0.92, y - a + fs * 0.03); c2.lineTo(x0 + hook + body.w + fs * 0.08, y - a + fs * 0.03);
              c2.stroke(); c2.restore();
              if (idx) idx.draw(c2, x, y - fs * 0.38);
              body.draw(c2, x0 + hook, y);
            },
          };
        }
        if (n.n === 'abs') return wrap(c, L(n.args[0]), fs, '|', '|');
        let name = textBox(c, n.n, fs);
        if (n.base) { const b = layout(n.base, c, fs * 0.65), nm = name; name = { w: nm.w + b.w, a: nm.a, d: Math.max(nm.d, fs * 0.35), draw(c2, x, y) { nm.draw(c2, x, y); b.draw(c2, x + nm.w, y + fs * 0.28); } }; }
        if (n.pw) { const e = layout(strip(n.pw), c, fs * 0.65), nm = name; name = { w: nm.w + e.w, a: Math.max(nm.a, fs * 0.38 + e.a), d: nm.d, draw(c2, x, y) { nm.draw(c2, x, y); e.draw(c2, x + nm.w, y - fs * 0.38); } }; }
        const parts = [];
        n.args.forEach((m, i) => { if (i) parts.push(textBox(c, ',', fs), gap(sp)); parts.push(L(m)); });
        const arg = row(parts);
        return n.pr ? row([name, wrap(c, arg, fs, '(', ')')]) : row([name, gap(fs * 0.18), arg]);
      }
      default: return textBox(c, '?', fs);
    }
  }
  // A line's tree with the letters that have values (sliders) written as their numbers, tidied the way it would be
  // written by hand: 1x is x, + −3 is − 3, 2·3 keeps its dot. skip: letters to leave alone (a function's own letters).
  function plug(node, scope, skip = new Set()) {
    const NUM = v => {
      const a = Math.abs(v), s = fmt(a).replace('−', '');
      return v < 0 ? { t: 'neg', a: { t: 'num', v: a, s } } : { t: 'num', v: a, s };
    };
    const isNeg = n => n && n.t === 'neg';
    const isOne = n => n && n.t === 'num' && n.v === 1;
    const startsNum = n => !!n && (n.t === 'num' || n.t === 'neg' || ((n.t === 'pow' || n.t === 'mul' || n.t === 'fact') && startsNum(n.a)));
    const P = n => {
      if (!n || typeof n !== 'object') return n;
      switch (n.t) {
        case 'var': return n.n in scope && !skip.has(n.n) && !XY.has(n.n) && Number.isFinite(scope[n.n]) ? NUM(scope[n.n]) : n;
        case 'call': {
          const args = n.args.map(P);
          if (!(n.n in scope) || skip.has(n.n) || !Number.isFinite(scope[n.n]) || args.length !== 1) return { ...n, args };
          return P({ t: 'mul', a: { t: 'var', n: n.n }, b: { t: 'paren', a: n.args[0] }, imp: true });
        }
        case 'neg': { const a = P(n.a); if (isNeg(a)) return a.a; if (a.t === 'num' && a.v === 0) return a; return { t: 'neg', a: a.t === 'add' || a.t === 'sub' ? { t: 'paren', a } : a }; }
        case 'add': case 'sub': {
          const a = P(n.a), b = P(n.b);
          if (b.t === 'num' && b.v === 0) return a;
          if (n.t === 'add' && a.t === 'num' && a.v === 0) return b;
          if (isNeg(b)) return { t: n.t === 'add' ? 'sub' : 'add', a, b: b.a };
          return { t: n.t, a, b };
        }
        case 'mul': {
          const a = P(n.a), b = P(n.b);
          if (isOne(a) && n.imp) return b;
          if (isNeg(a) && isOne(a.a) && n.imp) return { t: 'neg', a: b };
          const b2 = isNeg(b) ? { t: 'paren', a: b } : b;
          return { t: 'mul', a, b: b2, imp: n.imp && !startsNum(b2) };
        }
        case 'pow': { const a = P(n.a), b = P(n.b); return { t: 'pow', a: isNeg(a) ? { t: 'paren', a } : a, b }; }
        case 'fact': { const a = P(n.a); return { t: 'fact', a: isNeg(a) ? { t: 'paren', a } : a }; }
        case 'div': return { t: 'div', a: P(n.a), b: P(n.b) };
        case 'paren': return { ...n, a: P(n.a) };
        case 'abs': return { t: 'abs', a: P(n.a) };
        case 'tuple': return { t: 'tuple', items: n.items.map(P) };
        case 'rel': return { t: 'rel', op: n.op, a: P(n.a), b: P(n.b) };
        case 'pw': return { t: 'pw', rows: n.rows.map(r => ({ v: P(r.v), c: r.c && P(r.c) })) };
        case 'cmp': return { t: 'cmp', ops: n.ops, items: n.items.map(P) };
        case 'and': case 'or': return { t: n.t, a: P(n.a), b: P(n.b) };
        case 'fn': return { ...n, args: n.args.map(P), pw: n.pw && P(n.pw), base: n.base && P(n.base) };
        default: return n;
      }
    };
    return P(node);
  }
  // A line of text, neatly if it reads, as typed if it doesn't.
  function layoutText(src, c, fs) {
    const p = parse(src);
    if (p.ok && p.node) return layout(p.node, c, fs);
    return textBox(c, String(src || ''), fs * 0.9);
  }
  // A number to show: short, without floating-point dust.
  function fmt(v, digits = 6) {
    if (!Number.isFinite(v)) return Number.isNaN(v) ? 'undefined' : v > 0 ? '∞' : '−∞';
    if (Math.abs(v) < 1e-12) return '0';
    const a = Math.abs(v);
    let s = a >= 1e6 || a < 1e-4 ? v.toExponential(Math.max(0, digits - 2)).replace(/\.?0+e/, 'e') : String(parseFloat(v.toPrecision(digits)));
    return s.replace('-', '−');
  }

  // _: the pieces the maths editor (mathedit.js) builds on.
  window.MathKit = { parse, analyze, compile, layout, layoutText, letters, fmt, tokenize, plug, pwMark, CONST, TRIG, ATRIG, _: { FN, WORDS, textBox, fontOf, piecesBox, otherwise } };
})();

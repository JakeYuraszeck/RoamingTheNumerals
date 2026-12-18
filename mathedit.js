/* Roaming the Numerals: the math editor, typing that builds the math as you go (shared by the board's widgets).
 *
 * Typing works the way it does in Desmos:
 *   /      a fraction: what was just typed goes on top, and the cursor goes to the bottom
 *   ^  _   a power or a small number below (the cursor goes up into it; → comes back out)
 *   ( [    a pair of brackets; )  steps out of them        |  absolute value bars
 *   sqrt   a square root sign   cbrt  a cube root   nthroot  a root with a box for which root
 *   pi theta tau   π θ τ        *  ·        <=  ≤        >=  ≥        a1  a₁ (a number right after a letter)
 *   {      a piecewise function: a big { with a box for each piece's math and one for when it applies (its
 *          condition: x < 2, 0 ≤ x < 3, with and / or). Tab goes from the math to its condition, Enter makes the next
 *          piece (Enter on an empty piece leaves). An empty condition means "otherwise".
 *   ← → move through it all; ↑ ↓ between the top and bottom of a fraction; Shift+← → selects; Ctrl+Z undoes
 *
 * What's typed is kept as plain text (MathKit reads it): fractions as {(top)/(bottom)}, powers as ^2 or ^(…),
 * roots as sqrt(…) and nthroot(n, …), bars as abs(…), piecewise functions as cases(math : when; math : when), and a
 * part that branches (a probability tree's split, from branch()) as ⟪branch¦branch¦…⟫, a branch whose chance was set
 * starting ⦃1/4⦄ and a branch with a description ⦗like this⦘ (after its chance). A split that others come after has a
 * name, and one that comes after another says which, and which of its branches each branch goes under: ⟪⦅#s1⦆…⟫,
 * ⟪⦅@s1:0,0,1,1⦆…⟫, or both ⟪⦅#s2@s1:0,1⦆…⟫ (at the split's start). A part to be calculated (calc(), its
math worked out the way the calculator does it) is ⟦…⟧. Text typed in by hand, or pasted, is read into the same shapes.
 *
 *   const ed = new MathKit.Editor('y = 2x + 1');
 *   ed.attach(input, { change() {...}, redraw() {...}, key(e) {...} });  // a hidden input gives it the keyboard
 *   ed.draw(c, x, baseline, fontSize); ed.drawCaret(c);                   // on a canvas, where the line is
 *   MathKit.mathBox(text, c, fs)    // a line drawn the same way, not being typed in: { w, a, d, draw(c, x, y) }
 */
(() => {
  'use strict';
  const MK = window.MathKit;
  const { FN, WORDS, textBox, piecesBox, otherwise } = MK._;
  const FNSET = new Set(FN);
  const OPS = new Set(['+', '-', '=', '<', '>', '≤', '≥', '·', ',']);
  const BIN = new Set(['+', '-', '=', '<', '>', '≤', '≥', '·']);
  const isL = v => typeof v === 'string' && /^[A-Za-z]$/.test(v);
  const isD = v => typeof v === 'string' && /^[0-9.]$/.test(v);
  const GREEK = { pi: 'π', theta: 'θ', tau: 'τ' };
  const TYPEABLE = /^[A-Za-z0-9.+\-·=<>,!'πθτ≤≥]$/;

  // ---------- the shape of what's typed ----------
  // A box (block) holds a row of items: a character { t: 'c', v } or a structure { t, blocks, parent }:
  // frac [top, bottom], sup [power], sub [small below], sqrt [inside] or [which root, inside], paren [inside], abs [inside],
  // pw [math, when, math, when, ...] (a piecewise function: two boxes a piece), fk [branch, branch, ...] (a part that
  // branches: each box one way it can go, and n.p each one's chance as typed, or null for an even share). A branching
  // part shows its first branch, tinted, and is moved past and deleted whole: the cursor never goes inside it.
  const ch = v => ({ t: 'c', v });
  function node(t, lists) {
    const n = { t, blocks: [], parent: null };
    for (const list of lists) {
      const b = { items: list, node: n };
      for (const x of list) if (x.t !== 'c') x.parent = b;
      n.blocks.push(b);
    }
    return n;
  }
  // Whether a box is inside a part to calculate.
  function inCalc(b) {
    for (let n = b && b.node; n; n = n.parent && n.parent.node) if (n.t === 'calc') return true;
    return false;
  }
  // Parts to calculate taken out of their boxes (their math stays), all through some items.
  function noCalc(items) {
    const out = [];
    for (const x of items) {
      if (x.t === 'calc') { out.push(...noCalc(x.blocks[0].items)); continue; }
      if (x.t !== 'c') for (const q of x.blocks) { q.items = noCalc(q.items); for (const y of q.items) if (y.t !== 'c') y.parent = q; }
      out.push(x);
    }
    return out;
  }
  const root = list => { const b = { items: list || [], node: null }; for (const x of b.items) if (x.t !== 'c') x.parent = b; return b; };

  // A run of letters, split into words the way MathKit reads it: "xsinx" is x, sin, x.
  function words(run) {
    const out = [];
    let p = 0;
    while (p < run.length) {
      const w = WORDS.find(q => run.startsWith(q, p));
      if (w) { out.push({ s: w, p, fn: FNSET.has(w) }); p += w.length; } else { out.push({ s: run[p], p, fn: false }); p++; }
    }
    return out;
  }
  // Where the term just before position `end` starts: back to a + − = < > , or a function's name (so sin x/2 is
  // sin of x/2, and 2x+3/4 puts only the 3 on top).
  function termStart(items, end) {
    let j = end;
    while (j > 0) {
      const x = items[j - 1];
      if (x.t === 'c' && OPS.has(x.v)) break;
      if (x.t === 'c' && isL(x.v)) {
        let r0 = j - 1;
        while (r0 > 0 && items[r0 - 1].t === 'c' && isL(items[r0 - 1].v)) r0--;
        let cut = -1;
        for (const w of words(items.slice(r0, j).map(q => q.v).join(''))) if (w.fn) cut = r0 + w.p + w.s.length;
        if (cut >= 0) return cut;
        j = r0;
        continue;
      }
      j--;
    }
    return j;
  }

  // ---------- plain text into shapes ----------
  function fromText(src) {
    const s = String(src == null ? '' : src).replace(/[\r\n]+/g, ' ')
      .replace(/[−–—]/g, '-').replace(/\*\*/g, '^').replace(/[×⋅∙*]/g, '·').replace(/÷/g, '/')
      .replace(/<=|=</g, '≤').replace(/>=|=>/g, '≥').replace(/²/g, '^2').replace(/³/g, '^3')
      .replace(/√/g, 'sqrt').replace(/∛/g, 'cbrt');
    let i = 0, forks = 0, calcs = 0;
    const out = [];
    seq(out, '');
    return root(out);

    // Read into `list` until `close` (or the end).
    function seq(list, close) {
      while (i < s.length) {
        const c = s[i];
        if (close && (c === close || (close === ')' && c === ']'))) { i++; return; }
        if (close && forks && (c === '¦' || c === '⟫')) return;        // a branch ends: whatever's open in it ends too
        if (close && close !== '⟧' && calcs && c === '⟧') return;       // and a part to calculate
        item(list);
      }
    }
    function group(c) { i++; const g = []; seq(g, c === '{' ? '}' : c === '|' ? '|' : ')'); return g; }
    function item(list) {
      const c = s[i];
      if (/\s/.test(c)) { i++; return; }
      if (c === '{') { const g = group(c); list.push(g.length === 1 && g[0].t === 'frac' ? g[0] : node('paren', [g])); return; }
      if (c === '(' || c === '[') { list.push(node('paren', [group(c)])); return; }
      if (c === '|') { list.push(node('abs', [group(c)])); return; }
      if (c === '⟪') { list.push(fork()); return; }
      // A part to calculate (one inside another is just part of it).
      if (c === '⟦') { i++; calcs++; const g = []; seq(g, '⟧'); calcs--; if (calcs) list.push(...g); else list.push(node('calc', [g])); return; }
      if (c === '^' || c === '_') { i++; list.push(node(c === '^' ? 'sup' : 'sub', [operand(c === '_')])); return; }
      if (c === '/') {
        i++;
        const st = termStart(list, list.length);
        let top = list.splice(st);
        if (top.length === 1 && top[0].t === 'paren') top = top[0].blocks[0].items;
        list.push(node('frac', [top, operand(false)]));
        return;
      }
      if (isL(c)) { letters(list); return; }
      if (')]}¦⟫⦃⦄⦗⦘⦅⦆⟧'.includes(c)) { i++; return; }        // a bracket that never opened
      list.push(ch(c)); i++;
    }
    function letters(list) {
      let j = i;
      while (j < s.length && isL(s[j])) j++;
      const ws = words(s.slice(i, j));
      ws.forEach((w, k) => {
        i += w.s.length;
        if (GREEK[w.s]) list.push(ch(GREEK[w.s]));
        else if (k === ws.length - 1 && w.s === 'cases' && s[i] === '(') list.push(pieces());
        else if (k === ws.length - 1 && ['sqrt', 'cbrt', 'nthroot', 'abs'].includes(w.s) && i < s.length && !/[+\-=<>≤≥,)\]}]/.test(s[i])) list.push(rootNode(w.s));
        else for (const q of w.s) list.push(ch(q));
      });
    }
    // What a ^, _, / or sqrt takes: a bracket's insides, a number, or a letter (a function name takes its own too).
    function operand(sub) {
      while (s[i] === ' ') i++;
      const c = s[i];
      if (c === undefined) return [];
      if (c === '(' || c === '[' || c === '{') return group(c);
      if (sub && /[A-Za-z0-9]/.test(c)) { const m = /^[A-Za-z0-9]+/.exec(s.slice(i)); i += m[0].length; return [...m[0]].map(ch); }
      if (c === '-' && /[0-9.]/.test(s[i + 1] || '')) { i++; return [ch('-'), ...num()]; }
      if (/[0-9.]/.test(c)) return num();
      if (c === '|') { const g = []; item(g); return g; }
      if ('πθτ'.includes(c)) { i++; return [ch(c)]; }
      if (isL(c)) {
        let j = i;
        while (j < s.length && isL(s[j])) j++;
        const w = words(s.slice(i, j))[0];
        i += w.s.length;
        if (GREEK[w.s]) return [ch(GREEK[w.s])];
        if (['sqrt', 'cbrt', 'nthroot', 'abs'].includes(w.s)) return [rootNode(w.s)];
        if (w.fn) return [...[...w.s].map(ch), ...operand(false)];
        return [ch(w.s)];
      }
      return [];
    }
    // cases(math : when; math : when): read to its ) into two boxes a piece.
    function pieces() {
      i++;
      const lists = [];
      let v = [], w = null, cur = v;
      const end = () => { lists.push(v, w || []); v = []; w = null; cur = v; };
      while (i < s.length) {
        const c = s[i];
        if (c === ')') { i++; break; }
        if (c === ':') { i++; w = []; cur = w; continue; }
        if (c === ';') { i++; end(); continue; }
        item(cur);
      }
      end();
      return node('pw', lists);
    }
    // ⟪branch¦branch⟫: a part that branches. A branch whose chance was set starts with it: ⦃1/4⦄. A split that comes
    // after another (or that one comes after) starts ⦅#its name@the one it comes after:the branch of that one each of
    // its branches goes under⦆.
    function fork() {
      i++;
      forks++;
      const lists = [], ps = [], ds = [];
      const tag = (a, b) => {
        if (s[i] !== a) return null;
        const e = s.indexOf(b, i);
        if (e < 0) return null;
        const p = s.slice(i + 1, e).trim();
        i = e + 1;
        return p || null;
      };
      const meta = /^(?:#(\w{1,12}))?(?:@(\w{1,12}):([\d,]*))?$/.exec((tag('⦅', '⦆') || '').replace(/\s+/g, ''));
      let g = [], p = tag('⦃', '⦄'), d = tag('⦗', '⦘');
      while (i < s.length && s[i] !== '⟫') {
        if (s[i] === '¦') { i++; lists.push(g); ps.push(p); ds.push(d); g = []; p = tag('⦃', '⦄'); d = tag('⦗', '⦘'); continue; }
        item(g);
      }
      i++;
      forks--;
      lists.push(g); ps.push(p); ds.push(d);
      const n = node('fk', lists);
      n.p = ps;
      if (ds.some(Boolean)) n.d = ds;
      if (meta && meta[1]) n.id = meta[1];
      if (meta && meta[2]) { const gs = meta[3].split(','); n.on = meta[2]; n.g = lists.map((_, k) => +gs[k] || 0); }
      return n;
    }
    function num() { const m = /^[0-9]*\.?[0-9]*/.exec(s.slice(i)); i += m[0].length; return [...m[0]].map(ch); }
    function rootNode(name) {
      const inside = operand(false);
      if (name === 'sqrt') return node('sqrt', [inside]);
      if (name === 'cbrt') return node('sqrt', [[ch('3')], inside]);
      if (name === 'abs') return node('abs', [inside]);
      const k = inside.findIndex(x => x.t === 'c' && x.v === ',');
      return node('sqrt', k < 0 ? [[], inside] : [inside.slice(0, k), inside.slice(k + 1)]);
    }
  }

  // ---------- shapes into plain text ----------
  function txt(items) {
    let out = '';
    items.forEach((x, k) => {
      const prev = items[k - 1], next = items[k + 1];
      if (x.t === 'c') { out += x.v === '·' ? '*' : x.v; return; }
      const t0 = n => txt(x.blocks[n].items);
      switch (x.t) {
        case 'frac': out += `{(${t0(0)})/(${t0(1)})}`; break;
        case 'sup': {
          const t = t0(0), bare = /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? !(next && next.t === 'c' && isD(next.v)) : /^[A-Za-z]$/.test(t);
          out += bare ? '^' + t : `^(${t})`;
          break;
        }
        case 'sub': out += `_{${t0(0)}}`; break;
        case 'sqrt': case 'abs': {
          // A space keeps the name apart from letters before it ("co sqrt", not "cosqrt").
          if (prev && prev.t === 'c' && isL(prev.v)) out += ' ';
          out += x.t === 'abs' ? `abs(${t0(0)})` : x.blocks.length === 2 ? `nthroot(${t0(0)},${t0(1)})` : `sqrt(${t0(0)})`;
          break;
        }
        case 'paren': out += `(${t0(0)})`; break;
        case 'pw': {
          if (prev && prev.t === 'c' && isL(prev.v)) out += ' ';
          const rows = [];
          for (let k = 0; k < x.blocks.length; k += 2) rows.push(`${t0(k)}:${t0(k + 1)}`);
          out += `cases(${rows.join(';')})`;
          break;
        }
        case 'fk': out += '⟪' + forkTag(x) + x.blocks.map((q, k) => (x.p && x.p[k] ? '⦃' + x.p[k] + '⦄' : '') + (x.d && x.d[k] ? '⦗' + x.d[k] + '⦘' : '') + txt(q.items)).join('¦') + '⟫'; break;
        case 'calc': out += '⟦' + t0(0) + '⟧'; break;
        default: break;
      }
    });
    return out;
  }

  // ---------- drawing ----------
  // Boxes as in MathKit ({ w, a, d, draw }) whose draw(c, x, y, rec) also notes where the cursor can go.
  const pad = (b, l, r) => ({ w: b.w + l + r, a: b.a, d: b.d, draw(c, x, y, rec) { b.draw(c, x + l, y, rec); } });
  function styles(items, fs) {
    const out = items.map(() => ({}));
    for (let k = 0; k < items.length; k++) {
      const x = items[k];
      if (x.t !== 'c') continue;
      if (isL(x.v)) {
        let e = k;
        while (e < items.length && items[e].t === 'c' && isL(items[e].v)) e++;
        for (const w of words(items.slice(k, e).map(q => q.v).join(''))) {
          const name = w.s.length > 1;
          for (let q = 0; q < w.s.length; q++) out[k + w.p + q] = { it: !name };
          if (name) {
            // 4 sin x: a little space before a function's name too, after a number, a letter or a bracket.
            const pv = items[k + w.p - 1];
            if (pv && !(pv.t === 'c' && (OPS.has(pv.v) || pv.v === '(' || pv.v === '!')) && w.s !== 'and' && w.s !== 'or') out[k + w.p].pre = fs * 0.16;
            // sin x: a little space after a function's name, unless a bracket or power follows.
            const nx = items[k + w.p + w.s.length];
            if (nx && !['paren', 'sup', 'sub'].includes(nx.t) && !(nx.t === 'c' && OPS.has(nx.v))) out[k + w.p + w.s.length - 1].gap = fs * 0.16;
            // and / or in a condition: a space each side.
            if (w.s === 'and' || w.s === 'or') { out[k + w.p].pre = fs * 0.3; out[k + w.p + w.s.length - 1].gap = fs * 0.3; }
          }
        }
        k = e - 1;
        continue;
      }
      if (BIN.has(x.v)) {
        const pv = items[k - 1];
        out[k] = { op: !((x.v === '-' || x.v === '+') && (!pv || (pv.t === 'c' && OPS.has(pv.v)))) };
      }
    }
    return out;
  }
  const GLYPH = { '-': '−', "'": '′' };
  function lay(b, c, fs) {
    const items = b.items, st = styles(items, fs), sp = fs * 0.2, boxes = [];
    let prev = null;
    items.forEach((x, k) => {
      let bx;
      if (x.t === 'c') {
        bx = textBox(c, GLYPH[x.v] || x.v, fs, !!st[k].it);
        if (st[k].op) bx = pad(bx, sp, sp);
        else if (x.v === ',') bx = pad(bx, 0, sp);
        if (st[k].gap) bx = pad(bx, 0, st[k].gap);
        if (st[k].pre) bx = pad(bx, st[k].pre, 0);
      } else bx = layNode(x, c, fs, prev);
      boxes.push(bx);
      prev = bx;
    });
    // An empty condition of a piecewise function reads "otherwise"; any other empty box is a little gray box.
    const ow = !items.length && b.node && b.node.t === 'pw' && b.node.blocks.indexOf(b) % 2 === 1 ? otherwise(c, fs) : null;
    const ph = !items.length && b.node && !ow ? { w: fs * 0.62, a: fs * 0.64, d: fs * 0.06 } : null;
    let w = ph ? ph.w : ow ? ow.w : 0, a = fs * 0.7, d = fs * 0.2;
    for (const bx of boxes) { w += bx.w; a = Math.max(a, bx.a); d = Math.max(d, bx.d); }
    return {
      w, a, d,
      draw(c2, x0, y, rec) {
        if (ph) {
          c2.save(); c2.fillStyle = 'rgba(110,104,150,0.16)';
          c2.fillRect(x0 + fs * 0.08, y - ph.a, ph.w - fs * 0.16, ph.a + ph.d);
          c2.restore();
        }
        if (ow) ow.draw(c2, x0, y);
        if (rec) rec.push({ b, i: 0, x: ph ? x0 + ph.w / 2 : x0, top: y - a, bot: y + d });
        let p = x0;
        boxes.forEach((bx, k) => {
          bx.draw(c2, p, y, rec);
          p += bx.w;
          if (rec) rec.push({ b, i: k + 1, x: p, top: y - a, bot: y + d });
        });
      },
    };
  }
  // Brackets that grow with what they hold.
  function wrap(c, inner, fs, bar) {
    const tall = inner.a + inner.d > fs * 1.25;
    if (!tall) {
      const L = textBox(c, bar ? '|' : '(', fs), R = textBox(c, bar ? '|' : ')', fs);
      return { w: L.w + inner.w + R.w, a: Math.max(L.a, inner.a), d: Math.max(L.d, inner.d),
        draw(c2, x, y, rec) { L.draw(c2, x, y); inner.draw(c2, x + L.w, y, rec); R.draw(c2, x + L.w + inner.w, y); } };
    }
    const a = inner.a + fs * 0.08, d = inner.d + fs * 0.08, bw = fs * 0.32;
    const side = (c2, x, y, left) => {
      c2.save(); c2.lineWidth = Math.max(1, fs * 0.06); c2.lineCap = 'round'; c2.beginPath();
      const top = y - a, bot = y + d, mid = (top + bot) / 2;
      if (bar) { c2.moveTo(x + bw / 2, top); c2.lineTo(x + bw / 2, bot); }
      else if (left) { c2.moveTo(x + bw * 0.8, top); c2.quadraticCurveTo(x + bw * 0.05, mid, x + bw * 0.8, bot); }
      else { c2.moveTo(x + bw * 0.2, top); c2.quadraticCurveTo(x + bw * 0.95, mid, x + bw * 0.2, bot); }
      c2.strokeStyle = c2.fillStyle; c2.stroke(); c2.restore();
    };
    return { w: bw * 2 + inner.w, a, d, draw(c2, x, y, rec) { side(c2, x, y, true); inner.draw(c2, x + bw, y, rec); side(c2, x + bw + inner.w, y, false); } };
  }
  function layNode(n, c, fs, prev) {
    const B = (k, f) => lay(n.blocks[k], c, f);
    switch (n.t) {
      case 'frac': {
        const f = Math.max(fs * 0.86, 9), top = B(0, f), bot = B(1, f);
        const w = Math.max(top.w, bot.w) + fs * 0.32, axis = fs * 0.3, th = Math.max(1, fs * 0.05);
        return {
          w, a: axis + th + top.d + top.a + fs * 0.06, d: -axis + th + bot.a + bot.d + fs * 0.06,
          draw(c2, x, y, rec) {
            const ly = y - axis;
            top.draw(c2, x + (w - top.w) / 2, ly - th - top.d - fs * 0.04, rec);
            bot.draw(c2, x + (w - bot.w) / 2, ly + th + bot.a + fs * 0.04, rec);
            c2.fillRect(x + fs * 0.06, ly - th / 2, w - fs * 0.12, th);
          },
        };
      }
      case 'sup': {
        const e = B(0, Math.max(fs * 0.68, 8)), rise = Math.max((prev ? prev.a : fs * 0.7) * 0.55, fs * 0.38);
        return { w: e.w + fs * 0.05, a: rise + e.a, d: Math.max(0, e.d - rise), draw(c2, x, y, rec) { e.draw(c2, x + fs * 0.04, y - rise, rec); } };
      }
      case 'sub': {
        const e = B(0, Math.max(fs * 0.65, 8)), drop = fs * 0.25;
        return { w: e.w + fs * 0.04, a: Math.max(0, e.a - drop), d: drop + e.d, draw(c2, x, y, rec) { e.draw(c2, x + fs * 0.02, y + drop, rec); } };
      }
      case 'sqrt': {
        const two = n.blocks.length === 2, body = B(two ? 1 : 0, fs), idx = two ? B(0, Math.max(fs * 0.55, 8)) : null;
        const hook = fs * 0.55, a = body.a + fs * 0.18, d = body.d + fs * 0.04, iw = idx ? Math.max(0, idx.w - hook * 0.45) : 0;
        return {
          w: iw + hook + body.w + fs * 0.14, a: Math.max(a, idx ? fs * 0.38 + idx.a : 0), d,
          draw(c2, x, y, rec) {
            const x0 = x + iw;
            c2.save(); c2.lineWidth = Math.max(1, fs * 0.055); c2.lineJoin = 'round'; c2.strokeStyle = c2.fillStyle; c2.beginPath();
            c2.moveTo(x0, y - fs * 0.25); c2.lineTo(x0 + hook * 0.25, y - fs * 0.32); c2.lineTo(x0 + hook * 0.55, y + d - fs * 0.04);
            c2.lineTo(x0 + hook * 0.92, y - a + fs * 0.03); c2.lineTo(x0 + hook + body.w + fs * 0.1, y - a + fs * 0.03);
            c2.stroke(); c2.restore();
            if (idx) idx.draw(c2, x, y - fs * 0.38, rec);
            body.draw(c2, x0 + hook, y, rec);
          },
        };
      }
      case 'paren': return wrap(c, B(0, fs), fs, false);
      case 'abs': return wrap(c, B(0, fs), fs, true);
      case 'pw': {
        const rows = [];
        for (let k = 0; k < n.blocks.length; k += 2) rows.push([B(k, fs), B(k + 1, fs)]);
        return piecesBox(rows, fs);
      }
      case 'calc': {
        // A part to calculate: in a box with a calculator's look (an = at its start), so it shows it will be worked out.
        const inner = B(0, fs), eq = textBox(c, '=', fs * 0.85), gap = fs * 0.12;
        const a = Math.max(inner.a, fs * 0.72) + fs * 0.1, d = Math.max(inner.d, fs * 0.2) + fs * 0.1, lead = eq.w + gap * 2;
        const w = lead + inner.w + gap * 2;
        return {
          w, a, d,
          draw(c2, x, y, rec) {
            const ink = c2.fillStyle, r = fs * 0.18, x0 = x + fs * 0.04, w0 = w - fs * 0.08;
            c2.save();
            c2.beginPath();
            if (c2.roundRect) c2.roundRect(x0, y - a, w0, a + d, r); else c2.rect(x0, y - a, w0, a + d);
            c2.fillStyle = 'rgba(214,112,0,0.09)'; c2.fill();
            c2.lineWidth = Math.max(1, fs * 0.05); c2.strokeStyle = 'rgba(214,112,0,0.75)'; c2.stroke();
            c2.beginPath();
            if (c2.roundRect) c2.roundRect(x0, y - a, lead, a + d, [r, 0, 0, r]); else c2.rect(x0, y - a, lead, a + d);
            c2.fillStyle = 'rgba(214,112,0,0.85)'; c2.fill();
            c2.fillStyle = '#fff'; eq.draw(c2, x0 + gap, y - fs * 0.02);
            c2.restore();
            c2.fillStyle = ink;
            inner.draw(c2, x + lead + gap, y, rec);
          },
        };
      }
      case 'fk': {
        // A part that branches: its first branch on a tint (n.hue: its color, as r,g,b), a line under it. The cursor
        // doesn't go in: where it is drawn is noted (rec.fk), so a click on it can be found.
        const inner = pad(B(0, fs), fs * 0.1, fs * 0.1), col = n.hue || '152,4,83';
        const a = inner.a + fs * 0.05, d = inner.d + fs * 0.07, w = inner.w;
        return {
          w, a, d,
          draw(c2, x, y, rec) {
            c2.save();
            c2.fillStyle = `rgba(${col},0.13)`;
            c2.beginPath();
            if (c2.roundRect) c2.roundRect(x + 1, y - a, w - 2, a + d, fs * 0.16); else c2.rect(x + 1, y - a, w - 2, a + d);
            c2.fill();
            c2.fillStyle = `rgba(${col},0.8)`;
            c2.fillRect(x + fs * 0.12, y + d - Math.max(1.5, fs * 0.07), w - fs * 0.24, Math.max(1.5, fs * 0.07));
            c2.restore();
            inner.draw(c2, x, y);
            if (rec) (rec.fk || (rec.fk = [])).push({ n, x0: x, x1: x + w, top: y - a, bot: y + d });
          },
        };
      }
      default: return textBox(c, '?', fs);
    }
  }
  // A split's name, and the split it comes after: ⦅#s2@s1:0,0,1,1⦆ (or nothing).
  function forkTag(x) {
    if (!x.id && !x.on) return '';
    return '⦅' + (x.id ? '#' + x.id : '') + (x.on ? '@' + x.on + ':' + x.blocks.map((_, k) => (x.g && x.g[k]) || 0).join(',') : '') + '⦆';
  }
  // The parts that branch, in reading order (only those not inside another).
  function forksOf(b) {
    const out = [];
    const go = items => { for (const x of items) { if (x.t === 'c') continue; if (x.t === 'fk') out.push(x); else for (const q of x.blocks) go(q.items); } };
    go(b.items);
    return out;
  }
  // Each part that branches given its color in turn: hues[0] for those in the math itself, hues[1] for those in the
  // first branch that shows of one, and so on ('r,g,b' each).
  function tint(b, hues, depth = 0) {
    const row = hues && hues[Math.min(depth, hues.length - 1)];
    if (!row || !row.length) return b;
    forksOf(b).forEach((f, k) => { f.hue = row[k % row.length]; tint(f.blocks[0], hues, depth + 1); });
    return b;
  }
  // A line drawn neatly (not being typed in). Kept, so each line is worked out once.
  const boxes = new Map();
  function mathBox(text, c, fs, hues) {
    const key = fs.toFixed(3) + '|' + (hues ? JSON.stringify(hues) : '') + '|' + text;
    let b = boxes.get(key);
    if (!b) {
      b = lay(tint(fromText(text), hues), c, fs);
      if (boxes.size > 400) boxes.delete(boxes.keys().next().value);
      boxes.set(key, b);
    }
    return b;
  }

  // ---------- the editor ----------
  class Editor {
    constructor(text) {
      this.root = fromText(text);
      this.cur = { b: this.root, i: this.root.items.length };
      this.sel = null;                      // { b, a }: from a to the cursor, in the cursor's box
      this.rects = [];                      // where the cursor can go, from the last draw
      this.undo = []; this.redo = [];
      this.ox = 0;                          // how far a long line is scrolled sideways
      this.hues = null;                     // the colors of the parts that branch, in turn
      this.forks = [];                      // where those were drawn, last time
    }
    text() { return txt(this.root.items); }
    setText(t) { this.root = fromText(t); this.cur = { b: this.root, i: this.root.items.length }; this.sel = null; }
    empty() { return !this.root.items.length; }
    keep() { this.undo.push(this.text()); if (this.undo.length > 200) this.undo.shift(); this.redo.length = 0; }
    range() { const a = this.sel.a, i = this.cur.i; return [Math.min(a, i), Math.max(a, i)]; }
    // Typing a number right after a letter made it a subscript (a1 is a₁): anything else typed goes after it, on the line.
    leaveSub() {
      const { b, i } = this.cur, n = b.node;
      if (!this.sel && n && n.t === 'sub' && i === b.items.length && b.items.length && b.items.every(x => x.t === 'c' && /^[0-9]$/.test(x.v))) this.after(n);
    }
    put(list) {
      const { b, i } = this.cur;
      b.items.splice(i, 0, ...list);
      for (const x of list) if (x.t !== 'c') x.parent = b;
      this.cur.i += list.length;
    }
    cutSel() {
      if (!this.sel) return null;
      const [s0, s1] = this.range(), b = this.sel.b;
      this.sel = null;
      this.cur = { b, i: s0 };
      return b.items.splice(s0, s1 - s0);
    }
    into(n, k, end) { const b = n.blocks[k]; this.cur = { b, i: end ? b.items.length : 0 }; }
    after(n) { const b = n.parent; this.cur = { b, i: b.items.indexOf(n) + 1 }; }
    before(n) { const b = n.parent; this.cur = { b, i: b.items.indexOf(n) }; }

    // One character typed. Returns true if anything changed.
    type(c) {
      if (c === ' ' || c === '}') return false;
      if (c === '−') c = '-';
      if (c === '*' || c === '×') c = '·';
      if (c === '÷') c = '/';
      if (!TYPEABLE.test(c) && !'/^_()[]|{'.includes(c)) return false;
      this.keep();
      if (!/^[0-9]$/.test(c)) this.leaveSub();
      if (c === '{') {
        // A piecewise function: what's selected becomes the first piece's math.
        const n = node('pw', [this.cutSel() || [], []]);
        this.put([n]); this.into(n, 0, true);
        return true;
      }
      if (c === '/') {
        let top = this.cutSel();
        if (!top) {
          const { b, i } = this.cur, s0 = termStart(b.items, i);
          top = b.items.splice(s0, i - s0);
          this.cur.i = s0;
          if (top.length === 1 && top[0].t === 'paren') top = top[0].blocks[0].items;
        }
        const n = node('frac', [top, []]);
        this.put([n]);
        this.into(n, top.length ? 1 : 0, false);
        return true;
      }
      if (c === '^' || c === '_') {
        const n = node(c === '^' ? 'sup' : 'sub', [this.cutSel() || []]);
        this.put([n]); this.into(n, 0, true);
        return true;
      }
      if (c === '(' || c === '[' || c === '|') {
        const { b, i } = this.cur;
        if (c === '|' && !this.sel && b.node && b.node.t === 'abs' && i === b.items.length) { this.after(b.node); return true; }
        const inside = this.cutSel(), n = node(c === '|' ? 'abs' : 'paren', [inside || []]);
        this.put([n]);
        if (inside) this.after(n); else this.into(n, 0, false);
        return true;
      }
      if (c === ')' || c === ']') {
        const inside = this.cutSel();
        if (inside) { const n = node('paren', [inside]); this.put([n]); return true; }
        const { b, i } = this.cur;
        if (b.node && b.node.t === 'paren') {
          // Close here: what's after the cursor moves out past the bracket.
          const rest = b.items.splice(i), n = b.node, pb = n.parent, at = pb.items.indexOf(n);
          pb.items.splice(at + 1, 0, ...rest);
          for (const x of rest) if (x.t !== 'c') x.parent = pb;
          this.cur = { b: pb, i: at + 1 };
          return true;
        }
        // No bracket open: everything before the cursor goes inside one.
        if (!i) { this.undo.pop(); return false; }
        const inner = b.items.splice(0, i), n = node('paren', [inner]);
        b.items.splice(0, 0, n); n.parent = b;
        this.cur = { b, i: 1 };
        return true;
      }
      this.cutSel();
      // As in Desmos: a number typed right after a letter is its subscript (a1 is a₁, x12 is x₁₂). More digits go on
      // in it; anything else goes after it.
      const isN = v => /^[0-9]$/.test(v);
      const { b, i } = this.cur, pv = b.items[i - 1];
      if (isN(c) && pv && pv.t === 'c' && isL(pv.v) && !(b.node && b.node.t === 'sub')) {
        let r0 = i;
        while (r0 > 0 && b.items[r0 - 1].t === 'c' && isL(b.items[r0 - 1].v)) r0--;
        const ws = words(b.items.slice(r0, i).map(x => x.v).join(''));
        if (!ws[ws.length - 1].fn && ws[ws.length - 1].s.length === 1) {
          const n = node('sub', [[ch(c)]]);
          this.put([n]); this.into(n, 0, true);
          return true;
        }
      }
      if (c === '=' && pv && pv.t === 'c' && (pv.v === '<' || pv.v === '>')) { pv.v = pv.v === '<' ? '≤' : '≥'; return true; }
      this.put([ch(c)]);
      if (isL(c)) this.word();
      return true;
    }
    // A word just finished: sqrt, cbrt and nthroot become root signs, pi theta tau become π θ τ.
    word() {
      const { b, i } = this.cur;
      let r0 = i;
      while (r0 > 0 && b.items[r0 - 1].t === 'c' && isL(b.items[r0 - 1].v)) r0--;
      const run = b.items.slice(r0, i).map(x => x.v).join('');
      const w = ['nthroot', 'sqrt', 'cbrt', 'theta', 'pi', 'tau'].find(q => run.endsWith(q));
      if (!w) return;
      b.items.splice(i - w.length, w.length);
      this.cur.i = i - w.length;
      if (GREEK[w]) { this.put([ch(GREEK[w])]); return; }
      const n = w === 'sqrt' ? node('sqrt', [[]]) : node('sqrt', [w === 'cbrt' ? [ch('3')] : [], []]);
      this.put([n]);
      this.into(n, w === 'nthroot' ? 0 : n.blocks.length - 1, false);
    }
    back() {
      if (this.sel) { this.keep(); this.cutSel(); return true; }
      const { b, i } = this.cur;
      if (i > 0) {
        const x = b.items[i - 1];
        if (x.t === 'fk') { this.sel = { b, a: i - 1 }; return 'moved'; }      // a part that branches: picked first, then it goes
        this.keep();
        if (x.t === 'c' || x.blocks.every(q => !q.items.length)) { b.items.splice(i - 1, 1); this.cur.i--; return true; }
        // Into a structure from its end: the bottom of a fraction, a power...
        this.undo.pop();
        this.into(x, x.blocks.length - 1, true);
        return 'moved';
      }
      if (!b.node) return false;
      if (b.node.t === 'pw') return this.pwBack(b);
      this.keep();
      this.unwrap(b, true);
      return true;
    }
    // Backspace at the start of a piecewise function's box: from a condition back to its math; an empty piece goes;
    // the whole thing goes once it's all empty. Its pieces are never run together.
    pwBack(b) {
      const n = b.node, k = n.blocks.indexOf(b), r = k - (k % 2), empty = !n.blocks[r].items.length && !n.blocks[r + 1].items.length;
      if (k % 2) { this.into(n, k - 1, true); return 'moved'; }
      if (n.blocks.every(q => !q.items.length)) {
        this.keep();
        const pb = n.parent, at = pb.items.indexOf(n);
        pb.items.splice(at, 1);
        this.cur = { b: pb, i: at };
        return true;
      }
      if (empty && n.blocks.length > 2) {
        this.keep();
        n.blocks.splice(r, 2);
        if (r) this.into(n, r - 1, true); else this.into(n, 0, false);
        return true;
      }
      if (r) { this.into(n, r - 1, true); return 'moved'; }
      this.before(n);
      return 'moved';
    }
    // Where the cursor is in the piecewise function it's in (the nearest), or null.
    pwAt() {
      for (let b = this.cur.b; b.node; b = b.node.parent) if (b.node.t === 'pw') return { n: b.node, k: b.node.blocks.indexOf(b) };
      return null;
    }
    // Enter in a piecewise function: a new piece under this one (on an empty piece: that piece goes, and the cursor
    // goes on past the function).
    pwEnter() {
      const p = this.pwAt();
      if (!p) return false;
      const { n, k } = p, r = k - (k % 2);
      this.sel = null;
      this.keep();
      if (!n.blocks[r].items.length && !n.blocks[r + 1].items.length && n.blocks.length > 2) { n.blocks.splice(r, 2); this.after(n); return 'change'; }
      const fresh = node('pw', [[], []]).blocks;
      for (const q of fresh) q.node = n;
      n.blocks.splice(r + 2, 0, ...fresh);
      this.into(n, r + 2, false);
      return 'change';
    }
    // Tab: from a piece's math to its condition, then on to the next piece (Shift+Tab back).
    pwTab(back) {
      const p = this.pwAt();
      if (!p) return false;
      const { n, k } = p;
      this.sel = null;
      if (back) { if (k > 0) this.into(n, k - 1, true); else this.before(n); }
      else if (k + 1 < n.blocks.length) this.into(n, k + 1, true);
      else this.after(n);
      return 'moved';
    }
    del() {
      if (this.sel) { this.keep(); this.cutSel(); return true; }
      const { b, i } = this.cur;
      if (i < b.items.length) {
        const x = b.items[i];
        if (x.t === 'fk') { this.sel = { b, a: i }; this.cur.i = i + 1; return 'moved'; }
        if (x.t === 'c' || x.blocks.every(q => !q.items.length)) { this.keep(); b.items.splice(i, 1); return true; }
        this.into(x, 0, false);
        return 'moved';
      }
      if (!b.node) return false;
      if (b.node.t === 'pw') {
        const n = b.node, k = n.blocks.indexOf(b);
        if (k + 1 < n.blocks.length) this.into(n, k + 1, false); else this.after(n);
        return 'moved';
      }
      this.keep();
      this.unwrap(b, false);
      return true;
    }
    // Take a structure apart, keeping what's in it in the line.
    unwrap(b, atStart) {
      const n = b.node, pb = n.parent, at = pb.items.indexOf(n), flat = [];
      let caret = 0;
      n.blocks.forEach(q => { if (q === b) caret = flat.length + (atStart ? 0 : q.items.length); flat.push(...q.items); });
      pb.items.splice(at, 1, ...flat);
      for (const x of flat) if (x.t !== 'c') x.parent = pb;
      this.cur = { b: pb, i: at + caret };
    }
    move(d, shift) {
      if (shift) return this.extend(d);
      if (this.sel) { const r = this.range(); this.cur.i = d < 0 ? r[0] : r[1]; this.sel = null; return true; }
      const { b, i } = this.cur;
      if (d > 0) {
        if (i < b.items.length) { const x = b.items[i]; if (x.t === 'c' || x.t === 'fk') this.cur.i++; else this.into(x, 0, false); return true; }
      } else if (i > 0) { const x = b.items[i - 1]; if (x.t === 'c' || x.t === 'fk') this.cur.i--; else this.into(x, x.blocks.length - 1, true); return true; }
      const n = b.node;
      if (!n) return false;
      const k = n.blocks.indexOf(b);
      if (d > 0) { if (k < n.blocks.length - 1) this.into(n, k + 1, false); else this.after(n); }
      else if (k > 0) this.into(n, k - 1, true); else this.before(n);
      return true;
    }
    extend(d) {
      const { b, i } = this.cur;
      if (!this.sel) this.sel = { b, a: i };
      if (d > 0 && i < b.items.length) { this.cur.i++; return true; }
      if (d < 0 && i > 0) { this.cur.i--; return true; }
      // At the edge of a box: the selection grows to the whole structure.
      const n = b.node;
      if (!n) return true;
      const pb = n.parent, at = pb.items.indexOf(n);
      this.sel = { b: pb, a: d > 0 ? at : at + 1 };
      this.cur = { b: pb, i: d > 0 ? at + 1 : at };
      return true;
    }
    // ↑ ↓: between the top and bottom of a fraction, or out of a power. False when there's nowhere to go.
    vert(d) {
      let b = this.cur.b;
      while (b.node) {
        const n = b.node, k = n.blocks.indexOf(b);
        if (n.t === 'frac' && ((d < 0 && k === 1) || (d > 0 && k === 0))) { this.toBox(n.blocks[1 - k]); return true; }
        if ((n.t === 'sup' && d > 0) || (n.t === 'sub' && d < 0)) { this.sel = null; this.after(n); return true; }
        if (n.t === 'pw' && k + 2 * d >= 0 && k + 2 * d < n.blocks.length) { this.toBox(n.blocks[k + 2 * d]); return true; }
        b = n.parent;
      }
      return false;
    }
    caretX() { const r = this.rects.find(q => q.b === this.cur.b && q.i === this.cur.i); return r ? r.x : 0; }
    toBox(b) {
      const cx = this.caretX();
      let best = null;
      for (const r of this.rects) if (r.b === b && (!best || Math.abs(r.x - cx) < best.d)) best = { d: Math.abs(r.x - cx), i: r.i };
      this.sel = null;
      this.cur = { b, i: best ? best.i : b.items.length };
    }
    // Put the cursor nearest a point (from the last draw).
    hit(x, y) {
      let best = null;
      for (const r of this.rects) {
        const dy = y < r.top ? r.top - y : y > r.bot ? y - r.bot : 0, sc = Math.abs(r.x - x) + dy * 2 + Math.abs(y - (r.top + r.bot) / 2) * 0.35;
        if (!best || sc < best.sc) best = { sc, r };
      }
      if (best) { this.cur = { b: best.r.b, i: best.r.i }; this.sel = null; }
    }
    // Dragging: the selection from where the press was (dragFrom) to a point, kept to the one box both ends are in
    // (a fraction, a power... the drag goes past is taken whole).
    dragFrom(x, y) { this.hit(x, y); this.anchor = { b: this.cur.b, i: this.cur.i }; }
    dragTo(x, y) {
      if (!this.anchor) return;
      this.hit(x, y);
      const up = p => { const out = [p]; let b = p.b; while (b.node) { const n = b.node, pb = n.parent; out.push({ b: pb, i: pb.items.indexOf(n) }); b = pb; } return out; };
      const A = up(this.anchor), C = up(this.cur);
      let ia = -1, ic = -1;
      for (let j = 0; j < A.length && ia < 0; j++) { const k = C.findIndex(q => q.b === A[j].b); if (k >= 0) { ia = j; ic = k; } }
      if (ia < 0) return;
      const pa = A[ia], pc = C[ic];
      let sa = pa.i, sc = pc.i;
      if (ia && ic && pa.i === pc.i) { sa = pa.i; sc = pa.i + 1; }
      else {
        if (ia) sa = pc.i > pa.i ? pa.i : pa.i + 1;
        if (ic) sc = pc.i >= sa ? pc.i + 1 : pc.i;
      }
      this.cur = { b: pa.b, i: sc };
      this.sel = sa === sc ? null : { b: pa.b, a: sa };
    }
    // What's selected starts to branch: it is the first branch, and an empty second one waits to be typed. Returns the
    // part that branches (or null, with nothing selected).
    branch() {
      if (!this.sel) return null;
      const [s0, s1] = this.range(), b = this.sel.b;
      this.keep();
      this.sel = null;
      const n = node('fk', [b.items.slice(s0, s1), []]);
      n.p = [null, null];
      b.items.splice(s0, s1 - s0, n); n.parent = b;
      this.cur = { b, i: s0 + 1 };
      return n;
    }
    // What's selected becomes a part to calculate (or an empty one at the cursor, to type in).
    // Inside one already: no box in a box, it all stays the one part to calculate.
    calc() {
      this.keep();
      this.leaveSub();
      const inside = noCalc(this.cutSel() || []);
      if (inCalc(this.cur.b)) { this.put(inside); return null; }
      const n = node('calc', [inside]);
      this.put([n]);
      if (inside.length) this.after(n); else this.into(n, 0, false);
      return n;
    }
    // The part that branches drawn at a point (from the last draw), or null.
    forkAt(x, y) { const f = this.forks.find(q => x >= q.x0 && x <= q.x1 && y >= q.top - 2 && y <= q.bot + 2); return f ? f.n : null; }
    all() { this.sel = { b: this.root, a: 0 }; this.cur = { b: this.root, i: this.root.items.length }; }
    copyText() { if (!this.sel) return this.text(); const [s0, s1] = this.range(); return txt(this.sel.b.items.slice(s0, s1)); }
    paste(t) {
      let list = fromText(t).items;
      if (!list.length) return false;
      this.keep(); this.cutSel();
      if (inCalc(this.cur.b)) list = noCalc(list);
      this.put(list);
      return true;
    }
    cut() { if (!this.sel) return false; this.keep(); this.cutSel(); return true; }
    back2(list, other) { if (!list.length) return false; other.push(this.text()); this.setText(list.pop()); return true; }
    // A key pressed: 'change' (what's typed changed), 'moved' (only the cursor), or false (not the editor's: Enter, Esc...).
    key(e) {
      const mod = e.ctrlKey || e.metaKey, k = e.key;
      if (mod && !e.altKey) {
        const lk = k.toLowerCase();
        if (lk === 'a') { this.all(); return 'moved'; }
        if (lk === 'z' && !e.shiftKey) return this.back2(this.undo, this.redo) ? 'change' : 'moved';
        if (lk === 'y' || (lk === 'z' && e.shiftKey)) return this.back2(this.redo, this.undo) ? 'change' : 'moved';
        return false;
      }
      switch (k) {
        case 'ArrowLeft': case 'ArrowRight': this.move(k === 'ArrowLeft' ? -1 : 1, e.shiftKey); return 'moved';
        case 'ArrowUp': case 'ArrowDown': return this.vert(k === 'ArrowUp' ? -1 : 1) ? 'moved' : false;
        case 'Home': this.cur = { b: this.root, i: 0 }; this.sel = null; return 'moved';
        case 'End': this.cur = { b: this.root, i: this.root.items.length }; this.sel = null; return 'moved';
        case 'Backspace': { const r = this.back(); return r === true ? 'change' : r; }
        case 'Delete': { const r = this.del(); return r === true ? 'change' : r || 'moved'; }
        case 'Enter': return e.shiftKey ? false : this.pwEnter();
        case 'Tab': return this.pwTab(e.shiftKey);
        default: break;
      }
      if (k.length === 1 && !e.altKey) return this.type(k) ? 'change' : 'moved';
      return false;
    }
    // Give it the keyboard through an input (kept out of sight). h: { change(), redraw(), key(e) -> true if used }
    attach(inp, h) {
      const done = r => { if (r === 'change' && h.change) h.change(); if (h.redraw) h.redraw(); };
      inp.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.isComposing || e.key === 'Unidentified' || e.key === 'Process') return;
        const r = this.key(e);
        if (r) { e.preventDefault(); done(r); return; }
        if (h.key && h.key(e)) e.preventDefault();
      });
      // Phones and tablets type through input events.
      inp.addEventListener('input', () => {
        const v = inp.value;
        inp.value = '';
        let any = false;
        for (const c of v) if (this.type(c)) any = true;
        if (any) done('change');
      });
      inp.addEventListener('paste', e => { e.preventDefault(); if (this.paste(e.clipboardData.getData('text'))) done('change'); });
      inp.addEventListener('copy', e => { e.preventDefault(); e.clipboardData.setData('text/plain', this.copyText()); });
      inp.addEventListener('cut', e => { e.preventDefault(); e.clipboardData.setData('text/plain', this.copyText()); if (this.cut()) done('change'); });
    }
    box(c, fs) { return lay(tint(this.root, this.hues), c, fs); }
    // Draw it with its baseline at y; then drawCaret draws the cursor (and the selection) where it now is.
    draw(c, x, y, fs, bx) {
      const b = bx || this.box(c, fs), rec = [];
      b.draw(c, x, y, rec);
      this.rects = rec;
      this.forks = rec.fk || [];
      this.fs = fs;
      return b;
    }
    drawCaret(c, color) {
      const r = this.rects.find(q => q.b === this.cur.b && q.i === this.cur.i);
      if (!r) return null;
      c.save();
      if (this.sel) {
        const [s0, s1] = this.range(), a = this.rects.find(q => q.b === this.sel.b && q.i === s0), z = this.rects.find(q => q.b === this.sel.b && q.i === s1);
        if (a && z) { c.globalAlpha = 0.25; c.fillStyle = '#4a6cf7'; c.fillRect(a.x, a.top, z.x - a.x, a.bot - a.top); c.globalAlpha = 1; }
      }
      c.fillStyle = color || '#1d1b2e';
      c.fillRect(r.x - this.fs * 0.03, r.top, Math.max(1, this.fs * 0.06), r.bot - r.top);
      c.restore();
      return r;
    }
  }

  Object.assign(MK, { Editor, mathBox, forksOf, fromText: t => fromText(t), toText: b => txt(b.items) });
})();

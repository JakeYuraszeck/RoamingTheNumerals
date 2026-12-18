// Whole versions of a question: its tree, each version's answer, and checking an answer
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import { envIn, filledSt, mathKey } from './version.js?v=51';
import { ALIGN, dpr, el, G, GO, INK, M, SHEET_W } from './core.js?v=51';
import { serVal } from './substitute.js?v=51';
import { chances, seeded } from './trees.js?v=51';
import { brk, fill } from './calc.js?v=51';
import { asMath } from './variables.js?v=51';
import { MField } from './math-box.js?v=51';
import { putRuns } from './text.js?v=51';

// ---------- whole versions of a question: its tree, and each version's answer ----------
// A question can be a probability tree of whole versions (vt): a branch is a version, or it splits again. A version
// (a leaf; the question itself when there's no tree) has its question page (h, items), its answer page (ans: { h,
// items }, made the same way, with the same variables) and its set answers (keys). The variables are the question's.
export function leavesOf(q) {
  const out = [], go = bs => bs.forEach(b => (b.b ? go(b.b) : out.push(b)));
  if (q.vt) go(q.vt); else out.push(q);
  return out;
}
// The branches from the top down to the one with this id (null: none).
export function pathTo(q, id) {
  let hit = null;
  const go = (bs, path) => { for (const b of bs) { if (hit) return; const p = path.concat([b]); if (b.id === id) hit = p; else if (b.b) go(b.b, p); } };
  if (q.vt && id) go(q.vt, []);
  return hit;
}
// Every page: each version's question page and answer page.
export const pagesOf = q => leavesOf(q).flatMap(l => (l.ans ? [l, l.ans] : [l]));
export const vtName = (bs, b) => b.d || `Version ${bs.indexOf(b) + 1}`;
// The version made: a branch picked at each split by the chances (the same until New numbers), or the one pinned
// there (pins: a set of branch ids: the one picked by hand and those it's under). taken gets the ids picked.
function leafPick(q, seed, pins, taken) {
  if (!q.vt) return q;
  const rnd = seeded(seed, '#vt');
  for (let bs = q.vt; ;) {
    const ch = chances(bs.map(x => (x.p == null ? null : x.p))), w = ch.ps.map(r => r.n / r.d), tot = w.reduce((s, v) => s + v, 0);
    const at = rnd() * (tot > 0 ? tot : w.length);        // drawn even when pinned, so the picks under it stay put
    let b = pins && bs.find(x => pins.has(x.id));
    if (!b) { let n = 0; for (let acc = 0; n < w.length - 1; n++) { acc += tot > 0 ? w[n] : 1; if (at < acc) break; } b = bs[n]; }
    if (taken) taken.add(b.id);
    if (!b.b) return b;
    bs = b.b;
  }
}
// A page with its math filled in: text boxes ({ m }), graphs with their lines filled in ({ st, k: the graph's scale }).
function pageVer(pg, env) {
  return {
    h: pg.h,
    items: pg.items.map(it => (it.k === 't'
      ? { k: 't', x: it.x, y: it.y, w: it.w, fs: it.fs, al: it.al || '', runs: it.runs.map((r, k) => (typeof r === 'string' ? r : { m: fill(r.m, env, false, mathKey(it, k)) })) }
      : { k: 'g', x: it.x, y: it.y, w: it.w, h: it.h, still: it.still, kg: it.wg.k, st: filledSt(pg, it, env) })),
  };
}
// Math cut at its commas (not those inside brackets).
function splitTop(t) {
  const out = [];
  let d = 0, at = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if ('([{⟦⟪'.includes(c)) d++; else if (')]}⟧⟫'.includes(c)) d--;
    else if (c === ',' && d === 0) { out.push(t.slice(at, i)); at = i + 1; }
  }
  out.push(t.slice(at));
  return out.map(s => s.trim()).filter(Boolean);
}
// A set answer with the version's numbers in it (all of it worked out).
export const keyVer = (k, env) => ({ id: k.id, l: k.l || '', m: splitTop(k.m).map((p, i) => fill(p, env, true, 'k:' + k.id + ':' + i)).join(', '),
  ...(k.list ? { list: 1 } : {}), ...(k.tol ? { tol: k.tol } : {}) });
// One version: { name, vals: [[letter as math, value as math] or [letter, null] (no value fits)], h, items (its
// question page), ans (its answer page: { h, items }), keys (its set answers, with the numbers in), leaf and note
// (which version of the tree, and its note), taken (the branches it took, for pickTree), state (makes it again) }.
export function version(q, m, pins) {
  const env = envIn(q, m);
  if (pins) env.pins = pins;            // branches picked by hand (pinTreeEl)
  env.taken = new Map();
  const tk = new Set(), leaf = leafPick(q, env.seed, pins && pins.get('#vt'), tk);
  if (q.vt) env.taken.set('#vt', tk);
  const qp = pageVer(leaf, env);
  return {
    name: q.name, h: qp.h, items: qp.items,
    vals: q.vars.map(v => { const x = env.vals.get(v.n); return [asMath(v.n), x ? serVal(x).s : null]; }),
    ans: pageVer(leaf.ans || { h: 160, items: [] }, env),
    keys: (leaf.keys || []).map(k => keyVer(k, env)),
    leaf: leaf === q ? '' : leaf.id, note: leaf === q ? '' : leaf.d || '',
    taken: env.taken,                   // the branches it took (for pickTree's taken)
    // How to make it again: the letters' values and the seed (m), and the branches picked by hand.
    state: JSON.parse(JSON.stringify({ m: [...m], pins: pins ? [...pins].map(([k, s]) => [k, [...s]]) : [] })),
  };
}
// ----- checking an answer -----
// Math as a function of its letters (an equation as its two sides taken away: eq). Null: not math.
function asFn(text) {
  let r;
  try { r = M.parse(brk(String(text || '').trim())); } catch { return null; }
  if (!r.ok || !r.node || r.node.t === 'cmp' || r.node.t === 'tuple' || (r.node.t === 'rel' && r.node.op !== '=')) return null;
  const n = r.node, eq = n.t === 'rel';
  const node = eq ? { t: 'sub', a: n.a, b: { t: 'paren', a: n.b } } : n;
  let f;
  try { f = M.compile(node, { deg: false }); } catch { return null; }
  const lone = eq && n.a.t === 'var' ? n.a.n : null;           // x = …: the letter alone on the left
  return { f, eq, lone, side: eq ? n.b : null, letters: [...M.letters(node)].filter(x => !(x in M.CONST)) };
}
// Whether math b says the same as math a: the same value (within tol), or for letters, the same at many values of
// them; an equation, the same equation (either side, any multiple). x = 3 and 3 are the same answer.
export function sameMath(a, b, tol = 0) {
  let A = asFn(a), B = asFn(b);
  if (!A || !B) return false;
  if (A.eq !== B.eq) {
    const side = X => { if (!X.eq || !X.lone) return null; const t = String(X === A ? a : b); const at = t.indexOf('='); return at > 0 ? asFn(t.slice(at + 1)) : null; };
    if (A.eq) { const s = side(A); if (!s) return false; A = s; } else { const s = side(B); if (!s) return false; B = s; }
  }
  const ls = [...new Set([...A.letters, ...B.letters])];
  const rnd = seeded(12345, ls.join(','));
  let good = 0, ratio = null;
  for (let t = 0; t < 24 && good < 8; t++) {
    const sc = {};
    for (const l of ls) sc[l] = t % 2 ? 0.3 + rnd() * 3.4 : -3.7 + rnd() * 7.9;
    let x, y;
    try { x = A.f(sc); y = B.f(sc); } catch { continue; }
    const fx = Number.isFinite(x), fy = Number.isFinite(y);
    if (!fx && !fy) continue;
    if (fx !== fy) return false;
    const near = (p, q) => Math.abs(p - q) <= tol + 1e-9 * Math.max(1, Math.abs(p), Math.abs(q));
    if (!A.eq) { if (!near(x, y)) return false; }
    else if (Math.abs(x) < 1e-9 || Math.abs(y) < 1e-9) { if (!(Math.abs(x) < 1e-9 && Math.abs(y) < 1e-9)) return false; }
    else { const r = y / x; if (ratio == null) ratio = r; else if (!near(r, ratio)) return false; }
    good++;
  }
  return good >= (ls.length ? 3 : 1);
}
// A student's answer (math, as typed in a math box) against a version's set answer.
export function checkKey(key, text) {
  if (!key) return false;
  if (!key.list) return sameMath(key.m, text, key.tol || 0);
  const want = splitTop(key.m), got = splitTop(String(text || ''));
  if (want.length !== got.length) return false;
  const used = new Set();
  return want.every(w => { const j = got.findIndex((g, i) => !used.has(i) && sameMath(w, g, key.tol || 0)); if (j < 0) return false; used.add(j); return true; });
}
// For homework: make(q, { state, pins }) makes a version to hand out (state: from an earlier version, to make the
// same one again); check(ver, keyId, text) checks one answer; checkAll(ver, { keyId: text }) checks them all.
export function make(q, o = {}) {
  const st = o.state && typeof o.state === 'object' ? o.state : {};
  const pins = o.pins || (Array.isArray(st.pins) && st.pins.length ? new Map(st.pins.map(([k, a]) => [k, new Set(a)])) : undefined);
  return version(q, new Map(Array.isArray(st.m) ? st.m : []), pins);
}
export const check = (ver, id, text) => checkKey((ver.keys || []).find(k => k.id === id), text);
export function checkAll(ver, answers = {}) {
  const out = { all: true, open: !(ver.keys || []).length };
  for (const k of ver.keys || []) { out[k.id] = checkKey(k, answers[k.id]); if (!out[k.id]) out.all = false; }
  return out;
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
export function boardParts(ver) {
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
export function verView(ver, width) {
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

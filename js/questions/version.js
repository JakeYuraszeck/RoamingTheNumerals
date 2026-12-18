// One version of a question (here, and in a board's Library), and Pick a branch
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import './storage.js?v=51';
import { el, M } from './core.js?v=51';
import { rat, rdiv } from './exact.js?v=51';
import { isV } from './substitute.js?v=51';
import { afterOf, chances, comesAfter, gOf, pinKey, psOf, ratStr } from './trees.js?v=51';
import { calcNode, fill } from './calc.js?v=51';
import { defKey, isDep, numOf, pick, varOrder, varUses } from './variables.js?v=51';
import { MField } from './math-box.js?v=51';
import { leavesOf, pathTo, vtName } from './answers.js?v=51';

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
export function envIn(q, m) {
  sampleIn(q, m);
  const vals = new Map();
  for (const [n, e] of m) if (n !== '#' && e.v) vals.set(n, e.v);
  return { vals, cx: q.vars.some(v => v.set === 'C'), seed: m.get('#').seed };
}
// The math with this id in a text box: { it (the text box), r (the run), k (where it is in the runs) }.
export function runIn(q, id) {
  if (!q || !id) return null;
  for (const it of q.items) if (it.k === 't') { const k = it.runs.findIndex(r => typeof r === 'object' && r.id === id); if (k >= 0) return { it, r: it.runs[k], k }; }
  return null;
}
// A graph's state with its lines' values put in (a line following math picks the same branches as its math).
export function filledSt(q, it, env) {
  const st = JSON.parse(JSON.stringify(it.wg.st));
  st.loc = 'panel';
  st.ex.forEach((e, k) => {
    if (e.fd) return;
    const src = it.links && it.links[e.id] ? runIn(q, it.links[e.id]) : null;
    e.s = fill(e.s, env, true, src ? src.it.id + ':' + src.k : it.id + ':g' + k);
  });
  return st;
}
export const mathKey = (it, k) => it.id + ':' + k;
// A split's color in the tree: by how deep it is and which it is there.
export const HUES = ['152,4,83', '21,101,192', '0,137,123', '214,112,0', '106,27,154', '46,125,50'];
export const hueAt = (depth, k) => HUES[(depth * 2 + k) % HUES.length];
// ----- Pick a branch: a little tree of a question's branches. Click one and it's always picked (a chance of 1), and
// so are the branches it's under; click it again and it's left to chance. all: the picks, math by math (its key ->
// a set of pinKeys), changed in place. o: { notesOnly (only branches with notes can be picked), taken (the branches
// the version showing took, outlined: math by math, a set of pinKeys), changed() }.
// Null: nothing to pick. -----
function blockIn(R, path) {
  let b = R;
  for (const [k, j] of path) { const f = M.forksOf(b)[k]; if (!f || !f.blocks[j]) return null; b = f.blocks[j]; }
  return b;
}
// The splits under a place in the tree: its own, and (for a branch) those after its split, under that branch.
function kidsIn(path, R) {
  const b = blockIn(R, path), out = [];
  if (!b) return out;
  const lv = M.forksOf(b);
  lv.forEach((f, k) => { if (!afterOf(lv, f)) out.push({ path, f, k, grp: null }); });
  if (path.length) {
    const up = path.slice(0, -1), [k0, j0] = path[path.length - 1], ub = blockIn(R, up), ul = ub ? M.forksOf(ub) : [];
    if (ul[k0]) ul.forEach((f, k) => { if (afterOf(ul, f) === ul[k0]) out.push({ path: up, f, k, grp: j0 }); });
  }
  return out;
}
const PIN_FOLDS = new WeakMap();
export function pinTreeEl(q, all, o = {}) {
  const maths = [];
  // The version showing (o.taken's '#vt'), and the page to show its splits from: its question page, or o.items.
  const tv = o.taken && o.taken.get('#vt'), leaf = leavesOf(q).find(l => !q.vt || (tv && tv.has(l.id))) || leavesOf(q)[0];
  let tb = 0, gr = 0;
  for (const it of o.items || leaf.items) {
    if (it.k === 't') { tb++; it.runs.forEach((r, k) => { if (typeof r === 'object' && r.m.includes('⟪')) maths.push({ key: mathKey(it, k), text: r.m, where: `Text box ${tb}` }); }); }
    else { gr++; ((it.wg && it.wg.st && it.wg.st.ex) || []).forEach((e, k) => { if (!e.fd && !(it.links && it.links[e.id]) && String(e.s).includes('⟪')) maths.push({ key: it.id + ':g' + k, text: e.s, where: `Graph ${gr}` }); }); }
  }
  const roM = (t, fs) => new MField(t, { fs, ro: true }).el;
  // What's folded up (and the chance-0 branches shown), kept with the picks.
  if (!PIN_FOLDS.has(all)) PIN_FOLDS.set(all, new Set());
  const folds = PIN_FOLDS.get(all);
  let out = null;
  const redrawSelf = () => { const n = pinTreeEl(q, all, o); if (n && out) out.replaceWith(n); };
  const trees = maths.map(m => {
    const R = M.fromText(m.text), pins = all.get(m.key) || new Set();
    const forks = kidsIn([], R).map(x => fork(m.key, R, pins, x)).filter(Boolean);
    return forks.length ? el('div', { class: 'qm-pins-m' }, el('span', { class: 'qm-pins-w' }, m.where), el('div', { class: 'qm-pins-tree' }, ...forks)) : null;
  }).filter(Boolean);
  // The whole versions (the question's own tree): o.open, if given, opens one to work on instead of picking it.
  const vf = q.vt ? vtFork(q.vt, 0) : null;
  const vsec = vf ? el('div', { class: 'qm-pins-m' }, el('span', { class: 'qm-pins-w' }, 'Versions'), el('div', { class: 'qm-pins-tree' }, vf)) : null;
  if (!trees.length && !vsec) return null;
  const any = [...all.values()].some(s => s.size);
  const clear = el('button', { type: 'button', class: 'qm-pins-clear', hidden: !any }, 'Clear');
  clear.addEventListener('click', () => { all.clear(); if (o.changed) o.changed(); });
  out = el('div', { class: 'qm-pins-in' }, el('div', { class: 'qm-pins-top' }, el('h4', {}, 'Pick a branch'), clear),
    el('p', { class: 'qm-pins-hint muted' }, o.notesOnly ? 'The branches with notes. Click one to always use it; click it again to leave it to chance.'
      : o.open && vsec ? 'Click a version to work on it. In the math, click a branch to always use it; click it again to leave it to chance.'
      : 'Click a branch to always use it; click it again to leave it to chance.'), ...(vsec ? [vsec] : []), ...trees);
  if (trees.length === 1 && !vsec) for (const w of out.querySelectorAll('.qm-pins-w')) w.remove();
  return out;
  // The versions at one split of the question's tree, each with the splits under it.
  function vtFork(bs, depth) {
    const pins = all.get('#vt') || new Set(), took = tv || new Set();
    const mine = o.open ? [] : bs.filter(b => pins.has(b.id));
    const ch = chances(bs.map(b => (b.p == null ? null : b.p)));
    const box = el('div', { class: 'qm-pf' });
    box.style.setProperty('--c', `rgb(${hueAt(depth, 1)})`);
    let rows = 0;
    bs.forEach((b, i) => {
      const on = o.open ? took.has(b.id) && !b.b : mine[0] === b, off = !!mine.length && !on, now = took.has(b.id) ? ' took' : '';
      const under = b.b ? vtFork(b.b, depth + 1) : null;
      if (o.notesOnly && !b.d && !under) return;
      rows++;
      const fk = (off ? 'open|' : '') + '#vt|' + b.id, shut = off ? !folds.has(fk) : folds.has(fk);
      const kids = under ? el('div', { class: 'qm-pk', hidden: shut }, under) : null;
      let caret = el('span', { class: 'qm-pfold none' });
      if (kids) {
        caret = el('button', { type: 'button', class: 'qm-pfold', 'aria-expanded': String(!shut), title: shut ? 'Show the versions under it' : 'Fold up the versions under it' }, shut ? '▸' : '▾');
        caret.addEventListener('click', () => { if (folds.has(fk)) folds.delete(fk); else folds.add(fk); redrawSelf(); });
      }
      const row = chip => box.append(el('div', { class: 'qm-pr' }, el('div', { class: 'qm-pline' }, caret, chip), kids));
      const name = el('span', { class: 'qm-pb-n' }, vtName(bs, b));
      if (o.notesOnly && !b.d) { row(el('span', { class: 'qm-pb dead' + (on ? ' on' : '') + (off ? ' off' : '') + now, title: 'No note on this version' }, name)); return; }
      const p = ratStr(ch.total.n ? rdiv(ch.ps[i], ch.total) : rat(1, bs.length));
      const btn = el('button', { type: 'button', class: 'qm-pb' + (on ? ' on' : '') + (off ? ' off' : '') + now, 'aria-pressed': String(on),
        title: o.open ? (b.b ? 'Work on the first version under it' : 'Work on this version') : (now ? 'In the version showing. ' : '') + (on ? 'Always picked. Click to leave it to chance.' : 'Click to always pick this version') },
        name, el('span', { class: 'qm-pb-p' }, o.open ? p : on ? '1' : off ? '0' : p));
      btn.addEventListener('click', () => (o.open ? o.open(b.id) : vtClick(b)));
      row(btn);
    });
    return rows ? box : null;
  }
  // A version picked by hand: it and the branches it's under (the others at each split not); again: left to chance.
  function vtClick(b) {
    if (!all.has('#vt')) all.set('#vt', new Set());
    const pins = all.get('#vt'), drop = x => { pins.delete(x.id); (x.b || []).forEach(drop); };
    if (pins.has(b.id)) drop(b);
    else {
      let bs = q.vt;
      for (const x of pathTo(q, b.id) || []) { for (const y of bs) if (y !== x) drop(y); pins.add(x.id); bs = x.b || []; }
    }
    if (!pins.size) all.delete('#vt');
    if (o.changed) o.changed();
  }
  // A split: its branches (those under branch grp of the split it comes after), each with what's under it. With
  // notesOnly, a branch with no note can't be picked: it's there (faint) only if there's one with a note under it.
  // Null: nothing to show in it.
  function fork(key, R, pins, { path, f, k, grp }) {
    const g = gOf(f), js = f.blocks.map((_, j) => j).filter(j => grp == null || g[j] === grp);
    const ch = chances(js.map(j => psOf(f)[j]));
    const mine = js.filter(j => pins.has(pinKey(path.concat([[k, j]]))));
    const took = (o.taken && o.taken.get(key)) || new Set();
    const box = el('div', { class: 'qm-pf' });
    box.style.setProperty('--c', `rgb(${hueAt(path.length, k)})`);
    let rows = 0;
    js.forEach((j, i) => {
      const at = path.concat([[k, j]]), on = mine.includes(j), off = mine.length && !on, now = took.has(pinKey(at)) ? ' took' : '';
      const note = f.d && f.d[j];
      const under = kidsIn(at, R).map(x => fork(key, R, pins, x)).filter(Boolean);
      if (o.notesOnly && !note && !under.length) return;
      rows++;
      // A branch with branches under it folds up (and opens) by its arrow. One with a chance of 0 (another of its
      // split picked) starts folded up.
      const fk = (off ? 'open|' : '') + key + '|' + pinKey(at), shut = off ? !folds.has(fk) : folds.has(fk);
      const kids = under.length ? el('div', { class: 'qm-pk', hidden: shut }, ...under) : null;
      let caret = el('span', { class: 'qm-pfold none' });
      if (kids) {
        caret = el('button', { type: 'button', class: 'qm-pfold', 'aria-expanded': String(!shut), title: shut ? 'Show the branches under it' : 'Fold up the branches under it' }, shut ? '▸' : '▾');
        caret.addEventListener('click', () => { if (folds.has(fk)) folds.delete(fk); else folds.add(fk); redrawSelf(); });
      }
      const row = chip => box.append(el('div', { class: 'qm-pr' }, el('div', { class: 'qm-pline' }, caret, chip), kids));
      if (o.notesOnly && !note) {
        row(el('span', { class: 'qm-pb dead' + (on ? ' on' : '') + (off ? ' off' : '') + now, title: 'No note on this branch' + (now ? ' (in the version showing)' : '') }, roM(M.toText(f.blocks[j]) || ' ', 14)));
        return;
      }
      const b = el('button', { type: 'button', class: 'qm-pb' + (on ? ' on' : '') + (off ? ' off' : '') + now, 'aria-pressed': String(on),
        title: (now ? 'In the version showing. ' : '') + (on ? 'Always picked. Click to leave it to chance.' : 'Click to always pick this branch') },
        note ? el('span', { class: 'qm-pb-n' }, note) : roM(M.toText(f.blocks[j]) || ' ', 14),
        el('span', { class: 'qm-pb-p' }, on ? '1' : off ? '0' : ratStr(ch.total.n ? rdiv(ch.ps[i], ch.total) : rat(1, js.length))));
      b.addEventListener('click', () => click(key, R, at));
      row(b);
    });
    return rows ? box : null;
  }
  function click(key, R, at) {
    if (!all.has(key)) all.set(key, new Set());
    const pins = all.get(key), lvAt = path => { const b = blockIn(R, path); return b ? M.forksOf(b) : []; };
    // Takes off the pins on branch j of split k (at path), and on everything under it.
    const unpinBr = (path, k, j) => { const p = pinKey(path.concat([[k, j]])); for (const s of [...pins]) if (s === p || s.startsWith(p + '/')) pins.delete(s); };
    const unpinFork = (path, k) => { const f = lvAt(path)[k]; if (f) f.blocks.forEach((_, j) => unpinBr(path, k, j)); };
    // A pinned branch: the others of its split not, the splits after it only under it, and the branches it's under
    // (and the one its split comes after) pinned too.
    const pin = (path, k, j) => {
      const lv = lvAt(path), f = lv[k];
      if (!f) return;
      f.blocks.forEach((_, j2) => { if (j2 !== j) unpinBr(path, k, j2); });
      pins.add(pinKey(path.concat([[k, j]])));
      lv.forEach((x, kx) => { if (afterOf(lv, x) === f) gOf(x).forEach((gj, jx) => { if (gj !== j) unpinBr(path, kx, jx); }); });
      const a = afterOf(lv, f);
      if (a) { const ka = lv.indexOf(a), ga = gOf(f)[j]; if (!pins.has(pinKey(path.concat([[ka, ga]])))) pin(path, ka, ga); }
      if (path.length) { const up = path.slice(0, -1), [k0, j0] = path[path.length - 1]; if (!pins.has(pinKey(path))) pin(up, k0, j0); }
    };
    const path = at.slice(0, -1), [k, j] = at[at.length - 1];
    if (pins.has(pinKey(at))) {
      unpinBr(path, k, j);
      const lv = lvAt(path), f = lv[k];
      lv.forEach((x, kx) => { if (f && comesAfter(lv, x, f)) unpinFork(path, kx); });
    } else pin(path, k, j);
    if (!pins.size) all.delete(key);
    if (o.changed) o.changed();
  }
}

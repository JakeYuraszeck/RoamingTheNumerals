// The station on the Resources page, and window.RTNQuestions
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import {
  boardParts, check, checkAll, checkKey, keyVer, leavesOf, make, pagesOf, pathTo, sameMath, version, verView,
  vtName,
} from './answers.js?v=50';
import { shared } from './shared.js?v=50';
import { ALIGN, clamp, dpr, el, fin, G, GO, INK, M, SHEET_W, SIZES, uid } from './core.js?v=50';
import { R1, rat, rdiv, rmul } from './exact.js?v=50';
import { serVal } from './substitute.js?v=50';
import {
  addBr, afterIt, afterOf, chances, comesAfter, dropBr, gOf, groupEnd, hang, psOf, ratStr, readChance, settle,
  tidyTree, unhang,
} from './trees.js?v=50';
import { fill } from './calc.js?v=50';
import {
  asMath, DEFAULTS, isDep, pick, readIv, readName, SET_NAMES, SETS, shown, varLetters, varTrouble, varUses,
} from './variables.js?v=50';
import { CLIP, MField, readClip, sameDollar } from './math-box.js?v=50';
import { caretBy, hasDollars, putRuns, readRuns, splitDollars } from './text.js?v=50';
import { cleanQ, fdName } from './storage.js?v=50';
import { envIn, filledSt, hueAt, HUES, mathKey, pinTreeEl, runIn } from './version.js?v=50';

// ---------- the station ----------
function mount(box, store) {
  const S = { qs: [], q: null, cur: null, sel: null, tool: null, samples: new Map(), views: new Map(), math: null, pins: new Map(),
    at: { leaf: '', side: 'q', fb: null }, tab: 'v', gp: null, tries: new Map() };
  // ----- the page being made: the open version's question page, or its answer page. S.q is the question; S.cur is
  // the question as the sheet sees it, its items and h that page's. -----
  function leafNow() {
    const q = S.q;
    if (!q.vt) return q;
    const p = pathTo(q, S.at.leaf), b = p && p[p.length - 1];
    if (b && !b.b) return b;
    const l = (b ? leavesOf({ vt: b.b }) : leavesOf(q))[0];
    S.at.leaf = l.id;
    return l;
  }
  function pageNow() {
    const l = leafNow();
    if (S.at.side !== 'a') return l;
    if (!l.ans) l.ans = { h: 240, items: [] };
    return l.ans;
  }
  const viewOf = q => new Proxy(q, {
    get: (t, k) => (k === 'items' || k === 'h' ? pageNow()[k] : t[k]),
    set: (t, k, v) => { if (k === 'items' || k === 'h') pageNow()[k] = v; else t[k] = v; return true; },
  });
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
    const q = S.q;
    if (!q) return;
    const h = histOf(q), t = qSnap(q);
    if (t === h.last) return;
    h.undo.push(h.last); if (h.undo.length > 200) h.undo.shift();
    h.redo.length = 0; h.last = t;
    histButtons();
  }
  function histGo(back) {
    const q = S.q;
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
    const h = histOf(S.q);
    tools._undo.disabled = !h.undo.length && h.last === qSnap(S.q);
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
    const env = envIn(q, m);
    env.pins = S.pins.get(q.id);          // the branches picked by hand, while the page is open
    return env;
  }

  // ----- the list of questions -----
  function drawList() {
    count();
    const add = el('button', { type: 'button', class: 'btn qm-new' }, '+ New question');
    add.addEventListener('click', newQuestion);
    const ul = el('ul', { class: 'qm-qs' });
    for (const q of [...S.qs].sort((a, b) => b.updated - a.updated)) {
      const b = el('button', { type: 'button', class: 'qm-q', 'aria-current': q === S.q ? 'true' : null }, el('span', { class: 'qm-q-name' }, q.name),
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
    S.q = q; S.cur = q ? viewOf(q) : null; S.sel = null; S.tool = null;
    S.at = { leaf: '', side: 'q', fb: null }; S.gp = null; S.tab = 'v'; S.tries.clear();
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
      const c = cleanQ(JSON.parse(JSON.stringify(S.q)));
      c.id = uid(); c.name = (q.name + ' (copy)').slice(0, 80); c.created = c.updated = Date.now();
      S.qs.push(c); save(); openQ(c);
    });
    const del = el('button', { type: 'button', class: 'chip qm-del' }, 'Delete');
    del.addEventListener('click', async () => {
      if (store.ask && !await store.ask(`Delete the question "${q.name}"?`)) return;
      S.qs = S.qs.filter(x => x !== S.q);
      S.samples.delete(q.id);
      save();
      S.cur = S.q = null;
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

    sheet = el('div', { class: 'qm-sheet', 'aria-label': S.at.side === 'a' ? 'The answer' : 'The question' });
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
    pagesEl = el('div', { class: 'qm-pages' });
    keysEl = el('section', { class: 'qm-grade', 'aria-label': 'Answers to grade', hidden: true });

    const again = el('button', { type: 'button', class: 'btn qm-again' }, 'New numbers');
    again.addEventListener('click', () => { S.samples.delete(q.id); redrawGraphs(); preview(true); });
    verBox = el('div', { class: 'qm-sheet qm-ver-sheet', 'aria-label': 'One version of the question' });
    const vals = el('div', { class: 'qm-vals' });
    verBox._vals = vals;
    verBox._pins = pinBox;
    verBox._ans = el('div', { class: 'qm-tries', hidden: true });
    const ver = el('section', { class: 'qm-ver', 'aria-label': 'One version' },
      el('div', { class: 'qm-ver-top' }, el('h3', {}, S.at.side === 'a' ? 'One version: its answer' : 'One version'), vals, again),
      el('div', { class: 'qm-sheet-wrap' }, verBox), verBox._ans);

    main.replaceChildren(head, ...(tags ? [tags] : []), tools, pagesEl, wrapS, keysEl, ver);
    drawPages(); drawKeys();
    drawSheet();
    preview(true);
  }
  // ----- above the sheet: the question or its answer, and the versions (the question's own probability tree) -----
  let pagesEl = null, keysEl = null;
  function goPage(id, side) {
    if (S.math) S.math.close();
    histNow();
    S.at.leaf = id; S.at.side = side; S.sel = null; S.tool = null; S.gp = null;
    leafNow();
    drawMain(); drawSide();
  }
  function drawPages() {
    if (!pagesEl || !S.q) return;
    const q = S.q, leaf = leafNow();
    const seg = el('div', { class: 'seg qm-pg-seg', role: 'group', 'aria-label': 'Which page' });
    for (const [sd, t, tip] of [['q', 'Question', 'Write the question'], ['a', 'Answer', 'Write the answer, with the same variables, and the answers to grade']]) {
      const b = el('button', { type: 'button', title: tip, 'aria-pressed': String(S.at.side === sd) }, t);
      b.addEventListener('click', () => { if (S.at.side !== sd) goPage(S.at.leaf, sd); });
      seg.append(b);
    }
    const tip = el('span', { class: 'qm-pg-tip muted' }, S.at.side === 'a' ? 'Worked out with the same variables: each version shows its own numbers.' : '');
    if (!q.vt) {
      const add = el('button', { type: 'button', class: 'chip qm-vt-new', title: 'Make the question a probability tree of whole versions: this one, and a copy of it to change' }, '+ Another version');
      add.addEventListener('click', () => addVersion(null));
      pagesEl.replaceChildren(el('div', { class: 'qm-pg-top' }, seg, tip, add));
      return;
    }
    // A row for each split on the way to the open version: its branches, the one on the way marked.
    const path = pathTo(q, leaf.id) || [], rows = [];
    let bs = q.vt;
    path.forEach((b, depth) => {
      const lv = bs, ch = chances(lv.map(x => (x.p == null ? null : x.p)));
      const row = el('div', { class: 'qm-vt-row', role: 'group', 'aria-label': depth ? 'Versions under ' + (path[depth - 1].d || 'a version') : 'Versions' });
      row.style.setProperty('--c', `rgb(${hueAt(depth, 1)})`);
      lv.forEach((x, i) => {
        const c = el('button', { type: 'button', class: 'qm-vt-b' + (x === b ? ' on' : '') + (x.b ? ' up' : ''), 'aria-pressed': String(x === b),
          title: x.b ? 'It splits again: its versions are below' : 'Work on this version' },
          el('span', { class: 'qm-vt-n' }, vtName(lv, x)), el('span', { class: 'qm-vt-p' }, ratStr(ch.total.n ? rdiv(ch.ps[i], ch.total) : rat(1, lv.length))), x.b ? el('span', { class: 'qm-vt-more', 'aria-hidden': 'true' }, '▾') : null);
        c.addEventListener('click', () => { S.at.fb = x.id; if (x === b && x.b) { drawPages(); return; } goPage(x.id, S.at.side); });
        row.append(c);
      });
      const add = el('button', { type: 'button', class: 'chip qm-vt-add', title: 'Another version here: a copy of the one open, to change' }, '+');
      add.addEventListener('click', () => addVersion(lv));
      row.append(add);
      if (!ch.ok && ch.total.n > ch.total.d) row.append(el('span', { class: 'qm-bad' }, 'These chances add to more than 1'));
      rows.push(row);
      bs = b.b || [];
    });
    // The branch chosen (the last one clicked on the way, or the open version): its note, its chance, split, delete.
    const f = (S.at.fb && path.find(x => x.id === S.at.fb)) || path[path.length - 1];
    const fi = path.indexOf(f), flv = fi > 0 ? path[fi - 1].b : q.vt, fch = chances(flv.map(x => (x.p == null ? null : x.p)));
    const note = el('input', { type: 'text', class: 'qm-vt-note', maxlength: '80', placeholder: 'A note: what this version is', value: f.d || '', 'aria-label': 'Note on this version' });
    note.addEventListener('change', () => { const v = note.value.replace(/\s+/g, ' ').trim().slice(0, 80); if (v) f.d = v; else delete f.d; touch(); drawPages(); preview(); });
    const chIn = el('input', { type: 'text', class: 'qm-vt-ch', placeholder: ratStr(fch.ps[flv.indexOf(f)] || rat(0)), value: f.p || '', 'aria-label': 'Chance of this version',
      title: 'Its chance: 1/4, 0.25 or 25%. Blank: an even share of what is left' });
    chIn.addEventListener('change', () => {
      const v = chIn.value.trim();
      if (!v) delete f.p;
      else if (readChance(v)) f.p = v;
      else { toast('A chance is like 1/4, 0.25 or 25%.'); chIn.value = f.p || ''; return; }
      touch(); drawPages(); preview();
    });
    const split = f.b ? null : el('button', { type: 'button', class: 'chip', title: 'Make this version split in two: it and a copy of it, each a branch under it' }, 'Split it');
    if (split) split.addEventListener('click', () => splitVersion(f));
    const del = el('button', { type: 'button', class: 'chip qm-del' }, f.b ? 'Delete it and its versions' : 'Delete this version');
    del.addEventListener('click', () => dropVersion(f));
    const ed = el('div', { class: 'qm-vt-ed' }, el('span', { class: 'qm-vt-lab' }, vtName(flv, f) + ':'), note, el('label', { class: 'qm-vt-chl' }, 'Chance ', chIn), split, del);
    pagesEl.replaceChildren(el('div', { class: 'qm-pg-top' }, seg, tip), el('div', { class: 'qm-vt', 'aria-label': 'The versions of the question' }, ...rows, ed));
  }
  // A copy of a version's things (new ids for its text boxes and graphs, its answers to grade).
  function copyLeaf(l) {
    const items = list => JSON.parse(JSON.stringify(list || [])).map(it => ({ ...it, id: uid() }));
    const out = { h: l.h, items: items(l.items) };
    if (l.ans) out.ans = { h: l.ans.h, items: items(l.ans.items) };
    if (l.keys) out.keys = JSON.parse(JSON.stringify(l.keys)).map(k => ({ ...k, id: uid() }));
    return out;
  }
  const OWN = ['h', 'items', 'ans', 'keys'];
  const takeOwn = (from, to) => { for (const k of OWN) { if (from[k] !== undefined) to[k] = from[k]; delete from[k]; } return to; };
  // Another version: the first time, the question becomes a tree (it, and a copy); then a copy beside them (lv).
  function addVersion(lv) {
    const q = S.q, cur = leafNow();
    let b;
    if (!q.vt) {
      const a = takeOwn(q, { id: uid() });
      b = { id: uid(), ...copyLeaf(a) };
      q.vt = [a, b];
    } else { b = { id: uid(), ...copyLeaf(cur) }; lv.push(b); }
    S.at.leaf = S.at.fb = b.id; S.sel = null;
    touch(); drawMain(); drawSide();
  }
  function splitVersion(f) {
    const a = takeOwn(f, { id: uid() }), b = { id: uid(), ...copyLeaf(a) };
    f.b = [a, b];
    S.at.leaf = S.at.fb = b.id; S.sel = null;
    touch(); drawMain(); drawSide();
  }
  async function dropVersion(f) {
    const q = S.q, path = pathTo(q, f.id);
    if (!path) return;
    const up = path.length > 1 ? path[path.length - 2] : null, lv = up ? up.b : q.vt;
    if (store.ask && !await store.ask(`Delete "${vtName(lv, f)}"${f.b ? ' and the versions under it' : ''}? Its question and answer go too.`)) return;
    lv.splice(lv.indexOf(f), 1);
    // A split left with one branch: that branch's things take its place.
    if (lv.length === 1) {
      const only = lv[0];
      if (up) { delete up.b; if (only.b) up.b = only.b; else takeOwn(only, up); }
      else if (only.b) q.vt = only.b;
      else { delete q.vt; takeOwn(only, q); }
    }
    S.at.fb = null; S.at.leaf = lv[0] && pathTo(q, lv[0].id) ? lv[0].id : up && pathTo(q, up.id) ? up.id : ''; S.sel = null;
    touch(); drawMain(); drawSide();
  }
  // ----- under the answer page: the answers to grade, with the variables in them -----
  function drawKeys() {
    if (!keysEl || !S.q) return;
    keysEl.hidden = S.at.side !== 'a';
    if (keysEl.hidden) { keysEl.replaceChildren(); return; }
    const l = leafNow(), keys = l.keys || [], fields = [];
    const list = el('div', { class: 'qm-grade-list' });
    keys.forEach(k => {
      const lab = el('input', { type: 'text', class: 'qm-key-l', maxlength: '60', placeholder: 'x =', value: k.l || '', 'aria-label': 'Words before the answer' });
      lab.addEventListener('change', () => { k.l = lab.value.replace(/\s+/g, ' ').slice(0, 60); touch(); preview(); });
      const mf = new MField(k.m, { fs: 17, block: true, minW: 160, change: f => { k.m = f.text; touch(); preview(); hints(); } });
      fields.push(mf);
      const lst = el('input', { type: 'checkbox' });
      lst.checked = !!k.list;
      lst.addEventListener('change', () => { if (lst.checked) k.list = 1; else delete k.list; touch(); preview(); });
      const tol = el('input', { type: 'number', class: 'qm-key-tol', min: '0', step: 'any', value: k.tol ? String(k.tol) : '', placeholder: '0', 'aria-label': 'Close enough',
        title: 'Close enough: an answer this near is right (for decimals). Blank: exactly' });
      tol.addEventListener('change', () => { const v = fin(tol.value, 0); if (v > 0) k.tol = v; else { delete k.tol; tol.value = ''; } touch(); preview(); });
      const x = el('button', { type: 'button', class: 'qm-lx', title: 'Take this answer off', 'aria-label': 'Delete this answer' }, '×');
      x.addEventListener('click', () => { l.keys = keys.filter(y => y !== k); if (!l.keys.length) delete l.keys; touch(); drawKeys(); preview(); });
      list.append(el('div', { class: 'qm-key' }, lab, mf.el,
        el('label', { class: 'qm-key-o', title: 'Several answers with commas between, right in any order' }, lst, 'A list'),
        el('label', { class: 'qm-key-o' }, '±', tol), x));
    });
    const add = el('button', { type: 'button', class: 'chip' }, '+ Answer');
    add.addEventListener('click', () => {
      l.keys = l.keys || [];
      l.keys.push({ id: uid(), l: '', m: '' });
      touch(); drawKeys();
      requestAnimationFrame(() => { const f = keysEl._fields; if (f && f.length) f[f.length - 1].open('end'); });
    });
    keysEl._fields = fields;
    keysEl.replaceChildren(el('div', { class: 'qm-grade-top' }, el('h3', {}, 'Answers to grade'), add),
      keys.length ? list : el('p', { class: 'muted qm-grade-none' }, 'None set: the question is open-ended. Add the answers you are looking for, with the variables in them: each version is checked with its own numbers.'));
  }
  // Under one version's answer page: its answers with the numbers in, and a box to try a student's answer.
  function drawTries(env) {
    const box = verBox && verBox._ans;
    if (!box) return;
    const keys = S.at.side === 'a' ? leafNow().keys || [] : [];
    box.hidden = !keys.length;
    box.replaceChildren(...(keys.length ? [el('h4', {}, 'Its answers, and how a student\u2019s answer is checked')] : []), ...keys.map(k => {
      const kv = keyVer(k, env), res = el('span', { class: 'qm-try-r', role: 'status' });
      const mark = t => {
        const on = !!String(t).trim(), ok = on && checkKey(kv, t);
        res.textContent = !on ? '' : ok ? '✓ Right' : '✗ Not right';
        res.className = 'qm-try-r' + (on ? (ok ? ' ok' : ' no') : '');
      };
      const tryF = new MField(S.tries.get(k.id) || '', { fs: 16, block: true, minW: 120, change: f => { S.tries.set(k.id, f.text); mark(f.text); } });
      mark(S.tries.get(k.id) || '');
      return el('div', { class: 'qm-try' }, kv.l ? el('span', { class: 'qm-try-l' }, kv.l) : null, kv.m.trim() ? new MField(kv.m, { fs: 16, ro: true }).el : el('span', { class: 'qm-bad' }, 'No math yet'),
        el('span', { class: 'qm-try-w muted' }, 'Try:'), tryF.el, res);
    }));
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
    if (it && it.k === 'g') { S.gp = it; S.tab = 'g'; }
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
      if (e.inputType !== 'insertText' || e.data !== '$') { shared.dollarAt = 0; return; }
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

  // A graph: the board's own, drawn by js/widgets. Its lines are typed in the panel beside the sheet. On the sheet it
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
    if (moved) { redrawSoon(); if (S.gp) drawGraphPanel(); }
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
    env.taken = new Map();
    // The version shown is the one open (here, a version is opened, not picked).
    if (S.q.vt) env.taken.set('#vt', new Set((pathTo(S.q, leafNow().id) || []).map(b => b.id)));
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
    drawTries(env);
    drawPins(q, env.taken);
  }
  // ----- beside the version: a little tree of each math's branches (pinTreeEl). -----
  function drawPins(q, taken) {
    const box = verBox._pins;
    if (!S.pins.has(q.id)) S.pins.set(q.id, new Map());
    const t = pinTreeEl(q, S.pins.get(q.id), { taken, items: q.items, open: id => goPage(id, S.at.side), changed: () => { redrawGraphs(); preview(true); } });
    box.hidden = !t;
    box.replaceChildren(...(t ? [t] : []));
    requestAnimationFrame(alignPins);
  }

  // ----- beside the sheet: the math box being typed, the letters, and the chosen graph -----
  const mathBox = el('section', { class: 'qm-pane qm-mode', hidden: true });
  const varBox = el('section', { class: 'qm-pane qm-vars', role: 'tabpanel' });
  const graphBox = el('section', { class: 'qm-pane qm-gp', role: 'tabpanel', hidden: true });
  // The variables and the graph's lines share one place, its height fixed (each scrolls inside it): once there's
  // a graph, tabs switch between them.
  const tabSeg = el('div', { class: 'seg qm-tabs', role: 'tablist', 'aria-label': 'Variables or the graph', hidden: true });
  const slot = el('div', { class: 'qm-slot' }, tabSeg, varBox, graphBox);
  // Pick a branch: beside the version (lined up with it, when the panes above leave room).
  const pinBox = el('section', { class: 'qm-pane qm-pins', 'aria-label': 'Pick branches', hidden: true });
  side.append(mathBox, slot, pinBox);
  // The graph whose lines the Graph tab shows: the one chosen, or the last one chosen, or the first.
  function graphNow() {
    const gs = S.cur ? S.cur.items.filter(x => x.k === 'g') : [];
    if (S.sel && S.sel.k === 'g') S.gp = S.sel;
    if (!gs.includes(S.gp)) S.gp = gs[0] || null;
    return S.gp;
  }
  function drawTabs() {
    const g = graphNow();
    if (!g && S.tab === 'g') S.tab = 'v';
    tabSeg.hidden = !g;
    tabSeg.replaceChildren(...[['v', 'Variables'], ['g', 'Graph']].map(([t, n]) => {
      const b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(S.tab === t), 'aria-pressed': String(S.tab === t) }, n);
      b.addEventListener('click', () => { S.tab = t; drawTabs(); });
      return b;
    }));
    varBox.hidden = S.tab !== 'v';
    graphBox.hidden = S.tab !== 'g';
  }
  function alignPins() {
    pinBox.style.marginTop = '';
    const v = verBox && verBox.closest('.qm-ver');
    // Only when the panes are beside the sheet (not under it, on a narrow screen).
    if (pinBox.hidden || !v || side.hidden || side.getBoundingClientRect().left < main.getBoundingClientRect().right - 1) return;
    const want = v.getBoundingClientRect().top - pinBox.getBoundingClientRect().top;
    if (want > 0) pinBox.style.marginTop = want + 'px';
  }
  const pinRO = new ResizeObserver(() => requestAnimationFrame(alignPins));
  for (const x of [main, mathBox, varBox, graphBox, pinBox]) pinRO.observe(x);
  function drawSide() {
    if (!S.cur) { side.hidden = true; return; }
    side.hidden = false;
    drawMathMode(); drawVars(); drawGraphPanel(); drawTabs();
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
  function usedLetters() {
    const out = new Set();
    for (const pg of pagesOf(S.q)) for (const it of pg.items) {
      if (it.k === 't') { for (const r of it.runs) if (typeof r === 'object') for (const n of varLetters(r.m)) out.add(n); }
      else for (const e of it.wg.st.ex) if (!e.fd) for (const n of varLetters(e.s)) if (n !== 'x' && n !== 'y') out.add(n);
    }
    for (const l of leavesOf(S.q)) for (const k of l.keys || []) for (const n of varLetters(k.m)) out.add(n);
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
      const b = el('button', { type: 'button', class: 'chip qm-letter', title: `Make ${shown(n)} a variable` }, n.includes('_') ? roMath(asMath(n), 16) : shown(n));
      b.addEventListener('click', () => addVar(n));
      hintBox.append(b);
    }
  }
  // Where a variable is used: each math in a text box, each graph line, each other variable that uses it.
  function placesOf(q, v) {
    const out = [], Q = S.q, many = !!Q.vt || leavesOf(Q).some(l => l.ans);
    for (const l of leavesOf(Q)) {
      const pre = Q.vt ? (l.d || 'A version') + ' · ' : '';
      for (const [pg, kind] of [[l, 'Question'], [l.ans, 'Answer']]) {
        if (!pg) continue;
        const at = many ? pre + kind + ' · ' : '';
        let tb = 0, gr = 0;
        for (const it of pg.items) {
          if (it.k === 't') {
            tb++;
            for (const r of it.runs) if (typeof r === 'object' && varLetters(r.m).has(v.n)) out.push({ it, where: `${at}Text box ${tb}`, m: r.m });
          } else {
            gr++;
            for (const e of it.wg.st.ex) if (!e.fd && varLetters(e.s).has(v.n)) out.push({ it, where: `${at}Graph ${gr}`, m: e.s });
          }
        }
      }
      for (const k of l.keys || []) if (varLetters(k.m).has(v.n)) out.push({ where: pre + 'Answer to grade', m: k.m });
    }
    for (const w of q.vars) if (w !== v && varUses(w).includes(v.n)) out.push({ w, where: `Variable ${shown(w.n)}` });
    return out;
  }
  // Taking a variable away: at once if nothing uses it; otherwise a warning first, with each place it's used.
  function dropVar(q, v) {
    if (!placesOf(q, v).length) { goneVar(q, v); return; }
    S.askDrop = v; S.openVar = null;
    drawVars();
  }
  function goneVar(q, v) {
    q.vars = q.vars.filter(w => w !== v);
    if (S.openVar === v.n) S.openVar = null;
    S.askDrop = null;
    touch(); drawVars(); changed();
  }
  function dropAsk(q, v) {
    const places = placesOf(q, v), n = places.length;
    const box = el('div', { class: 'qm-vask', role: 'alert' });
    box.append(el('p', { class: 'qm-vask-t' }, el('b', {}, roMath(asMath(v.n), 16)), ` is used in ${n} place${n === 1 ? '' : 's'}. It will be a plain letter there, not a number:`));
    const list = el('div', { class: 'qm-vask-list' });
    for (const p of places) {
      const pic = p.w ? el('span', { class: 'qm-vask-m' }, roMath(asMath(p.w.n), 16), rangeSum(p.w)) : el('span', { class: 'qm-vask-m' }, roMath(p.m, 16));
      const card = el('div', { class: 'qm-vask-p' }, el('span', { class: 'qm-vask-w' }, p.where), pic);
      // Pointing at one shows it on the sheet.
      if (p.it) {
        const spot = on => { const vw = S.views.get(p.it.id); if (vw) { vw.node.classList.toggle('qm-spot', on); if (on) vw.node.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } };
        card.addEventListener('pointerenter', () => spot(true));
        card.addEventListener('pointerleave', () => spot(false));
      }
      list.append(card);
    }
    const yes = el('button', { type: 'button', class: 'btn qm-vask-yes' }, 'Make it a letter again');
    yes.addEventListener('click', () => { for (const s of document.querySelectorAll('.qm-spot')) s.classList.remove('qm-spot'); goneVar(q, v); });
    const no = el('button', { type: 'button', class: 'chip' }, 'Keep it');
    no.addEventListener('click', () => { for (const s of document.querySelectorAll('.qm-spot')) s.classList.remove('qm-spot'); S.askDrop = null; drawVars(); });
    box.append(list, el('div', { class: 'qm-vask-btns' }, no, yes));
    return box;
  }
  function addVar(n, fd) {
    const q = S.cur;
    if (!n) { const used = new Set(q.vars.map(v => v.n)); n = [...'abcdefghkmnpqrsuvw'].find(c => !used.has(c)) || 'a'; }
    if (q.vars.some(v => v.n === n)) return;
    q.vars.push({ n, set: 'Z', iv: DEFAULTS.Z, ...(fd ? { fd } : {}) });
    if (fd) { const f = (q.vfd || []).find(x => x.n === fd); if (f) delete f.shut; }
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
  // Variables not in a folder first, then each folder (drag a variable onto one to put it there).
  function drawVars() {
    const q = S.cur;
    if (!q) return;
    const env = envOf(q);
    q.vfd = q.vfd || [];
    for (const v of q.vars) if (v.fd && !q.vfd.some(f => f.n === v.fd)) q.vfd.push({ n: v.fd });
    const list = el('div', { class: 'qm-vlist' });
    S.varRows = [];
    const rowsIn = fd => q.vars.filter(v => (v.fd || '') === fd).map(v => { const r = varRow(q, v, env); S.varRows.push(r); return r; });
    const loose = el('div', { class: 'qm-vloose' }, ...rowsIn(''));
    varDrop(loose, '');
    list.append(loose);
    for (const f of q.vfd) list.append(folderEl(q, f, rowsIn(f.n)));
    if (!q.vfd.length) delete q.vfd;
    const add = el('button', { type: 'button', class: 'chip qm-vadd', title: 'A new variable' }, '+ Variable');
    add.addEventListener('click', () => addVar(null));
    const addF = el('button', { type: 'button', class: 'chip qm-vadd', title: 'A folder to keep variables in (drag them onto it)' }, '+ Folder');
    addF.addEventListener('click', () => {
      q.vfd = q.vfd || [];
      let k = q.vfd.length + 1;
      while (q.vfd.some(f => f.n === 'Folder ' + k)) k++;
      q.vfd.push({ n: 'Folder ' + k });
      S.renameFd = 'Folder ' + k;
      touch(); drawVars();
    });
    hintBox = el('div', { class: 'qm-hints' });
    varBox.replaceChildren(el('div', { class: 'qm-vtop' }, el('h3', {}, 'Define a variable'), el('div', { class: 'qm-vadds' }, addF, add)), list, hintBox);
    drawHints();
  }
  // A place a variable can be dragged to: a folder (fd), or out of them all ('').
  function varDrop(box, fd) {
    box.addEventListener('dragover', e => { if (!S.dragVar) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; box.classList.add('drop'); });
    box.addEventListener('dragleave', e => { if (!box.contains(e.relatedTarget)) box.classList.remove('drop'); });
    box.addEventListener('drop', e => {
      const v = S.dragVar;
      if (!v) return;
      e.preventDefault(); e.stopPropagation();
      S.dragVar = null;
      if (fd) { v.fd = fd; const f = S.cur.vfd.find(x => x.n === fd); if (f) delete f.shut; } else delete v.fd;
      touch(); drawVars();
    });
  }
  // A folder: its name (click to fold it up or open it), rename, + a variable in it, and × (its variables stay,
  // out of it).
  function folderEl(q, f, rows) {
    const box = el('div', { class: 'qm-vfd' + (f.shut ? ' shut' : '') });
    const hd = el('button', { type: 'button', class: 'qm-vfd-hd', 'aria-expanded': String(!f.shut), title: f.shut ? 'Open this folder' : 'Fold up this folder' },
      el('span', { class: 'qm-vfd-c', 'aria-hidden': 'true' }, f.shut ? '▸' : '▾'), el('span', { class: 'qm-vfd-n' }, f.n), el('span', { class: 'qm-vfd-k' }, String(rows.length)));
    hd.addEventListener('click', () => { if (f.shut) delete f.shut; else f.shut = 1; touch(); drawVars(); });
    const tb = (t, label, fn) => { const b = el('button', { type: 'button', class: 'qm-vfd-b', title: label, 'aria-label': label }, t); b.addEventListener('click', fn); return b; };
    const rename = () => {
      const inp = el('input', { class: 'qm-vfd-in', type: 'text', maxlength: '40', value: f.n, 'aria-label': 'Folder name' });
      hd.replaceWith(inp);
      inp.focus(); inp.select();
      let gone = false;
      const done = save => {
        if (gone) return;
        gone = true;
        const n = fdName(inp.value);
        if (save && n && n !== f.n) {
          if (q.vfd.some(x => x !== f && x.n === n)) toast(`There's a folder called ${n} already.`);
          else { for (const v of q.vars) if (v.fd === f.n) v.fd = n; f.n = n; touch(); }
        }
        drawVars();
      };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); done(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); } });
      inp.addEventListener('blur', () => done(true));
    };
    const bar = el('div', { class: 'qm-vfd-top' }, hd,
      tb('✎', 'Rename this folder', rename),
      tb('+', 'A new variable in this folder', () => addVar(null, f.n)),
      tb('×', 'Take this folder away (its variables stay, out of it)', () => {
        for (const v of q.vars) if (v.fd === f.n) delete v.fd;
        q.vfd = q.vfd.filter(x => x !== f);
        touch(); drawVars();
      }));
    const inside = el('div', { class: 'qm-vfd-in-list' }, ...rows);
    if (!rows.length) inside.append(el('p', { class: 'qm-vfd-empty muted' }, 'Drag variables here.'));
    inside.hidden = !!f.shut;
    box.append(bar, inside);
    varDrop(box, f.n);
    if (S.renameFd === f.n) { S.renameFd = null; requestAnimationFrame(rename); }
    return box;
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
    const head = el('button', { type: 'button', class: 'qm-vhd', 'aria-expanded': String(open), draggable: 'true' });
    head.addEventListener('click', () => { S.openVar = open ? null : v.n; drawVars(); });
    // Dragged onto a folder (or out of one).
    head.addEventListener('dragstart', e => { S.dragVar = v; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', shown(v.n)); varBox.classList.add('dragging'); });
    head.addEventListener('dragend', () => { S.dragVar = null; varBox.classList.remove('dragging'); for (const b of varBox.querySelectorAll('.drop')) b.classList.remove('drop'); });
    let bad = null;
    row._head = env2 => {
      const t = varTrouble(v, q.vars, env2), x = env2.vals.get(v.n);
      head.replaceChildren(el('span', { class: 'qm-vl' }, roMath(asMath(v.n), 18)), rangeSum(v),
        el('span', { class: 'qm-vval', title: t || null }, x && !t ? roMath('=' + serVal(x).s, 15) : el('span', { class: 'qm-vwarn' }, '!')));
      head.title = t || '';
      row.classList.toggle('bad', !!t);
      if (bad) { bad.textContent = t; bad.hidden = !t; }
    };
    const del = el('button', { type: 'button', class: 'qm-vdel', title: `Delete ${shown(v.n)} (it becomes a letter again)`, 'aria-label': `Delete the variable ${shown(v.n)}` }, '×');
    del.addEventListener('click', () => dropVar(q, v));
    row.append(head, del);
    if (S.askDrop === v) { row.classList.add('asking'); row.append(dropAsk(q, v)); }
    if (open) { const ed = varEdit(q, v); bad = ed._bad; row.append(ed); }
    row._head(env);
    return row;
  }
  function varEdit(q, v) {
    const box = el('div', { class: 'qm-ved' });
    const edited = () => { touch(); changed(); varHeads(); hints(); };
    // Its letter, typed as math: a number after it goes under it (a1 is a₁).
    const lf = new MField(asMath(v.n), {
      fs: 19, minW: 30,
      key: (k, mf) => { if (k === 'Enter' || k === 'Escape' || k === 'Tab') { mf.inp.blur(); return true; } return false; },
      close: mf => {
        const n = readName(mf.text);
        if (n === v.n) return;
        if (!n || q.vars.some(x => x !== v && x.n === n)) { mf.text = asMath(v.n); mf.render(); toast(n ? `${shown(n)} is a variable already.` : 'A letter, maybe with numbers or letters under it, like a1 or a_n.'); return; }
        v.n = n; S.openVar = n; mf.text = asMath(n); mf.render(); edited();
      },
    });
    lf.el.classList.add('qm-vf', 'qm-vname');
    lf.el.title = 'Its letter (a number typed after it goes under it; _ puts letters under it, like a_n)';
    const letter = lf.el;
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
    x.addEventListener('click', () => dropVar(q, v));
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
  // The colors for math at a depth of the tree: its own splits', then those inside the branch each one shows.
  function huesAt(depth) { return [0, 1, 2, 3].map(d => HUES.map((_, k) => hueAt(depth + d, k))); }
  const TR = { src: null, full: '', hist: [], fut: [], dlg: null, ro: null, seed: 1, clip: '', shown: new Map(), active: null, folds: new Set(), zoom: 1 };
  // The parts of each math's tree that are folded up (by where they are), kept while the page is open.
  const FOLDS = new WeakMap();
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
    tidyTree(R);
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
    // Two windows side by side: the tree, and Define a variable.
    d.append(el('div', { class: 'pt-win' },
      el('div', { class: 'pv-head' }, el('h2', { id: 'pt-title' }, 'Probability tree'), el('div', { class: 'qm-hist pt-hist' }, un, re), zoomBar(d), calcBtn(() => TR.active), x),
      el('p', { class: 'pt-hint muted' }, 'To branch part of some math, click its branch button (on hover), then drag across the part  ·  Drag a split by its chances onto another to have it come after that one  ·  Click a chance to change it  ·  Right-drag to move around'),
      el('div', { class: 'pt-body' }, stage),
      el('div', { class: 'pt-foot' }, el('span', { class: 'pt-foot-l' }, 'One version'), ver, odds, again, done)), vside);
    d._svg = svg; d._tree = tree; d._ver = ver; d._odds = odds; d._side = vside; d._stage = stage;
    d.addEventListener('close', closeTree);          // Esc too
    // Ctrl + scroll zooms in and out, around the pointer.
    stage.addEventListener('wheel', e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      setZoom(TR.zoom * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
    }, { passive: false });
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
    TR.src = mf; TR.full = M.toText(tidyTree(M.fromText(text))); TR.hist = []; TR.fut = []; TR.shown.clear();
    if (!FOLDS.has(mf)) FOLDS.set(mf, new Set());
    TR.folds = FOLDS.get(mf);
    TR.seed = Math.floor(Math.random() * 4294967296);
    if (ed) mf.close();
    drawTree(); treeButtons();
    d._side.append(varBox);
    d.showModal();
    setZoom(TR.zoom);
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
    const R = M.fromText(TR.full);
    d._tree.append(nodeEl([], R, R));
    requestAnimationFrame(drawLines);
  }
  // Draw the part of the tree from a path again (its math, and all that branches from it).
  function redrawNode(path) {
    const R = M.fromText(TR.full), old = TR.dlg._tree.querySelector(`.pt-node[data-path="${pathKey(path)}"]`), b = blockAt(R, path);
    if (!old || !b) { drawTree(); return; }
    old.replaceWith(nodeEl(path, b, R, old._o));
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
  // Some math in the tree (the whole math, or a branch), and the splits in it to its right (R: all the math, b: this
  // part of it). o, for a branch: grp, the branch it's under (of the split its split comes after), sibs, the branches
  // of its split shown with it, and lone: the only one there (it stays).
  function nodeEl(path, b, R, o = {}) {
    const depth = path.length;
    const node = el('div', { class: 'pt-node', 'data-path': pathKey(path) });
    const card = el('div', { class: 'pt-box' + (depth ? '' : ' root') });
    const kids = el('div', { class: 'pt-kids' });
    node._card = card; node._kids = kids; node._path = path; node._o = o;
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
      canBranch: () => !!node._split,
      branch: (mf, fk) => { splitOn(null); setFold(node, false); const k = mf.ed ? M.forksOf(mf.ed.root).indexOf(fk) : -1; if (k >= 0) focusPath([...path, [k, 1]]); },
      forkClick: (mf, fk) => {
        const k = mf.ed ? M.forksOf(mf.ed.root).indexOf(fk) : -1, lk = pathKey(path);
        const gs = [...TR.dlg._tree.querySelectorAll('.pt-fork')].filter(g => g._lvl === lk && g._k === k);
        if (TR.folds.has(lk)) setFold(node, false);
        if (!gs.length) return;
        for (const g of gs) { g.classList.remove('flash'); void g.offsetWidth; g.classList.add('flash'); }
        gs[0].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
      },
      key: (k, mf) => {
        if (k === 'Escape' && node._split) { splitOn(null); return true; }
        if (k === 'Escape' || (!depth && k === 'Enter')) { mf.inp.blur(); return true; }
        if (!depth) return false;
        const [fk, j] = path[depth - 1], up = path.slice(0, -1), sibs = o.sibs || [], at = sibs.indexOf(j);
        if (k === 'Enter') { addBranch(up, fk, j + 1, o.grp); return true; }
        if (k === 'ArrowDown' || k === 'ArrowUp') { const nj = sibs[at + (k === 'ArrowDown' ? 1 : -1)]; if (nj != null) focusPath([...up, [fk, nj]]); return true; }
        if (k === 'Backspace' && mf.ed && mf.ed.empty() && !o.lone) {
          const ub = blockAt(M.fromText(TR.full), up), f0 = ub && M.forksOf(ub)[fk], last = !!f0 && f0.blocks.length === 1;
          mf.close(); dropBranch(up, fk, j);
          focusPath(last ? up : [...up, [fk, at > 0 ? sibs[at - 1] : j]]);
          return true;
        }
        return false;
      },
    });
    card._mf = f;
    card.classList.toggle('empty', !f.text.trim());          // an empty branch: nothing goes there
    card.append(f.el);
    // Branch part of it (click, then drag across the part; or what's selected in it branches now), copy it (and all
    // that branches from it), and for a branch, take it off.
    const tools = el('div', { class: 'pt-tools' });
    const sp = el('button', { type: 'button', class: 'pt-tb pt-split', title: 'Branch part of this math: click this, then drag across the part', 'aria-label': 'Branch part of this math', 'aria-pressed': 'false' });
    sp.innerHTML = '<svg viewBox="0 0 18 14" width="13" height="11" aria-hidden="true"><path d="M1.5 7h4.5l5-5h5.5M6 7l5 5h5.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    sp.addEventListener('pointerdown', e => e.preventDefault());       // the math keeps what's selected in it
    sp.addEventListener('click', () => {
      if (node._split) { splitOn(null); return; }
      if (f.ed && f.ed.sel && f.branchSel()) return;
      splitOn(node);
    });
    node._sp = sp;
    tools.append(sp);
    const cp = el('button', { type: 'button', class: 'pt-tb', title: 'Copy this and its branches', 'aria-label': 'Copy this and its branches' });
    cp.innerHTML = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><rect x="5" y="5" width="9" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M11 3.5V3a1.5 1.5 0 0 0-1.5-1.5h-6A1.5 1.5 0 0 0 2 3v6.5A1.5 1.5 0 0 0 3.5 11H4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>';
    cp.addEventListener('click', () => copyNode(path));
    tools.append(cp);
    if (depth && !o.lone) {
      const [fk, j] = path[depth - 1];
      const x = el('button', { type: 'button', class: 'pt-tb pt-x', title: 'Take this branch off', 'aria-label': 'Delete this branch' }, '×');
      x.addEventListener('click', () => dropBranch(path.slice(0, -1), fk, j));
      tools.append(x);
    }
    card.append(tools);
    // Fold up what branches from it (and open it again). What was folded inside stays as it was.
    const fold = el('button', { type: 'button', class: 'pt-fold' });
    fold.addEventListener('pointerdown', e => e.preventDefault());
    fold.addEventListener('click', () => setFold(node, !TR.folds.has(pathKey(path))));
    node._fold = fold;
    card.append(fold);
    node.append(card, kids);
    TR.ro.observe(card);
    drawKids(node, path, R);
    return node;
  }
  // What branches from some math in the tree: its own splits (not those that come after another), and, for a
  // branch, the splits that come after its split (with their branches under it).
  function kidsOf(path, R) {
    const b = blockAt(R, path), out = [];
    if (!b) return out;
    const lv = M.forksOf(b);
    lv.forEach((f, k) => { if (!afterOf(lv, f)) out.push({ path, f, k, grp: null }); });
    if (path.length) {
      const up = path.slice(0, -1), [k0, j0] = path[path.length - 1], ub = blockAt(R, up), ul = ub ? M.forksOf(ub) : [];
      if (ul[k0]) ul.forEach((f, k) => { if (afterOf(ul, f) === ul[k0]) out.push({ path: up, f, k, grp: j0 }); });
    }
    return out;
  }
  // The math waiting for a part of it to be dragged across, to branch (one at a time; null: none).
  function splitOn(node) {
    for (const n of TR.dlg._tree.querySelectorAll('.pt-node')) {
      const on = n === node;
      if (!!n._split === on) continue;
      n._split = on;
      n._card.classList.toggle('splitting', on);
      if (n._sp) n._sp.setAttribute('aria-pressed', String(on));
    }
    if (node) toast('Drag across the part of the math that branches.');
  }
  function setFold(node, shut) {
    const k = pathKey(node._path);
    if (shut === TR.folds.has(k)) return;
    if (shut) TR.folds.add(k); else TR.folds.delete(k);
    showFold(node);
    requestAnimationFrame(drawLines);
  }
  function showFold(node) {
    const b = node._fold, n = node._nk || 0, shut = n > 0 && TR.folds.has(pathKey(node._path));
    node._kids.hidden = !n || shut;
    b.hidden = !n;
    b.classList.toggle('shut', shut);
    b.textContent = shut ? '+' + node._kids.querySelectorAll('.pt-br').length : '−';
    b.title = shut ? 'Show what branches from this' : 'Fold up what branches from this';
    b.setAttribute('aria-label', b.title);
    b.setAttribute('aria-expanded', String(!shut));
  }
  function drawKids(node, path, R) {
    R = R || M.fromText(TR.full);
    const b = blockAt(R, path), kids = kidsOf(path, R);
    node._n = b ? M.forksOf(b).length : 0;
    node._kids.replaceChildren(...kids.map(x => forkEl(x.path, x.f, x.k, x.grp, R)));
    node._nk = kids.length;
    showFold(node);
    requestAnimationFrame(drawLines);
  }
  // The chances of some of a split's branches (js), by branch.
  function chancesIn(fk, js) {
    const ps = psOf(fk), c = chances(js.map(j => ps[j])), out = { ps: [], set: [], total: c.total, ok: c.ok };
    js.forEach((j, i) => { out.ps[j] = c.ps[i]; out.set[j] = c.set[i]; });
    return out;
  }
  // A split: its branches, each with its chance, and + Branch. For a split that comes after another, grp: the
  // branch of that one it's under here (only its branches under that one show). Dragged by a chance (or ⠿) onto
  // another split, it comes after that one.
  function forkEl(path, fk, k, grp, R) {
    const g = el('div', { class: 'pt-fork' });
    g.style.setProperty('--fc', `rgb(${hueAt(path.length, k)})`);
    g._col = hueAt(path.length, k);
    g._path = path; g._lvl = pathKey(path); g._k = k; g._grp = grp;
    const gs = gOf(fk), js = fk.blocks.map((_, j) => j).filter(j => grp == null || gs[j] === grp);
    const ch = chancesIn(fk, js), o = { grp, sibs: js, lone: grp != null && js.length < 2 };
    js.forEach(j => g.append(el('div', { class: 'pt-br' }, chanceEl(path, k, j, fk, ch), nodeEl([...path, [k, j]], fk.blocks[j], R, o), descEl(path, k, j, fk))));
    for (const row of g.querySelectorAll(':scope > .pt-br')) row._desc = row.lastElementChild;
    const grip = el('button', { type: 'button', class: 'pt-add pt-grip', 'aria-label': 'Move this split',
      title: grp == null ? 'Drag onto another split to have this one come after it' : 'Drag onto another split, or onto the math it is in to have it on its own again' }, '⠿');
    grip.addEventListener('click', () => toast(grp == null ? 'Drag it (or its chances) onto another split in the same math.' : 'Drag it onto another split, or onto the math it is in.'));
    const add = el('button', { type: 'button', class: 'pt-add', title: 'Another way this part can go' }, '+ Branch');
    add.addEventListener('click', () => addBranch(path, k, grp == null ? fk.blocks.length : groupEnd(fk, grp), grp));
    const paste = el('button', { type: 'button', class: 'pt-add pt-paste', title: 'Paste what you copied as another branch' }, 'Paste branch');
    paste.addEventListener('click', () => pasteBranch(path, k, grp));
    const foot = el('div', { class: 'pt-foot2' }, grip, add, paste);
    if (!ch.ok) foot.append(el('span', { class: 'pt-warn' }, `These chances add to ${ratStr(ch.total)}, not 1. They'll be scaled to fit.`));
    g.append(foot);
    g.addEventListener('pointerdown', e => splitDrag(e, g));
    return g;
  }
  // grp: for a split that comes after another, the branch of that one the new branch goes under.
  function addBranch(path, k, at, grp) {
    treeEdit(path, b => {
      const lv = M.forksOf(b), f = lv[k];
      if (!f) return false;
      addBr(lv, f, at, { items: [] }, { g: grp || 0, from: f.blocks[at - 1] || f.blocks[at] || null });
    });
    redrawNode(path);
    focusPath([...path, [k, at]]);
  }
  // A split dragged (by a chance, by ⠿, or by the space around them) onto another split in the same math: it comes
  // after that one, its branches under each of that one's branches. One that comes after another, dragged onto the
  // math it is in, is on its own again, with the branches it had where it was dragged from.
  function splitDrag(e, g) {
    const t = e.target;
    if (e.button !== 0 || t.closest('.pt-fork') !== g) return;
    if (!(t.closest('.pt-p, .pt-grip') || t === g || t.classList.contains('pt-br') || t.classList.contains('pt-foot2'))) return;
    e.preventDefault();
    const R = M.fromText(TR.full), b = blockAt(R, g._path), lv = b ? M.forksOf(b) : [], f = lv[g._k];
    if (!f) return;
    const after = afterOf(lv, f), ok = new Set();
    lv.forEach((x, k) => { if (x !== f && x !== after && !comesAfter(lv, x, f)) ok.add(k); });
    const d = TR.dlg, tree = d._tree, stage = d._stage, sx = e.clientX, sy = e.clientY;
    const home = () => { const n = tree.querySelector(`.pt-node[data-path="${g._lvl}"]`); return n && n._card; };
    let on = false, ghost = null, tgt = null, px = sx, py = sy, raf = 0;
    const begin = () => {
      on = true;
      for (const x of tree.querySelectorAll('.pt-fork')) {
        if (x._lvl !== g._lvl) continue;
        if (x._k === g._k) x.classList.add('pt-moving'); else if (ok.has(x._k)) x.classList.add('pt-can');
      }
      if (after && home()) home().classList.add('pt-can');
      ghost = el('div', { class: 'pt-ghost' });
      ghost.style.setProperty('--fc', `rgb(${g._col})`);
      ghost._lab = el('span', { class: 'pt-ghost-l' }, '');
      ghost.append(new MField(M.toText(f.blocks[0]), { fs: 16, ro: true }).el, ghost._lab);
      d.append(ghost);
      stage.classList.add('dragging');
      raf = requestAnimationFrame(edge);
    };
    const hit = () => {
      const h = document.elementFromPoint(px, py);
      if (!h) return null;
      const card = h.closest('.pt-box');
      if (after && card && card === home()) return { own: true, el: card };
      const fe = h.closest('.pt-fork');
      return fe && fe._lvl === g._lvl && ok.has(fe._k) ? { k: fe._k, el: fe } : null;
    };
    const aim = () => {
      ghost.style.left = px + 14 + 'px'; ghost.style.top = py + 14 + 'px';
      const nt = hit();
      if ((nt && nt.el) === (tgt && tgt.el)) return;
      if (tgt) tgt.el.classList.remove('pt-on');
      tgt = nt;
      if (tgt) tgt.el.classList.add('pt-on');
      ghost._lab.textContent = !tgt ? '' : tgt.own ? 'On its own again' : 'After each of these branches';
    };
    // Near the stage's edge, the tree moves along.
    const edge = () => {
      const r = stage.getBoundingClientRect(), m = 48;
      const vx = px < r.left + m ? -1 : px > r.right - m ? 1 : 0, vy = py < r.top + m ? -1 : py > r.bottom - m ? 1 : 0;
      if (vx || vy) { stage.scrollLeft += vx * 14; stage.scrollTop += vy * 14; aim(); }
      raf = requestAnimationFrame(edge);
    };
    const mv = ev => {
      px = ev.clientX; py = ev.clientY;
      if (!on) { if (Math.hypot(px - sx, py - sy) < 6) return; begin(); }
      aim();
    };
    const end = ev => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', end); removeEventListener('pointercancel', end);
      if (!on) return;
      cancelAnimationFrame(raf);
      const stop = c => { c.preventDefault(); c.stopPropagation(); };
      addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', stop, { capture: true }), 0);
      ghost.remove();
      stage.classList.remove('dragging');
      for (const x of tree.querySelectorAll('.pt-can, .pt-on, .pt-moving')) x.classList.remove('pt-can', 'pt-on', 'pt-moving');
      if (!tgt || ev.type === 'pointercancel') return;
      const to = tgt, keep = g._grp;
      const did = treeEdit(g._path, bb => {
        const l2 = M.forksOf(bb), f2 = l2[g._k], a2 = to.own ? null : l2[to.k];
        if (!f2 || (!to.own && !a2)) return false;
        if (afterOf(l2, f2)) unhang(l2, f2, keep);
        if (a2) hang(l2, f2, a2);
      });
      if (did) redrawNode(g._path);
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }
  // A branch taken off. Take them all off, and that part doesn't branch any more: the math it showed stays, not
  // highlighted. (Taking off the first branch shows the next one; the math shown before that is what stays.)
  // A split that comes after another keeps one branch under each of that one's.
  function dropBranch(path, k, j) {
    const key = pathKey(path) + '#' + k;
    treeEdit(path, b => {
      const lv = M.forksOf(b), f = lv[k];
      if (!f) return false;
      if (afterOf(lv, f)) { const g = gOf(f); if (g.filter(v => v === g[j]).length < 2) return false; dropBr(lv, f, j); return; }
      if (j === 0 && f.blocks.length > 1 && f.blocks[0].items.length && !TR.shown.has(key)) TR.shown.set(key, M.toText(f.blocks[0]));
      if (f.blocks.length === 1) {
        for (const x of afterIt(lv, f)) unhang(lv, x, 0);
        const pb = f.parent, at = pb.items.indexOf(f);
        const keep = TR.shown.has(key) ? M.fromText(TR.shown.get(key)).items : f.blocks[0].items;
        TR.shown.delete(key);
        pb.items.splice(at, 1, ...keep);
        for (const x of keep) if (x.t !== 'c') x.parent = pb;
        return;
      }
      dropBr(lv, f, j);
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
  function pasteBranch(path, k, grp) {
    if (!TR.clip) return;
    treeEdit(path, b => {
      const lv = M.forksOf(b), f = lv[k];
      if (!f) return false;
      const at = grp == null ? f.blocks.length : groupEnd(f, grp), q = { items: [], node: f };
      setItems(q, M.fromText(TR.clip).items);
      addBr(lv, f, at, q, { g: grp || 0, from: f.blocks[at - 1] || f.blocks[at] || null });
    });
    redrawNode(path);
  }
  // A branch's description, on its line: as typed, or (on hover) + Note to add one. Click to type it; clear it to
  // take it off.
  const DESC_BAD = /[⟪⟫¦⦃⦄⦗⦘⦅⦆⟦⟧]/g;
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
  // The lines: from each math to its split's chances, then on to each branch, in the split's color. Behind each
  // split's own branches (not what branches from them), a light box in its color.
  // Zoomed in or out: from 30% to 200% (the tree's own size; what's on screen is that times the zoom).
  function zoomBar(d) {
    const btn = (t, label, f) => { const b = el('button', { type: 'button', class: 'chip pt-zb', title: label, 'aria-label': label }, t); b.addEventListener('click', f); return b; };
    d._zl = btn('100%', 'Back to 100%', () => setZoom(1));
    d._zl.classList.add('pt-zl');
    return el('div', { class: 'pt-zoom', role: 'group', 'aria-label': 'Zoom' },
      btn('−', 'Zoom out (Ctrl + scroll)', () => setZoom(TR.zoom / 1.25)), d._zl, btn('+', 'Zoom in (Ctrl + scroll)', () => setZoom(TR.zoom * 1.25)));
  }
  // cx, cy: the point on screen that stays put (or the middle).
  function setZoom(z, cx, cy) {
    const d = TR.dlg, st = d._stage, r = st.getBoundingClientRect(), z0 = TR.zoom;
    z = Math.min(2, Math.max(0.3, Math.round(z * 100) / 100));
    if (cx == null) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
    // Measured from the whole math's box (the tree centers itself as it grows, so the page's corner won't do).
    const ref = d._tree.querySelector('.pt-box.root'), a = ref && ref.getBoundingClientRect();
    const ox = a ? (cx - a.left) / z0 : 0, oy = a ? (cy - a.top) / z0 : 0;
    TR.zoom = z;
    d._tree.style.zoom = z;
    if (a) { const b = ref.getBoundingClientRect(); st.scrollLeft += b.left + ox * z - cx; st.scrollTop += b.top + oy * z - cy; }
    d._zl.textContent = Math.round(z * 100) + '%';
    drawLines();
  }
  function drawLines() {
    const d = TR.dlg;
    if (!d || !d.open) return;
    const tree = d._tree, svg = d._svg, o = tree.getBoundingClientRect(), Z = TR.zoom || 1;
    svg.setAttribute('width', tree.scrollWidth); svg.setAttribute('height', tree.scrollHeight);
    // (Where things are on screen, back in the tree's own size.)
    const at = (e, side) => { const r = e.getBoundingClientRect(); return [((side ? r.right : r.left) - o.left) / Z, (r.top + r.height / 2 - o.top) / Z]; };
    let out = '', boxes = '';
    for (const g of tree.querySelectorAll('.pt-fork')) {
      const card = g.parentElement.parentElement._card;
      if (!card || !g.offsetParent) continue;           // folded up
      const own = [...g.querySelectorAll(':scope > .pt-foot2 > *')];
      for (const row of g.querySelectorAll(':scope > .pt-br')) { own.push(row.firstElementChild); const nd = row.querySelector(':scope > .pt-node'); if (nd) own.push(nd._card); }
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const e of own) { if (!e) continue; const r = e.getBoundingClientRect(); if (!r.width && !r.height) continue; bx0 = Math.min(bx0, r.left); by0 = Math.min(by0, r.top); bx1 = Math.max(bx1, r.right); by1 = Math.max(by1, r.bottom); }
      if (bx1 > bx0) boxes += `<rect x="${(bx0 - o.left) / Z - 12}" y="${(by0 - o.top) / Z - 10}" width="${(bx1 - bx0) / Z + 24}" height="${(by1 - by0) / Z + 16}" rx="14" fill="rgba(${g._col},0.06)" stroke="rgba(${g._col},0.22)" stroke-width="1"/>`;
      const [x0, y0] = at(card, true), col = g._col;
      for (const row of g.querySelectorAll(':scope > .pt-br')) {
        const pill = row.firstElementChild, node = row.querySelector(':scope > .pt-node'), kid = node && node._card, desc = row._desc;
        if (!kid) continue;
        const [x1, y1] = at(pill, false), [x2, y2] = at(pill, true), [x3, y3] = at(kid, false);
        out += `<path d="M${x0} ${y0}L${x1} ${y1}M${x2} ${y2}L${x3} ${y3}" stroke="rgb(${col})"/>`;
        // Its description sits on the slanted line, halfway along.
        if (desc) { const rr = row.getBoundingClientRect(); desc.style.left = `${(x0 + x1) / 2 - (rr.left - o.left) / Z}px`; desc.style.top = `${(y0 + y1) / 2 - (rr.top - o.top) / Z}px`; }
      }
    }
    svg.innerHTML = boxes + out;
  }
  function drawGraphPanel() {
    const it = graphNow();
    S.panelRows = null;
    if (!it) { graphBox.replaceChildren(); return; }
    // More than one graph: which one's lines these are.
    const gs = S.cur.items.filter(x => x.k === 'g');
    const which = gs.length > 1 ? el('div', { class: 'qm-gwhich', role: 'group', 'aria-label': 'Which graph' }, ...gs.map((g, k) => {
      const b = el('button', { type: 'button', class: 'chip', 'aria-pressed': String(g === it) }, `Graph ${k + 1}`);
      b.addEventListener('pointerenter', () => { const v = S.views.get(g.id); if (v) v.node.classList.add('hint'); });
      b.addEventListener('pointerleave', () => { const v = S.views.get(g.id); if (v) v.node.classList.remove('hint'); });
      b.addEventListener('click', () => { const v = S.views.get(g.id); if (v) v.node.classList.remove('hint'); select(g); });
      return b;
    })) : null;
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
    graphBox.replaceChildren(el('h3', {}, 'Graph'), ...(which ? [which] : []), seg, ul, el('div', { class: 'qm-gadd' }, add, from), pick);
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

window.RTNQuestions = { mount, clean: cleanQ, version, boardParts, view: verView, pickTree: pinTreeEl, make, check, checkAll, versions: leavesOf, MField,
  _: { fill, pick, serVal, settle, chances, varLetters, sameMath } };

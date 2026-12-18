// Text boxes (the teacher's)
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { shapes } from './shapes.js?v=51';
import { shared } from './shared.js?v=51';
import { $, clamp, el, now, num, r2, store } from './helpers.js?v=51';
import { cam, me, onLayer, page, role } from './board-state.js?v=51';
import { clearSel, rotP } from './selection.js?v=51';
import { closeText, fillOpen, updateTextBar } from './fill-boxes.js?v=51';
import { shapeNear } from './skill-check.js?v=51';

// ---------- text (the teacher's): always Times New Roman, in a size the teacher picks ----------
export const TEXT_FONT = '"Times New Roman", Times, serif';
export const TEXT_SIZES = [12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 56, 64, 72, 96, 128];
shared.textSize = clamp(Math.round(num(store.get('rtn-class-textsize', 28), 28)), 8, 400);
shared.textEdit = null;               // the text being typed: { ta, id (null for new), x, y, fs, color, rot }
shared.measCtx = null;
// A text box (bw, its width) wraps its words at the edge, like a text box anywhere; text without one doesn't.
export const textLines = s => (s.fill ? [String(s.t)] : s.bw ? wrapText(String(s.t), s.fs, s.bw) : String(s.t).split('\n'));
const textMeasure = new Map(), textWraps = new Map();
function wrapText(t, fs, bw) {
  const key = fs + '|' + bw + '|' + t;
  let out = textWraps.get(key);
  if (out) return out;
  if (!shared.measCtx) shared.measCtx = document.createElement('canvas').getContext('2d');
  shared.measCtx.font = `${fs}px ${TEXT_FONT}`;
  const fits = v => shared.measCtx.measureText(v).width <= bw;
  out = [];
  for (const para of t.split('\n')) {
    let line = '';
    for (const tok of para.split(/(\s+)/)) {
      if (!tok) continue;
      if (fits(line + tok) || (!line && /^\s+$/.test(tok))) { line += tok; continue; }
      if (/^\s+$/.test(tok)) { out.push(line); line = ''; continue; }   // spaces at the edge start the next line
      if (line.trim()) out.push(line.replace(/\s+$/, ''));
      line = '';
      // A word longer than the box breaks where it reaches the edge.
      let word = tok;
      while (!fits(word) && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && !fits(word.slice(0, n))) n--;
        out.push(word.slice(0, n));
        word = word.slice(n);
      }
      line = word;
    }
    out.push(line.replace(/\s+$/, ''));
  }
  if (textWraps.size > 300) textWraps.clear();
  textWraps.set(key, out);
  return out;
}
// The width and height of a text shape before it is turned, in board units.
export function textDims(s) {
  if (s.fill) return [s.bw, s.bh];
  const key = s.fs + '|' + (s.bw || '') + '|' + s.t;
  let d = textMeasure.get(key);
  if (d) return d;
  if (!shared.measCtx) shared.measCtx = document.createElement('canvas').getContext('2d');
  shared.measCtx.font = `${s.fs}px ${TEXT_FONT}`;
  let w = 0;
  const L = textLines(s);
  for (const l of L) w = Math.max(w, shared.measCtx.measureText(l).width);
  d = [s.bw ? s.bw : Math.max(w, s.fs * 0.4), L.length * s.fs * 1.2];
  if (textMeasure.size > 500) textMeasure.clear();
  textMeasure.set(key, d);
  return d;
}
export function textCorners(s) {
  const [w, h] = textDims(s);
  return [[0, 0], [w, 0], [w, h], [0, h]].map(([x, y]) => (s.rot ? rotP(s.x + x, s.y + y, s.x, s.y, s.rot) : [s.x + x, s.y + y]));
}
export function textAt(x, y, pad = 0) {
  let hit = null;
  for (const s of shapes.values()) if (s.kind === 'text' && s.pg === page.cur && onLayer(s) && shapeNear(s, x, y, pad)) hit = s;
  return hit;
}
// Start typing at a board point, or into a text already on the board.
// Where in a text a point on the board falls: the place between two letters nearest to it, as an index into s.t.
export function caretAt(s, x, y) {
  if (s.rot) [x, y] = rotP(x, y, s.x, s.y, -s.rot);
  const lx = x - s.x, ly = y - s.y, text = String(s.t);
  if (!shared.measCtx) shared.measCtx = document.createElement('canvas').getContext('2d');
  shared.measCtx.font = `${s.fs}px ${TEXT_FONT}`;
  // Every line as shown, with where it starts in the text.
  const rows = [];
  let at = 0;
  for (const para of text.split('\n')) {
    let pos = 0;
    for (const l of s.bw ? wrapText(para, s.fs, s.bw) : [para]) {
      const i = l ? para.indexOf(l, pos) : pos;
      const start = i < 0 ? pos : i;
      rows.push({ l, start: at + start });
      pos = start + l.length;
    }
    at += para.length + 1;
  }
  if (!rows.length) return 0;
  const r = rows[clamp(Math.floor(ly / (s.fs * 1.2)), 0, rows.length - 1)];
  let best = 0, gap = Infinity;
  for (let k = 0; k <= r.l.length; k++) {
    const d = Math.abs(shared.measCtx.measureText(r.l.slice(0, k)).width - lx);
    if (d < gap) { gap = d; best = k; }
  }
  return Math.min(text.length, r.start + best);
}
// sh: an existing text to type in; caret: where the cursor goes in it (all of it is selected without one);
// word: select the word at the caret (a double click).
export function openText(x, y, sh, bw, caret = null, word = false) {
  if (sh && sh.fill) { fillOpen(sh); return; }
  if (!role.host) return;
  closeText();
  const ta = el('textarea', { class: 'text-edit', spellcheck: 'false', 'aria-label': 'Text', rows: '1' });
  ta.value = sh ? sh.t : '';
  shared.textEdit = { ta, id: sh ? sh.id : null, x: sh ? sh.x : r2(x), y: sh ? sh.y : r2(y), fs: sh ? sh.fs : shared.textSize, color: sh ? sh.color : me.color, rot: sh ? sh.rot || 0 : 0,
    bw: sh ? sh.bw || 0 : r2(bw || 0) };
  ta.classList.toggle('boxed', !!shared.textEdit.bw);
  if (sh) { clearSel(); shared.shSel = sh.id; }
  $('#app').append(ta);
  ta.addEventListener('input', placeText);
  // Opened by a click: the next quick clicks on it count on from that one (as in Word), so a double click picks the
  // word and a triple click the paragraph, even though the first click landed on the board.
  let clicks = caret != null ? { n: word ? 2 : 1, t: now() } : null;
  ta.addEventListener('pointerdown', e => {
    e.stopPropagation();
    if (!clicks || e.button !== 0) return;
    if (now() - clicks.t > 450) { clicks = null; return; }
    clicks.n++; clicks.t = now();
    e.preventDefault();
    const v = ta.value;
    let a = ta.selectionStart, b = ta.selectionEnd;
    if (clicks.n === 2) {
      const w = /[\p{L}\p{N}_'’.-]/u;
      while (a > 0 && w.test(v[a - 1])) a--;
      while (b < v.length && w.test(v[b])) b++;
    } else {
      a = v.lastIndexOf('\n', a - 1) + 1;
      b = v.indexOf('\n', b); if (b < 0) b = v.length;
    }
    ta.setSelectionRange(a, b);
  });
  ta.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); closeText(); }
  });
  ta.addEventListener('blur', () => setTimeout(() => { if (shared.textEdit && shared.textEdit.ta === ta && document.activeElement !== ta && !textBarFocus()) closeText(); }, 0));
  placeText();
  setTimeout(() => {
    ta.focus();
    if (!sh) return;
    if (caret == null) { ta.select(); return; }
    let a = caret, b = caret;
    if (word) {
      const v = ta.value, w = /[\p{L}\p{N}_'’.-]/u;
      while (a > 0 && w.test(v[a - 1])) a--;
      while (b < v.length && w.test(v[b])) b++;
    }
    ta.setSelectionRange(a, b);
  }, 0);
  updateTextBar();
  shared.dirty = true;
}
const textBarFocus = () => !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#text-bar'));
export function placeText() {
  const t = shared.textEdit;
  if (!t) return;
  const z = cam.z, ta = t.ta, px = t.fs * z;
  if (!shared.measCtx) shared.measCtx = document.createElement('canvas').getContext('2d');
  shared.measCtx.font = `${px}px ${TEXT_FONT}`;
  const lines = t.bw ? wrapText(ta.value, t.fs, t.bw) : ta.value.split('\n');
  let w = 0;
  if (t.bw) w = t.bw * z;
  else for (const l of lines) w = Math.max(w, shared.measCtx.measureText(l).width);
  Object.assign(ta.style, {
    left: shared.cvL + (t.x - cam.x) * z + 'px', top: shared.cvT + (t.y - cam.y) * z + 'px', font: `${px}px ${TEXT_FONT}`, color: t.color,
    width: (t.bw ? Math.ceil(w) : Math.ceil(Math.max(px * 1.5, w + px * 0.6))) + 'px', height: Math.ceil(Math.max(1, lines.length) * px * 1.2 + 2) + 'px',
    transform: t.rot ? `rotate(${t.rot}rad)` : '',
  });
}

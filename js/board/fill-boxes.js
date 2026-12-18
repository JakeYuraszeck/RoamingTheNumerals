// Fill-in boxes: the teacher draws a box, and either of you types one line in it
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { openText, placeText, TEXT_FONT, TEXT_SIZES } from './text.js?v=50';
import { shared } from './shared.js?v=50';
import { COLORS } from './settings.js?v=50';
import { $, $$, clamp, el, randCode, store } from './helpers.js?v=50';
import { cam, curLayer, me, onLayer, page, role, tgt } from './board-state.js?v=50';
import { toWorld } from './view.js?v=50';
import { MOUSE } from './pointer.js?v=50';
import { pushUndo } from './pen-path.js?v=50';
import { cleanShape, shapes, shCopy } from './shapes.js?v=50';
import { wireTT } from './times-tables.js?v=50';
import {
  cardDelete, cardMenu, cardMenuHide, cardOpen, cards, cdOpen, lvAt, markRegion, regionTool,
} from './cards.js?v=50';
import { shapeNear, shApply, shNet } from './skill-check.js?v=50';
import { closePops, positionPop, setTool } from './toolbar.js?v=50';
import { toast } from './pages.js?v=50';
import { rm } from './remarkable.js?v=50';
import { save } from './adding-files.js?v=50';
import { send, student } from './student.js?v=50';

// ---------- fill-in boxes: the teacher draws a box, and either of you types one line in it ----------
// The words are as tall as the box (in Times New Roman, like the teacher's text), and get smaller only when they
// would run past its right edge. The student taps it (with the pen too) to type; it goes to the teacher as typed.
export const FILL_K = 0.72, FILL_PAD = 0.18;
export const isFill = s => !!(s && s.kind === 'text' && s.fill);
export function fillFs(s, t = s.t) {
  let fs = s.bh * FILL_K;
  if (t) {
    if (!shared.measCtx) shared.measCtx = document.createElement('canvas').getContext('2d');
    shared.measCtx.font = `${fs}px ${TEXT_FONT}`;
    const w = shared.measCtx.measureText(String(t)).width, room = s.bw - s.bh * FILL_PAD * 2;
    if (w > room && room > 0) fs = Math.max(2, fs * room / w);
  }
  return fs;
}
export function fillAt(x, y) {
  let hit = null;
  for (const s of shapes.values()) if (isFill(s) && s.pg === page.cur && onLayer(s) && shapeNear(s, x, y, 0)) hit = s;
  return hit;
}
export function drawFill(c, s) {
  c.translate(s.x, s.y);
  if (s.rot) c.rotate(s.rot);
  c.beginPath();
  if (c.roundRect) c.roundRect(0, 0, s.bw, s.bh, Math.min(8, s.bh * 0.15)); else c.rect(0, 0, s.bw, s.bh);
  c.fillStyle = 'rgba(255,255,255,.8)'; c.fill();
  c.lineWidth = 1.5 / cam.z; c.strokeStyle = 'rgba(49,59,136,.5)'; c.stroke();
  if ((fillEdit && fillEdit.id === s.id) || !s.t) return;          // being typed into: the box on the screen shows it
  const fs = fillFs(s);
  c.font = `${fs}px ${TEXT_FONT}`; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillStyle = s.color;
  c.fillText(String(s.t), s.bh * FILL_PAD, s.bh / 2 + fs * 0.04);
}
export let fillEdit = null;               // the fill-in box being typed in: { id, inp, t0 (the words before), sentT, timer }
export function fillOpen(s) {
  if (fillEdit && fillEdit.id === s.id) { fillEdit.inp.focus(); return; }
  fillClose();
  if (shared.textEdit) closeText();
  const inp = el('input', { class: 'fill-edit', type: 'text', spellcheck: 'false', autocomplete: 'off', maxlength: '300', 'aria-label': 'Type here' });
  inp.value = String(s.t || '');
  fillEdit = { id: s.id, inp, t0: inp.value, sentT: 0, timer: 0 };
  $('#app').append(inp);
  inp.addEventListener('input', () => { fillType(); placeFill(); });
  inp.addEventListener('pointerdown', e => e.stopPropagation());
  inp.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); fillClose(); }
  });
  inp.addEventListener('blur', () => setTimeout(() => { if (fillEdit && fillEdit.inp === inp && document.activeElement !== inp) fillClose(); }, 0));
  placeFill();
  setTimeout(() => { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }, 0);
  shared.dirty = true;
}
export function placeFill() {
  const f = fillEdit;
  if (!f) return;
  const s = shapes.get(f.id);
  if (!isFill(s) || s.pg !== page.cur) { fillClose(); return; }
  const z = cam.z, fs = fillFs(s, f.inp.value);
  Object.assign(f.inp.style, {
    left: shared.cvL + (s.x - cam.x) * z + 'px', top: shared.cvT + (s.y - cam.y) * z + 'px', width: s.bw * z + 'px', height: s.bh * z + 'px',
    font: `${fs * z}px ${TEXT_FONT}`, color: s.color, padding: `0 ${s.bh * FILL_PAD * z}px`, transform: s.rot ? `rotate(${s.rot}rad)` : '',
  });
}
const fillText = f => f.inp.value.replace(/[\r\n]+/g, ' ').slice(0, 300);
// As it is typed: the teacher's board sends it on to the student; a student's goes to the teacher (a few a second).
function fillType() {
  const f = fillEdit, s = f && shapes.get(f.id);
  if (!s) return;
  s.t = fillText(f);
  clearTimeout(f.timer);
  const go = () => {
    f.sentT = Date.now();
    const s2 = shapes.get(f.id);
    if (!s2) return;
    if (role.host) shNet.put(s2); else if (student.connected) send({ t: 'filltext', id: s2.id, text: s2.t });
  };
  if (Date.now() - f.sentT > 120) go(); else f.timer = setTimeout(go, 120);
}
export function fillClose() {
  const f = fillEdit;
  if (!f) return;
  fillEdit = null;
  clearTimeout(f.timer);
  f.inp.remove();
  const s = shapes.get(f.id);
  if (s) {
    s.t = fillText(f);
    if (role.host) {
      shNet.put(s);
      if (s.t !== f.t0) pushUndo({ type: 'shapes', before: [{ id: s.id, sh: { ...shCopy(s), t: f.t0 } }], after: [{ id: s.id, sh: shCopy(s) }] });
      save();
    } else if (student.connected) send({ t: 'filltext', id: s.id, text: s.t });
  }
  shared.dirty = true;
}
// The teacher's Fill-in box tool: drag out the box (its height sets how big the words are).
export function fboxDone(a) {
  const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), w = Math.abs(a.b[0] - a.a[0]), h = Math.abs(a.b[1] - a.a[1]);
  if (w * cam.z < 16 || h * cam.z < 10) { toast('Drag out the box: how tall it is sets how big the words are.'); return; }
  const s = cleanShape({ kind: 'text', fill: 1, id: 'S' + randCode(8), pg: page.cur, ly: curLayer(), lv: a.lv, x: x0, y: y0, bw: w, bh: h, fs: h * FILL_K, t: '', color: COLORS[0][0], w: 1 });
  if (!s) return;
  shapes.set(s.id, s);
  shNet.put(s);
  pushUndo({ type: 'shapes', before: [{ id: s.id, sh: null }], after: [{ id: s.id, sh: shCopy(s) }] });
  save();
  shared.dirty = true;
}
// A new text box: as wide as was dragged across, or (after a click) as wide as fits on the screen, within reason.
export function tboxDone(a) {
  const k = (a.inp || MOUSE).k, pen = !!(a.inp && a.inp.pen);
  const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), w = Math.abs(a.b[0] - a.a[0]);
  if (w / k >= 16) { openText(x0, y0, null, Math.max(w, shared.textSize * 2)); return; }
  const right = pen && rm.view ? rm.view.x + rm.view.w - 24 * k : toWorld(shared.W - 24, 0)[0];
  openText(a.a[0], a.a[1], null, clamp(right - a.a[0], shared.textSize * 5, shared.textSize * 22));
}
// Done typing: the text goes on the board (or changes, or goes away if it was emptied).
export function closeText() {
  const t = shared.textEdit;
  if (!t) return;
  shared.textEdit = null;
  const text = t.ta.value.replace(/\s+$/, '');
  t.ta.remove();
  if (t.id) {
    const s = shapes.get(t.id);
    // The words or the size changed (a size picked while typing belongs to the text, not only the box).
    if (s && (text !== s.t || t.fs !== s.fs)) {
      const before = shCopy(s);
      if (!text.trim()) { shApply([{ id: s.id, sh: null }]); pushUndo({ type: 'shapes', before: [{ id: s.id, sh: before }], after: [{ id: s.id, sh: null }] }); }
      else { s.t = text; s.fs = t.fs; shNet.put(s); save(); pushUndo({ type: 'shapes', before: [{ id: s.id, sh: before }], after: [{ id: s.id, sh: shCopy(s) }] }); }
    }
  } else if (text.trim()) {
    const s = cleanShape({ kind: 'text', id: 'S' + randCode(8), pg: page.cur, ly: curLayer(), lv: lvAt(t.x + 1, t.y + 1), x: t.x, y: t.y, t: text, fs: t.fs, color: t.color, w: 1, ...(t.bw ? { bw: t.bw } : {}) });
    if (s) {
      shapes.set(s.id, s);
      shNet.put(s);
      pushUndo({ type: 'shapes', before: [{ id: s.id, sh: null }], after: [{ id: s.id, sh: shCopy(s) }] });
      save();
    }
  }
  updateTextBar();
  shared.dirty = true;
}
// The size picker, above the toolbar while the text tool is on, or a text is being typed or is selected.
export function selText() { const s = shared.shSel && shapes.get(shared.shSel); return s && s.kind === 'text' ? s : null; }
export function updateTextBar() {
  const bar = $('#text-bar');
  if (!bar) return;
  const on = role.host && (me.tool === 'text' || !!shared.textEdit || (!!selText() && !selText().fill));
  bar.hidden = !on;
  if (!on) return;
  const s = selText(), v = shared.textEdit ? shared.textEdit.fs : s ? s.fs : shared.textSize;
  const sel = $('#tx-size');
  if (![...sel.options].some(o => +o.value === Math.round(v))) {
    for (const o of [...sel.options]) if (o.dataset.extra) o.remove();
    const o = el('option', { value: String(Math.round(v)), 'data-extra': '1' }, String(Math.round(v)));
    sel.append(o);
  }
  sel.value = String(Math.round(v));
  positionPop(bar);
}
function setTextSize(v) {
  v = clamp(Math.round(v), 6, 600);
  if (shared.textEdit) { shared.textEdit.fs = v; placeText(); shared.textEdit.ta.focus(); }
  else if (selText()) {
    const s = selText(), before = shCopy(s);
    s.fs = v; shNet.put(s); save();
    pushUndo({ type: 'shapes', before: [{ id: s.id, sh: before }], after: [{ id: s.id, sh: shCopy(s) }] });
  }
  if (!selText() || shared.textEdit) { shared.textSize = v; store.set('rtn-class-textsize', v); }
  updateTextBar();
  shared.dirty = true;
}
function stepTextSize(d) {
  const v = shared.textEdit ? shared.textEdit.fs : selText() ? selText().fs : shared.textSize;
  const next = d > 0 ? TEXT_SIZES.find(z => z > v + 0.5) : [...TEXT_SIZES].reverse().find(z => z < v - 0.5);
  setTextSize(next || (d > 0 ? v * 1.25 : v / 1.25));
}
export function buildTextBar() {
  const sel = $('#tx-size');
  for (const z of TEXT_SIZES) sel.append(el('option', { value: String(z) }, String(z)));
  sel.addEventListener('change', () => setTextSize(+sel.value));
  $('#tx-smaller').addEventListener('click', () => stepTextSize(-1));
  $('#tx-bigger').addEventListener('click', () => stepTextSize(1));
  $('#text-bar').addEventListener('pointerdown', e => { e.stopPropagation(); if (e.target.tagName !== 'SELECT') e.preventDefault(); });
  $('#fill-add').addEventListener('click', () => { closePops(); setTool('fill'); toast('Drag out a box for your student to type in: how tall it is sets how big the words are. Tap a box to type in it yourself. With the window tool (W), drag it to move it, or its corner dot to resize it.', 7000); });
  $('#text-add').addEventListener('click', () => { closePops(); setTool('text'); toast('Drag across where the text box goes (or just click), then type: the words wrap at its edge. With the window tool (W), drag it to move it, drag the dot on its right to make it wider or narrower, or click in it to type.', 7000); });
  $('#snip-add').addEventListener('click', () => { closePops(); shared.snipBack = tgt().tool === 'snip' ? shared.snipBack : tgt().tool; setTool('snip'); toast('Drag a box round what you want: it is copied to your clipboard as a picture.', 5000); });
  for (const b of $$('[data-region]')) b.addEventListener('click', () => { shared.regionFree = b.dataset.region === 'free'; store.set('rtn-class-region', shared.regionFree ? 'free' : 'box'); markRegion(); });
  markRegion();
  const how = () => (shared.regionFree ? 'Draw a loop round' : 'Drag a box round');
  $('#cover-add').addEventListener('click', () => { closePops(); regionTool('cover'); toast(`${how()} the writing to hide it from your student. It shows faded to you, with a Reveal button.`, 5000); });
  shared.cardHow = () => toast('Drag a box round part of the board to make a card (on a card, too). Tap a card to open, close or delete it; drag an open card\'s corners for more room.', 6000);
  for (const b of $$('#card-menu button')) b.addEventListener('click', () => {
    const m = cardMenu;
    cardMenuHide();
    const c = m && cards.get(m.id);
    if (!c) return;
    if (b.dataset.k === 'open') cardOpen(c, !cdOpen(c));
    else if (b.dataset.k === 'del') cardDelete(c.id);
  });
  wireTT();
}

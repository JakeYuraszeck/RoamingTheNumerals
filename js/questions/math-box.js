// A math box: typed like the calculator and the graph, drawn on a little canvas
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import './variables.js?v=50';
import { shared } from './shared.js?v=50';
import { dpr, el, INK, M, MAG } from './core.js?v=50';
import { cleanRuns } from './storage.js?v=50';

// ---------- a math box: typed like the calculator and the graph, drawn on a little canvas ----------
// A $ key that just left a math box: the same press can also arrive as typing, which mustn't start another.
// Any other key first, and it's a new $.
shared.dollarAt = 0;
// Copying and pasting: text boxes and math carry their words and math (each math box whole, and how it's worked out).
export const CLIP = 'application/x-rtn-question';
export function readClip(e) {
  try { const j = JSON.parse(e.clipboardData.getData(CLIP) || 'null'); return j && Array.isArray(j.runs) ? { runs: cleanRuns(j.runs) } : null; } catch { return null; }
}
const mathsOf = runs => runs.filter(r => typeof r === 'object').map(r => r.m);
export const sameDollar = () => { const yes = !!shared.dollarAt && performance.now() - shared.dollarAt < 250; shared.dollarAt = 0; return yes; };
document.addEventListener('keydown', e => { if (e.key !== '$') shared.dollarAt = 0; }, true);
// o: { fs, block, minW, ro (only shown), put, hues (the colors of its parts that branch: see js/math/mathedit.js), change(f), open(f), close(f),
//      key(k, f, e) -> true if used, branch(f, part) (given: dragging across some of it makes that part branch, when
//      canBranch() says so, if given),
//      forkClick(f, part) (a click on a part that branches) }
// key gets the editor's leftover keys (Enter, Escape, ↑ ↓, Backspace, Tab), and 'out' ($), 'right' (→ at the end),
// 'left' (← at the start).
export class MField {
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
          if (ed.sel && this.o.branch && (!this.o.canBranch || this.o.canBranch())) {
            this.branchSel();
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
  // What's selected branches (a split, its first branch what was selected).
  branchSel() {
    const ed = this.ed;
    if (!ed || !ed.sel || !this.o.branch) return false;
    const f = ed.branch();
    if (!f) return false;
    this.text = ed.text();
    if (this.o.change) this.o.change(this);
    this.render();
    this.o.branch(this, f);
    return true;
  }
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
    if (e.key === '$') { kind = 'out'; shared.dollarAt = performance.now(); }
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
    if (this.ed) {
      this.ed.draw(c, px, py + a, fs, box);
      const r = this.ed.drawCaret(c, MAG);
      // A long math in a box that scrolls: the cursor kept in view as it's typed.
      if (r && this.o.block) {
        const s = this.el, m = fs * 0.6;
        if (r.x - m < s.scrollLeft) s.scrollLeft = Math.max(0, r.x - m);
        else if (r.x + m > s.scrollLeft + s.clientWidth) s.scrollLeft = r.x + m - s.clientWidth;
      }
    } else box.draw(c, px, py + a);
  }
}

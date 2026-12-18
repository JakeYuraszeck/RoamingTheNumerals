// Tags typed in place (skill checks; strengths, growths and weaknesses)
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './saved-graphs.js?v=51';
import { shared } from './shared.js?v=51';
import { $, el } from './core.js?v=51';
import { allTags, bankTag, classTagCounts, cleanTag, tagKey } from './tags.js?v=51';
import { findTags } from './tags-page.js?v=51';

// ---------- tags typed in place (skill checks; strengths, growths and weaknesses) ----------
// Chips for the tags chosen, and a box to add one: pick from the same list as resources, or type a new one.
shared.suggestN = -1;
function fillSuggest() {
  const list = allTags();
  if (list.length === shared.suggestN) return;
  shared.suggestN = list.length;
  $('#tag-suggest').replaceChildren(...list.map(e => el('option', { value: e.tag })));
}
// o.c: the classroom, so its most-used tags come first in the suggestions, each with how often it's used there.
// It works like search suggestions: ↑ and ↓ put the highlighted tag in the box (keep typing from there),
// Tab takes the top suggestion (or the highlighted one), Enter adds what's in the box, Escape puts back what was typed.
export function tagInput(get, set, o = {}) {
  const box = el('div', { class: 'tag-input' + (o.cls ? ' ' + o.cls : '') });
  const chips = el('span', { class: 'tag-chips' });
  const inp = el('input', { type: 'text', maxlength: '40', placeholder: o.placeholder || 'Add a tag…', 'aria-label': o.label || 'Add a tag', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list' });
  const sug = el('div', { class: 'tag-sug', role: 'listbox' });
  sug.hidden = true;
  let opts = [], hi = -1, typed = '';
  const draw = () => {
    // o.chips: chips of the caller's own (it gets this draw, to call after a change it makes).
    if (o.chips) { chips.replaceChildren(...o.chips(draw)); return; }
    chips.replaceChildren(...get().map(t => {
      const ch = el('span', { class: 'tag-chip' + (o.chip ? ' ' + o.chip : '') + (o.chipCls && o.chipCls(t) ? ' ' + o.chipCls(t) : '') }, t);
      // Out of the Tab order, so Tab goes from box to box (Backspace in an empty box removes the last tag).
      const x = el('button', { type: 'button', 'aria-label': `Remove ${t}`, title: 'Remove', tabindex: '-1' }, '×');
      x.addEventListener('click', () => { set(get().filter(v => tagKey(v) !== tagKey(t))); draw(); });
      ch.append(x);
      return ch;
    }));
  };
  const hideSug = () => { sug.hidden = true; inp.setAttribute('aria-expanded', 'false'); };
  const add = (v = inp.value) => {
    let t = cleanTag(v);
    const known = t && allTags().find(e => tagKey(e.tag) === tagKey(t));
    if (known) t = known.tag;
    inp.value = ''; typed = '';
    hideSug();
    if (!t || get().some(x => tagKey(x) === tagKey(t))) return;
    set(get().concat(t));
    bankTag(t);
    draw();
  };
  const render = () => {
    sug.replaceChildren(...opts.map((e, i) => {
      const b = el('button', { type: 'button', class: 'tag-sug-opt' + (i === hi ? ' hi' : '') + (e.fresh ? ' new' : ''), role: 'option', tabindex: '-1' },
        e.fresh ? `New tag: "${e.tag}"` : e.tag);
      b.setAttribute('aria-selected', String(i === hi));
      if (!e.fresh && o.c) b.append(el('span', { class: 'tag-sug-n', title: `Used ${e.n} time${e.n === 1 ? '' : 's'} in this classroom` }, String(e.n)));
      b.addEventListener('pointerdown', ev => ev.preventDefault());      // keep the typing box focused
      b.addEventListener('click', () => { add(e.tag); inp.focus(); showSug(); });
      return b;
    }));
    sug.hidden = !opts.length || document.activeElement !== inp;
    inp.setAttribute('aria-expanded', String(!sug.hidden));
  };
  // The suggestions for what was typed (not for a tag the arrows put in the box).
  const showSug = () => {
    const q = typed.trim(), n = o.c ? classTagCounts(o.c) : new Map(), have = new Set(get().map(tagKey));
    // Nothing typed: this classroom's tags, most used first. Typed: the matches, most used here first.
    let list = q ? findTags(q) : allTags().filter(e => n.has(tagKey(e.tag)));
    list = list.filter(e => !have.has(tagKey(e.tag))).map((e, i) => ({ tag: e.tag, n: n.get(tagKey(e.tag)) || 0, i }))
      .sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 8);
    opts = list;
    if (q && !have.has(tagKey(q)) && !list.some(e => tagKey(e.tag) === tagKey(q))) opts = opts.concat({ tag: cleanTag(q), fresh: true });
    hi = -1;
    render();
  };
  inp.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!opts.length) return;
      e.preventDefault();
      if (sug.hidden) { showSug(); return; }
      // Through the suggestions and back round to what was typed.
      const n = opts.length + 1;
      hi = ((hi + 1 + (e.key === 'ArrowDown' ? 1 : -1)) % n + n) % n - 1;
      inp.value = hi < 0 ? typed : opts[hi].tag;
      render();
      const len = inp.value.length;
      inp.setSelectionRange(len, len);
    } else if (e.key === 'Tab' && !e.shiftKey && inp.value.trim() && opts.length) {
      // Tab takes the best match (or the one picked with the arrows), then goes on to the next box.
      inp.value = opts[hi >= 0 ? hi : 0].tag;
      add();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      add();
      showSug();
    } else if (e.key === ',') { e.preventDefault(); add(); showSug(); }
    else if (e.key === 'Escape' && !sug.hidden) {
      e.preventDefault(); e.stopPropagation();
      if (hi >= 0) { inp.value = typed; hi = -1; render(); } else hideSug();
    }
    else if (e.key === 'Backspace' && !inp.value && get().length && !o.keepOnBackspace) { set(get().slice(0, -1)); draw(); }
  });
  inp.addEventListener('input', () => { typed = inp.value; showSug(); });
  inp.addEventListener('focus', () => { typed = inp.value; showSug(); });
  inp.addEventListener('blur', () => { hideSug(); if (inp.value.trim()) add(); });
  const wrap = el('span', { class: 'tag-in-wrap' });
  wrap.append(inp, sug);
  box.append(chips, wrap);
  draw();
  return box;
}

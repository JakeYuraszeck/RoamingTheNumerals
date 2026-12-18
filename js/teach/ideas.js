// RTNC ideas
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './traits.js?v=50';
import { $, $$, B, dateText, el, toast } from './core.js?v=50';
import { MAIN, saveSoon } from './classrooms.js?v=50';

// ---------- RTNC ideas ----------
// Quick notes about the classroom itself, jotted anywhere; they all show on Home.
export function addIdea(text) {
  MAIN.ideas.push({ id: B.randCode(6), text, added: Date.now() });
  saveSoon(MAIN);
  refreshIdeas();
}
// Every idea in a plain text file, oldest first, numbered and dated: easy to read or paste anywhere.
export function exportIdeas() {
  const list = [...MAIN.ideas].sort((a, b) => a.added - b.added);
  if (!list.length) return;
  const lines = [`RTNC ideas (${list.length}), exported ${dateText(Date.now())}`, ''];
  list.forEach((i, n) => {
    const body = String(i.text).replace(/\r\n?/g, '\n').split('\n');
    lines.push(`${n + 1}. ${body[0]}`, ...body.slice(1).map(l => `   ${l}`), `   (added ${dateText(i.added)})`, '');
  });
  const d = new Date(), pad = v => String(v).padStart(2, '0');
  const link = el('a', { href: URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })),
    download: `RTNC ideas ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.txt` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  toast(`Saved ${list.length} idea${list.length > 1 ? 's' : ''} to a text file in your downloads.`, 2600);
}
export function refreshIdeas() {
  for (const ul of $$('.idea-list')) renderIdeas(ul);
  const none = $('#home-ideas-none');
  if (none) none.hidden = MAIN.ideas.length > 0;
  if ($('#ideas-more')) $('#ideas-more').hidden = !MAIN.ideas.length;
}
function renderIdeas(ul) {
  ul.replaceChildren(...[...MAIN.ideas].sort((a, b) => b.added - a.added).map(i => {
    const li = el('li', { class: 'idea' });
    const span = el('span', { class: 'idea-text' }, i.text);
    const ed = el('button', { type: 'button', class: 'x small-x edit-x', 'aria-label': `Edit "${i.text}"`, title: 'Edit' }, '✎');
    ed.addEventListener('click', () => editText(span, i.text, t => { i.text = t; saveSoon(MAIN); refreshIdeas(); }, 500));
    const x = el('button', { type: 'button', class: 'x small-x', 'aria-label': `Remove "${i.text}"`, title: 'Remove' }, '×');
    x.addEventListener('click', () => { MAIN.ideas = MAIN.ideas.filter(o => o !== i); saveSoon(MAIN); refreshIdeas(); });
    li.append(span, el('span', { class: 'muted idea-when' }, dateText(i.added)), ed, x);
    return li;
  }));
}
// A line of text turned into a box to change it: Enter (or clicking away) keeps it, Escape puts it back.
export function editText(span, text, done, max = 200) {
  const inp = el('input', { class: 'edit-text', maxlength: String(max), 'aria-label': 'Edit' });
  inp.value = text;
  span.replaceWith(inp);
  inp.focus();
  inp.select();
  let over = false;
  const finish = keep => {
    if (over) return;
    over = true;
    const t = inp.value.trim();
    if (keep && t && t !== text) done(t); else inp.replaceWith(span);
  };
  inp.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
}
// Tab in the notes indents (Shift+Tab takes it back) instead of leaving the box.
export function tabbable(ta) {
  ta.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (!e.shiftKey) {
      if (!document.execCommand('insertText', false, '\t')) { ta.setRangeText('\t', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
      return;
    }
    const s = ta.selectionStart, en = ta.selectionEnd, ls = ta.value.lastIndexOf('\n', s - 1) + 1;
    if (ta.value[ls] !== '\t') return;
    ta.setSelectionRange(ls, ls + 1);
    if (!document.execCommand('delete')) { ta.setRangeText('', ls, ls + 1); ta.dispatchEvent(new Event('input', { bubbles: true })); }
    ta.setSelectionRange(Math.max(ls, s - 1), Math.max(ls, en - 1));
  });
}

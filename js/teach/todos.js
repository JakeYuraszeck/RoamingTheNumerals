// To-dos, and every to-do on Home
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { classrooms, MAIN, nameOf, renderList, saveSoon, showClassroom } from './classrooms.js?v=50';
import { shared } from './shared.js?v=50';
import { $, ask, askText, B, el, toast } from './core.js?v=50';
import { data, readJson, writeJson } from './folder.js?v=50';
import { renderHome } from './subpages.js?v=50';
import { tagInput } from './tag-input.js?v=50';
import { editText } from './ideas.js?v=50';
import { renderUntagged } from './skills-panel.js?v=50';
import { renderTagsPage } from './tags-page.js?v=50';
import { renderStations } from './resources.js?v=50';
import { renderRecent } from './canvas-resources.js?v=50';
import { setUrl } from './old-classrooms.js?v=50';

// ---------- to-dos ----------
// One order for every to-do, kept in todo-order.json. A to-do not placed yet goes after the others, oldest first,
// so new ones land at the bottom of every list.
let order = [];
const todoKey = (c, a) => `${c.code}/${a.id}`;
export async function loadOrder() {
  const o = await readJson(data, 'todo-order.json', []);
  order = Array.isArray(o) ? o.filter(k => typeof k === 'string') : [];
}
function sortTodos(items) {
  const pos = new Map(order.map((k, i) => [k, i]));
  return items.sort((x, y) => {
    const px = pos.get(todoKey(x.c, x.a)), py = pos.get(todoKey(y.c, y.a));
    if (px != null && py != null) return px - py;
    if (px != null) return -1;
    if (py != null) return 1;
    return (x.a.added || 0) - (y.a.added || 0);
  });
}
export const allTodos = () => [...classrooms.values(), MAIN].flatMap(c => c.actions.map(a => ({ c, a })));
// A list was rearranged: its to-dos take each other's places in the one order, everything else stays put.
async function saveOrder(keys) {
  const moved = new Set(keys);
  let i = 0;
  order = sortTodos(allTodos()).map(({ c, a }) => todoKey(c, a)).map(k => (moved.has(k) ? keys[i++] : k));
  refreshTodos();
  try { await writeJson(data, 'todo-order.json', order); } catch { toast('Could not save the new order.', 4000); }
}
export function addTodo(c, text) {
  c.actions.push({ id: B.randCode(6), text, done: false, added: Date.now() });
  refreshTodos();
  saveSoon(c);
}
// Every list of to-dos showing right now, redrawn after any change.
export function refreshTodos() {
  if (!$('#home').hidden) renderHome();
  if (shared.current && !$('#class-view').hidden) renderTodoList($('#cv-actions'), shared.current.actions.map(a => ({ c: shared.current, a })), false);
  if (shared.boardClass && $('#np-actions')) renderTodoList($('#np-actions'), shared.boardClass.actions.map(a => ({ c: shared.boardClass, a })), false);
}
// Open to-dos first, in order, each with a handle to drag; finished ones after them.
export function renderTodoList(ul, items, withClass) {
  ul.replaceChildren();
  const sorted = sortTodos(items);
  for (const t of [...sorted.filter(t => !t.a.done), ...sorted.filter(t => t.a.done)]) ul.append(todoRow(t, withClass));
}
function todoRow({ c, a }, withClass) {
  const li = el('li', { class: a.done ? 'done' : '' });
  if (!a.done) {
    li.dataset.key = todoKey(c, a);
    li.append(el('button', { type: 'button', class: 'drag', title: 'Drag to move (or use the arrow keys)', 'aria-label': `Move "${a.text}" up or down with the arrow keys` }, '⠿'));
  } else li.append(el('span', { class: 'drag-space' }));
  const lab = el('label');
  const box = el('input', { type: 'checkbox' });
  box.checked = !!a.done;
  box.addEventListener('change', () => { a.done = box.checked; if (a.done) a.finished = Date.now(); refreshTodos(); saveSoon(c); });
  const text = el('span', {}, a.text);
  lab.append(box, text);
  li.append(lab);
  if (withClass && c.main) li.append(el('span', { class: 'todo-class todo-main', title: 'Not part of a classroom' }, 'Main'));
  else if (withClass) {
    const go = el('button', { type: 'button', class: 'todo-class', title: 'Open this classroom' }, nameOf(c));
    go.addEventListener('click', () => showClassroom(c.code));
    li.append(go);
  }
  const ed = el('button', { type: 'button', class: 'x small-x edit-x', 'aria-label': `Edit "${a.text}"`, title: 'Edit' }, '✎');
  ed.addEventListener('click', () => editText(text, a.text, t => { a.text = t; saveSoon(c); refreshTodos(); }));
  li.append(ed);
  const x = el('button', { type: 'button', class: 'x small-x', 'aria-label': `Remove "${a.text}"`, title: 'Remove' }, '×');
  x.addEventListener('click', () => { c.actions = c.actions.filter(o => o !== a); refreshTodos(); saveSoon(c); });
  li.append(x);
  return li;
}
// Drag a to-do by its handle, or press the arrow keys on the handle.
export function sortable(ul) {
  const keys = () => [...ul.children].map(li => li.dataset.key).filter(Boolean);
  ul.addEventListener('pointerdown', e => {
    const h = e.target.closest('.drag');
    if (!h || e.button > 0) return;
    e.preventDefault();
    const li = h.closest('li'), before = keys().join();
    h.setPointerCapture(e.pointerId);
    li.classList.add('dragging');
    const move = ev => {
      const others = [...ul.children].filter(x => x !== li && x.dataset.key);
      const below = others.find(x => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
      if (below) { if (li.nextElementSibling !== below) ul.insertBefore(li, below); } else if (others.length) others[others.length - 1].after(li);
    };
    const up = () => {
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', up);
      h.removeEventListener('pointercancel', up);
      li.classList.remove('dragging');
      if (keys().join() !== before) saveOrder(keys());
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  });
  ul.addEventListener('keydown', e => {
    const h = e.target.closest('.drag');
    if (!h || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const li = h.closest('li'), key = li.dataset.key;
    const sib = e.key === 'ArrowUp' ? li.previousElementSibling : li.nextElementSibling;
    if (!sib || !sib.dataset.key) return;
    if (e.key === 'ArrowUp') sib.before(li); else sib.after(li);
    saveOrder(keys()).then(() => { const again = [...ul.children].find(x => x.dataset.key === key); if (again) again.querySelector('.drag').focus(); });
  });
}

// ---------- home: every to-do ----------
export function showHome() {
  shared.current = null;
  setUrl({});
  $('#class-view').hidden = true;
  $('#canvas-view').hidden = $('#hw-view').hidden = true;
  $('#settings-view').hidden = true;
  $('#res-view').hidden = $('#tags-view').hidden = $('#class-none').hidden = $('#lessons-view').hidden = $('#insights-view').hidden = true;
  $('#home').hidden = false;
  refreshTodos();
  renderList();
  renderRecent();
  renderUntagged();
}
// Resources and Tags: pages of their own, from the rail.
export function showPage(id, url) {
  shared.current = null;
  setUrl(url);
  for (const v of ['home', 'settings-view', 'class-view', 'canvas-view', 'hw-view', 'res-view', 'tags-view', 'class-none', 'lessons-view', 'insights-view']) $('#' + v).hidden = v !== id;
  $('#detail').scrollTop = 0;
  renderList();
}
export function showResources() { showPage('res-view', { resources: '' }); renderStations(); renderQuestions(); }
// Resources › Make a question (js/questions), set up the first time the page shows.
let qmaker = null;
function renderQuestions() {
  if (qmaker) { qmaker.refresh(); return; }
  if (!window.RTNQuestions || !data) return;
  qmaker = window.RTNQuestions.mount($('#qm'), { load: () => readJson(data, 'questions.json', null), save: o => writeJson(data, 'questions.json', o),
    ask, askText, toast, count: $('#qm-n'), tags: (get, set) => tagInput(get, set, { label: 'Add a tag to this question' }) });
}
export function showTags() { showPage('tags-view', { tags: '' }); shared.tagsCounted = false; renderTagsPage(); }

// Pages of their own: a classroom's Homework page, and Settings
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { allTodos, renderTodoList, showPage } from './todos.js?v=51';
import { shared } from './shared.js?v=51';
import { $, ask, askText, el, toast } from './core.js?v=51';
import { data, dirIn, myName, readJson, writeJson } from './folder.js?v=51';
import { classDir, classrooms, nameOf, renderList, showClassroom } from './classrooms.js?v=51';
import { renderSettings } from './classroom-settings.js?v=51';
import { refreshIdeas } from './ideas.js?v=51';
import { setUrl } from './old-classrooms.js?v=51';

// ---------- a classroom's Homework page (js/homework/teacher.js): its own page, apart from the classroom's ----------
export function showHomework(code) {
  const c = classrooms.get(code);
  if (!c || !shared.hwT) return;
  shared.current = c;
  setUrl({ c: code, homework: '' });
  for (const v of ['home', 'settings-view', 'class-view', 'canvas-view', 'res-view', 'tags-view', 'class-none', 'lessons-view', 'insights-view']) $('#' + v).hidden = true;
  $('#hw-view').hidden = false;
  $('#detail').scrollTop = 0;
  renderList();
  shared.hwT.show(code, $('#hw-body'));
}
// The students' questions not answered yet: on the classroom's Homework button, and beside it in the list.
export function hwWaiting(code) { return shared.hwT ? shared.hwT.badge(code) : 0; }
export function hwBadge() {
  const b = $('#cv-hw-n');
  if (!b) return;
  const n = shared.current ? hwWaiting(shared.current.code) : 0;
  b.hidden = !n;
  b.textContent = n ? `${n} question${n === 1 ? '' : 's'}` : '';
}
export function mountHomework() {
  if (shared.hwT || !window.RTNHomeworkTeach) return;
  shared.hwT = window.RTNHomeworkTeach.mount({
    classrooms, nameOf, myName, ask, askText, toast, readJson, writeJson,
    hwDir: async (code, create) => dirIn(await classDir(code), 'homework', create),
    questions: async () => {
      const Q = window.RTNQuestions, j = Q ? await readJson(data, 'questions.json', null) : null;
      return (j && Array.isArray(j.questions) ? j.questions : []).map(Q.clean).filter(Boolean);
    },
    open: showHomework,
    badges: () => { renderList(); hwBadge(); },
  });
}
// Classrooms, from the rail: the first classroom in the list (the one used most lately).
export function showClassrooms() {
  const first = [...classrooms.values()].filter(c => !c.archived).sort((a, b) => b.updated - a.updated)[0];
  if (first) showClassroom(first.code);
  else showPage('class-none', { classes: '' });
}
// ---------- settings: their own page, from the gear on Home ----------
export function showSettings() {
  shared.current = null;
  setUrl({ settings: '' });
  $('#class-view').hidden = true;
  $('#canvas-view').hidden = $('#hw-view').hidden = true;
  $('#home').hidden = true;
  $('#res-view').hidden = $('#tags-view').hidden = $('#class-none').hidden = $('#lessons-view').hidden = $('#insights-view').hidden = true;
  $('#settings-view').hidden = false;
  renderList();
  renderSettings();
  $('#detail').scrollTop = 0;
}
export function renderHome() {
  const showDone = $('#home-done').checked;
  const items = allTodos().filter(t => !t.c.archived && (showDone || !t.a.done));
  renderTodoList($('#home-actions'), items, true);
  const none = $('#home-none');
  none.hidden = items.length > 0;
  none.textContent = 'Nothing to do.';
  const sel = $('#home-add-class'), was = sel.value;
  sel.replaceChildren(el('option', { value: 'main' }, 'Main'), ...[...classrooms.values()].filter(c => !c.archived).sort((a, b) => b.updated - a.updated)
    .map(c => el('option', { value: c.code }, nameOf(c))));
  if (was && classrooms.has(was)) sel.value = was;
  refreshIdeas();
}

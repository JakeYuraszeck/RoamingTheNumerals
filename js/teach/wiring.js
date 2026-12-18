// Wiring: the page's buttons and what they do
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { deleteOld, ignoreOld, importOld } from './old-classrooms.js?v=50';
import { shared } from './shared.js?v=50';
import { $, $$, ask, el, toast } from './core.js?v=50';
import { cleanName, dirPath, myName, pickFolder, setName, writeJson } from './folder.js?v=50';
import {
  classrooms, MAIN, nameOf, newClassroom, PRAISE, renderList, saveClass, saveSoon, showClassroom,
} from './classrooms.js?v=50';
import { addTodo, showHome, showResources, showTags, sortable } from './todos.js?v=50';
import { renderHome, showClassrooms, showHomework, showSettings } from './subpages.js?v=50';
import { canvasDir, newCanvas, openCanvas, renderCanvasSkills, shownCanvas } from './canvases.js?v=50';
import {
  buildCanvasSettings, makeBridge, openClassSettings, renderSettings, setPraise, wireClassSettings,
} from './classroom-settings.js?v=50';
import { drawTagWindow } from './traits.js?v=50';
import { addIdea, exportIdeas, refreshIdeas, tabbable } from './ideas.js?v=50';
import { noTags, saveSkills, skillSets, skillsOf } from './skill-checks.js?v=50';
import { removeDir, renderSkills, renderUntagged } from './skills-panel.js?v=50';
import { classLib, classLibs, R } from './libraries.js?v=50';
import { allTags, bankTag, cleanTag, tagKey } from './tags.js?v=50';
import { homeFolder, renderTagsPage, tgFolder, wirePreview, wireTagsPage } from './tags-page.js?v=50';
import { addFiles, chooseFiles, newFolder, renderResources, wireFileDrop } from './library-view.js?v=50';
import { renderCanvasFiles, renderClassFiles, wireStations } from './resources.js?v=50';
import { newLesson, showLessons, wireLessonViewer } from './lessons.js?v=50';
import { showInsights, wireInsights } from './insights.js?v=50';
import { wireClassDrops, wireMenus } from './canvas-resources.js?v=50';

// ---------- wiring ----------
$('#new-class').addEventListener('click', newClassroom);
$('#set-open').addEventListener('click', showSettings);
// The round button under the gear: your name, and the folder.
function meOpen(on) {
  $('#me-pop').hidden = !on;
  $('#rail-me').setAttribute('aria-expanded', String(on));
  if (on) { $('#me-name').value = myName(); $('#me-name').focus(); $('#me-name').select(); }
}
$('#rail-me').addEventListener('click', () => meOpen($('#me-pop').hidden));
$('#me-form').addEventListener('submit', async e => {
  e.preventDefault();
  const n = cleanName($('#me-name').value);
  if (!n) { $('#me-name').focus(); return; }
  await setName(n);
  meOpen(false);
  toast(`Saved. Hello, ${n}!`, 2200);
});
$('#me-folder-btn').addEventListener('click', () => { meOpen(false); pickFolder(true); });
document.addEventListener('pointerdown', e => { if (!$('#me-pop').hidden && !e.target.closest('#me-pop, #rail-me')) meOpen(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#me-pop').hidden) meOpen(false); });
$('#rail-lessons').addEventListener('click', showLessons);
$('#rail-insights').addEventListener('click', showInsights);
$('#lesson-new').addEventListener('click', () => newLesson().catch(() => toast('Could not make a lesson whiteboard.', 5000)));
wireLessonViewer();
wireInsights();
$('#rail-class').addEventListener('click', () => { if (!shared.current) showClassrooms(); else if ((shownCanvas && !$('#canvas-view').hidden) || !$('#hw-view').hidden) showClassroom(shared.current.code); });
$('#cv-hw').addEventListener('click', () => { if (shared.current) showHomework(shared.current.code); });
$('#hw-back').addEventListener('click', () => { if (shared.current) showClassroom(shared.current.code); });
// The rail: Home, or a part of Home (Resources, Tags, RTNC ideas) scrolled into view.
for (const b of $$('#rail [data-go]')) b.addEventListener('click', () => {
  if (b.dataset.go === 'Resources') { showResources(); return; }
  if (b.dataset.go === 'Tags') { showTags(); return; }
  if (!$('#home').hidden && b.dataset.go === 'home') { $('#detail').scrollTo({ top: 0, behavior: 'smooth' }); return; }
  if ($('#home').hidden) showHome();
  const sec = b.dataset.go === 'home' ? null : $(`#home [aria-label="${b.dataset.go}"]`);
  requestAnimationFrame(() => sec ? sec.scrollIntoView({ behavior: 'smooth', block: 'start' }) : $('#detail').scrollTo({ top: 0 }));
});
buildCanvasSettings();
wireClassDrops();
// Light, dark, or whatever the computer is set to. Kept in this browser; the head of the page puts it on before drawing.
const darkQ = matchMedia('(prefers-color-scheme: dark)');
const themePick = () => { try { return localStorage.getItem('rtn-theme') || 'light'; } catch { return 'light'; } };
function applyTheme() {
  const t = themePick(), dark = t === 'dark' || (t === 'auto' && darkQ.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  for (const b of $$('[data-theme-pick]')) b.setAttribute('aria-pressed', String(b.dataset.themePick === t));
  dispatchEvent(new Event('rtn-theme'));       // the board redraws its paper
}
for (const b of $$('[data-theme-pick]')) b.addEventListener('click', () => { localStorage.setItem('rtn-theme', b.dataset.themePick); applyTheme(); });
darkQ.addEventListener('change', applyTheme);
applyTheme();
$('#set-back').addEventListener('click', showHome);
$('#home-done').addEventListener('change', renderHome);
$('#home-add').addEventListener('submit', e => {
  e.preventDefault();
  const v = $('#home-add-class').value, t = $('#home-add-text').value.trim(), c = v === 'main' ? MAIN : classrooms.get(v);
  if (!t || !c) return;
  $('#home-add-text').value = '';
  addTodo(c, t);
});
sortable($('#home-actions'));
sortable($('#cv-actions'));
$('#search').addEventListener('input', renderList);
$('#show-archived').addEventListener('change', renderList);
$('#store-change').addEventListener('click', async () => {
  if (await ask('Use a different folder? Your classrooms stay in the current folder: copy its "Classroom Data" folder into the new one if you want them there too.')) pickFolder();
});
$('#import-btn').addEventListener('click', importOld);
$('#import-ignore').addEventListener('click', ignoreOld);
$('#import-delete').addEventListener('click', deleteOld);
$('#res-new-folder').addEventListener('click', () => newFolder(R, null));
$('#res-add').addEventListener('click', () => chooseFiles(f => addFiles(R, f)));
$('#res-q').addEventListener('input', () => renderResources());
wireTagsPage();
wireMenus();
wireStations();
$('#tg-add').addEventListener('submit', e => {
  e.preventDefault();
  const t = cleanTag($('#tg-add-text').value);
  if (!t) return;
  $('#tg-add-text').value = '';
  const had = allTags().find(o => tagKey(o.tag) === tagKey(t));
  if (had) { toast(`"${had.tag}" is already a tag, in ${had.group}.`, 3000); return; }
  bankTag(t);
  if (tgFolder !== homeFolder(tagKey(t))) { MAIN.tags.where[tagKey(t)] = tgFolder; saveSoon(MAIN); }
  renderTagsPage();
});
$('#ideas-export').addEventListener('click', exportIdeas);
// Settings › Background log (js/shared/debug-log.js).
if (window.RTNLog) {
  $('#set-log-on').checked = !RTNLog.off();
  $('#set-log-on').addEventListener('change', e => { RTNLog.add('log', e.target.checked ? 'Log switched on' : 'Log switched off'); RTNLog.setOff(!e.target.checked); });
  $('#set-log-save').addEventListener('click', async () => {
    const d = new Date(), pad = v => String(v).padStart(2, '0');
    const link = el('a', { href: URL.createObjectURL(new Blob([await RTNLog.text()], { type: 'text/plain;charset=utf-8' })),
      download: `RTNC log ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}.txt` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  });
  $('#set-log-clear').addEventListener('click', async () => {
    if (!await ask('Clear the whole log?')) return;
    await RTNLog.clear();
    toast('The log is cleared.');
  });
} else for (const id of ['#set-log-on', '#set-log-save', '#set-log-clear']) $(id).disabled = true;
$('#set-praise').addEventListener('change', e => setPraise(e.target.checked));
$('#set-phrase-add').addEventListener('submit', e => {
  e.preventDefault();
  const inp = $('#set-phrase-text'), t = inp.value.replace(/\s+/g, ' ').trim().slice(0, 40);
  inp.value = '';
  if (!t || MAIN.settings.phrases.includes(t)) return;
  MAIN.settings.phrases.push(t);
  saveSoon(MAIN);
  renderSettings();
});
$('#set-phrase-reset').addEventListener('click', () => {
  for (const p of PRAISE) if (!MAIN.settings.phrases.includes(p)) MAIN.settings.phrases.push(p);
  saveSoon(MAIN);
  renderSettings();
});
$('#set-rm-save').addEventListener('click', makeBridge);
$('#ideas-clear').addEventListener('click', async () => {
  const n = MAIN.ideas.length;
  if (!n || !await ask(`Are you sure? This deletes all ${n} RTNC idea${n > 1 ? 's' : ''} for good. (Export them as text first if you want a copy.)`)) return;
  MAIN.ideas = [];
  saveSoon(MAIN);
  refreshIdeas();
  toast('Cleared your RTNC ideas.', 2200);
});
$('#home-idea').addEventListener('submit', e => {
  e.preventDefault();
  const t = $('#home-idea-text').value.trim();
  if (!t) return;
  $('#home-idea-text').value = '';
  addIdea(t);
});
$('#str-new-folder').addEventListener('click', () => newFolder(R, null));
$('#cv-files-add').addEventListener('click', () => { const c = shared.current; chooseFiles(async f => addFiles(await classLib(c), f)); });
$('#cv-files-q').addEventListener('input', () => renderClassFiles());
$('#cv-files-folder').addEventListener('click', async () => { const c = shared.current; newFolder(await classLib(c), null); });
$('#cv-res-folder').addEventListener('click', () => newFolder(R, null));
$('#cz-files-add').addEventListener('click', () => { const c = shared.current, id = shownCanvas.id; chooseFiles(async f => addFiles(await classLib(c), f, null, id)); });
$('#cz-files-q').addEventListener('input', () => renderCanvasFiles(shownCanvas.id));
$('#sk-dlg-close').addEventListener('click', () => $('#sk-dlg').close());
// Submit: done with this problem. A tag still being typed is kept first (leaving its box adds it).
$('#sk-dlg-submit').addEventListener('click', () => {
  if (document.activeElement && $('#sk-dlg').contains(document.activeElement)) document.activeElement.blur();
  if (shared.skOpen) shared.skOpen.submitted = true;
  $('#sk-dlg').close();
});
$('#sk-dlg').addEventListener('close', async () => {
  if ($('#sk-dlg').open) return;
  const o = shared.skOpen;
  shared.skOpen = null;
  $('#sk-dlg-body').replaceChildren();
  // A problem from Skills to tag stays there, tags and all, until it's submitted (or has no tags again).
  if (o && o.listed) {
    const S = await skillsOf(o.c), wait = !o.submitted && !noTags(o.k);
    if (S.checks.includes(o.k) && !!o.k.toTag !== wait) {
      if (wait) o.k.toTag = true; else delete o.k.toTag;
      shared.dirtySk = true;
      await saveSkills(o.c);
    }
  }
  if (!shared.dirtySk) return;
  // Under the tag window: it shows the change now, and the page under both once it closes too.
  if ($('#tag-dlg').open) { drawTagWindow(); return; }
  skRedrawPage();
});
// After the skill checks were changed in a window: the page under it (Home, a classroom or a canvas).
function skRedrawPage() {
  if (!shared.dirtySk) return;
  if (!$('#home').hidden) { shared.dirtySk = false; renderUntagged(); return; }
  if (!shared.current) return;
  shared.dirtySk = false;
  if (!$('#class-view').hidden) renderSkills();
  if (!$('#canvas-view').hidden && shownCanvas) renderCanvasSkills(shownCanvas.id);
}
$('#big-pic').addEventListener('click', () => $('#big-pic').close());
$('#tag-dlg-close').addEventListener('click', () => $('#tag-dlg').close());
$('#tag-dlg').addEventListener('close', () => {
  if ($('#tag-dlg').open) return;
  // A tag still being typed is kept (leaving its box adds it) before the window empties.
  if (document.activeElement && $('#tag-dlg').contains(document.activeElement)) document.activeElement.blur();
  shared.tagWin = null;
  $('#tag-dlg-body').replaceChildren();
  if (!$('#sk-dlg').open) skRedrawPage();
});
for (const d of [$('#sk-dlg'), $('#tag-dlg')]) d.addEventListener('click', e => { if (e.target === d) d.close(); });
tabbable($('#cv-notes'));
wirePreview();
wireFileDrop();
$('#cv-name').addEventListener('input', e => { shared.current.name = e.target.value.trim(); saveSoon(); });
$('#cv-sub').addEventListener('input', e => { shared.current.sub = e.target.value.replace(/\s+/g, ' ').trim().slice(0, 80); saveSoon(); });
$('#cv-gear').addEventListener('click', () => openClassSettings(shared.current));
wireClassSettings();
$('#cv-notes').addEventListener('input', e => { shared.current.notes = e.target.value; saveSoon(); });
$('#cv-copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('#cv-link').value); } catch { $('#cv-link').select(); document.execCommand('copy'); }
  toast('Student link copied.');
});
$('#cv-link').addEventListener('focus', e => e.target.select());
$('#cv-add').addEventListener('submit', e => {
  e.preventDefault();
  const t = $('#cv-add-text').value.trim();
  if (!t) return;
  $('#cv-add-text').value = '';
  addTodo(shared.current, t);
});
$('#cv-new').addEventListener('click', async () => { const id = await newCanvas(shared.current.code); openCanvas(shared.current.code, id); });
$('#cv-archive').addEventListener('click', async () => {
  shared.current.archived = !shared.current.archived;
  await saveClass(shared.current, false);
  toast(shared.current.archived ? 'Archived. Tick "Show archived" to see it again.' : 'Back from the archive.');
  if (shared.current.archived && !$('#show-archived').checked) {
    showHome();
  } else await showClassroom(shared.current.code);
  renderList();
});
$('#cv-delete').addEventListener('click', async () => {
  const c = shared.current;
  if (!await ask(`Delete "${nameOf(c)}" from your folder for good? Its notes, to-dos, whiteboards, pictures and PDFs are all removed, and its student link stops working. This cannot be undone.`)) return;
  await removeDir(await dirPath('classrooms'), c.code);
  classrooms.delete(c.code);
  classLibs.delete(c.code);
  skillSets.delete(c.code);
  shared.current = null;
  showHome();
  toast('Deleted.');
});
$('#cz-back').addEventListener('click', () => showClassroom(shared.current.code));
let canvasNameT;
$('#cz-name').addEventListener('change', async e => {
  const z = shownCanvas;
  z.info.name = e.target.value.trim() || z.id;
  if (classLibs.has(shared.current.code)) classLibs.get(shared.current.code).names.set(z.id, z.info.name);
  clearTimeout(canvasNameT);
  await writeJson(await canvasDir(shared.current.code, z.id), 'info.json', z.info);
  toast('Renamed.', 1500);
});
$('#cz-delete').addEventListener('click', async () => {
  const z = shownCanvas;
  if (!await ask(`Delete the whiteboard "${z.info.name}" for good? Its pages, pictures and PDFs are removed. This cannot be undone.`)) return;
  await removeDir(await dirPath('classrooms', shared.current.code, 'canvases'), z.id);
  if (shared.current.lastCanvas === z.id) { shared.current.lastCanvas = null; await saveClass(shared.current, false); }
  await showClassroom(shared.current.code);
  toast('Whiteboard deleted.');
});

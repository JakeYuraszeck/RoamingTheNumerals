// Lessons: canvases for designing a lesson
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { isClip } from './resources.js?v=51';
import { shared } from './shared.js?v=51';
import { $, ask, askText, B, dateText, el, elWith, toast, whenText } from './core.js?v=51';
import { dirIn, dirPath, listDir, readJson, writeJson } from './folder.js?v=51';
import { classrooms, cutOf, DOTS, MAIN, nameOf } from './classrooms.js?v=51';
import { showPage } from './todos.js?v=51';
import { canvasDir, firstPage, listCanvases, loading } from './canvases.js?v=51';
import { layoutPanels, PANELS, sidePanel } from './board-panels.js?v=51';
import { buildLibrary, wireBoardDrop } from './saved-graphs.js?v=51';
import { traitStats, traitTags } from './traits.js?v=51';
import { bigPic, checkCard, skillsOf } from './skill-checks.js?v=51';
import { loadPictures, saveBoard, saveUpload } from './skills-panel.js?v=51';
import { classLib, partFile, partsOf, R, setPick } from './libraries.js?v=51';
import { openPreview, thumbInto } from './previews.js?v=51';
import { skillRow, skillRows } from './insights.js?v=51';
import { moreMenu, resCanvasDir, urlPool } from './canvas-resources.js?v=51';
import { setUrl } from './old-classrooms.js?v=51';

// ---------- lessons: canvases for designing a lesson ----------
// A lesson canvas is a canvas kept in resources (Classroom Data/resource-canvases/<id>), so it can be dragged into any
// classroom's Canvases. It opens on the same board, with no students: in their place, a Classrooms panel to look at
// any classroom's canvases, files and skills while designing.
export function showLessons() { showPage('lessons-view', { lessons: '' }); renderLessons(); }
const lessonOrder = () => [...R.canvases].sort((a, b) => (b.updated || b.added || 0) - (a.updated || a.added || 0));
function renderLessons() {
  if ($('#lessons-view').hidden) return;
  const keep = urlPool('lessons');
  const list = lessonOrder();
  $('#lesson-list').replaceChildren(...list.map(z => {
    const li = el('li', { class: 'res-cv' });
    const a = el('a', { class: 'canvas-card', href: `teach.html?lesson=${encodeURIComponent(z.id)}&open`, title: `Open ${z.name}` });
    a.addEventListener('click', e => { if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); openLesson(z.id); });
    const th = el('span', { class: 'cc-thumb' });
    resCanvasDir(z.id, false).then(d => dirIn(d, 'pages', false)).then(d => d.getFileHandle('page-01.webp')).then(h => h.getFile())
      .then(f => th.append(el('img', { alt: '', src: keep(URL.createObjectURL(f)) }))).catch(() => {});
    a.append(th, el('span', { class: 'cc-name' }, z.name),
      el('span', { class: 'cc-meta' }, `${z.pages || 1} page${(z.pages || 1) > 1 ? 's' : ''} · ${z.updated ? 'edited ' + whenText(z.updated) : 'saved ' + dateText(z.added || Date.now())}`));
    const more = moreMenu([
      ['Rename', async () => { const n = (await askText('Name', z.name) || '').trim().slice(0, 60); if (n) { z.name = n; await R.save(); renderLessons(); } }],
      ['Remove', async () => {
        if (!await ask(`Remove the lesson whiteboard "${z.name}"? It goes from Lessons and Resources. Whiteboards already started from it in a classroom stay.`)) return;
        R.canvases = R.canvases.filter(x => x !== z);
        await R.save();
        (await dirPath('resource-canvases')).removeEntry(z.id, { recursive: true }).catch(() => {});
        renderLessons();
      }, true],
    ], `More for ${z.name}`);
    more.classList.add('res-cv-more');
    li.append(a, more);
    return li;
  }));
  $('#lesson-none').hidden = list.length > 0;
}
export async function newLesson() {
  const day = `Lesson ${dateText(Date.now())}`;
  let name = day, n = 2;
  while (R.canvases.some(z => z.name === name)) name = `${day} (${n++})`;
  const rid = B.randCode(8), d = await resCanvasDir(rid);
  await writeJson(d, 'info.json', { name, created: Date.now(), updated: Date.now(), pages: 1 });
  R.canvases.push({ id: rid, name, pages: 1, added: Date.now(), updated: Date.now(), lesson: true });
  await R.save();
  await openLesson(rid);
}
export let boardLesson = null;                  // the lesson canvas open on the board
export async function openLesson(rid) {
  const z = R.canvases.find(x => x.id === rid);
  if (!z) { toast('That lesson whiteboard is gone.'); showLessons(); return; }
  loading(true);
  try {
    const d = await resCanvasDir(rid, false);
    const info = await readJson(d, 'info.json', { name: z.name, created: z.added || Date.now() });
    info.name = z.name;
    $('#cv-load-name').textContent = z.name;
    const board = await readJson(d, 'board.json', null);
    const state = board ? await loadPictures(d, board) : {};
    startLesson(z, d, info, state);
  } catch (err) { console.error('Opening a lesson whiteboard:', err); toast('Could not open that lesson whiteboard.', 5000); $('#dash').hidden = false; showLessons(); } finally { loading(false); }
}
function startLesson(z, d, info, state) {
  boardLesson = z;
  shared.boardCanvas = 'lesson:' + z.id;
  setUrl({ lesson: z.id, open: '' });
  $('#dash').hidden = true;
  document.title = `${z.name} | Lesson`;
  const written = new Set();
  B.host({
    prefs: { ...MAIN.settings },
    solo: true,
    room: 'L' + z.id,
    title: z.name,
    canvas: `lesson/${z.id}`,
    data: state,
    backLabel: '← Lessons',
    save: (st, thumbs) => saveBoard(null, d, info, st, thumbs, written, z),
    upload: f => saveUpload(d, f),
    pdfFile: async ref => {
      if (ref.startsWith('up:')) return (await (await dirIn(d, 'uploads', false)).getFileHandle(ref.slice(3))).getFile();
      if (ref.startsWith('res:')) return partFile(ref.slice(4));
      return null;
    },
    picked: (ref, pages) => {
      if (!ref.startsWith('res:')) return;
      for (const it of R.items) for (const p of partsOf(it)) if (p.file === ref.slice(4)) { if (p.pick !== pages) { setPick(it, p, pages); R.save(); } return; }
    },
    back: () => { location.href = `${location.pathname}?lessons`; },
  });
  // Its panels: your resources, and the Classrooms panel (where the students' panel would be).
  shared.boardClass = { name: z.name, code: '', actions: [], lesson: true };
  buildLibrary(null);
  buildClassViewer(z);
  wireBoardDrop();
  layoutPanels();
}

// The Classrooms panel on a lesson canvas: pick a classroom, then look at its canvases (page by page), its files and
// its skills. Look only: nothing comes across. "Enter this canvas" opens it; its back button comes back here.
function buildClassViewer(z) {
  PANELS.push('cls-panel');
  const { panel, setOpen } = sidePanel(shared.boardClass, 'cls-panel', 'Classrooms', 'Look at a classroom', '<div class="lv-body"></div>');
  $('.sp-class', panel).textContent = 'Look at any classroom while you plan. Nothing here changes it.';
  const body = $('.lv-body', panel);
  let cls = null, tab = 'canvases';
  const keep = () => urlPool('lv-panel');
  const draw = async () => {
    const pool = keep();
    if (!cls) {
      const list = [...classrooms.values()].filter(c => !c.archived).sort((a, b) => b.updated - a.updated);
      const ul = el('ul', { class: 'lv-classes' });
      for (const c of list) {
        const b = el('button', { type: 'button', class: 'lv-class' });
        const dot = el('span', { class: 'class-dot' });
        dot.style.setProperty('--dot', DOTS[[...c.code].reduce((h, ch) => h * 31 + ch.charCodeAt(0) >>> 0, 7) % DOTS.length]);
        b.append(dot, el('span', { class: 'lv-class-name' }, nameOf(c)), el('span', { class: 'lv-class-when' }, whenText(c.updated)));
        b.addEventListener('click', () => { cls = c; tab = 'canvases'; draw(); });
        const li = el('li');
        li.append(b);
        ul.append(li);
      }
      body.replaceChildren(list.length ? ul : el('p', { class: 'muted' }, 'No classrooms yet.'));
      return;
    }
    const c = cls;
    const back = el('button', { type: 'button', class: 'link-btn lv-back' }, '← All classrooms');
    back.addEventListener('click', () => { cls = null; draw(); });
    const tabs = el('div', { class: 'set-seg lv-tabs', role: 'group', 'aria-label': 'Show' });
    for (const [k, n] of [['canvases', 'Whiteboards'], ['files', 'Files'], ['skills', 'Skills']]) {
      const b = el('button', { type: 'button', 'aria-pressed': String(tab === k) }, n);
      b.addEventListener('click', () => { tab = k; draw(); });
      tabs.append(b);
    }
    const box = el('div', { class: 'lv-tab' });
    body.replaceChildren(back, el('h3', { class: 'lv-h' }, nameOf(c)), tabs, box);
    if (tab === 'canvases') {
      const list = await listCanvases(c.code);
      if (cls !== c || tab !== 'canvases') return;
      if (!list.length) { box.append(el('p', { class: 'muted' }, 'No whiteboards yet.')); return; }
      const ul = el('ul', { class: 'lv-canvases' });
      for (const zc of list) {
        const b = el('button', { type: 'button', class: 'canvas-card lv-cv', title: `Look at ${zc.name}` });
        const th = el('span', { class: 'cc-thumb' });
        firstPage(c.code, zc.id).then(u => { if (u) th.append(el('img', { alt: '', src: pool(u) })); });
        b.append(th, el('span', { class: 'cc-name' }, zc.name), el('span', { class: 'cc-meta' }, `${whenText(zc.updated || Date.now())} · ${zc.pages || 1} page${(zc.pages || 1) > 1 ? 's' : ''}`));
        b.addEventListener('click', () => lookAtCanvas(c, zc, z));
        const li = el('li');
        li.append(b);
        ul.append(li);
      }
      box.append(ul);
    } else if (tab === 'files') {
      const L = await classLib(c);
      if (cls !== c || tab !== 'files') return;
      const items = L.items.filter(it => !isClip(it));
      if (!items.length) { box.append(el('p', { class: 'muted' }, 'No files yet.')); return; }
      box.append(el('p', { class: 'muted lv-tip' }, 'Click one to page through it.'));
      const ul = el('ul', { class: 'rp-items' });
      for (const it of items) {
        const b = el('button', { type: 'button', class: 'rp-item', title: `Look at ${it.name}` });
        const th = el('span', { class: 'rp-thumb' });
        thumbInto(th, L, it, pool);
        b.append(th, el('span', { class: 'rp-name' }, it.name));
        b.addEventListener('click', () => openPreview(L, it));
        const li = el('li');
        li.append(b);
        ul.append(li);
      }
      box.append(ul);
    } else {
      const S = await skillsOf(c);
      if (cls !== c || tab !== 'skills') return;
      // Strengths, growths and weaknesses, then each skill with how its steps went, then the problems themselves.
      const traits = el('div', { class: 'lv-traits' });
      const stats = traitStats(S, cutOf(c));
      for (const [k, n] of [['str', 'Strengths'], ['grow', 'Growing'], ['weak', 'Weaknesses']]) {
        const list = traitTags(c, k, stats);
        if (!list.length) continue;
        traits.append(el('h4', {}, n), elWith('p', { class: 'lv-trait' }, list.join(', ')));
      }
      if (traits.childNodes.length) box.append(traits);
      const rows = skillRows(S.checks);
      if (rows.length) {
        box.append(el('h4', {}, 'Skills'));
        const ul = el('ul', { class: 'in-skills lv-skills' });
        for (const r of rows.sort((a, b) => b.total - a.total)) ul.append(skillRow(r, false));
        box.append(ul);
      }
      const checks = S.checks.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      if (checks.length) {
        box.append(el('h4', {}, 'Problems'));
        const ul = el('ul', { class: 'sk-list' });
        for (const k of checks) ul.append(checkCard(c, k, () => bigPic(c, k.pic, '')));
        box.append(ul);
      }
      if (!traits.childNodes.length && !rows.length && !checks.length) box.append(el('p', { class: 'muted' }, 'No skill checks or strengths yet.'));
    }
  };
  $('#cls-panel-btn').addEventListener('click', () => { if (!panel.hidden) draw(); });
  draw();
  setOpen(innerWidth > 700);
}
// One of a classroom's canvases, page by page, from its page pictures.
let lvAt = null;                         // { c, zc, z, pg, n }
async function lookAtCanvas(c, zc, z) {
  let n = zc.pages || 1;
  try { const d = await dirIn(await canvasDir(c.code, zc.id), 'pages', false); n = 0; for (const { name } of await listDir(d)) if (/^page-\d+\.webp$/.test(name)) n++; } catch { n = 0; }
  lvAt = { c, zc, z, pg: 0, n };
  $('#lv-title').textContent = `${nameOf(c)} · ${zc.name}`;
  lvDraw();
  if (!$('#lv-dlg').open) $('#lv-dlg').showModal();
}
async function lvDraw() {
  const a = lvAt;
  if (!a) return;
  const img = $('#lv-img'), keep = urlPool('lv-dlg');
  img.removeAttribute('src');
  $('#lv-none').hidden = a.n > 0;
  img.hidden = !a.n;
  $('#lv-page').textContent = a.n ? `Page ${a.pg + 1} of ${a.n}` : '';
  $('#lv-prev').disabled = a.pg <= 0;
  $('#lv-next').disabled = a.pg >= a.n - 1;
  if (!a.n) return;
  try {
    const d = await dirIn(await canvasDir(a.c.code, a.zc.id), 'pages', false);
    const f = await (await d.getFileHandle(`page-${String(a.pg + 1).padStart(2, '0')}.webp`)).getFile();
    if (lvAt === a) img.src = keep(URL.createObjectURL(f));
  } catch { /* that page has no picture yet */ }
}
export function wireLessonViewer() {
  const step = d => { if (!lvAt) return; lvAt.pg = Math.max(0, Math.min(lvAt.n - 1, lvAt.pg + d)); lvDraw(); };
  $('#lv-prev').addEventListener('click', () => step(-1));
  $('#lv-next').addEventListener('click', () => step(1));
  $('#lv-dlg').addEventListener('keydown', e => { if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); });
  $('#lv-close').addEventListener('click', () => $('#lv-dlg').close());
  $('#lv-dlg').addEventListener('click', e => { if (e.target === $('#lv-dlg')) $('#lv-dlg').close(); });
  $('#lv-dlg').addEventListener('close', () => { lvAt = null; urlPool('lv-dlg'); });
  // Enter it: the lesson is saved, the classroom's canvas opens, and its back button comes back to the lesson.
  $('#lv-enter').addEventListener('click', async () => {
    const a = lvAt;
    if (!a) return;
    $('#lv-dlg').close();
    try { await B.saveNow(); } catch { /* the lesson keeps its last save */ }
    location.href = `teach.html?c=${encodeURIComponent(a.c.code)}&canvas=${encodeURIComponent(a.zc.id)}&open&from=${encodeURIComponent(a.z.id)}`;
  });
}

// Canvases (whiteboards), and opening one on the board
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './subpages.js?v=50';
import { shared } from './shared.js?v=50';
import { $, B, dateText, el, params, whenText } from './core.js?v=50';
import { dirIn, dirPath, listDir, readJson, writeJson } from './folder.js?v=50';
import {
  classPrefs, classrooms, factStats, MAIN, nameOf, recordFact, saveClass, saveSoon,
} from './classrooms.js?v=50';
import { buildPanels } from './board-panels.js?v=50';
import { canvasChecks, skillsOf } from './skill-checks.js?v=50';
import { loadPictures, renderSkillPanel, saveBoard, saveUpload, skillPanel } from './skills-panel.js?v=50';
import { classLib, partFile, partsOf, R, sameFrom, setPick, splitRef, syncClassLib } from './libraries.js?v=50';
import { renderCanvasFiles } from './resources.js?v=50';
import { canvasToRes } from './canvas-resources.js?v=50';
import { setUrl } from './old-classrooms.js?v=50';

// ---------- canvases ----------
export const canvasDir = (code, id) => dirPath('classrooms', code, 'canvases', id);
export async function listCanvases(code) {
  const all = await dirPath('classrooms', code, 'canvases');
  const out = [];
  for (const { name, h } of await listDir(all)) {
    if (h.kind !== 'directory') continue;
    const info = await readJson(h, 'info.json');
    if (info) out.push({ ...info, id: name });
  }
  return out.sort((a, b) => b.updated - a.updated);
}
export async function firstPage(code, id) {
  try {
    const d = await dirIn(await canvasDir(code, id), 'pages', false);
    return URL.createObjectURL(await (await d.getFileHandle('page-01.webp')).getFile());
  } catch { return null; }
}
let urls = [];                 // picture links made for the screen, let go when the screen changes
const keepUrl = u => { if (u) urls.push(u); return u; };
function dropUrls() { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; }

export async function renderCanvases() {
  const c = shared.current;
  dropUrls();
  const list = await listCanvases(c.code);
  if (shared.current !== c) return;
  const ul = $('#cv-canvases');
  ul.replaceChildren();
  $('#cv-no-canvas').hidden = list.length > 0;
  const last = list.find(z => z.id === c.lastCanvas) || list[0];
  const go = $('#cv-continue');
  go.hidden = !last;
  if (last) { go.textContent = `Continue: ${last.name}`; go.onclick = () => openCanvas(c.code, last.id); }
  for (const z of list) {
    const li = el('li');
    const b = canvasLink(c.code, z.id, () => showCanvas(z.id));
    const thumb = el('span', { class: 'cc-thumb' });
    const url = keepUrl(await firstPage(c.code, z.id));
    if (url) { const img = el('img', { alt: '', src: url }); thumb.append(img); }
    b.append(thumb, el('span', { class: 'cc-name' }, z.name),
      el('span', { class: 'cc-meta' }, `${whenText(z.updated)} · ${z.pages || 1} page${(z.pages || 1) > 1 ? 's' : ''}`));
    li.append(b);
    ul.append(li);
  }
}
// A canvas card is a link to the open canvas, so a right-click (or Ctrl+click, or the middle button) opens it in a new
// tab. A plain click does what the card always did.
export function canvasLink(code, id, click) {
  const a = el('a', { class: 'canvas-card', href: `teach.html?c=${encodeURIComponent(code)}&canvas=${encodeURIComponent(id)}&open` });
  a.addEventListener('click', e => { if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); click(); });
  return a;
}
export async function newCanvas(code) {
  const list = await listCanvases(code);
  const day = dateText(Date.now());
  let name = day, n = 2;
  while (list.some(z => z.name === name)) name = `${day} (${n++})`;
  const now = new Date(), pad = v => String(v).padStart(2, '0');
  let id = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`, k = 2;
  while (list.some(z => z.id === id)) id = id.replace(/( \(\d+\))?$/, ` (${k++})`);
  const d = await canvasDir(code, id);
  await writeJson(d, 'info.json', { name, created: Date.now(), updated: Date.now(), pages: 1 });
  return id;
}

export let shownCanvas = null;
export async function showCanvas(id) {
  const c = shared.current;
  const d = await canvasDir(c.code, id);
  const info = await readJson(d, 'info.json', { name: id });
  shownCanvas = { id, info };
  setUrl({ c: c.code, canvas: id });
  dropUrls();
  $('#class-view').hidden = $('#hw-view').hidden = true;
  $('#canvas-view').hidden = false;
  $('#cz-name').value = info.name || id;
  $('#cz-meta').textContent = `${nameOf(c)} · started ${dateText(info.created || Date.now())} · last used ${whenText(info.updated || Date.now())}`;
  // Pages
  const pages = $('#cz-pages');
  pages.replaceChildren();
  let pd = null;
  try { pd = await dirIn(d, 'pages', false); } catch { /* none yet */ }
  const pageFiles = pd ? (await listDir(pd)).filter(f => /^page-\d+\.webp$/.test(f.name)).sort((a, b) => a.name.localeCompare(b.name)) : [];
  for (const f of pageFiles) {
    const n = +f.name.match(/\d+/)[0];
    const li = el('li', { class: 'page-card' });
    li.append(el('img', { alt: `Page ${n}`, src: keepUrl(URL.createObjectURL(await f.h.getFile())) }), el('span', {}, `Page ${n}`));
    pages.append(li);
  }
  $('#cz-no-pages').hidden = pageFiles.length > 0;
  $('#cz-open').onclick = () => openCanvas(c.code, id);
  $('#cz-save-res').onclick = () => canvasToRes(c.code, id);
  await renderCanvasSkills(id);
  await renderCanvasFiles(id);
}
// This canvas's skill checks: the same panel as on the classroom's page, for this canvas's problems only, and with
// them listed in the same order as the Skill check window on its board.
export async function renderCanvasSkills(id) {
  const c = shared.current, S = await skillsOf(c);
  if (shared.current !== c) return;
  const P = skillPanel($('#sk-canvas'), 'canvas');
  P.again = () => renderCanvasSkills(id);
  renderSkillPanel(P, c, S, canvasChecks(S, id), { key: id, name: $('#cz-name').value || 'this whiteboard', ordered: true,
    empty: 'No skill checks on this whiteboard yet. Open the whiteboard and pick the <strong>Skill check</strong> tool.' });
}
export const clampN = (v, a, b) => Math.min(b, Math.max(a, Math.round(+v) || a));

// ---------- opening a canvas: the board ----------
// While a canvas opens (its pictures can take a moment), a loading card covers the page.
export function loading(on) {
  const l = $('#cv-loading');
  if (on) { l.hidden = false; return; }
  requestAnimationFrame(() => requestAnimationFrame(() => { l.classList.add('going'); setTimeout(() => { l.hidden = true; l.classList.remove('going'); }, 250); }));
}
export async function openCanvas(code, id) {
  loading(true);
  try {
    const c = classrooms.get(code);
    const d = await canvasDir(code, id);
    const info = await readJson(d, 'info.json', { name: id, created: Date.now() });
    $('#cv-load-name').textContent = info.name || '';
    const board = await readJson(d, 'board.json', null);
    const state = board ? await loadPictures(d, board) : {};
    state.students = c.students;          // who has been let in belongs to the classroom, not the canvas
    c.lastCanvas = id;
    await saveClass(c);
    const L = await classLib(c, true);
    await skillsOf(c);
    startBoard(c, id, d, info, state, L);
  } finally { loading(false); }
}
function startBoard(c, id, d, info, state, L) {
  shared.boardCanvas = id;
  L.names.set(id, info.name || id);
  // Entered from a lesson canvas's Classrooms panel: the back button goes back to the lesson.
  const from = String(params.get('from') || '').replace(/[^A-Za-z0-9]/g, ''), lessonBack = from && R.canvases.find(z => z.id === from);
  setUrl({ c: c.code, canvas: id, open: '', ...(lessonBack ? { from } : {}) });
  $('#dash').hidden = true;
  document.title = `${nameOf(c)} | Teaching`;
  const written = new Set();          // picture files already in the folder
  let uploading = Promise.resolve();  // one upload at a time, so stacks.json and file names don't clash
  B.host({
    prefs: { ...MAIN.settings, stu: classPrefs(c).stu },
    // The classroom's ⚙: may the student add pictures (each waits for the teacher to accept it)?
    stuPics: () => classPrefs(c).stuPics,
    // Times-table cards: the heat map, and each card marked right or wrong.
    facts: { stats: () => factStats(c), days: () => classPrefs(c).factDays, record: (a, b, ok) => recordFact(c, a, b, ok) },
    room: c.code,
    title: `${nameOf(c)} · ${info.name}`,
    canvas: `${c.code}/${id}`,
    data: state,
    save: (st, thumbs) => saveBoard(c, d, info, st, thumbs, written),
    // The lesson bar started (or changed, or was cleared): kept with the classroom, to count lessons taught.
    // One cleared within 5 minutes of starting was a slip, and isn't counted.
    lesson: ({ start, end, cleared }) => {
      const L = c.lessons, i = L.findIndex(l => l.start === start);
      if (cleared) { if (i >= 0) { if (cleared - start < 5 * 60000) L.splice(i, 1); else L[i].end = Math.min(L[i].end, cleared); } }
      else if (i >= 0) L[i].end = end;
      else L.push({ start, end, canvas: id });
      saveSoon(c);
    },
    // Each file added is kept beside the canvas, and joins the classroom's files (photos added together, as a stack).
    upload: (f, stack) => {
      const p = uploading.then(() => saveUpload(d, f, stack));
      uploading = p.then(() => syncClassLib(L, id)).then(() => L.redraw()).catch(() => {});
      return p;
    },
    // A PDF on the board, found again by where it's kept: "up:<name>" beside this canvas, "res:<file>" in resources,
    // "cf:<canvas>|<name>" among the classroom's files.
    pdfFile: async ref => {
      if (ref.startsWith('up:')) return (await (await dirIn(d, 'uploads', false)).getFileHandle(ref.slice(3))).getFile();
      if (ref.startsWith('res:')) return partFile(ref.slice(4));
      if (ref.startsWith('cf:')) { const [cv, file] = splitRef(ref); return L.file({ canvas: cv, file }); }
      return null;
    },
    // The pages chosen from a PDF, remembered on the file (and its copy in resources) so the chooser starts from them.
    picked: (ref, pages) => {
      const changed = new Set();
      const hit = (lib, test) => {
        for (const it of lib.items) for (const p of partsOf(it)) if (test(p)) { if (p.pick !== pages) { setPick(it, p, pages); changed.add(lib); } return; }
      };
      if (ref.startsWith('res:')) hit(R, p => p.file === ref.slice(4));
      else {
        const [cv, file] = ref.startsWith('up:') ? [id, ref.slice(3)] : splitRef(ref);
        hit(L, p => (p.canvas || '') === cv && p.file === file);
        hit(R, p => sameFrom(p.from, c.code, cv, file));
      }
      for (const lib of changed) lib.save();
    },
    ...(lessonBack ? { backLabel: '← Back to the lesson' } : {}),
    back: () => { location.href = lessonBack ? `${location.pathname}?lesson=${encodeURIComponent(from)}&open` : `${location.pathname}?c=${encodeURIComponent(c.code)}`; },
  });
  buildPanels(c, L);
}

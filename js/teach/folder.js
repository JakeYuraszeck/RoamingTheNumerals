// The remembered folder, and reading and writing its files
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { $, ask, DATA, el, params, toast } from './core.js?v=50';
import { shared } from './shared.js?v=50';
import { classrooms, loadClassrooms, loadMain, MAIN, saveClass, saveSoon, showClassroom } from './classrooms.js?v=50';
import { loadOrder, showHome, showResources, showTags } from './todos.js?v=50';
import { mountHomework, showClassrooms, showHomework, showSettings } from './subpages.js?v=50';
import { openCanvas, showCanvas } from './canvases.js?v=50';
import { loadRes } from './libraries.js?v=50';
import { openLesson, showLessons } from './lessons.js?v=50';
import { showInsights, startTimeKeeping } from './insights.js?v=50';
import { checkImport } from './old-classrooms.js?v=50';

// ---------- the remembered folder ----------
function kv() {
  return kv.p || (kv.p = new Promise((res, rej) => {
    const r = indexedDB.open('rtn-teach', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };   // never hold up another tab
    r.onerror = () => rej(r.error);
  }));
}
async function kvGet(k) {
  const db = await kv();
  return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
}
async function kvSet(k, v) {
  const db = await kv();
  return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}

export let root = null;              // the folder the teacher picked
export let data = null;              // Classroom Data inside it

export async function start() {
  if (!window.showDirectoryPicker) {
    gate('This page keeps your classrooms in a folder on your computer, and only Chrome and Edge can do that. Open this page in Chrome or Edge.',
      null, 'Students can join from any browser.');
    return;
  }
  root = await kvGet('root').catch(() => null);
  // The first visit: your first name, then where to keep everything.
  if (!root) { if (await kvGet('name').catch(() => null)) askForFolder(); else askName(() => askForFolder()); return; }
  const p = await root.queryPermission({ mode: 'readwrite' }).catch(() => 'denied');
  if (p === 'granted') { await useFolder(); return; }
  gate(`Your classrooms are saved in the folder "${root.name}". Your browser asks each visit before this page may open it.`,
    [`Open "${root.name}"`, async () => {
      const q = await root.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
      if (q === 'granted') await useFolder();
      else toast('The browser did not allow it. Press the button again and choose Allow.');
    }], 'Or ', ['choose a different folder', () => pickFolder()]);
}
export function askForFolder() {
  gate('Choose where to keep your classrooms on this computer: notes, to-dos, boards, pictures and PDFs. A folder called "Classroom Data" is made inside the one you pick.',
    ['Choose a folder…', () => pickFolder()],
    'For example, your "Roaming The Numerals Tutoring" folder. Nothing is stored on the website.');
}
// Your first name, for the greeting on Home. Kept in this browser until there's a folder, then in main.json too.
export const cleanName = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40);
function askName(done) {
  gate("Welcome! What's your first name? It goes in your greeting each day.", null, 'You can change it any time from the round button under the gear.');
  const f = $('#gate-name'), inp = $('#gate-name-in');
  f.hidden = false;
  inp.value = '';
  inp.focus();
  f.onsubmit = async e => {
    e.preventDefault();
    const n = cleanName(inp.value);
    if (!n) return;
    f.hidden = true;
    await kvSet('name', n).catch(() => {});
    done(n);
  };
}
export const myName = () => cleanName(MAIN.settings && MAIN.settings.name);
shared.sayHello = () => {};               // the greeting on Home (set up further down)
export function showName() {
  const n = myName();
  $('#rail-me-i').textContent = n ? n[0].toUpperCase() : '?';
  $('#rail-me').title = n ? `${n}: your name and folder` : 'Your name and folder';
  shared.sayHello();
}
export async function setName(n) {
  n = cleanName(n);
  if (!n) return;
  MAIN.settings.name = n;
  await kvSet('name', n).catch(() => {});
  saveSoon(MAIN);
  showName();
}
function gate(text, btn, fine, link) {
  $('#dash').hidden = true;
  $('#gate').hidden = false;
  $('#gate-name').hidden = true;
  $('#gate-text').textContent = text;
  const b = $('#gate-btn');
  b.hidden = !btn;
  if (btn) { b.textContent = btn[0]; b.onclick = btn[1]; }
  const f = $('#gate-fine');
  f.replaceChildren(fine || '');
  if (link) {
    const a = el('button', { type: 'button', class: 'link-btn' }, link[0]);
    a.onclick = link[1];
    f.append(a, '.');
  }
}
export async function pickFolder(reload = false) {
  let dir;
  try { dir = await showDirectoryPicker({ id: 'rtn-classroom', mode: 'readwrite', startIn: 'documents' }); } catch { return; }   // canceled
  // Not inside the website's own folder: whatever is there could end up published.
  const names = [];
  for await (const name of dir.keys()) { names.push(name); if (names.length > 400) break; }
  if (names.includes('.git') || names.includes('classroom.html') || names.includes('CNAME')) {
    if (!await ask(`"${dir.name}" looks like your website's folder. Anything saved there could end up published on the website. Use it anyway?`)) return;
  }
  root = dir;
  await kvSet('root', dir).catch(() => {});
  if (reload) { location.reload(); return; }
  await useFolder();
}
async function useFolder() {
  data = await root.getDirectoryHandle(DATA, { create: true });
  $('#gate').hidden = true;
  $('#dash').hidden = false;
  $('#store-name').textContent = `${root.name} › ${DATA}`;
  $('#store-name').title = 'The folder on this computer where your classrooms are kept';
  await loadClassrooms();
  await loadMain();
  // No name yet (a folder chosen before names were asked): ask once.
  if (!myName()) {
    let n = cleanName(await kvGet('name').catch(() => null));
    if (!n) n = await new Promise(res => askName(res));
    MAIN.settings.name = n;
    await saveClass(MAIN).catch(() => {});
    $('#gate').hidden = true;
    $('#dash').hidden = false;
  } else kvSet('name', myName()).catch(() => {});
  showName();
  $('#me-folder').textContent = `${root.name} › ${DATA}`;
  await loadOrder();
  await loadRes();
  checkImport();
  mountHomework();
  if (!shared.timeOn) { shared.timeOn = true; startTimeKeeping(); }
  // Reopening after a reload: go straight back to the canvas that was open.
  const c = params.get('c'), cz = params.get('canvas');
  if (c && classrooms.has(c)) {
    await showClassroom(c);
    if (cz && params.has('open')) openCanvas(c, cz);
    else if (cz) showCanvas(cz);
    else if (params.has('homework')) showHomework(c);
  } else if (params.get('lesson') && params.has('open')) openLesson(params.get('lesson'));
  else if (params.has('lesson') || params.has('lessons')) showLessons();
  else if (params.has('insights')) showInsights();
  else if (params.has('settings')) showSettings();
  else if (params.has('classes')) showClassrooms();
  else if (params.has('resources')) showResources();
  else if (params.has('tags')) showTags();
  else showHome();
}

// ---------- files ----------
export const dirIn = (d, name, create = true) => d.getDirectoryHandle(name, { create });
export async function dirPath(...names) { let d = data; for (const n of names) d = await dirIn(d, n); return d; }
export async function readJson(d, name, fallback = null) {
  try { return JSON.parse(await (await (await d.getFileHandle(name)).getFile()).text()); } catch { return fallback; }
}
export async function writeFile(d, name, body) {
  const w = await (await d.getFileHandle(name, { create: true })).createWritable();
  await w.write(body);
  await w.close();
}
export const writeJson = (d, name, obj) => writeFile(d, name, JSON.stringify(obj));
export async function listDir(d) {
  const out = [];
  for await (const [name, h] of d.entries()) out.push({ name, h });
  return out;
}
export async function exists(d, name) { try { await d.getFileHandle(name); return true; } catch { return false; } }

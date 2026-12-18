// Resources: the stations
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { mountLib, renderResources, RES_TYPE } from './library-view.js?v=51';
import { shared } from './shared.js?v=51';
import { $, ask, B, el, elWith, toast, whenText } from './core.js?v=51';
import { writeFile } from './folder.js?v=51';
import { classrooms, MAIN, nameOf, saveSoon } from './classrooms.js?v=51';
import { freeName } from './skills-panel.js?v=51';
import {
  byName, classLib, isPdfName, isStack, libByKey, partDir, partsOf, R, resOfItem, setItemResource, setParts,
} from './libraries.js?v=51';
import { dropThumb, openPreview, placeOf, thumbInto } from './previews.js?v=51';
import { qMode, renameItem, showClip } from './file-question.js?v=51';
import { tagsOf } from './tags.js?v=51';
import { libMatches } from './tags-page.js?v=51';
import { drawResCanvases, moreMenu, urlPool } from './canvas-resources.js?v=51';

// ---------- Resources: three stations ----------
// Canvas files: every file from every classroom. Your resources: the folders of resources (drag files in). Work
// station: files being worked on now (sorted by when they were put there). Each has search, a classroom, a sort,
// and "Questions tagged" (ticked on a file once its questions have been cut out and tagged).
const clipOrder = r => (r.clipOf && r.clipOf.order != null ? r.clipOf.order : r.added || 0);
export const clipsOf = (L, it) => R.items.filter(r => r.clipOf && r.clipOf.lib === L.key && r.clipOf.id === it.id).sort((a, b) => clipOrder(a) - clipOrder(b));
// A question: cut out of a file (clipOf), or a skill-check problem kept as a question (qOf).
export const isClip = it => !!(it.clipOf || it.qOf);
// The classroom a file came from ('' for one from your computer, or made here).
function codeOf(L, it, depth = 0) {
  if (L !== R) return L.c.code;
  const p = partsOf(it).find(x => x.from && x.from.code);
  if (p) return p.from.code;
  if (it.clipOf && depth < 3) {
    const SL = libByKey(it.clipOf.lib), si = SL && SL.byId(it.clipOf.id);
    if (si) return codeOf(SL, si, depth + 1);
    if (it.clipOf.lib.startsWith('c:')) return it.clipOf.lib.slice(2);
  }
  return '';
}
const typeOf = it => (isClip(it) ? 'question' : isStack(it) ? 'stack' : isPdfName(partsOf(it)[0].file || '') ? 'pdf' : 'picture');
const TYPE_ORDER = { pdf: 0, picture: 1, stack: 2, question: 3 };
export const stView = k => ({ q: $('#' + k + '-q').value, code: $('#' + k + '-class').value, sort: $('#' + k + '-sort').value, qt: $('#' + k + '-qt').value });
export function stMatch(v, L, it) {
  if (v.code && codeOf(L, it) !== v.code) return false;
  if (v.qt === 'yes' && !it.qtag) return false;
  if (v.qt === 'no' && it.qtag) return false;
  return !v.q.trim() || libMatches(L, it, v.q);
}
// Entries are { L, it } (and at: when it went into the work station); when says which time to sort by.
export const stSorter = (v, when = e => e.it.added || 0) => (a, b) =>
  v.sort === 'name' ? byName(a.it, b.it)
    : v.sort === 'type' ? TYPE_ORDER[typeOf(a.it)] - TYPE_ORDER[typeOf(b.it)] || byName(a.it, b.it)
      : v.sort === 'old' ? when(a) - when(b) : when(b) - when(a);
function fillClassPicks() {
  const list = [...classrooms.values()].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  for (const k of ['stf', 'res', 'stw']) {
    const sel = $('#' + k + '-class'), was = sel.value;
    sel.replaceChildren(el('option', { value: '' }, 'All classrooms'), ...list.map(c => el('option', { value: c.code }, nameOf(c))));
    sel.value = list.some(c => c.code === was) ? was : '';
  }
}
// "Questions tagged": ticked once a file's questions are all cut out and tagged.
export function qtCheck(L, it) {
  const lab = el('label', { class: 'qt-check' + (it.qtag ? ' on' : ''), title: 'Tick once every question in this file is tagged' });
  const box = el('input', { type: 'checkbox' });
  box.checked = !!it.qtag;
  box.addEventListener('change', async () => {
    if (box.checked) it.qtag = true; else delete it.qtag;
    lab.classList.toggle('on', box.checked);
    await L.save();
    renderStationsSoon();
  });
  lab.append(box, el('span', {}, 'Questions tagged'));
  return lab;
}
export const toResources = (L, it, folder = null) => setItemResource(L, it, true, { quiet: true, folder }).catch(() => toast('Could not copy that file.', 4000));
export const inWork = (L, it) => MAIN.work.some(w => w.lib === L.key && w.id === it.id);
function toWork(L, it) {
  if (inWork(L, it)) { toast(`"${it.name}" is already in the work station.`, 2500); return; }
  MAIN.work.push({ lib: L.key, id: it.id, at: Date.now() });
  saveSoon(MAIN); renderStationsSoon();
}
async function unwork(L, it) {
  MAIN.work = MAIN.work.filter(w => !(w.lib === L.key && w.id === it.id));
  saveSoon(MAIN); renderStationsSoon();
  // Kept only for the work station: now it goes for good.
  if (L === R && R.held.includes(it)) {
    R.held = R.held.filter(i => i !== it);
    dropThumb(R, it);
    await R.forgetFiles(partsOf(it));
    await R.save();
  }
}
const isHeld = (L, it) => L === R && R.held.includes(it);
async function unhold(it) {
  R.held = R.held.filter(i => i !== it);
  R.items.push(it);
  await R.save(); R.redraw(); renderStationsSoon();
  toast(`"${it.name}" is back in Your resources.`, 2500);
}
// One file in Canvas files or the work station.
function stRow(L, it, keep, o = {}) {
  const li = el('li', { class: 'st-item', draggable: 'true' });
  li.addEventListener('dragstart', e => { shared.draggingRes = { L, it }; e.dataTransfer.setData(RES_TYPE, L.key + '#' + it.id); e.dataTransfer.effectAllowed = 'copyMove'; li.classList.add('dragging'); });
  li.addEventListener('dragend', () => { shared.draggingRes = null; li.classList.remove('dragging'); });
  const pic = el('button', { type: 'button', class: 'st-pic file-thumb', title: `Open ${it.name}`, 'aria-label': `Open ${it.name}` });
  thumbInto(pic, L, it, keep);
  pic.addEventListener('click', () => openPreview(L, it));
  const name = el('button', { type: 'button', class: 'st-name', title: it.name }, it.name);
  name.addEventListener('click', () => openPreview(L, it));
  const c = classrooms.get(codeOf(L, it)), qs = clipsOf(L, it).length;
  const info = elWith('div', { class: 'st-info' }, name,
    el('span', { class: 'st-meta' }, [isHeld(L, it) ? 'Only in the work station' : c ? nameOf(c) : L === R ? 'Your resources' : '', L === R ? '' : placeOf(L, it)].filter(Boolean).join(' · ')),
    el('span', { class: 'st-meta' }, whenText(it.added || Date.now()) + (qs ? ` · ${qs} question${qs > 1 ? 's' : ''}` : '')));
  const side = el('div', { class: 'st-side' });
  info.append(side);
  if (L !== R && resOfItem(L, it)) side.append(el('span', { class: 'res-kept', title: 'A copy is in Your resources' }, 'Resource'));
  side.append(qtCheck(L, it));
  const items = [['Open', () => openPreview(L, it)], ['Rename', () => renameItem(L, it).then(ok => ok && renderStationsSoon())]];
  if (L !== R && !resOfItem(L, it)) items.push(['Add to Your resources', () => toResources(L, it)]);
  if (isHeld(L, it)) items.push(['Put back in Your resources', () => unhold(it)]);
  if (o.work) items.push([isHeld(L, it) ? 'Take out of the work station (deletes it)' : 'Take out of the work station', async () => {
    if (isHeld(L, it) && !await ask(`"${it.name}" is no longer in Your resources, so taking it out of the work station deletes it. Go ahead?`)) return;
    unwork(L, it);
  }]);
  else if (!inWork(L, it)) items.push(['Add to the work station', () => toWork(L, it)]);
  li.append(pic, info, moreMenu(items, `More for ${it.name}`));
  return li;
}
// A box that takes a file dragged from a station or a library.
function dropZone(box, take) {
  const ok = e => [...e.dataTransfer.types].includes(RES_TYPE);
  box.addEventListener('dragover', e => { if (!ok(e)) return; e.preventDefault(); box.classList.add('drop-here'); });
  box.addEventListener('dragleave', e => { if (!box.contains(e.relatedTarget)) box.classList.remove('drop-here'); });
  box.addEventListener('drop', e => {
    box.classList.remove('drop-here');
    if (!ok(e)) return;
    e.preventDefault(); e.stopPropagation();
    const [key, id] = String(e.dataTransfer.getData(RES_TYPE)).split('#'), L = libByKey(key), it = L && L.byId(id);
    if (it) take(L, it);
  });
}
function drawStation(k, rows, n, none) {
  $('#' + k + '-list').replaceChildren(...rows);
  $('#' + k + '-n').textContent = String(n);
  const p = $('#' + k + '-none');
  p.hidden = rows.length > 0;
  p.textContent = none;
}
let stRun = 0, stTimer = 0;
export function renderStationsSoon() { clearTimeout(stTimer); stTimer = setTimeout(renderStations, 60); }
export async function renderStations() {
  if ($('#res-view').hidden) return;
  const run = ++stRun, libs = [];
  for (const c of classrooms.values()) {
    if (c.archived) continue;
    try { libs.push(await classLib(c, true)); } catch { /* a classroom whose files can't be read */ }
  }
  if (run !== stRun) return;
  fillClassPicks();
  // Canvas files
  let v = stView('stf'), keep = urlPool('st-files');
  const all = libs.flatMap(L => L.items.map(it => ({ L, it })));
  const files = all.filter(e => stMatch(v, e.L, e.it)).sort(stSorter(v));
  drawStation('stf', files.slice(0, 300).map(e => stRow(e.L, e.it, keep)), files.length, all.length ? 'Nothing matches.' : 'No files yet.');
  // Work station
  v = stView('stw'); keep = urlPool('st-work');
  const work = MAIN.work.map(w => { const L = libByKey(w.lib), it = L && L.byId(w.id); return it ? { L, it, at: w.at } : null; }).filter(Boolean);
  const shown = work.filter(e => stMatch(v, e.L, e.it)).sort(stSorter(v, e => e.at));
  drawStation('stw', shown.map(e => stRow(e.L, e.it, keep, { work: true })), shown.length, work.length ? 'Nothing matches.' : "Drag files you're working on here.");
  renderResources();
  drawResCanvases();
}
export function wireStations() {
  for (const k of ['stf', 'stw']) {
    let t;
    $('#' + k + '-q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(renderStationsSoon, 150); });
    for (const x of ['class', 'sort', 'qt']) $('#' + k + '-' + x).addEventListener('change', renderStationsSoon);
  }
  for (const x of ['class', 'sort', 'qt']) $('#res-' + x).addEventListener('change', renderResources);
  dropZone($('#st-work'), toWork);
  dropZone($('#st-res'), (L, it) => { if (L !== R) toResources(L, it); });
}

// A question opens in its file, with Tag questions on and the question chosen.
async function libFor(key) {
  const c = String(key).startsWith('c:') && classrooms.get(key.slice(2));
  return libByKey(key) || (c ? await classLib(c) : null);
}
export async function openClipSource(r) {
  if (!r.clipOf) { openPreview(R, r); return; }          // kept from a skill check: it is its own file
  const SL = await libFor(r.clipOf.lib);
  const si = SL && SL.byId(r.clipOf.id);
  if (!si) { openPreview(R, r); return; }
  await openPreview(SL, si, r.clipOf.part || 0);
  qMode(true);
  showClip(r);
}
// A classroom's page: all its files. A canvas's page: just that canvas's, in the same folders.
export async function renderClassFiles() {
  const c = shared.current, L = await classLib(c, true);
  if (shared.current !== c) return;
  mountLib(L, { box: $('#cv-files'), q: $('#cv-files-q'), none: $('#cv-no-files'), pool: 'class-files' });
}
export async function renderCanvasFiles(id) {
  const c = shared.current, L = await classLib(c, true);
  if (shared.current !== c) return;
  mountLib(L, { box: $('#cz-files'), q: $('#cz-files-q'), none: $('#cz-no-files'), pool: 'canvas-files', canvas: id,
    filter: it => partsOf(it).some(p => (p.canvas || '') === id) });
}

// A classroom's Resources section: your resources (not the questions), and canvases kept as resources.
export function renderClassRes() {
  // narrow: false, so a folder just made here shows while it's still empty.
  mountLib(R, { box: $('#cv-res-files'), q: $('#cv-res-q'), none: $('#cv-res-none'), pool: 'class-res', keepQ: false, narrow: false, filter: it => !isClip(it) });
  drawResCanvases();
}
// A copy of a resource in a classroom: in its own files (or beside a canvas), in folder, with the resource's tags.
export async function resToClass(L, r, folder = null, canvas = null) {
  const c = L.c;
  try {
    const d = await partDir(c.code, canvas, true), parts = [];
    for (const p of partsOf(r)) {
      const f = await R.file(p);
      if (!f) continue;
      const name = await freeName(d, p.name || p.file);
      await writeFile(d, name, f);
      parts.push({ file: name, name: p.name || p.file, size: f.size, canvas: canvas || null, ...(p.pick ? { pick: p.pick } : {}) });
    }
    if (!parts.length) { toast("That resource's file is missing from your folder.", 4000); return; }
    const it = { id: B.randCode(8), folder: folder || null, added: Date.now() };
    setParts(L, it, parts);
    if (r.named || !isStack(r)) { it.name = r.name; if (r.named) it.named = true; }
    if (r.qtag) it.qtag = true;
    if (tagsOf(r).length) it.tags = tagsOf(r).slice();
    L.items.push(it);
    await L.save(); L.redraw();
    toast(`Copied "${it.name}" into ${nameOf(c)}'s files.`, 3000);
  } catch { toast('Could not copy that resource.', 4000); }
}

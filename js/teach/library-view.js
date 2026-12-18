// A library on the page: folders in folders
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { searchLib } from './tags-page.js?v=51';
import { shared } from './shared.js?v=51';
import { $, $$, ask, askText, B, el, elWith, toast } from './core.js?v=51';
import { dirPath, writeFile } from './folder.js?v=51';
import { nameOf } from './classrooms.js?v=51';
import { shownCanvas } from './canvases.js?v=51';
import { freeName } from './skills-panel.js?v=51';
import {
  classLibs, closed, dropItem, isPdfName, isStack, libByKey, partDir, partsOf, R, resOfItem, saveClosed,
  setItemResource, stackOnto, unstack,
} from './libraries.js?v=51';
import { openPreview, placeOf, tagNew, thumbInto } from './previews.js?v=51';
import { renameItem } from './file-question.js?v=51';
import { tagsOf } from './tags.js?v=51';
import { isClip, qtCheck, resToClass, stMatch, stSorter, stView, toResources } from './resources.js?v=51';
import { closeMenus, moreMenu, urlPool } from './canvas-resources.js?v=51';

// ---------- a library on the page: folders in folders ----------
// Drag a file or a folder onto a folder to move it there; onto the space outside every folder to take it out; onto
// another file to stack them. o: { box, q (search box), none (shown when empty), filter, pool, canvas (where files
// dropped here are added) }.
export const RES_TYPE = 'application/x-rtn-resource';
const FOLDER_TYPE = 'application/x-rtn-folder';
export function mountLib(L, o) {
  for (const v of [...L.views]) if (v.box === o.box) L.views.delete(v);
  L.views.add({ box: o.box, alive: () => document.contains(o.box) && !o.box.closest('[hidden]'), draw: () => drawLib(L, o) });
  drawLib(L, o);
}
function drawLib(L, o) {
  const keep = urlPool(o.pool), q = o.q ? o.q.value : '', filter = o.filter || (() => true);
  const items = L.items.filter(filter);
  o.box.replaceChildren();
  if (o.none) o.none.hidden = items.length > 0 || (!narrowed(o) && L.folders.length > 0);
  if (o.q && !o.keepQ) o.q.hidden = !items.length;
  if (q.trim() && items.length) {
    // Searching: the matches in one list, each with the folder it's in.
    const hits = searchLib(L, q, filter);
    if (o.sort) hits.sort(o.sort);
    if (!hits.length) { o.box.append(el('p', { class: 'muted' }, 'Nothing matches. Try fewer letters, or another tag.')); return; }
    o.box.append(el('p', { class: 'muted res-where' }, `${hits.length} match${hits.length > 1 ? 'es' : ''}`));
    const ul = el('ul', { class: 'files res-list' });
    for (const it of hits) ul.append(libRow(L, it, keep, o, true));
    o.box.append(ul);
    return;
  }
  if (items.length || (!narrowed(o) && L.folders.length)) o.box.append(folderSection(L, null, keep, o));
}
// Folders with nothing to show are left out while a filter is on.
const narrowed = o => (o.narrow != null ? o.narrow : !!o.filter);
shared.draggingRes = null;               // { L, it } being dragged (its id can't be read until the drop)
function folderSection(L, id, keep, o) {
  const f = L.folderById(id), shut = !!f && closed.has(id), filter = o.filter || (() => true);
  const sec = el('section', { class: f ? 'res-folder' + (shut ? ' shut' : '') : 'res-folder res-root' });
  if (f) {
    const head = el('div', { class: 'res-folder-head', draggable: 'true', title: 'Drag to move this folder' });
    const tog = el('button', { type: 'button', class: 'res-toggle', 'aria-expanded': String(!shut), 'aria-label': `${shut ? 'Open' : 'Close'} ${f.name}` }, shut ? '▸' : '▾');
    tog.addEventListener('click', () => { if (shut) closed.delete(id); else closed.add(id); saveClosed(); L.redraw(); });
    const n = L.countAll(id, filter);
    head.append(tog, el('span', { class: 'folder-icon', 'aria-hidden': 'true' }), el('h3', {}, f.name), el('span', { class: 'muted res-count' }, `${n} file${n === 1 ? '' : 's'}`));
    // A folder's ⋯: a folder inside it, its name, and deleting it.
    const rename = async () => {
      const name = (await askText('Folder name', f.name) || '').trim().slice(0, 60);
      if (name) { f.name = name; await L.save(); L.redraw(); }
    };
    const remove = async () => {
      const files = L.filesIn(id), subs = L.subfolders(id), up = L.parentOf(f);
      const what = [files.length && `${files.length} file${files.length > 1 ? 's' : ''}`, subs.length && `${subs.length} folder${subs.length > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
      if (what && !await ask(`Delete the folder "${f.name}"? Its ${what} move to ${up ? `"${L.folderById(up).name}"` : '"Not in a folder"'}. No files are deleted.`)) return;
      for (const i of files) i.folder = up;
      for (const s of subs) s.parent = up;
      L.folders = L.folders.filter(x => x !== f);
      closed.delete(id); saveClosed();
      await L.save(); L.redraw();
    };
    // Files picked from the computer go straight into this folder (beside the canvas, on a canvas's page).
    const addHere = () => chooseFiles(files => addFiles(L, files, id, o.canvas || null));
    const more = moreMenu([['Add files here…', addHere], ['+ Folder inside', () => newFolder(L, id)], ['Rename', rename], ['Delete folder', remove, true]], `More for the folder ${f.name}`);
    more.classList.add('res-folder-more');
    head.append(more);
    head.addEventListener('dragstart', e => { e.stopPropagation(); e.dataTransfer.setData(FOLDER_TYPE, L.key + '#' + id); e.dataTransfer.effectAllowed = 'move'; sec.classList.add('dragging'); });
    head.addEventListener('dragend', () => sec.classList.remove('dragging'));
    sec.append(head);
  }
  if (!shut) {
    const files = L.filesIn(id, filter), subs = L.subfolders(id).filter(s => !narrowed(o) || L.countAll(s.id, filter) > 0);
    if (o.sort) files.sort(o.sort);
    if (!f && files.length) sec.append(el('h3', { class: 'res-loose-h' }, 'Not in a folder'));
    const ul = el('ul', { class: 'files res-list' });
    for (const it of files) ul.append(libRow(L, it, keep, o));
    if (f && !files.length && !subs.length) ul.append(el('li', { class: 'muted res-drop-hint' }, 'Empty. Drag files or folders here.'));
    if (ul.children.length) sec.append(ul);
    for (const s of subs) sec.append(folderSection(L, s.id, keep, o));
    if (!f && !files.length && L.folders.length) sec.append(el('p', { class: 'muted res-drop-hint' }, 'Drag a file or folder down here to take it out of its folder.'));
  }
  // Only the innermost folder under the pointer takes the drop.
  const mine = e => e.target.closest && e.target.closest('.res-folder') === sec;
  const kinds = e => [...e.dataTransfer.types];
  sec.addEventListener('dragover', e => {
    const t = kinds(e);
    if (!(t.includes(RES_TYPE) || t.includes(FOLDER_TYPE) || t.includes('Files'))) return;
    if (!mine(e)) { sec.classList.remove('drop-here'); return; }
    e.preventDefault();
    sec.classList.add('drop-here');
  });
  sec.addEventListener('dragleave', e => { if (!sec.contains(e.relatedTarget)) sec.classList.remove('drop-here'); });
  sec.addEventListener('drop', async e => {
    if (!mine(e)) return;
    for (const x of $$('.drop-here')) x.classList.remove('drop-here');
    const t = kinds(e);
    e.preventDefault();
    e.stopPropagation();                      // the page's own drop (files to "Not in a folder") stays out of it
    const [key, oid] = String(e.dataTransfer.getData(t.includes(FOLDER_TYPE) ? FOLDER_TYPE : RES_TYPE)).split('#');
    if (t.includes(FOLDER_TYPE)) {
      const moving = key === L.key && L.folderById(oid);
      if (!moving || L.parentOf(moving) === id) return;
      if (id && L.within(id, moving.id)) { toast("A folder can't go inside itself."); return; }
      moving.parent = id;
      if (id) closed.delete(id);
    } else if (t.includes(RES_TYPE) && key !== L.key) {
      // A classroom's file dropped into Your resources: a copy goes in this folder.
      const SL = L === R && libByKey(key), si = SL && SL.byId(oid);
      if (si) await toResources(SL, si, id);
      // A resource dropped into a classroom's files: a copy goes in this folder.
      else if (L !== R && key === R.key && R.byId(oid)) await resToClass(L, R.byId(oid), id, o.canvas);
      return;
    } else if (t.includes(RES_TYPE)) {
      const it = key === L.key && L.byId(oid);
      if (!it || L.folderOf(it) === id) return;
      it.folder = id;
      if (id) closed.delete(id);
    } else if (e.dataTransfer.files.length) {
      addFiles(L, e.dataTransfer.files, id, o.canvas);
      return;
    } else return;
    saveClosed();
    await L.save(); L.redraw();
  });
  return sec;
}
function libRow(L, it, keep, o, where = false) {
  const li = el('li', { class: 'file-row res-row' + (isStack(it) ? ' stack-row' : ''), draggable: 'true' });
  li.addEventListener('dragstart', e => { shared.draggingRes = { L, it }; e.dataTransfer.setData(RES_TYPE, L.key + '#' + it.id); e.dataTransfer.effectAllowed = 'move'; li.classList.add('dragging'); });
  li.addEventListener('dragend', () => { shared.draggingRes = null; li.classList.remove('dragging'); });
  // Another file of the same library dropped on this one stacks onto it.
  const other = e => shared.draggingRes && shared.draggingRes.L === L && shared.draggingRes.it !== it && [...e.dataTransfer.types].includes(RES_TYPE);
  li.addEventListener('dragover', e => {
    if (!other(e)) return;
    e.preventDefault();
    e.stopPropagation();
    for (const x of $$('.drop-here')) x.classList.remove('drop-here');
    li.classList.add('stack-here');
  });
  li.addEventListener('dragleave', e => { if (!li.contains(e.relatedTarget)) li.classList.remove('stack-here'); });
  li.addEventListener('drop', e => {
    if (!other(e)) return;
    e.preventDefault();
    e.stopPropagation();
    li.classList.remove('stack-here');
    stackOnto(L, it, shared.draggingRes.it);
  });
  const th = el('button', { type: 'button', class: 'res-thumb', title: `Preview ${it.name}`, 'aria-label': `Preview ${it.name}` });
  thumbInto(th, L, it, keep);
  th.addEventListener('click', () => openPreview(L, it));
  const name = el('button', { type: 'button', class: 'res-name', title: 'Preview and tag' }, it.name);
  name.addEventListener('click', () => openPreview(L, it));
  // Two lines: the name and its tags, then where it's from and what can be done with it.
  const main = el('div', { class: 'res-main' }), top = el('div', { class: 'res-top' }), acts = el('div', { class: 'res-acts' });
  main.append(top, acts);
  top.append(name);
  if (where) top.append(el('span', { class: 'muted res-where' }, L.folderOf(it) ? `in ${L.folderPath(it.folder)}` : 'Not in a folder'));
  if (tagsOf(it).length) {
    const tg = el('div', { class: 'res-tags' });
    for (const t of tagsOf(it)) {
      const b = el('button', { type: 'button', class: 'res-tag', title: `Show everything tagged "${t}"` }, t);
      b.addEventListener('click', () => { if (o.q) { o.q.value = t; drawLib(L, o); o.q.focus(); } });
      tg.append(b);
    }
    top.append(tg);
  }
  // What can be done with it, behind ⋯: tags, rename, keep as a resource, unstack, move to a folder, remove.
  const remove = async () => {
    const n = partsOf(it).length;
    if (L === R) {
      if (!await ask(`Remove "${it.name}"${n > 1 ? ` (a stack of ${n} files)` : ''} from your resources?${partsOf(it).some(p => p.from) ? ' Files from a classroom stay in that classroom, if it is still there.' : ''}`)) return;
    } else if (!await ask(`Delete "${it.name}"${n > 1 ? ` (a stack of ${n} files)` : ''} from this classroom's folder for good? Anything already on a board stays there.${resOfItem(L, it) ? ' Your copy in resources stays too.' : ''}`)) return;
    await dropItem(L, it);
    await L.save(); L.redraw();
  };
  const move = elWith('select', { 'aria-label': `Folder for ${it.name}`, class: 'more-select' },
    el('option', { value: '' }, 'Not in a folder'), ...L.folderList().map(({ f, depth }) => el('option', { value: f.id }, '  '.repeat(depth) + f.name)));
  move.value = L.folderOf(it) || '';
  move.addEventListener('change', async () => { closeMenus(); it.folder = move.value || null; await L.save(); L.redraw(); });
  const items = [['Tags', () => openPreview(L, it)], ['Rename', () => renameItem(L, it)]];
  if (L !== R) {
    const on = !!resOfItem(L, it);
    items.push([on ? 'Take out of resources' : 'Keep as a resource', async () => {
      try { await setItemResource(L, it, !on); } catch { toast('Could not copy that file.', 4000); }
      L.redraw();
    }]);
  }
  if (isStack(it)) items.push(['Unstack', () => unstack(L, it)]);
  items.push(elWith('label', { class: 'more-item more-pick' }, move));
  items.push([L === R ? 'Remove from resources' : 'Delete this file', remove, true]);
  const more = moreMenu(items, `More for ${it.name}`);
  more.classList.add('res-more');
  li.append(el('span', { class: 'drag', 'aria-hidden': 'true' }, '⠿'), th, main);
  acts.append(el('span', { class: 'muted file-size' }, placeOf(L, it)));
  if (!isClip(it)) acts.append(qtCheck(L, it));
  if (L !== R && resOfItem(L, it)) acts.append(el('span', { class: 'res-kept', title: 'A copy is with your resources' }, 'Resource'));
  li.append(more);
  return li;
}
export async function newFolder(L, parent = null) {
  const n = (await askText(parent ? `Name the new folder inside "${L.folderById(parent).name}"` : 'Name the new folder', '') || '').trim().slice(0, 60);
  if (!n) return;
  L.folders.push({ id: B.randCode(8), name: n, parent, created: Date.now() });
  if (parent) { closed.delete(parent); saveClosed(); }
  await L.save();
  L.redraw();
}

// Files from the computer: pictures and PDFs (what a board can show). Into your resources (as copies), or into a
// classroom: beside a canvas (canvas) or in the classroom's own files folder.
const boardable = f => /^image\/(png|jpeg|gif|webp|bmp|svg\+xml)$/.test(f.type) || f.type === 'application/pdf' || isPdfName(f.name);
let adding = Promise.resolve();
export function addFiles(L, files, folder = null, canvas = null) {
  const raw = [...files];
  if (!raw.some(f => boardable(f) || B.isHeic(f))) { toast('Only pictures and PDFs can be added.', 4000); return; }
  // One drop at a time, so two never pick the same file name.
  adding = adding.then(async () => {
    $('#home-drop').hidden = true;
    // iPhone photos (HEIC) are kept as JPEGs, which every browser can show.
    const conv = await B.convertHeic(raw, toast), ok = conv.filter(f => f && boardable(f)), skipped = raw.filter(f => !boardable(f) && !B.isHeic(f)).length;
    if (!ok.length) return;
    toast(`Adding ${ok.length} file${ok.length > 1 ? 's' : ''}…`, 60000);
    let added = 0;
    const fresh = [];
    try {
      const d = L === R ? await dirPath('resources') : await partDir(L.c.code, canvas, true);
      for (const f of ok) {
        const name = await freeName(d, f.name || 'picture');
        await writeFile(d, name, f);
        const it = { id: B.randCode(8), file: name, name: f.name || name, size: f.size, folder, added: Date.now() };
        if (L !== R && canvas) it.canvas = canvas;
        L.items.push(it);
        fresh.push(it);
        added++;
      }
    } catch { /* reported below */ }
    await L.save();
    L.redraw();
    const where = folder ? ` to "${L.folderPath(folder)}"` : '';
    toast(added < ok.length ? `Added ${added} of ${ok.length}. Could not save the rest to your folder.`
      : `Added ${added} ${L === R ? 'resource' : 'file'}${added > 1 ? 's' : ''}${where}.${skipped ? ` Skipped ${skipped} that ${skipped > 1 ? "aren't" : "isn't a"} picture${skipped > 1 ? 's or PDFs' : ' or PDF'}.` : ''}`, 4500);
    tagNew(L, fresh);
  });
}
// Pick files with the browser's own chooser.
export function chooseFiles(then) {
  const inp = el('input', { type: 'file', multiple: '', accept: 'image/*,.heic,.heif,application/pdf,.pdf' });
  inp.addEventListener('change', () => { if (inp.files.length) then(inp.files); });
  inp.click();
}
// While files are dragged over the dashboard: on Home, a classroom or a canvas, a hint where they'll go;
// elsewhere, the browser mustn't open them.
function dropTarget() {
  if (!$('#res-view').hidden) return { L: R, text: 'Drop pictures or PDFs to add them to your resources.' };
  if (shared.current && !$('#class-view').hidden) return { L: classLibs.get(shared.current.code), text: `Drop pictures or PDFs to add them to ${nameOf(shared.current)}.` };
  if (shared.current && shownCanvas && !$('#canvas-view').hidden) return { L: classLibs.get(shared.current.code), canvas: shownCanvas.id, text: `Drop pictures or PDFs to add them to this whiteboard.` };
  return null;
}
export function wireFileDrop() {
  let hideT;
  const isFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files') && ![...e.dataTransfer.types].includes(RES_TYPE);
  addEventListener('dragover', e => {
    if ($('#dash').hidden || !isFiles(e)) return;
    e.preventDefault();
    const t = dropTarget();
    e.dataTransfer.dropEffect = t && t.L ? 'copy' : 'none';
    $('#home-drop').hidden = !(t && t.L);
    if (t) $('#home-drop-text').textContent = t.text;
    clearTimeout(hideT); hideT = setTimeout(() => { $('#home-drop').hidden = true; }, 200);
  });
  addEventListener('drop', e => {
    if ($('#dash').hidden || !isFiles(e)) return;
    e.preventDefault();
    $('#home-drop').hidden = true;
    const t = dropTarget();
    if (t && t.L && e.dataTransfer.files.length) addFiles(t.L, e.dataTransfer.files, null, t.canvas || null);
  });
}
// Home: your resources.
// Your resources: questions cut from files are kept apart, not shown here.
export function renderResources() {
  const v = stView('res'), sorter = stSorter(v);
  mountLib(R, { box: $('#res-folders'), q: $('#res-q'), none: $('#res-none'), pool: 'home-res', keepQ: true,
    filter: it => !isClip(it) && stMatch({ ...v, q: '' }, R, it), narrow: !!(v.code || v.qt), sort: (a, b) => sorter({ it: a }, { it: b }) });
  $('#str-n').textContent = String(R.items.filter(it => !isClip(it)).length);
}

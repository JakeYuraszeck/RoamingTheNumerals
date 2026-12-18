// Libraries: your resources, and each classroom's files
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { freeName, readStacks, STACKS } from './skills-panel.js?v=51';
import { B, toast } from './core.js?v=51';
import { data, dirIn, dirPath, listDir, readJson, writeFile, writeJson } from './folder.js?v=51';
import { classDir } from './classrooms.js?v=51';
import { listCanvases } from './canvases.js?v=51';
import { dropThumb, tagNew } from './previews.js?v=51';
import { tagsOf } from './tags.js?v=51';
import { inWork, renderStationsSoon } from './resources.js?v=51';

// ---------- libraries: your resources, and each classroom's files ----------
// A library is files (or stacks of files, paged through as one picture on a board) sorted into folders, folders
// inside folders, with tags. Your resources keep copies in Classroom Data/resources (resources.json lists them).
// A classroom's files stay where they were added: beside a canvas (its uploads folder) or in the classroom's own
// files folder; files.json lists them, their folders and tags. Every canvas's files are the classroom's files, so a
// classroom and its canvases share one set of folders.
// An item is one file, or a stack: its parts, in order (its own file is the first part's). A part may remember the
// PDF pages last chosen from it (pick, like "1-5, 9"), so the chooser starts from those.
const PART_KEYS = ['file', 'name', 'size', 'from', 'canvas', 'pick'];
export const partsOf = it => (Array.isArray(it.parts) && it.parts.length ? it.parts : [Object.fromEntries(PART_KEYS.filter(k => it[k] != null).map(k => [k, it[k]]))]);
export const isStack = it => partsOf(it).length > 1;
export const isPdfName = n => /\.pdf$/i.test(n);
export const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
// Chosen PDF pages live on the part of a stack, or on a single file's item.
export const setPick = (it, p, v) => { if (Array.isArray(it.parts) && it.parts.length) p.pick = v; else it.pick = v; };
function makeLib(cfg) {
  const L = { folders: [], items: [], views: new Set(), ...cfg };
  L.folderById = id => (id && L.folders.find(f => f.id === id)) || null;
  L.parentOf = f => (L.folderById(f.parent) ? f.parent : null);
  L.folderOf = it => (L.folderById(it.folder) ? it.folder : null);
  L.subfolders = id => L.folders.filter(f => L.parentOf(f) === id).sort(byName);
  L.filesIn = (id, keep = () => true) => L.items.filter(i => L.folderOf(i) === id && keep(i)).sort((a, b) => (a.added || 0) - (b.added || 0));
  L.countAll = (id, keep) => L.filesIn(id, keep).length + L.subfolders(id).reduce((n, f) => n + L.countAll(f.id, keep), 0);
  // "Algebra › Factoring"
  L.folderPath = id => {
    const names = [], seen = new Set();
    for (let f = L.folderById(id); f && !seen.has(f.id); f = L.folderById(L.parentOf(f))) { seen.add(f.id); names.unshift(f.name); }
    return names.join(' › ');
  };
  // Is folder id inside (or the same as) folder outer?
  L.within = (id, outer) => {
    const seen = new Set();
    for (let f = L.folderById(id); f && !seen.has(f.id); f = L.folderById(L.parentOf(f))) { if (f.id === outer) return true; seen.add(f.id); }
    return false;
  };
  // Every folder, top to bottom, each after the folder it's in.
  L.folderList = () => {
    const out = [];
    const walk = (pid, depth) => { for (const f of L.subfolders(pid)) { out.push({ f, depth }); walk(f.id, depth + 1); } };
    walk(null, 0);
    return out;
  };
  L.byId = id => L.items.find(i => i.id === id);
  // Everywhere this library is showing, drawn again.
  L.redraw = () => { for (const v of [...L.views]) { if (v.alive()) v.draw(); else L.views.delete(v); } };
  return L;
}
export const libByKey = key => (key === R.key ? R : [...classLibs.values()].find(L => L.key === key) || null);

// Your resources.
export async function partFile(name) {
  try { return await (await (await dirPath('resources')).getFileHandle(name)).getFile(); } catch { return null; }
}
export const R = makeLib({
  key: 'res', what: 'resource',
  async save() { try { await writeJson(data, 'resources.json', { folders: R.folders, items: R.items, held: R.held, canvases: R.canvases }); } catch { toast('Could not save your resources list.', 5000); } },
  file: p => partFile(p.file),
  previews: () => dirPath('resource-previews'),
  ref: p => 'res:' + p.file,
  async forgetFiles(parts) { const d = await dirPath('resources'); for (const p of parts) await d.removeEntry(p.file).catch(() => {}); },
});
export async function loadRes() {
  const r = await readJson(data, 'resources.json', null) || {};
  R.folders = Array.isArray(r.folders) ? r.folders : [];
  R.items = Array.isArray(r.items) ? r.items : [];
  // Taken out of Your resources while in the work station: kept (with their files) for the work station only.
  R.held = Array.isArray(r.held) ? r.held : [];
  // Canvases saved as resources: a copy of each kept in resources/canvases/<id>.
  R.canvases = Array.isArray(r.canvases) ? r.canvases.filter(z => z && typeof z.id === 'string') : [];
}
R.held = []; R.canvases = [];
R.byId = id => R.items.find(i => i.id === id) || R.held.find(i => i.id === id);

// A classroom's files.
export const classLibs = new Map();           // code -> library
// Where a classroom file is kept: beside its canvas, or in the classroom's own files folder.
export async function partDir(code, canvas, create = false) {
  const d = await dirIn(await dirPath('classrooms'), code, false);
  if (!canvas) return dirIn(d, 'files', create);
  return dirIn(await dirIn(await dirIn(d, 'canvases', false), canvas, false), 'uploads', create);
}
export async function classLib(c, sync = false) {
  let L = classLibs.get(c.code);
  if (!L) {
    L = makeLib({
      key: 'c:' + c.code, what: 'file', c, names: new Map(),
      async save() { try { await writeJson(await classDir(c.code), 'files.json', { folders: L.folders, items: L.items }); } catch { toast('Could not save the list of files.', 5000); } },
      async file(p) { try { return await (await (await partDir(c.code, p.canvas)).getFileHandle(p.file)).getFile(); } catch { return null; } },
      previews: () => dirPath('classrooms', c.code, 'file-previews'),
      ref: p => 'cf:' + (p.canvas || '') + '|' + p.file,
      async forgetFiles(parts) { for (const p of parts) { try { await (await partDir(c.code, p.canvas)).removeEntry(p.file); } catch { /* already gone */ } } },
    });
    const j = await readJson(await classDir(c.code), 'files.json', null) || {};
    L.folders = Array.isArray(j.folders) ? j.folders : [];
    L.items = Array.isArray(j.items) ? j.items : [];
    classLibs.set(c.code, L);
    sync = true;
  }
  if (sync) await syncClassLib(L);
  return L;
}
export const splitRef = ref => { const s = ref.slice(3), i = s.indexOf('|'); return [s.slice(0, i), s.slice(i + 1)]; };
// Bring the list in line with the folders: files added on a canvas join it (photos added together as one stack),
// and files that are gone (their canvas deleted) leave it. only: just that canvas ('' for the classroom's own).
export async function syncClassLib(L, only = null) {
  const c = L.c, found = new Map(), stacks = [];
  if (only == null) {
    L.names = new Map();
    for (const z of await listCanvases(c.code)) L.names.set(z.id, z.name);
  }
  for (const id of only != null ? [only] : ['', ...L.names.keys()]) {
    let d;
    try { d = await partDir(c.code, id); } catch { continue; }
    for (const { name, h } of await listDir(d)) {
      if (h.kind !== 'file' || name === STACKS) continue;
      const f = await h.getFile();
      found.set(id + '|' + name, { canvas: id, file: name, size: f.size, t: f.lastModified });
    }
    if (id) for (const x of await readStacks(d)) stacks.push({ key: id + '|' + x.id, canvas: id, files: x.files });
  }
  const keyOf = p => (p.canvas || '') + '|' + p.file;
  const inScope = p => only == null || (p.canvas || '') === only;
  let changed = false;
  for (const it of [...L.items]) {
    const ps = partsOf(it), keep = ps.filter(p => !inScope(p) || found.has(keyOf(p)));
    if (keep.length === ps.length) continue;
    changed = true;
    if (!keep.length) forgetItem(L, it); else setParts(L, it, keep);
  }
  const known = new Set(L.items.flatMap(it => partsOf(it).map(keyOf)));
  const stackOf = new Map();
  for (const x of stacks) for (const f of x.files) stackOf.set(x.canvas + '|' + f, x);
  for (const [k, f] of [...found.entries()].filter(([k]) => !known.has(k)).sort((a, b) => a[1].t - b[1].t)) {
    const part = { file: f.file, name: f.file, size: f.size, canvas: f.canvas || null };
    const x = stackOf.get(k), it = x && L.items.find(i => i.stack === x.key);
    if (it) {
      const parts = partsOf(it).concat(part);
      if (parts.every(p => x.files.includes(p.file) && (p.canvas || '') === x.canvas)) parts.sort((p, q) => x.files.indexOf(p.file) - x.files.indexOf(q.file));
      setParts(L, it, parts);
    } else L.items.push({ id: B.randCode(8), ...part, folder: null, added: f.t || Date.now(), ...(x ? { stack: x.key } : {}) });
    changed = true;
  }
  if (changed) await L.save();
}

// Give an item new parts: one part makes it a plain file again; a stack is named after its first file unless renamed.
export function setParts(L, it, parts) {
  const first = parts[0], was = partsOf(it)[0];
  if (first.file !== was.file || (first.canvas || '') !== (was.canvas || '')) dropThumb(L, it);
  if (parts.length === 1) {
    delete it.parts; delete it.named;
    for (const k of PART_KEYS) delete it[k];
    Object.assign(it, first);
    if (!it.name) it.name = first.file;
  } else {
    for (const k of PART_KEYS) if (k !== 'name') delete it[k];
    Object.assign(it, { parts, file: first.file, size: parts.reduce((n, p) => n + (p.size || 0), 0) });
    if (first.canvas) it.canvas = first.canvas;
    if (!it.named) it.name = `${first.name} + ${parts.length - 1} more`;
  }
}
function forgetItem(L, it) {
  L.items = L.items.filter(i => i !== it);
  dropThumb(L, it);
}
// Out of the library for good, with its files (a resource's copies; a classroom's own files).
export async function dropItem(L, it) {
  // A resource in the work station stays there: out of Your resources, but its files are kept.
  if (L === R && inWork(R, it) && !R.held.includes(it)) {
    R.items = R.items.filter(i => i !== it);
    R.held.push(it);
    toast(`"${it.name}" is out of Your resources. It stays in the work station.`, 3500);
    renderStationsSoon();
    return;
  }
  forgetItem(L, it);
  await L.forgetFiles(partsOf(it));
}
// Drop one item onto another: the second joins the end of the first's stack. No file is copied or deleted.
export async function stackOnto(L, target, moving) {
  if (!target || !moving || target === moving) return;
  setParts(L, target, partsOf(target).concat(partsOf(moving)));
  if (tagsOf(moving).length) target.tags = [...new Set([...tagsOf(target), ...tagsOf(moving)])];
  forgetItem(L, moving);
  await L.save(); L.redraw();
  toast(`Stacked: ${partsOf(target).length} files, paged through in order on a board.`, 3000);
}
// A stack back into single files, in the same folder, in the same order.
export async function unstack(L, it) {
  const parts = partsOf(it);
  if (parts.length < 2) return;
  setParts(L, it, [parts[0]]);
  const at = L.items.indexOf(it);
  const rest = parts.slice(1).map((p, i) => ({ id: B.randCode(8), ...p, folder: it.folder, added: (it.added || Date.now()) + i + 1 }));
  L.items.splice(at + 1, 0, ...rest);
  await L.save(); L.redraw();
}
// Folders folded shut (remembered in this browser).
export const closed = new Set((() => { try { return JSON.parse(localStorage.getItem('rtn-teach-res-closed') || '[]'); } catch { return []; } })());
export const saveClosed = () => localStorage.setItem('rtn-teach-res-closed', JSON.stringify([...closed]));

// ---------- a classroom's files as resources ----------
// Ticking Resource on a classroom file copies it (a stack: all of it, as one stacked resource) into your resources.
export const sameFrom = (f, code, canvas, file) => !!f && f.code === code && (f.canvas || '') === (canvas || '') && f.file === file;
const resourceOf = (code, canvas, file) => R.items.find(i => partsOf(i).some(p => sameFrom(p.from, code, canvas, file)));
export function resOfItem(L, it) {
  const ps = partsOf(it), r = resourceOf(L.c.code, ps[0].canvas, ps[0].file);
  return r && partsOf(r).length === ps.length && ps.every(p => resourceOf(L.c.code, p.canvas, p.file) === r) ? r : null;
}
// One file out of resources: the whole resource if it's alone, otherwise just its part of the stack.
async function unresource(code, canvas, file) {
  const it = resourceOf(code, canvas, file);
  if (!it) return;
  const parts = partsOf(it), p = parts.find(x => sameFrom(x.from, code, canvas, file)), rest = parts.filter(x => x !== p);
  if (!rest.length) { await dropItem(R, it); return; }
  setParts(R, it, rest);
  await (await dirPath('resources')).removeEntry(p.file).catch(() => {});
}
// o: { quiet (no tag queue after), folder (where in Your resources) }
export async function setItemResource(L, it, on, o = {}) {
  if (on && resOfItem(L, it)) { if (o.quiet) toast(`"${it.name}" is already in Your resources.`, 2500); return; }
  const ps = partsOf(it);
  for (const p of ps) await unresource(L.c.code, p.canvas, p.file);
  if (on) {
    const d = await dirPath('resources'), parts = [];
    for (const p of ps) {
      const src = await L.file(p);
      if (!src) continue;
      const name = await freeName(d, p.name || p.file);
      await writeFile(d, name, src);
      parts.push({ file: name, name: p.name || p.file, size: src.size, from: { code: L.c.code, canvas: p.canvas || '', file: p.file }, ...(p.pick ? { pick: p.pick } : {}) });
    }
    if (parts.length) {
      const r = { id: B.randCode(8), folder: o.folder || null, added: Date.now() };
      if (it.qtag) r.qtag = true;
      setParts(R, r, parts);
      if (it.named || !isStack(it)) { r.name = it.name; if (it.named) r.named = true; }
      if (tagsOf(it).length) r.tags = tagsOf(it).slice();
      R.items.push(r);
      await R.save(); R.redraw();
      if (o.quiet) { toast(`Added "${r.name}" to Your resources.`, 2500); renderStationsSoon(); return; }
      toast(`"${r.name}" is now a resource. Give it some tags.`, 2500);
      tagNew(R, [r]);
      return;
    }
  }
  await R.save(); R.redraw();
}

// Previews of files
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { isPdfName, isStack, partsOf, R } from './libraries.js?v=50';
import { shared } from './shared.js?v=50';
import { $, B, el, sizeText, toast } from './core.js?v=50';
import { writeFile } from './folder.js?v=50';
import { classrooms, nameOf } from './classrooms.js?v=50';
import { layoutPanels, narrow } from './board-panels.js?v=50';
import { drawBody, qSide } from './file-question.js?v=50';
import { renderTagBar } from './tags-page.js?v=50';
import { isClip } from './resources.js?v=50';
import { urlPool } from './canvas-resources.js?v=50';

// ---------- previews ----------
// A picture is its own preview; a PDF's is a picture of its first page, made once and kept beside the library.
const thumbs = new Map();
export function dropThumb(L, it) {
  thumbs.delete(L.key + '/' + it.id);
  delete it.pages;
  Promise.resolve(L.previews()).then(d => d.removeEntry(it.id + '.webp')).catch(() => {});
}
function libThumb(L, it) {
  const k = L.key + '/' + it.id;
  if (!thumbs.has(k)) thumbs.set(k, (async () => {
    const p = partsOf(it)[0], f = await L.file(p);
    if (!f || !isPdfName(p.file)) return f;
    const pd = await L.previews();
    try { return await (await pd.getFileHandle(it.id + '.webp')).getFile(); } catch { /* not made yet */ }
    try {
      const { blob, pages } = await B.pdfCover(f, 360);
      await writeFile(pd, it.id + '.webp', blob);
      if (it.pages !== pages) { it.pages = pages; L.save(); }
      return blob;
    } catch { return null; }
  })());
  return thumbs.get(k);
}
// As a background, never an <img>: a dragged <img> also carries the picture as a file, and the board would add it twice.
export function thumbInto(box, L, it, keep) {
  if (isPdfName(it.file || '')) box.append(el('span', { class: 'file-kind thumb-tag' }, 'PDF'));
  if (isStack(it)) { box.classList.add('stacked'); box.append(el('span', { class: 'stack-count', title: `${partsOf(it).length} files` }, String(partsOf(it).length))); }
  libThumb(L, it).then(b => { if (b) { box.style.backgroundImage = `url("${keep(URL.createObjectURL(b))}")`; box.classList.add('has-pic'); } });
}
// Where a classroom file came from: "Classroom" or the canvas's name.
export const placeOf = (L, it) => {
  if (L === R && isClip(it)) return 'Question';
  if (L === R && it.made) return 'Made here';
  if (L === R) return isStack(it) ? `Stack of ${partsOf(it).length}` : it.from && classrooms.get(it.from.code) ? nameOf(classrooms.get(it.from.code)) : it.from ? '' : 'From your computer';
  const cvs = [...new Set(partsOf(it).map(p => p.canvas || ''))];
  const one = cv => (cv ? L.names.get(cv) || 'A whiteboard' : 'Classroom');
  return (isStack(it) ? `Stack of ${partsOf(it).length} · ` : '') + (cvs.length > 1 ? `${cvs.length} whiteboards` : one(cvs[0]));
};

// The whole file, large: a picture as it is, a PDF in the browser's own viewer.
// A stack shows one file at a time, with arrows to page through it.
// A queue of new resources to label, one after another (after a drop on Home, or ticking Resource).
shared.pvQueue = null; shared.pvItem = null; shared.pvLib = null; shared.pvDirty = false;
export function tagNew(L, items) {
  items = items.filter(Boolean);
  if (!items.length) return;
  shared.pvQueue = { L, list: items, at: 0 };
  openPreview(L, items[0]);
}
export async function openPreview(L, it, at = 0) {
  if (shared.pvQueue && (shared.pvQueue.L !== L || shared.pvQueue.list[shared.pvQueue.at] !== it)) shared.pvQueue = null;
  const parts = partsOf(it), n = parts.length;
  at = Math.max(0, Math.min(n - 1, at));
  const part = parts[at];
  const f = await L.file(part);
  if (!f) { toast('That file is missing from your folder.'); return; }
  const keep = urlPool('preview'), url = keep(URL.createObjectURL(f)), pdf = isPdfName(part.file);
  $('#pv-name').textContent = it.name;
  // Opened from a canvas: add it to the board from here (a PDF's pages are chosen first).
  const tb = $('#pv-to-board');
  tb.hidden = !(shared.boardCanvas && $('#dash').hidden);
  tb.textContent = parts.some(p => isPdfName(p.file || '')) ? 'Choose pages for the board…' : 'Add to the board';
  const where = L.folderPath(it.folder);
  const kind = pdf ? `PDF${n === 1 && it.pages ? ` · ${it.pages} page${it.pages > 1 ? 's' : ''}` : ''}` : 'Picture';
  const place = L === R ? '' : part.canvas ? `from ${L.names.get(part.canvas) || 'a whiteboard'}` : 'added to the classroom';
  $('#pv-meta').textContent = [n > 1 ? `Stack of ${n} · ${part.name}` : kind, sizeText(f.size), place, where && `in ${where}`].filter(Boolean).join(' · ');
  const nav = $('#pv-nav');
  nav.hidden = n < 2;
  if (n > 1) {
    $('#pv-page').textContent = `${at + 1} / ${n}`;
    $('#pv-prev').disabled = at === 0;
    $('#pv-next').disabled = at === n - 1;
    $('#pv-prev').onclick = () => openPreview(L, it, at - 1);
    $('#pv-next').onclick = () => openPreview(L, it, at + 1);
  }
  // On a whiteboard (not on a phone-sized window) it docks over the right-hand panels, two panels wide, and the
  // board stays free to see and write on; there it is only a viewer, with no tagging. Elsewhere it is the big
  // preview in front of everything.
  const dock = pvDockable();
  if (!shared.pvBase || shared.pvBase.it !== it || dock) { shared.pvSel = null; shared.pvQ = false; }
  const samePart = shared.pvBase && shared.pvBase.it === it && shared.pvBase.at === at;
  shared.pvBase = { L, it, at, f, url, pdf, name: part.name, page: samePart ? shared.pvBase.page : 0 };
  drawBody();
  $('#pv-open').href = url;
  $('#pv-dl').href = url;
  $('#pv-dl').download = part.name;
  $('#pv-queue').hidden = !shared.pvQueue;
  $('#pv-next-new').hidden = !shared.pvQueue;
  if (shared.pvQueue) {
    const last = shared.pvQueue.at === shared.pvQueue.list.length - 1;
    $('#pv-queue').textContent = `New file ${shared.pvQueue.at + 1} of ${shared.pvQueue.list.length}`;
    $('#pv-next-new').textContent = last ? 'Done' : 'Next file ›';
  }
  const fresh = shared.pvItem !== it;
  shared.pvItem = it; shared.pvLib = L;
  if (fresh) $('#pv-tag-q').value = '';
  qSide();
  renderTagBar();
  const d = $('#preview');
  if (d.open && d.classList.contains('docked') !== dock) d.close();      // reopened the other way just below
  d.classList.toggle('docked', dock);
  if (!d.open) { if (dock) d.show(); else d.showModal(); }
  layoutPanels();
  if (fresh && !dock) $('#pv-tag-q').focus();
}
const pvDockable = () => !!(shared.boardCanvas && $('#dash').hidden) && !narrow();

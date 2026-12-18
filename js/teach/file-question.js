// A question out of a file
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './previews.js?v=50';
import { shared } from './shared.js?v=50';
import { $, $$, ask, askText, B, el, elWith, toast } from './core.js?v=50';
import { dirPath, writeFile } from './folder.js?v=50';
import { freeName } from './skills-panel.js?v=50';
import { dropItem, isStack, partsOf, R, resOfItem } from './libraries.js?v=50';
import { tagsOf } from './tags.js?v=50';
import { renderTagBar } from './tags-page.js?v=50';
import { clipsOf, isClip } from './resources.js?v=50';
import { urlPool } from './canvas-resources.js?v=50';

// ---------- a question out of a file ----------
// Box select or Free select in the preview: drag a box (or draw around) a question on a picture or a PDF page, and
// it's saved as a picture resource of its own (in the file's folder when the file is a resource), ready for its tags.
shared.pvBase = null; shared.pvSel = null; shared.pvDraw = 0; shared.pvQ = false;
export async function drawBody() {
  const b = shared.pvBase, body = $('#pv-body'), run = ++shared.pvDraw;
  if (!b) return;
  for (const x of $$('#pv-select .seg')) x.setAttribute('aria-pressed', String(x.dataset.mode === shared.pvSel));
  body.classList.toggle('selecting', !!shared.pvSel);
  if (!shared.pvSel) { $('#pv-q-pages').hidden = true; body.replaceChildren(b.pdf ? el('iframe', { src: b.url, title: b.name }) : el('img', { src: b.url, alt: b.name })); return; }
  let src = b.url, pages = 1;
  if (b.pdf) {
    if (!body.querySelector('.pv-stage')) body.replaceChildren(el('p', { class: 'pv-wait' }, 'Opening the page…'));
    else body.classList.add('pv-loading');
    try {
      const r = await B.pdfPage(b.f, b.page, 1600);
      if (run !== shared.pvDraw) return;
      pages = r.pages;
      src = urlPool('pv-page')(URL.createObjectURL(r.blob));
    } catch { if (run === shared.pvDraw) body.replaceChildren(el('p', { class: 'pv-wait' }, 'Could not open this PDF page.')); return; }
    finally { if (run === shared.pvDraw) body.classList.remove('pv-loading'); }
    // The next page, ready before it's asked for.
    if (b.page + 1 < pages) B.pdfPage(b.f, b.page + 1, 1600).catch(() => {});
  }
  const img = el('img', { src, alt: b.name, draggable: 'false' });
  const layer = el('canvas', { class: 'pv-sel-layer', 'aria-label': shared.pvSel === 'box' ? 'Drag a box around a question' : 'Draw around a question' });
  // Page turning sits in the side, under Box select and Free select.
  const pgs = $('#pv-q-pages');
  pgs.hidden = !(b.pdf && pages > 1);
  if (!pgs.hidden) {
    const prev = el('button', { type: 'button', class: 'chip', 'aria-label': 'Previous page' }, '‹');
    const next = el('button', { type: 'button', class: 'chip', 'aria-label': 'Next page' }, '›');
    prev.disabled = b.page === 0; next.disabled = b.page >= pages - 1;
    prev.addEventListener('click', () => { b.page--; drawBody(); });
    next.addEventListener('click', () => { b.page++; drawBody(); });
    pgs.replaceChildren(prev, el('span', {}, `Page ${b.page + 1} of ${pages}`), next);
  }
  body.replaceChildren(elWith('div', { class: 'pv-stage' }, img, layer));
  wireSelect(img, layer);
}
function wireSelect(img, layer) {
  const ctx = layer.getContext('2d');
  let pts = null, rect = null;
  const fit = () => {
    const r = layer.getBoundingClientRect(), d = devicePixelRatio || 1;
    layer.width = Math.round(r.width * d); layer.height = Math.round(r.height * d);
    ctx.setTransform(d, 0, 0, d, 0, 0);
    return r;
  };
  const at = e => [Math.max(0, Math.min(rect.width, e.clientX - rect.left)), Math.max(0, Math.min(rect.height, e.clientY - rect.top))];
  const trace = (c, list, k = 1, ox = 0, oy = 0) => {
    c.beginPath();
    if (shared.pvSel === 'box') {
      const [a, b] = list[0], [x, y] = list[list.length - 1];
      c.rect((Math.min(a, x) - ox) * k, (Math.min(b, y) - oy) * k, Math.abs(x - a) * k, Math.abs(y - b) * k);
    } else {
      list.forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo']((x - ox) * k, (y - oy) * k));
      c.closePath();
    }
  };
  const clear = () => ctx.clearRect(0, 0, rect ? rect.width : layer.width, rect ? rect.height : layer.height);
  const paint = () => {
    clear();
    if (!pts || pts.length < 2) return;
    ctx.fillStyle = 'rgba(24,22,48,.32)';
    ctx.fillRect(0, 0, rect.width, rect.height);
    ctx.save(); ctx.globalCompositeOperation = 'destination-out'; trace(ctx, pts); ctx.fill(); ctx.restore();
    ctx.lineWidth = 2; ctx.strokeStyle = '#980453'; ctx.setLineDash([7, 5]); trace(ctx, pts); ctx.stroke(); ctx.setLineDash([]);
  };
  layer.addEventListener('pointerdown', e => {
    if (e.button) return;
    e.preventDefault();
    rect = fit(); pts = [at(e)];
    try { layer.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
  });
  layer.addEventListener('pointermove', e => {
    if (!pts) return;
    const p = at(e);
    if (shared.pvSel === 'box') pts = [pts[0], p]; else pts.push(p);
    paint();
  });
  layer.addEventListener('pointercancel', () => { pts = null; clear(); });
  layer.addEventListener('pointerup', async () => {
    if (!pts) return;
    const got = pts; pts = null;
    const xs = got.map(p => p[0]), ys = got.map(p => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
    if (got.length < 2 || x1 - x0 < 12 || y1 - y0 < 12) { clear(); return; }
    // Cut at the picture's full size; outside a free selection is white.
    const k = img.naturalWidth / rect.width, w = Math.max(1, Math.round((x1 - x0) * k)), h = Math.max(1, Math.round((y1 - y0) * k));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
    if (shared.pvSel === 'free') { trace(x, got, k, x0, y0); x.clip(); }
    x.drawImage(img, x0 * k, y0 * k, w, h, 0, 0, w, h);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    if (blob) await saveClip(blob);
    clear();
  });
}
// One question saved at a time, so two quick selections never take the same number or file name.
let clipSaving = Promise.resolve();
function saveClip(blob) {
  const b = shared.pvBase;
  if (!b) return clipSaving;
  clipSaving = clipSaving.then(() => saveClipNow(b, blob));
  return clipSaving;
}
async function saveClipNow(b, blob) {
  try {
    const d = await dirPath('resources');
    const base = String(b.name || b.it.name || 'File').replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 60);
    const n = clipsOf(b.L, b.it).length + 1;
    const file = await freeName(d, `${base} question ${n}.png`);
    await writeFile(d, file, blob);
    const src = b.L === R ? b.it : resOfItem(b.L, b.it);
    const r = { id: B.randCode(8), folder: src ? R.folderOf(src) : null, added: Date.now(), file, name: `${base} · question ${n}`, size: blob.size,
      clipOf: { lib: b.L.key, id: b.it.id, part: b.at, ...(b.pdf ? { page: b.page + 1 } : {}) } };
    R.items.push(r);
    await R.save(); R.redraw();
    shared.pvDirty = true;
    renderClips();
    showClip(r);
    toast(`Saved "${r.name}". Give it its tags.`, 2200);
  } catch { toast('Could not save that question.', 4000); }
}
// The side of the preview: the file's tags, with a Tag questions button above them. Tag questions turns on Box
// select and lists the file's questions (drag to reorder, × to delete); a chosen question shows large, with its tags.
export function qMode(on) {
  shared.pvQ = !!on && !!shared.pvBase;
  shared.pvSel = shared.pvQ ? shared.pvSel || 'box' : null;
  if (!shared.pvQ && shared.pvBase) { shared.pvItem = shared.pvBase.it; shared.pvLib = shared.pvBase.L; $('#pv-tag-q').value = ''; renderTagBar(); }
  drawBody(); qSide();
}
export function qSide() {
  const on = shared.pvQ, clip = on && shared.pvItem && shared.pvItem.clipOf ? shared.pvItem : null, n = shared.pvBase ? clipsOf(shared.pvBase.L, shared.pvBase.it).length : 0;
  $('#preview').classList.toggle('qmode', on);
  $('#pv-q-open').hidden = on || !shared.pvBase || isClip(shared.pvBase.it);
  $('#pv-q-count').hidden = !n;
  $('#pv-q-count').textContent = `${n} tagged`;
  $('#pv-q').hidden = !on;
  $('#pv-tagbox').hidden = on;
  $('#pv-tags-h').textContent = 'Tags';
  $('#pv-tagpane').hidden = !on;
  renderClips();
}
export function showClip(r) {
  shared.pvItem = r; shared.pvLib = R;
  $('#pv-tag-q').value = '';
  // On another page of the PDF: go there.
  if (shared.pvBase && shared.pvBase.pdf && r.clipOf.page && r.clipOf.page - 1 !== shared.pvBase.page && (r.clipOf.part || 0) === shared.pvBase.at) { shared.pvBase.page = r.clipOf.page - 1; drawBody(); }
  qSide(); renderTagBar();
  $('#pv-tag-q').focus({ preventScroll: true });
  const li = $('#pv-clips-list .pv-q-item.on');
  if (li) li.scrollIntoView({ block: 'nearest' });
}
function unpickClip() {
  if (!shared.pvBase) return;
  shared.pvItem = shared.pvBase.it; shared.pvLib = shared.pvBase.L;
  qSide(); renderTagBar();
}
const CLIP_TYPE = 'application/x-rtn-clip';
// Each question: "Question 1", the question across the whole column, then its tags. The chosen one gets the tag
// search right under it, and the list of tags opens in the column to its right, level with the search.
let tagUI = null;
const tagEls = () => tagUI || (tagUI = ['#pv-chosen', '#pv-no-tags', '#pv-tag-q', '#pv-tag-list'].map(x => $(x)));
export function homeTagUI() {
  const els = tagEls();
  $('#pv-tagbox').append(...els);
  els[3].style.marginTop = els[3].style.maxHeight = '';
}
function placeTagUI() {
  const [chosen, none, q, list] = tagEls(), pane = $('#pv-tagpane');
  const li = shared.pvQ && shared.pvItem && shared.pvItem.clipOf ? $(`#pv-clips-list .pv-q-item[data-id="${shared.pvItem.id}"]`) : null;
  if (!li) {
    homeTagUI();
    pane.replaceChildren(el('p', { class: 'pv-pane-none' }, shared.pvQ && $('#pv-clips-list').children.length ? 'Choose a question to tag it.' : 'Select a question on the page.'));
    return;
  }
  li.querySelector('.pv-q-tags').replaceChildren(chosen, none);
  li.append(q);
  pane.replaceChildren(list);
}
function renderClips() {
  const list = shared.pvBase ? clipsOf(shared.pvBase.L, shared.pvBase.it) : [], ol = $('#pv-clips-list');
  homeTagUI();
  $('#pv-q-none').hidden = list.length > 0;
  const keep = urlPool('pv-clips');
  ol.replaceChildren(...list.map((r, i) => {
    const li = el('li', { class: 'pv-q-item' + (shared.pvItem === r ? ' on' : ''), draggable: 'true' });
    li.dataset.id = r.id;
    const pick = () => (shared.pvItem === r ? unpickClip() : showClip(r));
    const x = el('button', { type: 'button', class: 'x small-x', 'aria-label': `Delete question ${i + 1}`, title: 'Delete' }, '×');
    x.addEventListener('click', e => { e.stopPropagation(); deleteClip(r, i); });
    const head = elWith('div', { class: 'pv-q-head', title: 'Drag to reorder' }, el('span', { class: 'drag', 'aria-hidden': 'true' }, '⠿'), el('b', {}, `Question ${i + 1}`), x);
    head.addEventListener('click', pick);
    const pic = el('button', { type: 'button', class: 'pv-q-pic', 'aria-label': `Tag question ${i + 1}` });
    R.file(partsOf(r)[0]).then(f => { if (f) pic.append(el('img', { src: keep(URL.createObjectURL(f)), alt: `Question ${i + 1}`, draggable: 'false' })); });
    pic.addEventListener('click', pick);
    const tags = el('div', { class: 'pv-q-tags' });
    if (tagsOf(r).length) for (const t of tagsOf(r)) tags.append(el('span', { class: 'res-tag' }, t));
    else tags.append(el('span', { class: 'pv-q-untagged' }, 'No tags yet'));
    li.append(head, pic, tags);
    li.addEventListener('dragstart', e => { e.dataTransfer.setData(CLIP_TYPE, r.id); e.dataTransfer.effectAllowed = 'move'; li.classList.add('dragging'); });
    li.addEventListener('dragend', () => li.classList.remove('dragging'));
    li.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes(CLIP_TYPE)) { e.preventDefault(); li.classList.add('drop-here'); } });
    li.addEventListener('dragleave', e => { if (!li.contains(e.relatedTarget)) li.classList.remove('drop-here'); });
    li.addEventListener('drop', e => { e.preventDefault(); li.classList.remove('drop-here'); moveClip(e.dataTransfer.getData(CLIP_TYPE), r); });
    return li;
  }));
  placeTagUI();
}
// Questions keep their numbers in order: "… · question 1", "… · question 2".
export function renumber(list) {
  list.forEach((r, i) => { r.clipOf.order = i; r.name = r.name.replace(/question \d+$/, `question ${i + 1}`); });
}
async function moveClip(id, onto) {
  if (!shared.pvBase) return;
  const list = clipsOf(shared.pvBase.L, shared.pvBase.it), m = list.find(r => r.id === id);
  if (!m || m === onto) return;
  const from = list.indexOf(m), to = list.indexOf(onto), rest = list.filter(r => r !== m);
  rest.splice(rest.indexOf(onto) + (from < to ? 1 : 0), 0, m);
  renumber(rest);
  await R.save();
  shared.pvDirty = true;
  renderClips();
}
async function deleteClip(r, i) {
  if (!await ask(`Delete question ${i + 1}? Its picture and tags go too.`)) return;
  if (shared.pvItem === r) { shared.pvItem = shared.pvBase.it; shared.pvLib = shared.pvBase.L; }
  await dropItem(R, r);
  renumber(clipsOf(shared.pvBase.L, shared.pvBase.it));
  await R.save(); R.redraw();
  shared.pvDirty = true;
  qSide(); renderTagBar();
}
export async function renameItem(L, it) {
  const n = (await askText(isStack(it) ? 'Name this stack' : 'Name this file (the file itself keeps its name)', it.name) || '').trim().slice(0, 80);
  if (!n || n === it.name) return false;
  it.name = n; it.named = true;
  await L.save(); L.redraw();
  return true;
}

// Canvases kept as resources
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './insights.js?v=51';
import { shared } from './shared.js?v=51';
import { $, $$, ask, askText, B, dateText, el, toast, whenText } from './core.js?v=51';
import { dirIn, dirPath, listDir, readJson, writeFile, writeJson } from './folder.js?v=51';
import { classrooms, nameOf } from './classrooms.js?v=51';
import {
  canvasDir, canvasLink, firstPage, listCanvases, newCanvas, openCanvas, renderCanvases,
} from './canvases.js?v=51';
import { classLib, R, syncClassLib } from './libraries.js?v=51';
import { resToClass } from './resources.js?v=51';

// ---------- canvases kept as resources ----------
// "Save as a resource" on a canvas's page copies the whole canvas (its board, pictures, files and page previews) into
// Classroom Data/resource-canvases/<id>. Dragging one into a classroom's Canvases starts a new canvas from a copy.
const CANVAS_RES = 'application/x-rtn-canvas-res';
export const resCanvasDir = async (id, create = true) => dirIn(await dirPath('resource-canvases'), id, create);
async function copyDir(src, dst) {
  for (const { name, h } of await listDir(src)) {
    if (h.kind === 'directory') await copyDir(h, await dirIn(dst, name));
    else await writeFile(dst, name, await h.getFile());
  }
}
export async function canvasToRes(code, id) {
  const src = await canvasDir(code, id), info = await readJson(src, 'info.json', { name: id }), name = info.name || id;
  if (R.canvases.some(z => z.from && z.from.code === code && z.from.id === id) && !await ask(`"${name}" is already in Your resources. Save another copy of it as it is now?`)) return;
  const rid = B.randCode(8);
  toast(`Saving "${name}" as a resource…`, 60000);
  try {
    await copyDir(src, await resCanvasDir(rid));
    R.canvases.push({ id: rid, name, pages: info.pages || 1, added: Date.now(), from: { code, id } });
    await R.save();
    toast(`Saved "${name}" in Your resources. Drag it into any classroom's Whiteboards to start a whiteboard from it.`, 5000);
    drawResCanvases();
  } catch {
    toast('Could not save that whiteboard as a resource.', 5000);
    (await dirPath('resource-canvases')).removeEntry(rid, { recursive: true }).catch(() => {});
  }
}
async function canvasFromRes(rid, code) {
  const z = R.canvases.find(x => x.id === rid), c = classrooms.get(code);
  if (!z || !c) return;
  toast(`Copying "${z.name}" into ${nameOf(c)}…`, 60000);
  try {
    const id = await newCanvas(code), d = await canvasDir(code, id);
    await copyDir(await resCanvasDir(rid, false), d);
    const list = await listCanvases(code);
    let name = z.name, n = 2;
    while (list.some(x => x.id !== id && x.name === name)) name = `${z.name} (${n++})`;
    await writeJson(d, 'info.json', { ...(await readJson(d, 'info.json', {})), name, created: Date.now(), updated: Date.now() });
    const L = await classLib(c);
    await syncClassLib(L, id);
    L.redraw();
    toast(`Added "${name}" to ${nameOf(c)}'s whiteboards.`, 3500);
    if (shared.current === c && !$('#class-view').hidden) await renderCanvases();
  } catch { toast('Could not copy that whiteboard.', 5000); }
}
function resCanvasCard(z, keep) {
  const li = el('li', { class: 'res-cv' });
  const b = el('div', { class: 'canvas-card res-cv-card', draggable: 'true', title: `${z.name}: drag it into a classroom's Whiteboards to start a whiteboard from it` });
  const th = el('span', { class: 'cc-thumb' });
  resCanvasDir(z.id, false).then(d => dirIn(d, 'pages', false)).then(d => d.getFileHandle('page-01.webp')).then(h => h.getFile())
    .then(f => th.append(el('img', { alt: '', src: keep(URL.createObjectURL(f)) }))).catch(() => {});
  b.append(th, el('span', { class: 'cc-name' }, z.name), el('span', { class: 'cc-meta' }, `${z.pages || 1} page${(z.pages || 1) > 1 ? 's' : ''} · saved ${dateText(z.added || Date.now())}`));
  b.addEventListener('dragstart', e => { e.dataTransfer.setData(CANVAS_RES, z.id); e.dataTransfer.effectAllowed = 'copy'; b.classList.add('dragging'); });
  b.addEventListener('dragend', () => b.classList.remove('dragging'));
  const here = shared.current && !$('#class-view').hidden ? shared.current : null;
  const more = moreMenu([
    ...(here ? [[`Start a whiteboard from it in ${nameOf(here)}`, () => canvasFromRes(z.id, here.code)]] : []),
    ['Rename', async () => { const n = (await askText('Name', z.name) || '').trim().slice(0, 60); if (n) { z.name = n; await R.save(); drawResCanvases(); } }],
    ['Remove from resources', async () => {
      if (!await ask(`Remove the whiteboard "${z.name}" from your resources? Whiteboards already started from it stay.`)) return;
      R.canvases = R.canvases.filter(x => x !== z);
      await R.save();
      (await dirPath('resource-canvases')).removeEntry(z.id, { recursive: true }).catch(() => {});
      drawResCanvases();
    }, true],
  ], `More for ${z.name}`);
  more.classList.add('res-cv-more');
  li.append(b, more);
  return li;
}
export function drawResCanvases() {
  const list = [...R.canvases].sort((a, b) => (b.added || 0) - (a.added || 0));
  if (!$('#res-view').hidden) {
    const keep = urlPool('res-cv');
    $('#res-canvases').replaceChildren(...list.map(z => resCanvasCard(z, keep)));
    $('#res-canvases-box').hidden = !list.length;
  }
  if (shared.current && !$('#class-view').hidden) {
    const keep = urlPool('cv-res-cv');
    $('#cv-res-canvases').replaceChildren(...list.map(z => resCanvasCard(z, keep)));
    $('#cv-res-no-canvas').hidden = list.length > 0;
  }
}
// The classroom's page takes them: a resource dropped anywhere on Files, a canvas anywhere on Canvases.
// While dragging, the page scrolls when the pointer is near its top or bottom edge.
export function wireClassDrops() {
  const fc = $('#cv-files').closest('.card'), cc = $('#cv-canvases').closest('.card');
  const resDrag = () => shared.draggingRes && shared.draggingRes.L === R && shared.current;
  fc.addEventListener('dragover', e => { if (!resDrag()) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; fc.classList.add('drop-here'); });
  fc.addEventListener('dragleave', e => { if (!fc.contains(e.relatedTarget)) fc.classList.remove('drop-here'); });
  fc.addEventListener('drop', async e => {
    fc.classList.remove('drop-here');
    if (!resDrag()) return;
    e.preventDefault();
    const it = shared.draggingRes.it, c = shared.current;
    await resToClass(await classLib(c), it);
  });
  const isCv = e => [...e.dataTransfer.types].includes(CANVAS_RES) && shared.current;
  cc.addEventListener('dragover', e => { if (!isCv(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; cc.classList.add('drop-here'); });
  cc.addEventListener('dragleave', e => { if (!cc.contains(e.relatedTarget)) cc.classList.remove('drop-here'); });
  cc.addEventListener('drop', e => {
    cc.classList.remove('drop-here');
    if (!isCv(e)) return;
    e.preventDefault();
    canvasFromRes(e.dataTransfer.getData(CANVAS_RES), shared.current.code);
  });
  document.addEventListener('dragover', e => {
    if ($('#dash').hidden) return;
    const d = $('#detail'), r = d.getBoundingClientRect(), edge = 80, y = e.clientY;
    if (y < r.top + edge && y > r.top - 20) d.scrollTop -= Math.ceil((r.top + edge - y) / 3);
    else if (y > r.bottom - edge && y < r.bottom + 20) d.scrollTop += Math.ceil((y - (r.bottom - edge)) / 3);
  });
}

// Home: the boards worked on last, from every classroom.
let recentRun = 0;
let recentSeen = null;
export async function renderRecent() {
  const run = ++recentRun;
  const all = [];
  for (const c of classrooms.values()) {
    if (c.archived) continue;
    for (const z of await listCanvases(c.code)) all.push({ c, z });
  }
  if (run !== recentRun) return;
  all.sort((a, b) => (b.z.updated || 0) - (a.z.updated || 0));
  const keep = urlPool('recent');
  const ul = $('#recent-list');
  if (recentSeen) recentSeen.disconnect();
  // A card's first page is read only when the card scrolls into view, so a long row stays quick.
  recentSeen = new IntersectionObserver(es => {
    for (const e of es) {
      if (!e.isIntersecting) continue;
      recentSeen.unobserve(e.target);
      const th = e.target, { code, id } = th.dataset;
      firstPage(code, id).then(u => { if (!u) return; if (run !== recentRun) { URL.revokeObjectURL(u); return; } th.append(el('img', { alt: '', src: keep(u) })); });
    }
  }, { root: ul, rootMargin: '0px 300px' });
  ul.replaceChildren();
  for (const { c, z } of all) {
    const b = canvasLink(c.code, z.id, () => openCanvas(c.code, z.id));
    b.title = `Open ${z.name}`;
    const th = el('span', { class: 'cc-thumb', 'data-code': c.code, 'data-id': z.id });
    b.append(th, el('span', { class: 'cc-name' }, nameOf(c)), el('span', { class: 'cc-meta' }, `${z.name} · ${whenText(z.updated || Date.now())}`));
    const li = el('li');
    li.append(b);
    ul.append(li);
    recentSeen.observe(th);
  }
  $('#recent').hidden = !all.length;
  // The greeting's button picks up the most recent canvas.
  const go = $('#hello-go'), last = all[0];
  go.hidden = !last;
  if (last) {
    go.textContent = `Continue with ${nameOf(last.c)}`;
    go.title = `Open ${last.z.name}`;
    go.onclick = () => openCanvas(last.c.code, last.z.id);
  }
}
// The mouse wheel scrolls the row sideways.
$('#recent-list').addEventListener('wheel', e => {
  const ul = e.currentTarget;
  if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || ul.scrollWidth <= ul.clientWidth) return;
  e.preventDefault();
  ul.scrollLeft += e.deltaY;
}, { passive: false });

// Picture links made for one part of the screen, let go when that part is drawn again.
const pools = new Map();
// ⋯ menus: a button that opens a short list of actions. items: [label, run, danger?] (or a ready element).
export function moreMenu(items, label = 'More') {
  const wrap = el('div', { class: 'more' });
  const btn = el('button', { type: 'button', class: 'more-btn', 'aria-label': label, title: 'More', 'aria-haspopup': 'menu' }, '⋯');
  const menu = el('div', { class: 'more-menu', role: 'menu', hidden: '' });
  for (const it of items) {
    if (it instanceof Node) { menu.append(it); continue; }
    const [text, run, danger] = it;
    const b = el('button', { type: 'button', class: 'more-item' + (danger ? ' danger' : ''), role: 'menuitem' }, text);
    b.addEventListener('click', run);
    menu.append(b);
  }
  wrap.append(btn, menu);
  return wrap;
}
export function closeMenus(but = null) {
  for (const m of $$('.more-menu:not([hidden])')) if (m !== but) { m.hidden = true; m.parentElement.classList.remove('open'); }
}
export function wireMenus() {
  // Capture: opening or closing a menu happens before anything else hears the click.
  document.addEventListener('click', e => {
    const btn = e.target.closest('.more-btn');
    if (btn) {
      const m = btn.nextElementSibling;
      closeMenus(m);
      m.hidden = !m.hidden;
      btn.parentElement.classList.toggle('open', !m.hidden);
      if (!m.hidden) {
        // Open upward when there isn't room below.
        m.classList.remove('up');
        const r = m.getBoundingClientRect();
        if (r.bottom > innerHeight - 8) m.classList.add('up');
      }
      return;
    }
    const inside = e.target.closest('.more-menu');
    if (inside && e.target.closest('label, select, input')) return;
    if (inside) setTimeout(() => closeMenus(), 0); else closeMenus();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('.more-menu:not([hidden])')) { closeMenus(); e.stopPropagation(); } }, true);
}
export function urlPool(name) {
  for (const u of pools.get(name) || []) URL.revokeObjectURL(u);
  const list = [];
  pools.set(name, list);
  return u => { if (u) list.push(u); return u; };
}

// From the list of classrooms: straight back to the last canvas (or a new one), and the student link.
export async function continueClass(code) {
  const c = classrooms.get(code);
  const list = await listCanvases(code);
  const last = list.find(z => z.id === c.lastCanvas) || list[0];
  openCanvas(code, last ? last.id : await newCanvas(code));
}
export async function copyLink(code) {
  const link = B.studentLink(code);
  try { await navigator.clipboard.writeText(link); toast(`Copied the link for ${nameOf(classrooms.get(code))}.`); } catch { await askText('Copy the student link:', link); }
}

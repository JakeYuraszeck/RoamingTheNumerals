// Adding pictures and PDFs: iPhone photos, drag and drop, paste, and choosing a PDF's pages
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { visibleArea, visibleView } from './students.js?v=51';
import { shared } from './shared.js?v=51';
import { LOG, MAX_IMG_PX, MAX_PICTURE_PAGES, PAGE_H, PAGE_W, PDFJS } from './settings.js?v=51';
import { $, $$, clamp, el, r2, randCode } from './helpers.js?v=51';
import { cam, curLayer, MAX_PAGES, page, paperOf, role, shown, strokes } from './board-state.js?v=51';
import { imgsChanged, placed, plain } from './strokes.js?v=51';
import { drawBoard, drawPaper } from './layers.js?v=51';
import { removeAll } from './clipboard.js?v=51';
import {
  cleanToc, dropEls, endCrop, images, imgNet, imgSnap, nextBorder, picked, saveImages, stampLv,
} from './pictures.js?v=51';
import { pushUndo } from './pen-path.js?v=51';
import { shapes, shCopy } from './shapes.js?v=51';
import { cards, cardWire, covers } from './cards.js?v=51';
import { setTool } from './toolbar.js?v=51';
import { changePage, dupTab, toast } from './pages.js?v=51';
import { lesson, tmWire } from './time.js?v=51';
import { rm, students } from './remarkable.js?v=51';
import { hostBroadcast } from './connection.js?v=51';

// ---------- iPhone photos (HEIC): made into JPEGs on the way in, since most browsers can't show them ----------
// The converter is big (about 3 MB), so it only downloads the first time a HEIC photo comes in.
const HEIC_LIB = 'https://unpkg.com/heic-to@1.6.7/dist/iife/heic-to.js';
export const isHeic = f => !!f && (/^image\/hei[cf]/i.test(f.type || '') || /\.(heic|heif)$/i.test(f.name || ''));
let heicLib = null;
function loadHeic() {
  return heicLib || (heicLib = new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = HEIC_LIB;
    sc.onload = () => (typeof window.HeicTo === 'function' ? res(window.HeicTo) : rej(new Error('no converter')));
    sc.onerror = () => { heicLib = null; rej(new Error('could not load')); };
    document.head.append(sc);
  }));
}
// The same list with each HEIC photo swapped for a JPEG (null where one couldn't be converted), in the same order.
export async function convertHeic(files, say = toast) {
  const list = [...files], n = list.filter(isHeic).length;
  if (!n) return list;
  say(`Converting ${n} iPhone photo${n > 1 ? 's' : ''} (HEIC)…`, 60000);
  let conv;
  try { conv = await loadHeic(); } catch {
    say('Couldn\'t load the HEIC converter. Check your internet connection and try again.', 6000);
    return list.map(f => (isHeic(f) ? null : f));
  }
  let failed = 0;
  const out = [];
  for (const f of list) {
    if (!isHeic(f)) { out.push(f); continue; }
    try {
      const blob = await conv({ blob: f, type: 'image/jpeg', quality: 0.9 });
      const name = (f.name || 'photo').replace(/\.(heic|heif)$/i, '') + '.jpg';
      out.push(new File([blob], name, { type: 'image/jpeg', lastModified: f.lastModified || Date.now() }));
    } catch { failed++; out.push(null); }
  }
  if (failed) say(`Couldn't convert ${failed} of the HEIC photo${n > 1 ? 's' : ''}. Try exporting ${failed > 1 ? 'them' : 'it'} as JPEG from Photos.`, 6000);
  return out;
}

// ---------- adding pictures and PDFs (drag and drop, paste, or the ⋯ menu) ----------
let pdfjs = null;
const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
// keep: also save the file beside the canvas (not for one that is already in the teacher's folder, like a resource)
// stack: everything in one picture, in this order: photos and PDFs alike, a PDF's pages one after another.
// opts.stack: everything in one picture, in this order. opts.refs / opts.picks: for each file, where the teacher
// page keeps it and the PDF pages chosen last time (the page chooser starts from those).
export async function insertFiles(files, at, keep = true, opts = {}) {
  const stack = !!opts.stack;
  const had = [...files].some(isHeic);
  const all = await convertHeic(files);
  const list = all.filter(f => f && (/^image\//.test(f.type) || isPdf(f)));
  if (!list.length) { if (!had) toast('You can add pictures and PDFs.'); return; }
  const refOf = f => (opts.refs && opts.refs[all.indexOf(f)]) || null, pickOf = f => (opts.picks && opts.picks[all.indexOf(f)]) || null;
  // Each PDF becomes one picture holding its pages; photos added together stack into one picture too.
  // The teacher page keeps the files as they were, and which photos went in together.
  const photoStack = list.filter(f => !isPdf(f)).length > 1 ? randCode(8) : null;
  const saved = new Map();
  if (keep && shared.hostOpts && shared.hostOpts.upload) for (const f of list) {
    saved.set(f, shared.hostOpts.upload(f, isPdf(f) ? null : photoStack).then(n => (n ? 'up:' + n : null), () => null));
  }
  const groups = [];
  let photos = null;
  const pdfs = list.filter(isPdf).length;
  for (const f of list) {
    try {
      if (isPdf(f)) {
        const pages = await pdfForBoard(f, pickOf(f), refOf(f) || saved.get(f), !!opts.choose);
        if (!pages || !pages.length) continue;
        for (const q of pages) q.ref = refOf(f) || saved.get(f) || null;
        if (!stack) { groups.push(pages); continue; }
        if (!photos) groups.push(photos = []);
        // In a stack, each PDF's chapters go under its own name when there is more than one PDF.
        const at0 = photos.length;
        const toc = (pages.toc || []).map(c => ({ ...c, p: c.p + at0, d: c.d + (pdfs > 1 ? 1 : 0) }));
        if (pdfs > 1) toc.unshift({ t: (f.name || 'PDF').replace(/\.pdf$/i, ''), p: at0, d: 0 });
        photos.toc = (photos.toc || []).concat(toc);
        photos.push(...pages);
      } else { const p = await filePicture(f); p.ref = refOf(f) || saved.get(f) || null; if (!photos) groups.push(photos = []); photos.push(p); }
    } catch { toast(`Couldn't open ${f.name || 'that file'}. Try a PNG, JPEG or PDF.`, 5000); }
  }
  if (!groups.length) return;
  for (const g of groups) if (g.length > MAX_PICTURE_PAGES) {
    toast(`A picture holds up to ${MAX_PICTURE_PAGES} pages, so only the first ${MAX_PICTURE_PAGES} were added.`, 6000);
    const toc = g.toc;
    g.length = MAX_PICTURE_PAGES;
    if (toc) g.toc = toc.filter(c => c.p < MAX_PICTURE_PAGES);
  }
  // The size it would be at 100% zoom, whatever the zoom now: its own size, but no bigger than most of the board
  // area at 100%. Several pictures sit side by side, centered where they were dropped (or in the middle of the view).
  const va = visibleArea(), tv = visibleView(), gap = 16;
  const sizes = groups.map(g => {
    const p = g[0], k = p.h / p.w;
    const w = Math.min(p.w, va.w * 0.6, va.h * 0.8 / k, PAGE_W);
    return [w, w * k];
  });
  const rowW = sizes.reduce((n, s) => n + s[0], 0) + gap * (sizes.length - 1), rowH = Math.max(...sizes.map(s => s[1]));
  const c = at || [tv.x + tv.w / 2, tv.y + tv.h / 2];
  let x = clamp(c[0] - rowW / 2, 0, Math.max(0, PAGE_W - rowW));
  const y0 = clamp(c[1] - rowH / 2, 0, Math.max(0, PAGE_H - rowH));
  const added = [];
  for (const [gi, g] of groups.entries()) {
    const [w, h] = sizes[gi], y = y0 + (rowH - h) / 2;
    const im = { id: 'T:' + randCode(8), by: 'T', pg: page.cur, ly: curLayer() || undefined, x: r2(x), y: r2(y), w: r2(w), h: r2(h), srcs: g.map(q => q.src), cur: 0, view: null, bc: nextBorder() };
    const toc = cleanToc(g.toc, im.srcs.length);
    if (toc) im.toc = toc;
    if (g.pdf) {
      im.pdf = { ref: null, name: g.pdf.file.name || 'PDF', total: g.pdf.total, pages: g.pdf.pick };
      pdfFiles.set(im.id, g.pdf.file);
      const ref = refOf(g.pdf.file) || saved.get(g.pdf.file);
      Promise.resolve(ref).then(r => { if (r && im.pdf) { im.pdf.ref = r; saveImages(); } });
    }
    const rr = g.map(q => q.ref || null);
    if (rr.some(Boolean)) Promise.all(rr).then(rs => { if (images.get(im.id) === im && im.srcs.length === rs.length) { im.refs = rs.map(r => (typeof r === 'string' ? r : null)); saveImages(); } }, () => {});
    stampLv(im);
    images.set(im.id, im);
    imgNet.put(im);
    imgsChanged();
    added.push(im.id);
    x += im.w + gap;
  }
  const pages = groups.reduce((n, g) => n + g.length, 0);
  pushUndo({ type: 'imgs', before: added.map(id => ({ id, im: null })), after: added.map(imgSnap) });
  saveImages();
  setTool('win');
  shared.imgSel = added[0];
  shared.dirty = true;
  const onePdf = groups.length === 1 && groups[0].pdf;
  toast(onePdf
    ? `Added ${pages} page${pages > 1 ? 's' : ''}. Press Pages… above it to choose different pages, or Chapters to jump around.`
    : pages > added.length
    ? 'Added. Use the arrows above it to turn its pages, and Crop to choose what shows.'
    : 'Added. Drag it to move it, drag a corner to resize it, or press Crop to choose what shows.', 5000);
}
function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
export async function filePicture(f) {
  const url = URL.createObjectURL(f);
  try {
    const i = await loadImg(url);
    return shrink(i, i.naturalWidth || 1000, i.naturalHeight || 750, !/jpe?g/i.test(f.type));
  } finally { URL.revokeObjectURL(url); }
}
// Resize to at most MAX_IMG_PX and encode compactly, so it travels quickly to the students.
function shrink(source, w, h, alpha) {
  const k = Math.min(1, MAX_IMG_PX / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const x = c.getContext('2d');
  if (!alpha) { x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); }
  x.drawImage(source, 0, 0, c.width, c.height);
  let src = c.toDataURL('image/webp', 0.85);
  if (!src.startsWith('data:image/webp')) src = alpha ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.85);
  return { src, w: c.width, h: c.height };
}
async function loadPdfjs() {
  if (!pdfjs) {
    pdfjs = await import(PDFJS + 'pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
  }
  return pdfjs;
}
// A small picture of a PDF's first page, and how many pages it has (for the teacher's list of resources).
export async function pdfCover(f, w = 360) {
  await loadPdfjs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
  try {
    const pg = await doc.getPage(1);
    const vp = pg.getViewport({ scale: w / pg.getViewport({ scale: 1 }).width });
    const c = document.createElement('canvas');
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: x, viewport: vp }).promise;
    return { blob: await new Promise(r => c.toBlob(r, 'image/webp', 0.85)), pages: doc.numPages };
  } finally { doc.destroy(); }
}
// One page of a PDF as a picture, w wide (for the teacher's Resources page: selecting a question on a page).
// The same File object keeps its opened PDF and the pages already drawn, so paging back and forth stays quick.
const pdfOpened = new WeakMap();
export async function pdfPage(f, i = 0, w = 1400) {
  await loadPdfjs();
  if (!pdfOpened.has(f)) pdfOpened.set(f, { doc: f.arrayBuffer().then(b => pdfjs.getDocument({ data: new Uint8Array(b) }).promise), pages: new Map() });
  const o = pdfOpened.get(f), doc = await o.doc, n = Math.max(1, Math.min(doc.numPages, i + 1)), k = n + '@' + w;
  if (!o.pages.has(k)) o.pages.set(k, (async () => {
    const pg = await doc.getPage(n);
    const vp = pg.getViewport({ scale: w / pg.getViewport({ scale: 1 }).width });
    const c = document.createElement('canvas');
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: x, viewport: vp }).promise;
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
  })().catch(e => { o.pages.delete(k); throw e; }));
  return { blob: await o.pages.get(k), pages: doc.numPages };
}
// ---------- a PDF's pages: choose them, then make pictures of them ----------
const MAX_PDF_PAGES = 30;               // pages one PDF can bring onto a board at a time
export const pdfFiles = new Map();             // picture id → its PDF, while this page is open
async function openPdf(f) {
  await loadPdfjs();
  return pdfjs.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
}
// "1-5, 9, 12-14" (counted from 1, as Chrome's PDF viewer shows them) → page indices from 0, in order.
// Anything that can't be read is listed in .bad.
function parsePages(text, n) {
  const got = new Set(), bad = [];
  const parts = String(text || '').replace(/\s*[-–—]\s*/g, '-').split(/[\s,;]+/).filter(Boolean);
  for (const part of parts) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    let a = m ? +m[1] : 0, b = m && m[2] ? +m[2] : a;
    if (a > b) [a, b] = [b, a];
    if (!m || a < 1 || b > n) { bad.push(part); continue; }
    for (let i = a; i <= b; i++) got.add(i - 1);
  }
  const pages = [...got].sort((x, y) => x - y);
  pages.bad = bad;
  return pages;
}
// Page indices back to text: [0,1,2,3,4,8] → "1-5, 9"
function pagesText(pages) {
  const out = [];
  for (let i = 0; i < pages.length; i++) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(j > i ? `${pages[i] + 1}-${pages[j] + 1}` : `${pages[i] + 1}`);
    i = j;
  }
  return out.join(', ');
}
const allPages = n => Array.from({ length: n }, (_, i) => i);
// Each chapter's pages: from its first page to just before the next chapter at its level or above.
function chapterSpans(toc, n) {
  return toc.map((c, i) => {
    let end = n - 1;
    for (let j = i + 1; j < toc.length; j++) if (toc[j].d <= c.d && toc[j].p > c.p) { end = toc[j].p - 1; break; }
    return { ...c, a: c.p, b: Math.max(c.p, end) };
  });
}
// The chapters of the pages chosen: each points at its first chosen page (where it sits in the picture).
function chosenToc(spans, pick) {
  const out = [];
  for (const c of spans) {
    const i = pick.findIndex(p => p >= c.a && p <= c.b);
    if (i >= 0) out.push({ t: c.t, p: i, d: c.d });
  }
  return out;
}
// A PDF going onto the board: over 30 pages, with pages chosen before, or from the teacher's files (choose), the
// teacher chooses which first; otherwise all of it. Null if they cancel.
async function pdfForBoard(f, preset, ref, choose = false) {
  toast(`Opening ${f.name || 'the PDF'}…`, 30000);
  const doc = await openPdf(f);
  try {
    const n = doc.numPages;
    let pick = allPages(n);
    if (n > MAX_PDF_PAGES || preset || (choose && n > 1)) {
      $('#toast').hidden = true;
      pick = await choosePages(doc, f.name || 'PDF', preset ? parsePages(preset, n) : pick);
      if (!pick) { toast(`Left out ${f.name || 'the PDF'}.`, 2500); return null; }
      Promise.resolve(ref).then(r => { if (r && shared.hostOpts && shared.hostOpts.picked) shared.hostOpts.picked(r, pagesText(pick)); });
    }
    const out = await renderPdfPages(doc, pick, f.name);
    out.pdf = { file: f, total: n, pick };
    return out;
  } finally { doc.destroy(); }
}
async function renderPdfPages(doc, pick, name) {
  const out = [];
  for (const [k, i] of pick.entries()) {
    if (pick.length > 3) toast(`Preparing ${name || 'the PDF'}: page ${k + 1} of ${pick.length}…`, 30000);
    const pg = await doc.getPage(i + 1);
    const v1 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: Math.min(1600 / v1.width, MAX_IMG_PX / v1.height) });
    const c = document.createElement('canvas');
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    await pg.render({ canvasContext: x, viewport: vp }).promise;
    out.push(shrink(c, c.width, c.height, false));
  }
  const toc = await pdfToc(doc, doc.numPages).catch(() => []);
  out.toc = chosenToc(chapterSpans(toc, doc.numPages), pick);
  return out;
}
// Pages… on a PDF picture: choose again; the picture keeps its place and width.
export async function imgChoosePages() {
  const im = picked();
  if (!im || !im.pdf) return;
  endCrop();
  let f = pdfFiles.get(im.id);
  if (!f && im.pdf.ref && shared.hostOpts && shared.hostOpts.pdfFile) f = await shared.hostOpts.pdfFile(im.pdf.ref).catch(() => null);
  if (!f) { toast("This PDF's file can't be found any more, so its pages can't be changed. Add the PDF again instead.", 6000); return; }
  pdfFiles.set(im.id, f);
  let doc;
  try {
    doc = await openPdf(f);
    const pick = await choosePages(doc, im.pdf.name || f.name || 'PDF', im.pdf.pages);
    if (!pick || images.get(im.id) !== im) return;
    const pics = await renderPdfPages(doc, pick, im.pdf.name);
    if (images.get(im.id) !== im) return;
    const before = [imgSnap(im.id)];
    im.srcs = pics.map(q => q.src);
    im.toc = cleanToc(pics.toc, im.srcs.length);
    im.cur = 0; im.view = null;
    im.h = r2(im.w * pics[0].h / pics[0].w);
    im.pdf = { ...im.pdf, total: doc.numPages, pages: pick };
    dropEls(im.id);
    imgNet.put(im);
    pushUndo({ type: 'imgs', before, after: [imgSnap(im.id)] });
    saveImages();
    imgsChanged();
    if (im.pdf.ref && shared.hostOpts && shared.hostOpts.picked) shared.hostOpts.picked(im.pdf.ref, pagesText(pick));
    toast(`Now showing ${pick.length} page${pick.length > 1 ? 's' : ''}: ${pagesText(pick)}.`, 4000);
  } catch { toast("Couldn't open that PDF.", 4000); }
  finally { if (doc) doc.destroy(); }
}

// The page chooser: the PDF large, every page small, its chapters, and the pages to add (30 at most).
// Resolves with the page indices chosen, or null.
function choosePages(doc, name, preset) {
  const dlg = $('#pp'), n = doc.numPages;
  let at = preset.length ? preset[0] : 0, sel = new Set(preset), done, spans = [];
  const pagesBox = $('#pp-pages'), strip = $('#pp-strip');
  $('#pp-name').textContent = name;
  $('#pp-meta').textContent = `${n} page${n > 1 ? 's' : ''} · up to ${MAX_PDF_PAGES} can go on the board at a time`;
  $('#pp-n').textContent = n;
  pagesBox.value = pagesText([...sel].sort((a, b) => a - b));

  // Small pages, drawn as they scroll into view, one at a time.
  strip.replaceChildren();
  let queue = Promise.resolve();
  const seen = new IntersectionObserver(es => {
    for (const e of es) if (e.isIntersecting) {
      seen.unobserve(e.target);
      const i = +e.target.dataset.i, cv = $('canvas', e.target);
      queue = queue.then(() => drawPage(i, cv, 64, 84)).catch(() => {});
    }
  }, { root: strip, rootMargin: '0px 300px' });
  for (let i = 0; i < n; i++) {
    const b = el('button', { type: 'button', class: 'pp-thumb', 'data-i': i, title: `Page ${i + 1}` });
    const ph = el('canvas', { width: 64, height: 84 });
    ph.style.cssText = 'width:64px;height:84px';            // until it's drawn
    b.append(ph, el('span', {}, String(i + 1)));
    b.addEventListener('click', () => show(i));
    b.addEventListener('dblclick', () => toggle([i]));
    strip.append(b);
    seen.observe(b);
  }
  async function drawPage(i, cv, w, h) {
    const pg = await doc.getPage(i + 1);
    const v1 = pg.getViewport({ scale: 1 }), dpr = devicePixelRatio || 1;
    const vp = pg.getViewport({ scale: Math.min(w / v1.width, h / v1.height) * dpr });
    cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    cv.style.width = Math.round(vp.width / dpr) + 'px'; cv.style.height = Math.round(vp.height / dpr) + 'px';
    const x = cv.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height);
    const task = pg.render({ canvasContext: x, viewport: vp });
    cv._task = task;
    await task.promise;
  }

  // The page shown large.
  let bigGen = 0;
  async function show(i) {
    at = clamp(i, 0, n - 1);
    $('#pp-at').value = at + 1;
    $('#pp-prev').disabled = at === 0;
    $('#pp-next').disabled = at === n - 1;
    for (const b of $$('.pp-thumb.here', strip)) b.classList.remove('here');
    const t = strip.children[at];
    if (t) { t.classList.add('here'); t.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    takeBtn();
    const gen = ++bigGen, cv = $('#pp-canvas'), box = $('#pp-big');
    if (cv._task) cv._task.cancel();
    try { await drawPage(at, cv, box.clientWidth - 24, box.clientHeight - 24); } catch { /* replaced by a newer page */ }
    if (gen !== bigGen) return;
  }
  const takeBtn = () => { $('#pp-take').textContent = sel.has(at) ? '✓ Added · remove this page' : '+ Add this page'; $('#pp-take').classList.toggle('on', sel.has(at)); };

  // Chapters, with a box for each to add all its pages.
  const tocBox = $('#pp-toc');
  tocBox.replaceChildren(el('p', { class: 'muted pp-none' }, 'Reading chapters…'));
  pdfToc(doc, n).catch(() => []).then(toc => {
    spans = chapterSpans(toc, n);
    tocBox.replaceChildren();
    if (!spans.length) { tocBox.append(el('p', { class: 'muted pp-none' }, "This PDF doesn't list its chapters. Type the pages below, or use + Add this page.")); return; }
    spans.forEach((c, k) => {
      const row = el('div', { class: 'pp-ch' });
      row.style.paddingLeft = (4 + c.d * 16) + 'px';
      const box = el('input', { type: 'checkbox', 'aria-label': `Add all of ${c.t}` });
      box.dataset.k = k;
      box.addEventListener('change', () => {
        const range = allPages(c.b - c.a + 1).map(i => i + c.a);
        if (box.checked) toggle(range, true); else toggle(range, false);
        show(c.a);
      });
      const go = el('button', { type: 'button', class: 'pp-ch-go', title: `Show ${c.t}` }, c.t);
      go.addEventListener('click', () => show(c.a));
      row.append(box, go, el('span', { class: 'pp-ch-pages' }, c.a === c.b ? `p. ${c.a + 1}` : `pp. ${c.a + 1}–${c.b + 1}`));
      tocBox.append(row);
    });
    refresh(false);
  });

  function toggle(list, on) {
    const add = on == null ? !list.every(i => sel.has(i)) : on;
    for (const i of list) if (add) sel.add(i); else sel.delete(i);
    refresh(true);
  }
  // After any change: the count, the boxes, the small pages; from the text box (typed) or to it.
  function refresh(writeText) {
    const pick = [...sel].sort((a, b) => a - b);
    if (writeText) pagesBox.value = pagesText(pick);
    const bad = writeText ? [] : parsePages(pagesBox.value, n).bad;
    const k = pick.length, over = k > MAX_PDF_PAGES;
    const cnt = $('#pp-count');
    cnt.textContent = bad.length ? `Can't read “${bad[0]}”. Use pages 1 to ${n}, like 1-5, 9`
      : over ? `${k} pages chosen: choose ${MAX_PDF_PAGES} or fewer` : `${k} of ${MAX_PDF_PAGES} pages`;
    cnt.classList.toggle('bad', !!bad.length || over);
    $('#pp-ok').disabled = !!bad.length || over || !k;
    $('#pp-all').hidden = n > MAX_PDF_PAGES;
    for (const b of strip.children) b.classList.toggle('on', sel.has(+b.dataset.i));
    for (const box of $$('input[type=checkbox]', tocBox)) {
      const c = spans[+box.dataset.k];
      let have = 0;
      for (let i = c.a; i <= c.b; i++) if (sel.has(i)) have++;
      box.checked = have === c.b - c.a + 1;
      box.indeterminate = have > 0 && !box.checked;
    }
    takeBtn();
  }

  const finish = v => { if (!done) return; const d = done; done = null; seen.disconnect(); if (dlg.open) dlg.close(); strip.replaceChildren(); d(v); };
  const handlers = [
    [pagesBox, 'input', () => { const p = parsePages(pagesBox.value, n); sel = new Set(p); refresh(false); }],
    [pagesBox, 'change', () => { if (!parsePages(pagesBox.value, n).bad.length) refresh(true); }],
    [pagesBox, 'keydown', e => { if (e.key === 'Enter' && !$('#pp-ok').disabled) { e.preventDefault(); $('#pp-ok').click(); } }],
    [$('#pp-at'), 'change', () => { const v = parseInt($('#pp-at').value, 10); if (v) show(v - 1); else $('#pp-at').value = at + 1; }],
    [$('#pp-prev'), 'click', () => show(at - 1)],
    [$('#pp-next'), 'click', () => show(at + 1)],
    [$('#pp-take'), 'click', () => toggle([at])],
    [$('#pp-all'), 'click', () => { sel = new Set(allPages(n)); refresh(true); }],
    [$('#pp-ok'), 'click', () => finish([...sel].sort((a, b) => a - b))],
    [$('#pp-cancel'), 'click', () => finish(null)],
    [$('#pp-x'), 'click', () => finish(null)],
    [dlg, 'cancel', e => { e.preventDefault(); finish(null); }],
    [dlg, 'keydown', e => {
      if (e.target.closest('input')) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); show(at - 1); }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); show(at + 1); }
    }],
  ];
  for (const [t, ev, fn] of handlers) t.addEventListener(ev, fn);
  return new Promise(res => {
    done = v => { for (const [t, ev, fn] of handlers) t.removeEventListener(ev, fn); res(v); };
    dlg.showModal();
    refresh(false);
    requestAnimationFrame(() => show(at));
  });
}
// The PDF's own outline (its bookmarks), flattened: each chapter's title, first page and depth.
// Chapters that start past the pages added are left out.
async function pdfToc(doc, n) {
  const outline = await doc.getOutline();
  const out = [];
  const walk = async (items, d) => {
    for (const it of items || []) {
      if (out.length >= 400) return;
      let p = null;
      try {
        const dest = typeof it.dest === 'string' ? await doc.getDestination(it.dest) : it.dest;
        if (Array.isArray(dest)) p = typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0]);
      } catch { /* a link to somewhere else */ }
      const title = String(it.title || '').trim();
      if (p != null && p < n && title) out.push({ t: title, p, d: Math.min(d, 5) });
      await walk(it.items, d + 1);
    }
  };
  await walk(outline, 0);
  return out;
}
export function clearStudent(st) {
  placed();
  const list = [...strokes.values()].filter(s => s.by === st.sid && shown(s));
  if (!list.length) { toast(`${st.name} has not written anything on this page.`); return; }
  removeAll(list);
  toast(`Cleared ${st.name}'s writing. Press undo to bring it back.`);
}

export function setPage(n, count = page.count) {
  n = clamp(n, 0, count - 1);
  if (n === page.cur && count === page.count) return;
  LOG('page', `page ${n + 1} of ${count}`);
  changePage(n, count);
  hostBroadcast({ t: 'page', cur: page.cur, count: page.count, paper: page.paper, lys: page.lys });
  save();
}
export function addPage() {
  if (page.count >= MAX_PAGES) { toast('That is the most pages one classroom can hold.'); return; }
  page.paper[page.count] = paperOf(page.cur);
  setPage(page.count, page.count + 1);
  toast(`Added page ${page.count}.`);
}

// The teacher page keeps the board in the teacher's classroom folder. Saving waits a moment after each change,
// and never runs two at once.
let saveT; let saving = null; let saveAgain = false; let saveFailed = false; shared.thumbsDue = true;
export function save() { if (!role.host || !shared.hostOpts) return; clearTimeout(saveT); saveT = setTimeout(doSave, 1500); }
function boardState() {
  return {
    v: 2,
    cam: { x: cam.x, y: cam.y, z: cam.z },
    strokes: [...strokes.values()].map(plain),
    images: [...images.values()].map(im => ({ ...im })),
    students: [...students.values()].filter(s => s.admitted).map(s => ({ sid: s.sid, name: s.name, color: s.color, settings: s.settings, view: s.view })),
    rm: { enabled: rm.enabled, rot: rm.rot },
    page: { cur: page.cur, count: page.count, paper: page.paper, lys: page.lys },
    time: { ...tmWire(), saved: Date.now() },
    lesson: lesson.end ? { start: lesson.start, end: lesson.end, on: lesson.on } : null,
    shapes: [...shapes.values()].map(shCopy),
    covers: [...covers.values()],
    cards: [...cards.values()].map(cardWire),
  };
}
export async function doSave() {
  clearTimeout(saveT);
  if (!shared.hostOpts || dupTab) return;
  if (saving) { saveAgain = true; return saving; }
  const thumbs = shared.thumbsDue ? pageThumbs() : null;
  shared.thumbsDue = false;
  saving = (async () => {
    try {
      await shared.hostOpts.save(boardState(), thumbs);
      if (saveFailed) { saveFailed = false; toast('Saving to your classroom folder again.', 2500); }
    } catch (err) {
      LOG('save', `Board save failed: ${err && err.message ? err.message : err}`);
      if (!saveFailed) toast('Could not save to your classroom folder. Check that it is still there; the board will keep trying.', 8000);
      saveFailed = true;
      clearTimeout(saveT); saveT = setTimeout(doSave, 10000);
    }
  })();
  await saving;
  saving = null;
  if (saveAgain) { saveAgain = false; await doSave(); }
}
// A small picture of every page, for the teacher's list of canvases.
function pageThumbs() {
  placed();
  const out = [], k = 640 / PAGE_W, was = page.cur;    // big enough to read in a lesson's look at a canvas
  for (let pg = 0; pg < page.count; pg++) {
    const c = document.createElement('canvas');
    c.width = 640; c.height = Math.round(PAGE_H * k);
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.setTransform(k, 0, 0, k, 0, 0);
    page.cur = pg;                // drawBoard draws the current page
    drawPaper(x, paperOf(pg), [0, 0, PAGE_W, PAGE_H], k);
    drawBoard(x, null, false, 1.2 / k);
    out.push(c);
  }
  page.cur = was;
  return out;
}

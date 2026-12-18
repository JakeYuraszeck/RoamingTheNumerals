// The toolbar, and dragging it by its grip
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './shared-tab.js?v=50';
import { shared } from './shared.js?v=50';
import { COLORS, LOG, SIZE_NAMES, SIZES, TEACHER, TOOL_NAMES } from './settings.js?v=50';
import { $, $$, clamp, el, store } from './helpers.js?v=50';
import { cam, canChooseTools, inkFor, inks, me, rmT, role, tgt, viewLocked } from './board-state.js?v=50';
import { framed, zoomAt } from './view.js?v=50';
import { clearSel, flipSel, markSelBy } from './selection.js?v=50';
import { clearMine, copyBtn, deleteSel, duplicateSel, pasteClip, updatePasteBtn } from './clipboard.js?v=50';
import { imgCrop, imgTurn, openToc, picked, setCrop, zoomContent } from './pictures.js?v=50';
import { pushUndo, redo, undo, updateCursor } from './pen-path.js?v=50';
import { shapes, shCopy } from './shapes.js?v=50';
import { placeText } from './text.js?v=50';
import { closeText, updateTextBar } from './fill-boxes.js?v=50';
import { cardMenuHide, regionTool } from './cards.js?v=50';
import { buildSkillMenu, shNet, skillDrop } from './skill-check.js?v=50';
import { exportPDF, exportPNG, savePictureToFiles } from './export.js?v=50';
import { isStandalone, toast, toggleFullscreen, updateFsBtn } from './pages.js?v=50';
import { rm } from './remarkable.js?v=50';
import { clearBoard } from './students.js?v=50';
import { imgChoosePages, save } from './adding-files.js?v=50';
import { scheduleReport, student } from './student.js?v=50';
import { studentPics } from './student-pictures.js?v=50';

// ---------- toolbar ----------
export function buildToolbar() {
  for (const b of $$('#tool-buttons [data-tool]')) b.addEventListener('click', () => toolButton(b.dataset.tool));
  for (const b of $$('#sel-pop [data-selby]')) b.addEventListener('click', () => {
    shared.selFree = b.dataset.selby === 'free';
    store.set('rtn-class-selby', shared.selFree ? 'free' : 'rect');
    markSelBy();
  });
  buildSkillMenu();
  const sw = $('#swatches');
  for (const [c, n] of COLORS) {
    const b = el('button', { type: 'button', class: 'swatch', 'aria-label': n, title: n, 'data-color': c });
    b.style.setProperty('--c', c);
    b.addEventListener('click', () => setStyle({ color: c }));
    sw.append(b);
  }
  const sz = $('#sizes');
  SIZE_NAMES.forEach((n, i) => {
    const b = el('button', { type: 'button', class: 'size', 'aria-label': n, title: n, 'data-size': i });
    const d = el('span'); d.style.width = d.style.height = [5, 9, 15][i] + 'px';
    b.append(d);
    b.addEventListener('click', () => setStyle({ size: i }));
    sz.append(b);
  });
  popover($('#style-btn'), $('#style-pop'));
  popover($('#more-btn'), $('#more-pop'));
  popover($('#tools-btn'), $('#tools-pop'));
  updatePasteBtn();
  $('#undo-btn').addEventListener('click', undo);
  $('#redo-btn').addEventListener('click', redo);
  bindGrip();
  $('#pdf-btn').addEventListener('click', () => { closePops(); exportPDF(); });
  $('#clear-mine-btn').addEventListener('click', () => { closePops(); clearMine(); });
  $('#fs-btn').addEventListener('click', toggleFullscreen);
  $('#fs-btn').hidden = isStandalone();
  for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, updateFsBtn);
  $('#sel-bar').addEventListener('pointerdown', e => e.stopPropagation());
  $('#sel-copy').addEventListener('click', copyBtn);
  $('#sel-dup').addEventListener('click', duplicateSel);
  $('#sel-fliph').addEventListener('click', () => flipSel(true));
  $('#sel-flipv').addEventListener('click', () => flipSel(false));
  $('#sel-del').addEventListener('click', deleteSel);
  $('#pic-copy').addEventListener('click', copyBtn);
  $('#pic-dup').addEventListener('click', duplicateSel);
  $('#paste-btn').addEventListener('click', () => { closePops(); pasteClip(); });
  $('#stu-pic-btn').addEventListener('click', () => { closePops(); $('#stu-pic-file').click(); });
  $('#stu-pic-file').addEventListener('change', e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) studentPics(f, null); });
  $('#pic-bar').addEventListener('pointerdown', e => e.stopPropagation());
  $('#pic-prev').addEventListener('click', () => imgTurn(-1));
  $('#pic-next').addEventListener('click', () => imgTurn(1));
  $('#pic-crop').addEventListener('click', () => setCrop(!(imgCrop && imgCrop === shared.imgSel)));
  $('#pic-zin').addEventListener('click', () => { const im = picked(); if (im) zoomContent(im, 1.25, im.x + im.w / 2, im.y + im.h / 2); });
  $('#pic-zout').addEventListener('click', () => { const im = picked(); if (im) zoomContent(im, 1 / 1.25, im.x + im.w / 2, im.y + im.h / 2); });
  $('#pic-more-btn').addEventListener('click', () => { shared.picMore = !shared.picMore; store.set('rtn-class-picmore', shared.picMore); shared.dirty = true; });
  $('#pic-toc').addEventListener('click', openToc);
  $('#pic-choose').addEventListener('click', imgChoosePages);
  $('#pic-files').addEventListener('click', () => { const im = picked(); if (im) savePictureToFiles(im); });
  $('#toc-pop').addEventListener('pointerdown', e => e.stopPropagation());
  $('#pic-del').addEventListener('click', deleteSel);
  $('#save-btn').addEventListener('click', () => { closePops(); exportPNG(); });
  $('#clear-btn').addEventListener('click', () => { closePops(); clearBoard(); });
  $('#zoom-in').addEventListener('click', () => { if (!viewLocked()) zoomAt(shared.W / 2, shared.H / 2, cam.z * 1.25); });
  $('#zoom-out').addEventListener('click', () => { if (!viewLocked()) zoomAt(shared.W / 2, shared.H / 2, cam.z / 1.25); });
  $('#zoom-reset').addEventListener('click', () => { if (!viewLocked()) zoomAt(shared.W / 2, shared.H / 2, 1); });
}

function popover(btn, pop) {
  btn.addEventListener('click', e => {
    e.stopPropagation();
    const open = pop.hidden;
    closePops();
    pop.hidden = !open;
    if (open) positionPop(pop);
    btn.setAttribute('aria-expanded', String(open));
  });
  pop.addEventListener('pointerdown', e => e.stopPropagation());
}
export function closePops(keepStyle) {
  for (const p of $$('.pop')) if (!(keepStyle && (p.id === 'style-pop' || p.id === 'sel-pop'))) p.hidden = true;
  for (const b of $$('[aria-haspopup]')) if (!(keepStyle && b.id === 'style-btn')) b.setAttribute('aria-expanded', 'false');
}
// Tapping elsewhere closes menus, but the colors stay open until their button is pressed again.
document.addEventListener('pointerdown', e => { if (!e.target.closest || !e.target.closest('.pop, [aria-haspopup]')) closePops(true); });

export function setTool(t) {
  if (!canChooseTools()) return;
  if ((t === 'skill' || t === 'card' || t === 'fill') && !role.host) t = 'select';
  if (t === 'win' && !role.host) t = 'pen';                 // students have no window tool: their tools work widgets
  if (t === 'skill' && !shared.skillHook) return;
  if (shared.capture && t !== 'snip') { const cap = shared.capture; shared.capture = null; cap.resolve(null); }
  if (t !== 'skill') skillDrop();
  if (t !== 'card') cardMenuHide();
  if (t === 'skill' && shared.skillHook) shared.skillHook.open();
  const was = tgt().tool;
  if (shared.textEdit && t !== 'text') closeText();
  if (t === 'hand' && viewLocked() && !shared.fromPen) return;
  if (t !== 'shape' && shared.draft && (shared.draft.st || me) === tgt()) { shared.draft = null; shared.dirty = true; }
  tgt().tool = t;
  if (t !== was || (t !== 'select' && t !== 'win')) clearSel();
  if (!(t === 'pen' || t === 'hl')) closeStyle();
  if (t !== 'select') $('#sel-pop').hidden = true;
  toolChanged();
}
// Pressing the pen or highlighter opens its colors; they stay open until that tool's button is pressed again.
function closeStyle() { $('#style-pop').hidden = true; }
// Which ink the open colors are for: 'pen', 'hl', or null when they're closed.
function styleFor() { const p = $('#style-pop'); return !p.hidden && (p.dataset.for === 'pen' || p.dataset.for === 'hl') ? p.dataset.for : null; }
function toolButton(t) {
  if (t === 'card' && role.host) {
    if (tgt().tool !== t) { regionTool('card'); shared.cardHow(); }
    return;
  }
  if (t === 'select' && canChooseTools()) {
    // Like the colors: Rectangle or Free form, open until the select button is pressed again.
    const pop = $('#sel-pop'), same = tgt().tool === t;
    if (same && !pop.hidden) { pop.hidden = true; return; }
    if (!same) setTool(t);
    for (const p of $$('.pop')) if (p !== pop) p.hidden = true;
    markSelBy();
    pop.hidden = false;
    positionPop(pop, $('#tool-buttons [data-tool="select"]'));
    return;
  }
  if ((t === 'pen' || t === 'hl') && canChooseTools()) {
    const pop = $('#style-pop'), same = tgt().tool === t;
    if (same && !pop.hidden) { closeStyle(); return; }
    if (!same) setTool(t);
    for (const p of $$('.pop')) if (p !== pop) p.hidden = true;
    pop.hidden = false;
    pop.dataset.for = t;
    positionPop(pop, $(`#tool-buttons [data-tool="${t}"]`));
    updateToolbar();
    return;
  }
  setTool(t);
}
function setStyle(p) {
  if (!canChooseTools()) return;
  if (shared.textEdit && p.color) { shared.textEdit.color = p.color; placeText(); setTimeout(() => shared.textEdit && shared.textEdit.ta.focus(), 0); }
  const T = tgt(), forT = styleFor();
  // The colors belong to the tool whose button opened them (the reMarkable's highlighter, say), not the mouse's.
  const ink = forT ? inks[forT] : inkFor(T.tool);
  if (p.color) ink.color = p.color;
  if (p.size != null) ink.size = p.size;
  const sh = role.host && shared.shSel && shapes.get(shared.shSel);
  if (sh) {
    // A selected shape takes the color or thickness picked.
    const before = shCopy(sh);
    if (p.color) sh.color = p.color;
    if (p.size != null && sh.kind !== 'text') sh.w = SIZES.pen[p.size];
    shNet.put(sh); save();
    pushUndo({ type: 'shapes', before: [{ id: sh.id, sh: before }], after: [{ id: sh.id, sh: shCopy(sh) }] });
    updateToolbar();
    return;
  }
  if (p.color && !(T.tool === 'pen' || T.tool === 'hl')) T.tool = forT || 'pen';   // picking a color means "I want to write"
  toolChanged();
}
function toolChanged() {
  LOG('tool', `mouse: ${me.tool} ${inkFor(me.tool).color} size ${inkFor(me.tool).size} · reMarkable: ${rmT.tool}`);
  if (role.host) { store.set('rtn-class-rmtool', rmT); store.set('rtn-class-inks', inks); }
  updateToolbar();
  if (!role.host && student.connected) shared.net.tool({ type: me.tool, color: me.color, size: me.size });
}

// ---------- the toolbar can be dragged anywhere by its grip ----------
// Dropped near the left or right edge it stands up as a column. Double-tap the grip to put it back.
// Where it was put, for an upright screen (p) and a wide one (l): { v: column?, x, y: center as a share of the screen }
export const tbPos = { p: store.get('rtn-class-tb-p', 0) || null, l: store.get('rtn-class-tb-l', 0) || null };
export const orient = () => (innerWidth >= innerHeight ? 'l' : 'p');
// The teacher's toolbar goes where Settings say (the bottom, unless chosen otherwise); a student's stands on the left
// of a wide screen.
shared.tbPref = null; shared.stuStart = null;
const tbHome = () => (role.host && shared.tbPref ? (shared.tbPref === 'bottom' ? null : { v: true, x: shared.tbPref === 'right' ? 1 : 0, y: 0.5, home: true })
  : orient() === 'l' ? { v: true, x: 0, y: 0.5, home: true } : null);
export function placeToolbar() {
  const tb = $('#toolbar');
  // In the frame on a computer, the tools sit in the bottom bar. The student view puts them where the student has them.
  let pos = framed() ? null : (role.preview && role.dev ? role.dev.tb : tbPos[orient()]) || tbHome();
  tb.classList.toggle('vertical', !!(pos && pos.v));
  tb.style.left = tb.style.top = tb.style.bottom = tb.style.transform = '';
  if (pos && pos.home && role.host && rm.scr && tb.offsetHeight + 16 <= rm.scr.h) {
    // Inside the left (or right) of the reMarkable page, so the pen can tap the tools.
    Object.assign(tb.style, { left: Math.round(pos.x ? rm.scr.x + rm.scr.w - tb.offsetWidth - 8 : rm.scr.x + 8) + 'px', top: Math.round(rm.scr.y + rm.scr.h / 2 - tb.offsetHeight / 2) + 'px', bottom: 'auto', transform: 'none' });
    pos = false;
  }
  if (pos) {
    const r = tb.getBoundingClientRect();
    const x = clamp(pos.x * innerWidth - r.width / 2, 4, Math.max(4, innerWidth - r.width - 4));
    const y = clamp(pos.y * innerHeight - r.height / 2, 4, Math.max(4, innerHeight - r.height - 4));
    Object.assign(tb.style, { left: x + 'px', top: y + 'px', bottom: 'auto', transform: 'none' });
  } else if (pos === null && role.host && rm.scr && tb.offsetWidth + 16 <= rm.scr.w) {
    // Inside the bottom of the reMarkable page, so the pen can tap the tools.
    tb.style.left = Math.round(rm.scr.x + rm.scr.w / 2) + 'px';
    tb.style.bottom = Math.round(Math.max(8, shared.H - (rm.scr.y + rm.scr.h) + 8)) + 'px';
  }
  // Windows open on the right (Students, Notes…): a column of tools there steps out to their left.
  if (tb.classList.contains('vertical') && document.body.classList.contains('panel-open') && innerWidth > 700) {
    const r = tb.getBoundingClientRect(), pw = parseFloat(getComputedStyle(document.body).getPropertyValue('--panels-w')) || 332;
    const edge = innerWidth - pw - 12 - 8;
    if (r.right > edge) Object.assign(tb.style, { left: Math.round(Math.max(4, edge - r.width)) + 'px', transform: 'none' });
  }
  // A window open on the left (the teacher page's skill check): the tools step out from under it.
  if (shared.leftInset) {
    const r = tb.getBoundingClientRect();
    if (r.left < shared.leftInset && r.bottom > 60) tb.style.left = Math.round(parseFloat(getComputedStyle(tb).left) + shared.leftInset - r.left) + 'px';
  }
  if (!role.host) scheduleReport();
}
shared.leftInset = 0;
function bindGrip() {
  const g = $('#tb-grip'), tb = $('#toolbar');
  let d = null, lastTap = 0;
  g.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    closePops();
    try { g.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const r = tb.getBoundingClientRect();
    d = { dx: e.clientX - r.left, dy: e.clientY - r.top, sx: e.clientX, sy: e.clientY, moved: false };
  });
  g.addEventListener('pointermove', e => {
    if (!d) return;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 6) return;
    d.moved = true;
    const v = e.clientX < 70 || e.clientX > shared.W - 70;
    if (v !== tb.classList.contains('vertical')) {
      tb.classList.toggle('vertical', v);
      const r = tb.getBoundingClientRect();
      const gr = g.getBoundingClientRect();
      d.dx = gr.left - r.left + gr.width / 2; d.dy = gr.top - r.top + gr.height / 2;
    }
    const r = tb.getBoundingClientRect();
    const x = clamp(e.clientX - d.dx, 4, Math.max(4, shared.W - r.width - 4)), y = clamp(e.clientY - d.dy, 4, Math.max(4, shared.H - r.height - 4));
    Object.assign(tb.style, { left: x + 'px', top: y + 'px', bottom: 'auto', transform: 'none' });
  });
  const up = () => {
    if (!d) return;
    const moved = d.moved;
    d = null;
    if (moved) {
      const r = tb.getBoundingClientRect();
      tbPos[orient()] = { v: tb.classList.contains('vertical'), x: (r.left + r.width / 2) / shared.W, y: (r.top + r.height / 2) / shared.H };
    } else if (Date.now() - lastTap < 450) {
      tbPos[orient()] = null;
      toast('The toolbar is back in its usual spot.', 2000);
    } else { lastTap = Date.now(); return; }
    store.set('rtn-class-tb-' + orient(), tbPos[orient()] || 0);
    placeToolbar();
  };
  g.addEventListener('pointerup', up);
  g.addEventListener('pointercancel', up);
}
// Pop-ups open next to the toolbar, wherever it is.
export function positionPop(pop, near) {
  const tbEl = $('#toolbar'), r = pop.getBoundingClientRect(), m = 8;
  let tb = tbEl.getBoundingClientRect();
  // Next to one button: over it (or beside it, on an upright toolbar).
  if (near && !near.hidden) { const b = near.getBoundingClientRect(); tb = tbEl.classList.contains('vertical') ? { left: tb.left, right: tb.right, top: b.top, bottom: b.bottom, width: tb.width, height: b.height } : { left: b.left, right: b.right, top: tb.top, bottom: tb.bottom, width: b.width, height: tb.height }; }
  let x, y;
  if (tbEl.classList.contains('vertical')) {
    x = tb.right + m + r.width <= shared.W ? tb.right + m : Math.max(m, tb.left - m - r.width);
    y = clamp(tb.top + tb.height / 2 - r.height / 2, m, Math.max(m, shared.H - r.height - m));
  } else {
    x = clamp(tb.left + tb.width / 2 - r.width / 2, m, Math.max(m, shared.W - r.width - m));
    y = tb.top - m - r.height >= m ? tb.top - m - r.height : Math.min(tb.bottom + m, Math.max(m, shared.H - r.height - m));
  }
  Object.assign(pop.style, { left: x + 'px', top: y + 'px', bottom: 'auto', transform: 'none' });
}

export function updateToolbar() {
  const pen = role.host && rm.enabled;
  const mark = (b, on) => b.toggleAttribute('data-rm', !!(pen && on));
  for (const b of $$('#tool-buttons [data-tool]')) { b.setAttribute('aria-pressed', String(b.dataset.tool === me.tool)); mark(b, b.dataset.tool === rmT.tool); }
  $('#tools-btn').setAttribute('aria-pressed', String(['shape', 'text', 'fill', 'snip', 'cover'].includes(me.tool)));
  mark($('#tools-btn'), ['shape', 'text', 'fill', 'snip', 'cover'].includes(rmT.tool));
  for (const [id, t] of [['#text-add', 'text'], ['#fill-add', 'fill'], ['#snip-add', 'snip'], ['#cover-add', 'cover']]) { const b = $(id); if (b) { b.setAttribute('aria-pressed', String(me.tool === t)); mark(b, rmT.tool === t); } }
  for (const b of $$('#tools-pop [data-shape]')) { b.setAttribute('aria-pressed', String(me.tool === 'shape' && me.shape === b.dataset.shape)); mark(b, rmT.tool === 'shape' && rmT.shape === b.dataset.shape); }
  $('[data-tool="hand"]').hidden = viewLocked();
  for (const d of $$('.style-dot')) {
    d.style.setProperty('--c', me.color);
    d.style.setProperty('--s', [8, 12, 17][me.size] + 'px');
  }
  // Each pen shows its own color, under its icon.
  for (const t of ['pen', 'hl']) { const b = $(`#tool-buttons [data-tool="${t}"]`); if (b) b.style.setProperty('--pen-c', inks[t].color); }
  const sf = styleFor(), sty = sf ? inks[sf] : inkFor(me.tool);
  $('#style-pop').classList.toggle('for-hl', (sf || me.tool) === 'hl');
  for (const b of $$('#swatches .swatch')) b.setAttribute('aria-pressed', String(b.dataset.color === sty.color));
  for (const b of $$('#sizes .size')) b.setAttribute('aria-pressed', String(+b.dataset.size === sty.size));
  const lockedTools = !canChooseTools();
  $('#tool-buttons').hidden = lockedTools;
  $('#style-btn').hidden = true;
  if (lockedTools) closeStyle();
  const sk = $('#tool-buttons [data-tool="skill"]');
  if (sk) sk.hidden = !shared.skillHook;
  $('#locked-note').hidden = !lockedTools;
  if (lockedTools) {
    $('#locked-text').textContent = `${TEACHER} picked your ${TOOL_NAMES[me.tool]}`;
    $('#locked-note .style-dot').hidden = !(me.tool === 'pen' || me.tool === 'hl');
  }
  for (const b of $$('#zoom-ctl button')) b.disabled = viewLocked();
  updateTextBar();
  if (lockedTools !== updateToolbar.locked) { updateToolbar.locked = lockedTools; placeToolbar(); }
  updateCursor();
  shared.dirty = true;
}

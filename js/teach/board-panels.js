// Panels on the board
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './canvases.js?v=50';
import { shared } from './shared.js?v=50';
import { $, B, el } from './core.js?v=50';
import { nameOf } from './classrooms.js?v=50';
import { buildWidgetsPanel } from './widgets-panel.js?v=50';
import { buildLibrary, buildNotesPanel, wireBoardDrop } from './saved-graphs.js?v=50';
import { openClassSettings } from './classroom-settings.js?v=50';
import { buildSkillPanel } from './skill-checks.js?v=50';

// ---------- panels on the board ----------
// Students (the board's own), Notes, Resources, Files and the skill check all sit on the right, side by side, in
// the order they were opened: the first outermost, each one opened after it to the left of those already open.
// On a small screen they come up from the bottom, so only one at a time (the newest).
export const PANELS = ['panel', 'notes-panel', 'lib-panel', 'wg-panel', 'skill-panel'];
const openedAt = new Map();               // panel id -> when it was opened (a count)
let openCount = 0;
// Close a panel the way its own button would.
export function closePanel(id) {
  if (id === 'panel') $('#panel-close').click();
  else if ($('#' + id + '-btn')) $('#' + id + '-btn').click();
  else { const x = $('#' + id + ' .panel-head .x'); if (x) x.click(); }
}
export const narrow = () => innerWidth <= 700;
// A panel dragged wider by its left edge keeps that width (in this browser), the next time it opens too. Its usual
// width is the narrowest it goes; a double-click on the edge puts it back.
const panelW = (() => { try { const o = JSON.parse(localStorage.getItem('rtn-panel-w')); return o && typeof o === 'object' ? o : {}; } catch { return {}; } })();
const keepPanelW = () => { try { localStorage.setItem('rtn-panel-w', JSON.stringify(panelW)); } catch { /* fine */ } };
const grips = new Map();                  // panel id -> the handle on its left edge
function gripFor(p) {
  let g = grips.get(p.id);
  if (g) return g;
  g = el('div', { class: 'panel-grip', role: 'separator', 'aria-orientation': 'vertical', title: 'Drag to make it wider. Double-click: back to the usual width.' });
  document.body.append(g);
  g.addEventListener('pointerdown', e => {
    if (e.button) return;
    e.preventDefault();
    try { g.setPointerCapture(e.pointerId); } catch { /* fine */ }
    const x0 = e.clientX, w0 = p.getBoundingClientRect().width;
    g.classList.add('on');
    const move = ev => { panelW[p.id] = Math.round(w0 + x0 - ev.clientX); layoutPanels(); };
    const up = () => {
      g.classList.remove('on');
      g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up);
      panelW[p.id] = Math.round(p.getBoundingClientRect().width);          // what it came to (no narrower than usual)
      keepPanelW();
    };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  });
  g.addEventListener('dblclick', () => { delete panelW[p.id]; keepPanelW(); layoutPanels(); });
  grips.set(p.id, g);
  return g;
}
export function layoutPanels() {
  let open = PANELS.map(id => $('#' + id)).filter(p => p && !p.hidden);
  for (const id of [...openedAt.keys()]) if (!open.some(p => p.id === id)) openedAt.delete(id);
  for (const p of open) if (!openedAt.has(p.id)) openedAt.set(p.id, ++openCount);
  open.sort((a, b) => openedAt.get(a.id) - openedAt.get(b.id));
  if (narrow() && open.length > 1) {
    // The window got small with several open: close all but the newest.
    for (const p of open.slice(0, -1)) closePanel(p.id);
    return;                                   // closing them lays the panels out again
  }
  for (const [id, g] of grips) g.hidden = narrow() || !open.some(p => p.id === id);
  if (narrow()) {
    for (const p of PANELS.map(id => $('#' + id)).filter(Boolean)) { p.style.right = ''; p.style.width = ''; }
  } else {
    const w = Math.round(Math.max(240, Math.min(320, (innerWidth - 580) / Math.max(1, open.length) - 10)));     // leave room for the tools
    const most = Math.max(w, innerWidth - 420);
    let right = 12;
    for (const p of open) {
      // Its own width if it was dragged wider (never narrower than the usual one), its grip on its left edge.
      const pw = Math.round(Math.min(most, Math.max(w, panelW[p.id] || 0)));
      p.style.width = pw + 'px'; p.style.right = right + 'px';
      const g = gripFor(p), r = p.getBoundingClientRect();
      g.hidden = false;
      g.style.right = (right + pw - 5) + 'px'; g.style.top = r.top + 'px'; g.style.height = r.height + 'px';
      right += pw + 10;
    }
    // A docked preview is two panels wide, over the panels on the right.
    const pv = $('#preview'), pvOn = !!(pv && pv.open && pv.classList.contains('docked'));
    if (pv) {
      const w2 = Math.round(Math.max(240, Math.min(320, (innerWidth - 580) / 2 - 10)));
      pv.style.setProperty('--pv-w', (w2 * 2 + 10) + 'px');
      if (pvOn) right = Math.max(right, w2 * 2 + 10 + 22);
    }
    document.body.style.setProperty('--panels-w', (right - 10) + 'px');     // the toolbar and map stay clear of them
    document.body.classList.toggle('panel-open', open.length > 0 || pvOn);
    B.layout();
    return;
  }
  document.body.classList.toggle('panel-open', open.length > 0);
  B.layout();
}
export function sidePanel(c, id, label, title, inner) {
  const btn = el('button', { id: id + '-btn', type: 'button', class: 'chip', 'aria-expanded': 'false', 'aria-controls': id, title }, label);
  $('#panel-btn').before(btn);
  const panel = el('aside', { id, class: 'panel side-panel', 'aria-label': title });
  panel.hidden = true;
  panel.innerHTML = `<div class="panel-head"><h2>${label}</h2><button type="button" class="x" aria-label="Hide ${label.toLowerCase()}">×</button></div>
      <p class="muted sp-class"></p>${inner}`;
  $('.sp-class', panel).textContent = nameOf(c);
  $('#app').append(panel);
  const setOpen = open => {
    if (open && narrow()) {
      for (const other of PANELS) if (other !== id && $('#' + other) && !$('#' + other).hidden) {
        closePanel(other);
      }
    }
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    layoutPanels();
  };
  btn.addEventListener('click', () => setOpen(panel.hidden));
  $('.panel-head .x', panel).addEventListener('click', () => setOpen(false));
  return { panel, setOpen };
}
export function buildPanels(c, L) {
  shared.boardClass = c;
  // The Students panel opens and closes itself; the others move when it does.
  const stu = $('#panel');
  for (const p of [stu]) if (p) new MutationObserver(layoutPanels).observe(p, { attributes: true, attributeFilter: ['hidden'] });
  $('#panel-btn').addEventListener('click', () => {
    if (narrow() && !stu.hidden) for (const id of ['notes-panel', 'lib-panel', 'wg-panel', 'skill-panel']) if ($('#' + id) && !$('#' + id).hidden) closePanel(id);
  });
  addEventListener('resize', layoutPanels);
  buildNotesPanel(c);
  buildLibrary(L);
  buildWidgetsPanel(c);
  const sk = buildSkillPanel(c);
  // The Skill check window has a button of its own, beside Notes, Resources and Files.
  const skBtn = el('button', { id: 'skill-panel-btn', type: 'button', class: 'chip', 'aria-expanded': 'false', 'aria-controls': 'skill-panel', title: 'Skill checks for this classroom' }, 'Skill check');
  skBtn.addEventListener('click', () => sk.setOpen(sk.panel.hidden));
  new MutationObserver(() => skBtn.setAttribute('aria-expanded', String(!sk.panel.hidden))).observe(sk.panel, { attributes: true, attributeFilter: ['hidden'] });
  $('#panel-btn').before(skBtn);
  const gear = el('button', { id: 'class-gear-btn', type: 'button', class: 'chip gear-chip', title: 'Settings for this classroom', 'aria-label': 'Settings for this classroom' }, '⚙');
  gear.addEventListener('click', () => openClassSettings(c));
  $('#panel-btn').before(gear);
  wireBoardDrop();
  layoutPanels();
}

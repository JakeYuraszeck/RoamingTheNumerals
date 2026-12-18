// Widgets: drag one onto the board (or tap it to put it in the middle)
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { closePanel, narrow, sidePanel } from './board-panels.js?v=50';
import { $, $$, B, el, toast } from './core.js?v=50';
import { MAIN, tidyWgSizes } from './classrooms.js?v=50';
import { mountSavedGraphs } from './saved-graphs.js?v=50';
import { setSetting } from './classroom-settings.js?v=50';

// ---------- widgets: drag one onto the board (or tap it to put it in the middle) ----------
export const WG_TYPE = 'application/x-rtn-widget';
export const WG_ICONS = {
  graph: '<svg viewBox="0 0 48 36" aria-hidden="true"><rect x="1" y="1" width="46" height="34" rx="5" fill="#fff" stroke="#cfcbe0"/><path d="M6 18h36M24 5v26" stroke="#3a3850" stroke-width="1.4"/><path d="M8 30C15 30 18 6 24 6s9 24 16 24" fill="none" stroke="#c2185b" stroke-width="2.2" stroke-linecap="round"/><path d="M7 27L41 9" stroke="#313b88" stroke-width="2.2" stroke-linecap="round"/></svg>',
  calc: '<svg viewBox="0 0 48 36" aria-hidden="true"><rect x="1" y="1" width="46" height="34" rx="5" fill="#fff" stroke="#cfcbe0"/><rect x="1" y="1" width="46" height="8" rx="4" fill="#f3f1f9"/><path d="M7 16h15M7 24h11M7 31h13" stroke="#3a3850" stroke-width="1.8" stroke-linecap="round"/><path d="M30 16h11M33 24h8" stroke="#980453" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
// Two views: New widgets (drag one onto the board) and Widget settings, the control center of the graph picked on
// the board. Its settings come in pages, picked just under the two views: Equations and Graph settings.
export function buildWidgetsPanel(c) {
  const { panel, setOpen } = sidePanel(c, 'wg-panel', 'Widgets', 'Widgets to drag onto the board, and the settings of the one picked', `
      <div class="wg-views" role="tablist" aria-label="Widgets">
        <button type="button" class="seg" role="tab" data-v="new" aria-selected="true">New widgets</button>
        <button type="button" class="seg" role="tab" data-v="set" aria-selected="false">Widget settings</button>
      </div>
      <div class="wg-view" data-v="new">
        <p class="muted wg-help">Drag one onto the board, or tap it to put it in the middle. Grab its top bar to move it; double-click its name to rename it.</p>
        <div class="wg-tiles"></div>
      </div>
      <div class="wg-view" data-v="set" hidden>
        <div class="wg-ctl">
          <div class="wg-pages" role="tablist" aria-label="Settings pages">
            <button type="button" class="pg" role="tab" data-p="eqs" aria-selected="true">Equations</button>
            <button type="button" class="pg" role="tab" data-p="saved" aria-selected="false">Saved graphs</button>
            <button type="button" class="pg" role="tab" data-p="graph" aria-selected="false">Graph settings</button>
          </div>
          <p class="muted wg-none">Tap a graph or a calculator on the board, and its settings show here.</p>
          <div class="wg-page" data-p="saved" hidden>
            <div class="sg-save"><button type="button" class="chip sg-up"></button><button type="button" class="chip sg-new">Save as new</button></div>
            <p class="muted sg-hint"></p>
            <input type="search" class="sg-search" maxlength="60" placeholder="Search saved graphs" aria-label="Search saved graphs: names, folders and equations">
            <div class="sg-bar"><nav class="sg-crumbs" aria-label="Folder"></nav><button type="button" class="link-btn sg-fold">+ Folder</button></div>
            <ul class="sg-list" aria-label="Saved graphs"></ul>
          </div>
          <div class="wg-page" data-p="eqs">
            <p class="muted wg-where"></p>
            <div class="wg-eqs"><canvas class="wg-eq-canvas" aria-label="The graph's equations: tap one to type, drag a dot to move a line"></canvas></div>
          </div>
          <div class="wg-page" data-p="graph" hidden>
            <div class="wg-row wg-gonly"><span>Where the equations go</span><div class="wg-seg" data-k="loc">
              <button type="button" class="seg" data-val="panel">Panel</button><button type="button" class="seg" data-val="dock">Under the grid</button><button type="button" class="seg" data-val="apart">Own window</button>
            </div></div>
            <div class="wg-row"><span>Angles</span><div class="wg-seg" data-k="deg">
              <button type="button" class="seg" data-val="0">Radians</button><button type="button" class="seg" data-val="1">Degrees</button>
            </div></div>
            <label class="wg-check wg-gonly"><input type="checkbox" data-k="grid"> Grid lines</label>
            <label class="wg-check wg-gonly"><input type="checkbox" data-k="nums"> Numbers on the axes</label>
            <div class="wg-row wg-axes wg-gonly"><span>Axis names</span>
              <input type="text" maxlength="24" data-ax="0" placeholder="x-axis" aria-label="Name of the x-axis">
              <input type="text" maxlength="24" data-ax="1" placeholder="y-axis" aria-label="Name of the y-axis">
            </div>
            <div class="wg-row wg-axes wg-steps wg-gonly"><span>Grid steps <small class="muted">(blank: automatic; pi/2 counts in π)</small></span>
              <input type="text" maxlength="16" data-step="xs" placeholder="x: auto" aria-label="Step along the x-axis, like 1 or pi/2">
              <input type="text" maxlength="16" data-step="ys" placeholder="y: auto" aria-label="Step along the y-axis, like 1 or 0.5">
            </div>
            <div class="wg-sizes">
              <label class="wg-size"><span>Element size</span><input type="range" data-n="es" min="0.6" max="2.5" step="0.05" aria-label="Size of the graph's title, buttons and list header"><output></output></label>
              <label class="wg-size wg-gonly"><span>Line thickness</span><input type="range" data-n="lw" min="0.5" max="10" step="0.5"><output></output></label>
              <label class="wg-size wg-gonly"><span>Label size</span><input type="range" data-n="pfs" min="1" max="32" step="1" aria-label="Size of the coordinates at points and the equations on the curves"><output></output></label>
              <label class="wg-size wg-gonly"><span>Number size</span><input type="range" data-n="nfs" min="8" max="28" step="1"><output></output></label>
              <label class="wg-size"><span>Equation size</span><input type="range" data-n="efs" min="14" max="40" step="1"><output></output></label>
              <button type="button" class="chip wg-defsz" title="Every new graph, in every classroom, starts with these sizes">Set default sizes</button>
            </div>
            <label class="wg-check"><input type="checkbox" data-k="lock"> Lock for the student <small class="muted">(they can look, not change)</small></label>
            <label class="wg-check wg-gonly"><input type="checkbox" data-k="slw"> Slider window for the student <small class="muted">(a window beside the graph with its sliders)</small></label>
          </div>
        </div>
      </div>`);
  $('.sp-class', panel).remove();               // the classroom's name isn't needed here
  const box = $('.wg-tiles', panel);
  for (const w of B.widgets()) {
    const t = el('button', { type: 'button', class: 'wg-tile', draggable: 'true', title: `Add a ${w.name.toLowerCase()} to the board` });
    t.innerHTML = `${WG_ICONS[w.type] || ''}<span><b></b><small></small></span>`;
    $('b', t).textContent = w.name;
    $('small', t).textContent = w.note;
    t.addEventListener('dragstart', e => { e.dataTransfer.setData(WG_TYPE, w.type); e.dataTransfer.effectAllowed = 'copy'; });
    t.addEventListener('click', () => { B.addWidget(w.type); if (narrow()) closePanel('wg-panel'); });
    box.append(t);
  }
  const view = v => {
    for (const b of $$('.wg-views .seg', panel)) b.setAttribute('aria-selected', String(b.dataset.v === v));
    for (const d of $$('.wg-view', panel)) d.hidden = d.dataset.v !== v;
    B.wgRedraw();
  };
  for (const b of $$('.wg-views .seg', panel)) b.addEventListener('click', () => view(b.dataset.v));
  // The pages: Equations and Graph settings are for the graph picked; Saved graphs shows with or without one.
  let curPage = 'eqs', info = null;
  const paint = () => {
    for (const b of $$('.wg-pages .pg', panel)) b.setAttribute('aria-selected', String(b.dataset.p === curPage));
    for (const d of $$('.wg-page', panel)) d.hidden = d.dataset.p !== curPage || (!info && curPage !== 'saved');
    $('.wg-none', panel).hidden = !!info || curPage === 'saved';
  };
  const saved = mountSavedGraphs($('.wg-page[data-p="saved"]', panel));
  const page = p => {
    curPage = p;
    paint();
    if (p === 'saved') saved.shown();
    B.wgRedraw();
  };
  for (const b of $$('.wg-pages .pg', panel)) b.addEventListener('click', () => page(b.dataset.p));
  // Back to this tab: Saved graphs may have changed in another one.
  addEventListener('focus', () => { if (curPage === 'saved' && !panel.hidden) saved.shown(); });
  // The graph the settings are for, and what it says now.
  const set = patch => { if (info) B.wgSet(info.id, patch); };
  for (const g of $$('.wg-seg', panel)) {
    for (const b of $$('.seg', g)) b.addEventListener('click', () => {
      if (!info) return;
      if (g.dataset.k === 'loc') B.wgLoc(info.id, b.dataset.val);
      else set({ deg: b.dataset.val === '1' });
    });
  }
  for (const cb of $$('.wg-check input', panel)) cb.addEventListener('change', () => {
    if (cb.dataset.k === 'slw') { if (info) B.wgSliderWin(info.id, cb.checked); }      // a window on the board, not a setting
    else set({ [cb.dataset.k]: cb.checked });
  });
  const axes = $$('.wg-axes input[data-ax]', panel);
  for (const inp of axes) inp.addEventListener('input', () => set({ ax: axes.map(q => q.value) }));
  // The grid's steps: taken when typed (a blank one is automatic); one that isn't a number turns red.
  const steps = $$('.wg-steps input', panel);
  for (const inp of steps) {
    const go = () => {
      const t = inp.value.trim(), L = t && window.MathKit ? window.MathKit.analyze([t]).lines[0] : null;
      const ok = !t || (L && L.kind === 'value' && L.value > 0);
      inp.classList.toggle('bad', !ok);
      if (ok) set({ [inp.dataset.step]: t });
    };
    inp.addEventListener('input', go);
  }
  // Sizes: they change as the slider moves.
  const sizes = $$('.wg-size input', panel);
  const shown = inp => { $('output', inp.parentElement).textContent = inp.dataset.n === 'lw' ? (+inp.value).toFixed(1) : inp.dataset.n === 'es' ? Math.round(inp.value * 100) + '%' : inp.value + ' pt'; };
  for (const inp of sizes) inp.addEventListener('input', () => { shown(inp); set({ [inp.dataset.n]: +inp.value }); });
  // Set default sizes: this graph's sizes (a calculator's, for calculators) become the ones every new one starts with.
  $('.wg-defsz', panel).addEventListener('click', () => {
    if (!info) return;
    const kind = info.calc ? 'calc' : 'graph', keep = info.calc ? ['es', 'efs'] : ['es', 'lw', 'pfs', 'nfs', 'efs'];
    const s = {};
    for (const q of keep) if (Number.isFinite(+info.st[q])) s[q] = +info.st[q];
    setSetting('wgSizes', tidyWgSizes({ ...MAIN.settings.wgSizes, [kind]: s }));
    toast(info.calc ? 'New calculators, in every classroom, now start with these sizes.' : 'New graphs, in every classroom, now start with these sizes.', 3500);
  });
  new MutationObserver(() => B.wgRedraw()).observe(panel, { attributes: true, attributeFilter: ['hidden', 'style'] });
  B.wgPanel({
    canvas: $('.wg-eq-canvas', panel),
    show(o) {
      info = o;
      paint();
      saved.picked(o);
      if (!o) return;
      $('.wg-eqs', panel).hidden = o.loc !== 'panel';
      // A calculator: its list is always in it, and it has no grid to set.
      for (const d of $$('.wg-gonly', panel)) d.hidden = !!o.calc;
      $('.wg-pages .pg[data-p="graph"]', panel).textContent = o.calc ? 'Settings' : 'Graph settings';     // (three tabs on one line)
      const where = $('.wg-where', panel);
      where.textContent = o.calc ? 'Its lines are in the calculator, on the board. Tap one there to type.' : o.loc === 'dock' ? 'They hang under the grid, on the board. Drag the bottom of the list to make it taller or shorter. (Where they go is in Graph settings.)' : o.loc === 'apart' ? 'They are in a window of their own, on the board. (Where they go is in Graph settings.)' : '';
      where.hidden = o.loc === 'panel';
      const on = (g, val) => { for (const b of $$('.seg', g)) b.setAttribute('aria-pressed', String(b.dataset.val === val)); };
      on($('.wg-seg[data-k="loc"]', panel), o.loc);
      on($('.wg-seg[data-k="deg"]', panel), o.st.deg ? '1' : '0');
      for (const cb of $$('.wg-check input', panel)) cb.checked = !!o.st[cb.dataset.k];
      axes.forEach((inp, i) => { if (document.activeElement !== inp) inp.value = o.st.ax[i] || ''; });
      for (const inp of steps) if (document.activeElement !== inp) { inp.value = o.st[inp.dataset.step] || ''; inp.classList.remove('bad'); }
      for (const inp of sizes) if (document.activeElement !== inp) { inp.value = o.st[inp.dataset.n]; shown(inp); }
    },
    // A graph was picked on the board: its settings show (the panel stays shut if it was).
    use() { view('set'); },
  });
  void setOpen;
}

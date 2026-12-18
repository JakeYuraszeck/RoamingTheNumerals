// Saved graphs: graphs and calculators kept for every whiteboard in every classroom
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { WG_ICONS, WG_TYPE } from './widgets-panel.js?v=50';
import { shared } from './shared.js?v=50';
import { $, $$, ask, askText, B, el, elWith, toast } from './core.js?v=50';
import { data, readJson, writeJson } from './folder.js?v=50';
import { saveSoon } from './classrooms.js?v=50';
import { addTodo, refreshTodos, sortable } from './todos.js?v=50';
import { closePanel, narrow, sidePanel } from './board-panels.js?v=50';
import { renderTraits } from './traits.js?v=50';
import { addIdea, refreshIdeas, tabbable } from './ideas.js?v=50';
import { closed, dropItem, isStack, libByKey, partsOf, R, resOfItem, saveClosed } from './libraries.js?v=50';
import { openPreview, thumbInto } from './previews.js?v=50';
import { renumber } from './file-question.js?v=50';
import { libInsert, searchLib } from './tags-page.js?v=50';
import { RES_TYPE } from './library-view.js?v=50';
import { clipsOf, isClip } from './resources.js?v=50';
import { urlPool } from './canvas-resources.js?v=50';

// ---------- Saved graphs: graphs and calculators kept for every whiteboard in every classroom ----------
// Classroom Data/graphs.json: { folders: [{ id, name, in }], items: [{ id, name, in, calc, at, wg: { k, w, h, st } }] }.
// `in` is the folder it's in ('' for the top); folders go three deep. Everything about a graph is kept: its list,
// sliders, folders, view, settings, labels and clicked points. A graph on the board remembers the saved graph it
// came from (st.sv), so Save changes updates that one. The file is read again before each change, so what another
// tab saved isn't lost.
const SG_TYPE = 'application/x-rtn-saved-graph';
const SG_DEPTH = 3;
const SG = { folders: [], items: [] };
const sgOk = id => typeof id === 'string' && /^[A-Za-z0-9]{1,16}$/.test(id);
const sgNew = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const sgName = (t, n = 60) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, n);
async function sgLoad() {
  const j = (data && await readJson(data, 'graphs.json', null)) || {};
  const fs = (Array.isArray(j.folders) ? j.folders : []).filter(f => f && sgOk(f.id))
    .map(f => ({ id: f.id, name: sgName(f.name) || 'Folder', in: sgOk(f.in) ? f.in : '' }));
  const by = new Map(fs.map(f => [f.id, f]));
  for (const f of fs) {
    if (!by.has(f.in)) { f.in = ''; continue; }
    const seen = new Set([f.id]);                       // a loop of folders: this one goes to the top
    for (let p = by.get(f.in); p; p = by.get(p.in)) { if (seen.has(p.id)) { f.in = ''; break; } seen.add(p.id); }
  }
  SG.folders = fs;
  SG.items = (Array.isArray(j.items) ? j.items : []).filter(it => it && sgOk(it.id) && it.wg && it.wg.st && typeof it.wg.st === 'object')
    .map(it => ({ id: it.id, name: sgName(it.name) || 'Graph', in: by.has(it.in) ? it.in : '', calc: !!it.wg.st.calc, at: +it.at || 0, wg: it.wg }));
}
async function sgChange(fn) {
  await sgLoad();
  const r = fn();
  try { await writeJson(data, 'graphs.json', { folders: SG.folders, items: SG.items }); } catch { toast('Could not save your saved graphs.', 5000); }
  return r;
}
const sgFolder = id => SG.folders.find(f => f.id === id);
const sgPath = id => { const out = []; for (let f = sgFolder(id); f && out.length < 20; f = sgFolder(f.in)) out.unshift(f); return out; };
const sgDepth = id => sgPath(id).length;                                  // the top is 0
const sgKids = id => SG.folders.filter(f => f.in === id);
const sgHeight = id => 1 + Math.max(0, ...sgKids(id).map(f => sgHeight(f.id)));    // a folder and the folders under it
const sgInside = (id, top) => sgPath(id).some(f => f.id === top);        // is folder id top, or under it?
const sgCount = id => SG.items.filter(it => it.in && sgInside(it.in, id)).length;
// A line as it reads: a_{1} is a_1, {(a)/(b)} is (a)/(b).
const sgPretty = s => s.replace(/_\{([^{}]*)\}/g, '_$1').replace(/\{\(([^{}()]*)\)\/\(([^{}()]*)\)\}/g, '($1)/($2)').replace(/\^2(?![\d.])/g, '²').replace(/\^3(?![\d.])/g, '³')
  .replace(/\*/g, '·').replace(/\s+/g, ' ').trim();
// Its lines, as they read (not the sliders made for its letters).
const sgLines = it => (Array.isArray(it.wg.st.ex) ? it.wg.st.ex : []).filter(e => e && !e.fd && !e.au && typeof e.s === 'string' && e.s.trim()).map(e => sgPretty(e.s));
// What goes on the board: the saved graph, remembering where it came from.
const sgOut = it => ({ ...it.wg, st: { ...it.wg.st, sv: it.id } });
const sgSort = a => a.slice().sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true, sensitivity: 'base' }));

// The Saved graphs page of the Widgets panel. picked(info): the graph picked on the board changed (or null).
// shown(): the page came into view (the file is read again).
export function mountSavedGraphs(page) {
  let cur = '', info = null, menu = '', key = '';
  const list = $('.sg-list', page), search = $('.sg-search', page), up = $('.sg-up', page), again = $('.sg-new', page), hint = $('.sg-hint', page);
  const what = calc => (calc ? 'calculator' : 'graph');
  const fromIt = () => (info && info.sv ? SG.items.find(q => q.id === info.sv) : null);
  const here = () => (cur ? `the folder “${sgFolder(cur).name}”` : 'Saved graphs');
  function paintSave() {
    $('.sg-save', page).hidden = !info;
    if (!info) { hint.textContent = 'Pick a graph or a calculator on the board to save it. Saved ones can go on any whiteboard, in any classroom.'; return; }
    const it = fromIt();
    up.textContent = it ? 'Save changes' : `Save this ${what(info.calc)}`;
    again.hidden = !it;
    hint.textContent = it ? `This ${what(info.calc)} came from “${it.name}”. Save changes updates it; Save as new keeps it and makes another, in ${here()}.`
      : `It goes in ${here()}.`;
  }
  async function saveNew() {
    const id0 = info && info.id, wg = id0 && B.wgGet(id0);
    if (!wg) return;
    const name = await askText(`Name the saved ${what(info.calc)}`, info.name);
    if (name == null) return;
    const nm = sgName(name) || info.name, id = sgNew();
    delete wg.st.sv;
    await sgChange(() => { SG.items.push({ id, name: nm, in: sgFolder(cur) ? cur : '', calc: !!wg.st.calc, at: Date.now(), wg }); });
    B.wgSet(id0, { sv: id });
    toast(`Saved “${nm}”.`, 2500);
    render();
  }
  async function saveOver() {
    const id0 = info && info.id, sv = info && info.sv, wg = id0 && B.wgGet(id0);
    if (!wg || !sv) return;
    delete wg.st.sv;
    const it = await sgChange(() => { const q = SG.items.find(x => x.id === sv); if (q) { q.wg = wg; q.calc = !!wg.st.calc; q.at = Date.now(); } return q; });
    if (it) toast(`Saved the changes to “${it.name}”.`, 2500);
    else { render(); await saveNew(); return; }           // it was deleted (here or in another tab): a new one, then
    render();
  }
  up.addEventListener('click', () => (fromIt() ? saveOver() : saveNew()));
  again.addEventListener('click', () => saveNew());
  search.addEventListener('input', () => { menu = ''; render(); });
  $('.sg-fold', page).addEventListener('click', async () => {
    const name = sgName(await askText('Name the new folder', ''));
    if (!name) return;
    await sgChange(() => {
      if (cur && !sgFolder(cur)) cur = '';
      if (sgDepth(cur) < SG_DEPTH) SG.folders.push({ id: sgNew(), name, in: cur });
    });
    render();
  });
  const go = id => { cur = id; menu = ''; render(); };
  // Add to board, or in place of the graph picked (a graph for a graph, a calculator for a calculator).
  const add = it => { B.wgAddSaved(sgOut(it)); if (narrow()) closePanel('wg-panel'); };
  const replace = it => {
    if (!info || !!info.calc !== it.calc) return;
    if (B.wgReplace(info.id, sgOut(it))) toast(`“${it.name}” is in place of that ${what(it.calc)}. Undo brings the old one back.`, 4000);
  };
  const btn = (label, cls, fn) => { const b = el('button', { type: 'button', class: cls }, label); b.addEventListener('click', fn); return b; };
  const menuBtn = id => {
    const b = btn('⋯', 'sg-more', () => { menu = menu === id ? '' : id; render(); });
    b.setAttribute('aria-label', 'More'); b.setAttribute('aria-expanded', String(menu === id));
    return b;
  };
  // Move to: the top, or any folder it may go in (a folder never into itself, and never deeper than three).
  function moveTo(kind, obj) {
    const s = el('select', { class: 'sg-move', 'aria-label': 'Move to' });
    s.append(el('option', { value: '' }, 'Move to…'));
    const ok = f => (kind === 'item' ? true : !sgInside(f.id, obj.id) && sgDepth(f.id) + sgHeight(obj.id) <= SG_DEPTH);
    if (obj.in) s.append(el('option', { value: '/' }, 'Saved graphs (the top)'));
    const walk = (id, pre) => { for (const f of sgSort(sgKids(id))) { if (ok(f) && f.id !== obj.in) s.append(el('option', { value: f.id }, pre + f.name)); walk(f.id, pre + f.name + ' › '); } };
    walk('', '');
    s.disabled = s.options.length < 2;
    s.addEventListener('change', async () => {
      const to = s.value === '/' ? '' : s.value;
      if (!s.value) return;
      await sgChange(() => {
        const list2 = kind === 'item' ? SG.items : SG.folders, o = list2.find(x => x.id === obj.id), f = to && sgFolder(to);
        if (!o || (to && !f)) return;
        if (kind === 'folder' && to && (sgInside(to, o.id) || sgDepth(to) + sgHeight(o.id) > SG_DEPTH)) return;
        o.in = to;
      });
      menu = '';
      render();
    });
    return s;
  }
  const acts = (...kids) => { const d = el('div', { class: 'sg-acts' }); d.append(...kids); return d; };
  function folderRow(f, path) {
    const li = el('li', { class: 'sg-row sg-folder' }), n = sgCount(f.id), sub = sgKids(f.id).length;
    const open = btn('', 'sg-open', () => { search.value = ''; go(f.id); });
    open.title = 'Open this folder';
    const t = el('span', { class: 'sg-text' });
    t.append(el('b', {}, f.name), el('small', { class: 'muted' }, (path && f.in ? 'In ' + sgPath(f.in).map(p => p.name).join(' › ') + ' · ' : '')
      + (n === 1 ? '1 saved' : `${n} saved`) + (sub ? ` · ${sub} folder${sub === 1 ? '' : 's'}` : '')));
    open.append(el('span', { class: 'sg-ic sg-ic-f', 'aria-hidden': 'true' }), t);
    li.append(elWith('div', { class: 'sg-head' }, open, menuBtn(f.id)));
    if (menu === f.id) li.append(acts(
      btn('Rename', 'link-btn', async () => {
        const name = sgName(await askText('Rename the folder', f.name));
        if (!name) return;
        await sgChange(() => { const o = sgFolder(f.id); if (o) o.name = name; });
        menu = ''; render();
      }),
      moveTo('folder', f),
      btn('Delete', 'link-btn danger', async () => {
        if ((n || sub) && !await ask(`Delete the folder “${f.name}” and everything in it (${n === 1 ? '1 saved graph' : `${n} saved graphs`})? Graphs already on whiteboards stay.`)) return;
        await sgChange(() => {
          const gone = new Set(SG.folders.filter(q => sgInside(q.id, f.id)).map(q => q.id));
          SG.items = SG.items.filter(it => !gone.has(it.in));
          SG.folders = SG.folders.filter(q => !gone.has(q.id));
        });
        if (cur && !sgFolder(cur)) cur = '';
        menu = ''; render();
      })));
    return li;
  }
  function itemRow(it, path) {
    const li = el('li', { class: 'sg-row sg-item', draggable: 'true', title: 'Drag it onto the board, or use the buttons' });
    li.addEventListener('dragstart', e => { e.dataTransfer.setData(SG_TYPE, it.id); e.dataTransfer.effectAllowed = 'copy'; });
    const ls = sgLines(it), t = el('span', { class: 'sg-text' });
    t.append(el('b', {}, it.name));
    t.append(el('small', { class: 'sg-eq' }, ls.length ? ls.slice(0, 2).join('     ') + (ls.length > 2 ? `     +${ls.length - 2} more` : '') : 'Nothing typed in it'));
    if (path && it.in) t.append(el('small', { class: 'muted' }, 'In ' + sgPath(it.in).map(p => p.name).join(' › ')));
    const ic = el('span', { class: 'sg-ic', title: it.calc ? 'A calculator' : 'A graph' });
    ic.innerHTML = WG_ICONS[it.calc ? 'calc' : 'graph'] || '';
    li.append(elWith('div', { class: 'sg-head' }, ic, t, menuBtn(it.id)));
    const r = btn(`Replace this ${what(it.calc)}`, 'chip', () => replace(it));
    r.disabled = !info || !!info.calc !== it.calc;
    r.title = !info ? `Pick a ${what(it.calc)} on the board first` : r.disabled ? `The one picked is a ${what(info.calc)}; this is a ${what(it.calc)}`
      : `Put this in place of “${info.name}” (undo puts it back)`;
    li.append(elWith('div', { class: 'sg-btns' }, btn('Add to board', 'chip', () => add(it)), r));
    if (menu === it.id) li.append(acts(
      btn('Rename', 'link-btn', async () => {
        const name = sgName(await askText(`Rename the saved ${what(it.calc)}`, it.name));
        if (!name) return;
        await sgChange(() => { const o = SG.items.find(x => x.id === it.id); if (o) o.name = name; });
        menu = ''; render();
      }),
      moveTo('item', it),
      btn('Delete', 'link-btn danger', async () => {
        if (!await ask(`Delete “${it.name}” from Saved graphs? Any copy already on a whiteboard stays.`)) return;
        await sgChange(() => { SG.items = SG.items.filter(x => x.id !== it.id); });
        menu = ''; render();
      })));
    return li;
  }
  function render() {
    if (cur && !sgFolder(cur)) cur = '';
    paintSave();
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    $('.sg-bar', page).hidden = !!words.length;
    const trail = [{ id: '', name: 'Saved graphs' }, ...sgPath(cur)];
    $('.sg-crumbs', page).replaceChildren(...trail.flatMap((f, i) => {
      const b = btn(f.name, 'sg-crumb', () => go(f.id));
      if (i === trail.length - 1) b.setAttribute('aria-current', 'true');
      return i ? [el('span', { class: 'sg-sep', 'aria-hidden': 'true' }, '›'), b] : [b];
    }));
    $('.sg-fold', page).hidden = sgDepth(cur) >= SG_DEPTH;
    const rows = [];
    if (words.length) {
      // Search: every saved graph and folder, by its name, the folders it's in, and its equations.
      const has = parts => { const h = parts.join(' ').toLowerCase(); return words.every(w => h.includes(w)); };
      for (const f of sgSort(SG.folders)) if (has([f.name])) rows.push(folderRow(f, true));
      for (const it of sgSort(SG.items)) if (has([it.name, ...sgPath(it.in).map(f => f.name), ...sgLines(it)])) rows.push(itemRow(it, true));
      if (!rows.length) rows.push(el('li', { class: 'sg-empty muted' }, 'Nothing saved matches that.'));
    } else {
      for (const f of sgSort(sgKids(cur))) rows.push(folderRow(f));
      for (const it of sgSort(SG.items.filter(q => q.in === cur))) rows.push(itemRow(it));
      if (!rows.length) rows.push(el('li', { class: 'sg-empty muted' }, cur ? 'Nothing in this folder yet.' : 'Nothing saved yet. Pick a graph or a calculator on the board, then save it here.'));
    }
    list.replaceChildren(...rows);
  }
  return {
    picked(o) {
      info = o;
      const k = o ? [o.id, o.calc, o.sv, o.name].join('|') : '';
      if (k !== key) { key = k; render(); }
    },
    shown() { sgLoad().then(render, () => render()); },
  };
}

// The classroom's notes and to-dos.
shared.boardClass = null;
export function buildNotesPanel(c) {
  sidePanel(c, 'notes-panel', 'Notes', 'Notes and to-dos for this classroom', `
      <textarea id="np-notes" class="notes" placeholder="What you talked about, what clicked, what to come back to…"></textarea>
      <p id="np-saved" class="saved-note" aria-live="polite"></p>
      <div id="np-traits" class="traits"></div>
      <h3>To-do</h3>
      <ul id="np-actions" class="actions"></ul>
      <form id="np-add" class="add-action">
        <input id="np-add-text" maxlength="200" placeholder="Add an action item" aria-label="New action item">
        <button type="submit" class="chip">Add</button>
      </form>
      <h3>RTNC ideas</h3>
      <form id="np-idea" class="add-action">
        <input id="np-idea-text" maxlength="500" placeholder="An idea for the classroom…" aria-label="New RTNC idea">
        <button type="submit" class="chip">Add</button>
      </form>
      <ul class="idea-list np-ideas"></ul>`);
  const notes = $('#np-notes');
  notes.value = c.notes;
  notes.addEventListener('input', () => { c.notes = notes.value; saveSoon(c); });
  tabbable(notes);
  renderTraits($('#np-traits'), c);
  $('#np-idea').addEventListener('submit', e => {
    e.preventDefault();
    const t = $('#np-idea-text').value.trim();
    if (!t) return;
    $('#np-idea-text').value = '';
    addIdea(t);
    toast('Saved to your RTNC ideas on Home.', 2000);
  });
  refreshIdeas();
  $('#np-add').addEventListener('submit', e => {
    e.preventDefault();
    const t = $('#np-add-text').value.trim();
    if (!t) return;
    $('#np-add-text').value = '';
    addTodo(c, t);
  });
  sortable($('#np-actions'));
  refreshTodos();
}

// The Library on the board: your resources, this classroom's files, and your question bank, one at a time (picked
// at the top). Clicking anything opens its preview first, with Add to the board and Delete; dragging
// one onto the board still drops it there. A lesson board has no classroom, so no Files.
shared.boardCanvas = null;                  // the canvas open on the board
export function buildLibrary(L) {
  const tabs = [['res', 'Resources'], ...(L ? [['files', 'Files']] : []), ['qb', 'Question bank']];
  const { panel, setOpen } = sidePanel(shared.boardClass, 'lib-panel', 'Library', L ? "Your resources, this classroom's files and your question bank" : 'Your resources and your question bank', `
      <div class="seg lib-tabs" role="group" aria-label="Show">${tabs.map(([k, n]) => `<button type="button" data-tab="${k}">${n}</button>`).join('')}</div>
      ${tabs.map(([k]) => `<div class="lib-sec" data-sec="${k}" hidden></div>`).join('')}`);
  if (!L) $('.sp-class', panel).remove();
  mountLibList($('[data-sec="res"]', panel), R, 'res-panel', 'Resources', 'No resources yet. Add them from Resources, on the left.');
  if (L) mountLibList($('[data-sec="files"]', panel), L, 'files-panel', 'Files', 'No files yet. Drop pictures or PDFs on the board, or add them on the classroom\'s page.',
    '<label class="toggle small-toggle rp-only"><input type="checkbox"> Only this whiteboard</label>');
  let tab = localStorage.getItem('rtn-teach-lib-tab') || 'res';
  if (!tabs.some(([k]) => k === tab)) tab = 'res';
  const qb = mountQBank($('[data-sec="qb"]', panel));
  const show = () => {
    for (const b of $$('.lib-tabs button', panel)) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
    for (const s of $$('.lib-sec', panel)) s.hidden = s.dataset.sec !== tab;
    if (tab === 'qb' && !panel.hidden) qb.load();          // questions made in Resources since
  };
  for (const b of $$('.lib-tabs button', panel)) b.addEventListener('click', () => { tab = b.dataset.tab; localStorage.setItem('rtn-teach-lib-tab', tab); show(); });
  new MutationObserver(() => { if (!panel.hidden) show(); }).observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  show();
  return { panel, setOpen };
}
// The Question bank: the questions made in Resources (Make a question), found by name or tag. Picking one shows one
// version of it (New numbers makes another); Add to the board, or dragging it there, puts that version on the board
// with its numbers fixed: its words and math as pictures, its graphs as the board's own graphs.
const QB_TYPE = 'application/x-rtn-question';
let qbDrag = null;                       // the version being dragged onto the board, as the board takes it
function mountQBank(sec) {
  const Q = window.RTNQuestions;
  sec.innerHTML = `<input class="search rp-q" type="search" placeholder="Search by name or tag…" autocomplete="off" aria-label="Search your questions">
      <div class="qb-list"></div><div class="qb-one" hidden></div>`;
  const find = $('.rp-q', sec), list = $('.qb-list', sec), one = $('.qb-one', sec);
  let qs = [], cur = null, m = null, pins = new Map();      // pins: branches picked by hand (by their notes)
  async function load() {
    const j = Q && data ? await readJson(data, 'questions.json', null) : null;
    qs = (j && Array.isArray(j.questions) ? j.questions : []).map(Q.clean).filter(Boolean);
    if (cur) cur = qs.find(x => x.id === cur.id) || null;
    draw();
  }
  // Every word typed is in its name or one of its tags.
  const hit = (x, words) => words.every(w => x.name.toLowerCase().includes(w) || (x.tags || []).some(t => t.toLowerCase().includes(w)));
  function draw() {
    if (cur) { drawOne(); return; }
    one.hidden = true; list.hidden = false; find.hidden = !qs.length;
    if (!qs.length) { list.replaceChildren(el('p', { class: 'muted rp-none' }, 'No questions yet. Make them in Resources, under Make a question.')); return; }
    const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = qs.filter(x => hit(x, words)).sort((a, b) => b.updated - a.updated);
    if (!hits.length) { list.replaceChildren(el('p', { class: 'muted rp-empty' }, 'Nothing matches.')); return; }
    const tagsOf = x => elWith('span', { class: 'qb-tags' }, ...x.tags.map(t => el('span', { class: 'qb-tag' }, t)));
    list.replaceChildren(elWith('ul', { class: 'qb-qs' }, ...hits.map(x => {
      const b = elWith('button', { type: 'button', class: 'qb-q' }, el('span', { class: 'qb-name' }, x.name));
      if (x.tags) b.append(tagsOf(x));
      b.addEventListener('click', () => { cur = x; m = new Map(); pins = new Map(); draw(); });
      return elWith('li', {}, b);
    })));
  }
  function drawOne() {
    list.hidden = true; find.hidden = true; one.hidden = false;
    const ver = Q.version(cur, m, pins);
    const back = el('button', { type: 'button', class: 'link-btn qb-back' }, '‹ All questions');
    back.addEventListener('click', () => { cur = null; draw(); find.focus(); });
    const card = elWith('div', { class: 'qb-card', draggable: 'true', title: 'Drag it onto the board' }, Q.view(ver, Math.max(200, (sec.clientWidth || 300) - 18)));
    card.addEventListener('dragstart', e => { qbDrag = Q.boardParts(ver); e.dataTransfer.setData(QB_TYPE, cur.id); e.dataTransfer.effectAllowed = 'copy'; });
    const again = el('button', { type: 'button', class: 'chip' }, 'New numbers');
    again.addEventListener('click', () => { m = new Map(); drawOne(); });
    const add = el('button', { type: 'button', class: 'btn qb-add' }, 'Add to the board');
    add.addEventListener('click', () => { if (B.addQuestion) B.addQuestion(Q.boardParts(ver)); });
    // Its branches with notes: click one to always get it (New numbers keeps it).
    const pick = Q.pickTree ? Q.pickTree(cur, pins, { notesOnly: true, taken: ver.taken, changed: drawOne }) : null;
    one.replaceChildren(back, el('h3', { class: 'qb-title' }, cur.name),
      cur.tags ? elWith('div', { class: 'qb-tags' }, ...cur.tags.map(t => el('span', { class: 'qb-tag' }, t))) : '',
      card, elWith('div', { class: 'qb-acts' }, again, add), pick ? elWith('div', { class: 'qb-pins' }, pick) : '');
  }
  find.addEventListener('input', draw);
  if (!Q) list.replaceChildren(el('p', { class: 'muted rp-none' }, 'The question maker did not load. Reload the page.'));
  return { load };
}
// One library in the Library window, folder by folder.
function mountLibList(sec, L, id, label, empty, extra = '') {
  sec.innerHTML = `<p class="muted rp-hint">Click one to look at it first, or drag it onto the board.</p>${extra}
      <input class="search rp-q" type="search" placeholder="Search by name or tag…" autocomplete="off" aria-label="Search ${label.toLowerCase()}">
      <div class="rp-folders"></div>
      <p class="muted rp-none" hidden>${empty}</p>`;
  const panel = sec;
  const q = $('.rp-q', panel), box = $('.rp-folders', panel), none = $('.rp-none', panel), only = $('.rp-only input', panel);
  let keep = urlPool(id);
  // Questions cut from a resource are not resources of their own here: they are in the Question bank.
  const filter = () => (only && only.checked ? it => partsOf(it).some(p => (p.canvas || '') === shared.boardCanvas) : it => !isClip(it));
  const items = list => {
    const ul = el('ul', { class: 'rp-items' });
    for (const it of list) {
      const li = el('li');
      const b = el('button', { type: 'button', class: 'rp-item', draggable: 'true', title: `${it.name}: click to look at it, or drag it onto the board` });
      const th = el('span', { class: 'rp-thumb' });
      thumbInto(th, L, it, keep);
      b.append(th, el('span', { class: 'rp-name' }, it.name));
      if (isStack(it)) b.title = `${it.name}: a stack of ${partsOf(it).length}, added as one picture you page through`;
      b.addEventListener('dragstart', e => { e.dataTransfer.setData(RES_TYPE, L.key + '#' + it.id); e.dataTransfer.effectAllowed = 'copy'; });
      b.addEventListener('click', () => openPreview(L, it));
      li.append(b);
      // The classroom's files can be deleted from here (resources are taken out on the Resources page).
      if (L !== R) {
        const del = el('button', { type: 'button', class: 'rp-del', title: `Delete ${it.name}`, 'aria-label': `Delete ${it.name}` }, 'Delete');
        del.addEventListener('click', () => deleteLibItem(L, it));
        li.append(del);
      }
      ul.append(li);
    }
    return ul;
  };
  const tree = (fid, f) => {
    const frag = document.createDocumentFragment();
    const files = L.filesIn(fid, f);
    if (files.length) frag.append(items(files));
    for (const sub of L.subfolders(fid)) {
      const n = L.countAll(sub.id, f);
      if (!n && only && only.checked) continue;
      const det = el('details', { class: 'rp-folder' });
      det.open = !closed.has(sub.id);
      det.addEventListener('toggle', () => { if (det.open) closed.delete(sub.id); else closed.add(sub.id); saveClosed(); });
      det.append(el('summary', {}, `${sub.name} (${n})`));
      const inner = tree(sub.id, f);
      if (inner.childNodes.length) det.append(inner); else det.append(el('p', { class: 'muted rp-empty' }, 'Empty'));
      frag.append(det);
    }
    return frag;
  };
  // Typing in the search shows just the matches, in one list; an empty search shows the folders again.
  const draw = () => {
    keep = urlPool(id);
    const f = filter(), n = L.items.filter(f).length;
    none.hidden = n > 0;
    q.hidden = !n;
    if (!q.value.trim()) { box.replaceChildren(tree(null, f)); return; }
    const hits = searchLib(L, q.value, f);
    box.replaceChildren(hits.length ? items(hits) : el('p', { class: 'muted rp-empty' }, 'Nothing matches.'));
  };
  L.views.add({ alive: () => document.contains(panel), draw });
  q.addEventListener('input', draw);
  if (only) only.addEventListener('change', draw);
  draw();
}
// Delete a file or a question for good (from the Library's previews, and a classroom file's Delete). On a board, it
// comes off this whiteboard too, and it says first if it is there, and if it is on the page showing.
export async function deleteLibItem(L, it) {
  const parts = partsOf(it), refs = [], n = parts.length, q = isClip(it), onBoard = !!shared.boardCanvas && $('#dash').hidden;
  for (const p of parts) {
    refs.push(L.ref(p));
    if (L !== R && (p.canvas || '') === shared.boardCanvas) refs.push('up:' + p.file);
  }
  const uses = onBoard && B.fileUses ? B.fileUses(refs) : [];
  const stack = n > 1 ? ` (a stack of ${n} files)` : '';
  let msg = q ? `Delete the question "${it.name}" for good? Its picture and tags go too.`
    : L === R ? `Delete "${it.name}"${stack} from your resources for good?${parts.some(p => p.from) ? ' Files from a classroom stay in that classroom, if it is still there.' : ''}`
    : `Delete "${it.name}"${stack} from this classroom's folder for good?`;
  if (uses.some(u => u.here)) msg += '\n\nIt is on the page you are looking at. Deleting it takes it off this whiteboard too.';
  else if (uses.length) msg += `\n\nIt is on this whiteboard, on page ${[...new Set(uses.map(u => u.pg + 1))].sort((a, b) => a - b).join(', ')}. Deleting it takes it off there too.`;
  else msg += onBoard ? ' Anything already on another whiteboard stays there.' : ' Anything already on a whiteboard stays there.';
  if (L !== R && resOfItem(L, it)) msg += ' Your copy in resources stays.';
  if (!await ask(msg, { ok: 'Delete', danger: true })) return false;
  if (uses.length && B.dropFile) B.dropFile(refs);
  const src = it.clipOf && libByKey(it.clipOf.lib), si = src && src.byId(it.clipOf.id);
  await dropItem(L, it);
  if (si) renumber(clipsOf(src, si));
  await L.save(); L.redraw();
  toast(`Deleted "${it.name}".`, 2500);
  return true;
}
// A file dragged from a panel onto the board. Caught first (capture), so the board's own file dropping leaves it alone.
export function wireBoardDrop() {
  addEventListener('dragover', e => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].some(t => t === RES_TYPE || t === WG_TYPE || t === SG_TYPE || t === QB_TYPE)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    e.dataTransfer.dropEffect = e.target.closest && e.target.closest('.panel') ? 'none' : 'copy';
  }, true);
  addEventListener('drop', async e => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].some(t => t === RES_TYPE || t === WG_TYPE || t === SG_TYPE || t === QB_TYPE)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.target.closest && e.target.closest('.panel')) return;
    if ([...e.dataTransfer.types].includes(QB_TYPE)) { if (qbDrag && B.addQuestion) B.addQuestion(qbDrag, e.clientX, e.clientY); qbDrag = null; return; }
    if ([...e.dataTransfer.types].includes(WG_TYPE)) { B.addWidget(String(e.dataTransfer.getData(WG_TYPE)), e.clientX, e.clientY); return; }
    if ([...e.dataTransfer.types].includes(SG_TYPE)) { const it = SG.items.find(q => q.id === e.dataTransfer.getData(SG_TYPE)); if (it) B.wgAddSaved(sgOut(it), e.clientX, e.clientY); return; }
    const [key, id] = String(e.dataTransfer.getData(RES_TYPE)).split('#'), L = libByKey(key), it = L && L.byId(id);
    if (it) libInsert(L, it, e.clientX, e.clientY);
  }, true);
}

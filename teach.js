/* Roaming the Numerals: the teacher's side of the classroom.
 *
 * A dashboard of classrooms (name, student link, notes, to-dos) and the canvases worked on in each. Everything is
 * kept in a folder on the teacher's computer, never on the website. Chrome and Edge let a page read and write a
 * folder the user picks (the File System Access API); the folder is remembered, and the browser asks once per
 * visit before the page may use it again.
 *
 * In the chosen folder:
 *   Classroom Data/
 *     classrooms/<CODE>/classroom.json          name, link code, notes, to-dos, students
 *     classrooms/<CODE>/canvases/<id>/info.json  canvas name, dates, page count
 *     .../canvases/<id>/board.json                the writing and where the pictures sit
 *     .../canvases/<id>/pictures/                 the picture and PDF pages shown on the board
 *     .../canvases/<id>/uploads/                  the files as they were added
 *     .../canvases/<id>/pages/                    a small picture of each page
 *     classrooms/<CODE>/files.json               every file of the classroom (its canvases' too): folders, tags, stacks
 *     classrooms/<CODE>/files/                   files added to the classroom itself
 *     classrooms/<CODE>/skills/                  skill checks (skills.json) and their pictures (pics/)
 *     main.json                                  to-dos that belong to no classroom, and RTNC ideas
 */
(() => {
  'use strict';
  const B = window.RTNBoard;
  if (!B) return;               // classroom.js reloads the page itself when it is out of date

  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const el = (tag, attrs = {}, text) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  };
  const params = new URLSearchParams(location.search);
  const DATA = 'Classroom Data';
  const dateText = t => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  const whenText = t => {
    const d = new Date(t), today = new Date();
    if (d.toDateString() === today.toDateString()) return 'Today, ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    return dateText(t);
  };
  const sizeText = n => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB');
  let toastT;
  function toast(text, ms = 3200) {
    const t = $('#dash-toast');
    t.textContent = text; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
  }

  // ---------- the remembered folder ----------
  function kv() {
    return kv.p || (kv.p = new Promise((res, rej) => {
      const r = indexedDB.open('rtn-teach', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };   // never hold up another tab
      r.onerror = () => rej(r.error);
    }));
  }
  async function kvGet(k) {
    const db = await kv();
    return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  }
  async function kvSet(k, v) {
    const db = await kv();
    return new Promise((res, rej) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  }

  let root = null;              // the folder the teacher picked
  let data = null;              // Classroom Data inside it

  async function start() {
    if (!window.showDirectoryPicker) {
      gate('This page keeps your classrooms in a folder on your computer, and only Chrome and Edge can do that. Open this page in Chrome or Edge.',
        null, 'Students can join from any browser.');
      return;
    }
    root = await kvGet('root').catch(() => null);
    if (!root) { askForFolder(); return; }
    const p = await root.queryPermission({ mode: 'readwrite' }).catch(() => 'denied');
    if (p === 'granted') { await useFolder(); return; }
    gate(`Your classrooms are saved in the folder "${root.name}". Your browser asks each visit before this page may open it.`,
      [`Open "${root.name}"`, async () => {
        const q = await root.requestPermission({ mode: 'readwrite' }).catch(() => 'denied');
        if (q === 'granted') await useFolder();
        else toast('The browser did not allow it. Press the button again and choose Allow.');
      }], 'Or ', ['choose a different folder', () => pickFolder()]);
  }
  function askForFolder() {
    gate('Choose where to keep your classrooms on this computer: notes, to-dos, boards, pictures and PDFs. A folder called "Classroom Data" is made inside the one you pick.',
      ['Choose a folder…', () => pickFolder()],
      'For example, your "Roaming The Numerals Tutoring" folder. Nothing is stored on the website.');
  }
  function gate(text, btn, fine, link) {
    $('#dash').hidden = true;
    $('#gate').hidden = false;
    $('#gate-text').textContent = text;
    const b = $('#gate-btn');
    b.hidden = !btn;
    if (btn) { b.textContent = btn[0]; b.onclick = btn[1]; }
    const f = $('#gate-fine');
    f.replaceChildren(fine || '');
    if (link) {
      const a = el('button', { type: 'button', class: 'link-btn' }, link[0]);
      a.onclick = link[1];
      f.append(a, '.');
    }
  }
  async function pickFolder() {
    let dir;
    try { dir = await showDirectoryPicker({ id: 'rtn-classroom', mode: 'readwrite', startIn: 'documents' }); } catch { return; }   // cancelled
    // Not inside the website's own folder: whatever is there could end up published.
    const names = [];
    for await (const name of dir.keys()) { names.push(name); if (names.length > 400) break; }
    if (names.includes('.git') || names.includes('classroom.html') || names.includes('CNAME')) {
      if (!confirm(`"${dir.name}" looks like your website's folder. Anything saved there could end up published on the website. Use it anyway?`)) return;
    }
    root = dir;
    await kvSet('root', dir).catch(() => {});
    await useFolder();
  }
  async function useFolder() {
    data = await root.getDirectoryHandle(DATA, { create: true });
    $('#gate').hidden = true;
    $('#dash').hidden = false;
    $('#store-name').textContent = `${root.name} › ${DATA}`;
    $('#store-name').title = 'The folder on this computer where your classrooms are kept';
    await loadClassrooms();
    await loadMain();
    await loadOrder();
    await loadRes();
    checkImport();
    // Reopening after a reload: go straight back to the canvas that was open.
    const c = params.get('c'), cz = params.get('canvas');
    if (c && classrooms.has(c)) {
      await showClassroom(c);
      if (cz && params.has('open')) openCanvas(c, cz);
      else if (cz) showCanvas(cz);
    } else if (params.has('settings')) showSettings();
    else showHome();
  }

  // ---------- files ----------
  const dirIn = (d, name, create = true) => d.getDirectoryHandle(name, { create });
  async function dirPath(...names) { let d = data; for (const n of names) d = await dirIn(d, n); return d; }
  async function readJson(d, name, fallback = null) {
    try { return JSON.parse(await (await (await d.getFileHandle(name)).getFile()).text()); } catch { return fallback; }
  }
  async function writeFile(d, name, body) {
    const w = await (await d.getFileHandle(name, { create: true })).createWritable();
    await w.write(body);
    await w.close();
  }
  const writeJson = (d, name, obj) => writeFile(d, name, JSON.stringify(obj));
  async function listDir(d) {
    const out = [];
    for await (const [name, h] of d.entries()) out.push({ name, h });
    return out;
  }
  async function exists(d, name) { try { await d.getFileHandle(name); return true; } catch { return false; } }

  // ---------- classrooms ----------
  const classrooms = new Map();          // code -> classroom.json contents
  let current = null;                    // the classroom showing
  const classDir = code => dirPath('classrooms', code);

  async function loadClassrooms() {
    classrooms.clear();
    const all = await dirPath('classrooms');
    for (const { name, h } of await listDir(all)) {
      if (h.kind !== 'directory') continue;
      const c = await readJson(h, 'classroom.json');
      if (c && c.code === name) classrooms.set(c.code, normClass(c));
    }
    renderList();
  }
  function normClass(c) {
    return {
      code: c.code, name: String(c.name || '').slice(0, 60), created: c.created || Date.now(), updated: c.updated || Date.now(),
      notes: String(c.notes || ''), actions: Array.isArray(c.actions) ? c.actions : [], students: Array.isArray(c.students) ? c.students : [],
      lastCanvas: c.lastCanvas || null, archived: !!c.archived,
      traits: Object.fromEntries(['str', 'grow', 'weak'].map(k => [k, c.traits && Array.isArray(c.traits[k]) ? c.traits[k].map(cleanTag).filter(Boolean) : []])),
    };
  }
  // To-dos added on Home that belong to no classroom ("Main"), and RTNC ideas: kept in main.json.
  // The tag bank is kept there too: tags you added ({ add }), and tags from the built-in list you took out ({ hide }).
  const MAIN = { code: 'main', main: true, name: 'Main', actions: [], ideas: [], notes: '', tags: { add: [], hide: [] }, settings: {} };
  // Settings (on Home): praise for correct steps, and its phrases.
  const PRAISE = ['Nice!', 'Wow!', 'Great work!', 'Awesome!', 'Well done!', 'Yes!', 'Nailed it!', 'Exactly!', 'Perfect!', 'You got it!', 'Brilliant!', 'Way to go!', 'Smart move!', 'Love it!'];
  // Colours painted onto the page with the paintbrush: { selector: { bg, fg, bd, ring } }.
  const HEX = /^#[0-9a-f]{6}$/i;
  function tidyPaint(o) {
    const out = {};
    if (!o || typeof o !== 'object') return out;
    for (const [k, v] of Object.entries(o).slice(0, 400)) {
      if (typeof k !== 'string' || !k || k.length > 600 || /[{}<]/.test(k) || !v || typeof v !== 'object') continue;
      const r = {};
      for (const f of ['bg', 'fg', 'bd']) if (HEX.test(v[f])) r[f] = v[f].toLowerCase();
      if (r.bd && v.ring) r.ring = true;
      if (Object.keys(r).length) out[k] = r;
    }
    return out;
  }
  const tidySettings = j => {
    const o = j && typeof j === 'object' ? j : {};
    const ph = Array.isArray(o.phrases) ? o.phrases.map(v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40)).filter(Boolean) : PRAISE.slice();
    const one = (v, list, d) => (list.includes(v) ? v : d);
    const size = (v, d) => ([0, 1, 2].includes(v) ? v : d);
    const cols = B.colors.map(c => c[0]), papers = B.papers.map(p => p[0]);
    return { praise: !!o.praise, phrases: ph,
      // How a canvas opens: the toolbar's spot, the pens, the paper of a new canvas, the reMarkable, new students.
      tb: one(o.tb, ['bottom', 'left', 'right'], 'bottom'),
      pen: one(o.pen, cols, '#1d1b2e'), penSize: size(o.penSize, 1),
      hl: one(o.hl, cols, '#f5c400'), hlSize: size(o.hlSize, 1),
      paper: one(o.paper, papers, B.defaultPaper),
      rmAuto: !!o.rmAuto,
      stuStart: one(o.stuStart, ['laser', 'pen'], 'laser'),
      paint: tidyPaint(o.paint) };
  };
  async function loadMain() {
    const j = await readJson(data, 'main.json', null) || {};
    MAIN.actions = Array.isArray(j.actions) ? j.actions : [];
    MAIN.ideas = Array.isArray(j.ideas) ? j.ideas : [];
    const t = j.tags && typeof j.tags === 'object' ? j.tags : {};
    const tidy = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    MAIN.tags = { add: Array.isArray(t.add) ? t.add.map(tidy).filter(Boolean) : [], hide: Array.isArray(t.hide) ? t.hide.map(v => tidy(v).toLowerCase()).filter(Boolean) : [] };
    MAIN.settings = tidySettings(j.settings);
    renderSettings();
  }
  async function saveClass(c, touch = true) {
    if (c.main) { await writeJson(data, 'main.json', { actions: c.actions, ideas: c.ideas, tags: c.tags, settings: c.settings }); return; }
    if (touch) c.updated = Date.now();
    await writeJson(await classDir(c.code), 'classroom.json', c);
  }
  async function newClassroom() {
    let code;
    do code = B.randCode(6); while (classrooms.has(code));
    const c = normClass({ code, name: '', created: Date.now() });
    classrooms.set(code, c);
    await saveClass(c);
    renderList();
    await showClassroom(code);
    $('#cv-name').focus();
  }
  const nameOf = c => c.name || `Classroom ${c.code}`;

  function renderList() {
    const q = $('#search').value.trim().toLowerCase(), showArch = $('#show-archived').checked;
    $('#home-btn').classList.toggle('on', !current);
    const ul = $('#class-list');
    ul.replaceChildren();
    const list = [...classrooms.values()]
      .filter(c => showArch || !c.archived)
      .filter(c => !q || [c.name, c.code, c.notes, ...c.actions.map(a => a.text)].join('\n').toLowerCase().includes(q))
      .sort((a, b) => b.updated - a.updated);
    for (const c of list) {
      const li = el('li');
      const b = el('button', { type: 'button', class: 'class-item' + (current && current.code === c.code ? ' on' : '') + (c.archived ? ' archived' : '') });
      const open = c.actions.filter(a => !a.done).length;
      b.append(el('span', { class: 'ci-name' }, nameOf(c)),
        el('span', { class: 'ci-meta' }, `${whenText(c.updated)}${open ? ` · ${open} to-do${open > 1 ? 's' : ''}` : ''}${c.archived ? ' · archived' : ''}`));
      b.addEventListener('click', () => showClassroom(c.code));
      const acts = el('div', { class: 'ci-actions' });
      const go = el('button', { type: 'button', class: 'chip', title: c.lastCanvas ? 'Open the last canvas' : 'Start a canvas' }, c.lastCanvas ? 'Continue' : 'Start');
      go.addEventListener('click', () => continueClass(c.code));
      const cp = el('button', { type: 'button', class: 'chip', title: 'Copy the link to send the student' }, 'Copy link');
      cp.addEventListener('click', () => copyLink(c.code));
      acts.append(go, cp);
      li.className = 'class-row' + (current && current.code === c.code ? ' on' : '');
      li.append(b, acts);
      ul.append(li);
    }
    const empty = $('#list-empty');
    empty.hidden = list.length > 0;
    empty.textContent = classrooms.size ? 'Nothing matches.' : 'No classrooms yet.';
  }

  async function showClassroom(code) {
    const c = classrooms.get(code);
    if (!c) return;
    current = c;
    setUrl({ c: code });
    $('#home').hidden = true;
    $('#settings-view').hidden = true;
    $('#canvas-view').hidden = true;
    $('#class-view').hidden = false;
    $('#cv-name').value = c.name;
    $('#cv-code').textContent = `Room ${c.code}`;
    $('#cv-link').value = B.studentLink(c.code);
    $('#cv-notes').value = c.notes;
    $('#cv-saved').textContent = '';
    $('#cv-archive').textContent = c.archived ? 'Bring back from the archive' : 'Archive this classroom';
    renderTraits($('#cv-traits'), c);
    refreshTodos();
    renderList();
    renderSkills();
    await renderCanvases();
    await renderClassFiles();
  }

  // Notes, the name and the to-dos save themselves a moment after each change.
  const saveTimers = new Map();
  function saveSoon(c = current) {
    clearTimeout(saveTimers.get(c.code));
    for (const e of savedNotes(c)) e.textContent = '';
    saveTimers.set(c.code, setTimeout(async () => {
      saveTimers.delete(c.code);
      try {
        await saveClass(c);
        for (const e of savedNotes(c)) e.textContent = 'Saved';
        if (!$('#dash').hidden) renderList();
      } catch { toast('Could not save. Is the classroom folder still there?', 6000); }
    }, 600));
  }
  // The "Saved" notes showing for this classroom: on its page, and in the notes panel on its board.
  const savedNotes = c => [current === c && $('#cv-saved'), boardClass === c && $('#np-saved')].filter(Boolean);

  // ---------- to-dos ----------
  // One order for every to-do, kept in todo-order.json. A to-do not placed yet goes after the others, oldest first,
  // so new ones land at the bottom of every list.
  let order = [];
  const todoKey = (c, a) => `${c.code}/${a.id}`;
  async function loadOrder() {
    const o = await readJson(data, 'todo-order.json', []);
    order = Array.isArray(o) ? o.filter(k => typeof k === 'string') : [];
  }
  function sortTodos(items) {
    const pos = new Map(order.map((k, i) => [k, i]));
    return items.sort((x, y) => {
      const px = pos.get(todoKey(x.c, x.a)), py = pos.get(todoKey(y.c, y.a));
      if (px != null && py != null) return px - py;
      if (px != null) return -1;
      if (py != null) return 1;
      return (x.a.added || 0) - (y.a.added || 0);
    });
  }
  const allTodos = () => [...classrooms.values(), MAIN].flatMap(c => c.actions.map(a => ({ c, a })));
  // A list was rearranged: its to-dos take each other's places in the one order, everything else stays put.
  async function saveOrder(keys) {
    const moved = new Set(keys);
    let i = 0;
    order = sortTodos(allTodos()).map(({ c, a }) => todoKey(c, a)).map(k => (moved.has(k) ? keys[i++] : k));
    refreshTodos();
    try { await writeJson(data, 'todo-order.json', order); } catch { toast('Could not save the new order.', 4000); }
  }
  function addTodo(c, text) {
    c.actions.push({ id: B.randCode(6), text, done: false, added: Date.now() });
    refreshTodos();
    saveSoon(c);
  }
  // Every list of to-dos showing right now, redrawn after any change.
  function refreshTodos() {
    if (!$('#home').hidden) renderHome();
    if (current && !$('#class-view').hidden) renderTodoList($('#cv-actions'), current.actions.map(a => ({ c: current, a })), false);
    if (boardClass && $('#np-actions')) renderTodoList($('#np-actions'), boardClass.actions.map(a => ({ c: boardClass, a })), false);
    const open = allTodos().filter(t => !t.a.done && !t.c.archived).length;
    $('#home-count').textContent = open ? `${open} to-do${open > 1 ? 's' : ''}` : 'Nothing to do';
  }
  // Open to-dos first, in order, each with a handle to drag; finished ones after them.
  function renderTodoList(ul, items, withClass) {
    ul.replaceChildren();
    const sorted = sortTodos(items);
    for (const t of [...sorted.filter(t => !t.a.done), ...sorted.filter(t => t.a.done)]) ul.append(todoRow(t, withClass));
  }
  function todoRow({ c, a }, withClass) {
    const li = el('li', { class: a.done ? 'done' : '' });
    if (!a.done) {
      li.dataset.key = todoKey(c, a);
      li.append(el('button', { type: 'button', class: 'drag', title: 'Drag to move (or use the arrow keys)', 'aria-label': `Move "${a.text}" up or down with the arrow keys` }, '⠿'));
    } else li.append(el('span', { class: 'drag-space' }));
    const lab = el('label');
    const box = el('input', { type: 'checkbox' });
    box.checked = !!a.done;
    box.addEventListener('change', () => { a.done = box.checked; if (a.done) a.finished = Date.now(); refreshTodos(); saveSoon(c); });
    const text = el('span', {}, a.text);
    lab.append(box, text);
    li.append(lab);
    if (withClass && c.main) li.append(el('span', { class: 'todo-class todo-main', title: 'Not part of a classroom' }, 'Main'));
    else if (withClass) {
      const go = el('button', { type: 'button', class: 'todo-class', title: 'Open this classroom' }, nameOf(c));
      go.addEventListener('click', () => showClassroom(c.code));
      li.append(go);
    }
    const ed = el('button', { type: 'button', class: 'x small-x edit-x', 'aria-label': `Edit "${a.text}"`, title: 'Edit' }, '✎');
    ed.addEventListener('click', () => editText(text, a.text, t => { a.text = t; saveSoon(c); refreshTodos(); }));
    li.append(ed);
    const x = el('button', { type: 'button', class: 'x small-x', 'aria-label': `Remove "${a.text}"`, title: 'Remove' }, '×');
    x.addEventListener('click', () => { c.actions = c.actions.filter(o => o !== a); refreshTodos(); saveSoon(c); });
    li.append(x);
    return li;
  }
  // Drag a to-do by its handle, or press the arrow keys on the handle.
  function sortable(ul) {
    const keys = () => [...ul.children].map(li => li.dataset.key).filter(Boolean);
    ul.addEventListener('pointerdown', e => {
      const h = e.target.closest('.drag');
      if (!h || e.button > 0) return;
      e.preventDefault();
      const li = h.closest('li'), before = keys().join();
      h.setPointerCapture(e.pointerId);
      li.classList.add('dragging');
      const move = ev => {
        const others = [...ul.children].filter(x => x !== li && x.dataset.key);
        const below = others.find(x => { const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
        if (below) { if (li.nextElementSibling !== below) ul.insertBefore(li, below); } else if (others.length) others[others.length - 1].after(li);
      };
      const up = () => {
        h.removeEventListener('pointermove', move);
        h.removeEventListener('pointerup', up);
        h.removeEventListener('pointercancel', up);
        li.classList.remove('dragging');
        if (keys().join() !== before) saveOrder(keys());
      };
      h.addEventListener('pointermove', move);
      h.addEventListener('pointerup', up);
      h.addEventListener('pointercancel', up);
    });
    ul.addEventListener('keydown', e => {
      const h = e.target.closest('.drag');
      if (!h || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const li = h.closest('li'), key = li.dataset.key;
      const sib = e.key === 'ArrowUp' ? li.previousElementSibling : li.nextElementSibling;
      if (!sib || !sib.dataset.key) return;
      if (e.key === 'ArrowUp') sib.before(li); else sib.after(li);
      saveOrder(keys()).then(() => { const again = [...ul.children].find(x => x.dataset.key === key); if (again) again.querySelector('.drag').focus(); });
    });
  }

  // ---------- home: every to-do ----------
  function showHome() {
    current = null;
    setUrl({});
    $('#class-view').hidden = true;
    $('#canvas-view').hidden = true;
    $('#settings-view').hidden = true;
    $('#home').hidden = false;
    refreshTodos();
    renderList();
    renderRecent();
    renderResources();
  }
  // ---------- settings: their own page, from the gear on Home ----------
  function showSettings() {
    current = null;
    setUrl({ settings: '' });
    $('#class-view').hidden = true;
    $('#canvas-view').hidden = true;
    $('#home').hidden = true;
    $('#settings-view').hidden = false;
    renderList();
    renderSettings();
    $('#detail').scrollTop = 0;
  }
  function renderHome() {
    const showDone = $('#home-done').checked;
    const items = allTodos().filter(t => !t.c.archived && (showDone || !t.a.done));
    renderTodoList($('#home-actions'), items, true);
    const none = $('#home-none');
    none.hidden = items.length > 0;
    none.textContent = 'Nothing on your list. Add a to-do below, or in a classroom.';
    const sel = $('#home-add-class'), was = sel.value;
    sel.replaceChildren(el('option', { value: 'main' }, 'Main'), ...[...classrooms.values()].filter(c => !c.archived).sort((a, b) => b.updated - a.updated)
      .map(c => el('option', { value: c.code }, nameOf(c))));
    if (was && classrooms.has(was)) sel.value = was;
    refreshIdeas();
  }

  // ---------- canvases ----------
  const canvasDir = (code, id) => dirPath('classrooms', code, 'canvases', id);
  async function listCanvases(code) {
    const all = await dirPath('classrooms', code, 'canvases');
    const out = [];
    for (const { name, h } of await listDir(all)) {
      if (h.kind !== 'directory') continue;
      const info = await readJson(h, 'info.json');
      if (info) out.push({ ...info, id: name });
    }
    return out.sort((a, b) => b.updated - a.updated);
  }
  async function firstPage(code, id) {
    try {
      const d = await dirIn(await canvasDir(code, id), 'pages', false);
      return URL.createObjectURL(await (await d.getFileHandle('page-01.webp')).getFile());
    } catch { return null; }
  }
  let urls = [];                 // picture links made for the screen, let go when the screen changes
  const keepUrl = u => { if (u) urls.push(u); return u; };
  function dropUrls() { urls.forEach(u => URL.revokeObjectURL(u)); urls = []; }

  async function renderCanvases() {
    const c = current;
    dropUrls();
    const list = await listCanvases(c.code);
    if (current !== c) return;
    const ul = $('#cv-canvases');
    ul.replaceChildren();
    $('#cv-no-canvas').hidden = list.length > 0;
    const last = list.find(z => z.id === c.lastCanvas) || list[0];
    const go = $('#cv-continue');
    go.hidden = !last;
    if (last) { go.textContent = `Continue: ${last.name}`; go.onclick = () => openCanvas(c.code, last.id); }
    for (const z of list) {
      const li = el('li');
      const b = el('button', { type: 'button', class: 'canvas-card' });
      const thumb = el('span', { class: 'cc-thumb' });
      const url = keepUrl(await firstPage(c.code, z.id));
      if (url) { const img = el('img', { alt: '', src: url }); thumb.append(img); }
      b.append(thumb, el('span', { class: 'cc-name' }, z.name),
        el('span', { class: 'cc-meta' }, `${whenText(z.updated)} · ${z.pages || 1} page${(z.pages || 1) > 1 ? 's' : ''}`));
      b.addEventListener('click', () => showCanvas(z.id));
      li.append(b);
      ul.append(li);
    }
  }
  async function newCanvas(code) {
    const list = await listCanvases(code);
    const day = dateText(Date.now());
    let name = day, n = 2;
    while (list.some(z => z.name === name)) name = `${day} (${n++})`;
    const now = new Date(), pad = v => String(v).padStart(2, '0');
    let id = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}${pad(now.getMinutes())}`, k = 2;
    while (list.some(z => z.id === id)) id = id.replace(/( \(\d+\))?$/, ` (${k++})`);
    const d = await canvasDir(code, id);
    await writeJson(d, 'info.json', { name, created: Date.now(), updated: Date.now(), pages: 1 });
    return id;
  }

  let shownCanvas = null;
  async function showCanvas(id) {
    const c = current;
    const d = await canvasDir(c.code, id);
    const info = await readJson(d, 'info.json', { name: id });
    shownCanvas = { id, info };
    setUrl({ c: c.code, canvas: id });
    dropUrls();
    $('#class-view').hidden = true;
    $('#canvas-view').hidden = false;
    $('#cz-name').value = info.name || id;
    $('#cz-meta').textContent = `${nameOf(c)} · started ${dateText(info.created || Date.now())} · last used ${whenText(info.updated || Date.now())}`;
    // Pages
    const pages = $('#cz-pages');
    pages.replaceChildren();
    let pd = null;
    try { pd = await dirIn(d, 'pages', false); } catch { /* none yet */ }
    const pageFiles = pd ? (await listDir(pd)).filter(f => /^page-\d+\.webp$/.test(f.name)).sort((a, b) => a.name.localeCompare(b.name)) : [];
    for (const f of pageFiles) {
      const n = +f.name.match(/\d+/)[0];
      const li = el('li', { class: 'page-card' });
      li.append(el('img', { alt: `Page ${n}`, src: keepUrl(URL.createObjectURL(await f.h.getFile())) }), el('span', {}, `Page ${n}`));
      pages.append(li);
    }
    $('#cz-no-pages').hidden = pageFiles.length > 0;
    $('#cz-open').onclick = () => openCanvas(c.code, id);
    await renderCanvasSkills(id);
    await renderCanvasFiles(id);
  }
  // This canvas's skill checks, numbered, in the same order as the Skill check window on its board.
  async function renderCanvasSkills(id) {
    const c = current, S = await skillsOf(c);
    if (current !== c) return;
    const list = canvasChecks(S, id);
    $('#cz-sk-count').textContent = list.length ? `${list.length} problem${list.length > 1 ? 's' : ''}` : '';
    $('#cz-sk-empty').hidden = list.length > 0;
    $('#cz-skills').replaceChildren(...(list.length ? [checkList(c, S, list, k => openCheck(c, k), () => renderCanvasSkills(id), 'cz-sk-list')] : []));
    // The graph: problem by problem, in the order they were done, from one problem number to another.
    if (czRange.id !== id) czRange = { id, from: 0, to: 0 };
    $('#cz-graphbox').hidden = !list.length;
    if (!list.length) return;
    const n = list.length;
    let from = clampN(czRange.from || 1, 1, n), to = clampN(czRange.to || n, 1, n);
    if (from > to) [from, to] = [to, from];
    for (const [i, v] of [['#cz-from', from], ['#cz-to', to]]) { const e = $(i); e.max = n; if (document.activeElement !== e) e.value = v; }
    const nums = [], shown = [];
    list.forEach((k, i) => { if (i + 1 >= from && i + 1 <= to) { nums.push(i + 1); shown.push(k); } });
    const whole = from === 1 && to === n;
    drawGraph($('#cz-graph'), shown, { by: 'problem', nums,
      title: `Percent of steps by problem · ${whole ? (n === 1 ? 'the one problem' : `all ${n} problems`) : from === to ? `problem ${from}` : `problems ${from} to ${to}`} · ${$('#cz-name').value || 'this canvas'}` });
  }
  let czRange = { id: null, from: 0, to: 0 };
  const clampN = (v, a, b) => Math.min(b, Math.max(a, Math.round(+v) || a));

  // ---------- opening a canvas: the board ----------
  // While a canvas opens (its pictures can take a moment), a loading card covers the page.
  function loading(on) {
    const l = $('#cv-loading');
    if (on) { l.hidden = false; return; }
    requestAnimationFrame(() => requestAnimationFrame(() => { l.classList.add('going'); setTimeout(() => { l.hidden = true; l.classList.remove('going'); }, 250); }));
  }
  async function openCanvas(code, id) {
    loading(true);
    try {
      const c = classrooms.get(code);
      const d = await canvasDir(code, id);
      const info = await readJson(d, 'info.json', { name: id, created: Date.now() });
      $('#cv-load-name').textContent = info.name || '';
      const board = await readJson(d, 'board.json', null);
      const state = board ? await loadPictures(d, board) : {};
      state.students = c.students;          // who has been let in belongs to the classroom, not the canvas
      c.lastCanvas = id;
      await saveClass(c);
      const L = await classLib(c, true);
      await skillsOf(c);
      startBoard(c, id, d, info, state, L);
    } finally { loading(false); }
  }
  function startBoard(c, id, d, info, state, L) {
    boardCanvas = id;
    L.names.set(id, info.name || id);
    setUrl({ c: c.code, canvas: id, open: '' });
    $('#dash').hidden = true;
    document.title = `${nameOf(c)} | Teaching`;
    const written = new Set();          // picture files already in the folder
    let uploading = Promise.resolve();  // one upload at a time, so stacks.json and file names don't clash
    B.host({
      prefs: { ...MAIN.settings },
      room: c.code,
      title: `${nameOf(c)} · ${info.name}`,
      canvas: `${c.code}/${id}`,
      data: state,
      save: (st, thumbs) => saveBoard(c, d, info, st, thumbs, written),
      // Each file added is kept beside the canvas, and joins the classroom's files (photos added together, as a stack).
      upload: (f, stack) => {
        const p = uploading.then(() => saveUpload(d, f, stack));
        uploading = p.then(() => syncClassLib(L, id)).then(() => L.redraw()).catch(() => {});
        return p;
      },
      // A PDF on the board, found again by where it's kept: "up:<name>" beside this canvas, "res:<file>" in resources,
      // "cf:<canvas>|<name>" among the classroom's files.
      pdfFile: async ref => {
        if (ref.startsWith('up:')) return (await (await dirIn(d, 'uploads', false)).getFileHandle(ref.slice(3))).getFile();
        if (ref.startsWith('res:')) return partFile(ref.slice(4));
        if (ref.startsWith('cf:')) { const [cv, file] = splitRef(ref); return L.file({ canvas: cv, file }); }
        return null;
      },
      // The pages chosen from a PDF, remembered on the file (and its copy in resources) so the chooser starts from them.
      picked: (ref, pages) => {
        const changed = new Set();
        const hit = (lib, test) => {
          for (const it of lib.items) for (const p of partsOf(it)) if (test(p)) { if (p.pick !== pages) { setPick(it, p, pages); changed.add(lib); } return; }
        };
        if (ref.startsWith('res:')) hit(R, p => p.file === ref.slice(4));
        else {
          const [cv, file] = ref.startsWith('up:') ? [id, ref.slice(3)] : splitRef(ref);
          hit(L, p => (p.canvas || '') === cv && p.file === file);
          hit(R, p => sameFrom(p.from, c.code, cv, file));
        }
        for (const lib of changed) lib.save();
      },
      back: () => { location.href = `${location.pathname}?c=${encodeURIComponent(c.code)}`; },
    });
    buildPanels(c, L);
  }

  // ---------- panels on the board ----------
  // Students (the board's own), Notes, Resources, Files and the skill check all sit on the right, side by side,
  // Students outermost.
  // On a small screen they come up from the bottom, so only one at a time.
  const PANELS = ['panel', 'notes-panel', 'res-panel', 'files-panel', 'skill-panel'];
  // Close a panel the way its own button would.
  function closePanel(id) {
    if (id === 'panel') $('#panel-close').click();
    else if ($('#' + id + '-btn')) $('#' + id + '-btn').click();
    else { const x = $('#' + id + ' .panel-head .x'); if (x) x.click(); }
  }
  const narrow = () => innerWidth <= 700;
  function layoutPanels() {
    let open = PANELS.map(id => $('#' + id)).filter(p => p && !p.hidden);
    if (narrow() && open.length > 1) {
      // The window got small with several open: close all but one.
      for (const p of open.slice(1)) closePanel(p.id);
      return;                                   // closing them lays the panels out again
    }
    if (narrow()) {
      for (const p of PANELS.map(id => $('#' + id)).filter(Boolean)) { p.style.right = ''; p.style.width = ''; }
    } else {
      const w = Math.round(Math.max(240, Math.min(320, (innerWidth - 580) / Math.max(1, open.length) - 10)));     // leave room for the tools
      let right = 12;
      for (const p of open) { p.style.width = w + 'px'; p.style.right = right + 'px'; right += w + 10; }
      document.body.style.setProperty('--panels-w', (right - 10) + 'px');     // the toolbar and map stay clear of them
    }
    document.body.classList.toggle('panel-open', open.length > 0);
    B.layout();
  }
  function sidePanel(c, id, label, title, inner) {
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
  function buildPanels(c, L) {
    boardClass = c;
    // The Students panel opens and closes itself; the others move when it does.
    const stu = $('#panel');
    for (const p of [stu]) if (p) new MutationObserver(layoutPanels).observe(p, { attributes: true, attributeFilter: ['hidden'] });
    $('#panel-btn').addEventListener('click', () => {
      if (narrow() && !stu.hidden) for (const id of ['notes-panel', 'res-panel', 'files-panel', 'skill-panel']) if ($('#' + id) && !$('#' + id).hidden) closePanel(id);
    });
    addEventListener('resize', layoutPanels);
    buildNotesPanel(c);
    buildLibPanel(R, 'res-panel', 'Resources', 'Your resources', 'No resources yet. Add them on your Home page.');
    buildLibPanel(L, 'files-panel', 'Files', "This classroom's files", 'No files yet. Drop pictures or PDFs on the board, or add them on the classroom\'s page.',
      '<label class="toggle small-toggle rp-only"><input type="checkbox"> Only this canvas</label>');
    buildSkillPanel(c);
    wireBoardDrop();
    layoutPanels();
  }

  // The classroom's notes and to-dos.
  let boardClass = null;
  function buildNotesPanel(c) {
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

  // A library on the board, folder by folder: drag a file onto the board, or click it to add it where you're looking.
  let boardCanvas = null;                  // the canvas open on the board
  function buildLibPanel(L, id, label, title, empty, extra = '') {
    const { panel, setOpen } = sidePanel(boardClass, id, label, title, `
      <p class="muted rp-hint">Drag one onto the board, or click it to add it where you're looking.</p>${extra}
      <input class="search rp-q" type="search" placeholder="Search by name or tag…" autocomplete="off" aria-label="Search ${label.toLowerCase()}">
      <div class="rp-folders"></div>
      <p class="muted rp-none" hidden>${empty}</p>`);
    if (L === R) $('.sp-class', panel).remove();
    const q = $('.rp-q', panel), box = $('.rp-folders', panel), none = $('.rp-none', panel), only = $('.rp-only input', panel);
    let keep = urlPool(id);
    const filter = () => (only && only.checked ? it => partsOf(it).some(p => (p.canvas || '') === boardCanvas) : () => true);
    const items = list => {
      const ul = el('ul', { class: 'rp-items' });
      for (const it of list) {
        const li = el('li');
        const b = el('button', { type: 'button', class: 'rp-item', draggable: 'true', title: `${it.name}: drag onto the board, or click to add it` });
        const th = el('span', { class: 'rp-thumb' });
        thumbInto(th, L, it, keep);
        b.append(th, el('span', { class: 'rp-name' }, it.name));
        if (isStack(it)) b.title = `${it.name}: a stack of ${partsOf(it).length}, added as one picture you page through`;
        b.addEventListener('dragstart', e => { e.dataTransfer.setData(RES_TYPE, L.key + '#' + it.id); e.dataTransfer.effectAllowed = 'copy'; });
        b.addEventListener('click', () => { if (narrow()) setOpen(false); libInsert(L, it); });
        const peek = el('button', { type: 'button', class: 'rp-peek', title: `Preview ${it.name}`, 'aria-label': `Preview ${it.name}` }, 'Preview');
        peek.addEventListener('click', () => openPreview(L, it));
        li.append(b, peek);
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
    return { panel, setOpen };
  }
  // A file dragged from a panel onto the board. Caught first (capture), so the board's own file dropping leaves it alone.
  function wireBoardDrop() {
    addEventListener('dragover', e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].includes(RES_TYPE)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      e.dataTransfer.dropEffect = e.target.closest && e.target.closest('.panel') ? 'none' : 'copy';
    }, true);
    addEventListener('drop', async e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].includes(RES_TYPE)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.target.closest && e.target.closest('.panel')) return;
      const [key, id] = String(e.dataTransfer.getData(RES_TYPE)).split('#'), L = libByKey(key), it = L && L.byId(id);
      if (it) libInsert(L, it, e.clientX, e.clientY);
    }, true);
  }

  // ---------- tags typed in place (skill checks; strengths, growths and weaknesses) ----------
  // Chips for the tags chosen, and a box to add one: pick from the same list as resources, or type a new one.
  let suggestN = -1;
  function fillSuggest() {
    const list = allTags();
    if (list.length === suggestN) return;
    suggestN = list.length;
    $('#tag-suggest').replaceChildren(...list.map(e => el('option', { value: e.tag })));
  }
  // o.c: the classroom, so its most-used tags come first in the suggestions, each with how often it's used there.
  // It works like search suggestions: ↑ and ↓ put the highlighted tag in the box (keep typing from there),
  // Tab takes the top suggestion (or the highlighted one), Enter adds what's in the box, Escape puts back what was typed.
  function tagInput(get, set, o = {}) {
    const box = el('div', { class: 'tag-input' + (o.cls ? ' ' + o.cls : '') });
    const chips = el('span', { class: 'tag-chips' });
    const inp = el('input', { type: 'text', maxlength: '40', placeholder: o.placeholder || 'Add a tag…', 'aria-label': o.label || 'Add a tag', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-autocomplete': 'list' });
    const sug = el('div', { class: 'tag-sug', role: 'listbox' });
    sug.hidden = true;
    let opts = [], hi = -1, typed = '';
    const draw = () => {
      chips.replaceChildren(...get().map(t => {
        const ch = el('span', { class: 'tag-chip' + (o.chip ? ' ' + o.chip : '') }, t);
        const x = el('button', { type: 'button', 'aria-label': `Remove ${t}`, title: 'Remove' }, '×');
        x.addEventListener('click', () => { set(get().filter(v => tagKey(v) !== tagKey(t))); draw(); });
        ch.append(x);
        return ch;
      }));
    };
    const hideSug = () => { sug.hidden = true; inp.setAttribute('aria-expanded', 'false'); };
    const add = (v = inp.value) => {
      let t = cleanTag(v);
      const known = t && allTags().find(e => tagKey(e.tag) === tagKey(t));
      if (known) t = known.tag;
      inp.value = ''; typed = '';
      hideSug();
      if (!t || get().some(x => tagKey(x) === tagKey(t))) return;
      set(get().concat(t));
      bankTag(t);
      draw();
    };
    const render = () => {
      sug.replaceChildren(...opts.map((e, i) => {
        const b = el('button', { type: 'button', class: 'tag-sug-opt' + (i === hi ? ' hi' : '') + (e.fresh ? ' new' : ''), role: 'option', tabindex: '-1' },
          e.fresh ? `New tag: "${e.tag}"` : e.tag);
        b.setAttribute('aria-selected', String(i === hi));
        if (!e.fresh && o.c) b.append(el('span', { class: 'tag-sug-n', title: `Used ${e.n} time${e.n === 1 ? '' : 's'} in this classroom` }, String(e.n)));
        b.addEventListener('pointerdown', ev => ev.preventDefault());      // keep the typing box focused
        b.addEventListener('click', () => { add(e.tag); inp.focus(); showSug(); });
        return b;
      }));
      sug.hidden = !opts.length || document.activeElement !== inp;
      inp.setAttribute('aria-expanded', String(!sug.hidden));
    };
    // The suggestions for what was typed (not for a tag the arrows put in the box).
    const showSug = () => {
      const q = typed.trim(), n = o.c ? classTagCounts(o.c) : new Map(), have = new Set(get().map(tagKey));
      // Nothing typed: this classroom's tags, most used first. Typed: the matches, most used here first.
      let list = q ? findTags(q) : allTags().filter(e => n.has(tagKey(e.tag)));
      list = list.filter(e => !have.has(tagKey(e.tag))).map((e, i) => ({ tag: e.tag, n: n.get(tagKey(e.tag)) || 0, i }))
        .sort((a, b) => b.n - a.n || a.i - b.i).slice(0, 8);
      opts = list;
      if (q && !have.has(tagKey(q)) && !list.some(e => tagKey(e.tag) === tagKey(q))) opts = opts.concat({ tag: cleanTag(q), fresh: true });
      hi = -1;
      render();
    };
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!opts.length) return;
        e.preventDefault();
        if (sug.hidden) { showSug(); return; }
        // Through the suggestions and back round to what was typed.
        const n = opts.length + 1;
        hi = ((hi + 1 + (e.key === 'ArrowDown' ? 1 : -1)) % n + n) % n - 1;
        inp.value = hi < 0 ? typed : opts[hi].tag;
        render();
        const len = inp.value.length;
        inp.setSelectionRange(len, len);
      } else if (e.key === 'Tab' && !e.shiftKey && inp.value.trim() && opts.length) {
        e.preventDefault();
        add(opts[hi >= 0 ? hi : 0].tag);
        showSug();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        add();
        showSug();
      } else if (e.key === ',') { e.preventDefault(); add(); showSug(); }
      else if (e.key === 'Escape' && !sug.hidden) {
        e.preventDefault(); e.stopPropagation();
        if (hi >= 0) { inp.value = typed; hi = -1; render(); } else hideSug();
      }
      else if (e.key === 'Backspace' && !inp.value && get().length) { set(get().slice(0, -1)); draw(); }
    });
    inp.addEventListener('input', () => { typed = inp.value; showSug(); });
    inp.addEventListener('focus', () => { typed = inp.value; showSug(); });
    inp.addEventListener('blur', () => { hideSug(); if (inp.value.trim()) add(); });
    const wrap = el('span', { class: 'tag-in-wrap' });
    wrap.append(inp, sug);
    box.append(chips, wrap);
    draw();
    return box;
  }

  // ---------- settings ----------
  let lastPraise = '';
  function pickPraise() {
    const S = MAIN.settings;
    if (!S.praise || !S.phrases.length) return '';
    const pool = S.phrases.length > 1 ? S.phrases.filter(p => p !== lastPraise) : S.phrases;
    lastPraise = pool[Math.floor(Math.random() * pool.length)];
    return lastPraise;
  }
  function setPraise(on) {
    MAIN.settings.praise = !!on;
    saveSoon(MAIN);
    renderSettings();
  }
  function setSetting(k, v) { MAIN.settings[k] = v; saveSoon(MAIN); renderSettings(); }
  // Settings › On a canvas, Students, reMarkable: the buttons are made once, then only marked.
  function buildCanvasSettings() {
    const seg = (box, k) => { for (const b of $$('button', box)) b.addEventListener('click', () => setSetting(k, b.dataset.v)); };
    seg($('#set-tb'), 'tb');
    seg($('#set-stu'), 'stuStart');
    for (const [box, k] of [['#set-pen', 'pen'], ['#set-hl', 'hl']]) for (const [c, n] of B.colors) {
      const b = el('button', { type: 'button', class: 'swatch', 'aria-label': n, title: n, 'data-v': c });
      b.style.setProperty('--c', c);
      b.addEventListener('click', () => setSetting(k, c));
      $(box).append(b);
    }
    for (const [box, k] of [['#set-pen-size', 'penSize'], ['#set-hl-size', 'hlSize']]) B.sizeNames.forEach((n, i) => {
      const b = el('button', { type: 'button', 'data-v': String(i) }, n);
      b.addEventListener('click', () => setSetting(k, i));
      $(box).append(b);
    });
    for (const [k, n] of B.papers) $('#set-paper').append(el('option', { value: k }, n));
    $('#set-paper').addEventListener('change', e => setSetting('paper', e.target.value));
    $('#set-rm-auto').addEventListener('change', e => setSetting('rmAuto', e.target.checked));
  }
  function renderSettings() {
    const S = MAIN.settings;
    applyPaint();
    for (const b of $$('.praise-on')) b.checked = !!S.praise;
    const mark = (box, v) => { for (const b of $$('[data-v]', $(box))) b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); };
    mark('#set-tb', S.tb); mark('#set-stu', S.stuStart);
    mark('#set-pen', S.pen); mark('#set-hl', S.hl); mark('#set-pen-size', S.penSize); mark('#set-hl-size', S.hlSize);
    $('#set-paper').value = S.paper;
    $('#set-rm-auto').checked = !!S.rmAuto;
    const ul = $('#set-phrases');
    if (!ul) return;
    ul.replaceChildren(...S.phrases.map((ph, i) => {
      const li = el('li', { class: 'tag-chip set-phrase' }, ph);
      const x = el('button', { type: 'button', 'aria-label': `Remove ${ph}`, title: 'Remove' }, '×');
      x.addEventListener('click', () => { S.phrases.splice(i, 1); saveSoon(MAIN); renderSettings(); });
      li.append(x);
      return li;
    }));
    $('#set-phrases-none').hidden = S.phrases.length > 0;
    $('#set-phrase-reset').hidden = PRAISE.every(p => S.phrases.includes(p));
  }

  // ---------- the paintbrush: colour any part of the page ----------
  // A small brush on the right edge opens the RTN palette. Click a part of the page to choose it (Bigger and Smaller
  // step out to what holds it, and back), then a colour for its fill, its words or its border. A part is remembered by
  // where it sits on the page, not by which classroom is showing, so colouring part of one classroom's page colours it
  // on every classroom's page (the canvas pages too); a part of a list (a canvas card, a to-do) colours them all.
  // The palette: sixteen families chosen to sit beside the logo's magenta, cyan and indigo rather than repeat them
  // (warm corals, golds and greens to answer the cool blues and pinks, then browns and greys to rest the eye), each
  // from nearly white to nearly black in even steps of lightness. Rows scroll sideways.
  const PAINT_PALETTE = [
    ['Rose', ['#fbf5f7','#fedde8','#ffc5da','#ffaccc','#fe91be','#fe73b0','#f25ea2','#e44b93','#d33a85','#c12a77','#ae1a69','#9b0b5b','#87004e','#710141','#5d0034','#480128','#33051c','#1e0610']],
    ['Coral', ['#fcf5f3','#ffdfd9','#fec9bf','#feb2a5','#fe9a8a','#ff7f6c','#fa6350','#ea5341','#d84433','#c53627','#b2291c','#9e1e12','#89150a','#740e06','#5f0a04','#490904','#340905','#1e0805']],
    ['Apricot', ['#fcf5f1','#ffe0cd','#ffcbaa','#feb684','#fe9e58','#f58b35','#e47c22','#d36e0b','#bf6305','#ab5805','#974d04','#844203','#713802','#5f2e01','#4e2400','#3c1b01','#2c1201','#190c04']],
    ['Marigold', ['#fbf6ee','#ffe3b5','#ffcf7e','#febb2f','#efab05','#dc9d01','#c99006','#b78307','#a57505','#936802','#825c05','#714f00','#614301','#513800','#422c00','#332100','#251700','#160e02']],
    ['Lime', ['#f6f8ef','#e1f0ab','#cfe474','#bfd649','#b0c72c','#a2b710','#94a804','#869808','#788902','#6b7a02','#5e6c01','#525e00','#455001','#394202','#2e3500','#232900','#181d00','#0e1103']],
    ['Sage', ['#f5f8f5','#daeeda','#c1e2c1','#abd5ab','#97c897','#84ba85','#74ac75','#659d67','#588f59','#4b804d','#3f7142','#356337','#2b552d','#224724','#1b391c','#142b15','#0e1e0f','#0a120a']],
    ['Jade', ['#f3f8f6','#c9f2df','#a2eaca','#7edfb6','#5ad3a4','#33c694','#04b785','#09a679','#06966c','#058660','#047655','#046649','#04573e','#004933','#023b28','#002d1e','#002015','#02140c']],
    ['Lagoon', ['#f2f8f8','#c2f2f4','#96e8ec','#6bdde3','#3fd0d7','#10c1c9','#0db1b8','#04a1a7','#079197','#078186','#057277','#026367','#045458','#014649','#01393b','#022b2d','#001f21','#021314']],
    ['Sky', ['#f3f7fa','#cfecfe','#ade0fe','#87d3fe','#66c5f9','#47b6f0','#25a8e4','#0399d3','#0789be','#017bab','#056c97','#025e84','#005071','#03425e','#02354d','#00293c','#011d2c','#02111b']],
    ['Indigo', ['#f5f7fb','#dee7fe','#c9d7fe','#b3c6ff','#9eb6ff','#8aa5fe','#7693fe','#6482f8','#5672ec','#4963de','#3d54ce','#3245bb','#2938a7','#202d90','#182377','#111a5d','#0c1342','#070d25']],
    ['Violet', ['#f7f6fb','#ebe2ff','#decefe','#d2bafe','#c6a6ff','#ba91ff','#ae7cfa','#a16aef','#935ae1','#864ad2','#783bc0','#692ead','#5b2399','#4c1983','#3e126c','#2f0e54','#210b3b','#130922']],
    ['Orchid', ['#f9f5fa','#fcdafd','#f9c2fc','#f3aaf7','#eb94f0','#e07fe6','#d46bdb','#c659ce','#b749bf','#a73aaf','#962c9e','#85208d','#74167a','#620e68','#500955','#3d0841','#2b082e','#19071a']],
    ['Kraft', ['#f8f6f5','#f3e4d7','#ead3bd','#e0c2a6','#d5b291','#c8a27e','#ba936e','#ab8560','#9c7752','#8d6946','#7d5c3b','#6e4f31','#5f4328','#4f371f','#402c18','#312212','#22180d','#140e09']],
    ['Stone', ['#f7f6f6','#ebe6e4','#ded5d2','#d1c6c1','#c3b6b0','#b5a7a0','#a79891','#998983','#8b7b74','#7d6e67','#6f605a','#61534d','#534741','#453a36','#382f2b','#2a2320','#1e1917','#110f0e']],
    ['Slate', ['#f6f7f8','#e3e8ee','#d0d8e3','#bfc9d7','#aebacb','#9eacbe','#8e9db0','#7f8fa2','#718094','#647386','#576577','#4b5868','#3f4b5a','#343e4b','#29323d','#1f262e','#161a21','#0d1013']],
    ['Graphite', ['#f7f7f7','#e7e7e9','#d7d7db','#c8c7cd','#b9b8bf','#aaa9b1','#9b9ba2','#8d8c94','#7f7e86','#717078','#63636a','#56555c','#49494f','#3d3c42','#313035','#252528','#1a1a1c','#0f0f11']],
  ];
  const PAINT_STATE = new Set(['on', 'dragging', 'done', 'open', 'archived', 'drop-here', 'stack-here', 'going', 'has-pic', 'boxed', 'sel']);
  const paint = { on: false, el: null, sel: '', trail: [], what: 'bg' };
  // The chosen part, found again if the page has redrawn it (a list is drawn afresh after a change).
  function paintEl() {
    if (paint.el && !paint.el.isConnected && paint.sel) { try { paint.el = document.querySelector(paint.sel); } catch { paint.el = null; } paint.trail = []; }
    return paint.el;
  }
  // Where a part sits: from the nearest named part down, by kind and class; among look-alike neighbours, which one it
  // is (but every item of a list is the same).
  function paintSel(e) {
    const parts = [];
    for (let n = e; n && n !== document.body; n = n.parentElement) {
      if (n.id) { parts.unshift('#' + CSS.escape(n.id)); break; }
      const tag = n.tagName.toLowerCase(), cls = [...n.classList].filter(c => !PAINT_STATE.has(c));
      let s = tag + cls.map(c => '.' + CSS.escape(c)).join('');
      const par = n.parentElement;
      if (par && !['UL', 'OL'].includes(par.tagName)) {
        const kin = [...par.children].filter(k => k.tagName === n.tagName);
        if (kin.filter(k => cls.every(c => k.classList.contains(c))).length > 1) s += `:nth-of-type(${kin.indexOf(n) + 1})`;
      }
      parts.unshift(s);
    }
    return parts.join(' > ');
  }
  function applyPaint() {
    let st = document.getElementById('rtn-paint');
    if (!st) { st = el('style', { id: 'rtn-paint' }); document.head.append(st); }
    const rules = [];
    for (const [sel, r] of Object.entries((MAIN.settings && MAIN.settings.paint) || {})) {
      try { document.querySelector(sel); } catch { continue; }
      if (r.bg) rules.push(`${sel}{background:${r.bg}!important}`);
      if (r.fg) rules.push(`${sel}{color:${r.fg}!important;--ink:${r.fg};--muted:color-mix(in srgb,${r.fg} 78%,transparent)}`);
      if (r.bd) rules.push(r.ring ? `${sel}{box-shadow:inset 0 0 0 2px ${r.bd}!important}` : `${sel}{border-color:${r.bd}!important}`);
    }
    st.textContent = rules.join('\n');
  }
  const KIND_NAMES = { BUTTON: 'Button', A: 'Link', H1: 'Heading', H2: 'Heading', H3: 'Heading', H4: 'Heading', P: 'Words', SPAN: 'Words', STRONG: 'Words', LABEL: 'Label', LI: 'List item', UL: 'List', OL: 'List', INPUT: 'Box', SELECT: 'Menu', TEXTAREA: 'Box', IMG: 'Picture', ASIDE: 'Side bar', HEADER: 'Top bar' };
  function paintName(n) {
    const kind = KIND_NAMES[n.tagName] || (n.classList.contains('card') ? 'Card' : 'Area');
    const named = n.querySelector('.ci-name,.cc-name,h2,h3,h4');
    const head = named ? named.textContent : n.matches('h1,h2,h3,h4,button,a,label,span,strong,p') ? n.textContent : n.getAttribute('aria-label') || '';
    const t = String(head || '').replace(/\s+/g, ' ').trim();
    let many = 0;
    try { many = document.querySelectorAll(paintSel(n)).length; } catch { /* one */ }
    return `${kind}${t ? ` “${t.length > 28 ? t.slice(0, 27) + '…' : t}”` : ''}${many > 1 ? ` (and ${many - 1} like it)` : ''}`;
  }
  function paintBox(box, n) {
    if (!n) { box.hidden = true; return; }
    const r = n.getBoundingClientRect();
    box.hidden = false;
    Object.assign(box.style, { left: r.left - 3 + 'px', top: r.top - 3 + 'px', width: r.width + 6 + 'px', height: r.height + 6 + 'px' });
  }
  function paintChoose(n) {
    paint.el = n;
    paint.sel = n ? paintSel(n) : '';
    paintBox($('#paint-sel'), n);
    $('#paint-chosen').textContent = n ? paintName(n) : 'Click any part of the page to choose it.';
    $('#paint-bigger').disabled = !n || !n.parentElement || n.parentElement === $('#dash');
    $('#paint-smaller').disabled = !paint.trail.length;
    $('#paint-clear').disabled = !n || !(MAIN.settings.paint || {})[paintSel(n)];
    for (const b of $$('#paint-pop .paint-sw')) b.disabled = !n;
  }
  function paintSet(col) {
    const n = paintEl();
    if (!n) return;
    const sel = paintSel(n), P = MAIN.settings.paint || (MAIN.settings.paint = {}), r = { ...(P[sel] || {}) };
    r[paint.what] = col;
    if (paint.what === 'bd') r.ring = !(parseFloat(getComputedStyle(n).borderTopWidth) > 0);
    P[sel] = r;
    saveSoon(MAIN);
    applyPaint();
    requestAnimationFrame(() => paintChoose(paintEl()));
  }
  function paintMode(on) {
    paint.on = on;
    $('#paint-pop').hidden = !on;
    $('#paint-btn').setAttribute('aria-expanded', String(on));
    document.body.classList.toggle('painting', on);
    if (!on) { paint.el = null; paint.trail = []; $('#paint-sel').hidden = $('#paint-hover').hidden = true; }
    else paintChoose(null);
  }
  function buildPaint() {
    const dash = $('#dash');
    const btn = el('button', { id: 'paint-btn', type: 'button', class: 'paint-btn', 'aria-expanded': 'false', 'aria-controls': 'paint-pop', title: 'Paint the page with the RTN colours', 'aria-label': 'Paint the page' });
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 0 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.8-.5-1.2-.3-.3-.5-.7-.5-1.2 0-.9.7-1.6 1.6-1.6h1.9A4.9 4.9 0 0 0 21 10.5C21 6.4 17 3 12 3z" fill="#fff" stroke="currentColor" stroke-width="1.5"/><circle cx="7.5" cy="11" r="1.5" fill="#fa6350"/><circle cx="10" cy="7.2" r="1.5" fill="#febb2f"/><circle cx="14.6" cy="7.2" r="1.5" fill="#04b785"/><circle cx="17.3" cy="10.8" r="1.5" fill="#4963de"/></svg>';
    const pop = el('aside', { id: 'paint-pop', class: 'paint-pop', 'aria-label': 'Paint the page', hidden: '' });
    pop.innerHTML = `
      <div class="paint-head"><h2>Paint the page</h2><button id="paint-x" type="button" class="x" aria-label="Stop painting">×</button></div>
      <p id="paint-chosen" class="paint-chosen"></p>
      <div class="paint-row"><button id="paint-bigger" type="button" class="chip">Bigger</button><button id="paint-smaller" type="button" class="chip">Smaller</button></div>
      <div id="paint-what" class="paint-what" role="group" aria-label="What to colour">
        <button type="button" data-w="bg">Fill</button><button type="button" data-w="fg">Words</button><button type="button" data-w="bd">Border</button>
      </div>
      <div id="paint-scroll" class="paint-scroll"><div id="paint-grid" class="paint-grid" role="group" aria-label="The palette"></div></div>
      <label class="paint-own">Any colour <input id="paint-pick" type="color" value="#313b88"></label>
      <div class="paint-row"><button id="paint-clear" type="button" class="link-btn">Clear this part</button><button id="paint-all" type="button" class="link-btn danger">Clear everything</button></div>
      <p class="muted paint-note">Colouring part of a classroom's page colours it on every classroom; the same for the canvas pages.</p>`;
    const hover = el('div', { id: 'paint-hover', class: 'paint-hover', hidden: '' }), chosen = el('div', { id: 'paint-sel', class: 'paint-mark', hidden: '' });
    dash.append(btn, pop, hover, chosen);
    const grid = $('#paint-grid');
    grid.style.setProperty('--n', PAINT_PALETTE[0][1].length);
    for (const [name, row] of PAINT_PALETTE) {
      grid.append(el('span', { class: 'paint-fam' }, name));
      row.forEach((c, k) => {
        const b = el('button', { type: 'button', class: 'paint-sw', title: `${name} ${k + 1} · ${c}`, 'aria-label': `${name} ${k + 1}` });
        b.style.setProperty('--c', c);
        b.addEventListener('click', () => paintSet(c));
        grid.append(b);
      });
    }
    // The wheel scrolls the palette sideways (like the recent canvases), until it reaches an end.
    const wrap = $('#paint-scroll');
    wrap.addEventListener('wheel', e => {
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const max = wrap.scrollWidth - wrap.clientWidth, x = wrap.scrollLeft;
      if ((e.deltaY > 0 && x >= max - 1) || (e.deltaY < 0 && x <= 0)) return;
      e.preventDefault();
      wrap.scrollLeft = x + e.deltaY;
    }, { passive: false });
    const markWhat = () => { for (const b of $$('#paint-what button')) b.setAttribute('aria-pressed', String(b.dataset.w === paint.what)); };
    for (const b of $$('#paint-what button')) b.addEventListener('click', () => { paint.what = b.dataset.w; markWhat(); });
    markWhat();
    $('#paint-pick').addEventListener('change', e => paintSet(e.target.value));
    btn.addEventListener('click', () => paintMode(!paint.on));
    $('#paint-x').addEventListener('click', () => paintMode(false));
    $('#paint-bigger').addEventListener('click', () => { const n = paint.el; if (n && n.parentElement) { paint.trail.push(n); paintChoose(n.parentElement); } });
    $('#paint-smaller').addEventListener('click', () => { if (paint.trail.length) paintChoose(paint.trail.pop()); });
    $('#paint-clear').addEventListener('click', () => { if (!paintEl() || !MAIN.settings.paint) return; delete MAIN.settings.paint[paint.sel]; saveSoon(MAIN); applyPaint(); requestAnimationFrame(() => paintChoose(paintEl())); });
    $('#paint-all').addEventListener('click', () => {
      const n = Object.keys(MAIN.settings.paint || {}).length;
      if (!n || !confirm(`Clear every colour you've painted (${n} part${n > 1 ? 's' : ''})? The page goes back to its own colours.`)) return;
      MAIN.settings.paint = {}; saveSoon(MAIN); applyPaint(); paintChoose(paint.el);
    });
    // While painting, a click chooses a part of the page instead of doing what it usually does.
    const part = e => paint.on && e.target instanceof Element && e.target.closest('#dash') && !e.target.closest('#paint-pop, #paint-btn');
    for (const t of ['pointerdown', 'mousedown', 'mouseup', 'dblclick', 'dragstart', 'submit', 'change', 'input']) document.addEventListener(t, e => { if (part(e)) { e.preventDefault(); e.stopPropagation(); } }, true);
    document.addEventListener('click', e => { if (!part(e)) return; e.preventDefault(); e.stopPropagation(); paint.trail = []; paintChoose(e.target); }, true);
    document.addEventListener('mousemove', e => { if (!paint.on) return; paintBox(hover, part(e) ? e.target : null); }, true);
    document.addEventListener('scroll', () => { if (paint.on) { paintBox(chosen, paintEl()); hover.hidden = true; } }, true);
    addEventListener('resize', () => { if (paint.on) paintBox(chosen, paintEl()); });
    // Whenever the page redraws a part, the outline follows it.
    new MutationObserver(() => { if (paint.on && paint.el && !paint.el.isConnected) paintChoose(paintEl()); }).observe($('#detail'), { childList: true, subtree: true });
    new MutationObserver(() => { if (paint.on && paint.el && !paint.el.isConnected) paintChoose(paintEl()); }).observe($('.dash-list'), { childList: true, subtree: true });
    addEventListener('keydown', e => { if (paint.on && e.key === 'Escape') paintMode(false); });
  }

  // The reMarkable pen: the bridge files, made next to the Classroom Data folder.
  const crlf = lines => lines.join('\r\n') + '\r\n';
  const BRIDGE_FILES = {
    'Start reMarkable bridge.bat': crlf(['@echo off', 'title reMarkable bridge', 'cd /d "%~dp0"', 'python remarkable-bridge.py %*', 'pause']),
    'Set up reMarkable (run once).bat': crlf([
      '@echo off',
      'title Set up the reMarkable bridge',
      'cd /d "%~dp0"',
      'echo This sets up the reMarkable pen on this computer. You only need to run it once',
      'echo (and again if a reMarkable software update stops the pen connecting).',
      'echo.',
      'where python >nul 2>nul',
      'if errorlevel 1 (',
      '  echo Python is not installed. Install it from https://www.python.org/downloads/',
      '  echo and tick "Add python.exe to PATH" in the installer. Then run this again.',
      '  pause',
      '  exit /b',
      ')',
      'where ssh >nul 2>nul',
      'if errorlevel 1 (',
      '  echo ssh is missing. In Windows Settings, open System, then Optional features,',
      '  echo and add "OpenSSH Client". Then run this again.',
      '  pause',
      '  exit /b',
      ')',
      'set "KEY=%USERPROFILE%\\.ssh\\id_ed25519_remarkable"',
      'if not exist "%USERPROFILE%\\.ssh" mkdir "%USERPROFILE%\\.ssh"',
      'if not exist "%KEY%" (',
      '  echo Making a login key for the reMarkable...',
      '  ssh-keygen -q -t ed25519 -N "" -C rtn-remarkable -f "%KEY%"',
      ')',
      'echo.',
      'echo Plug the reMarkable into this computer with its USB cable, and unlock it.',
      "echo It asks for the reMarkable's password once. On the reMarkable, open Settings,",
      'echo then General, then About, then Copyrights and licenses: the password is near the bottom.',
      'echo (On a Paper Pro, Developer mode has to be on first.)',
      'echo.',
      'pause',
      'type "%KEY%.pub" | ssh -o StrictHostKeyChecking=accept-new root@10.11.99.1 "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"',
      'echo.',
      'ssh -i "%KEY%" -o BatchMode=yes -o ConnectTimeout=5 root@10.11.99.1 "echo ok" >nul 2>nul',
      'if errorlevel 1 (',
      '  echo That did not work. Check the cable and the password, and run this again.',
      ') else (',
      '  echo All set. Before a lesson, run "Start reMarkable bridge" and keep its window open,',
      "  echo then switch on \"reMarkable pen\" in the classroom's ... menu.",
      ')',
      'pause',
    ]),
  };
  async function makeBridge() {
    const btn = $('#set-rm-save');
    btn.disabled = true;
    try {
      const r = await fetch(new URL('tools/remarkable-bridge/remarkable-bridge.py', location.href), { cache: 'no-cache' });
      if (!r.ok) throw new Error('fetch');
      const files = { 'remarkable-bridge.py': await r.text(), ...BRIDGE_FILES };
      const dir = await root.getDirectoryHandle('reMarkable Bridge', { create: true });
      for (const [name, text] of Object.entries(files)) {
        const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await w.write(new Blob([text], { type: 'text/plain' }));
        await w.close();
      }
      $('#set-rm-done').hidden = false;
      $('#set-rm-done').textContent = `Done: the files are in "${root.name} › reMarkable Bridge". Now do step 3.`;
    } catch {
      toast('Could not make the bridge files. Check that the classroom folder is still there, and try again.', 5000);
    } finally { btn.disabled = false; }
  }

  // ---------- putting things in order ----------
  // A list whose rows can be put in another order: drag a row by its ⠿ handle, or focus the handle and press ↑ or ↓.
  // done(from, to) moves it in the data (and draws the list again).
  function sortHandle(label) {
    return el('button', { type: 'button', class: 'sort-h', title: 'Drag to change the order (or press ↑ ↓)', 'aria-label': label }, '⠿');
  }
  function sortable(ul, done, grid = false) {
    let from = -1;
    const rows = () => [...ul.children];
    const clear = () => rows().forEach(r => r.classList.remove('drop-before', 'drop-after'));
    rows().forEach((li, i) => {
      const h = li.querySelector('.sort-h');
      if (!h) return;
      for (const im of li.querySelectorAll('img')) im.draggable = false;
      h.addEventListener('pointerdown', () => { li.draggable = true; });
      h.addEventListener('keydown', e => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const to = i + (e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1);
        if (to >= 0 && to < rows().length) done(i, to, to);
      });
      li.addEventListener('dragstart', e => { from = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); li.classList.add('dragging'); });
      li.addEventListener('dragend', () => { li.draggable = false; li.classList.remove('dragging'); clear(); from = -1; });
      const after = e => { const r = li.getBoundingClientRect(); return grid ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2; };
      li.addEventListener('dragover', e => {
        if (from < 0) return;
        e.preventDefault();
        clear();
        li.classList.add(after(e) ? 'drop-after' : 'drop-before');
      });
      li.addEventListener('drop', e => {
        if (from < 0) return;
        e.preventDefault();
        let to = i + (after(e) ? 1 : 0);
        if (from < to) to--;
        const f = from;
        clear();
        if (to !== f) done(f, to);
      });
    });
    return ul;
  }
  // After a move with the keyboard, the handle keeps the focus in its new place.
  function refocusHandle(sel, i) { requestAnimationFrame(() => { const h = $$(sel)[i]; if (h) h.focus(); }); }
  const moveIn = (arr, from, to) => { const [x] = arr.splice(from, 1); arr.splice(to, 0, x); };

  // ---------- strengths, growths and weaknesses ----------
  const TRAITS = [['str', 'Strengths', 't-str'], ['grow', 'Growths', 't-grow'], ['weak', 'Weaknesses', 't-weak']];
  function renderTraits(box, c) {
    box.replaceChildren(...TRAITS.map(([k, label, cls]) => {
      const row = el('div', { class: 'trait ' + cls });
      row.append(el('span', { class: 'trait-label' }, label),
        tagInput(() => c.traits[k], v => { c.traits[k] = v; saveSoon(c); }, { c, chip: cls, label: `Add a tag to ${label.toLowerCase()}`, placeholder: 'Add a tag…' }));
      return row;
    }));
  }

  // ---------- RTNC ideas ----------
  // Quick notes about the classroom itself, jotted anywhere; they all show on Home.
  function addIdea(text) {
    MAIN.ideas.push({ id: B.randCode(6), text, added: Date.now() });
    saveSoon(MAIN);
    refreshIdeas();
  }
  // Every idea in a plain text file, oldest first, numbered and dated: easy to read or paste anywhere.
  function exportIdeas() {
    const list = [...MAIN.ideas].sort((a, b) => a.added - b.added);
    if (!list.length) return;
    const lines = [`RTNC ideas (${list.length}), exported ${dateText(Date.now())}`, ''];
    list.forEach((i, n) => {
      const body = String(i.text).replace(/\r\n?/g, '\n').split('\n');
      lines.push(`${n + 1}. ${body[0]}`, ...body.slice(1).map(l => `   ${l}`), `   (added ${dateText(i.added)})`, '');
    });
    const d = new Date(), pad = v => String(v).padStart(2, '0');
    const link = el('a', { href: URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' })),
      download: `RTNC ideas ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.txt` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    toast(`Saved ${list.length} idea${list.length > 1 ? 's' : ''} to a text file in your downloads.`, 2600);
  }
  function refreshIdeas() {
    for (const ul of $$('.idea-list')) renderIdeas(ul);
    const none = $('#home-ideas-none');
    if (none) none.hidden = MAIN.ideas.length > 0;
    for (const b of [$('#ideas-export'), $('#ideas-clear')]) if (b) b.hidden = !MAIN.ideas.length;
  }
  function renderIdeas(ul) {
    ul.replaceChildren(...[...MAIN.ideas].sort((a, b) => b.added - a.added).map(i => {
      const li = el('li', { class: 'idea' });
      const span = el('span', { class: 'idea-text' }, i.text);
      const ed = el('button', { type: 'button', class: 'x small-x edit-x', 'aria-label': `Edit "${i.text}"`, title: 'Edit' }, '✎');
      ed.addEventListener('click', () => editText(span, i.text, t => { i.text = t; saveSoon(MAIN); refreshIdeas(); }, 500));
      const x = el('button', { type: 'button', class: 'x small-x', 'aria-label': `Remove "${i.text}"`, title: 'Remove' }, '×');
      x.addEventListener('click', () => { MAIN.ideas = MAIN.ideas.filter(o => o !== i); saveSoon(MAIN); refreshIdeas(); });
      li.append(span, el('span', { class: 'muted idea-when' }, dateText(i.added)), ed, x);
      return li;
    }));
  }
  // A line of text turned into a box to change it: Enter (or clicking away) keeps it, Escape puts it back.
  function editText(span, text, done, max = 200) {
    const inp = el('input', { class: 'edit-text', maxlength: String(max), 'aria-label': 'Edit' });
    inp.value = text;
    span.replaceWith(inp);
    inp.focus();
    inp.select();
    let over = false;
    const finish = keep => {
      if (over) return;
      over = true;
      const t = inp.value.trim();
      if (keep && t && t !== text) done(t); else inp.replaceWith(span);
    };
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    inp.addEventListener('blur', () => finish(true));
  }
  // Tab in the notes indents (Shift+Tab takes it back) instead of leaving the box.
  function tabbable(ta) {
    ta.addEventListener('keydown', e => {
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
      e.preventDefault();
      if (!e.shiftKey) {
        if (!document.execCommand('insertText', false, '\t')) { ta.setRangeText('\t', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
        return;
      }
      const s = ta.selectionStart, en = ta.selectionEnd, ls = ta.value.lastIndexOf('\n', s - 1) + 1;
      if (ta.value[ls] !== '\t') return;
      ta.setSelectionRange(ls, ls + 1);
      if (!document.execCommand('delete')) { ta.setRangeText('', ls, ls + 1); ta.dispatchEvent(new Event('input', { bubbles: true })); }
      ta.setSelectionRange(Math.max(ls, s - 1), Math.max(ls, en - 1));
    });
  }

  // ---------- skill checks ----------
  // On a board: capture the problem a student is working on (a box, or a free-form loop), then each step as it
  // comes: a correct step (green), a corrected mistake (yellow) or a mistake (red). Kept with the classroom in
  // skills/skills.json, the pictures in skills/pics. The classroom's page sorts them by tag and graphs them.
  const KINDS = { ok: ['Correct step', 'k-ok'], fix: ['Corrected mistake', 'k-fix'], miss: ['Mistake', 'k-miss'] };
  const skillSets = new Map();             // code -> { checks: [...] }
  const skillsDir = c => dirPath('classrooms', c.code, 'skills');
  async function skillsOf(c) {
    if (!skillSets.has(c.code)) {
      const j = await readJson(await skillsDir(c), 'skills.json', null) || {};
      const checks = (Array.isArray(j.checks) ? j.checks : []).filter(k => k && k.id && k.pic).map(k => ({
        ...k, tags: Array.isArray(k.tags) ? k.tags : [], steps: (Array.isArray(k.steps) ? k.steps : []).filter(s => s && s.pic && KINDS[s.kind]).map(s => ({ ...s, tags: Array.isArray(s.tags) ? s.tags : [] })),
      }));
      skillSets.set(c.code, { checks });
    }
    return skillSets.get(c.code);
  }
  async function saveSkills(c) {
    try { await writeJson(await skillsDir(c), 'skills.json', await skillsOf(c)); } catch { toast('Could not save the skill checks.', 5000); }
  }
  async function savePic(c, blob) {
    const d = await dirIn(await skillsDir(c), 'pics'), name = B.randCode(10) + '.png';
    await writeFile(d, name, blob);
    return name;
  }
  const picUrls = new Map();               // 'code/name' -> a link to the picture, kept while the page is open
  function picUrl(c, name) {
    const k = c.code + '/' + name;
    if (!picUrls.has(k)) picUrls.set(k, (async () => {
      try { return URL.createObjectURL(await (await (await dirIn(await skillsDir(c), 'pics', false)).getFileHandle(name)).getFile()); } catch { return null; }
    })());
    return picUrls.get(k);
  }
  function picImg(c, name, alt, cls) {
    const img = el('img', { alt, class: cls || '' });
    picUrl(c, name).then(u => { if (u) img.src = u; });
    return img;
  }
  function bigPic(c, name, alt) {
    const d = $('#big-pic');
    $('#big-pic-img').replaceWith(Object.assign(picImg(c, name, alt), { id: 'big-pic-img' }));
    if (!d.open) d.showModal();
  }
  const isoDay = (t = Date.now()) => { const d = new Date(t), p = v => String(v).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const dayText = iso => { const [y, m, d] = String(iso).split('-').map(Number); return y ? dateText(new Date(y, m - 1, d)) : ''; };
  const countSteps = k => { const n = { ok: 0, fix: 0, miss: 0 }; for (const s of k.steps) n[s.kind]++; return n; };
  // Tags used on skill checks and in strengths, growths and weaknesses (so they're offered everywhere).
  function usedTags() {
    const out = [];
    for (const S of skillSets.values()) for (const k of S.checks) { out.push(...k.tags); for (const s of k.steps) out.push(...s.tags); }
    for (const c of classrooms.values()) for (const [k] of TRAITS) out.push(...((c.traits && c.traits[k]) || []));
    return out;
  }

  // One skill check, to look at and change: the problem, its date and tags, and its steps in order.
  // o.board: buttons to capture more steps; o.changed: after any change; o.gone: after it's deleted.
  function checkEditor(c, chk, o = {}) {
    const box = el('div', { class: 'sk-edit' });
    const changed = () => { saveSkills(c); if (o.changed) o.changed(); };
    const prob = el('button', { type: 'button', class: 'sk-problem', title: 'See it larger' });
    prob.append(picImg(c, chk.pic, 'The problem'));
    prob.addEventListener('click', () => bigPic(c, chk.pic, 'The problem'));
    const date = el('input', { type: 'date', class: 'sk-date', 'aria-label': 'Date of this skill check' });
    date.value = chk.date;
    date.addEventListener('change', () => { chk.date = date.value || isoDay(); changed(); });
    const n = countSteps(chk);
    const meta = el('div', { class: 'sk-meta' });
    const dl = el('label', { class: 'sk-date-l' }, 'Date ');
    dl.append(date);
    if (o.n) meta.append(el('span', { class: 'sk-num-badge' }, `Problem ${o.n}`));
    meta.append(dl, el('span', { class: 'sk-counts' }, `${n.ok} correct · ${n.fix} corrected · ${n.miss} mistake${n.miss === 1 ? '' : 's'}`));
    box.append(prob, meta, tagInput(() => chk.tags, v => { chk.tags = v; changed(); }, { c, label: 'Tag the skill', placeholder: 'Tag the skill (optional)…' }));
    if (o.board) box.append(o.board);
    const ol = el('ol', { class: 'sk-steps' });
    chk.steps.forEach((s, i) => {
      const li = el('li', { class: 'sk-step ' + KINDS[s.kind][1] });
      const th = el('button', { type: 'button', class: 'sk-step-pic', title: 'See it larger' });
      th.append(picImg(c, s.pic, `Step ${i + 1}`));
      th.addEventListener('click', () => bigPic(c, s.pic, `Step ${i + 1}: ${KINDS[s.kind][0]}`));
      const kind = el('select', { 'aria-label': `What step ${i + 1} was` });
      for (const [k, [label]] of Object.entries(KINDS)) kind.append(el('option', { value: k }, label));
      kind.value = s.kind;
      kind.addEventListener('change', () => { s.kind = kind.value; li.className = 'sk-step ' + KINDS[s.kind][1]; changed(); if (o.redraw) o.redraw(); });
      const x = el('button', { type: 'button', class: 'x small-x', 'aria-label': `Remove step ${i + 1}`, title: 'Remove this step' }, '×');
      x.addEventListener('click', () => { if (!confirm('Remove this step?')) return; chk.steps = chk.steps.filter(v => v !== s); changed(); if (o.redraw) o.redraw(); });
      const side = el('div', { class: 'sk-step-side' });
      const top = el('div', { class: 'sk-step-top' });
      top.append(sortHandle(`Move step ${i + 1}`), el('span', { class: 'sk-step-n' }, String(i + 1)), kind, x);
      side.append(top, tagInput(() => s.tags, v => { s.tags = v; changed(); }, { c, cls: 'small', label: `Tag step ${i + 1}`, placeholder: 'Tag (optional)…' }));
      li.append(th, side);
      ol.append(li);
    });
    // Steps can be put in another order too.
    sortable(ol, (from, to, keys) => {
      moveIn(chk.steps, from, to);
      changed();
      if (o.redraw) { o.redraw(); if (keys != null) refocusHandle(`.sk-steps .sort-h`, keys); }
    });
    if (chk.steps.length) box.append(ol);
    else box.append(el('p', { class: 'muted sk-none' }, o.live ? 'No steps yet. With the Skill check tool, draw round each step and pick what it was.' : 'No steps were captured.'));
    const del = el('button', { type: 'button', class: 'link-btn danger sk-del' }, 'Delete this skill check');
    del.addEventListener('click', async () => {
      if (!confirm('Delete this skill check and its pictures for good?')) return;
      const S = await skillsOf(c);
      S.checks = S.checks.filter(k => k !== chk);
      await saveSkills(c);
      const d = await dirIn(await skillsDir(c), 'pics');
      for (const p of [chk.pic, ...chk.steps.map(s => s.pic)]) await d.removeEntry(p).catch(() => {});
      if (o.gone) o.gone();
    });
    box.append(del);
    return box;
  }

  // The Skill check window on the board, on the right with the others. The Skill check tool on the toolbar opens it:
  // each part drawn round on the board is then a new problem, or a step of the problem going.
  function buildSkillPanel(c) {
    const panel = el('aside', { id: 'skill-panel', class: 'panel side-panel skill-panel', 'aria-label': 'Skill check' });
    panel.hidden = true;
    panel.innerHTML = `<div class="panel-head"><h2>Skill check</h2><button type="button" class="x" aria-label="Hide the skill check">×</button></div>
      <p class="muted sp-class"></p>
      <div class="seg sk-shape" role="group" aria-label="Draw round it with"><button type="button" data-free="0">Rectangle</button><button type="button" data-free="1">Free form</button></div>
      <label class="toggle sk-praise"><input type="checkbox" class="praise-on"> Praise correct steps <span class="muted">(phrases in Settings on Home)</span></label>
      <div class="sk-body"></div>`;
    $('.sp-class', panel).textContent = nameOf(c);
    $('.praise-on', panel).checked = !!MAIN.settings.praise;
    $('.praise-on', panel).addEventListener('change', e => setPraise(e.target.checked));
    $('#app').append(panel);
    const setOpen = open => {
      if (open === !panel.hidden) return;
      if (open && narrow()) for (const other of PANELS) if (other !== 'skill-panel' && $('#' + other) && !$('#' + other).hidden) closePanel(other);
      panel.hidden = !open;
      layoutPanels();
    };
    $('.panel-head .x', panel).addEventListener('click', () => setOpen(false));
    let free = localStorage.getItem('rtn-teach-sk-free') === '1', cur = null;
    const drawShape = () => { for (const b of $$('.sk-shape button', panel)) b.setAttribute('aria-pressed', String((b.dataset.free === '1') === free)); };
    for (const b of $$('.sk-shape button', panel)) b.addEventListener('click', () => { free = b.dataset.free === '1'; localStorage.setItem('rtn-teach-sk-free', free ? '1' : '0'); drawShape(); });
    drawShape();
    // A part of the board, picked with the tool: a new problem, or a step of the one going.
    async function pick(kind, got) {
      // The problem going when the step was picked, even if "Done" is pressed while its picture is saving.
      const chk = cur;
      const S = await skillsOf(c);
      if (kind !== 'new' && !(chk && S.checks.includes(chk))) return;
      let pic;
      try { pic = await savePic(c, got.blob); } catch { toast('Could not save that picture.', 4000); return; }
      if (kind === 'new') {
        cur = { id: B.randCode(8), date: isoDay(), created: Date.now(), canvas: boardCanvas, pg: got.pg, tags: [], pic, steps: [] };
        S.checks.push(cur);
      } else chk.steps.push({ id: B.randCode(8), kind, pic, tags: [], at: Date.now() });
      await saveSkills(c);
      setOpen(true);
      await draw();
      if (kind !== 'new') requestAnimationFrame(() => { panel.scrollTop = panel.scrollHeight; });
    }
    async function draw() {
      const S = await skillsOf(c), body = $('.sk-body', panel);
      const chk = cur && S.checks.includes(cur) ? cur : null;
      body.replaceChildren();
      if (!chk) {
        cur = null;
        body.append(el('p', { class: 'muted' }, 'With the Skill check tool, draw round the problem on the board and pick New problem. Then draw round each step and pick Correct step, Corrected mistake or Mistake.'));
        const here = canvasChecks(S, boardCanvas);
        if (here.length) {
          body.append(el('h3', {}, 'On this canvas'), el('p', { class: 'muted sk-hint' }, 'Pick one to add more steps to it. Drag ⠿ to change the order.'),
            checkList(c, S, here, k => { cur = k; draw(); }, draw, 'sk-panel-list'));
        }
        const others = S.checks.filter(k => k.canvas !== boardCanvas).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.created - a.created).slice(0, 8);
        if (others.length) {
          body.append(el('h3', {}, 'Earlier, on other canvases'));
          const ul = el('ul', { class: 'sk-list' });
          for (const k of others) ul.append(checkCard(c, k, () => { cur = k; draw(); }));
          body.append(ul);
        }
      } else {
        const back = el('button', { type: 'button', class: 'link-btn sk-back' }, '← Done with this one');
        back.addEventListener('click', () => { cur = null; draw(); });
        const at = canvasChecks(S, boardCanvas).indexOf(chk);
        body.append(back, checkEditor(c, chk, { live: true, n: at >= 0 ? at + 1 : 0, redraw: draw, gone: () => { cur = null; draw(); } }));
      }
      B.skillChanged();
    }
    B.skillTool({ open: () => setOpen(true), free: () => free, hasCheck: () => !!cur, pick, praise: pickPraise });
    draw();
    return { panel, setOpen };
  }
  // A skill check, small: its problem, date, tags and how the steps went (and its number, in a canvas's list).
  function checkCard(c, k, open, num) {
    const li = el('li', { class: num ? 'sk-li' : '' });
    const b = el('button', { type: 'button', class: 'sk-card' });
    if (num) b.append(el('span', { class: 'sk-card-num', 'aria-label': `Problem ${num}` }, String(num)));
    const n = countSteps(k);
    const bar = el('span', { class: 'sk-bar', 'aria-hidden': 'true' });
    for (const kind of ['ok', 'fix', 'miss']) if (n[kind]) bar.append(el('span', { class: KINDS[kind][1], style: `flex:${n[kind]}` }));
    b.append(picImg(c, k.pic, ''), el('span', { class: 'sk-card-date' }, dayText(k.date)),
      el('span', { class: 'sk-card-tags' }, k.tags.length ? k.tags.join(', ') : 'No tags yet'),
      el('span', { class: 'sk-card-n' }, `${n.ok} ✓ · ${n.fix} fixed · ${n.miss} ✗`), bar);
    b.addEventListener('click', open);
    li.append(b);
    return li;
  }
  // A canvas's skill checks keep the order they were made in, or the order you put them in.
  const canvasChecks = (S, id) => S.checks.filter(k => k.canvas === id);
  function moveCheck(S, list, from, to) {
    const moved = list.slice();
    moveIn(moved, from, to);
    const on = new Set(list);
    let j = 0;
    S.checks = S.checks.map(k => (on.has(k) ? moved[j++] : k));
  }
  // The numbered list, two across: click one to open it, drag ⠿ to change the order.
  function checkList(c, S, list, open, after, sel) {
    const ul = el('ul', { class: 'sk-list sk-numbered' + (sel ? ' ' + sel : '') });
    list.forEach((k, i) => {
      const li = checkCard(c, k, () => open(k), i + 1);
      li.prepend(sortHandle(`Move problem ${i + 1}`));
      ul.append(li);
    });
    return sortable(ul, async (from, to, keys) => {
      moveCheck(S, list, from, to);
      await saveSkills(c);
      await after();
      if (keys != null && sel) refocusHandle(`.${sel} .sort-h`, keys);
    }, true);
  }

  // ---------- skills on the classroom's page ----------
  const skFilters = new Set();        // problem tags the graph is showing (none: every problem)
  // Which lesson days the classroom graph shows: all, the last few weeks or months, or dates chosen.
  let skRange = { pick: 'all', from: '', to: '' };
  try { skRange = { ...skRange, ...JSON.parse(localStorage.getItem('rtn-teach-sk-range') || '{}') }; } catch { /* the default */ }
  const isoOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function rangeDates() {
    const now = new Date(), back = { '4w': () => now.setDate(now.getDate() - 28), '3m': () => now.setMonth(now.getMonth() - 3), '6m': () => now.setMonth(now.getMonth() - 6) };
    if (back[skRange.pick]) { const to = isoOf(new Date()); back[skRange.pick](); return { from: isoOf(now), to }; }
    if (skRange.pick === 'custom') {
      let { from, to } = skRange;
      if (from && to && from > to) [from, to] = [to, from];
      return { from, to };
    }
    return { from: '', to: '' };
  }
  function saveRange() { localStorage.setItem('rtn-teach-sk-range', JSON.stringify(skRange)); renderSkills(); }
  // Sep 1 – Dec 5, 2026 (the year once, when both are in it).
  function spanText(a, b) {
    if (!b || a === b) return dayText(a);
    const A = dayText(a), B = dayText(b);
    return a.slice(0, 4) === b.slice(0, 4) ? `${A.replace(/,? \d{4}$/, '')} – ${B}` : `${A} – ${B}`;
  }
  let skReviewAt = 0, skStepSort = localStorage.getItem('rtn-teach-sk-sort') || 'used';
  async function renderSkills() {
    const c = current, S = await skillsOf(c);
    if (current !== c) return;
    const checks = S.checks.slice().sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.created - b.created);
    $('#sk-count').textContent = checks.length ? `${checks.length} problem${checks.length > 1 ? 's' : ''}` : '';
    $('#sk-empty').hidden = checks.length > 0;
    $('#sk-body').hidden = !checks.length;
    if (!checks.length) return;
    // Problems without a tag: one at a time, tag it, then on to the next.
    const untagged = checks.filter(k => !k.tags.length), rv = $('#sk-review');
    rv.hidden = !untagged.length;
    rv.replaceChildren();
    if (untagged.length) {
      skReviewAt = Math.min(skReviewAt, untagged.length - 1);
      const k = untagged[skReviewAt];
      const next = el('button', { type: 'button', class: 'btn sk-next' }, untagged.length > 1 ? 'Next ›' : 'Done');
      const skip = el('button', { type: 'button', class: 'link-btn' }, 'Skip for now');
      next.disabled = true;
      const pic = el('button', { type: 'button', class: 'sk-problem', title: 'See it larger' });
      pic.append(picImg(c, k.pic, 'The problem'));
      pic.addEventListener('click', () => bigPic(c, k.pic, 'The problem'));
      const tags = tagInput(() => k.tags, v => { k.tags = v; next.disabled = !v.length; saveSkills(c); }, { c, label: 'Tag this problem', placeholder: 'What skill is this? Add a tag…' });
      next.addEventListener('click', () => renderSkills());
      skip.addEventListener('click', () => { skReviewAt = (skReviewAt + 1) % untagged.length; renderSkills(); });
      const open = el('button', { type: 'button', class: 'link-btn' }, 'Open the whole problem');
      open.addEventListener('click', () => openCheck(c, k));
      const row = el('div', { class: 'sk-rv-row' });
      row.append(next, skip, open);
      rv.append(el('h4', {}, `${untagged.length} problem${untagged.length > 1 ? 's' : ''} without a tag${untagged.length > 1 ? ` · ${skReviewAt + 1} of ${untagged.length}` : ''}`),
        el('p', { class: 'muted' }, `${dayText(k.date)} · ${k.steps.length} step${k.steps.length === 1 ? '' : 's'}`), pic, tags, row);
    }
    // The graph, and its filter: every problem, or those with one tag.
    const ptags = new Map();
    for (const k of checks) for (const t of k.tags) { const key = tagKey(t); if (!ptags.has(key)) ptags.set(key, { tag: t, n: 0 }); ptags.get(key).n++; }
    for (const k of [...skFilters]) if (!ptags.has(k)) skFilters.delete(k);
    const rg = rangeDates();
    const shown = checks.filter(k => (!skFilters.size || k.tags.some(t => skFilters.has(tagKey(t)))) && (!rg.from || k.date >= rg.from) && (!rg.to || k.date <= rg.to));
    $('#sk-range').value = skRange.pick;
    $('#sk-dates').hidden = skRange.pick !== 'custom';
    $('#sk-from').value = skRange.from || '';
    $('#sk-to').value = skRange.to || '';
    // The title: what's measured, along what, for which problems, over which days.
    const days = shown.map(k => k.date).filter(Boolean).sort();
    const from = rg.from || days[0], to = rg.to || days[days.length - 1];
    const tagText = skFilters.size ? `problems tagged ${[...skFilters].map(k => ptags.get(k).tag).join(' or ')}` : 'every problem';
    drawGraph($('#sk-graph'), shown, { by: 'date',
      title: `Percent of steps by lesson day · ${tagText}${from ? ' · ' + spanText(from, to) : ''}`,
      empty: checks.length ? 'No steps captured on these days for these problems.' : 'No steps captured yet.' });
    // Problems by tag.
    const by = $('#sk-bytag');
    by.replaceChildren();
    for (const p of [...ptags.values()].sort((a, b) => a.tag.localeCompare(b.tag))) {
      const det = el('details', { class: 'sk-tag' });
      det.append(el('summary', {}, `${p.tag} (${p.n})`));
      const ul = el('ul', { class: 'sk-list' });
      for (const k of checks.filter(k => k.tags.some(t => tagKey(t) === tagKey(p.tag))).reverse()) ul.append(checkCard(c, k, () => openCheck(c, k)));
      det.append(ul);
      by.append(det);
    }
    if (untagged.length) {
      const det = el('details', { class: 'sk-tag' });
      det.append(el('summary', {}, `No tag yet (${untagged.length})`));
      const ul = el('ul', { class: 'sk-list' });
      for (const k of untagged.slice().reverse()) ul.append(checkCard(c, k, () => openCheck(c, k)));
      det.append(ul);
      by.append(det);
    }
    // Every tag: on problems, and on steps (with how those steps went).
    const stags = new Map();
    for (const k of checks) for (const s of k.steps) for (const t of s.tags) {
      const key = tagKey(t);
      if (!stags.has(key)) stags.set(key, { tag: t, ok: 0, fix: 0, miss: 0 });
      stags.get(key)[s.kind]++;
    }
    const all = $('#sk-tags');
    all.replaceChildren();
    // Filter by problem tag: each one turns on and off; with none on, the graph shows every problem.
    const plist = el('ul', { class: 'sk-taglist' });
    for (const p of [...ptags.values()].sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag))) {
      const key = tagKey(p.tag), on = skFilters.has(key);
      const b = el('button', { type: 'button', class: 'res-tag sk-filt' + (on ? ' on' : ''), 'aria-pressed': String(on), title: on ? 'Take this skill out of the graph' : 'Add this skill to the graph' }, `${p.tag} · ${p.n}`);
      b.addEventListener('click', () => { if (skFilters.has(key)) skFilters.delete(key); else skFilters.add(key); renderSkills(); });
      const li = el('li');
      li.append(b);
      plist.append(li);
    }
    const fhead = el('div', { class: 'sk-sub-head' });
    fhead.append(el('h4', {}, 'Filter by Problem Tag'));
    if (skFilters.size) {
      const allB = el('button', { type: 'button', class: 'link-btn' }, 'Show all');
      allB.addEventListener('click', () => { skFilters.clear(); renderSkills(); });
      fhead.append(allB);
    }
    // Step tags, in the order chosen.
    const pct = (p, k) => p[k] / Math.max(1, p.ok + p.fix + p.miss);
    const SORTS = {
      used: ['Most used', (a, b) => (b.ok + b.fix + b.miss) - (a.ok + a.fix + a.miss)],
      az: ['A to Z', () => 0],
      ok: ['Most correct', (a, b) => pct(b, 'ok') - pct(a, 'ok')],
      fix: ['Most corrected', (a, b) => pct(b, 'fix') - pct(a, 'fix')],
      miss: ['Most mistakes', (a, b) => pct(b, 'miss') - pct(a, 'miss')],
    };
    if (!SORTS[skStepSort]) skStepSort = 'used';
    const sort = el('select', { 'aria-label': 'Order of the step tags', class: 'sk-sort' });
    for (const [k, [label]] of Object.entries(SORTS)) sort.append(el('option', { value: k }, label));
    sort.value = skStepSort;
    sort.addEventListener('change', () => { skStepSort = sort.value; localStorage.setItem('rtn-teach-sk-sort', skStepSort); renderSkills(); });
    const slist = el('ul', { class: 'sk-taglist' });
    for (const p of [...stags.values()].sort((a, b) => SORTS[skStepSort][1](a, b) || a.tag.localeCompare(b.tag))) {
      const li = el('li', { class: 'sk-steptag' });
      const total = p.ok + p.fix + p.miss;
      li.append(el('strong', {}, p.tag), el('span', { class: 'k-ok' }, `${p.ok} ✓`), el('span', { class: 'k-fix' }, `${p.fix} fixed`), el('span', { class: 'k-miss' }, `${p.miss} ✗`),
        el('span', { class: 'sk-steptag-pc', title: 'Share of these steps that were correct' }, `${Math.round((p.ok / Math.max(1, total)) * 100)}%`));
      slist.append(li);
    }
    const shead = el('div', { class: 'sk-sub-head' });
    shead.append(el('h4', {}, 'Step tags'));
    if (stags.size > 1) shead.append(sort);
    all.append(fhead, ptags.size ? plist : el('p', { class: 'muted' }, 'No problem tags yet.'),
      shead, stags.size ? slist : el('p', { class: 'muted' }, 'None yet. Tag a step when you capture it, or open a problem.'));
  }
  // Percent of correct steps, corrected mistakes and mistakes: stacked bands across the lesson days (placed by date, so
  // a gap of weeks looks like weeks), or across the problems of one canvas in the order they were done; the key on
  // the right, and a title above saying what's shown.
  function drawGraph(box, checks, o = {}) {
    const byProb = o.by === 'problem';
    const dayN = iso => { const [y, m, d] = String(iso).split('-').map(Number); return Date.UTC(y || 1970, (m || 1) - 1, d || 1) / 864e5; };
    let pts;
    if (byProb) pts = checks.map((k, i) => { const n = countSteps(k); return { key: o.nums[i], pos: o.nums[i], ok: n.ok, fix: n.fix, miss: n.miss, probs: 1 }; });
    else {
      const days = new Map();
      for (const k of checks) {
        const n = countSteps(k), d = days.get(k.date) || { key: k.date, pos: dayN(k.date), ok: 0, fix: 0, miss: 0, probs: 0 };
        d.ok += n.ok; d.fix += n.fix; d.miss += n.miss; d.probs++;
        days.set(k.date, d);
      }
      pts = [...days.values()];
    }
    pts = pts.filter(d => d.ok + d.fix + d.miss > 0).sort((a, b) => a.pos - b.pos);
    const head = el('p', { class: 'sk-graph-title' }, o.title || '');
    if (!pts.length) { box.replaceChildren(head, el('p', { class: 'muted' }, o.empty || 'No steps captured for these problems yet.')); return; }
    const W = 660, H = 300, l = 46, r = 172, t = 34, b = 44, iw = W - l - r, ih = H - t - b;
    const t0 = pts[0].pos, t1 = pts[pts.length - 1].pos, span = Math.max(1, t1 - t0);
    // One point only: a flat band across the whole graph.
    const one = pts.length === 1;
    const X = pos => l + (one ? 0 : ((pos - t0) / span) * iw), Y = v => t + ih - (v / 100) * ih;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'sk-svg');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', o.title || 'Percent of correct steps, corrected mistakes and mistakes');
    const mk = (tag, attrs, text, parent = svg) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text != null) e.textContent = text; parent.append(e); return e; };
    mk('text', { x: 0, y: 14, class: 'sk-ytitle' }, 'Percent of steps');
    // The bands: correct at the bottom, corrected mistakes in the middle, mistakes on top.
    const ORDER = ['ok', 'fix', 'miss'];
    const xs = one ? [l, l + iw] : pts.map(p => X(p.pos));
    const rows = (one ? [pts[0], pts[0]] : pts).map(d => {
      const total = d.ok + d.fix + d.miss;
      let acc = 0;
      return ORDER.map(k => { const lo = acc; acc += (d[k] / total) * 100; return [lo, k === 'miss' ? 100 : acc]; });
    });
    ORDER.forEach((k, j) => {
      const top = xs.map((x, i) => `${x},${Y(rows[i][j][1])}`), bot = xs.map((x, i) => `${x},${Y(rows[i][j][0])}`).reverse();
      mk('polygon', { points: top.concat(bot).join(' '), class: 'sk-band ' + KINDS[k][1] });
    });
    // Gridlines over the bands, faintly, like the axis ticks.
    for (let v = 0; v <= 100; v += 25) {
      if (v && v < 100) mk('line', { x1: l, x2: l + iw, y1: Y(v), y2: Y(v), class: 'sk-grid-over' });
      mk('text', { x: l - 8, y: Y(v) + 4, 'text-anchor': 'end', class: 'sk-lab' }, String(v));
    }
    mk('line', { x1: l, x2: l + iw, y1: Y(0), y2: Y(0), class: 'sk-axis' });
    // Each point: a tick, and a strip to hover for its numbers.
    pts.forEach((d, i) => {
      const x = one ? l + iw / 2 : X(d.pos), total = d.ok + d.fix + d.miss;
      mk('line', { x1: x, x2: x, y1: Y(0), y2: Y(0) + 5, class: 'sk-axis' });
      const prev = i ? X(pts[i - 1].pos) : l, next = i < pts.length - 1 ? X(pts[i + 1].pos) : l + iw;
      const x0 = one ? l : i ? (prev + x) / 2 : l, x1 = one ? l + iw : i < pts.length - 1 ? (x + next) / 2 : l + iw;
      const hit = mk('rect', { x: x0, y: t, width: Math.max(1, x1 - x0), height: ih, class: 'sk-hit' });
      const pc = k => Math.round((d[k] / total) * 100);
      const who = byProb ? `Problem ${d.key}` : dayText(d.key), more = byProb ? `${total} steps` : `${total} steps, ${d.probs} problem${d.probs > 1 ? 's' : ''}`;
      mk('title', {}, `${who}: ${pc('ok')}% correct, ${pc('fix')}% corrected, ${pc('miss')}% mistakes (${more})`, hit);
    });
    // Along the bottom: the dates (or problem numbers), placed by time; any that would crowd the one before are left out.
    let lastX = -Infinity;
    const lastI = pts.length - 1, short = iso => dayText(iso).replace(/, \d{4}$/, ''), gap = byProb ? 22 : 58;
    pts.forEach((d, i) => {
      const x = one ? l + iw / 2 : X(d.pos);
      if (x - lastX < gap && i !== lastI) return;
      if (i === lastI && x - lastX < gap && lastX > -Infinity) return;
      lastX = x;
      mk('text', { x, y: H - b + 20, 'text-anchor': byProb || one ? 'middle' : i === 0 ? 'start' : i === lastI ? 'end' : 'middle', class: 'sk-lab' }, byProb ? String(d.key) : short(d.key));
    });
    if (byProb) mk('text', { x: l + iw / 2, y: H - 4, 'text-anchor': 'middle', class: 'sk-lab' }, 'Problem, in the order you did them');
    else if (!one && new Date(t0 * 864e5).getUTCFullYear() !== new Date(t1 * 864e5).getUTCFullYear()) {
      mk('text', { x: l, y: H - 4, class: 'sk-lab' }, String(new Date(t0 * 864e5).getUTCFullYear()));
      mk('text', { x: l + iw, y: H - 4, 'text-anchor': 'end', class: 'sk-lab' }, String(new Date(t1 * 864e5).getUTCFullYear()));
    }
    // The key, on the right, in the same order as the bands (top first).
    [...ORDER].reverse().forEach((k, i) => {
      const y = t + 18 + i * 30, g = mk('g', { class: KINDS[k][1] });
      mk('rect', { x: l + iw + 22, y: y - 11, width: 14, height: 14, rx: 3, class: 'sk-key' }, null, g);
      mk('text', { x: l + iw + 44, y, class: 'sk-key-lab' }, KINDS[k][0] + 's', g);
    });
    box.replaceChildren(head, svg);
  }
  // A problem the student did, in full.
  function openCheck(c, k) {
    const d = $('#sk-dlg');
    const redraw = () => {
      const go = el('button', { type: 'button', class: 'chip' }, 'Open its canvas');
      go.hidden = !k.canvas;
      go.addEventListener('click', () => { d.close(); openCanvas(c.code, k.canvas); });
      const S = skillSets.get(c.code), at = S && k.canvas ? canvasChecks(S, k.canvas).indexOf(k) : -1;
      $('#sk-dlg-body').replaceChildren(go, checkEditor(c, k, { n: at >= 0 ? at + 1 : 0, changed: () => { dirtySk = true; }, redraw: () => { dirtySk = true; redraw(); }, gone: () => { dirtySk = true; d.close(); } }));
    };
    redraw();
    if (!d.open) d.showModal();
  }
  let dirtySk = false;

  // Pictures sit in the board as data: URLs; in the folder they are files of their own, named by their content.
  const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
  function dataUrlBlob(src) {
    const i = src.indexOf(','), type = src.slice(5, src.indexOf(';'));
    const bin = atob(src.slice(i + 1)), out = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
    return new Blob([out], { type });
  }
  const blobUrl = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  async function loadPictures(d, board) {
    let pd = null;
    try { pd = await dirIn(d, 'pictures', false); } catch { /* no pictures */ }
    const images = [];
    for (const im of board.images || []) {
      const srcs = [];
      for (const f of im.files || []) {
        try { srcs.push(await blobUrl(await (await pd.getFileHandle(f)).getFile())); } catch { /* missing page */ }
      }
      if (srcs.length || im.live) images.push({ ...im, srcs, files: undefined });
    }
    return { ...board, images };
  }
  async function saveBoard(c, d, info, st, thumbs, written) {
    const pd = await dirIn(d, 'pictures');
    if (!written.size) for (const { name } of await listDir(pd)) written.add(name);
    const images = [];
    for (const im of st.images) {
      const files = [];
      for (const src of im.srcs) {
        const type = src.slice(5, src.indexOf(';'));
        const name = B.srcKey(src).replace(/[^\w.-]/g, '_') + '.' + (EXT[type] || 'png');
        if (!written.has(name)) { await writeFile(pd, name, dataUrlBlob(src)); written.add(name); }
        files.push(name);
      }
      const o = { ...im, files };
      delete o.srcs;
      images.push(o);
    }
    const { students, ...rest } = st;
    await writeJson(d, 'board.json', { ...rest, images });
    if (thumbs) {
      const pg = await dirIn(d, 'pages');
      for (let i = 0; i < thumbs.length; i++) {
        const blob = await new Promise(r => thumbs[i].toBlob(r, 'image/webp', 0.8));
        if (blob) await writeFile(pg, `page-${String(i + 1).padStart(2, '0')}.webp`, blob);
      }
      for (const { name } of await listDir(pg)) {
        const m = name.match(/^page-(\d+)\.webp$/);
        if (m && +m[1] > thumbs.length) await pg.removeEntry(name).catch(() => {});
      }
    }
    info.updated = Date.now();
    info.pages = st.page.count;
    await writeJson(d, 'info.json', info);
    if (JSON.stringify(c.students) !== JSON.stringify(students)) c.students = students;
    c.lastCanvas = d.name;
    await saveClass(c);
  }
  // The file as it was added (a whole PDF, a photo), kept beside the canvas.
  // Photos added together make one stacked picture on the board; uploads/stacks.json remembers which went together.
  const STACKS = 'stacks.json';
  async function saveUpload(d, f, stack) {
    const ud = await dirIn(d, 'uploads');
    const name = await freeName(ud, f.name || 'picture');
    await writeFile(ud, name, f);
    if (!stack) return name;
    const stacks = await readStacks(ud);
    let st = stacks.find(x => x.id === stack);
    if (!st) stacks.push(st = { id: stack, files: [] });
    st.files.push(name);
    await writeJson(ud, STACKS, { stacks });
    return name;
  }
  async function readStacks(ud) {
    const j = await readJson(ud, STACKS, null);
    return j && Array.isArray(j.stacks) ? j.stacks.filter(x => x && typeof x.id === 'string' && Array.isArray(x.files)) : [];
  }
  // A name for a file in d that isn't taken yet: "worksheet.pdf", then "worksheet (2).pdf", ...
  async function freeName(d, want) {
    const base = String(want).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'file';
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base, ext = dot > 0 ? base.slice(dot) : '';
    let name = base, n = 2;
    while (await exists(d, name)) name = `${stem} (${n++})${ext}`;
    return name;
  }

  async function removeDir(parent, name) { await parent.removeEntry(name, { recursive: true }); }

  // ---------- libraries: your resources, and each classroom's files ----------
  // A library is files (or stacks of files, paged through as one picture on a board) sorted into folders, folders
  // inside folders, with tags. Your resources keep copies in Classroom Data/resources (resources.json lists them).
  // A classroom's files stay where they were added: beside a canvas (its uploads folder) or in the classroom's own
  // files folder; files.json lists them, their folders and tags. Every canvas's files are the classroom's files, so a
  // classroom and its canvases share one set of folders.
  // An item is one file, or a stack: its parts, in order (its own file is the first part's). A part may remember the
  // PDF pages last chosen from it (pick, like "1-5, 9"), so the chooser starts from those.
  const PART_KEYS = ['file', 'name', 'size', 'from', 'canvas', 'pick'];
  const partsOf = it => (Array.isArray(it.parts) && it.parts.length ? it.parts : [Object.fromEntries(PART_KEYS.filter(k => it[k] != null).map(k => [k, it[k]]))]);
  const isStack = it => partsOf(it).length > 1;
  const isPdfName = n => /\.pdf$/i.test(n);
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  // Chosen PDF pages live on the part of a stack, or on a single file's item.
  const setPick = (it, p, v) => { if (Array.isArray(it.parts) && it.parts.length) p.pick = v; else it.pick = v; };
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
  const libByKey = key => (key === R.key ? R : [...classLibs.values()].find(L => L.key === key) || null);

  // Your resources.
  async function partFile(name) {
    try { return await (await (await dirPath('resources')).getFileHandle(name)).getFile(); } catch { return null; }
  }
  const R = makeLib({
    key: 'res', what: 'resource',
    async save() { try { await writeJson(data, 'resources.json', { folders: R.folders, items: R.items }); } catch { toast('Could not save your resources list.', 5000); } },
    file: p => partFile(p.file),
    previews: () => dirPath('resource-previews'),
    ref: p => 'res:' + p.file,
    async forgetFiles(parts) { const d = await dirPath('resources'); for (const p of parts) await d.removeEntry(p.file).catch(() => {}); },
  });
  async function loadRes() {
    const r = await readJson(data, 'resources.json', null) || {};
    R.folders = Array.isArray(r.folders) ? r.folders : [];
    R.items = Array.isArray(r.items) ? r.items : [];
  }

  // A classroom's files.
  const classLibs = new Map();           // code -> library
  // Where a classroom file is kept: beside its canvas, or in the classroom's own files folder.
  async function partDir(code, canvas, create = false) {
    const d = await dirIn(await dirPath('classrooms'), code, false);
    if (!canvas) return dirIn(d, 'files', create);
    return dirIn(await dirIn(await dirIn(d, 'canvases', false), canvas, false), 'uploads', create);
  }
  async function classLib(c, sync = false) {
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
  const splitRef = ref => { const s = ref.slice(3), i = s.indexOf('|'); return [s.slice(0, i), s.slice(i + 1)]; };
  // Bring the list in line with the folders: files added on a canvas join it (photos added together as one stack),
  // and files that are gone (their canvas deleted) leave it. only: just that canvas ('' for the classroom's own).
  async function syncClassLib(L, only = null) {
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
  function setParts(L, it, parts) {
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
  async function dropItem(L, it) {
    forgetItem(L, it);
    await L.forgetFiles(partsOf(it));
  }
  // Drop one item onto another: the second joins the end of the first's stack. No file is copied or deleted.
  async function stackOnto(L, target, moving) {
    if (!target || !moving || target === moving) return;
    setParts(L, target, partsOf(target).concat(partsOf(moving)));
    if (tagsOf(moving).length) target.tags = [...new Set([...tagsOf(target), ...tagsOf(moving)])];
    forgetItem(L, moving);
    await L.save(); L.redraw();
    toast(`Stacked: ${partsOf(target).length} files, paged through in order on a board.`, 3000);
  }
  // A stack back into single files, in the same folder, in the same order.
  async function unstack(L, it) {
    const parts = partsOf(it);
    if (parts.length < 2) return;
    setParts(L, it, [parts[0]]);
    const at = L.items.indexOf(it);
    const rest = parts.slice(1).map((p, i) => ({ id: B.randCode(8), ...p, folder: it.folder, added: (it.added || Date.now()) + i + 1 }));
    L.items.splice(at + 1, 0, ...rest);
    await L.save(); L.redraw();
  }
  // Folders folded shut (remembered in this browser).
  const closed = new Set((() => { try { return JSON.parse(localStorage.getItem('rtn-teach-res-closed') || '[]'); } catch { return []; } })());
  const saveClosed = () => localStorage.setItem('rtn-teach-res-closed', JSON.stringify([...closed]));

  // ---------- a classroom's files as resources ----------
  // Ticking Resource on a classroom file copies it (a stack: all of it, as one stacked resource) into your resources.
  const sameFrom = (f, code, canvas, file) => !!f && f.code === code && (f.canvas || '') === (canvas || '') && f.file === file;
  const resourceOf = (code, canvas, file) => R.items.find(i => partsOf(i).some(p => sameFrom(p.from, code, canvas, file)));
  function resOfItem(L, it) {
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
  async function setItemResource(L, it, on) {
    if (on && resOfItem(L, it)) return;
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
        const r = { id: B.randCode(8), folder: null, added: Date.now() };
        setParts(R, r, parts);
        if (it.named || !isStack(it)) { r.name = it.name; if (it.named) r.named = true; }
        if (tagsOf(it).length) r.tags = tagsOf(it).slice();
        R.items.push(r);
        await R.save(); R.redraw();
        toast(`"${r.name}" is now a resource. Give it some tags.`, 2500);
        tagNew(R, [r]);
        return;
      }
    }
    await R.save(); R.redraw();
  }

  // ---------- previews ----------
  // A picture is its own preview; a PDF's is a picture of its first page, made once and kept beside the library.
  const thumbs = new Map();
  function dropThumb(L, it) {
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
  function thumbInto(box, L, it, keep) {
    if (isPdfName(it.file || '')) box.append(el('span', { class: 'file-kind thumb-tag' }, 'PDF'));
    if (isStack(it)) { box.classList.add('stacked'); box.append(el('span', { class: 'stack-count', title: `${partsOf(it).length} files` }, String(partsOf(it).length))); }
    libThumb(L, it).then(b => { if (b) { box.style.backgroundImage = `url("${keep(URL.createObjectURL(b))}")`; box.classList.add('has-pic'); } });
  }
  // Where a classroom file came from: "Classroom" or the canvas's name.
  const placeOf = (L, it) => {
    if (L === R) return isStack(it) ? `Stack of ${partsOf(it).length}` : it.from && classrooms.get(it.from.code) ? nameOf(classrooms.get(it.from.code)) : it.from ? '' : 'From your computer';
    const cvs = [...new Set(partsOf(it).map(p => p.canvas || ''))];
    const one = cv => (cv ? L.names.get(cv) || 'A canvas' : 'Classroom');
    return (isStack(it) ? `Stack of ${partsOf(it).length} · ` : '') + (cvs.length > 1 ? `${cvs.length} canvases` : one(cvs[0]));
  };

  // The whole file, large: a picture as it is, a PDF in the browser's own viewer.
  // A stack shows one file at a time, with arrows to page through it.
  // A queue of new resources to label, one after another (after a drop on Home, or ticking Resource).
  let pvQueue = null, pvItem = null, pvLib = null, pvDirty = false;
  function tagNew(L, items) {
    items = items.filter(Boolean);
    if (!items.length) return;
    pvQueue = { L, list: items, at: 0 };
    openPreview(L, items[0]);
  }
  async function openPreview(L, it, at = 0) {
    if (pvQueue && (pvQueue.L !== L || pvQueue.list[pvQueue.at] !== it)) pvQueue = null;
    const parts = partsOf(it), n = parts.length;
    at = Math.max(0, Math.min(n - 1, at));
    const part = parts[at];
    const f = await L.file(part);
    if (!f) { toast('That file is missing from your folder.'); return; }
    const keep = urlPool('preview'), url = keep(URL.createObjectURL(f)), pdf = isPdfName(part.file);
    $('#pv-name').textContent = it.name;
    const where = L.folderPath(it.folder);
    const kind = pdf ? `PDF${n === 1 && it.pages ? ` · ${it.pages} page${it.pages > 1 ? 's' : ''}` : ''}` : 'Picture';
    const place = L === R ? '' : part.canvas ? `from ${L.names.get(part.canvas) || 'a canvas'}` : 'added to the classroom';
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
    $('#pv-body').replaceChildren(pdf ? el('iframe', { src: url, title: part.name }) : el('img', { src: url, alt: part.name }));
    $('#pv-open').href = url;
    $('#pv-dl').href = url;
    $('#pv-dl').download = part.name;
    $('#pv-queue').hidden = !pvQueue;
    $('#pv-next-new').hidden = !pvQueue;
    if (pvQueue) {
      const last = pvQueue.at === pvQueue.list.length - 1;
      $('#pv-queue').textContent = `New file ${pvQueue.at + 1} of ${pvQueue.list.length}`;
      $('#pv-next-new').textContent = last ? 'Done' : 'Next file ›';
    }
    const fresh = pvItem !== it;
    pvItem = it; pvLib = L;
    if (fresh) $('#pv-tag-q').value = '';
    renderTagBar();
    if (!$('#preview').open) $('#preview').showModal();
    if (fresh) $('#pv-tag-q').focus();
  }
  async function renameItem(L, it) {
    const n = (prompt(isStack(it) ? 'Name this stack' : 'Name this file (the file itself keeps its name)', it.name) || '').trim().slice(0, 80);
    if (!n || n === it.name) return false;
    it.name = n; it.named = true;
    await L.save(); L.redraw();
    return true;
  }

  // ---------- tags ----------
  // Short labels for what something practises (tags.js has the list, by area). Typing a new one makes your own tag.
  // The same tags go on resources, classroom files, skill checks, and a classroom's strengths, growths and weaknesses.
  const TAG_GROUPS = Array.isArray(window.RTN_TAGS) ? window.RTN_TAGS : [];
  const tagKey = t => String(t).replace(/\s+/g, ' ').trim().toLowerCase();
  const cleanTag = t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const tagsOf = it => (Array.isArray(it.tags) ? it.tags : []);
  const hasTag = (it, t) => tagsOf(it).some(x => tagKey(x) === tagKey(t));
  // Every tag there is: your own (added to the bank, or used somewhere) first, then the built-in list's.
  function allTags() {
    const seen = new Set(MAIN.tags.hide), list = [], mine = [];
    for (const g of TAG_GROUPS) for (const t of g.tags || []) {
      const k = tagKey(t);
      if (!seen.has(k)) { seen.add(k); list.push({ tag: t, group: g.group }); }
    }
    const used = MAIN.tags.add.concat([...R.items, ...[...classLibs.values()].flatMap(L => L.items)].flatMap(tagsOf), usedTags());
    for (const t of used) {
      const k = tagKey(t);
      if (!seen.has(k)) { seen.add(k); mine.push({ tag: t, group: 'Your tags' }); }
    }
    mine.sort((a, b) => a.tag.localeCompare(b.tag));
    return mine.concat(list);
  }
  const builtIn = k => TAG_GROUPS.some(g => (g.tags || []).some(t => tagKey(t) === k));
  // A tag never seen before goes straight into the bank, so it's offered everywhere from then on.
  function bankTag(t) {
    t = cleanTag(t);
    const k = tagKey(t);
    if (!t) return;
    let changed = false;
    if (MAIN.tags.hide.includes(k)) { MAIN.tags.hide = MAIN.tags.hide.filter(v => v !== k); changed = true; }
    if (!builtIn(k) && !MAIN.tags.add.some(v => tagKey(v) === k)) { MAIN.tags.add.push(t); changed = true; }
    if (changed) { saveSoon(MAIN); suggestN = -1; }
  }
  // How often each tag is used in one classroom: its skill checks and their steps, its files, and its
  // strengths, growths and weaknesses. tagKey -> count.
  function classTagCounts(c) {
    const n = new Map(), add = list => { for (const t of list || []) { const k = tagKey(t); n.set(k, (n.get(k) || 0) + 1); } };
    const S = c && skillSets.get(c.code);
    if (S) for (const k of S.checks) { add(k.tags); for (const st of k.steps) add(st.tags); }
    const L = c && classLibs.get(c.code);
    if (L) for (const it of L.items) add(tagsOf(it));
    if (c && c.traits) for (const [k] of TRAITS) add(c.traits[k]);
    return n;
  }

  // ---------- managing tags (Home) ----------
  // Every classroom's files and skill checks, loaded so a tag can be counted, renamed or taken off everywhere.
  async function loadTagHolders() {
    for (const c of classrooms.values()) { try { await classLib(c); await skillsOf(c); } catch { /* a classroom folder that can't be read */ } }
  }
  function tagUses() {
    const n = new Map(), add = list => { for (const t of list || []) { const k = tagKey(t); n.set(k, (n.get(k) || 0) + 1); } };
    for (const it of R.items) add(tagsOf(it));
    for (const L of classLibs.values()) for (const it of L.items) add(tagsOf(it));
    for (const S of skillSets.values()) for (const k of S.checks) { add(k.tags); for (const st of k.steps) add(st.tags); }
    for (const c of classrooms.values()) if (c.traits) for (const [k] of TRAITS) add(c.traits[k]);
    return n;
  }
  // Change one tag to another everywhere (to: null takes it off). Tags that end up twice on something are kept once.
  async function retagAll(from, to) {
    const fk = tagKey(from);
    const fix = arr => {
      if (!Array.isArray(arr) || !arr.some(t => tagKey(t) === fk)) return null;
      const out = [];
      for (const t of arr) { const v = tagKey(t) === fk ? to : t; if (v && !out.some(o => tagKey(o) === tagKey(v))) out.push(v); }
      return out;
    };
    const items = async (L, save) => {
      let ch = false;
      for (const it of L.items) { const nt = fix(it.tags); if (nt) { if (nt.length) it.tags = nt; else delete it.tags; ch = true; } }
      if (ch) await save();
    };
    await items(R, () => R.save());
    for (const L of classLibs.values()) await items(L, () => L.save());
    for (const [code, S] of skillSets) {
      let ch = false;
      for (const k of S.checks) {
        const nt = fix(k.tags); if (nt) { k.tags = nt; ch = true; }
        for (const st of k.steps) { const ns = fix(st.tags); if (ns) { st.tags = ns; ch = true; } }
      }
      if (ch && classrooms.has(code)) await saveSkills(classrooms.get(code));
    }
    for (const c of classrooms.values()) {
      let ch = false;
      if (c.traits) for (const [k] of TRAITS) { const nt = fix(c.traits[k]); if (nt) { c.traits[k] = nt; ch = true; } }
      if (ch) await saveClass(c, false);
    }
    // The bank: the old name goes, the new one stays.
    MAIN.tags.add = MAIN.tags.add.filter(v => tagKey(v) !== fk);
    if (builtIn(fk) && !MAIN.tags.hide.includes(fk)) MAIN.tags.hide.push(fk);
    if (to) bankTag(to);
    await saveClass(MAIN);
    suggestN = -1;
  }
  let tgBusy = false;
  async function renderTagManager() {
    const box = $('#tg-list');
    if (!$('#tg-box').open || tgBusy) return;
    tgBusy = true;
    try {
      if (!box.childElementCount) box.append(el('p', { class: 'muted' }, 'Counting tags…'));
      await loadTagHolders();
    } finally { tgBusy = false; }
    const uses = tagUses(), q = $('#tg-q').value.trim();
    const row = e => {
      const k = tagKey(e.tag), n = uses.get(k) || 0;
      const li = el('li', { class: 'tg-row' });
      const name = el('span', { class: 'tg-name' }, e.tag);
      const count = el('span', { class: 'tg-n', title: n === 1 ? 'Used once' : `Used ${n} times` }, String(n));
      const ren = el('button', { type: 'button', class: 'x small-x edit-x', 'aria-label': `Rename ${e.tag}`, title: 'Rename' }, '✎');
      ren.addEventListener('click', () => editText(name, e.tag, async t => {
        t = cleanTag(t);
        const other = allTags().find(o => tagKey(o.tag) === tagKey(t) && tagKey(o.tag) !== k);
        if (other && !confirm(`"${other.tag}" is already a tag. Merge "${e.tag}" into it?`)) { renderTagManager(); return; }
        await retagAll(e.tag, other ? other.tag : t);
        toast(other ? `Merged "${e.tag}" into "${other.tag}".` : `Renamed "${e.tag}" to "${t}".`, 3500);
        renderTagManager();
      }, 40));
      const merge = el('button', { type: 'button', class: 'link-btn tg-merge', title: 'Fold this tag into another one' }, 'Merge…');
      merge.addEventListener('click', () => {
        const f = el('form', { class: 'tg-merge-form' });
        const inp = el('input', { list: 'tag-suggest', maxlength: '40', placeholder: 'Merge into…', 'aria-label': `Merge ${e.tag} into` });
        const go = el('button', { type: 'submit', class: 'chip' }, 'Merge');
        const no = el('button', { type: 'button', class: 'link-btn' }, 'Cancel');
        no.addEventListener('click', () => renderTagManager());
        f.addEventListener('submit', async ev => {
          ev.preventDefault();
          const want = cleanTag(inp.value);
          if (!want || tagKey(want) === k) return;
          const target = (allTags().find(o => tagKey(o.tag) === tagKey(want)) || { tag: want }).tag;
          if (!confirm(`Merge "${e.tag}" into "${target}"? Everything tagged "${e.tag}" (${n}) gets "${target}" instead.`)) return;
          await retagAll(e.tag, target);
          toast(`Merged "${e.tag}" into "${target}".`, 3500);
          renderTagManager();
        });
        inp.addEventListener('focus', fillSuggest);
        f.append(inp, go, no);
        li.replaceChildren(name, f);
        inp.focus();
      });
      const del = el('button', { type: 'button', class: 'x small-x', 'aria-label': `Delete ${e.tag}`, title: 'Delete this tag' }, '×');
      del.addEventListener('click', async () => {
        if (!confirm(n ? `Delete the tag "${e.tag}"? It comes off the ${n} thing${n === 1 ? '' : 's'} that ${n === 1 ? 'has' : 'have'} it.` : `Delete the tag "${e.tag}"?`)) return;
        await retagAll(e.tag, null);
        renderTagManager();
      });
      li.append(name, count, ren, merge, del);
      return li;
    };
    box.replaceChildren();
    if (q) {
      const hits = findTags(q).slice(0, 60);
      const ul = el('ul', { class: 'tg-ul' });
      ul.append(...hits.map(row));
      box.append(hits.length ? ul : el('p', { class: 'muted' }, 'No tag like that. Add it above.'));
      return;
    }
    const groups = new Map();
    for (const e of allTags()) { if (!groups.has(e.group)) groups.set(e.group, []); groups.get(e.group).push(e); }
    for (const [g, list] of groups) {
      const det = el('details', { class: 'tg-group' });
      if (g === 'Your tags') det.open = true;
      const used = list.reduce((a, e) => a + (uses.has(tagKey(e.tag)) ? 1 : 0), 0);
      const sum = el('summary', {}, `${g} `);
      sum.append(el('span', { class: 'muted' }, `${list.length} tag${list.length === 1 ? '' : 's'}${used ? `, ${used} in use` : ''}`));
      det.append(sum);
      const ul = el('ul', { class: 'tg-ul' });
      // Built lazily: a group's tags are drawn the first time it is opened.
      const fill = () => { if (!ul.childElementCount) ul.append(...list.slice().sort((a, b) => (uses.get(tagKey(b.tag)) || 0) - (uses.get(tagKey(a.tag)) || 0) || a.tag.localeCompare(b.tag)).map(row)); };
      if (det.open) fill(); else det.addEventListener('toggle', fill, { once: true });
      det.append(ul);
      box.append(det);
    }
  }

  // Tags for what's typed: every word has to start a word of the tag, or a word of its area ("geo" finds all of geometry).
  const wordsOf = t => t.split(/[^a-z0-9]+/).filter(Boolean);
  function findTags(q) {
    const words = tagKey(q).split(' ').filter(Boolean), hits = [];
    for (const e of allTags()) {
      const t = tagKey(e.tag), tw = wordsOf(t), gw = wordsOf(e.group.toLowerCase());
      let s = 0;
      for (const w of words) {
        if (t.startsWith(w)) s += 4;
        else if (tw.some(x => x.startsWith(w))) s += 3;
        else if (gw.some(x => x.startsWith(w))) s += 0.5;
        else { s = -1; break; }
      }
      if (s >= 0) hits.push({ ...e, s: s + (t === words.join(' ') ? 10 : 0) });
    }
    return hits.sort((a, b) => b.s - a.s || a.tag.localeCompare(b.tag));
  }
  async function setTag(it, tag, on) {
    tag = cleanTag(tag);
    if (!tag || !pvLib) return;
    if (on) bankTag(tag);
    const rest = tagsOf(it).filter(x => tagKey(x) !== tagKey(tag));
    it.tags = on ? rest.concat(tag) : rest;
    if (!it.tags.length) delete it.tags;
    pvDirty = true;
    await pvLib.save();
  }
  let tagHi = 0;              // the highlighted match (arrow keys move it, Enter adds it)
  function renderTagBar() {
    const it = pvItem;
    if (!it) return;
    const chosen = $('#pv-chosen');
    chosen.replaceChildren(...tagsOf(it).map(t => {
      const x = el('button', { type: 'button', 'aria-label': `Remove the tag ${t}`, title: 'Remove' }, '×');
      x.addEventListener('click', async () => { await setTag(it, t, false); renderTagBar(); $('#pv-tag-q').focus(); });
      const c = el('span', { class: 'tag-chip' }, t);
      c.append(x);
      return c;
    }));
    $('#pv-no-tags').hidden = tagsOf(it).length > 0;
    renderTagList();
  }
  function tagOpt(it, tag, extra = '') {
    const on = hasTag(it, tag);
    const b = el('button', { type: 'button', class: 'tag-opt' + (on ? ' on' : '') + extra, 'aria-pressed': String(on) }, tag);
    b.title = on ? 'Already on this file: click to take it off' : 'Add this tag';
    b.addEventListener('click', async () => { await setTag(it, tag, !hasTag(it, tag)); renderTagBar(); $('#pv-tag-q').focus(); });
    return b;
  }
  function renderTagList() {
    const it = pvItem, box = $('#pv-tag-list'), q = $('#pv-tag-q').value;
    box.replaceChildren();
    if (!q.trim()) {
      tagHi = -1;
      // Nothing typed: every tag, by area.
      let group = null;
      for (const e of allTags()) {
        if (e.group !== group) { group = e.group; box.append(el('h4', {}, group)); }
        box.append(tagOpt(it, e.tag));
      }
      return;
    }
    const hits = findTags(q).slice(0, 80), typed = cleanTag(q);
    const opts = hits.map(e => tagOpt(it, e.tag));
    if (!hits.some(e => tagKey(e.tag) === tagKey(typed))) {
      const b = tagOpt(it, typed, ' new');
      b.textContent = `New tag: "${typed}"`;
      b.title = 'Make this your own tag and add it';
      opts.push(b);
    }
    tagHi = Math.max(0, Math.min(tagHi, opts.length - 1));
    opts.forEach((b, i) => b.classList.toggle('hi', i === tagHi));
    box.append(...opts);
  }
  function wireTags() {
    const q = $('#pv-tag-q');
    q.addEventListener('input', () => { tagHi = 0; renderTagList(); });
    q.addEventListener('keydown', e => {
      const opts = $$('.tag-opt', $('#pv-tag-list'));
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!opts.length) return;
        tagHi = (tagHi + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
        opts.forEach((b, i) => b.classList.toggle('hi', i === tagHi));
        opts[tagHi].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const b = opts[tagHi] || opts[0];
        if (!q.value.trim() || !b) return;
        q.value = '';
        b.click();
      } else if (e.key === 'Escape' && q.value) {
        e.preventDefault();             // the first Escape clears the search, the next closes the preview
        q.value = '';
        renderTagList();
      }
    });
    $('#pv-next-new').addEventListener('click', () => {
      if (!pvQueue || pvQueue.at >= pvQueue.list.length - 1) { $('#preview').close(); return; }
      pvQueue.at++;
      openPreview(pvQueue.L, pvQueue.list[pvQueue.at]);
    });
    $('#pv-rename').addEventListener('click', async () => {
      if (pvItem && await renameItem(pvLib, pvItem)) $('#pv-name').textContent = pvItem.name;
    });
  }
  // An item matches a search when every word is in its name, one of its tags, or its folder's name.
  function libMatches(L, it, q) {
    const words = tagKey(q).split(' ').filter(Boolean);
    const hay = [it.name, ...partsOf(it).map(p => p.name), ...tagsOf(it), L.folderPath(L.folderOf(it))].join(' | ').toLowerCase();
    return words.every(w => hay.includes(w));
  }
  // Best first: a tag that is exactly what was typed, then a tag starting with it, then the rest; newest first within each.
  function searchLib(L, q, keep = () => true) {
    const k = tagKey(q);
    const rank = it => (tagsOf(it).some(t => tagKey(t) === k) ? 0 : tagsOf(it).some(t => tagKey(t).startsWith(k)) ? 1 : 2);
    return L.items.filter(it => keep(it) && libMatches(L, it, q)).sort((a, b) => rank(a) - rank(b) || (b.added || 0) - (a.added || 0));
  }
  function wirePreview() {
    const d = $('#preview');
    $('#pv-close').addEventListener('click', () => d.close());
    d.addEventListener('click', e => { if (e.target === d) d.close(); });      // a click on the dimmed page around it
    d.addEventListener('keydown', e => {
      if (e.target.closest('input, select, textarea') || $('#pv-nav').hidden) return;
      if (e.key === 'ArrowLeft' && !$('#pv-prev').disabled) $('#pv-prev').click();
      if (e.key === 'ArrowRight' && !$('#pv-next').disabled) $('#pv-next').click();
    });
    d.addEventListener('close', () => {
      $('#pv-body').replaceChildren(); urlPool('preview');
      const L = pvLib;
      pvQueue = null; pvItem = null; pvLib = null;
      if (pvDirty && L) { pvDirty = false; L.redraw(); }
    });
    wireTags();
  }

  // What the board needs to add an item: its files, where they're kept, and the pages chosen before.
  async function libInsert(L, it, x, y) {
    const parts = partsOf(it);
    const files = await Promise.all(parts.map(p => L.file(p)));
    const ok = parts.map((p, i) => i).filter(i => files[i]);
    if (!ok.length) { toast('That file is missing from your folder.'); return false; }
    B.insert(ok.map(i => files[i]), x, y, { stack: ok.length > 1, refs: ok.map(i => L.ref(parts[i])), picks: ok.map(i => parts[i].pick || null) });
    return true;
  }

  // ---------- a library on the page: folders in folders ----------
  // Drag a file or a folder onto a folder to move it there; onto the space outside every folder to take it out; onto
  // another file to stack them. o: { box, q (search box), none (shown when empty), filter, pool, canvas (where files
  // dropped here are added) }.
  const RES_TYPE = 'application/x-rtn-resource';
  const FOLDER_TYPE = 'application/x-rtn-folder';
  function mountLib(L, o) {
    for (const v of [...L.views]) if (v.box === o.box) L.views.delete(v);
    L.views.add({ box: o.box, alive: () => document.contains(o.box) && !o.box.closest('[hidden]'), draw: () => drawLib(L, o) });
    drawLib(L, o);
  }
  function drawLib(L, o) {
    const keep = urlPool(o.pool), q = o.q ? o.q.value : '', filter = o.filter || (() => true);
    const items = L.items.filter(filter);
    o.box.replaceChildren();
    if (o.none) o.none.hidden = items.length > 0 || (!o.filter && L.folders.length > 0);
    if (o.q) o.q.hidden = !items.length;
    if (q.trim() && items.length) {
      // Searching: the matches in one list, each with the folder it's in.
      const hits = searchLib(L, q, filter);
      if (!hits.length) { o.box.append(el('p', { class: 'muted' }, 'Nothing matches. Try fewer letters, or another tag.')); return; }
      o.box.append(el('p', { class: 'muted res-where' }, `${hits.length} match${hits.length > 1 ? 'es' : ''}`));
      const ul = el('ul', { class: 'files res-list' });
      for (const it of hits) ul.append(libRow(L, it, keep, o, true));
      o.box.append(ul);
      return;
    }
    if (items.length || (!o.filter && L.folders.length)) o.box.append(folderSection(L, null, keep, o));
  }
  let draggingRes = null;               // { L, it } being dragged (its id can't be read until the drop)
  function folderSection(L, id, keep, o) {
    const f = L.folderById(id), shut = !!f && closed.has(id), filter = o.filter || (() => true);
    const sec = el('section', { class: f ? 'res-folder' + (shut ? ' shut' : '') : 'res-folder res-root' });
    if (f) {
      const head = el('div', { class: 'res-folder-head', draggable: 'true', title: 'Drag to move this folder' });
      const tog = el('button', { type: 'button', class: 'res-toggle', 'aria-expanded': String(!shut), 'aria-label': `${shut ? 'Open' : 'Close'} ${f.name}` }, shut ? '▸' : '▾');
      tog.addEventListener('click', () => { if (shut) closed.delete(id); else closed.add(id); saveClosed(); L.redraw(); });
      const n = L.countAll(id, filter);
      head.append(tog, el('span', { class: 'folder-icon', 'aria-hidden': 'true' }), el('h3', {}, f.name), el('span', { class: 'muted res-count' }, `${n} file${n === 1 ? '' : 's'}`));
      const sub = el('button', { type: 'button', class: 'link-btn' }, '+ Folder');
      sub.title = `New folder inside ${f.name}`;
      sub.addEventListener('click', () => newFolder(L, id));
      const ren = el('button', { type: 'button', class: 'link-btn' }, 'Rename');
      ren.addEventListener('click', async () => {
        const name = (prompt('Folder name', f.name) || '').trim().slice(0, 60);
        if (name) { f.name = name; await L.save(); L.redraw(); }
      });
      const del = el('button', { type: 'button', class: 'link-btn danger' }, 'Delete folder');
      del.addEventListener('click', async () => {
        const files = L.filesIn(id), subs = L.subfolders(id), up = L.parentOf(f);
        const what = [files.length && `${files.length} file${files.length > 1 ? 's' : ''}`, subs.length && `${subs.length} folder${subs.length > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
        if (what && !confirm(`Delete the folder "${f.name}"? Its ${what} move to ${up ? `"${L.folderById(up).name}"` : '"Not in a folder"'}. No files are deleted.`)) return;
        for (const i of files) i.folder = up;
        for (const s of subs) s.parent = up;
        L.folders = L.folders.filter(x => x !== f);
        closed.delete(id); saveClosed();
        await L.save(); L.redraw();
      });
      head.append(sub, ren, del);
      head.addEventListener('dragstart', e => { e.stopPropagation(); e.dataTransfer.setData(FOLDER_TYPE, L.key + '#' + id); e.dataTransfer.effectAllowed = 'move'; sec.classList.add('dragging'); });
      head.addEventListener('dragend', () => sec.classList.remove('dragging'));
      sec.append(head);
    }
    if (!shut) {
      const files = L.filesIn(id, filter), subs = L.subfolders(id).filter(s => !o.filter || L.countAll(s.id, filter) > 0);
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
    li.addEventListener('dragstart', e => { draggingRes = { L, it }; e.dataTransfer.setData(RES_TYPE, L.key + '#' + it.id); e.dataTransfer.effectAllowed = 'move'; li.classList.add('dragging'); });
    li.addEventListener('dragend', () => { draggingRes = null; li.classList.remove('dragging'); });
    // Another file of the same library dropped on this one stacks onto it.
    const other = e => draggingRes && draggingRes.L === L && draggingRes.it !== it && [...e.dataTransfer.types].includes(RES_TYPE);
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
      stackOnto(L, it, draggingRes.it);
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
    const tagBtn = el('button', { type: 'button', class: 'link-btn' }, 'Tags');
    tagBtn.title = 'Add or remove tags';
    tagBtn.addEventListener('click', () => openPreview(L, it));
    const ren = el('button', { type: 'button', class: 'link-btn' }, 'Rename');
    ren.title = 'Change the name shown here (the file itself keeps its name)';
    ren.addEventListener('click', () => renameItem(L, it));
    const move = el('select', { 'aria-label': `Folder for ${it.name}`, class: 'res-move' });
    move.append(el('option', { value: '' }, 'Not in a folder'), ...L.folderList().map(({ f, depth }) => el('option', { value: f.id }, '  '.repeat(depth) + f.name)));
    move.value = L.folderOf(it) || '';
    move.addEventListener('change', async () => { it.folder = move.value || null; await L.save(); L.redraw(); });
    const x = el('button', { type: 'button', class: 'x small-x', 'aria-label': `Remove "${it.name}"`, title: L === R ? 'Remove from resources' : 'Delete this file' }, '×');
    x.addEventListener('click', async () => {
      const n = partsOf(it).length;
      if (L === R) {
        if (!confirm(`Remove "${it.name}"${n > 1 ? ` (a stack of ${n} files)` : ''} from your resources?${partsOf(it).some(p => p.from) ? ' Files from a classroom stay in that classroom, if it is still there.' : ''}`)) return;
      } else if (!confirm(`Delete "${it.name}"${n > 1 ? ` (a stack of ${n} files)` : ''} from this classroom's folder for good? Anything already on a board stays there.${resOfItem(L, it) ? ' Your copy in resources stays too.' : ''}`)) return;
      await dropItem(L, it);
      await L.save(); L.redraw();
    });
    li.append(el('span', { class: 'drag', 'aria-hidden': 'true' }, '⠿'), th, main);
    acts.append(el('span', { class: 'muted file-size' }, placeOf(L, it)));
    if (L !== R) {
      // Keep a copy with your resources (a stack as one stacked resource).
      const lab = el('label', { class: 'res-check', title: 'Keep a copy with your resources' });
      const box = el('input', { type: 'checkbox' });
      box.checked = !!resOfItem(L, it);
      box.addEventListener('change', async () => {
        box.disabled = true;
        try { await setItemResource(L, it, box.checked); } catch { box.checked = !box.checked; toast('Could not copy that file.', 4000); }
        box.disabled = false;
      });
      lab.append(box, ' Resource');
      acts.append(lab);
    }
    acts.append(tagBtn, ren);
    if (isStack(it)) {
      const un = el('button', { type: 'button', class: 'link-btn' }, 'Unstack');
      un.title = 'Split this stack back into separate files';
      un.addEventListener('click', () => unstack(L, it));
      acts.append(un);
    }
    acts.append(move);
    li.append(x);
    return li;
  }
  async function newFolder(L, parent = null) {
    const n = (prompt(parent ? `Name the new folder inside "${L.folderById(parent).name}"` : 'Name the new folder', '') || '').trim().slice(0, 60);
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
  function addFiles(L, files, folder = null, canvas = null) {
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
  function chooseFiles(then) {
    const inp = el('input', { type: 'file', multiple: '', accept: 'image/*,.heic,.heif,application/pdf,.pdf' });
    inp.addEventListener('change', () => { if (inp.files.length) then(inp.files); });
    inp.click();
  }
  // While files are dragged over the dashboard: on Home, a classroom or a canvas, a hint where they'll go;
  // elsewhere, the browser mustn't open them.
  function dropTarget() {
    if (!$('#home').hidden) return { L: R, text: 'Drop pictures or PDFs to add them to your resources.' };
    if (current && !$('#class-view').hidden) return { L: classLibs.get(current.code), text: `Drop pictures or PDFs to add them to ${nameOf(current)}.` };
    if (current && shownCanvas && !$('#canvas-view').hidden) return { L: classLibs.get(current.code), canvas: shownCanvas.id, text: `Drop pictures or PDFs to add them to this canvas.` };
    return null;
  }
  function wireFileDrop() {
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
  function renderResources() {
    mountLib(R, { box: $('#res-folders'), q: $('#res-q'), none: $('#res-none'), pool: 'home-res' });
  }
  // A classroom's page: all its files. A canvas's page: just that canvas's, in the same folders.
  async function renderClassFiles() {
    const c = current, L = await classLib(c, true);
    if (current !== c) return;
    mountLib(L, { box: $('#cv-files'), q: $('#cv-files-q'), none: $('#cv-no-files'), pool: 'class-files' });
  }
  async function renderCanvasFiles(id) {
    const c = current, L = await classLib(c, true);
    if (current !== c) return;
    mountLib(L, { box: $('#cz-files'), q: $('#cz-files-q'), none: $('#cz-no-files'), pool: 'canvas-files', canvas: id,
      filter: it => partsOf(it).some(p => (p.canvas || '') === id) });
  }

  // Home: the boards worked on last, from every classroom.
  let recentRun = 0;
  let recentSeen = null;
  async function renderRecent() {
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
      const b = el('button', { type: 'button', class: 'canvas-card', title: `Open ${z.name}` });
      const th = el('span', { class: 'cc-thumb', 'data-code': c.code, 'data-id': z.id });
      b.append(th, el('span', { class: 'cc-name' }, nameOf(c)), el('span', { class: 'cc-meta' }, `${z.name} · ${whenText(z.updated || Date.now())}`));
      b.addEventListener('click', () => openCanvas(c.code, z.id));
      const li = el('li');
      li.append(b);
      ul.append(li);
      recentSeen.observe(th);
    }
    $('#recent').hidden = !all.length;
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
  function urlPool(name) {
    for (const u of pools.get(name) || []) URL.revokeObjectURL(u);
    const list = [];
    pools.set(name, list);
    return u => { if (u) list.push(u); return u; };
  }

  // From the list of classrooms: straight back to the last canvas (or a new one), and the student link.
  async function continueClass(code) {
    const c = classrooms.get(code);
    const list = await listCanvases(code);
    const last = list.find(z => z.id === c.lastCanvas) || list[0];
    openCanvas(code, last ? last.id : await newCanvas(code));
  }
  async function copyLink(code) {
    const link = B.studentLink(code);
    try { await navigator.clipboard.writeText(link); toast(`Copied the link for ${nameOf(classrooms.get(code))}.`); } catch { prompt('Copy the student link:', link); }
  }

  // ---------- classrooms made before this dashboard (kept in this browser) ----------
  function legacyCodes() {
    let codes = [];
    try { codes = JSON.parse(localStorage.getItem('rtn-class-hosted') || '[]'); } catch { /* none */ }
    const ignored = new Set(ignoredOld());
    return (Array.isArray(codes) ? codes : []).map(B.cleanCode).filter(code => code && !classrooms.has(code) && !ignored.has(code));
  }
  function ignoredOld() { try { return JSON.parse(localStorage.getItem('rtn-teach-import-ignored') || '[]'); } catch { return []; } }
  function ignoreOld() {
    localStorage.setItem('rtn-teach-import-ignored', JSON.stringify([...new Set([...ignoredOld(), ...legacyCodes()])]));
    checkImport();
    toast('Hidden. They stay in this browser.');
  }
  async function deleteOld() {
    const codes = legacyCodes();
    if (!confirm(`Delete ${codes.length === 1 ? 'the old classroom' : `the ${codes.length} old classrooms`} saved only in this browser (${codes.join(', ')})? Their boards and pictures are removed for good. Your classroom folder isn't touched.`)) return;
    let hosted = [];
    try { hosted = JSON.parse(localStorage.getItem('rtn-class-hosted') || '[]'); } catch { /* none */ }
    localStorage.setItem('rtn-class-hosted', JSON.stringify((Array.isArray(hosted) ? hosted : []).filter(c => !codes.includes(B.cleanCode(c)))));
    for (const code of codes) localStorage.removeItem('rtn-class-board-' + code);
    await new Promise(res => {
      const r = indexedDB.open('rtn-classroom', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onerror = () => res();
      r.onsuccess = () => {
        try {
          const t = r.result.transaction('kv', 'readwrite');
          for (const code of codes) t.objectStore('kv').delete('rtn-class-img-' + code);
          t.oncomplete = t.onerror = () => { r.result.close(); res(); };
        } catch { res(); }
      };
    });
    checkImport();
    toast('Deleted from this browser.');
  }
  function checkImport() {
    const codes = legacyCodes();
    $('#import-bar').hidden = !codes.length;
    if (codes.length) $('#import-text').textContent = `Found ${codes.length} classroom${codes.length > 1 ? 's' : ''} from before, saved only in this browser. Copy ${codes.length > 1 ? 'them' : 'it'} into your folder?`;
  }
  function oldImages(code) {
    return new Promise(res => {
      const r = indexedDB.open('rtn-classroom', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onerror = () => res([]);
      r.onsuccess = () => {
        try {
          const q = r.result.transaction('kv').objectStore('kv').get('rtn-class-img-' + code);
          q.onsuccess = () => { r.result.close(); res(q.result || []); };
          q.onerror = () => { r.result.close(); res([]); };
        } catch { res([]); }
      };
    });
  }
  async function importOld() {
    const codes = legacyCodes();
    const bar = $('#import-bar'), btns = [...bar.querySelectorAll('button')];
    // While it copies: a spinner and how far along it is, and the bar's buttons wait.
    const spin = el('span', { class: 'spinner small-spinner', 'aria-hidden': 'true' });
    bar.prepend(spin);
    bar.setAttribute('aria-busy', 'true');
    for (const b of btns) b.disabled = true;
    let done = 0;
    try {
      for (const code of codes) {
        $('#import-text').textContent = `Copying classroom ${done + 1} of ${codes.length} into your folder…`;
        let board = null;
        try { board = JSON.parse(localStorage.getItem('rtn-class-board-' + code) || 'null'); } catch { /* unreadable */ }
        const c = normClass({ code, name: '', created: Date.now(), students: (board && board.students) || [] });
        await saveClass(c);
        if (board) {
          const id = await newCanvas(code);
          const d = await canvasDir(code, id);
          const info = await readJson(d, 'info.json');
          info.name = 'From before';
          const st = { ...board, images: (await oldImages(code)).filter(im => im && (im.srcs || im.src)).map(im => ({ ...im, srcs: im.srcs || [im.src] })) };
          st.page = st.page || { cur: 0, count: 1, paper: [] };
          await saveBoard(c, d, info, st, null, new Set());
        }
        classrooms.set(code, c);            // only once it's all in the folder, so a retry picks up where this stopped
        done++;
      }
      toast(`Copied ${done} classroom${done === 1 ? '' : 's'} into your folder. Open one and give it a name.`, 5000);
    } catch {
      toast(`Copied ${done} of ${codes.length}, then something went wrong. Press Import them to try the rest again.`, 7000);
    } finally {
      spin.remove();
      bar.removeAttribute('aria-busy');
      for (const b of btns) b.disabled = false;
      renderList();
      refreshTodos();
      renderRecent();
      checkImport();
    }
  }

  // ---------- small things ----------
  function setUrl(p) {
    const u = new URL(location.href);
    u.search = '';
    for (const [k, v] of Object.entries(p)) u.searchParams.set(k, v);
    history.replaceState(null, '', u.pathname + u.search.replace(/=(&|$)/g, '$1'));
  }

  // ---------- wiring ----------
  $('#new-class').addEventListener('click', newClassroom);
  $('#home-btn').addEventListener('click', showHome);
  $('#set-open').addEventListener('click', showSettings);
  buildCanvasSettings();
  buildPaint();
  // Light, dark, or whatever the computer is set to. Kept in this browser; the head of the page puts it on before drawing.
  const darkQ = matchMedia('(prefers-color-scheme: dark)');
  const themePick = () => { try { return localStorage.getItem('rtn-theme') || 'auto'; } catch { return 'auto'; } };
  function applyTheme() {
    const t = themePick(), dark = t === 'dark' || (t === 'auto' && darkQ.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    for (const b of $$('[data-theme-pick]')) b.setAttribute('aria-pressed', String(b.dataset.themePick === t));
    dispatchEvent(new Event('rtn-theme'));       // the board redraws its paper
  }
  for (const b of $$('[data-theme-pick]')) b.addEventListener('click', () => { localStorage.setItem('rtn-theme', b.dataset.themePick); applyTheme(); });
  darkQ.addEventListener('change', applyTheme);
  applyTheme();
  // The graphs' ranges.
  $('#sk-range').addEventListener('change', e => {
    skRange.pick = e.target.value;
    if (skRange.pick === 'custom' && !skRange.from && !skRange.to) { const d = new Date(); skRange.to = isoOf(d); d.setMonth(d.getMonth() - 1); skRange.from = isoOf(d); }
    saveRange();
  });
  $('#sk-from').addEventListener('change', e => { skRange.from = e.target.value; saveRange(); });
  $('#sk-to').addEventListener('change', e => { skRange.to = e.target.value; saveRange(); });
  for (const [sel, key] of [['#cz-from', 'from'], ['#cz-to', 'to']]) $(sel).addEventListener('input', e => {
    if (!shownCanvas || e.target.value === '') return;
    czRange[key] = +e.target.value;
    renderCanvasSkills(shownCanvas.id);
  });
  $('#cz-range-all').addEventListener('click', () => { if (!shownCanvas) return; czRange = { id: shownCanvas.id, from: 0, to: 0 }; renderCanvasSkills(shownCanvas.id); });
  $('#set-back').addEventListener('click', showHome);
  $('#home-done').addEventListener('change', renderHome);
  $('#home-add').addEventListener('submit', e => {
    e.preventDefault();
    const v = $('#home-add-class').value, t = $('#home-add-text').value.trim(), c = v === 'main' ? MAIN : classrooms.get(v);
    if (!t || !c) return;
    $('#home-add-text').value = '';
    addTodo(c, t);
  });
  sortable($('#home-actions'));
  sortable($('#cv-actions'));
  $('#search').addEventListener('input', renderList);
  $('#show-archived').addEventListener('change', renderList);
  $('#store-change').addEventListener('click', () => {
    if (confirm('Use a different folder? Your classrooms stay in the current folder: copy its "Classroom Data" folder into the new one if you want them there too.')) pickFolder();
  });
  $('#import-btn').addEventListener('click', importOld);
  $('#import-ignore').addEventListener('click', ignoreOld);
  $('#import-delete').addEventListener('click', deleteOld);
  $('#res-new-folder').addEventListener('click', () => newFolder(R, null));
  $('#res-add').addEventListener('click', () => chooseFiles(f => addFiles(R, f)));
  $('#res-q').addEventListener('input', () => renderResources());
  $('#tg-box').addEventListener('toggle', renderTagManager);
  { let tq; $('#tg-q').addEventListener('input', () => { clearTimeout(tq); tq = setTimeout(renderTagManager, 150); }); }
  $('#tg-add').addEventListener('submit', e => {
    e.preventDefault();
    const t = cleanTag($('#tg-add-text').value);
    if (!t) return;
    $('#tg-add-text').value = '';
    if (allTags().some(o => tagKey(o.tag) === tagKey(t))) { toast(`"${t}" is already a tag.`, 3000); return; }
    bankTag(t);
    toast(`Added "${t}" to your tags.`, 2500);
    renderTagManager();
  });
  $('#ideas-export').addEventListener('click', exportIdeas);
  $('#set-praise').addEventListener('change', e => setPraise(e.target.checked));
  $('#set-phrase-add').addEventListener('submit', e => {
    e.preventDefault();
    const inp = $('#set-phrase-text'), t = inp.value.replace(/\s+/g, ' ').trim().slice(0, 40);
    inp.value = '';
    if (!t || MAIN.settings.phrases.includes(t)) return;
    MAIN.settings.phrases.push(t);
    saveSoon(MAIN);
    renderSettings();
  });
  $('#set-phrase-reset').addEventListener('click', () => {
    for (const p of PRAISE) if (!MAIN.settings.phrases.includes(p)) MAIN.settings.phrases.push(p);
    saveSoon(MAIN);
    renderSettings();
  });
  $('#set-rm-save').addEventListener('click', makeBridge);
  $('#ideas-clear').addEventListener('click', () => {
    const n = MAIN.ideas.length;
    if (!n || !confirm(`Are you sure? This deletes all ${n} RTNC idea${n > 1 ? 's' : ''} for good. (Export them as text first if you want a copy.)`)) return;
    MAIN.ideas = [];
    saveSoon(MAIN);
    refreshIdeas();
    toast('Cleared your RTNC ideas.', 2200);
  });
  $('#home-idea').addEventListener('submit', e => {
    e.preventDefault();
    const t = $('#home-idea-text').value.trim();
    if (!t) return;
    $('#home-idea-text').value = '';
    addIdea(t);
  });
  $('#cv-files-new').addEventListener('click', async () => newFolder(await classLib(current), null));
  $('#cv-files-add').addEventListener('click', () => { const c = current; chooseFiles(async f => addFiles(await classLib(c), f)); });
  $('#cv-files-q').addEventListener('input', () => renderClassFiles());
  $('#cz-files-new').addEventListener('click', async () => newFolder(await classLib(current), null));
  $('#cz-files-add').addEventListener('click', () => { const c = current, id = shownCanvas.id; chooseFiles(async f => addFiles(await classLib(c), f, null, id)); });
  $('#cz-files-q').addEventListener('input', () => renderCanvasFiles(shownCanvas.id));
  $('#sk-dlg-close').addEventListener('click', () => $('#sk-dlg').close());
  $('#sk-dlg').addEventListener('close', () => {
    $('#sk-dlg-body').replaceChildren();
    if (!dirtySk || !current) return;
    dirtySk = false;
    if (!$('#class-view').hidden) renderSkills();
    if (!$('#canvas-view').hidden && shownCanvas) renderCanvasSkills(shownCanvas.id);
  });
  $('#big-pic').addEventListener('click', () => $('#big-pic').close());
  for (const d of [$('#sk-dlg')]) d.addEventListener('click', e => { if (e.target === d) d.close(); });
  tabbable($('#cv-notes'));
  wirePreview();
  wireFileDrop();
  $('#cv-name').addEventListener('input', e => { current.name = e.target.value.trim(); saveSoon(); });
  $('#cv-notes').addEventListener('input', e => { current.notes = e.target.value; saveSoon(); });
  $('#cv-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('#cv-link').value); } catch { $('#cv-link').select(); document.execCommand('copy'); }
    toast('Student link copied.');
  });
  $('#cv-link').addEventListener('focus', e => e.target.select());
  $('#cv-add').addEventListener('submit', e => {
    e.preventDefault();
    const t = $('#cv-add-text').value.trim();
    if (!t) return;
    $('#cv-add-text').value = '';
    addTodo(current, t);
  });
  $('#cv-new').addEventListener('click', async () => { const id = await newCanvas(current.code); openCanvas(current.code, id); });
  $('#cv-archive').addEventListener('click', async () => {
    current.archived = !current.archived;
    await saveClass(current, false);
    toast(current.archived ? 'Archived. Tick "Show archived" to see it again.' : 'Back from the archive.');
    if (current.archived && !$('#show-archived').checked) {
      showHome();
    } else await showClassroom(current.code);
    renderList();
  });
  $('#cv-delete').addEventListener('click', async () => {
    const c = current;
    if (!confirm(`Delete "${nameOf(c)}" from your folder for good? Its notes, to-dos, canvases, pictures and PDFs are all removed, and its student link stops working. This cannot be undone.`)) return;
    await removeDir(await dirPath('classrooms'), c.code);
    classrooms.delete(c.code);
    classLibs.delete(c.code);
    skillSets.delete(c.code);
    current = null;
    showHome();
    toast('Deleted.');
  });
  $('#cz-back').addEventListener('click', () => showClassroom(current.code));
  let canvasNameT;
  $('#cz-name').addEventListener('change', async e => {
    const z = shownCanvas;
    z.info.name = e.target.value.trim() || z.id;
    if (classLibs.has(current.code)) classLibs.get(current.code).names.set(z.id, z.info.name);
    clearTimeout(canvasNameT);
    await writeJson(await canvasDir(current.code, z.id), 'info.json', z.info);
    toast('Renamed.', 1500);
  });
  $('#cz-delete').addEventListener('click', async () => {
    const z = shownCanvas;
    if (!confirm(`Delete the canvas "${z.info.name}" for good? Its pages, pictures and PDFs are removed. This cannot be undone.`)) return;
    await removeDir(await dirPath('classrooms', current.code, 'canvases'), z.id);
    if (current.lastCanvas === z.id) { current.lastCanvas = null; await saveClass(current, false); }
    await showClassroom(current.code);
    toast('Canvas deleted.');
  });

  start().catch(() => askForFolder());
})();

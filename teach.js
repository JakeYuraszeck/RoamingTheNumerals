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
    await loadOrder();
    await loadRes();
    checkImport();
    // Reopening after a reload: go straight back to the canvas that was open.
    const c = params.get('c'), cz = params.get('canvas');
    if (c && classrooms.has(c)) {
      await showClassroom(c);
      if (cz && params.has('open')) openCanvas(c, cz);
      else if (cz) showCanvas(cz);
    } else showHome();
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
    };
  }
  async function saveClass(c, touch = true) {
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
    $('#canvas-view').hidden = true;
    $('#class-view').hidden = false;
    $('#cv-name').value = c.name;
    $('#cv-code').textContent = `Room ${c.code}`;
    $('#cv-link').value = B.studentLink(c.code);
    $('#cv-notes').value = c.notes;
    $('#cv-saved').textContent = '';
    $('#cv-archive').textContent = c.archived ? 'Bring back from the archive' : 'Archive this classroom';
    refreshTodos();
    renderList();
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
  const allTodos = () => [...classrooms.values()].flatMap(c => c.actions.map(a => ({ c, a })));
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
    lab.append(box, el('span', {}, a.text));
    li.append(lab);
    if (withClass) {
      const go = el('button', { type: 'button', class: 'todo-class', title: 'Open this classroom' }, nameOf(c));
      go.addEventListener('click', () => showClassroom(c.code));
      li.append(go);
    }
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
    $('#home').hidden = false;
    refreshTodos();
    renderList();
    renderRecent();
    renderResources();
  }
  function renderHome() {
    const showDone = $('#home-done').checked;
    const items = allTodos().filter(t => !t.c.archived && (showDone || !t.a.done));
    renderTodoList($('#home-actions'), items, true);
    const none = $('#home-none');
    none.hidden = items.length > 0;
    none.textContent = classrooms.size ? 'Nothing on your list. Add a to-do below, or in a classroom.' : 'Make a classroom first, then its to-dos show up here.';
    const sel = $('#home-add-class'), was = sel.value;
    sel.replaceChildren(...[...classrooms.values()].filter(c => !c.archived).sort((a, b) => b.updated - a.updated)
      .map(c => el('option', { value: c.code }, nameOf(c))));
    if (was && classrooms.has(was)) sel.value = was;
    $('#home-add').hidden = !sel.options.length;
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
    // Files
    const files = $('#cz-files');
    files.replaceChildren();
    let ud = null;
    try { ud = await dirIn(d, 'uploads', false); } catch { /* none yet */ }
    const rows = ud ? await uploadRows(ud, c.code, id, '', keepUrl, () => showCanvas(id)) : [];
    files.append(...rows);
    $('#cz-no-files').hidden = rows.length > 0;
    $('#cz-open').onclick = () => openCanvas(c.code, id);
  }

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
      startBoard(c, id, d, info, state);
    } finally { loading(false); }
  }
  function startBoard(c, id, d, info, state) {
    setUrl({ c: c.code, canvas: id, open: '' });
    $('#dash').hidden = true;
    document.title = `${nameOf(c)} | Teaching`;
    const written = new Set();          // picture files already in the folder
    let uploading = Promise.resolve();  // one upload at a time, so stacks.json and file names don't clash
    B.host({
      room: c.code,
      title: `${nameOf(c)} · ${info.name}`,
      canvas: `${c.code}/${id}`,
      data: state,
      save: (st, thumbs) => saveBoard(c, d, info, st, thumbs, written),
      upload: (f, stack) => { const p = uploading.then(() => saveUpload(d, f, stack)); uploading = p.catch(() => {}); return p; },
      // A PDF on the board, found again by where it's kept: "up:<name>" beside this canvas, "res:<file>" in resources.
      pdfFile: async ref => {
        if (ref.startsWith('up:')) return (await (await dirIn(d, 'uploads', false)).getFileHandle(ref.slice(3))).getFile();
        if (ref.startsWith('res:')) return partFile(ref.slice(4));
        return null;
      },
      // The pages chosen from a PDF, remembered on its resource so the chooser starts from them next time.
      picked: (ref, pages) => {
        const part = ref.startsWith('res:') ? resPart(ref.slice(4)) : ref.startsWith('up:') ? resPartFrom(c.code, id, ref.slice(3)) : null;
        if (part && part.pick !== pages) { part.set(pages); saveRes(); }
      },
      back: () => { location.href = `${location.pathname}?c=${encodeURIComponent(c.code)}`; },
      // Saved web windows (address, zoom, crop), in folders, for every classroom.
      webLib: { load: () => readJson(data, 'web-windows.json', null), save: lib => writeJson(data, 'web-windows.json', lib) },
    });
    buildPanels(c);
  }

  // ---------- panels on the board ----------
  // Students (the board's own), Notes and Resources all sit on the right, side by side, Students outermost.
  // On a small screen they come up from the bottom, so only one at a time.
  const PANELS = ['panel', 'web-panel', 'notes-panel', 'res-panel'];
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
  function buildPanels(c) {
    boardClass = c;
    // The Students panel opens and closes itself; the others move when it does.
    const stu = $('#panel');
    for (const p of [stu, $('#web-panel')]) if (p) new MutationObserver(layoutPanels).observe(p, { attributes: true, attributeFilter: ['hidden'] });
    $('#panel-btn').addEventListener('click', () => {
      if (narrow() && !stu.hidden) for (const id of ['web-panel', 'notes-panel', 'res-panel']) if ($('#' + id) && !$('#' + id).hidden) closePanel(id);
    });
    addEventListener('resize', layoutPanels);
    buildNotesPanel(c);
    buildResPanel();
    layoutPanels();
  }

  // The classroom's notes and to-dos.
  let boardClass = null;
  function buildNotesPanel(c) {
    sidePanel(c, 'notes-panel', 'Notes', 'Notes and to-dos for this classroom', `
      <textarea id="np-notes" class="notes" placeholder="What you talked about, what clicked, what to come back to…"></textarea>
      <p id="np-saved" class="saved-note" aria-live="polite"></p>
      <h3>To-do</h3>
      <ul id="np-actions" class="actions"></ul>
      <form id="np-add" class="add-action">
        <input id="np-add-text" maxlength="200" placeholder="Add an action item" aria-label="New action item">
        <button type="submit" class="chip">Add</button>
      </form>`);
    const notes = $('#np-notes');
    notes.value = c.notes;
    notes.addEventListener('input', () => { c.notes = notes.value; saveSoon(c); });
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

  // Your resources, folder by folder: drag one onto the board, or click it to add it in view.
  const RES_TYPE = 'application/x-rtn-resource';
  let refreshResPanel = () => {};          // set while a board's Resources panel is open
  function buildResPanel() {
    const { setOpen } = sidePanel(boardClass, 'res-panel', 'Resources', 'Your resources', `
      <p class="muted rp-hint">Drag one onto the board, or click it to add it where you're looking.</p>
      <input id="rp-q" class="search rp-q" type="search" placeholder="Search by name or tag…" autocomplete="off" aria-label="Search your resources">
      <div id="rp-folders" class="rp-folders"></div>
      <p id="rp-none" class="muted" hidden>No resources yet. Add them on your Home page.</p>`);
    $('.sp-class', $('#res-panel')).remove();
    const keep = urlPool('panel');
    $('#rp-none').hidden = res.items.length > 0;
    const items = files => {
      const ul = el('ul', { class: 'rp-items' });
      for (const it of files) {
        const li = el('li');
        const b = el('button', { type: 'button', class: 'rp-item', draggable: 'true', title: `${it.name}: drag onto the board, or click to add it` });
        const th = el('span', { class: 'rp-thumb' });
        thumbInto(th, it, keep);
        b.append(th, el('span', { class: 'rp-name' }, it.name));
        if (isStack(it)) b.title = `${it.name}: a stack of ${partsOf(it).length}, added as one picture you page through`;
        b.addEventListener('dragstart', e => { e.dataTransfer.setData(RES_TYPE, it.id); e.dataTransfer.effectAllowed = 'copy'; });
        b.addEventListener('click', () => { if (narrow()) setOpen(false); resInsert(it); });
        const peek = el('button', { type: 'button', class: 'rp-peek', title: `Preview ${it.name}`, 'aria-label': `Preview ${it.name}` }, 'Preview');
        peek.addEventListener('click', () => openPreview(it));
        li.append(b, peek);
        ul.append(li);
      }
      return ul;
    };
    const tree = id => {
      const frag = document.createDocumentFragment();
      const files = filesIn(id);
      if (files.length) frag.append(items(files));
      for (const f of subfolders(id)) {
        const det = el('details', { class: 'rp-folder' });
        det.open = !closed.has(f.id);
        det.addEventListener('toggle', () => { if (det.open) closed.delete(f.id); else closed.add(f.id); saveClosed(); });
        det.append(el('summary', {}, `${f.name} (${countAll(f.id)})`));
        const inner = tree(f.id);
        if (inner.childNodes.length) det.append(inner); else det.append(el('p', { class: 'muted rp-empty' }, 'Empty'));
        frag.append(det);
      }
      return frag;
    };
    // Typing in the search shows just the matches, in one list; an empty search shows the folders again.
    refreshResPanel = () => {
      if (!$('#rp-q')) return;
      const q = $('#rp-q').value, box = $('#rp-folders');
      $('#rp-q').hidden = !res.items.length;
      if (!q.trim()) { box.replaceChildren(tree(null)); return; }
      const hits = searchRes(q);
      box.replaceChildren(hits.length ? items(hits) : el('p', { class: 'muted rp-empty' }, 'No resources match.'));
    };
    $('#rp-q').addEventListener('input', refreshResPanel);
    refreshResPanel();
    // Caught first (capture), so the board's own file dropping leaves a resource alone.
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
      const it = res.items.find(i => i.id === e.dataTransfer.getData(RES_TYPE));
      if (it) resInsert(it, e.clientX, e.clientY);
    }, true);
  }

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
      if (srcs.length || im.web) images.push({ ...im, srcs, files: undefined });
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

  // ---------- resources ----------
  // Files ticked as a resource are copied into Classroom Data/resources, so they stay even if their canvas goes.
  // resources.json lists them and the folders they're sorted into.
  let res = { folders: [], items: [] };
  async function loadRes() {
    const r = await readJson(data, 'resources.json', null) || {};
    res = { folders: Array.isArray(r.folders) ? r.folders : [], items: Array.isArray(r.items) ? r.items : [] };
  }
  async function saveRes() {
    try { await writeJson(data, 'resources.json', res); } catch { toast('Could not save your resources list.', 5000); }
  }
  const isPdfName = n => /\.pdf$/i.test(n);
  // A resource is one file, or a stack of them (photos and PDFs, shown on a board as one picture you page through).
  // A stack keeps its files in parts, in order; its own file is the first part's.
  // A part may remember the PDF pages last chosen from it (pick, like "1-5, 9"), so the chooser starts from those.
  const partsOf = it => (Array.isArray(it.parts) && it.parts.length ? it.parts : [{ file: it.file, name: it.name, size: it.size, from: it.from || null, pick: it.pick }]);
  // The part holding a resource file, with a way to set its chosen pages (on the part, or on a single file's item).
  function pickSetter(it, p) {
    return { pick: p.pick, set: v => { if (Array.isArray(it.parts) && it.parts.length) p.pick = v; else it.pick = v; } };
  }
  function resPart(file) {
    for (const it of res.items) for (const p of partsOf(it)) if (p.file === file) return pickSetter(it, p);
    return null;
  }
  function resPartFrom(code, canvas, file) {
    const it = resourceOf(code, canvas, file);
    const p = it && partsOf(it).find(x => sameFrom(x.from, code, canvas, file));
    return p ? pickSetter(it, p) : null;
  }
  // What the board needs to add a resource: its files, where they're kept, and the pages chosen before.
  async function resInsert(it, x, y) {
    const parts = partsOf(it);
    const files = await Promise.all(parts.map(p => partFile(p.file)));
    const ok = parts.map((p, i) => i).filter(i => files[i]);
    if (!ok.length) { toast('That file is missing from your resources folder.'); return false; }
    B.insert(ok.map(i => files[i]), x, y, { stack: ok.length > 1, refs: ok.map(i => 'res:' + parts[i].file), picks: ok.map(i => parts[i].pick || null) });
    return true;
  }
  const isStack = it => partsOf(it).length > 1;
  const sameFrom = (f, code, canvas, file) => f && f.code === code && f.canvas === canvas && f.file === file;
  const resourceOf = (code, canvas, file) => res.items.find(i => partsOf(i).some(p => sameFrom(p.from, code, canvas, file)));
  async function partFile(name) {
    try { return await (await (await dirPath('resources')).getFileHandle(name)).getFile(); } catch { return null; }
  }
  const resFile = it => partFile(it.file);
  // Give a resource new parts: one part makes it a plain file again; a stack is named after its first file unless renamed.
  function setParts(it, parts) {
    const first = parts[0];
    if (first.file !== it.file) {
      thumbs.delete(it.id);
      delete it.pages;
      dirPath('resource-previews').then(d => d.removeEntry(it.id + '.webp')).catch(() => {});
    }
    if (parts.length === 1) {
      delete it.parts; delete it.named; delete it.pick;
      Object.assign(it, { file: first.file, name: first.name, size: first.size, from: first.from || null });
      if (first.pick) it.pick = first.pick;
    } else {
      Object.assign(it, { parts, file: first.file, from: null, size: parts.reduce((n, p) => n + (p.size || 0), 0) });
      delete it.pick;
      if (!it.named) it.name = `${first.name} + ${parts.length - 1} more`;
    }
  }
  function forgetResource(it) {
    res.items = res.items.filter(i => i !== it);
    thumbs.delete(it.id);
    dirPath('resource-previews').then(d => d.removeEntry(it.id + '.webp')).catch(() => {});
  }
  // Drop one resource onto another: the second joins the end of the first's stack. No file is copied or deleted.
  async function stackOnto(target, moving) {
    if (!target || !moving || target === moving) return;
    setParts(target, partsOf(target).concat(partsOf(moving)));
    forgetResource(moving);
    await saveRes(); renderResources();
    toast(`Stacked: ${partsOf(target).length} files, paged through in order on a board.`, 3000);
  }
  // A stack back into single files, in the same folder, in the same order.
  async function unstack(it) {
    const parts = partsOf(it);
    if (parts.length < 2) return;
    setParts(it, [parts[0]]);
    const at = res.items.indexOf(it);
    const rest = parts.slice(1).map((p, i) => ({ id: B.randCode(8), file: p.file, name: p.name, size: p.size, folder: it.folder, from: p.from || null, ...(p.pick ? { pick: p.pick } : {}), added: (it.added || Date.now()) + i + 1 }));
    res.items.splice(at + 1, 0, ...rest);
    await saveRes(); renderResources();
  }
  // Folders can sit inside folders: each has a parent (null at the top).
  const folderById = id => (id && res.folders.find(f => f.id === id)) || null;
  const parentOf = f => (folderById(f.parent) ? f.parent : null);
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
  const subfolders = id => res.folders.filter(f => parentOf(f) === id).sort(byName);
  const filesIn = id => res.items.filter(i => (folderById(i.folder) ? i.folder : null) === id).sort((a, b) => (a.added || 0) - (b.added || 0));
  const countAll = id => filesIn(id).length + subfolders(id).reduce((n, f) => n + countAll(f.id), 0);
  // "Algebra › Factoring"
  function folderPath(id) {
    const names = [], seen = new Set();
    for (let f = folderById(id); f && !seen.has(f.id); f = folderById(parentOf(f))) { seen.add(f.id); names.unshift(f.name); }
    return names.join(' › ');
  }
  // Is folder id inside (or the same as) folder outer?
  function within(id, outer) {
    const seen = new Set();
    for (let f = folderById(id); f && !seen.has(f.id); f = folderById(parentOf(f))) { if (f.id === outer) return true; seen.add(f.id); }
    return false;
  }
  // Every folder, top to bottom, each after the folder it's in.
  function folderList() {
    const out = [];
    const walk = (pid, depth) => { for (const f of subfolders(pid)) { out.push({ f, depth }); walk(f.id, depth + 1); } };
    walk(null, 0);
    return out;
  }
  // Folders folded shut, on Home and in the board's panel (remembered in this browser).
  const closed = new Set((() => { try { return JSON.parse(localStorage.getItem('rtn-teach-res-closed') || '[]'); } catch { return []; } })());
  const saveClosed = () => localStorage.setItem('rtn-teach-res-closed', JSON.stringify([...closed]));

  // ---------- previews ----------
  // A picture is its own preview; a PDF's is a picture of its first page, made once and kept in resource-previews.
  const thumbs = new Map();
  function resThumb(it) {
    if (!thumbs.has(it.id)) thumbs.set(it.id, (async () => {
      const f = await resFile(it);
      if (!f || !isPdfName(it.file)) return f;
      const pd = await dirPath('resource-previews');
      try { return await (await pd.getFileHandle(it.id + '.webp')).getFile(); } catch { /* not made yet */ }
      try {
        const { blob, pages } = await B.pdfCover(f, 360);
        await writeFile(pd, it.id + '.webp', blob);
        if (it.pages !== pages) { it.pages = pages; saveRes(); }
        return blob;
      } catch { return null; }
    })());
    return thumbs.get(it.id);
  }
  // As a background, never an <img>: a dragged <img> also carries the picture as a file, and the board would add it twice.
  function thumbInto(box, it, keep) {
    if (isPdfName(it.file)) box.append(el('span', { class: 'file-kind thumb-tag' }, 'PDF'));
    if (isStack(it)) { box.classList.add('stacked'); box.append(el('span', { class: 'stack-count', title: `${partsOf(it).length} files` }, String(partsOf(it).length))); }
    resThumb(it).then(b => { if (b) { box.style.backgroundImage = `url("${keep(URL.createObjectURL(b))}")`; box.classList.add('has-pic'); } });
  }
  // The whole file, large: a picture as it is, a PDF in the browser's own viewer.
  // A stack shows one file at a time, with arrows to page through it.
  // A queue of new resources to label, one after another (after a drop on Home, or ticking Resource).
  let pvQueue = null, pvItem = null, pvDirty = false;
  function tagNew(items) {
    items = items.filter(Boolean);
    if (!items.length) return;
    pvQueue = { list: items, at: 0 };
    openPreview(items[0]);
  }
  async function openPreview(it, at = 0) {
    if (pvQueue && pvQueue.list[pvQueue.at] !== it) pvQueue = null;
    const parts = partsOf(it), n = parts.length;
    at = Math.max(0, Math.min(n - 1, at));
    const part = parts[at];
    const f = await partFile(part.file);
    if (!f) { toast('That file is missing from your resources folder.'); return; }
    const keep = urlPool('preview'), url = keep(URL.createObjectURL(f)), pdf = isPdfName(part.file);
    $('#pv-name').textContent = it.name;
    const where = folderPath(it.folder);
    const kind = pdf ? `PDF${n === 1 && it.pages ? ` · ${it.pages} page${it.pages > 1 ? 's' : ''}` : ''}` : 'Picture';
    $('#pv-meta').textContent = [n > 1 ? `Stack of ${n} · ${part.name}` : kind, sizeText(f.size), where && `in ${where}`].filter(Boolean).join(' · ');
    const nav = $('#pv-nav');
    nav.hidden = n < 2;
    if (n > 1) {
      $('#pv-page').textContent = `${at + 1} / ${n}`;
      $('#pv-prev').disabled = at === 0;
      $('#pv-next').disabled = at === n - 1;
      $('#pv-prev').onclick = () => openPreview(it, at - 1);
      $('#pv-next').onclick = () => openPreview(it, at + 1);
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
    pvItem = it;
    if (fresh) $('#pv-tag-q').value = '';
    renderTagBar();
    if (!$('#preview').open) $('#preview').showModal();
    if (fresh) $('#pv-tag-q').focus();
  }
  async function renameResource(it) {
    const n = (prompt(isStack(it) ? 'Name this stack' : 'Name this resource (the file itself keeps its name)', it.name) || '').trim().slice(0, 80);
    if (!n || n === it.name) return false;
    it.name = n; it.named = true;
    await saveRes(); renderResources();
    return true;
  }

  // ---------- tags ----------
  // Short labels for what a resource practises (tags.js has the list, by area). Typing a new one makes your own tag.
  const TAG_GROUPS = Array.isArray(window.RTN_TAGS) ? window.RTN_TAGS : [];
  const tagKey = t => String(t).replace(/\s+/g, ' ').trim().toLowerCase();
  const cleanTag = t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const tagsOf = it => (Array.isArray(it.tags) ? it.tags : []);
  const hasTag = (it, t) => tagsOf(it).some(x => tagKey(x) === tagKey(t));
  // Every tag there is: your own (on a resource, not in the list) first, then the list's.
  function allTags() {
    const seen = new Set(), list = [], mine = [];
    for (const g of TAG_GROUPS) for (const t of g.tags || []) {
      const k = tagKey(t);
      if (!seen.has(k)) { seen.add(k); list.push({ tag: t, group: g.group }); }
    }
    for (const it of res.items) for (const t of tagsOf(it)) {
      const k = tagKey(t);
      if (!seen.has(k)) { seen.add(k); mine.push({ tag: t, group: 'Your tags' }); }
    }
    mine.sort((a, b) => a.tag.localeCompare(b.tag));
    return mine.concat(list);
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
    if (!tag) return;
    const rest = tagsOf(it).filter(x => tagKey(x) !== tagKey(tag));
    it.tags = on ? rest.concat(tag) : rest;
    if (!it.tags.length) delete it.tags;
    pvDirty = true;
    await saveRes();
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
    b.title = on ? 'Already on this resource: click to take it off' : 'Add this tag';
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
      openPreview(pvQueue.list[pvQueue.at]);
    });
    $('#pv-rename').addEventListener('click', async () => {
      if (pvItem && await renameResource(pvItem)) $('#pv-name').textContent = pvItem.name;
    });
  }
  // A resource matches a search when every word is in its name, one of its tags, or its folder's name.
  function resMatches(it, q) {
    const words = tagKey(q).split(' ').filter(Boolean);
    const hay = [it.name, ...partsOf(it).map(p => p.name), ...tagsOf(it), folderPath(folderById(it.folder) ? it.folder : null)].join(' | ').toLowerCase();
    return words.every(w => hay.includes(w));
  }
  // Best first: a tag that is exactly what was typed, then a tag starting with it, then the rest; newest first within each.
  function searchRes(q) {
    const k = tagKey(q);
    const rank = it => (tagsOf(it).some(t => tagKey(t) === k) ? 0 : tagsOf(it).some(t => tagKey(t).startsWith(k)) ? 1 : 2);
    return res.items.filter(it => resMatches(it, q)).sort((a, b) => rank(a) - rank(b) || (b.added || 0) - (a.added || 0));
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
      pvQueue = null; pvItem = null;
      if (pvDirty) { pvDirty = false; renderResources(); refreshResPanel(); }
    });
    wireTags();
  }
  // Out of your resources for good: the copies (every file of a stack) and the preview.
  async function dropResource(it) {
    forgetResource(it);
    const d = await dirPath('resources');
    for (const p of partsOf(it)) await d.removeEntry(p.file).catch(() => {});
  }
  // A canvas's upload copied into resources, as a part.
  async function copyUpload(code, canvas, file) {
    const src = await (await (await dirIn(await canvasDir(code, canvas), 'uploads', false)).getFileHandle(file)).getFile();
    const d = await dirPath('resources');
    const name = await freeName(d, file);
    await writeFile(d, name, src);
    return { file: name, name: file, size: src.size, from: { code, canvas, file } };
  }
  // One upload out of resources: the whole resource if it's alone, otherwise just its part of the stack.
  async function unresource(code, canvas, file) {
    const it = resourceOf(code, canvas, file);
    if (!it) return;
    const parts = partsOf(it), p = parts.find(x => sameFrom(x.from, code, canvas, file)), rest = parts.filter(x => x !== p);
    if (!rest.length) { await dropResource(it); return; }
    setParts(it, rest);
    await (await dirPath('resources')).removeEntry(p.file).catch(() => {});
  }
  async function setResource(code, canvas, file, on) {
    const had = resourceOf(code, canvas, file);
    if (on && !had) {
      const part = await copyUpload(code, canvas, file);
      const it = { id: B.randCode(8), ...part, folder: null, added: Date.now() };
      res.items.push(it);
      await saveRes();
      toast(`"${file}" is now a resource. Give it some tags.`, 2500);
      tagNew([it]);
      return;
    } else if (!on && had) await unresource(code, canvas, file);
    await saveRes();
  }
  // A canvas's stack as one stacked resource (any of its files already resources on their own are moved into it).
  async function setStackResource(code, canvas, files, on) {
    for (const f of files) await unresource(code, canvas, f);
    if (on) {
      const parts = [];
      for (const f of files) parts.push(await copyUpload(code, canvas, f));
      const it = { id: B.randCode(8), folder: null, added: Date.now() };
      setParts(it, parts);
      res.items.push(it);
      await saveRes();
      toast(`The stack of ${parts.length} is now a resource. Give it some tags.`, 2500);
      tagNew([it]);
      return;
    }
    await saveRes();
  }

  // On a classroom's page and a canvas's page: a file, with a box to make it a resource.
  function fileRow(file, name, url, from, canvasName) {
    const li = el('li', { class: 'file-row' });
    const open = el('a', { href: url, target: '_blank', rel: 'noopener' }, name);
    const lab = el('label', { class: 'res-check', title: 'Keep a copy with your resources' });
    const box = el('input', { type: 'checkbox' });
    box.checked = !!resourceOf(from.code, from.canvas, name);
    box.addEventListener('change', async () => {
      box.disabled = true;
      try { await setResource(from.code, from.canvas, name, box.checked); } catch { box.checked = !box.checked; toast('Could not copy that file.', 4000); }
      box.disabled = false;
    });
    lab.append(box, ' Resource');
    const where = el('span', { class: 'muted file-size' }, (canvasName ? canvasName + ' · ' : '') + sizeText(file.size));
    const dl = el('a', { href: url, download: name, class: 'chip' }, 'Download');
    li.append(el('span', { class: 'file-kind' }, isPdfName(name) ? 'PDF' : 'Picture'), open, where, lab, dl);
    return li;
  }
  // A canvas's uploads as rows: single files, and photos added together as one stack.
  async function uploadRows(ud, code, canvas, canvasName, keep, redraw) {
    const list = (await listDir(ud)).filter(f => f.h.kind === 'file' && f.name !== STACKS).sort((a, b) => a.name.localeCompare(b.name));
    const have = new Map(list.map(f => [f.name, f]));
    const stacks = (await readStacks(ud)).map(x => ({ id: x.id, files: x.files.filter(n => have.has(n)) })).filter(x => x.files.length > 1);
    const inStack = new Map();
    for (const x of stacks) for (const n of x.files) inStack.set(n, x);
    const rows = [], done = new Set();
    for (const f of list) {
      const x = inStack.get(f.name);
      if (x) {
        if (done.has(x)) continue;
        done.add(x);
        const files = await Promise.all(x.files.map(n => have.get(n).h.getFile()));
        rows.push(stackRow(ud, x, files, { code, canvas }, canvasName, keep, redraw));
        continue;
      }
      const file = await f.h.getFile();
      rows.push(fileRow(file, f.name, keep(URL.createObjectURL(file)), { code, canvas }, canvasName));
    }
    return rows;
  }
  // Photos that went onto the board together: one row, one Resource box (one stacked resource), and Break apart.
  function stackRow(ud, x, files, from, canvasName, keep, redraw) {
    const li = el('li', { class: 'file-row stack-row' });
    const th = el('span', { class: 'res-thumb stacked has-pic', 'aria-hidden': 'true' });
    const img = files.find(f => /^image\//.test(f.type));
    if (img) th.style.backgroundImage = `url("${keep(URL.createObjectURL(img))}")`;
    th.append(el('span', { class: 'stack-count' }, String(files.length)));
    const names = el('span', { class: 'stack-names' });
    x.files.forEach((n, i) => { if (i) names.append(', '); names.append(el('a', { href: keep(URL.createObjectURL(files[i])), target: '_blank', rel: 'noopener' }, n)); });
    const lab = el('label', { class: 'res-check', title: 'Keep a copy with your resources, as one stack' });
    const box = el('input', { type: 'checkbox' });
    const it = resourceOf(from.code, from.canvas, x.files[0]);
    box.checked = !!it && x.files.every(n => resourceOf(from.code, from.canvas, n) === it);
    box.addEventListener('change', async () => {
      box.disabled = true;
      try { await setStackResource(from.code, from.canvas, x.files, box.checked); } catch { box.checked = !box.checked; toast('Could not copy those files.', 4000); }
      box.disabled = false;
    });
    lab.append(box, ' Resource');
    const brk = el('button', { type: 'button', class: 'link-btn' }, 'Break apart');
    brk.title = 'List these as separate files (the picture on the board stays as it is)';
    brk.addEventListener('click', async () => {
      const stacks = (await readStacks(ud)).filter(s => s.id !== x.id);
      await writeJson(ud, STACKS, { stacks });
      redraw();
    });
    const size = files.reduce((n, f) => n + f.size, 0);
    li.append(th, el('span', { class: 'file-kind' }, `Stack · ${files.length}`), names,
      el('span', { class: 'muted file-size' }, (canvasName ? canvasName + ' · ' : '') + sizeText(size)), lab, brk);
    return li;
  }
  async function renderClassFiles() {
    const c = current;
    const keep = urlPool('class-files');
    const rows = [];
    for (const z of await listCanvases(c.code)) {
      let ud = null;
      try { ud = await dirIn(await canvasDir(c.code, z.id), 'uploads', false); } catch { continue; }
      rows.push(...await uploadRows(ud, c.code, z.id, z.name, keep, () => { if (current === c) renderClassFiles(); }));
    }
    if (current !== c) return;
    $('#cv-files').replaceChildren(...rows);
    $('#cv-no-files').hidden = rows.length > 0;
  }

  // Home: resources in folders, folders in folders. Drag a file or a folder onto a folder to move it there;
  // drag it onto the space outside every folder to take it out.
  const FOLDER_TYPE = 'application/x-rtn-folder';
  async function renderResources() {
    const keep = urlPool('home-res');
    const box = $('#res-folders'), found = $('#res-found'), q = $('#res-q').value;
    box.replaceChildren();
    found.replaceChildren();
    $('#res-none').hidden = res.items.length > 0 || res.folders.length > 0;
    $('#res-q').hidden = !res.items.length;
    const searching = !!q.trim() && res.items.length > 0;
    found.hidden = !searching;
    box.hidden = searching;
    if (searching) {
      // Searching: the matches in one list, each with the folder it's in.
      const hits = searchRes(q);
      if (!hits.length) found.append(el('p', { class: 'muted' }, 'No resources match. Try fewer letters, or another tag.'));
      else {
        found.append(el('p', { class: 'muted res-where' }, `${hits.length} match${hits.length > 1 ? 'es' : ''}`));
        const ul = el('ul', { class: 'files res-list' });
        for (const it of hits) ul.append(resRow(it, keep, true));
        found.append(ul);
      }
      return;
    }
    if (res.items.length || res.folders.length) box.append(folderSection(null, keep));
  }
  // Search by a tag: put it in the search box.
  function searchTag(t) {
    const q = $('#res-q');
    q.value = t;
    renderResources();
    q.focus();
  }
  function folderSection(id, keep) {
    const f = folderById(id), shut = !!f && closed.has(id);
    const sec = el('section', { class: f ? 'res-folder' + (shut ? ' shut' : '') : 'res-folder res-root' });
    if (f) {
      const head = el('div', { class: 'res-folder-head', draggable: 'true', title: 'Drag to move this folder' });
      const tog = el('button', { type: 'button', class: 'res-toggle', 'aria-expanded': String(!shut), 'aria-label': `${shut ? 'Open' : 'Close'} ${f.name}` }, shut ? '▸' : '▾');
      tog.addEventListener('click', () => { if (shut) closed.delete(id); else closed.add(id); saveClosed(); renderResources(); });
      const n = countAll(id);
      head.append(tog, el('span', { class: 'folder-icon', 'aria-hidden': 'true' }), el('h3', {}, f.name), el('span', { class: 'muted res-count' }, `${n} file${n === 1 ? '' : 's'}`));
      const sub = el('button', { type: 'button', class: 'link-btn' }, '+ Folder');
      sub.title = `New folder inside ${f.name}`;
      sub.addEventListener('click', () => newResFolder(id));
      const ren = el('button', { type: 'button', class: 'link-btn' }, 'Rename');
      ren.addEventListener('click', async () => {
        const name = (prompt('Folder name', f.name) || '').trim().slice(0, 60);
        if (name) { f.name = name; await saveRes(); renderResources(); }
      });
      const del = el('button', { type: 'button', class: 'link-btn danger' }, 'Delete folder');
      del.addEventListener('click', async () => {
        const files = filesIn(id), subs = subfolders(id), up = parentOf(f);
        const what = [files.length && `${files.length} file${files.length > 1 ? 's' : ''}`, subs.length && `${subs.length} folder${subs.length > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
        if (what && !confirm(`Delete the folder "${f.name}"? Its ${what} move to ${up ? `"${folderById(up).name}"` : '"Not in a folder"'}. No files are deleted.`)) return;
        for (const i of files) i.folder = up;
        for (const s of subs) s.parent = up;
        res.folders = res.folders.filter(x => x !== f);
        closed.delete(id); saveClosed();
        await saveRes(); renderResources();
      });
      head.append(sub, ren, del);
      head.addEventListener('dragstart', e => { e.stopPropagation(); e.dataTransfer.setData(FOLDER_TYPE, id); e.dataTransfer.effectAllowed = 'move'; sec.classList.add('dragging'); });
      head.addEventListener('dragend', () => sec.classList.remove('dragging'));
      sec.append(head);
    }
    if (!shut) {
      const files = filesIn(id), subs = subfolders(id);
      if (!f && files.length) sec.append(el('h3', { class: 'res-loose-h' }, 'Not in a folder'));
      const ul = el('ul', { class: 'files res-list' });
      for (const it of files) ul.append(resRow(it, keep));
      if (f && !files.length && !subs.length) ul.append(el('li', { class: 'muted res-drop-hint' }, 'Empty. Drag files or folders here.'));
      if (ul.children.length) sec.append(ul);
      for (const s of subs) sec.append(folderSection(s.id, keep));
      if (!f && !files.length) sec.append(el('p', { class: 'muted res-drop-hint' }, 'Drag a file or folder down here to take it out of its folder.'));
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
      if (t.includes(FOLDER_TYPE)) {
        const moving = folderById(e.dataTransfer.getData(FOLDER_TYPE));
        if (!moving || parentOf(moving) === id) return;
        if (id && within(id, moving.id)) { toast("A folder can't go inside itself."); return; }
        moving.parent = id;
        if (id) closed.delete(id);
      } else if (t.includes(RES_TYPE)) {
        const it = res.items.find(i => i.id === e.dataTransfer.getData(RES_TYPE));
        if (!it || (folderById(it.folder) ? it.folder : null) === id) return;
        it.folder = id;
        if (id) closed.delete(id);
      } else if (e.dataTransfer.files.length) {
        addResourceFiles(e.dataTransfer.files, id);
        return;
      } else return;
      saveClosed();
      await saveRes(); renderResources();
    });
    return sec;
  }
  let draggingRes = null;               // the resource being dragged (its id can't be read until the drop)
  function resRow(it, keep, where = false) {
    const li = el('li', { class: 'file-row res-row' + (isStack(it) ? ' stack-row' : ''), draggable: 'true' });
    li.addEventListener('dragstart', e => { draggingRes = it; e.dataTransfer.setData(RES_TYPE, it.id); e.dataTransfer.effectAllowed = 'move'; li.classList.add('dragging'); });
    li.addEventListener('dragend', () => { draggingRes = null; li.classList.remove('dragging'); });
    // Another resource dropped on this one stacks onto it.
    const other = e => draggingRes && draggingRes !== it && [...e.dataTransfer.types].includes(RES_TYPE);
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
      stackOnto(it, res.items.find(i => i.id === e.dataTransfer.getData(RES_TYPE)));
    });
    const th = el('button', { type: 'button', class: 'res-thumb', title: `Preview ${it.name}`, 'aria-label': `Preview ${it.name}` });
    thumbInto(th, it, keep);
    th.addEventListener('click', () => openPreview(it));
    const name = el('button', { type: 'button', class: 'res-name', title: 'Preview and tag' }, it.name);
    name.addEventListener('click', () => openPreview(it));
    const main = el('div', { class: 'res-main' });
    main.append(name);
    if (where) main.append(el('span', { class: 'muted res-where' }, folderById(it.folder) ? `in ${folderPath(it.folder)}` : 'Not in a folder'));
    if (tagsOf(it).length) {
      const tg = el('div', { class: 'res-tags' });
      for (const t of tagsOf(it)) {
        const b = el('button', { type: 'button', class: 'res-tag', title: `Show everything tagged "${t}"` }, t);
        b.addEventListener('click', () => searchTag(t));
        tg.append(b);
      }
      main.append(tg);
    }
    const tagBtn = el('button', { type: 'button', class: 'link-btn' }, 'Tags');
    tagBtn.title = 'Add or remove tags';
    tagBtn.addEventListener('click', () => openPreview(it));
    const ren = el('button', { type: 'button', class: 'link-btn' }, 'Rename');
    ren.title = 'Change the name shown here (the file itself keeps its name)';
    ren.addEventListener('click', () => renameResource(it));
    const c = it.from && classrooms.get(it.from.code);
    const move = el('select', { 'aria-label': `Folder for ${it.name}`, class: 'res-move' });
    move.append(el('option', { value: '' }, 'Not in a folder'), ...folderList().map(({ f, depth }) => el('option', { value: f.id }, '\u00a0\u00a0'.repeat(depth) + f.name)));
    move.value = folderById(it.folder) ? it.folder : '';
    move.addEventListener('change', async () => { it.folder = move.value || null; await saveRes(); renderResources(); });
    const x = el('button', { type: 'button', class: 'x small-x', 'aria-label': `Remove "${it.name}" from your resources`, title: 'Remove from resources' }, '×');
    x.addEventListener('click', async () => {
      const n = partsOf(it).length;
      if (!confirm(`Remove "${it.name}"${n > 1 ? ` (a stack of ${n} files)` : ''} from your resources?${partsOf(it).some(p => p.from) ? ' Files from a canvas stay on that canvas, if it is still there.' : ''}`)) return;
      await dropResource(it);
      await saveRes(); renderResources();
    });
    const from = isStack(it) ? `Stack of ${partsOf(it).length}` : c ? nameOf(c) : it.from ? '' : 'From your computer';
    li.append(el('span', { class: 'drag', 'aria-hidden': 'true' }, '⠿'), th, main, el('span', { class: 'muted file-size' }, from), tagBtn, ren);
    if (isStack(it)) {
      const un = el('button', { type: 'button', class: 'link-btn' }, 'Unstack');
      un.title = 'Split this stack back into separate files';
      un.addEventListener('click', () => unstack(it));
      li.append(un);
    }
    li.append(move, x);
    return li;
  }
  // Files dropped on the home page from the computer become resources (pictures and PDFs: what a board can show).
  const boardable = f => /^image\/(png|jpeg|gif|webp|bmp|svg\+xml)$/.test(f.type) || f.type === 'application/pdf' || isPdfName(f.name);
  let adding = Promise.resolve();
  function addResourceFiles(files, folder) {
    const raw = [...files];
    if (!raw.some(f => boardable(f) || B.isHeic(f))) { toast('Only pictures and PDFs can be resources.', 4000); return; }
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
        const d = await dirPath('resources');
        for (const f of ok) {
          const name = await freeName(d, f.name || 'picture');
          await writeFile(d, name, f);
          const it = { id: B.randCode(8), file: name, name: f.name || name, size: f.size, folder, from: null, added: Date.now() };
          res.items.push(it);
          fresh.push(it);
          added++;
        }
      } catch { /* reported below */ }
      await saveRes();
      renderResources();
      const where = folder ? ` to "${folderPath(folder)}"` : '';
      toast(added < ok.length ? `Added ${added} of ${ok.length}. Could not save the rest to your folder.`
        : `Added ${added} resource${added > 1 ? 's' : ''}${where}.${skipped ? ` Skipped ${skipped} that ${skipped > 1 ? "aren't" : "isn't a"} picture${skipped > 1 ? 's or PDFs' : ' or PDF'}.` : ''}`, 4500);
      tagNew(fresh);
    });
  }
  // While files are dragged over the dashboard: on Home, a hint where to drop them; elsewhere, the browser mustn't open them.
  function wireFileDrop() {
    let hideT;
    const isFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files') && ![...e.dataTransfer.types].includes(RES_TYPE);
    addEventListener('dragover', e => {
      if ($('#dash').hidden || !isFiles(e)) return;
      e.preventDefault();
      const home = !$('#home').hidden;
      e.dataTransfer.dropEffect = home ? 'copy' : 'none';
      $('#home-drop').hidden = !home;
      clearTimeout(hideT); hideT = setTimeout(() => { $('#home-drop').hidden = true; }, 200);
    });
    addEventListener('drop', e => {
      if ($('#dash').hidden || !isFiles(e)) return;
      e.preventDefault();
      $('#home-drop').hidden = true;
      if (!$('#home').hidden && e.dataTransfer.files.length) addResourceFiles(e.dataTransfer.files, null);
    });
  }

  async function newResFolder(parent = null) {
    const n = (prompt(parent ? `Name the new folder inside "${folderById(parent).name}"` : 'Name the new folder', '') || '').trim().slice(0, 60);
    if (!n) return;
    res.folders.push({ id: B.randCode(8), name: n, parent, created: Date.now() });
    if (parent) { closed.delete(parent); saveClosed(); }
    await saveRes();
    renderResources();
  }

  // Home: the boards worked on last, from every classroom.
  let recentRun = 0;
  async function renderRecent() {
    const run = ++recentRun;
    const all = [];
    for (const c of classrooms.values()) {
      if (c.archived) continue;
      for (const z of await listCanvases(c.code)) all.push({ c, z });
    }
    all.sort((a, b) => (b.z.updated || 0) - (a.z.updated || 0));
    const top = all.slice(0, 6);
    const thumbs = await Promise.all(top.map(({ c, z }) => firstPage(c.code, z.id)));
    if (run !== recentRun) { thumbs.forEach(u => u && URL.revokeObjectURL(u)); return; }
    const keep = urlPool('recent');
    const ul = $('#recent-list');
    ul.replaceChildren();
    top.forEach(({ c, z }, i) => {
      const b = el('button', { type: 'button', class: 'canvas-card', title: `Open ${z.name}` });
      const th = el('span', { class: 'cc-thumb' });
      if (thumbs[i]) th.append(el('img', { alt: '', src: keep(thumbs[i]) }));
      b.append(th, el('span', { class: 'cc-name' }, nameOf(c)), el('span', { class: 'cc-meta' }, `${z.name} · ${whenText(z.updated || Date.now())}`));
      b.addEventListener('click', () => openCanvas(c.code, z.id));
      const li = el('li');
      li.append(b);
      ul.append(li);
    });
    $('#recent').hidden = !top.length;
  }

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
  $('#home-done').addEventListener('change', renderHome);
  $('#home-add').addEventListener('submit', e => {
    e.preventDefault();
    const t = $('#home-add-text').value.trim(), c = classrooms.get($('#home-add-class').value);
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
  $('#res-new-folder').addEventListener('click', () => newResFolder(null));
  $('#res-q').addEventListener('input', () => renderResources());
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
    current = null;
    showHome();
    toast('Deleted.');
  });
  $('#cz-back').addEventListener('click', () => showClassroom(current.code));
  let canvasNameT;
  $('#cz-name').addEventListener('change', async e => {
    const z = shownCanvas;
    z.info.name = e.target.value.trim() || z.id;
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

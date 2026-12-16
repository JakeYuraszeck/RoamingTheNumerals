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
 *     graphs.json                                saved graphs and calculators, in folders, for every whiteboard
 */
(() => {
  'use strict';
  const B = window.RTNBoard;
  if (!B) return;               // classroom.js reloads the page itself when it is out of date

  const $ = (s, root = document) => root.querySelector(s);
  // Questions on the page itself (ask.js), never the browser's own boxes, which freeze the page while they wait.
  const ask = (t, o = {}) => {
    const m = /^(Delete|Remove|Clear|Throw away|Merge|Discard)\b/.exec(t);
    return window.RTNAsk.ask(t, Object.assign(m ? { ok: m[1], danger: m[1] !== 'Merge' } : { ok: 'Yes' }, o));
  };
  const askText = (t, v = '') => window.RTNAsk.text(t, v);
  const $$ = (s, root = document) => [...root.querySelectorAll(s)];
  const el = (tag, attrs = {}, text) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text != null) e.textContent = text;
    return e;
  };
  const elWith = (tag, attrs, ...kids) => { const e = el(tag, attrs); e.append(...kids); return e; };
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
    if (window.RTNLog) RTNLog.add('message', text);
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
    // The first visit: your first name, then where to keep everything.
    if (!root) { if (await kvGet('name').catch(() => null)) askForFolder(); else askName(() => askForFolder()); return; }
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
  // Your first name, for the greeting on Home. Kept in this browser until there's a folder, then in main.json too.
  const cleanName = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  function askName(done) {
    gate("Welcome! What's your first name? It goes in your greeting each day.", null, 'You can change it any time from the round button under the gear.');
    const f = $('#gate-name'), inp = $('#gate-name-in');
    f.hidden = false;
    inp.value = '';
    inp.focus();
    f.onsubmit = async e => {
      e.preventDefault();
      const n = cleanName(inp.value);
      if (!n) return;
      f.hidden = true;
      await kvSet('name', n).catch(() => {});
      done(n);
    };
  }
  const myName = () => cleanName(MAIN.settings && MAIN.settings.name);
  let sayHello = () => {};               // the greeting on Home (set up further down)
  function showName() {
    const n = myName();
    $('#rail-me-i').textContent = n ? n[0].toUpperCase() : '?';
    $('#rail-me').title = n ? `${n}: your name and folder` : 'Your name and folder';
    sayHello();
  }
  async function setName(n) {
    n = cleanName(n);
    if (!n) return;
    MAIN.settings.name = n;
    await kvSet('name', n).catch(() => {});
    saveSoon(MAIN);
    showName();
  }
  function gate(text, btn, fine, link) {
    $('#dash').hidden = true;
    $('#gate').hidden = false;
    $('#gate-name').hidden = true;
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
  async function pickFolder(reload = false) {
    let dir;
    try { dir = await showDirectoryPicker({ id: 'rtn-classroom', mode: 'readwrite', startIn: 'documents' }); } catch { return; }   // cancelled
    // Not inside the website's own folder: whatever is there could end up published.
    const names = [];
    for await (const name of dir.keys()) { names.push(name); if (names.length > 400) break; }
    if (names.includes('.git') || names.includes('classroom.html') || names.includes('CNAME')) {
      if (!await ask(`"${dir.name}" looks like your website's folder. Anything saved there could end up published on the website. Use it anyway?`)) return;
    }
    root = dir;
    await kvSet('root', dir).catch(() => {});
    if (reload) { location.reload(); return; }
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
    // No name yet (a folder chosen before names were asked): ask once.
    if (!myName()) {
      let n = cleanName(await kvGet('name').catch(() => null));
      if (!n) n = await new Promise(res => askName(res));
      MAIN.settings.name = n;
      await saveClass(MAIN).catch(() => {});
      $('#gate').hidden = true;
      $('#dash').hidden = false;
    } else kvSet('name', myName()).catch(() => {});
    showName();
    $('#me-folder').textContent = `${root.name} › ${DATA}`;
    await loadOrder();
    await loadRes();
    checkImport();
    if (!timeOn) { timeOn = true; startTimeKeeping(); }
    // Reopening after a reload: go straight back to the canvas that was open.
    const c = params.get('c'), cz = params.get('canvas');
    if (c && classrooms.has(c)) {
      await showClassroom(c);
      if (cz && params.has('open')) openCanvas(c, cz);
      else if (cz) showCanvas(cz);
    } else if (params.get('lesson') && params.has('open')) openLesson(params.get('lesson'));
    else if (params.has('lesson') || params.has('lessons')) showLessons();
    else if (params.has('insights')) showInsights();
    else if (params.has('settings')) showSettings();
    else if (params.has('classes')) showClassrooms();
    else if (params.has('resources')) showResources();
    else if (params.has('tags')) showTags();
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
      // The math class the student is in, shown in italics under the name.
      sub: String(c.sub || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      // The classroom's own settings (its ⚙). Missing on a classroom from before: filled from main Settings when first needed.
      prefs: c.prefs && typeof c.prefs === 'object' ? tidyPrefs(c.prefs) : null,
      // Each lesson taught (the lesson bar started on a canvas): { start, end, canvas }.
      lessons: Array.isArray(c.lessons) ? c.lessons.filter(l => l && l.start > 0) : [],
      facts: tidyFacts(c.facts),
      traits: Object.fromEntries(['str', 'grow', 'weak'].map(k => [k, c.traits && Array.isArray(c.traits[k]) ? c.traits[k].map(cleanTag).filter(Boolean) : []])),
      // When each of those went in ('str|fractions' -> time), and the skill-check tags you moved to another row.
      traitAt: Object.fromEntries(Object.entries(c.traitAt && typeof c.traitAt === 'object' ? c.traitAt : {}).filter(([, v]) => typeof v === 'number' && v > 0)),
      traitMove: Object.fromEntries(Object.entries(c.traitMove && typeof c.traitMove === 'object' ? c.traitMove : {}).filter(([, v]) => ['str', 'grow', 'weak'].includes(v))),
    };
  }
  // To-dos added on Home that belong to no classroom ("Main"), and RTNC ideas: kept in main.json.
  // The tag bank is kept there too: tags you added ({ add }), and tags from the built-in list you took out ({ hide }).
  const MAIN = { code: 'main', main: true, name: 'Main', actions: [], ideas: [], notes: '', tags: { add: [], hide: [], folders: [], where: {} }, work: [], build: null, settings: {} };
  // Settings (on Home): praise for correct steps, and its phrases.
  const PRAISE = ['Nice!', 'Wow!', 'Great work!', 'Awesome!', 'Well done!', 'Yes!', 'Nailed it!', 'Exactly!', 'Perfect!', 'You got it!', 'Brilliant!', 'Way to go!', 'Smart move!', 'Love it!'];
  // What a new student starts with (as on a student's card in a canvas's Students panel): the laser pointer and their
  // tools locked, unless changed. An older "a pen, every tool free" choice carries over.
  const STU_USUAL = { tool: 'laser', color: '#1d1b2e', size: 1, follow: false, lockTools: true, lockView: false, paused: false };
  function tidyStu(v, old) {
    const o = v && typeof v === 'object' ? v : old === 'pen' ? { tool: 'pen', lockTools: false } : {};
    const tools = B.studentTools.map(t => t[0]), cols = B.colors.map(c => c[0]);
    return { tool: tools.includes(o.tool) ? o.tool : STU_USUAL.tool, color: cols.includes(o.color) ? o.color : cols[0],
      size: [0, 1, 2].includes(o.size) ? o.size : 1,
      follow: !!o.follow, lockTools: 'lockTools' in o ? !!o.lockTools : true, lockView: !!o.lockView, paused: !!o.paused };
  }
  // A classroom's own settings (its ⚙): how its student starts, praise, whether the student sees skill checks, and
  // whether the student may add pictures. Main Settings are only what a new classroom starts with.
  function tidyPrefs(o) {
    o = o && typeof o === 'object' ? o : {};
    return { stu: tidyStu(o.stu), praise: !!o.praise,
      phrases: Array.isArray(o.phrases) ? o.phrases.map(v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40)).filter(Boolean) : PRAISE.slice(),
      showChecks: 'showChecks' in o ? !!o.showChecks : true, stuPics: 'stuPics' in o ? !!o.stuPics : true,
      // Times-table cards: how many of the last practice sessions the heat map is made from.
      factDays: Math.max(1, Math.min(30, Math.round(Number(o.factDays)) || 3)),
      // Its own cutoffs for strengths and weaknesses, or null: the main Settings' (so changing those changes this).
      cut: tidyCut(o.cut, null) };
  }
  // Strengths and weaknesses by percent: a strength at str% correct or more, a weakness at weak% mistakes or more.
  const CUT_USUAL = { str: 70, weak: 40 };
  function tidyCut(v, d) {
    if (!v || typeof v !== 'object') return d;
    const n = (x, u) => Math.max(1, Math.min(100, Math.round(Number(x)) || u));
    return { str: n(v.str, CUT_USUAL.str), weak: n(v.weak, CUT_USUAL.weak) };
  }
  // The cutoffs a classroom uses: its own, else the main Settings'.
  const cutOf = c => (c && c.prefs && c.prefs.cut) || MAIN.settings.cut || CUT_USUAL;
  // Times-table cards, practised in a classroom: { 'YYYY-MM-DD': { '7x8': [right, wrong] } }, the last 90 days kept.
  function tidyFacts(f) {
    if (!f || typeof f !== 'object') return {};
    const out = {};
    for (const day of Object.keys(f).filter(d => /^\d{4}-\d\d-\d\d$/.test(d)).sort().slice(-90)) {
      const o = {};
      for (const [k, v] of Object.entries(f[day] || {})) if (/^(\d|1[0-2])x(\d|1[0-2])$/.test(k) && Array.isArray(v)) o[k] = [Math.max(0, v[0] | 0), Math.max(0, v[1] | 0)];
      out[day] = o;
    }
    return out;
  }
  // The heat map: right and wrong for each fact over the classroom's last few practice sessions (days practised).
  function factStats(c) {
    const f = c.facts || {}, out = {};
    for (const day of Object.keys(f).sort().slice(-classPrefs(c).factDays))
      for (const [k, [r, w]] of Object.entries(f[day])) { const e = out[k] || (out[k] = [0, 0]); e[0] += r; e[1] += w; }
    return out;
  }
  function recordFact(c, a, b, ok) {
    const day = isoDay(), f = c.facts || (c.facts = {}), d = f[day] || (f[day] = {}), k = `${a}x${b}`;
    const e = d[k] || (d[k] = [0, 0]);
    e[ok ? 0 : 1]++;
    saveSoon(c);
  }
  const mainPrefs = () => tidyPrefs({ stu: MAIN.settings.stu, praise: MAIN.settings.praise, phrases: MAIN.settings.phrases });
  function classPrefs(c) {
    if (!c.prefs) { c.prefs = mainPrefs(); saveClass(c, false).catch(() => {}); }
    return c.prefs;
  }
  // What the mouse and the reMarkable pen hold when a canvas opens.
  const START_TOOLS = [['pen', 'Pen'], ['hl', 'Highlighter'], ['eraser', 'Eraser'], ['laser', 'Laser pointer'], ['select', 'Select'], ['win', 'Move windows'], ['hand', 'Move the board']];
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
      lessonMin: Number.isFinite(+o.lessonMin) && +o.lessonMin >= 5 ? Math.min(240, Math.round(+o.lessonMin)) : 50,
      mouseTool: one(o.mouseTool, START_TOOLS.map(t => t[0]), 'pen'), rmTool: one(o.rmTool, START_TOOLS.map(t => t[0]), 'pen'),
      name: cleanName(o.name),
      stu: tidyStu(o.stu, o.stuStart),
      // The sizes a new graph and a new calculator start with (Set default sizes in Graph settings), or none.
      wgSizes: tidyWgSizes(o.wgSizes),
      // Where a skill-check tag goes: strengths and weaknesses by percent (each classroom can have its own).
      cut: tidyCut(o.cut, { ...CUT_USUAL }) };
  };
  function tidyWgSizes(v) {
    const R = { es: [0.6, 3], lw: [0.5, 12], pfs: [1, 40], nfs: [8, 32], efs: [12, 44] }, out = {};
    for (const kind of ['graph', 'calc']) {
      const s = v && typeof v === 'object' && v[kind] && typeof v[kind] === 'object' ? v[kind] : null;
      if (!s) continue;
      const o = {};
      for (const q in R) if (Number.isFinite(+s[q])) o[q] = Math.min(R[q][1], Math.max(R[q][0], +s[q]));
      if (Object.keys(o).length) out[kind] = o;
    }
    return out;
  }
  async function loadMain() {
    const j = await readJson(data, 'main.json', null) || {};
    MAIN.actions = Array.isArray(j.actions) ? j.actions : [];
    MAIN.ideas = Array.isArray(j.ideas) ? j.ideas : [];
    const t = j.tags && typeof j.tags === 'object' ? j.tags : {};
    const tidy = v => String(v || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    MAIN.tags = { add: Array.isArray(t.add) ? t.add.map(tidy).filter(Boolean) : [], hide: Array.isArray(t.hide) ? t.hide.map(v => tidy(v).toLowerCase()).filter(Boolean) : [],
      // Tag folders of your own, and which folder a tag was moved to (tag -> folder name).
      folders: Array.isArray(t.folders) ? [...new Set(t.folders.map(tidy).filter(Boolean))] : [],
      where: t.where && typeof t.where === 'object' ? Object.fromEntries(Object.entries(t.where).map(([k, v]) => [tidy(k).toLowerCase(), tidy(v)]).filter(([k, v]) => k && v)) : {} };
    // Resources › Work station: files being worked on (library key, item id, when put there).
    MAIN.work = Array.isArray(j.work) ? j.work.filter(w => w && typeof w.lib === 'string' && typeof w.id === 'string').map(w => ({ lib: w.lib, id: w.id, at: +w.at || 0 })) : [];
    // Resources › Make a resource: the one being made (its pages and what's on them).
    MAIN.build = j.build && typeof j.build === 'object' && Array.isArray(j.build.pages) && j.build.pages.length
      ? { name: String(j.build.name || 'New resource').slice(0, 80), pages: j.build.pages.map(p => ({ els: Array.isArray(p && p.els) ? p.els.filter(e => e && (e.k === 'q' || e.k === 't')) : [] })) } : null;
    MAIN.settings = tidySettings(j.settings);
    renderSettings();
  }
  // Every tab of this page (Home, or a canvas) hears when another saves main.json, and takes its RTNC ideas and to-dos,
  // so an idea added anywhere shows everywhere, and no tab saves over it with an older list.
  const mainBc = 'BroadcastChannel' in window ? new BroadcastChannel('rtn-teach-main') : null;
  if (mainBc) mainBc.onmessage = e => {
    const j = e.data;
    if (!j || typeof j !== 'object' || !data) return;
    if (saveTimers.has(MAIN.code)) {
      // This tab has its own change waiting to save: keep it, and add the other tab's new ideas and to-dos to it.
      for (const k of ['ideas', 'actions']) {
        const have = new Set(MAIN[k].map(i => i.id));
        for (const i of Array.isArray(j[k]) ? j[k] : []) if (i && !have.has(i.id)) MAIN[k].push(i);
      }
    } else {
      if (Array.isArray(j.ideas)) MAIN.ideas = j.ideas;
      if (Array.isArray(j.actions)) MAIN.actions = j.actions;
      if (j.tags && typeof j.tags === 'object') { MAIN.tags = j.tags; suggestN = -1; }
      if (Array.isArray(j.work)) MAIN.work = j.work;
      if ($('#res-view').hidden) MAIN.build = j.build || null;
      MAIN.settings = tidySettings(j.settings);
      renderSettings();
      showName();
      renderStationsSoon();
    }
    refreshIdeas();
    refreshTodos();
  };
  async function saveClass(c, touch = true) {
    if (c.main) {
      const body = { actions: c.actions, ideas: c.ideas, tags: c.tags, work: c.work, build: c.build, settings: c.settings };
      await writeJson(data, 'main.json', body);
      if (mainBc) try { mainBc.postMessage(body); } catch { /* fine */ }
      return;
    }
    if (touch) c.updated = Date.now();
    await writeJson(await classDir(c.code), 'classroom.json', c);
  }
  async function newClassroom() {
    let code;
    do code = B.randCode(6); while (classrooms.has(code));
    const c = normClass({ code, name: '', created: Date.now(), prefs: mainPrefs() });
    classrooms.set(code, c);
    await saveClass(c);
    renderList();
    await showClassroom(code);
    $('#cv-name').focus();
  }
  const nameOf = c => c.name || `Classroom ${c.code}`;

  // Each classroom's dot in the sidebar: a colour of its own, the same every time (from its room code).
  const DOTS = ['#fa847d', '#04b785', '#f25ea2', '#efab05', '#4963de', '#ae7cfa', '#10c1c9', '#e47c22'];
  function renderList() {
    const q = $('#search').value.trim().toLowerCase(), showArch = $('#show-archived').checked;
    const shown = id => !$('#' + id).hidden;
    // The list of classrooms sits beside the page only in Classrooms: a classroom, one of its canvases, or none yet.
    const inClasses = !!current || shown('class-none');
    $('.dash-body').classList.toggle('no-list', !inClasses);
    $('#rail-class').classList.toggle('on', inClasses);
    $('#rail-home').classList.toggle('on', !current && shown('home'));
    $('#rail-res').classList.toggle('on', shown('res-view'));
    $('#rail-tags').classList.toggle('on', shown('tags-view'));
    $('#rail-lessons').classList.toggle('on', shown('lessons-view'));
    $('#rail-insights').classList.toggle('on', shown('insights-view'));
    $('#set-open').classList.toggle('on', shown('settings-view'));
    const ul = $('#class-list');
    ul.replaceChildren();
    const list = [...classrooms.values()]
      .filter(c => showArch || !c.archived)
      .filter(c => !q || [c.name, c.code, c.sub, c.notes, ...c.actions.map(a => a.text)].join('\n').toLowerCase().includes(q))
      .sort((a, b) => b.updated - a.updated);
    for (const c of list) {
      const li = el('li');
      const b = el('button', { type: 'button', class: 'class-item' + (current && current.code === c.code ? ' on' : '') + (c.archived ? ' archived' : '') });
      const open = c.actions.filter(a => !a.done).length;
      b.style.setProperty('--dot', DOTS[[...c.code].reduce((h, ch) => h * 31 + ch.charCodeAt(0) >>> 0, 7) % DOTS.length]);
      b.append(el('span', { class: 'ci-name' }, nameOf(c)));
      if (c.sub) b.append(el('span', { class: 'ci-sub' }, c.sub));
      b.append(el('span', { class: 'ci-meta' }, `${whenText(c.updated)}${open ? ` · ${open} to-do${open > 1 ? 's' : ''}` : ''}${c.archived ? ' · archived' : ''}`));
      b.addEventListener('click', () => showClassroom(c.code));
      const more = moreMenu([[c.lastCanvas ? 'Continue the last whiteboard' : 'Start a whiteboard', () => continueClass(c.code)], ['Copy the student link', () => copyLink(c.code)]], `More for ${nameOf(c)}`);
      more.classList.add('ci-more');
      li.className = 'class-row' + (current && current.code === c.code ? ' on' : '');
      li.append(b, more);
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
    $('#res-view').hidden = $('#tags-view').hidden = $('#class-none').hidden = $('#lessons-view').hidden = $('#insights-view').hidden = true;
    $('#canvas-view').hidden = true;
    $('#class-view').hidden = false;
    $('#detail').scrollTop = 0;
    $('#cv-name').value = c.name;
    $('#cv-sub').value = c.sub || '';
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
    renderClassRes();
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
    $('#res-view').hidden = $('#tags-view').hidden = $('#class-none').hidden = $('#lessons-view').hidden = $('#insights-view').hidden = true;
    $('#home').hidden = false;
    refreshTodos();
    renderList();
    renderRecent();
    renderUntagged();
  }
  // Resources and Tags: pages of their own, from the rail.
  function showPage(id, url) {
    current = null;
    setUrl(url);
    for (const v of ['home', 'settings-view', 'class-view', 'canvas-view', 'res-view', 'tags-view', 'class-none', 'lessons-view', 'insights-view']) $('#' + v).hidden = v !== id;
    $('#detail').scrollTop = 0;
    renderList();
  }
  function showResources() { showPage('res-view', { resources: '' }); renderStations(); renderMaker(); }
  function showTags() { showPage('tags-view', { tags: '' }); tagsCounted = false; renderTagsPage(); }
  // Classrooms, from the rail: the first classroom in the list (the one used most lately).
  function showClassrooms() {
    const first = [...classrooms.values()].filter(c => !c.archived).sort((a, b) => b.updated - a.updated)[0];
    if (first) showClassroom(first.code);
    else showPage('class-none', { classes: '' });
  }
  // ---------- settings: their own page, from the gear on Home ----------
  function showSettings() {
    current = null;
    setUrl({ settings: '' });
    $('#class-view').hidden = true;
    $('#canvas-view').hidden = true;
    $('#home').hidden = true;
    $('#res-view').hidden = $('#tags-view').hidden = $('#class-none').hidden = $('#lessons-view').hidden = $('#insights-view').hidden = true;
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
    none.textContent = 'Nothing to do.';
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
      const b = canvasLink(c.code, z.id, () => showCanvas(z.id));
      const thumb = el('span', { class: 'cc-thumb' });
      const url = keepUrl(await firstPage(c.code, z.id));
      if (url) { const img = el('img', { alt: '', src: url }); thumb.append(img); }
      b.append(thumb, el('span', { class: 'cc-name' }, z.name),
        el('span', { class: 'cc-meta' }, `${whenText(z.updated)} · ${z.pages || 1} page${(z.pages || 1) > 1 ? 's' : ''}`));
      li.append(b);
      ul.append(li);
    }
  }
  // A canvas card is a link to the open canvas, so a right-click (or Ctrl+click, or the middle button) opens it in a new
  // tab. A plain click does what the card always did.
  function canvasLink(code, id, click) {
    const a = el('a', { class: 'canvas-card', href: `teach.html?c=${encodeURIComponent(code)}&canvas=${encodeURIComponent(id)}&open` });
    a.addEventListener('click', e => { if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); click(); });
    return a;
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
    $('#cz-save-res').onclick = () => canvasToRes(c.code, id);
    await renderCanvasSkills(id);
    await renderCanvasFiles(id);
  }
  // This canvas's skill checks: the same panel as on the classroom's page, for this canvas's problems only, and with
  // them listed in the same order as the Skill check window on its board.
  async function renderCanvasSkills(id) {
    const c = current, S = await skillsOf(c);
    if (current !== c) return;
    const P = skillPanel($('#sk-canvas'), 'canvas');
    P.again = () => renderCanvasSkills(id);
    renderSkillPanel(P, c, S, canvasChecks(S, id), { key: id, name: $('#cz-name').value || 'this whiteboard', ordered: true,
      empty: 'No skill checks on this whiteboard yet. Open the whiteboard and pick the <strong>Skill check</strong> tool.' });
  }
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
    // Entered from a lesson canvas's Classrooms panel: the back button goes back to the lesson.
    const from = String(params.get('from') || '').replace(/[^A-Za-z0-9]/g, ''), lessonBack = from && R.canvases.find(z => z.id === from);
    setUrl({ c: c.code, canvas: id, open: '', ...(lessonBack ? { from } : {}) });
    $('#dash').hidden = true;
    document.title = `${nameOf(c)} | Teaching`;
    const written = new Set();          // picture files already in the folder
    let uploading = Promise.resolve();  // one upload at a time, so stacks.json and file names don't clash
    B.host({
      prefs: { ...MAIN.settings, stu: classPrefs(c).stu },
      // The classroom's ⚙: may the student add pictures (each waits for the teacher to accept it)?
      stuPics: () => classPrefs(c).stuPics,
      // Times-table cards: the heat map, and each card marked right or wrong.
      facts: { stats: () => factStats(c), days: () => classPrefs(c).factDays, record: (a, b, ok) => recordFact(c, a, b, ok) },
      room: c.code,
      title: `${nameOf(c)} · ${info.name}`,
      canvas: `${c.code}/${id}`,
      data: state,
      save: (st, thumbs) => saveBoard(c, d, info, st, thumbs, written),
      // The lesson bar started (or changed, or was cleared): kept with the classroom, to count lessons taught.
      // One cleared within 5 minutes of starting was a slip, and isn't counted.
      lesson: ({ start, end, cleared }) => {
        const L = c.lessons, i = L.findIndex(l => l.start === start);
        if (cleared) { if (i >= 0) { if (cleared - start < 5 * 60000) L.splice(i, 1); else L[i].end = Math.min(L[i].end, cleared); } }
        else if (i >= 0) L[i].end = end;
        else L.push({ start, end, canvas: id });
        saveSoon(c);
      },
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
      ...(lessonBack ? { backLabel: '← Back to the lesson' } : {}),
      back: () => { location.href = lessonBack ? `${location.pathname}?lesson=${encodeURIComponent(from)}&open` : `${location.pathname}?c=${encodeURIComponent(c.code)}`; },
    });
    buildPanels(c, L);
  }

  // ---------- panels on the board ----------
  // Students (the board's own), Notes, Resources, Files and the skill check all sit on the right, side by side, in
  // the order they were opened: the first outermost, each one opened after it to the left of those already open.
  // On a small screen they come up from the bottom, so only one at a time (the newest).
  const PANELS = ['panel', 'notes-panel', 'lib-panel', 'wg-panel', 'skill-panel'];
  const openedAt = new Map();               // panel id -> when it was opened (a count)
  let openCount = 0;
  // Close a panel the way its own button would.
  function closePanel(id) {
    if (id === 'panel') $('#panel-close').click();
    else if ($('#' + id + '-btn')) $('#' + id + '-btn').click();
    else { const x = $('#' + id + ' .panel-head .x'); if (x) x.click(); }
  }
  const narrow = () => innerWidth <= 700;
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
  function layoutPanels() {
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

  // ---------- widgets: drag one onto the board (or tap it to put it in the middle) ----------
  const WG_TYPE = 'application/x-rtn-widget';
  const WG_ICONS = {
    graph: '<svg viewBox="0 0 48 36" aria-hidden="true"><rect x="1" y="1" width="46" height="34" rx="5" fill="#fff" stroke="#cfcbe0"/><path d="M6 18h36M24 5v26" stroke="#3a3850" stroke-width="1.4"/><path d="M8 30C15 30 18 6 24 6s9 24 16 24" fill="none" stroke="#c2185b" stroke-width="2.2" stroke-linecap="round"/><path d="M7 27L41 9" stroke="#313b88" stroke-width="2.2" stroke-linecap="round"/></svg>',
    calc: '<svg viewBox="0 0 48 36" aria-hidden="true"><rect x="1" y="1" width="46" height="34" rx="5" fill="#fff" stroke="#cfcbe0"/><rect x="1" y="1" width="46" height="8" rx="4" fill="#f3f1f9"/><path d="M7 16h15M7 24h11M7 31h13" stroke="#3a3850" stroke-width="1.8" stroke-linecap="round"/><path d="M30 16h11M33 24h8" stroke="#980453" stroke-width="1.8" stroke-linecap="round"/></svg>',
  };
  // Two views: New widgets (drag one onto the board) and Widget settings, the control centre of the graph picked on
  // the board. Its settings come in pages, picked just under the two views: Equations and Graph settings.
  function buildWidgetsPanel(c) {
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
  function mountSavedGraphs(page) {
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

  // The Library on the board: your resources, this classroom's files, and your question bank, one at a time (picked
  // at the top). Clicking anything opens its preview first, with Add to the board and Delete; dragging one onto the
  // board still drops it there. A lesson board has no classroom, so no Files.
  let boardCanvas = null;                  // the canvas open on the board
  function buildLibrary(L) {
    const tabs = [['res', 'Resources'], ...(L ? [['files', 'Files']] : []), ['qb', 'Question bank']];
    const { panel, setOpen } = sidePanel(boardClass, 'lib-panel', 'Library', L ? "Your resources, this classroom's files and your question bank" : 'Your resources and your question bank', `
      <div class="seg lib-tabs" role="group" aria-label="Show">${tabs.map(([k, n]) => `<button type="button" data-tab="${k}">${n}</button>`).join('')}</div>
      ${tabs.map(([k]) => `<div class="lib-sec" data-sec="${k}" hidden></div>`).join('')}`);
    if (!L) $('.sp-class', panel).remove();
    mountLibList($('[data-sec="res"]', panel), R, 'res-panel', 'Resources', 'No resources yet. Add them from Resources, on the left.');
    if (L) mountLibList($('[data-sec="files"]', panel), L, 'files-panel', 'Files', 'No files yet. Drop pictures or PDFs on the board, or add them on the classroom\'s page.',
      '<label class="toggle small-toggle rp-only"><input type="checkbox"> Only this whiteboard</label>');
    mountQBank($('[data-sec="qb"]', panel));
    let tab = localStorage.getItem('rtn-teach-lib-tab') || 'res';
    if (!tabs.some(([k]) => k === tab)) tab = 'res';
    const show = () => {
      for (const b of $$('.lib-tabs button', panel)) b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
      for (const s of $$('.lib-sec', panel)) s.hidden = s.dataset.sec !== tab;
    };
    for (const b of $$('.lib-tabs button', panel)) b.addEventListener('click', () => { tab = b.dataset.tab; localStorage.setItem('rtn-teach-lib-tab', tab); show(); });
    show();
    return { panel, setOpen };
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
    const filter = () => (only && only.checked ? it => partsOf(it).some(p => (p.canvas || '') === boardCanvas) : it => !isClip(it));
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
  // The question bank in the Library: grouped by tag; pick tags to see only the questions with all of them (or any).
  function mountQBank(sec) {
    sec.innerHTML = `<p class="muted rp-hint">Questions cut from your resources, and skill-check problems you kept. Click one to look at it first, or drag it onto the board.</p>
      <div class="qbp-tags" role="group" aria-label="Tags"></div>
      <div class="seg qbp-mode" role="group" aria-label="Show questions with" hidden><button type="button" data-mode="and">All the tags</button><button type="button" data-mode="or">Any of the tags</button></div>
      <div class="qbp-list"></div>
      <p class="muted rp-none" hidden>No questions yet. Open a resource, press Tag questions and mark them out; or keep skill-check problems on the Resources page.</p>`;
    const tagsBox = $('.qbp-tags', sec), modeBox = $('.qbp-mode', sec), list = $('.qbp-list', sec), none = $('.rp-none', sec);
    const chosen = new Set(), shut = new Set();
    let keep = urlPool('qb-panel');
    const row = it => {
      const li = el('li');
      const b = el('button', { type: 'button', class: 'rp-item', draggable: 'true', title: `${it.name}: click to look at it, or drag it onto the board` });
      const th = el('span', { class: 'rp-thumb' });
      thumbInto(th, R, it, keep);
      const txt = el('span', { class: 'rp-name' }, it.name);
      if (tagsOf(it).length) txt.append(el('span', { class: 'qbp-t' }, tagsOf(it).join(' · ')));
      b.append(th, txt);
      b.addEventListener('dragstart', e => { e.dataTransfer.setData(RES_TYPE, R.key + '#' + it.id); e.dataTransfer.effectAllowed = 'copy'; });
      b.addEventListener('click', () => openPreview(R, it));
      li.append(b);
      return li;
    };
    const ul = items => elWith('ul', { class: 'rp-items' }, ...items.map(row));
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
    const draw = () => {
      keep = urlPool('qb-panel');
      const qs = R.items.filter(isClip).sort(byName);
      const count = new Map();
      for (const it of qs) for (const t of tagsOf(it)) { const k = tagKey(t), e = count.get(k) || { t, k, n: 0 }; e.n++; count.set(k, e); }
      for (const k of [...chosen]) if (!count.has(k)) chosen.delete(k);
      none.hidden = qs.length > 0;
      tagsBox.hidden = !count.size;
      const tags = [...count.values()].sort((a, b) => a.t.localeCompare(b.t));
      tagsBox.replaceChildren(...tags.map(e => {
        const b = el('button', { type: 'button', class: 'qbp-tag', 'aria-pressed': String(chosen.has(e.k)) }, e.t);
        b.append(el('span', {}, String(e.n)));
        b.addEventListener('click', () => { if (chosen.has(e.k)) chosen.delete(e.k); else chosen.add(e.k); draw(); });
        return b;
      }));
      modeBox.hidden = chosen.size < 2;
      for (const b of $$('button', modeBox)) b.setAttribute('aria-pressed', String(b.dataset.mode === qbMode));
      if (!qs.length) { list.replaceChildren(); return; }
      if (chosen.size) {
        const hit = qs.filter(it => qbHas(it, [...chosen], qbMode));
        list.replaceChildren(hit.length ? ul(hit) : el('p', { class: 'muted rp-empty' }, qbMode === 'or' ? 'No question has any of those tags.' : 'No question has all of those tags.'));
        return;
      }
      const frag = document.createDocumentFragment();
      const group = (key, title, items) => {
        const det = el('details', { class: 'rp-folder' });
        det.open = !shut.has(key);
        det.addEventListener('toggle', () => { if (det.open) shut.delete(key); else shut.add(key); });
        det.append(el('summary', {}, `${title} (${items.length})`), ul(items));
        frag.append(det);
      };
      for (const e of tags) group(e.k, e.t, qs.filter(it => tagsOf(it).some(t => tagKey(t) === e.k)));
      const bare = qs.filter(it => !tagsOf(it).length);
      if (bare.length) group('', 'No tags yet', bare);
      list.replaceChildren(frag);
    };
    for (const b of $$('button', modeBox)) b.addEventListener('click', () => { qbMode = b.dataset.mode; localStorage.setItem('rtn-teach-qb-mode', qbMode); draw(); renderBank(); });
    R.views.add({ alive: () => document.contains(sec), draw });
    draw();
  }
  // Delete a file or a question for good (from the Library's previews, and a classroom file's Delete). On a board, it
  // comes off this whiteboard too, and it says first if it is there, and if it is on the page showing.
  async function deleteLibItem(L, it) {
    const parts = partsOf(it), refs = [], n = parts.length, q = isClip(it), onBoard = !!boardCanvas && $('#dash').hidden;
    for (const p of parts) {
      refs.push(L.ref(p));
      if (L !== R && (p.canvas || '') === boardCanvas) refs.push('up:' + p.file);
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
    if (q) renderBank();
    toast(`Deleted "${it.name}".`, 2500);
    return true;
  }
  // A file dragged from a panel onto the board. Caught first (capture), so the board's own file dropping leaves it alone.
  function wireBoardDrop() {
    addEventListener('dragover', e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].some(t => t === RES_TYPE || t === WG_TYPE || t === SG_TYPE)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      e.dataTransfer.dropEffect = e.target.closest && e.target.closest('.panel') ? 'none' : 'copy';
    }, true);
    addEventListener('drop', async e => {
      if (!e.dataTransfer || ![...e.dataTransfer.types].some(t => t === RES_TYPE || t === WG_TYPE || t === SG_TYPE)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.target.closest && e.target.closest('.panel')) return;
      if ([...e.dataTransfer.types].includes(WG_TYPE)) { B.addWidget(String(e.dataTransfer.getData(WG_TYPE)), e.clientX, e.clientY); return; }
      if ([...e.dataTransfer.types].includes(SG_TYPE)) { const it = SG.items.find(q => q.id === e.dataTransfer.getData(SG_TYPE)); if (it) B.wgAddSaved(sgOut(it), e.clientX, e.clientY); return; }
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
      // o.chips: chips of the caller's own (it gets this draw, to call after a change it makes).
      if (o.chips) { chips.replaceChildren(...o.chips(draw)); return; }
      chips.replaceChildren(...get().map(t => {
        const ch = el('span', { class: 'tag-chip' + (o.chip ? ' ' + o.chip : '') + (o.chipCls && o.chipCls(t) ? ' ' + o.chipCls(t) : '') }, t);
        // Out of the Tab order, so Tab goes from box to box (Backspace in an empty box removes the last tag).
        const x = el('button', { type: 'button', 'aria-label': `Remove ${t}`, title: 'Remove', tabindex: '-1' }, '×');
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
        // Tab takes the best match (or the one picked with the arrows), then goes on to the next box.
        inp.value = opts[hi >= 0 ? hi : 0].tag;
        add();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        add();
        showSug();
      } else if (e.key === ',') { e.preventDefault(); add(); showSug(); }
      else if (e.key === 'Escape' && !sug.hidden) {
        e.preventDefault(); e.stopPropagation();
        if (hi >= 0) { inp.value = typed; hi = -1; render(); } else hideSug();
      }
      else if (e.key === 'Backspace' && !inp.value && get().length && !o.keepOnBackspace) { set(get().slice(0, -1)); draw(); }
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
  function pickPraise(c) {
    const S = classPrefs(c);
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

  // ---------- a classroom's own settings (its ⚙, on its page and on its whiteboard) ----------
  let gearClass = null;
  function openClassSettings(c) {
    if (!c) return;
    gearClass = c;
    classPrefs(c);
    $('#cg-title').textContent = `Settings for ${nameOf(c)}`;
    renderClassSettings();
    const d = $('#cg-dlg');
    if (!d.open) d.showModal();
  }
  // A change to how the student starts also reaches a student already in the room, if this classroom's board is open.
  function setClassStu(patch) {
    const c = gearClass, P = classPrefs(c);
    P.stu = tidyStu({ ...P.stu, ...patch });
    saveSoon(c);
    if (boardClass === c && B.studentStart) B.studentStart(P.stu, patch);
    renderClassSettings();
  }
  function renderClassSettings() {
    const c = gearClass;
    if (!c) return;
    const P = classPrefs(c), U = P.stu;
    const mark = (box, v) => { for (const b of $$('[data-v]', $(box))) b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); };
    mark('#cg-stu-tool', U.tool); mark('#cg-stu-color', U.color); mark('#cg-stu-size', U.size);
    $('#cg-stu-follow').checked = U.follow; $('#cg-stu-locktools').checked = U.lockTools;
    $('#cg-stu-lockview').checked = U.lockView; $('#cg-stu-paused').checked = U.paused;
    $('#cg-show-checks').checked = P.showChecks;
    $('#cg-praise').checked = P.praise;
    $('#cg-stu-pics').checked = P.stuPics;
    $('#cg-fact-days').value = String(P.factDays);
    const u = cutOf(c), M = MAIN.settings.cut;
    for (const [id, k] of [['#cg-cut-str', 'str'], ['#cg-cut-weak', 'weak']]) if (document.activeElement !== $(id)) $(id).value = String(u[k]);
    $('#cg-cut-note').textContent = P.cut ? `This classroom's own. Your main Settings say ${M.str}% and ${M.weak}%.` : 'The same as your main Settings.';
    $('#cg-cut-main').hidden = !P.cut;
    $('#cg-phrases').replaceChildren(...P.phrases.map((ph, i) => {
      const li = el('li', { class: 'tag-chip set-phrase' }, ph);
      const x = el('button', { type: 'button', 'aria-label': `Remove ${ph}`, title: 'Remove' }, '×');
      x.addEventListener('click', () => { P.phrases.splice(i, 1); saveSoon(c); renderClassSettings(); });
      li.append(x);
      return li;
    }));
    // The same switches in the Skill check window on this classroom's board.
    if (boardClass === c) {
      for (const b of $$('.sk-show-on')) b.checked = P.showChecks;
      for (const b of $$('.sk-praise-on')) b.checked = P.praise;
    }
  }
  function wireClassSettings() {
    const d = $('#cg-dlg');
    for (const [t, n] of B.studentTools) {
      const b = el('button', { type: 'button', 'data-v': t }, n);
      b.addEventListener('click', () => setClassStu({ tool: t }));
      $('#cg-stu-tool').append(b);
    }
    for (const [col, n] of B.colors) {
      const b = el('button', { type: 'button', class: 'swatch', 'aria-label': n, title: n, 'data-v': col });
      b.style.setProperty('--c', col);
      b.addEventListener('click', () => setClassStu(['pen', 'hl'].includes(classPrefs(gearClass).stu.tool) ? { color: col } : { color: col, tool: 'pen' }));
      $('#cg-stu-color').append(b);
    }
    B.sizeNames.forEach((n, i) => {
      const b = el('button', { type: 'button', 'data-v': String(i) }, n);
      b.addEventListener('click', () => setClassStu({ size: i }));
      $('#cg-stu-size').append(b);
    });
    for (const [id, k] of [['#cg-stu-follow', 'follow'], ['#cg-stu-locktools', 'lockTools'], ['#cg-stu-lockview', 'lockView'], ['#cg-stu-paused', 'paused']])
      $(id).addEventListener('change', e => setClassStu({ [k]: e.target.checked }));
    const flag = (id, k) => $(id).addEventListener('change', e => { classPrefs(gearClass)[k] = e.target.checked; saveSoon(gearClass); renderClassSettings(); });
    flag('#cg-show-checks', 'showChecks');
    flag('#cg-praise', 'praise');
    flag('#cg-stu-pics', 'stuPics');
    $('#cg-stu-pics').addEventListener('change', () => { if (boardClass === gearClass && B.stuPicsChanged) B.stuPicsChanged(); });
    $('#cg-fact-days').addEventListener('change', e => {
      const v = Math.max(1, Math.min(30, Math.round(Number(e.target.value)) || 3));
      classPrefs(gearClass).factDays = v;
      e.target.value = String(v);
      saveSoon(gearClass);
    });
    // Strengths and weaknesses: a change here gives the classroom cutoffs of its own.
    for (const [id, k] of [['#cg-cut-str', 'str'], ['#cg-cut-weak', 'weak']]) $(id).addEventListener('change', e => {
      const c = gearClass, v = Math.round(Number(e.target.value));
      if (!(v >= 1 && v <= 100)) { renderClassSettings(); return; }
      classPrefs(c).cut = { ...cutOf(c), [k]: v };
      saveSoon(c);
      cutChanged(c);
      renderClassSettings();
    });
    $('#cg-cut-main').addEventListener('click', () => {
      classPrefs(gearClass).cut = null;
      saveSoon(gearClass);
      cutChanged(gearClass);
      renderClassSettings();
    });
    $('#cg-phrase-add').addEventListener('submit', e => {
      e.preventDefault();
      const t = $('#cg-phrase-text').value.replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!t) return;
      $('#cg-phrase-text').value = '';
      const P = classPrefs(gearClass);
      if (!P.phrases.includes(t)) P.phrases.push(t);
      saveSoon(gearClass);
      renderClassSettings();
    });
    $('#cg-main').addEventListener('click', async () => {
      if (!await ask('Put this classroom back to your main Settings: how the student starts, the praise, and where strengths and weaknesses begin?', { ok: 'Put back' })) return;
      const c = gearClass, keep = classPrefs(c);
      c.prefs = { ...mainPrefs(), showChecks: keep.showChecks, stuPics: keep.stuPics, factDays: keep.factDays };
      saveSoon(c);
      if (boardClass === c && B.studentStart) B.studentStart(c.prefs.stu, { ...c.prefs.stu });
      cutChanged(c);
      renderClassSettings();
    });
    const close = () => d.close();
    $('#cg-close').addEventListener('click', close);
    $('#cg-done').addEventListener('click', close);
    d.addEventListener('click', e => { if (e.target === d) close(); });
  }
  // Settings › On a canvas, Students, reMarkable: the buttons are made once, then only marked.
  function buildCanvasSettings() {
    const seg = (box, k) => { for (const b of $$('button', box)) b.addEventListener('click', () => setSetting(k, b.dataset.v)); };
    seg($('#set-tb'), 'tb');
    // A new student: tool, colour (which hands them the pen, as on a canvas), thickness, and the switches.
    const stu = patch => setSetting('stu', { ...MAIN.settings.stu, ...patch });
    for (const [t, n] of B.studentTools) {
      const b = el('button', { type: 'button', 'data-v': t }, n);
      b.addEventListener('click', () => stu({ tool: t }));
      $('#set-stu-tool').append(b);
    }
    for (const [c, n] of B.colors) {
      const b = el('button', { type: 'button', class: 'swatch', 'aria-label': n, title: n, 'data-v': c });
      b.style.setProperty('--c', c);
      b.addEventListener('click', () => stu(['pen', 'hl'].includes(MAIN.settings.stu.tool) ? { color: c } : { color: c, tool: 'pen' }));
      $('#set-stu-color').append(b);
    }
    B.sizeNames.forEach((n, i) => {
      const b = el('button', { type: 'button', 'data-v': String(i) }, n);
      b.addEventListener('click', () => stu({ size: i }));
      $('#set-stu-size').append(b);
    });
    for (const [id, k] of [['#set-stu-follow', 'follow'], ['#set-stu-locktools', 'lockTools'], ['#set-stu-lockview', 'lockView'], ['#set-stu-paused', 'paused']])
      $(id).addEventListener('change', e => stu({ [k]: e.target.checked }));
    $('#set-stu-reset').addEventListener('click', () => setSetting('stu', { ...STU_USUAL, color: B.colors[0][0] }));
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
    $('#set-lesson-min').addEventListener('change', e => { const v = Math.round(+e.target.value); if (v >= 5 && v <= 240) setSetting('lessonMin', v); else renderSettings(); });
    for (const [id, k] of [['#set-mouse-tool', 'mouseTool'], ['#set-rm-tool', 'rmTool']]) {
      for (const [t, n] of START_TOOLS) $(id).append(el('option', { value: t }, n));
      $(id).addEventListener('change', e => setSetting(k, e.target.value));
    }
    $('#set-rm-auto').addEventListener('change', e => setSetting('rmAuto', e.target.checked));
    // Strengths and weaknesses: for every classroom without cutoffs of its own.
    for (const [id, k] of [['#set-cut-str', 'str'], ['#set-cut-weak', 'weak']]) $(id).addEventListener('change', e => {
      const v = Math.round(Number(e.target.value));
      if (!(v >= 1 && v <= 100)) { renderSettings(); return; }
      setSetting('cut', { ...MAIN.settings.cut, [k]: v });
      cutChanged();
    });
    $('#set-cut-reset').addEventListener('click', () => { setSetting('cut', { ...CUT_USUAL }); cutChanged(); });
  }
  // New cutoffs (for one classroom, or the main ones for all): its strengths, growths and weaknesses again.
  function cutChanged(c) {
    for (const k of classrooms.values()) if (!c || k === c) refreshTraits(k);
    if (tagWin && (!c || tagWin.c === c)) drawTagWindow();
  }
  function renderSettings() {
    const S = MAIN.settings;
    if (window.RTNWidgets && window.RTNWidgets.newSizes) window.RTNWidgets.newSizes(S.wgSizes);     // new graphs start so
    for (const b of $$('.praise-on')) b.checked = !!S.praise;
    const mark = (box, v) => { for (const b of $$('[data-v]', $(box))) b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); };
    mark('#set-tb', S.tb);
    const U = S.stu;
    mark('#set-stu-tool', U.tool); mark('#set-stu-color', U.color); mark('#set-stu-size', U.size);
    $('#set-stu-follow').checked = U.follow; $('#set-stu-locktools').checked = U.lockTools;
    $('#set-stu-lockview').checked = U.lockView; $('#set-stu-paused').checked = U.paused;
    $('#set-stu-reset').hidden = Object.entries({ ...STU_USUAL, color: B.colors[0][0] }).every(([k, v]) => U[k] === v);
    mark('#set-pen', S.pen); mark('#set-hl', S.hl); mark('#set-pen-size', S.penSize); mark('#set-hl-size', S.hlSize);
    $('#set-paper').value = S.paper;
    $('#set-lesson-min').value = S.lessonMin;
    $('#set-mouse-tool').value = S.mouseTool; $('#set-rm-tool').value = S.rmTool;
    $('#set-rm-auto').checked = !!S.rmAuto;
    $('#set-cut-str').value = String(S.cut.str);
    $('#set-cut-weak').value = String(S.cut.weak);
    $('#set-cut-reset').hidden = S.cut.str === CUT_USUAL.str && S.cut.weak === CUT_USUAL.weak;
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
  // Each row has two kinds of tag. Yours: typed in, kept in c.traits (and the day each went in, in c.traitAt).
  // The skill checks': worked out afresh from the steps each time (never saved), so a refresh can't take yours away
  // or put a tag in twice. Each tag counts as correct, corrected or mistake: once for every step tagged with it, and
  // once for every problem tagged with it (correct if every step was; otherwise corrected if more of its mistakes
  // were corrected than not, else mistake). Its row comes from the cutoffs in Settings (or the classroom's own): a
  // weakness at weak% mistakes or more, else a strength at str% correct or more, else growing. One count is enough.
  // Any tag can be dragged to another row, only for your own order: yours moves with it, and a skill-check tag stays
  // where you put it (c.traitMove: tagKey -> row) until its ⋯ menu puts it back where the skill checks place it.
  const TRAITS = [['str', 'Strengths', 't-str'], ['grow', 'Growths', 't-grow'], ['weak', 'Weaknesses', 't-weak']];
  const traitLabel = k => (TRAITS.find(t => t[0] === k) || [k, k])[1];
  // How a whole problem went: correct if every step was; otherwise corrected if more of its mistakes were, else mistake.
  const probKind = k => { const n = countSteps(k); return !n.fix && !n.miss ? 'ok' : n.fix > n.miss ? 'fix' : 'miss'; };
  // tagKey -> { tag, ok, fix, miss, total, last, kind }: how it went, and the row the skill checks put it in.
  function traitStats(S, cut = CUT_USUAL) {
    const m = new Map();
    const count = (t, kind, date) => {
      const key = tagKey(t);
      if (!m.has(key)) m.set(key, { tag: t, ok: 0, fix: 0, miss: 0, total: 0, last: '' });
      const r = m.get(key);
      r[kind]++; r.total++;
      if ((date || '') > r.last) r.last = date || '';
    };
    for (const k of S ? S.checks : []) {
      for (const s of k.steps) for (const t of new Map(s.tags.map(t => [tagKey(t), t])).values()) count(t, s.kind, k.date);
      if (!k.steps.length || !k.tags.length) continue;
      const kind = probKind(k);
      for (const t of new Map(k.tags.map(t => [tagKey(t), t])).values()) count(t, kind, k.date);
    }
    // By the percentages as shown (rounded): mistakes first, so a tag past both cutoffs is a weakness.
    const pc = (r, k) => Math.round((r[k] / Math.max(1, r.total)) * 100);
    for (const r of m.values()) r.kind = pc(r, 'miss') >= cut.weak ? 'weak' : pc(r, 'ok') >= cut.str ? 'str' : 'grow';
    return m;
  }
  const pctTxt = (r, k) => `${Math.round((r[k] / Math.max(1, r.total)) * 100)}%`;
  // The three shares, coloured: 50% ✓ 25% fixed 25% ✗.
  function pctLine(r, cls = 'trait-pc') {
    const pc = el('span', { class: cls, 'aria-label': `${pctTxt(r, 'ok')} correct, ${pctTxt(r, 'fix')} corrected, ${pctTxt(r, 'miss')} mistakes` });
    pc.append(el('span', { class: 'tp-ok' }, `${pctTxt(r, 'ok')} ✓`), el('span', { class: 'tp-fix' }, `${pctTxt(r, 'fix')} fixed`), el('span', { class: 'tp-miss' }, `${pctTxt(r, 'miss')} ✗`));
    return pc;
  }
  const traitAtKey = (k, t) => k + '|' + tagKey(t);
  const isoMs = iso => { const [y, m, d] = String(iso || '').split('-').map(Number); return y ? new Date(y, m - 1, d).getTime() : 0; };
  // Where a skill-check tag shows: where you moved it, or else where the skill checks place it.
  const autoRow = (c, key, r) => (c.traitMove && c.traitMove[key]) || r.kind;
  // One row's tags, yours and the skill checks' together (a tag in both shows once, as yours).
  function traitItems(c, k, stats) {
    const out = [], mine = new Set();
    for (const t of c.traits[k]) {
      const key = tagKey(t), r = stats.get(key) || null, auto = !!r && autoRow(c, key, r) === k;
      mine.add(key);
      out.push({ tag: t, mine: true, auto, moved: auto && r.kind !== k, r, at: c.traitAt[traitAtKey(k, t)] || 0 });
    }
    for (const [key, r] of stats) if (autoRow(c, key, r) === k && !mine.has(key)) out.push({ tag: r.tag, mine: false, auto: true, moved: r.kind !== k, r, at: isoMs(r.last) });
    return out;
  }
  // The tags of each row as plain text (for the lesson view).
  const traitTags = (c, k, stats) => traitItems(c, k, stats).map(i => i.tag);
  // A tag to another row: yours goes with it; a skill-check tag stays there (or, back in its own row, forgets the move).
  function moveTrait(c, i, from, to) {
    if (from === to) return;
    const key = tagKey(i.tag);
    if (i.mine) {
      c.traits[from] = c.traits[from].filter(t => tagKey(t) !== key);
      if (!c.traits[to].some(t => tagKey(t) === key)) c.traits[to].push(i.tag);
      const at = c.traitAt[traitAtKey(from, key)];
      delete c.traitAt[traitAtKey(from, key)];
      if (at && !c.traitAt[traitAtKey(to, key)]) c.traitAt[traitAtKey(to, key)] = at;
    }
    if (i.auto) { if (i.r.kind === to) delete c.traitMove[key]; else c.traitMove[key] = to; }
    saveSoon(c);
  }
  // How the tags are shown, on every page: from where, and in what order (the words to look for are per page).
  let traitView = { src: 'all', sort: 'az' };
  try { traitView = { ...traitView, ...JSON.parse(localStorage.getItem('rtn-teach-traits') || '{}') }; } catch { /* the default */ }
  const TRAIT_SRC = [['all', 'All tags'], ['auto', 'From skill checks'], ['mine', 'Added by me']];
  const TRAIT_SORT = {
    az: ['A to Z', () => 0],
    new: ['Newest first', (a, b) => b.at - a.at],
    often: ['Most often', (a, b) => (b.r ? b.r.total : 0) - (a.r ? a.r.total : 0)],
  };
  const TRAIT_TYPE = 'application/x-rtn-trait';
  const traitBoxes = new Set();
  let traitDrag = null;                    // { c, i, from }: the tag being dragged
  function traitTip(i) {
    const r = i.r, bits = [];
    if (i.mine) bits.push(i.at ? `Added by you on ${dateText(i.at)}.` : 'Added by you.');
    if (r) bits.push(`Skill checks: ${r.ok} correct, ${r.fix} corrected, ${r.miss} mistake${r.miss === 1 ? '' : 's'} (tagged steps and whole problems)${r.last ? `, last on ${dayText(r.last)}` : ''}.`);
    if (i.moved) bits.push(`You moved it here; the skill checks put it in ${traitLabel(r.kind)}.`);
    else if (i.auto && !i.mine) bits.push('Filled in from the skill checks.');
    bits.push('Click to see its problems and steps; drag to move it.');
    return bits.join(' ');
  }
  // A ⋯ menu in these rows sits over everything, beside its button (the Notes panel on a board is narrow and
  // scrolls, and would cut it off). Scrolling anywhere closes it.
  function placeMenu(wrap) {
    const m = wrap.querySelector('.more-menu');
    if (m.hidden) return;
    const b = wrap.querySelector('.more-btn').getBoundingClientRect();
    m.classList.remove('up');
    Object.assign(m.style, { position: 'fixed', right: 'auto', bottom: 'auto', top: '0px', left: '0px' });
    const w = m.offsetWidth, h = m.offsetHeight;
    m.style.left = `${Math.max(8, Math.min(b.right - w, innerWidth - w - 8))}px`;
    m.style.top = `${b.bottom + 6 + h > innerHeight - 8 ? Math.max(8, b.top - 6 - h) : b.bottom + 6}px`;
    const off = () => { removeEventListener('scroll', off, true); if (!m.hidden) closeMenus(); };
    addEventListener('scroll', off, true);
  }
  // The rows, with a bar above to look for a tag, show only yours or the skill checks', and put them in order.
  function renderTraits(box, c) {
    if (!c.traitAt || typeof c.traitAt !== 'object') c.traitAt = {};
    if (!c.traitMove || typeof c.traitMove !== 'object') c.traitMove = {};
    traitBoxes.add(box);
    box.traitClass = c;
    box.traitStale = false;
    const st = { q: '', stats: traitStats(skillSets.get(c.code), cutOf(c)) };
    const bar = el('div', { class: 'trait-bar' });
    const q = el('input', { type: 'search', class: 'trait-q', placeholder: 'Look for a tag…', 'aria-label': 'Look for a strength, growth or weakness', maxlength: '40' });
    const src = el('select', { class: 'trait-sel', 'aria-label': 'Which tags to show' });
    for (const [v, label] of TRAIT_SRC) src.append(el('option', { value: v }, label));
    const sort = el('select', { class: 'trait-sel', 'aria-label': 'Order of the tags' });
    for (const [v, [label]] of Object.entries(TRAIT_SORT)) sort.append(el('option', { value: v }, label));
    if (!TRAIT_SORT[traitView.sort]) traitView.sort = 'az';
    if (!TRAIT_SRC.some(s => s[0] === traitView.src)) traitView.src = 'all';
    src.value = traitView.src;
    sort.value = traitView.sort;
    bar.append(q, src, sort);
    const rows = el('div', { class: 'trait-rows' });
    const foot = el('p', { class: 'muted trait-foot' });
    const footText = () => { const u = cutOf(c); foot.textContent = `Dashed tags come from the skill checks: ${u.str}% correct or more is a strength, ${u.weak}% mistakes or more a weakness, the rest growths (change these in ⚙ Settings). Drag any tag to another row; ⋯ puts a moved one back. Click a tag to see its problems and steps.`; };
    footText();
    const keepView = () => { localStorage.setItem('rtn-teach-traits', JSON.stringify(traitView)); drawRows(); };
    q.addEventListener('input', () => { st.q = q.value; drawRows(); });
    q.addEventListener('keydown', e => { if (e.key === 'Escape' && q.value) { e.preventDefault(); e.stopPropagation(); q.value = st.q = ''; drawRows(); } });
    src.addEventListener('change', () => { traitView.src = src.value; keepView(); });
    sort.addEventListener('change', () => { traitView.sort = sort.value; keepView(); });
    const chipOf = (k, cls, i) => {
      const ch = el('span', { class: `tag-chip ${cls}${i.mine ? '' : ' auto'}${i.r ? ' has-pc' : ''}`, title: traitTip(i), draggable: 'true' });
      const name = el('span', { class: 'trait-name', role: 'button', tabindex: '0', 'aria-label': `${i.tag}: see its problems and steps` }, i.tag);
      name.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTagWindow(c, i.tag); } });
      ch.append(name);
      if (i.r) {
        const pc = pctLine(i.r);
        if (i.moved) pc.append(el('span', { class: 'tp-moved' }, 'moved'));
        ch.append(pc);
      }
      // ⋯: see it, move it (the same as dragging), put a moved one back, or take off one of yours.
      const items = [['See its problems and steps', () => openTagWindow(c, i.tag)]];
      for (const [to, label] of TRAITS) if (to !== k) items.push([`Move to ${label}`, () => { moveTrait(c, i, k, to); drawRows(); }]);
      if (i.moved) items.push([`Back to ${traitLabel(i.r.kind)}, where the skill checks put it`, () => { moveTrait(c, i, k, i.r.kind); drawRows(); }]);
      if (i.mine) items.push([i.auto ? 'Remove the tag I added (the skill checks keep theirs)' : 'Remove this tag', () => {
        const key = tagKey(i.tag);
        c.traits[k] = c.traits[k].filter(t => tagKey(t) !== key);
        delete c.traitAt[traitAtKey(k, key)];
        saveSoon(c);
        drawRows();
      }, true]);
      const mm = moreMenu(items, `More for ${i.tag}`);
      mm.querySelector('.more-btn').addEventListener('click', () => placeMenu(mm));
      ch.append(mm);
      ch.addEventListener('click', e => { if (!e.target.closest('.more')) openTagWindow(c, i.tag); });
      ch.addEventListener('dragstart', e => {
        traitDrag = { c, i, from: k };
        e.dataTransfer.setData(TRAIT_TYPE, i.tag);
        e.dataTransfer.effectAllowed = 'move';
        closeMenus();
        requestAnimationFrame(() => ch.classList.add('dragging'));
      });
      ch.addEventListener('dragend', () => {
        traitDrag = null;
        ch.classList.remove('dragging');
        for (const r of $$('.trait.drop-on')) r.classList.remove('drop-on');
      });
      return ch;
    };
    function drawRows() {
      const look = tagKey(st.q), by = TRAIT_SORT[traitView.sort][1];
      const keep = i => (traitView.src === 'all' || (traitView.src === 'auto' ? i.auto : i.mine)) && (!look || tagKey(i.tag).includes(look));
      rows.replaceChildren(...TRAITS.map(([k, label, cls]) => {
        const row = el('div', { class: 'trait ' + cls });
        const set = v => {
          const had = new Set(c.traits[k].map(tagKey)), now = new Set(v.map(tagKey));
          for (const t of v) if (!had.has(tagKey(t))) c.traitAt[traitAtKey(k, t)] = Date.now();
          for (const t of c.traits[k]) if (!now.has(tagKey(t))) delete c.traitAt[traitAtKey(k, t)];
          c.traits[k] = v;
          saveSoon(c);
        };
        row.append(el('span', { class: 'trait-label' }, label), tagInput(() => c.traits[k], set, {
          c, chip: cls, label: `Add a tag to ${label.toLowerCase()}`, placeholder: 'Add a tag…', keepOnBackspace: true,
          chips: () => {
            const all = traitItems(c, k, st.stats), shown = all.filter(keep).sort((a, b) => by(a, b) || a.tag.localeCompare(b.tag));
            if (!shown.length && all.length) return [el('span', { class: 'muted trait-none', title: `${all.length} tag${all.length > 1 ? 's' : ''} here, none of them shown` }, 'None match')];
            return shown.map(i => chipOf(k, cls, i));
          },
        }));
        // A tag dropped here moves to this row.
        const ours = e => traitDrag && traitDrag.c === c && [...e.dataTransfer.types].includes(TRAIT_TYPE);
        row.addEventListener('dragover', e => {
          if (!ours(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          row.classList.toggle('drop-on', traitDrag.from !== k);
        });
        row.addEventListener('dragleave', e => { if (!row.contains(e.relatedTarget)) row.classList.remove('drop-on'); });
        row.addEventListener('drop', e => {
          if (!ours(e)) return;
          e.preventDefault();
          e.stopPropagation();
          const { i, from } = traitDrag;
          traitDrag = null;
          row.classList.remove('drop-on');
          moveTrait(c, i, from, k);
          drawRows();
        });
        return row;
      }));
    }
    box.traitRedraw = () => { st.stats = traitStats(skillSets.get(c.code), cutOf(c)); footText(); drawRows(); };
    // A change to the skill checks while you're typing here waits until you're done.
    if (!box.traitWired) {
      box.traitWired = true;
      box.addEventListener('focusout', () => setTimeout(() => { if (box.traitStale && !box.contains(document.activeElement)) { box.traitStale = false; box.traitRedraw(); } }));
    }
    box.replaceChildren(bar, rows, foot);
    drawRows();
    if (!skillSets.has(c.code)) skillsOf(c).then(() => { if (box.traitClass === c) box.traitRedraw(); }).catch(() => {});
  }
  // One tag in a large window: how it went, then every problem and every step tagged with it, newest first, with
  // their pictures and notes. A problem or a step opens that problem with all its steps (the step picked marked).
  let tagWin = null;                       // { c, tag, k: the problem open, or null for the list; s: the step picked }
  async function openTagWindow(c, tag) {
    await skillsOf(c);
    tagWin = { c, tag, k: null, s: null };
    drawTagWindow();
    const d = $('#tag-dlg');
    if (!d.open) d.showModal();
    $('#tag-dlg-body').scrollTop = 0;
  }
  const kindName = { ok: 'Correct', fix: 'Corrected mistake', miss: 'Mistake' };
  const probName = { ok: 'Every step correct', fix: 'Mistakes mostly corrected', miss: 'Mistakes mostly left' };
  function drawTagWindow() {
    const W = tagWin;
    if (!W) return;
    const { c, tag } = W, key = tagKey(tag), S = skillSets.get(c.code) || { checks: [] }, body = $('#tag-dlg-body');
    if (W.k && !S.checks.includes(W.k)) W.k = null;
    body.replaceChildren();
    if (W.k) { drawTagProblem(W, S, key, body); return; }
    $('#tag-dlg-title').textContent = tag;
    const r = traitStats(S, cutOf(c)).get(key);
    const sum = el('p', { class: 'tw-sum' });
    if (r) {
      const where = c.traitMove && c.traitMove[key] && c.traitMove[key] !== r.kind ? ` (you moved it to ${traitLabel(c.traitMove[key])})` : '';
      sum.append(pctLine(r, 'trait-pc tw-pc'), el('span', { class: 'muted' }, `${r.total} counted · the skill checks put it in ${traitLabel(r.kind)}${where}`));
    } else sum.append(el('span', { class: 'muted' }, 'No skill check has this tag yet.'));
    body.append(sum);
    const byNew = (a, b) => (b.k.date || '').localeCompare(a.k.date || '') || b.k.created - a.k.created || a.n - b.n;
    const probs = S.checks.filter(k => k.steps.length && k.tags.some(t => tagKey(t) === key)).map(k => ({ k, n: 0 })).sort(byNew);
    const steps = [];
    for (const k of S.checks) k.steps.forEach((s, n) => { if (s.tags.some(t => tagKey(t) === key)) steps.push({ k, s, n }); });
    steps.sort(byNew);
    const card = (cls, pic, alt, lines, note, open) => {
      const b = el('button', { type: 'button', class: 'tw-card ' + cls });
      b.append(picImg(c, pic, alt));
      for (const l of lines) b.append(l);
      if (note) b.append(el('span', { class: 'tw-note' }, note));
      b.addEventListener('click', open);
      const li = el('li');
      li.append(b);
      return li;
    };
    const go = (k, s) => { W.k = k; W.s = s; drawTagWindow(); };
    if (probs.length) {
      const ul = el('ul', { class: 'tw-grid' });
      for (const { k } of probs) {
        const n = countSteps(k), pk = probKind(k);
        ul.append(card(KINDS[pk][1], k.pic, 'The problem', [el('span', { class: 'tw-meta' }, probName[pk]),
          el('span', { class: 'tw-sub muted' }, `${dayText(k.date)} · ${n.ok} ✓ · ${n.fix} fixed · ${n.miss} ✗`)], k.note, () => go(k, null)));
      }
      body.append(el('h3', { class: 'tw-h' }, `Problems tagged ${tag} (${probs.length})`), ul);
    }
    if (steps.length) {
      const ul = el('ul', { class: 'tw-grid' });
      for (const { k, s, n } of steps) ul.append(card(KINDS[s.kind][1], s.pic, `Step ${n + 1}`, [el('span', { class: 'tw-meta' }, kindName[s.kind]),
        el('span', { class: 'tw-sub muted' }, `${dayText(k.date)} · step ${n + 1} of ${k.steps.length}`)], s.note, () => go(k, s)));
      body.append(el('h3', { class: 'tw-h' }, `Steps tagged ${tag} (${steps.length})`), ul);
    }
    if (!probs.length && !steps.length && r == null) body.append(el('p', { class: 'muted' }, 'Tag a problem or a step with it in a skill check, and it shows here.'));
  }
  // One problem from that list, with all its steps: pictures large, tags, and a note on each to add or change.
  function drawTagProblem(W, S, key, body) {
    const { c, k } = W, n = countSteps(k), pk = probKind(k);
    $('#tag-dlg-title').textContent = `${W.tag}: a problem from ${dayText(k.date)}`;
    const top = el('div', { class: 'tw-top' });
    const back = el('button', { type: 'button', class: 'link-btn' }, `← Everything tagged ${W.tag}`);
    back.addEventListener('click', () => { W.k = W.s = null; drawTagWindow(); });
    const edit = el('button', { type: 'button', class: 'chip' }, 'Change its tags or steps');
    edit.addEventListener('click', () => openCheck(c, k));
    top.append(back, edit);
    const prob = el('button', { type: 'button', class: 'sk-problem', title: 'See it larger' });
    prob.append(picImg(c, k.pic, 'The problem'));
    prob.addEventListener('click', () => bigPic(c, k.pic, 'The problem', k.note));
    const head = el('div', { class: 'tw-prob ' + KINDS[pk][1] });
    // Its tags and its steps' tags can be changed here (the tag this window is for has a ring round it).
    const on = t => (tagKey(t) === key ? 'tw-on' : '');
    const changed = () => { dirtySk = true; saveSkills(c); };
    head.append(el('p', { class: 'tw-meta' }, `The problem · ${probName[pk]} · ${n.ok} ✓ · ${n.fix} fixed · ${n.miss} ✗`), prob,
      tagInput(() => k.tags, v => { k.tags = v; changed(); }, { c, chipCls: on, label: 'Tag this problem', placeholder: 'Tag this problem…' }), probNote(c, k));
    body.append(top, head);
    const ol = el('ol', { class: 'tw-steps' });
    let hit = null;
    k.steps.forEach((s, i) => {
      const li = el('li', { class: 'tw-step ' + KINDS[s.kind][1] + (s === W.s ? ' tw-hit' : '') });
      const th = el('button', { type: 'button', class: 'sk-step-pic', title: 'See it larger' });
      th.append(picImg(c, s.pic, `Step ${i + 1}`));
      th.addEventListener('click', () => bigPic(c, s.pic, `Step ${i + 1}: ${KINDS[s.kind][0]}`, s.note));
      const side = el('div', { class: 'tw-side' });
      side.append(el('strong', {}, `Step ${i + 1} · ${KINDS[s.kind][0]}`),
        tagInput(() => s.tags, v => { s.tags = v; changed(); }, { c, cls: 'small', chipCls: on, label: `Tag step ${i + 1}`, placeholder: 'Tag this step…' }),
        stepNote(c, s, `step ${i + 1}`));
      li.append(th, side);
      ol.append(li);
      if (s === W.s) hit = li;
    });
    if (k.steps.length) body.append(el('h3', { class: 'tw-h' }, `Its steps (${k.steps.length})`), ol);
    else body.append(el('p', { class: 'muted' }, 'No steps were marked on this problem.'));
    requestAnimationFrame(() => { if (hit) hit.scrollIntoView({ block: 'center' }); else body.scrollTop = 0; });
  }
  // After the skill checks change: every place their tags show for this classroom.
  function refreshTraits(c) {
    for (const b of traitBoxes) {
      if (!b.isConnected) { traitBoxes.delete(b); continue; }
      if (b.traitClass !== c) continue;
      if (b.contains(document.activeElement)) b.traitStale = true; else b.traitRedraw();
    }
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
    if ($('#ideas-more')) $('#ideas-more').hidden = !MAIN.ideas.length;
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
  // One read of the file at a time per classroom: two parts of the page asking at once get the same problems, so a
  // change made on one is the change that gets saved (two reads made two copies, and the wrong one was saved).
  const skillLoads = new Map();
  async function skillsOf(c) {
    if (skillSets.has(c.code)) return skillSets.get(c.code);
    if (!skillLoads.has(c.code)) skillLoads.set(c.code, (async () => {
      const j = await readJson(await skillsDir(c), 'skills.json', null) || {};
      const checks = (Array.isArray(j.checks) ? j.checks : []).filter(k => k && k.id && k.pic).map(k => ({
        ...k, tags: Array.isArray(k.tags) ? k.tags : [], steps: (Array.isArray(k.steps) ? k.steps : []).filter(s => s && s.pic && KINDS[s.kind]).map(s => ({ ...s, tags: Array.isArray(s.tags) ? s.tags : [] })),
      }));
      if (!skillSets.has(c.code)) skillSets.set(c.code, { checks });
      return skillSets.get(c.code);
    })().finally(() => skillLoads.delete(c.code)));
    return skillLoads.get(c.code);
  }
  // Skills to tag: a problem with no tag anywhere (on it or a step), or one tagged but not yet sent off with Submit.
  const noTags = k => !k.tags.length && k.steps.every(s => !s.tags.length);
  const toTag = k => noTags(k) || !!k.toTag;
  // Saves take turns, each writing the problems as they are when its turn comes, so an older save can't finish last.
  const skillSaves = new Map();
  async function saveSkills(c) {
    const set = skillsOf(c);                // the problems being changed now, even if they're read again meanwhile
    const turn = (skillSaves.get(c.code) || Promise.resolve()).then(async () => {
      try { await writeJson(await skillsDir(c), 'skills.json', await set); } catch { toast('Could not save the skill checks.', 5000); }
    });
    skillSaves.set(c.code, turn);
    await turn;
    if (skillSaves.get(c.code) === turn) skillSaves.delete(c.code);
    refreshTraits(c);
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
  function bigPic(c, name, alt, note = '') {
    const d = $('#big-pic');
    $('#big-pic-img').replaceWith(Object.assign(picImg(c, name, alt), { id: 'big-pic-img' }));
    $('#big-pic-note').textContent = note;
    $('#big-pic-note').hidden = !note;
    if (!d.open) d.showModal();
  }
  // A note only for you, on any step or on a whole problem: under its tags wherever it shows.
  const NOTE_PH = { ok: 'Note for you: what went well, how they did it…', fix: 'Note for you: what went wrong, what to come back to…',
    miss: 'Note for you: what went wrong, what to come back to…', problem: 'Note for you on this problem…' };
  function noteBox(c, o, label, ph) {
    const ta = el('textarea', { class: 'sk-note', rows: '2', maxlength: '600', placeholder: ph, 'aria-label': label });
    ta.value = o.note || '';
    let t = null;
    const keep = () => { clearTimeout(t); t = null; const v = ta.value.replace(/\s+$/, ''); if (v === (o.note || '')) return; if (v) o.note = v; else delete o.note; saveSkills(c); };
    ta.addEventListener('input', () => { clearTimeout(t); t = setTimeout(keep, 700); });
    ta.addEventListener('blur', keep);
    ta.addEventListener('keydown', e => e.stopPropagation());
    return ta;
  }
  const stepNote = (c, s, label) => noteBox(c, s, `Note on ${label}`, NOTE_PH[s.kind] || NOTE_PH.ok);
  const probNote = (c, k) => noteBox(c, k, 'Note on the problem', NOTE_PH.problem);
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
    prob.addEventListener('click', () => bigPic(c, chk.pic, 'The problem', chk.note));
    const date = el('input', { type: 'date', class: 'sk-date', 'aria-label': 'Date of this skill check' });
    date.value = chk.date;
    date.addEventListener('change', () => { chk.date = date.value || isoDay(); changed(); });
    const n = countSteps(chk);
    const meta = el('div', { class: 'sk-meta' });
    const dl = el('label', { class: 'sk-date-l' }, 'Date ');
    dl.append(date);
    if (o.n) meta.append(el('span', { class: 'sk-num-badge' }, `Problem ${o.n}`));
    meta.append(dl, el('span', { class: 'sk-counts' }, `${n.ok} correct · ${n.fix} corrected · ${n.miss} mistake${n.miss === 1 ? '' : 's'}`));
    box.append(prob, meta, tagInput(() => chk.tags, v => { chk.tags = v; changed(); }, { c, label: 'Tag the skill', placeholder: 'Tag the skill (optional)…' }), probNote(c, chk));
    if (o.board) box.append(o.board);
    const ol = el('ol', { class: 'sk-steps' });
    chk.steps.forEach((s, i) => {
      const li = el('li', { class: 'sk-step ' + KINDS[s.kind][1] });
      const th = el('button', { type: 'button', class: 'sk-step-pic', title: 'See it larger' });
      th.append(picImg(c, s.pic, `Step ${i + 1}`));
      th.addEventListener('click', () => bigPic(c, s.pic, `Step ${i + 1}: ${KINDS[s.kind][0]}`, s.note));
      const note = stepNote(c, s, `step ${i + 1}`);
      const kind = el('select', { 'aria-label': `What step ${i + 1} was` });
      for (const [k, [label]] of Object.entries(KINDS)) kind.append(el('option', { value: k }, label));
      kind.value = s.kind;
      kind.addEventListener('change', () => { s.kind = kind.value; li.className = 'sk-step ' + KINDS[s.kind][1]; note.placeholder = NOTE_PH[s.kind]; changed(); if (o.redraw) o.redraw(); });
      const x = el('button', { type: 'button', class: 'x small-x', 'aria-label': `Remove step ${i + 1}`, title: 'Remove this step' }, '×');
      x.addEventListener('click', async () => { if (!await ask('Remove this step?')) return; chk.steps = chk.steps.filter(v => v !== s); changed(); if (o.redraw) o.redraw(); });
      const side = el('div', { class: 'sk-step-side' });
      const top = el('div', { class: 'sk-step-top' });
      top.append(sortHandle(`Move step ${i + 1}`), el('span', { class: 'sk-step-n' }, String(i + 1)), kind, x);
      side.append(top, tagInput(() => s.tags, v => { s.tags = v; changed(); }, { c, cls: 'small', label: `Tag step ${i + 1}`, placeholder: 'Tag (optional)…' }), note);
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
      if (!await ask('Delete this skill check and its pictures for good?')) return;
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
      <label class="toggle sk-praise"><input type="checkbox" class="sk-show-on"> Show my skill checks to the student</label>
      <label class="toggle sk-praise"><input type="checkbox" class="sk-praise-on"> Praise correct steps <span class="muted">(phrases in this classroom's ⚙ Settings)</span></label>
      <div class="sk-body"></div>`;
    $('.sp-class', panel).textContent = nameOf(c);
    const P = classPrefs(c);
    $('.sk-praise-on', panel).checked = P.praise;
    $('.sk-show-on', panel).checked = P.showChecks;
    $('.sk-praise-on', panel).addEventListener('change', e => { classPrefs(c).praise = e.target.checked; saveSoon(c); });
    $('.sk-show-on', panel).addEventListener('change', e => { classPrefs(c).showChecks = e.target.checked; saveSoon(c); });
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
          body.append(el('h3', {}, 'On this whiteboard'), el('p', { class: 'muted sk-hint' }, 'Pick one to add more steps to it. Drag ⠿ to change the order.'),
            checkList(c, S, here, k => { cur = k; draw(); }, draw, 'sk-panel-list'));
        }
        const others = S.checks.filter(k => k.canvas !== boardCanvas).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.created - a.created).slice(0, 8);
        if (others.length) {
          body.append(el('h3', {}, 'Earlier, on other whiteboards'));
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
    B.skillTool({ open: () => setOpen(true), free: () => free, hasCheck: () => !!cur, pick, praise: () => pickPraise(c),
      hidden: () => !classPrefs(c).showChecks });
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
    // Its own tags; with none, its steps' tags (so a problem tagged only on its steps doesn't read as untagged).
    const stepTags = [...new Map(k.steps.flatMap(s => s.tags).map(t => [tagKey(t), t])).values()];
    b.append(picImg(c, k.pic, ''), el('span', { class: 'sk-card-date' }, dayText(k.date)),
      el('span', { class: 'sk-card-tags' }, k.tags.length ? k.tags.join(', ') : stepTags.length ? `Steps: ${stepTags.join(', ')}` : 'No tags yet'),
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

  // ---------- skills: one panel for a classroom's page (all its problems) and a canvas's page (that canvas's) ----------
  // Both pages draw this same panel, so they have the same filters and the same insights, and a change to how the
  // skills are looked at changes both.
  // Which lesson days a graph by day shows: all, the last few weeks or months, or dates chosen (the same on every page).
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
  function saveRange() { localStorage.setItem('rtn-teach-sk-range', JSON.stringify(skRange)); skAgain(); }
  // Sep 1 – Dec 5, 2026 (the year once, when both are in it).
  function spanText(a, b) {
    if (!b || a === b) return dayText(a);
    const A = dayText(a), B = dayText(b);
    return a.slice(0, 4) === b.slice(0, 4) ? `${A.replace(/,? \d{4}$/, '')} – ${B}` : `${A} – ${B}`;
  }
  let skStepSort = localStorage.getItem('rtn-teach-sk-sort') || 'used';
  const skPanels = {};
  // Redraw whichever panel is showing (after a change that touches every page, like the lesson days).
  function skAgain() { for (const P of Object.values(skPanels)) if (P.again && !P.box.closest('[hidden]')) P.again(); }
  // The panel's frame, made once per page; renderSkillPanel fills it.
  function skillPanel(box, scope) {
    if (skPanels[scope]) return skPanels[scope];
    const P = { box, scope, filters: new Set(), reviewAt: 0, nums: { key: null, from: 0, to: 0 }, again: null,
      axis: localStorage.getItem('rtn-teach-sk-axis-' + scope) || (scope === 'canvas' ? 'problem' : 'day') };
    if (!['day', 'problem'].includes(P.axis)) P.axis = 'day';
    box.innerHTML = `
      <div class="card-head"><h3>Skills</h3><span class="muted sk-count"></span></div>
      <p class="muted sk-empty"></p>
      <div class="sk-body" hidden>
        <div class="sk-review" hidden></div>
        <div class="sk-graph-head">
          <h4>Over time</h4>
          <div class="set-seg sk-axis" role="group" aria-label="What runs along the bottom of the graph">
            <button type="button" data-v="day">By lesson day</button><button type="button" data-v="problem">By problem</button>
          </div>
        </div>
        <div class="sk-dates sk-xrange">
          <select class="sk-range-pick" aria-label="Which lesson days the graph shows">
            <option value="all">All time</option><option value="4w">Last 4 weeks</option><option value="3m">Last 3 months</option>
            <option value="6m">Last 6 months</option><option value="custom">Dates I choose…</option>
          </select>
          <span class="sk-dates sk-day-pick"><label>From <input type="date" class="sk-from"></label><label>to <input type="date" class="sk-to"></label></span>
          <span class="sk-dates sk-num-pick">
            <label>Problems <input type="number" min="1" step="1" class="sk-num sk-nfrom" aria-label="From problem"></label>
            <label>to <input type="number" min="1" step="1" class="sk-num sk-nto" aria-label="To problem"></label>
            <button type="button" class="link-btn sk-nall">All</button>
          </span>
        </div>
        <div class="sk-graph"></div>
        <div class="sk-tags"></div>
        <div class="sk-order" hidden>
          <h4>Problems, in the order you did them</h4>
          <p class="muted card-note">The same order as the Skill check window on the board. Drag <span aria-hidden="true">⠿</span> to change it; click one to open it.</p>
          <div class="sk-order-list"></div>
        </div>
        <h4>By tag</h4>
        <div class="sk-bytag"></div>
      </div>`;
    const q = sel => box.querySelector(sel), again = () => P.again && P.again();
    for (const b of box.querySelectorAll('.sk-axis button')) b.addEventListener('click', () => {
      P.axis = b.dataset.v;
      localStorage.setItem('rtn-teach-sk-axis-' + scope, P.axis);
      again();
    });
    q('.sk-range-pick').addEventListener('change', e => {
      skRange.pick = e.target.value;
      if (skRange.pick === 'custom' && !skRange.from && !skRange.to) { const d = new Date(); skRange.to = isoOf(d); d.setMonth(d.getMonth() - 1); skRange.from = isoOf(d); }
      saveRange();
    });
    q('.sk-from').addEventListener('change', e => { skRange.from = e.target.value; saveRange(); });
    q('.sk-to').addEventListener('change', e => { skRange.to = e.target.value; saveRange(); });
    for (const [sel, key] of [['.sk-nfrom', 'from'], ['.sk-nto', 'to']]) q(sel).addEventListener('input', e => {
      if (e.target.value === '') return;
      P.nums[key] = +e.target.value;
      again();
    });
    q('.sk-nall').addEventListener('click', () => { P.nums.from = P.nums.to = 0; again(); });
    return (skPanels[scope] = P);
  }
  // Fill a panel with these problems (in the order they were done): the untagged ones to tag, the graph with its
  // filters (by problem tag, and along the bottom by lesson day or by problem), the tags, and the problems by tag.
  // o: key (whose problems: a classroom or a canvas), name, empty (what to say with none), ordered (list them in order).
  function renderSkillPanel(P, c, S, checks, o) {
    const q = sel => P.box.querySelector(sel), again = () => P.again && P.again();
    q('.sk-count').textContent = checks.length ? `${checks.length} problem${checks.length > 1 ? 's' : ''}` : '';
    q('.sk-empty').innerHTML = o.empty;
    q('.sk-empty').hidden = checks.length > 0;
    q('.sk-body').hidden = !checks.length;
    if (!checks.length) return;
    // Skills to tag, the same as on Home: a card for each problem with no tags yet (or tagged and not yet submitted);
    // click one to tag it in the Skill check window, and Submit there takes it off the list.
    const untagged = checks.filter(noTags), rv = q('.sk-review'), pending = checks.filter(toTag);
    rv.hidden = !pending.length;
    rv.replaceChildren();
    if (pending.length) {
      const head = el('div', { class: 'sk-sub-head' });
      head.append(el('h4', {}, 'Skills to tag'), el('span', { class: 'count-badge' }, String(pending.length)));
      const ul = el('ul', { class: 'sk-list untagged-list' });
      for (const k of pending.slice().reverse()) ul.append(checkCard(c, k, () => openCheck(c, k)));
      rv.append(head, el('p', { class: 'muted card-note' }, 'Skill checks with no tags yet. Click one to tag it, then press Submit.'), ul);
    }
    // The graph, and its filters: by problem tag, and along the bottom (lesson days, or problem numbers).
    const ptags = new Map();
    for (const k of checks) for (const t of k.tags) { const key = tagKey(t); if (!ptags.has(key)) ptags.set(key, { tag: t, n: 0 }); ptags.get(key).n++; }
    for (const k of [...P.filters]) if (!ptags.has(k)) P.filters.delete(k);
    const tagOk = k => !P.filters.size || k.tags.some(t => P.filters.has(tagKey(t)));
    const tagText = P.filters.size ? `problems tagged ${[...P.filters].map(k => ptags.get(k).tag).join(' or ')}` : 'every problem';
    for (const b of P.box.querySelectorAll('.sk-axis button')) b.setAttribute('aria-pressed', String(b.dataset.v === P.axis));
    const byDay = P.axis === 'day';
    q('.sk-range-pick').hidden = !byDay;
    q('.sk-day-pick').hidden = !byDay || skRange.pick !== 'custom';
    q('.sk-num-pick').hidden = byDay;
    const empty = 'No steps captured for these problems in this range.';
    if (byDay) {
      const rg = rangeDates();
      const shown = checks.filter(k => tagOk(k) && (!rg.from || k.date >= rg.from) && (!rg.to || k.date <= rg.to));
      q('.sk-range-pick').value = skRange.pick;
      q('.sk-from').value = skRange.from || '';
      q('.sk-to').value = skRange.to || '';
      const days = shown.map(k => k.date).filter(Boolean).sort();
      const from = rg.from || days[0], to = rg.to || days[days.length - 1];
      drawGraph(q('.sk-graph'), shown, { by: 'date', empty,
        title: `Percent of steps by lesson day · ${tagText} · ${o.name}${from ? ' · ' + spanText(from, to) : ''}` });
    } else {
      // Problems are numbered in the order they were done, before any filter, so a problem keeps its number.
      const n = checks.length;
      if (P.nums.key !== o.key) P.nums = { key: o.key, from: 0, to: 0 };
      let from = clampN(P.nums.from || 1, 1, n), to = clampN(P.nums.to || n, 1, n);
      if (from > to) [from, to] = [to, from];
      for (const [sel, v] of [['.sk-nfrom', from], ['.sk-nto', to]]) { const e = q(sel); e.max = n; if (document.activeElement !== e) e.value = v; }
      const nums = [], shown = [];
      checks.forEach((k, i) => { if (i + 1 >= from && i + 1 <= to && tagOk(k)) { nums.push(i + 1); shown.push(k); } });
      const whole = from === 1 && to === n;
      drawGraph(q('.sk-graph'), shown, { by: 'problem', nums, empty,
        title: `Percent of steps by problem · ${tagText} · ${whole ? (n === 1 ? 'the one problem' : `all ${n} problems`) : from === to ? `problem ${from}` : `problems ${from} to ${to}`} · ${o.name}` });
    }
    // In order, as on the board (a canvas's page).
    q('.sk-order').hidden = !o.ordered;
    q('.sk-order-list').replaceChildren(...(o.ordered ? [checkList(c, S, checks, k => openCheck(c, k), again, 'cz-sk-list')] : []));
    // Problems by tag.
    const by = q('.sk-bytag');
    by.replaceChildren();
    const group = (label, list) => {
      const det = el('details', { class: 'sk-tag' });
      det.append(el('summary', {}, `${label} (${list.length})`));
      const ul = el('ul', { class: 'sk-list' });
      for (const k of list.slice().reverse()) ul.append(checkCard(c, k, () => openCheck(c, k)));
      det.append(ul);
      by.append(det);
    };
    for (const p of [...ptags.values()].sort((a, b) => a.tag.localeCompare(b.tag))) group(p.tag, checks.filter(k => k.tags.some(t => tagKey(t) === tagKey(p.tag))));
    if (untagged.length) group('No tag yet', untagged);
    // Every tag: on problems (each one a filter for the graph), and on steps (with how those steps went).
    const stags = new Map();
    for (const k of checks) for (const s of k.steps) for (const t of s.tags) {
      const key = tagKey(t);
      if (!stags.has(key)) stags.set(key, { tag: t, ok: 0, fix: 0, miss: 0 });
      stags.get(key)[s.kind]++;
    }
    const all = q('.sk-tags');
    all.replaceChildren();
    const plist = el('ul', { class: 'sk-taglist' });
    for (const p of [...ptags.values()].sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag))) {
      const key = tagKey(p.tag), on = P.filters.has(key);
      const b = el('button', { type: 'button', class: 'res-tag sk-filt' + (on ? ' on' : ''), 'aria-pressed': String(on), title: on ? 'Take this skill out of the graph' : 'Add this skill to the graph' }, `${p.tag} · ${p.n}`);
      b.addEventListener('click', () => { if (P.filters.has(key)) P.filters.delete(key); else P.filters.add(key); again(); });
      const li = el('li');
      li.append(b);
      plist.append(li);
    }
    const fhead = el('div', { class: 'sk-sub-head' });
    fhead.append(el('h4', {}, 'Filter by Problem Tag'));
    if (P.filters.size) {
      const allB = el('button', { type: 'button', class: 'link-btn' }, 'Show all');
      allB.addEventListener('click', () => { P.filters.clear(); again(); });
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
    sort.addEventListener('change', () => { skStepSort = sort.value; localStorage.setItem('rtn-teach-sk-sort', skStepSort); again(); });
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
  // The classroom's page: every problem of the classroom, in the order they were done.
  async function renderSkills() {
    const c = current, S = await skillsOf(c);
    if (current !== c) return;
    const P = skillPanel($('#sk-class'), 'class');
    P.again = renderSkills;
    const checks = S.checks.slice().sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.created - b.created);
    renderSkillPanel(P, c, S, checks, { key: c.code, name: c.name || 'this classroom',
      empty: 'No skill checks yet. On a whiteboard, pick the <strong>Skill check</strong> tool to mark a problem and each step the student takes.' });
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
  // Home: every skill check, in any classroom not archived, with no tag anywhere on it (its problem or a step).
  let untagRun = 0;
  async function renderUntagged() {
    const run = ++untagRun, out = [];
    // Another tab may have added checks: read them again (once this tab's saves are written), unless a board in this
    // tab is keeping them.
    await Promise.all([...skillSaves.values()]);
    if (run !== untagRun) return;
    if (!boardClass) skillSets.clear();
    for (const c of [...classrooms.values()].filter(c => !c.archived)) {
      let S;
      try { S = await skillsOf(c); } catch { continue; }
      for (const k of S.checks) if (toTag(k)) out.push({ c, k });
    }
    if (run !== untagRun) return;
    out.sort((a, b) => String(b.k.date || '').localeCompare(String(a.k.date || '')));
    $('#untagged-list').replaceChildren(...out.map(({ c, k }) => {
      const li = checkCard(c, k, () => openCheck(c, k));
      $('.sk-card', li).prepend(el('span', { class: 'sk-card-class' }, nameOf(c)));
      return li;
    }));
    $('#untagged-n').textContent = String(out.length);
    $('#untagged-n').hidden = !out.length;
    $('#untagged-note').hidden = !out.length;
    $('#untagged-done').hidden = out.length > 0;
    $('#untagged').hidden = false;
  }
  // The problem open in the Skill check window: whether it was in Skills to tag when it opened, and whether Submit
  // closed it. Clicking out keeps a listed problem in Skills to tag (with its tags) until it's submitted.
  let skOpen = null;
  function openCheck(c, k) {
    const d = $('#sk-dlg');
    if (!d.open || !skOpen || skOpen.k !== k) skOpen = { c, k, listed: toTag(k), submitted: false };
    const redraw = () => {
      const go = el('button', { type: 'button', class: 'chip' }, 'Open its whiteboard');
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
    const images = [], read = new Map();     // each page file is read once; copies of a picture share it
    for (const im of board.images || []) {
      const srcs = [];
      for (const f of im.files || []) {
        if (!read.has(f)) read.set(f, (async () => blobUrl(await (await pd.getFileHandle(f)).getFile()))().catch(() => null));
        const src = await read.get(f);
        if (src) srcs.push(src);
      }
      if (srcs.length || im.live || im.wg) images.push({ ...im, srcs, files: undefined });
    }
    return { ...board, images };
  }
  // c: the classroom; or z: the lesson canvas (in resources), for a lesson.
  async function saveBoard(c, d, info, st, thumbs, written, z) {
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
    if (!c) {
      // A lesson: its card in Lessons and Resources shows its pages and when it was last changed (now and then).
      if (z && (z.pages !== info.pages || Date.now() - (z.updated || 0) > 2 * 60000)) { z.pages = info.pages; z.updated = info.updated; await R.save(); }
      return;
    }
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
    async save() { try { await writeJson(data, 'resources.json', { folders: R.folders, items: R.items, held: R.held, canvases: R.canvases }); } catch { toast('Could not save your resources list.', 5000); } },
    file: p => partFile(p.file),
    previews: () => dirPath('resource-previews'),
    ref: p => 'res:' + p.file,
    async forgetFiles(parts) { const d = await dirPath('resources'); for (const p of parts) await d.removeEntry(p.file).catch(() => {}); },
  });
  async function loadRes() {
    const r = await readJson(data, 'resources.json', null) || {};
    R.folders = Array.isArray(r.folders) ? r.folders : [];
    R.items = Array.isArray(r.items) ? r.items : [];
    // Taken out of Your resources while in the work station: kept (with their files) for the work station only.
    R.held = Array.isArray(r.held) ? r.held : [];
    // Canvases saved as resources: a copy of each kept in resources/canvases/<id>.
    R.canvases = Array.isArray(r.canvases) ? r.canvases.filter(z => z && typeof z.id === 'string') : [];
  }
  R.held = []; R.canvases = [];
  R.byId = id => R.items.find(i => i.id === id) || R.held.find(i => i.id === id);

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
    // A resource in the work station stays there: out of Your resources, but its files are kept.
    if (L === R && inWork(R, it) && !R.held.includes(it)) {
      R.items = R.items.filter(i => i !== it);
      R.held.push(it);
      toast(`"${it.name}" is out of Your resources. It stays in the work station.`, 3500);
      renderStationsSoon();
      return;
    }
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
  // o: { quiet (no tag queue after), folder (where in Your resources) }
  async function setItemResource(L, it, on, o = {}) {
    if (on && resOfItem(L, it)) { if (o.quiet) toast(`"${it.name}" is already in Your resources.`, 2500); return; }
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
        const r = { id: B.randCode(8), folder: o.folder || null, added: Date.now() };
        if (it.qtag) r.qtag = true;
        setParts(R, r, parts);
        if (it.named || !isStack(it)) { r.name = it.name; if (it.named) r.named = true; }
        if (tagsOf(it).length) r.tags = tagsOf(it).slice();
        R.items.push(r);
        await R.save(); R.redraw();
        if (o.quiet) { toast(`Added "${r.name}" to Your resources.`, 2500); renderStationsSoon(); return; }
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
    // Opened from a canvas: add it to the board from here (a PDF's pages are chosen first).
    const tb = $('#pv-to-board');
    tb.hidden = !(boardCanvas && $('#dash').hidden);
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
    if (!pvBase || pvBase.it !== it || dock) { pvSel = null; pvQ = false; }
    const samePart = pvBase && pvBase.it === it && pvBase.at === at;
    pvBase = { L, it, at, f, url, pdf, name: part.name, page: samePart ? pvBase.page : 0 };
    drawBody();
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
    qSide();
    renderTagBar();
    const d = $('#preview');
    if (d.open && d.classList.contains('docked') !== dock) d.close();      // reopened the other way just below
    d.classList.toggle('docked', dock);
    if (!d.open) { if (dock) d.show(); else d.showModal(); }
    layoutPanels();
    if (fresh && !dock) $('#pv-tag-q').focus();
  }
  const pvDockable = () => !!(boardCanvas && $('#dash').hidden) && !narrow();
  // ---------- a question out of a file ----------
  // Box select or Free select in the preview: drag a box (or draw around) a question on a picture or a PDF page, and
  // it's saved as a picture resource of its own (in the file's folder when the file is a resource), ready for its tags.
  let pvBase = null, pvSel = null, pvDraw = 0, pvQ = false;
  async function drawBody() {
    const b = pvBase, body = $('#pv-body'), run = ++pvDraw;
    if (!b) return;
    for (const x of $$('#pv-select .seg')) x.setAttribute('aria-pressed', String(x.dataset.mode === pvSel));
    body.classList.toggle('selecting', !!pvSel);
    if (!pvSel) { $('#pv-q-pages').hidden = true; body.replaceChildren(b.pdf ? el('iframe', { src: b.url, title: b.name }) : el('img', { src: b.url, alt: b.name })); return; }
    let src = b.url, pages = 1;
    if (b.pdf) {
      if (!body.querySelector('.pv-stage')) body.replaceChildren(el('p', { class: 'pv-wait' }, 'Opening the page…'));
      else body.classList.add('pv-loading');
      try {
        const r = await B.pdfPage(b.f, b.page, 1600);
        if (run !== pvDraw) return;
        pages = r.pages;
        src = urlPool('pv-page')(URL.createObjectURL(r.blob));
      } catch { if (run === pvDraw) body.replaceChildren(el('p', { class: 'pv-wait' }, 'Could not open this PDF page.')); return; }
      finally { if (run === pvDraw) body.classList.remove('pv-loading'); }
      // The next page, ready before it's asked for.
      if (b.page + 1 < pages) B.pdfPage(b.f, b.page + 1, 1600).catch(() => {});
    }
    const img = el('img', { src, alt: b.name, draggable: 'false' });
    const layer = el('canvas', { class: 'pv-sel-layer', 'aria-label': pvSel === 'box' ? 'Drag a box around a question' : 'Draw around a question' });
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
      if (pvSel === 'box') {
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
      if (pvSel === 'box') pts = [pts[0], p]; else pts.push(p);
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
      if (pvSel === 'free') { trace(x, got, k, x0, y0); x.clip(); }
      x.drawImage(img, x0 * k, y0 * k, w, h, 0, 0, w, h);
      const blob = await new Promise(r => c.toBlob(r, 'image/png'));
      if (blob) await saveClip(blob);
      clear();
    });
  }
  // One question saved at a time, so two quick selections never take the same number or file name.
  let clipSaving = Promise.resolve();
  function saveClip(blob) {
    const b = pvBase;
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
      pvDirty = true;
      renderClips();
      showClip(r);
      toast(`Saved "${r.name}". Give it its tags.`, 2200);
    } catch { toast('Could not save that question.', 4000); }
  }
  // The side of the preview: the file's tags, with a Tag questions button above them. Tag questions turns on Box
  // select and lists the file's questions (drag to reorder, × to delete); a chosen question shows large, with its tags.
  function qMode(on) {
    pvQ = !!on && !!pvBase;
    pvSel = pvQ ? pvSel || 'box' : null;
    if (!pvQ && pvBase) { pvItem = pvBase.it; pvLib = pvBase.L; $('#pv-tag-q').value = ''; renderTagBar(); }
    drawBody(); qSide();
  }
  function qSide() {
    const on = pvQ, clip = on && pvItem && pvItem.clipOf ? pvItem : null, n = pvBase ? clipsOf(pvBase.L, pvBase.it).length : 0;
    $('#preview').classList.toggle('qmode', on);
    $('#pv-q-open').hidden = on || !pvBase || isClip(pvBase.it);
    $('#pv-q-count').hidden = !n;
    $('#pv-q-count').textContent = `${n} tagged`;
    $('#pv-q').hidden = !on;
    $('#pv-tagbox').hidden = on;
    $('#pv-tags-h').textContent = 'Tags';
    $('#pv-tagpane').hidden = !on;
    renderClips();
  }
  function showClip(r) {
    pvItem = r; pvLib = R;
    $('#pv-tag-q').value = '';
    // On another page of the PDF: go there.
    if (pvBase && pvBase.pdf && r.clipOf.page && r.clipOf.page - 1 !== pvBase.page && (r.clipOf.part || 0) === pvBase.at) { pvBase.page = r.clipOf.page - 1; drawBody(); }
    qSide(); renderTagBar();
    $('#pv-tag-q').focus({ preventScroll: true });
    const li = $('#pv-clips-list .pv-q-item.on');
    if (li) li.scrollIntoView({ block: 'nearest' });
  }
  function unpickClip() {
    if (!pvBase) return;
    pvItem = pvBase.it; pvLib = pvBase.L;
    qSide(); renderTagBar();
  }
  const CLIP_TYPE = 'application/x-rtn-clip';
  // Each question: "Question 1", the question across the whole column, then its tags. The chosen one gets the tag
  // search right under it, and the list of tags opens in the column to its right, level with the search.
  let tagUI = null;
  const tagEls = () => tagUI || (tagUI = ['#pv-chosen', '#pv-no-tags', '#pv-tag-q', '#pv-tag-list'].map(x => $(x)));
  function homeTagUI() {
    const els = tagEls();
    $('#pv-tagbox').append(...els);
    els[3].style.marginTop = els[3].style.maxHeight = '';
  }
  function placeTagUI() {
    const [chosen, none, q, list] = tagEls(), pane = $('#pv-tagpane');
    const li = pvQ && pvItem && pvItem.clipOf ? $(`#pv-clips-list .pv-q-item[data-id="${pvItem.id}"]`) : null;
    if (!li) {
      homeTagUI();
      pane.replaceChildren(el('p', { class: 'pv-pane-none' }, pvQ && $('#pv-clips-list').children.length ? 'Choose a question to tag it.' : 'Select a question on the page.'));
      return;
    }
    li.querySelector('.pv-q-tags').replaceChildren(chosen, none);
    li.append(q);
    pane.replaceChildren(list);
  }
  function renderClips() {
    const list = pvBase ? clipsOf(pvBase.L, pvBase.it) : [], ol = $('#pv-clips-list');
    homeTagUI();
    $('#pv-q-none').hidden = list.length > 0;
    const keep = urlPool('pv-clips');
    ol.replaceChildren(...list.map((r, i) => {
      const li = el('li', { class: 'pv-q-item' + (pvItem === r ? ' on' : ''), draggable: 'true' });
      li.dataset.id = r.id;
      const pick = () => (pvItem === r ? unpickClip() : showClip(r));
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
  function renumber(list) {
    list.forEach((r, i) => { r.clipOf.order = i; r.name = r.name.replace(/question \d+$/, `question ${i + 1}`); });
  }
  async function moveClip(id, onto) {
    if (!pvBase) return;
    const list = clipsOf(pvBase.L, pvBase.it), m = list.find(r => r.id === id);
    if (!m || m === onto) return;
    const from = list.indexOf(m), to = list.indexOf(onto), rest = list.filter(r => r !== m);
    rest.splice(rest.indexOf(onto) + (from < to ? 1 : 0), 0, m);
    renumber(rest);
    await R.save();
    pvDirty = true;
    renderClips();
  }
  async function deleteClip(r, i) {
    if (!await ask(`Delete question ${i + 1}? Its picture and tags go too.`)) return;
    if (pvItem === r) { pvItem = pvBase.it; pvLib = pvBase.L; }
    await dropItem(R, r);
    renumber(clipsOf(pvBase.L, pvBase.it));
    await R.save(); R.redraw();
    pvDirty = true;
    qSide(); renderTagBar();
  }
  async function renameItem(L, it) {
    const n = (await askText(isStack(it) ? 'Name this stack' : 'Name this file (the file itself keeps its name)', it.name) || '').trim().slice(0, 80);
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
    // Tags moved into another folder (Tags page) are listed there.
    const order = tagFolders(), where = MAIN.tags.where || {};
    const out = mine.concat(list).map(e => { const w = where[tagKey(e.tag)]; return w && order.includes(w) ? { ...e, group: w } : e; });
    return out.map((e, i) => [order.indexOf(e.group), i, e]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(x => x[2]);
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
      if (c.traits) for (const [k] of TRAITS) {
        const nt = fix(c.traits[k]); if (nt) { c.traits[k] = nt; ch = true; }
        // The day it went in goes with the new name.
        const at = c.traitAt && c.traitAt[traitAtKey(k, fk)];
        if (at) { delete c.traitAt[traitAtKey(k, fk)]; if (to && !c.traitAt[traitAtKey(k, to)]) c.traitAt[traitAtKey(k, to)] = at; ch = true; }
      }
      // A skill-check tag you moved stays moved under its new name.
      if (c.traitMove && c.traitMove[fk]) {
        const row = c.traitMove[fk];
        delete c.traitMove[fk];
        if (to && !c.traitMove[tagKey(to)]) c.traitMove[tagKey(to)] = row;
        ch = true;
      }
      if (ch) await saveClass(c, false);
    }
    // The bank: the old name goes, the new one stays (in the same folder).
    const was = MAIN.tags.where[fk];
    delete MAIN.tags.where[fk];
    if (to && was && !MAIN.tags.where[tagKey(to)]) MAIN.tags.where[tagKey(to)] = was;
    MAIN.tags.add = MAIN.tags.add.filter(v => tagKey(v) !== fk);
    if (builtIn(fk) && !MAIN.tags.hide.includes(fk)) MAIN.tags.hide.push(fk);
    if (to) bankTag(to);
    await saveClass(MAIN);
    suggestN = -1;
  }
  // ---------- the Tags page: folders on the left, a folder's tags on the right ----------
  // The ready-made folders come from tags.js; your own folders sit above them. A tag can be dragged (or moved from its
  // ⋯ menu) into any folder. Every tag is counted across resources, classroom files, skill checks and traits.
  let tagsCounted = false, tgFolder = 'Your tags', tgBusy = false;
  const TAG_TYPE = 'application/x-rtn-tag';
  async function renderTagsPage() {
    if ($('#tags-view').hidden || tgBusy) return;
    if (!tagsCounted) {
      tgBusy = true;
      try { await loadTagHolders(); tagsCounted = true; } finally { tgBusy = false; }
    }
    const uses = tagUses(), all = allTags(), folders = tagFolders(), q = $('#tg-q').value.trim();
    if (!folders.includes(tgFolder)) tgFolder = 'Your tags';
    // Left: the folders, yours then the ready-made ones.
    const nav = $('#tg-folders'), count = new Map();
    for (const e of all) count.set(e.group, (count.get(e.group) || 0) + 1);
    const fbtn = f => {
      const b = elWith('button', { type: 'button', class: 'tg-f' + (f === tgFolder && !q ? ' on' : '') },
        el('span', { class: 'tg-f-name' }, f), el('span', { class: 'tg-f-n' }, String(count.get(f) || 0)));
      b.addEventListener('click', () => { tgFolder = f; $('#tg-q').value = ''; renderTagsPage(); });
      b.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes(TAG_TYPE)) { e.preventDefault(); b.classList.add('drop-here'); } });
      b.addEventListener('dragleave', () => b.classList.remove('drop-here'));
      b.addEventListener('drop', e => { e.preventDefault(); b.classList.remove('drop-here'); const t = e.dataTransfer.getData(TAG_TYPE); if (t) moveTag(t, f); });
      return b;
    };
    const mineF = ['Your tags', ...MAIN.tags.folders], ready = TAG_GROUPS.map(g => g.group);
    nav.replaceChildren(el('p', { class: 'tg-f-h' }, 'Your folders'), ...mineF.map(fbtn), el('p', { class: 'tg-f-h' }, 'Ready-made'), ...ready.map(fbtn));
    // Right: the folder's tags (or every tag like what's typed).
    const list = q ? findTags(q).slice(0, 150) : all.filter(e => e.group === tgFolder);
    $('#tg-folder-h').textContent = q ? `Tags like “${q}”` : tgFolder;
    $('#tg-folder-n').textContent = String(list.length);
    $('#tg-folder-more').hidden = !!q || !MAIN.tags.folders.includes(tgFolder);
    $('#tg-add').hidden = !!q;
    $('#tg-add-text').placeholder = `New tag in ${tgFolder}`;
    const ul = $('#tg-list');
    ul.replaceChildren(...list.slice().sort((x, y) => q ? 0 : (uses.get(tagKey(y.tag)) || 0) - (uses.get(tagKey(x.tag)) || 0) || x.tag.localeCompare(y.tag)).map(e => tagChip(e, uses.get(tagKey(e.tag)) || 0, !!q)));
    const none = $('#tg-none');
    none.hidden = list.length > 0;
    none.textContent = q ? 'No tag like that.' : 'No tags here yet.';
    renderTagHits();
  }
  // Tags turned on (key -> the tag as written). Everything with any of them shows in rows: files, resources,
  // questions, strengths and weaknesses, skill checks. The most matches first; each row scrolls sideways.
  const tgOn = new Map();
  function renderTagHits() {
    const known = new Map(allTags().map(e => [tagKey(e.tag), e.tag]));
    for (const k of [...tgOn.keys()]) if (!known.has(k)) tgOn.delete(k);
    const box = $('#tg-hits');
    box.hidden = !tgOn.size;
    $('.tg-main').classList.toggle('short', tgOn.size > 0);
    if (!tgOn.size) return;
    $('#tg-on').replaceChildren(...[...tgOn].map(([k, t]) => {
      const c = el('span', { class: 'tag-chip' }, t);
      const x = el('button', { type: 'button', 'aria-label': `Turn off ${t}`, title: 'Turn off' }, '×');
      x.addEventListener('click', () => { tgOn.delete(k); renderTagsPage(); });
      c.append(x);
      return c;
    }));
    const hits = list => (list || []).filter(t => tgOn.has(tagKey(t))).length;
    const byHits = (a, b) => b.n - a.n;
    const live = [...classrooms.values()].filter(c => !c.archived);
    const keep = urlPool('tg-hits');
    // Files (every classroom's), resources, and questions.
    const files = [], res = [], qs = [];
    for (const c of live) { const L = classLibs.get(c.code); if (L) for (const it of L.items) { const n = hits(tagsOf(it)); if (n) files.push({ L, it, n, c }); } }
    for (const it of R.items) { const n = hits(tagsOf(it)); if (n) (isClip(it) ? qs : res).push({ L: R, it, n }); }
    const fileCard = ({ L, it, c }, open) => {
      const b = el('button', { type: 'button', class: 'tgh-card', title: it.name });
      const th = el('span', { class: 'tgh-pic file-thumb' });
      thumbInto(th, L, it, keep);
      b.append(th, el('span', { class: 'tgh-name' }, it.name), el('span', { class: 'tgh-meta' }, c ? nameOf(c) : placeOf(L, it)),
        tagLine(tagsOf(it)));
      b.addEventListener('click', open);
      return b;
    };
    // Strengths, growths and weaknesses: one card for each classroom and kind.
    const traits = [];
    for (const c of live) for (const [k, label, cls] of TRAITS) {
      const list = ((c.traits && c.traits[k]) || []).filter(t => tgOn.has(tagKey(t)));
      if (list.length) traits.push({ c, label, cls, list, n: list.length });
    }
    // Skill checks: tagged themselves, or in one of their steps.
    const checks = [];
    for (const c of live) {
      const S = skillSets.get(c.code);
      if (S) for (const k of S.checks) { const n = hits(k.tags) + k.steps.reduce((m, st) => m + hits(st.tags), 0); if (n) checks.push({ c, k, n }); }
    }
    const row = (title, cards, none) => {
      const ul = el('ul', { class: 'tgh-strip' });
      for (const cd of cards) ul.append(elWith('li', {}, cd));
      ul.addEventListener('wheel', e => {
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || ul.scrollWidth <= ul.clientWidth) return;
        e.preventDefault();
        ul.scrollLeft += e.deltaY;
      }, { passive: false });
      return elWith('section', { class: 'tgh-row' }, elWith('h3', {}, title, el('span', { class: 'count-badge' }, String(cards.length))),
        cards.length ? ul : el('p', { class: 'muted tgh-none' }, none));
    };
    $('#tg-rows').replaceChildren(
      row('Files', files.sort(byHits).map(f => fileCard(f, () => openPreview(f.L, f.it))), 'No classroom files with these tags.'),
      row('Resources', res.sort(byHits).map(f => fileCard(f, () => openPreview(R, f.it))), 'No resources with these tags.'),
      row('Questions', qs.sort(byHits).map(f => fileCard(f, () => openClipSource(f.it))), 'No questions with these tags.'),
      row('Strengths and weaknesses', traits.sort(byHits).map(({ c, label, cls, list }) => {
        const b = el('button', { type: 'button', class: 'tgh-card tgh-trait ' + cls, title: `Open ${nameOf(c)}` });
        b.append(el('span', { class: 'tgh-name' }, nameOf(c)), el('span', { class: 'tgh-meta' }, label), tagLine(list));
        b.addEventListener('click', () => showClassroom(c.code));
        return b;
      }), 'No strengths, growths or weaknesses with these tags.'),
      row('Skill checks', checks.sort(byHits).map(({ c, k }) => {
        const b = el('button', { type: 'button', class: 'tgh-card', title: 'Open this skill check' });
        const n = countSteps(k);
        b.append(elWith('span', { class: 'tgh-pic' }, picImg(c, k.pic, 'The problem')), el('span', { class: 'tgh-name' }, nameOf(c)),
          el('span', { class: 'tgh-meta' }, `${dayText(k.date)} · ${n.ok} ✓ ${n.fix} ↺ ${n.miss} ✗`), tagLine(k.tags.concat(...k.steps.map(st => st.tags))));
        b.addEventListener('click', () => openCheck(c, k));
        return b;
      }), 'No skill checks with these tags.'));
  }
  // A card's tags, the ones turned on first and marked.
  function tagLine(list) {
    const uniq = [...new Map((list || []).map(t => [tagKey(t), t])).values()].sort((a, b) => tgOn.has(tagKey(b)) - tgOn.has(tagKey(a)));
    return elWith('span', { class: 'tgh-tags' }, ...uniq.slice(0, 4).map(t => el('span', { class: 'tgh-tag' + (tgOn.has(tagKey(t)) ? ' on' : '') }, t)),
      ...(uniq.length > 4 ? [el('span', { class: 'tgh-tag more' }, `+${uniq.length - 4}`)] : []));
  }
  function tagChip(e, n, showFolder) {
    const on = tgOn.has(tagKey(e.tag));
    const li = el('li', { class: 'tg-chip' + (on ? ' on' : ''), draggable: 'true' });
    const name = el('button', { type: 'button', class: 'tg-name', 'aria-pressed': String(on), title: on ? 'Turn off' : 'Turn on: show everything tagged with it' }, e.tag);
    name.addEventListener('click', () => { const k = tagKey(e.tag); if (tgOn.has(k)) tgOn.delete(k); else tgOn.set(k, e.tag); renderTagsPage(); });
    li.append(name);
    if (showFolder) li.append(el('span', { class: 'tg-in' }, e.group));
    li.append(el('span', { class: 'tg-n', title: n === 1 ? 'Used once' : `Used ${n} times` }, String(n)));
    li.addEventListener('dragstart', ev => { ev.dataTransfer.setData(TAG_TYPE, e.tag); ev.dataTransfer.effectAllowed = 'move'; li.classList.add('dragging'); });
    li.addEventListener('dragend', () => li.classList.remove('dragging'));
    const k = tagKey(e.tag);
    const move = elWith('select', { class: 'more-select', 'aria-label': `Move ${e.tag} to a folder` },
      el('option', { value: '' }, 'Move to…'), ...tagFolders().filter(f => f !== e.group).map(f => el('option', { value: f }, f)));
    move.addEventListener('change', () => { if (move.value) { closeMenus(); moveTag(e.tag, move.value); } });
    li.append(moreMenu([
      ['Rename', () => editText(name, e.tag, async t => {
        t = cleanTag(t);
        const other = allTags().find(o => tagKey(o.tag) === tagKey(t) && tagKey(o.tag) !== k);
        if (other && !await ask(`"${other.tag}" is already a tag. Merge "${e.tag}" into it?`)) { renderTagsPage(); return; }
        await retagAll(e.tag, other ? other.tag : t);
        toast(other ? `Merged "${e.tag}" into "${other.tag}".` : `Renamed "${e.tag}" to "${t}".`, 3500);
        renderTagsPage();
      }, 40)],
      ['Merge into another tag…', async () => {
        const want = cleanTag(await askText(`Merge "${e.tag}" into which tag?`) || '');
        if (!want || tagKey(want) === k) return;
        const target = (allTags().find(o => tagKey(o.tag) === tagKey(want)) || { tag: want }).tag;
        if (!await ask(`Merge "${e.tag}" into "${target}"? Everything tagged "${e.tag}" (${n}) gets "${target}" instead.`)) return;
        await retagAll(e.tag, target);
        toast(`Merged "${e.tag}" into "${target}".`, 3500);
        renderTagsPage();
      }],
      elWith('label', { class: 'more-item more-pick' }, move),
      ['Delete', async () => {
        if (!await ask(n ? `Delete the tag "${e.tag}"? It comes off the ${n} thing${n === 1 ? '' : 's'} that ${n === 1 ? 'has' : 'have'} it.` : `Delete the tag "${e.tag}"?`)) return;
        await retagAll(e.tag, null);
        renderTagsPage();
      }, true],
    ], `More for ${e.tag}`));
    return li;
  }
  // Every folder, in order: Your tags, your own folders, then the ready-made ones.
  const tagFolders = () => ['Your tags', ...MAIN.tags.folders, ...TAG_GROUPS.map(g => g.group)];
  const homeFolder = k => (TAG_GROUPS.find(g => (g.tags || []).some(t => tagKey(t) === k)) || { group: 'Your tags' }).group;
  function moveTag(tag, folder) {
    const k = tagKey(tag);
    bankTag(tag);
    if (folder === homeFolder(k)) delete MAIN.tags.where[k]; else MAIN.tags.where[k] = folder;
    saveSoon(MAIN); suggestN = -1;
    toast(`Moved "${tag}" to ${folder}.`, 2200);
    renderTagsPage();
  }
  function wireTagsPage() {
    { let tq; $('#tg-q').addEventListener('input', () => { clearTimeout(tq); tq = setTimeout(renderTagsPage, 150); }); }
    $('#tg-clear').addEventListener('click', () => { tgOn.clear(); renderTagsPage(); });
    $('#tg-new-folder').addEventListener('click', async () => {
      const n = cleanTag(await askText('Name the new folder') || '');
      if (!n) return;
      if (tagFolders().some(f => f.toLowerCase() === n.toLowerCase())) { toast(`There's already a folder called "${n}".`, 3000); return; }
      MAIN.tags.folders.push(n); tgFolder = n; $('#tg-q').value = '';
      saveSoon(MAIN); renderTagsPage();
    });
    $('#tg-folder-rename').addEventListener('click', async () => {
      const old = tgFolder, n = cleanTag(await askText('Rename this folder', old) || '');
      if (!n || n === old) return;
      if (tagFolders().some(f => f.toLowerCase() === n.toLowerCase() && f !== old)) { toast(`There's already a folder called "${n}".`, 3000); return; }
      MAIN.tags.folders = MAIN.tags.folders.map(f => (f === old ? n : f));
      for (const [k, v] of Object.entries(MAIN.tags.where)) if (v === old) MAIN.tags.where[k] = n;
      tgFolder = n; saveSoon(MAIN); suggestN = -1; renderTagsPage();
    });
    $('#tg-folder-delete').addEventListener('click', async () => {
      const f = tgFolder;
      if (!await ask(`Delete the folder "${f}"? Its tags go back to their usual folders; no tag is deleted.`)) return;
      MAIN.tags.folders = MAIN.tags.folders.filter(x => x !== f);
      for (const [k, v] of Object.entries(MAIN.tags.where)) if (v === f) delete MAIN.tags.where[k];
      tgFolder = 'Your tags'; saveSoon(MAIN); suggestN = -1; renderTagsPage();
    });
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
    for (const [id, mode] of [['#pv-sel-box', 'box'], ['#pv-sel-free', 'free']]) {
      $(id).dataset.mode = mode;
      $(id).addEventListener('click', () => { pvSel = mode; drawBody(); });
    }
    $('#pv-q-open').addEventListener('click', () => qMode(true));
    $('#pv-to-board').addEventListener('click', () => {
      const L = pvLib, it = pvItem;
      d.close();
      if (L && it) libInsert(L, it);
    });
    $('#pv-delete').addEventListener('click', async () => {
      closeMenus();
      const L = pvLib, it = pvItem;
      if (!L || !it || !await deleteLibItem(L, it)) return;
      // A question deleted while its file shows: back to the file. Anything else: the preview closes.
      if (pvQ && pvBase && pvBase.it !== it) { pvItem = pvBase.it; pvLib = pvBase.L; pvDirty = true; qSide(); renderTagBar(); }
      else d.close();
    });
    $('#pv-q-done').addEventListener('click', () => qMode(false));
    // Docked, it isn't a dialog in front of everything, so Escape closes it here (when the keys are in it).
    d.addEventListener('keydown', e => { if (e.key === 'Escape' && d.classList.contains('docked') && !e.defaultPrevented) { e.preventDefault(); d.close(); } });
    d.addEventListener('close', () => {
      if (d.open) return;               // the close arrives a moment late: open again by then, it stays as it is
      d.classList.remove('docked');
      layoutPanels();
      $('#pv-body').replaceChildren(); $('#pv-body').classList.remove('selecting');
      for (const p of ['preview', 'pv-page', 'pv-clips']) urlPool(p);
      const libs = new Set([pvLib, pvBase && pvBase.L].filter(Boolean));
      pvQueue = null; pvItem = null; pvLib = null; pvBase = null; pvSel = null; pvQ = false; pvDraw++;
      d.classList.remove('qmode');
      homeTagUI(); $('#pv-tagpane').hidden = true; $('#pv-q-pages').hidden = true;
      if (pvDirty) { pvDirty = false; for (const L of libs) L.redraw(); R.redraw(); }
      renderStationsSoon();
    });
    wireTags();
  }

  // What the board needs to add an item: its files, where they're kept, and the pages chosen before.
  async function libInsert(L, it, x, y) {
    const parts = partsOf(it);
    const files = await Promise.all(parts.map(p => L.file(p)));
    const ok = parts.map((p, i) => i).filter(i => files[i]);
    if (!ok.length) { toast('That file is missing from your folder.'); return false; }
    // A PDF's pages are chosen before anything goes on the board.
    B.insert(ok.map(i => files[i]), x, y, { stack: ok.length > 1, refs: ok.map(i => L.ref(parts[i])), picks: ok.map(i => parts[i].pick || null), choose: true });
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
    if (o.none) o.none.hidden = items.length > 0 || (!narrowed(o) && L.folders.length > 0);
    if (o.q && !o.keepQ) o.q.hidden = !items.length;
    if (q.trim() && items.length) {
      // Searching: the matches in one list, each with the folder it's in.
      const hits = searchLib(L, q, filter);
      if (o.sort) hits.sort(o.sort);
      if (!hits.length) { o.box.append(el('p', { class: 'muted' }, 'Nothing matches. Try fewer letters, or another tag.')); return; }
      o.box.append(el('p', { class: 'muted res-where' }, `${hits.length} match${hits.length > 1 ? 'es' : ''}`));
      const ul = el('ul', { class: 'files res-list' });
      for (const it of hits) ul.append(libRow(L, it, keep, o, true));
      o.box.append(ul);
      return;
    }
    if (items.length || (!narrowed(o) && L.folders.length)) o.box.append(folderSection(L, null, keep, o));
  }
  // Folders with nothing to show are left out while a filter is on.
  const narrowed = o => (o.narrow != null ? o.narrow : !!o.filter);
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
      // A folder's ⋯: a folder inside it, its name, and deleting it.
      const rename = async () => {
        const name = (await askText('Folder name', f.name) || '').trim().slice(0, 60);
        if (name) { f.name = name; await L.save(); L.redraw(); }
      };
      const remove = async () => {
        const files = L.filesIn(id), subs = L.subfolders(id), up = L.parentOf(f);
        const what = [files.length && `${files.length} file${files.length > 1 ? 's' : ''}`, subs.length && `${subs.length} folder${subs.length > 1 ? 's' : ''}`].filter(Boolean).join(' and ');
        if (what && !await ask(`Delete the folder "${f.name}"? Its ${what} move to ${up ? `"${L.folderById(up).name}"` : '"Not in a folder"'}. No files are deleted.`)) return;
        for (const i of files) i.folder = up;
        for (const s of subs) s.parent = up;
        L.folders = L.folders.filter(x => x !== f);
        closed.delete(id); saveClosed();
        await L.save(); L.redraw();
      };
      // Files picked from the computer go straight into this folder (beside the canvas, on a canvas's page).
      const addHere = () => chooseFiles(files => addFiles(L, files, id, o.canvas || null));
      const more = moreMenu([['Add files here…', addHere], ['+ Folder inside', () => newFolder(L, id)], ['Rename', rename], ['Delete folder', remove, true]], `More for the folder ${f.name}`);
      more.classList.add('res-folder-more');
      head.append(more);
      head.addEventListener('dragstart', e => { e.stopPropagation(); e.dataTransfer.setData(FOLDER_TYPE, L.key + '#' + id); e.dataTransfer.effectAllowed = 'move'; sec.classList.add('dragging'); });
      head.addEventListener('dragend', () => sec.classList.remove('dragging'));
      sec.append(head);
    }
    if (!shut) {
      const files = L.filesIn(id, filter), subs = L.subfolders(id).filter(s => !narrowed(o) || L.countAll(s.id, filter) > 0);
      if (o.sort) files.sort(o.sort);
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
      } else if (t.includes(RES_TYPE) && key !== L.key) {
        // A classroom's file dropped into Your resources: a copy goes in this folder.
        const SL = L === R && libByKey(key), si = SL && SL.byId(oid);
        if (si) await toResources(SL, si, id);
        // A resource dropped into a classroom's files: a copy goes in this folder.
        else if (L !== R && key === R.key && R.byId(oid)) await resToClass(L, R.byId(oid), id, o.canvas);
        return;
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
    // What can be done with it, behind ⋯: tags, rename, keep as a resource, unstack, move to a folder, remove.
    const remove = async () => {
      const n = partsOf(it).length;
      if (L === R) {
        if (!await ask(`Remove "${it.name}"${n > 1 ? ` (a stack of ${n} files)` : ''} from your resources?${partsOf(it).some(p => p.from) ? ' Files from a classroom stay in that classroom, if it is still there.' : ''}`)) return;
      } else if (!await ask(`Delete "${it.name}"${n > 1 ? ` (a stack of ${n} files)` : ''} from this classroom's folder for good? Anything already on a board stays there.${resOfItem(L, it) ? ' Your copy in resources stays too.' : ''}`)) return;
      await dropItem(L, it);
      await L.save(); L.redraw();
    };
    const move = elWith('select', { 'aria-label': `Folder for ${it.name}`, class: 'more-select' },
      el('option', { value: '' }, 'Not in a folder'), ...L.folderList().map(({ f, depth }) => el('option', { value: f.id }, '  '.repeat(depth) + f.name)));
    move.value = L.folderOf(it) || '';
    move.addEventListener('change', async () => { closeMenus(); it.folder = move.value || null; await L.save(); L.redraw(); });
    const items = [['Tags', () => openPreview(L, it)], ...(isClip(it) ? [] : [['Edit in resource maker', () => editInMaker(L, it)]]), ['Rename', () => renameItem(L, it)]];
    if (L !== R) {
      const on = !!resOfItem(L, it);
      items.push([on ? 'Take out of resources' : 'Keep as a resource', async () => {
        try { await setItemResource(L, it, !on); } catch { toast('Could not copy that file.', 4000); }
        L.redraw();
      }]);
    }
    if (isStack(it)) items.push(['Unstack', () => unstack(L, it)]);
    items.push(elWith('label', { class: 'more-item more-pick' }, move));
    items.push([L === R ? 'Remove from resources' : 'Delete this file', remove, true]);
    const more = moreMenu(items, `More for ${it.name}`);
    more.classList.add('res-more');
    li.append(el('span', { class: 'drag', 'aria-hidden': 'true' }, '⠿'), th, main);
    acts.append(el('span', { class: 'muted file-size' }, placeOf(L, it)));
    if (!isClip(it)) acts.append(qtCheck(L, it));
    if (L !== R && resOfItem(L, it)) acts.append(el('span', { class: 'res-kept', title: 'A copy is with your resources' }, 'Resource'));
    li.append(more);
    return li;
  }
  async function newFolder(L, parent = null) {
    const n = (await askText(parent ? `Name the new folder inside "${L.folderById(parent).name}"` : 'Name the new folder', '') || '').trim().slice(0, 60);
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
    if (!$('#res-view').hidden) return { L: R, text: 'Drop pictures or PDFs to add them to your resources.' };
    if (current && !$('#class-view').hidden) return { L: classLibs.get(current.code), text: `Drop pictures or PDFs to add them to ${nameOf(current)}.` };
    if (current && shownCanvas && !$('#canvas-view').hidden) return { L: classLibs.get(current.code), canvas: shownCanvas.id, text: `Drop pictures or PDFs to add them to this whiteboard.` };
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
  // Your resources: questions cut from files live in Tagged questions, not here.
  function renderResources() {
    const v = stView('res'), sorter = stSorter(v);
    mountLib(R, { box: $('#res-folders'), q: $('#res-q'), none: $('#res-none'), pool: 'home-res', keepQ: true,
      filter: it => !isClip(it) && stMatch({ ...v, q: '' }, R, it), narrow: !!(v.code || v.qt), sort: (a, b) => sorter({ it: a }, { it: b }) });
    $('#str-n').textContent = String(R.items.filter(it => !isClip(it)).length);
  }
  // ---------- Resources: three stations, the tagged questions, and making a resource ----------
  // Canvas files: every file from every classroom. Your resources: the folders of resources (drag files in). Work
  // station: files being worked on now (sorted by when they were put there). Each has search, a classroom, a sort,
  // and "Questions tagged" (ticked on a file once its questions have been cut out and tagged).
  const clipOrder = r => (r.clipOf && r.clipOf.order != null ? r.clipOf.order : r.added || 0);
  const clipsOf = (L, it) => R.items.filter(r => r.clipOf && r.clipOf.lib === L.key && r.clipOf.id === it.id).sort((a, b) => clipOrder(a) - clipOrder(b));
  // A question: cut out of a file (clipOf), or a skill-check problem kept for the question bank (qOf).
  const isClip = it => !!(it.clipOf || it.qOf);
  // The classroom a file came from ('' for one from your computer, or made here).
  function codeOf(L, it, depth = 0) {
    if (L !== R) return L.c.code;
    const p = partsOf(it).find(x => x.from && x.from.code);
    if (p) return p.from.code;
    if (it.clipOf && depth < 3) {
      const SL = libByKey(it.clipOf.lib), si = SL && SL.byId(it.clipOf.id);
      if (si) return codeOf(SL, si, depth + 1);
      if (it.clipOf.lib.startsWith('c:')) return it.clipOf.lib.slice(2);
    }
    return '';
  }
  const typeOf = it => (isClip(it) ? 'question' : isStack(it) ? 'stack' : isPdfName(partsOf(it)[0].file || '') ? 'pdf' : 'picture');
  const TYPE_ORDER = { pdf: 0, picture: 1, stack: 2, question: 3 };
  const stView = k => ({ q: $('#' + k + '-q').value, code: $('#' + k + '-class').value, sort: $('#' + k + '-sort').value, qt: $('#' + k + '-qt').value });
  function stMatch(v, L, it) {
    if (v.code && codeOf(L, it) !== v.code) return false;
    if (v.qt === 'yes' && !it.qtag) return false;
    if (v.qt === 'no' && it.qtag) return false;
    return !v.q.trim() || libMatches(L, it, v.q);
  }
  // Entries are { L, it } (and at: when it went into the work station); when says which time to sort by.
  const stSorter = (v, when = e => e.it.added || 0) => (a, b) =>
    v.sort === 'name' ? byName(a.it, b.it)
      : v.sort === 'type' ? TYPE_ORDER[typeOf(a.it)] - TYPE_ORDER[typeOf(b.it)] || byName(a.it, b.it)
        : v.sort === 'old' ? when(a) - when(b) : when(b) - when(a);
  function fillClassPicks() {
    const list = [...classrooms.values()].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    for (const k of ['stf', 'res', 'stw']) {
      const sel = $('#' + k + '-class'), was = sel.value;
      sel.replaceChildren(el('option', { value: '' }, 'All classrooms'), ...list.map(c => el('option', { value: c.code }, nameOf(c))));
      sel.value = list.some(c => c.code === was) ? was : '';
    }
  }
  // "Questions tagged": ticked once a file's questions are all cut out and tagged.
  function qtCheck(L, it) {
    const lab = el('label', { class: 'qt-check' + (it.qtag ? ' on' : ''), title: 'Tick once every question in this file is tagged' });
    const box = el('input', { type: 'checkbox' });
    box.checked = !!it.qtag;
    box.addEventListener('change', async () => {
      if (box.checked) it.qtag = true; else delete it.qtag;
      lab.classList.toggle('on', box.checked);
      await L.save();
      renderStationsSoon();
    });
    lab.append(box, el('span', {}, 'Questions tagged'));
    return lab;
  }
  const toResources = (L, it, folder = null) => setItemResource(L, it, true, { quiet: true, folder }).catch(() => toast('Could not copy that file.', 4000));
  const inWork = (L, it) => MAIN.work.some(w => w.lib === L.key && w.id === it.id);
  function toWork(L, it) {
    if (inWork(L, it)) { toast(`"${it.name}" is already in the work station.`, 2500); return; }
    MAIN.work.push({ lib: L.key, id: it.id, at: Date.now() });
    saveSoon(MAIN); renderStationsSoon();
  }
  async function unwork(L, it) {
    MAIN.work = MAIN.work.filter(w => !(w.lib === L.key && w.id === it.id));
    saveSoon(MAIN); renderStationsSoon();
    // Kept only for the work station: now it goes for good.
    if (L === R && R.held.includes(it)) {
      R.held = R.held.filter(i => i !== it);
      dropThumb(R, it);
      await R.forgetFiles(partsOf(it));
      await R.save();
    }
  }
  const isHeld = (L, it) => L === R && R.held.includes(it);
  async function unhold(it) {
    R.held = R.held.filter(i => i !== it);
    R.items.push(it);
    await R.save(); R.redraw(); renderStationsSoon();
    toast(`"${it.name}" is back in Your resources.`, 2500);
  }
  // One file in Canvas files or the work station.
  function stRow(L, it, keep, o = {}) {
    const li = el('li', { class: 'st-item', draggable: 'true' });
    li.addEventListener('dragstart', e => { draggingRes = { L, it }; e.dataTransfer.setData(RES_TYPE, L.key + '#' + it.id); e.dataTransfer.effectAllowed = 'copyMove'; li.classList.add('dragging'); });
    li.addEventListener('dragend', () => { draggingRes = null; li.classList.remove('dragging'); });
    const pic = el('button', { type: 'button', class: 'st-pic file-thumb', title: `Open ${it.name}`, 'aria-label': `Open ${it.name}` });
    thumbInto(pic, L, it, keep);
    pic.addEventListener('click', () => openPreview(L, it));
    const name = el('button', { type: 'button', class: 'st-name', title: it.name }, it.name);
    name.addEventListener('click', () => openPreview(L, it));
    const c = classrooms.get(codeOf(L, it)), qs = clipsOf(L, it).length;
    const info = elWith('div', { class: 'st-info' }, name,
      el('span', { class: 'st-meta' }, [isHeld(L, it) ? 'Only in the work station' : c ? nameOf(c) : L === R ? 'Your resources' : '', L === R ? '' : placeOf(L, it)].filter(Boolean).join(' · ')),
      el('span', { class: 'st-meta' }, whenText(it.added || Date.now()) + (qs ? ` · ${qs} question${qs > 1 ? 's' : ''}` : '')));
    const side = el('div', { class: 'st-side' });
    info.append(side);
    if (L !== R && resOfItem(L, it)) side.append(el('span', { class: 'res-kept', title: 'A copy is in Your resources' }, 'Resource'));
    side.append(qtCheck(L, it));
    const items = [['Open', () => openPreview(L, it)], ['Edit in resource maker', () => editInMaker(L, it)], ['Rename', () => renameItem(L, it).then(ok => ok && renderStationsSoon())]];
    if (L !== R && !resOfItem(L, it)) items.push(['Add to Your resources', () => toResources(L, it)]);
    if (isHeld(L, it)) items.push(['Put back in Your resources', () => unhold(it)]);
    if (o.work) items.push([isHeld(L, it) ? 'Take out of the work station (deletes it)' : 'Take out of the work station', async () => {
      if (isHeld(L, it) && !await ask(`"${it.name}" is no longer in Your resources, so taking it out of the work station deletes it. Go ahead?`)) return;
      unwork(L, it);
    }]);
    else if (!inWork(L, it)) items.push(['Add to the work station', () => toWork(L, it)]);
    li.append(pic, info, moreMenu(items, `More for ${it.name}`));
    return li;
  }
  // A box that takes a file dragged from a station or a library.
  function dropZone(box, take) {
    const ok = e => [...e.dataTransfer.types].includes(RES_TYPE);
    box.addEventListener('dragover', e => { if (!ok(e)) return; e.preventDefault(); box.classList.add('drop-here'); });
    box.addEventListener('dragleave', e => { if (!box.contains(e.relatedTarget)) box.classList.remove('drop-here'); });
    box.addEventListener('drop', e => {
      box.classList.remove('drop-here');
      if (!ok(e)) return;
      e.preventDefault(); e.stopPropagation();
      const [key, id] = String(e.dataTransfer.getData(RES_TYPE)).split('#'), L = libByKey(key), it = L && L.byId(id);
      if (it) take(L, it);
    });
  }
  function drawStation(k, rows, n, none) {
    $('#' + k + '-list').replaceChildren(...rows);
    $('#' + k + '-n').textContent = String(n);
    const p = $('#' + k + '-none');
    p.hidden = rows.length > 0;
    p.textContent = none;
  }
  let stRun = 0, stTimer = 0;
  function renderStationsSoon() { clearTimeout(stTimer); stTimer = setTimeout(renderStations, 60); }
  async function renderStations() {
    if ($('#res-view').hidden) return;
    const run = ++stRun, libs = [];
    for (const c of classrooms.values()) {
      if (c.archived) continue;
      try { libs.push(await classLib(c, true)); } catch { /* a classroom whose files can't be read */ }
    }
    if (run !== stRun) return;
    fillClassPicks();
    // Canvas files
    let v = stView('stf'), keep = urlPool('st-files');
    const all = libs.flatMap(L => L.items.map(it => ({ L, it })));
    const files = all.filter(e => stMatch(v, e.L, e.it)).sort(stSorter(v));
    drawStation('stf', files.slice(0, 300).map(e => stRow(e.L, e.it, keep)), files.length, all.length ? 'Nothing matches.' : 'No files yet.');
    // Work station
    v = stView('stw'); keep = urlPool('st-work');
    const work = MAIN.work.map(w => { const L = libByKey(w.lib), it = L && L.byId(w.id); return it ? { L, it, at: w.at } : null; }).filter(Boolean);
    const shown = work.filter(e => stMatch(v, e.L, e.it)).sort(stSorter(v, e => e.at));
    drawStation('stw', shown.map(e => stRow(e.L, e.it, keep, { work: true })), shown.length, work.length ? 'Nothing matches.' : "Drag files you're working on here.");
    renderResources();
    drawResCanvases();
    renderBank();
    renderKeep();
  }
  function wireStations() {
    for (const k of ['stf', 'stw']) {
      let t;
      $('#' + k + '-q').addEventListener('input', () => { clearTimeout(t); t = setTimeout(renderStationsSoon, 150); });
      for (const x of ['class', 'sort', 'qt']) $('#' + k + '-' + x).addEventListener('change', renderStationsSoon);
    }
    for (const x of ['class', 'sort', 'qt']) $('#res-' + x).addEventListener('change', renderResources);
    dropZone($('#st-work'), toWork);
    dropZone($('#st-res'), (L, it) => { if (L !== R) toResources(L, it); });
    wireBank();
    wireMaker();
  }

  // ---------- Tagged questions: every question cut out of a file, filtered by tags ----------
  const Q_TYPE = 'application/x-rtn-question';
  let qbTags = [], qbMode = localStorage.getItem('rtn-teach-qb-mode') === 'or' ? 'or' : 'and';
  // Questions with all the chosen tags (or any of them, with Any): the ones with more of them come first.
  const qbHas = (r, want, mode) => {
    const n = tagsOf(r).filter(t => want.includes(tagKey(t))).length;
    return !want.length || (mode === 'or' ? n > 0 : new Set(tagsOf(r).map(tagKey).filter(k => want.includes(k))).size === new Set(want).size);
  };
  async function renderBank() {
    const all = R.items.filter(isClip), want = qbTags.map(tagKey), hits = r => tagsOf(r).filter(t => want.includes(tagKey(t))).length;
    const list = all.filter(r => qbHas(r, want, qbMode)).sort((a, b) => hits(b) - hits(a) || (b.added || 0) - (a.added || 0));
    $('#qb-mode').hidden = qbTags.length < 2;
    for (const b of $$('#qb-mode button')) b.setAttribute('aria-pressed', String(b.dataset.mode === qbMode));
    $('#qb-n').textContent = String(list.length);
    const chips = $('#qb-chips');
    chips.hidden = !qbTags.length;
    chips.replaceChildren(...qbTags.map(t => {
      const c = el('span', { class: 'tag-chip' }, t);
      const x = el('button', { type: 'button', 'aria-label': `Stop filtering by ${t}`, title: 'Remove' }, '×');
      x.addEventListener('click', () => { qbTags = qbTags.filter(v => v !== t); renderBank(); });
      c.append(x);
      return c;
    }));
    const none = $('#qb-none');
    none.hidden = list.length > 0;
    none.textContent = all.length ? (qbMode === 'or' ? 'No question has any of these tags.' : 'No question has all of these tags.') : 'Open a file and press Tag questions.';
    const run = ++qbRun, keep = urlPool('qbank');
    const cards = await Promise.all(list.map(r => qCard(r, keep)));
    if (run !== qbRun) return;
    qbCards = cards;
    qbLayout();
  }
  let qbRun = 0, qbCards = [];
  // A mosaic that scrolls sideways: questions stack in columns as tall as the window, and each column is as wide as it
  // needs to be for its questions (each keeps its shape) to fill that height. Columns hold as many questions as keeps
  // them near a comfortable width, so wide questions stack three or four high and a whole page stands alone.
  const QB_GAP = 14, QB_PAD = 20, QB_EXTRA = QB_PAD + 6 + 18 + 6 + 24;   // a card's frame, name line and tag line
  function qbLayout() {
    const row = $('#qb-row'), cs = qbCards;
    const H = Math.max(160, row.clientHeight - 18), T = Math.max(300, Math.min(900, H * 0.95)), cols = [];
    for (let i = 0; i < cs.length;) {
      let best = null, inv = 0;
      for (let n = 1; i + n <= cs.length && n <= 8; n++) {
        inv += 1 / cs[i + n - 1].a;
        const room = H - n * QB_EXTRA - (n - 1) * QB_GAP;
        if (room < n * 50) break;                              // too small to read
        const w = room / inv, score = Math.abs(Math.log(w / T));
        if (!best || score < best.score) best = { n, w, score };
      }
      if (!best) best = { n: 1, w: Math.max(120, (H - QB_EXTRA) * cs[i].a) };
      // The last few can't fill a column: they stay a sensible width rather than stretch.
      cols.push({ cards: cs.slice(i, i + best.n), w: Math.round(Math.min(best.w, T * 1.6)) });
      i += best.n;
    }
    row.replaceChildren(...cols.map(c => {
      const col = el('div', { class: 'qb-col' });
      col.style.width = c.w + QB_PAD + 'px';
      for (const k of c.cards) {
        if (k.img) { k.img.style.width = c.w + 'px'; k.img.style.height = Math.round(c.w / k.a) + 'px'; }
        col.append(k.node);
      }
      return col;
    }));
  }
  // The window's height is yours: drag the bar under it (or use the arrow keys on it). Kept on this computer.
  function wireBankSize() {
    const box = $('#qbank'), grip = $('#qb-grip'), KEY = 'rtn-teach-qb-h';
    const set = h => { h = Math.round(Math.max(280, Math.min(2400, h))); box.style.setProperty('--qb-h', h + 'px'); grip.setAttribute('aria-valuenow', String(h)); return h; };
    set(Number(localStorage.getItem(KEY)) || 640);
    const keepH = () => localStorage.setItem(KEY, String(parseInt(box.style.getPropertyValue('--qb-h'), 10)));
    grip.addEventListener('pointerdown', e => {
      if (e.button) return;
      e.preventDefault();
      const y0 = e.clientY, h0 = box.getBoundingClientRect().height;
      try { grip.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
      grip.classList.add('on');
      const move = m => set(h0 + m.clientY - y0);
      const up = () => { grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); grip.classList.remove('on'); keepH(); };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
    grip.addEventListener('keydown', e => {
      const d = { ArrowUp: -40, ArrowDown: 40 }[e.key];
      if (!d) return;
      e.preventDefault();
      set(box.getBoundingClientRect().height + d); keepH();
    });
    let raf = 0, lastH = 0;
    new ResizeObserver(() => {
      const h = $('#qb-row').clientHeight;
      if (h === lastH) return;
      lastH = h;
      cancelAnimationFrame(raf); raf = requestAnimationFrame(qbLayout);
    }).observe($('#qb-row'));
  }
  async function qCard(r, keep) {
    const card = el('div', { class: 'qb-card', draggable: 'true' });
    card.addEventListener('dragstart', e => { e.dataTransfer.setData(Q_TYPE, r.id); e.dataTransfer.effectAllowed = 'copy'; card.classList.add('dragging'); });
    card.addEventListener('dragend', () => card.classList.remove('dragging'));
    const pic = el('button', { type: 'button', class: 'qb-pic', title: `Open ${r.name}`, 'aria-label': `Open ${r.name}` });
    pic.addEventListener('click', () => openClipSource(r));
    let a = 2, img = null;
    const f = await R.file(partsOf(r)[0]);
    if (f) {
      img = el('img', { src: keep(URL.createObjectURL(f)), alt: r.name, draggable: 'false' });
      try { await img.decode(); a = (img.naturalWidth || 600) / (img.naturalHeight || 300); } catch { /* the usual shape */ }
      pic.append(img);
    }
    const tags = el('div', { class: 'qb-tags' });
    for (const t of tagsOf(r)) {
      const b = el('button', { type: 'button', class: 'res-tag', title: `Only questions tagged "${t}"` }, t);
      b.addEventListener('click', () => qbAdd(t));
      tags.append(b);
    }
    if (!tagsOf(r).length) tags.append(el('span', { class: 'qb-untagged' }, 'No tags yet'));
    card.append(pic, el('p', { class: 'qb-name', title: r.name }, r.name), tags);
    return { node: card, img, a };
  }
  // A question opens in its file, with Tag questions on and the question chosen.
  async function libFor(key) {
    const c = String(key).startsWith('c:') && classrooms.get(key.slice(2));
    return libByKey(key) || (c ? await classLib(c) : null);
  }
  async function openClipSource(r) {
    if (!r.clipOf) { openPreview(R, r); return; }          // kept from a skill check: it is its own file
    const SL = await libFor(r.clipOf.lib);
    const si = SL && SL.byId(r.clipOf.id);
    if (!si) { openPreview(R, r); return; }
    await openPreview(SL, si, r.clipOf.part || 0);
    qMode(true);
    showClip(r);
  }
  function qbAdd(t) {
    if (!qbTags.some(x => tagKey(x) === tagKey(t))) qbTags.push(t);
    $('#qb-q').value = '';
    renderBank(); qbSuggest();
  }
  function qbSuggest() {
    const q = tagKey($('#qb-q').value), box = $('#qb-sug'), used = new Map();
    for (const r of R.items) if (isClip(r)) for (const t of tagsOf(r)) {
      const k = tagKey(t);
      if (!qbTags.some(x => tagKey(x) === k)) used.set(k, { tag: t, n: ((used.get(k) || {}).n || 0) + 1 });
    }
    const hits = [...used.values()].filter(e => !q || tagKey(e.tag).includes(q))
      .sort((a, b) => (tagKey(a.tag).startsWith(q) ? 0 : 1) - (tagKey(b.tag).startsWith(q) ? 0 : 1) || b.n - a.n || a.tag.localeCompare(b.tag)).slice(0, 12);
    box.replaceChildren(...hits.map((e, i) => {
      const b = el('button', { type: 'button', class: 'qb-opt' + (i === 0 && q ? ' hi' : ''), role: 'option', tabindex: '-1' }, e.tag);
      b.append(el('span', {}, String(e.n)));
      b.addEventListener('mousedown', ev => { ev.preventDefault(); qbAdd(e.tag); });
      return b;
    }));
    box.hidden = !hits.length || document.activeElement !== $('#qb-q');
    $('#qb-q').setAttribute('aria-expanded', String(!box.hidden));
  }
  function wireBank() {
    wireBankSize();
    for (const b of $$('#qb-mode button')) b.addEventListener('click', () => { qbMode = b.dataset.mode; localStorage.setItem('rtn-teach-qb-mode', qbMode); renderBank(); });
    wireKeep();
    const q = $('#qb-q');
    q.addEventListener('input', qbSuggest);
    q.addEventListener('focus', qbSuggest);
    q.addEventListener('blur', () => { $('#qb-sug').hidden = true; q.setAttribute('aria-expanded', 'false'); });
    q.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const b = $('#qb-sug .qb-opt');
        if (b && q.value.trim()) qbAdd(b.firstChild.textContent);
      } else if (e.key === 'Backspace' && !q.value && qbTags.length) { qbTags.pop(); renderBank(); qbSuggest(); }
      else if (e.key === 'Escape') { q.value = ''; q.blur(); }
    });
  }

  // ---------- Skill-check problems: go through them one at a time, keep a problem for the question bank or discard it ----------
  // Every classroom's problems (newest first) that haven't been kept or discarded yet. Keeping copies the problem's
  // picture into your resources as a question, with its tags. Discarding only takes it off this list: the skill check
  // stays in the classroom's Skills and Insights.
  let qkAt = null, qkRun = 0;
  async function keepList() {
    const out = [];
    for (const c of [...classrooms.values()].filter(c => !c.archived)) {
      const S = await skillsOf(c);
      for (const k of S.checks) if (!k.qb) out.push({ c, k });
    }
    return out.sort((a, b) => String(b.k.date || '').localeCompare(String(a.k.date || '')) || (b.k.created || 0) - (a.k.created || 0));
  }
  async function renderKeep() {
    const run = ++qkRun, list = await keepList();
    if (run !== qkRun) return;
    const body = $('#qk-body');
    $('#qk-n').textContent = String(list.length);
    $('#qk-none').hidden = list.length > 0;
    body.hidden = !list.length;
    if (!list.length) { body.replaceChildren(); return; }
    let i = list.findIndex(e => e.k.id === qkAt);
    if (i < 0) i = 0;
    const { c, k } = list[i];
    qkAt = k.id;
    const n = countSteps(k);
    const pic = el('button', { type: 'button', class: 'qk-pic', title: 'See it larger' });
    pic.append(picImg(c, k.pic, 'The problem'));
    pic.addEventListener('click', () => bigPic(c, k.pic, 'The problem', k.note));
    const tags = el('div', { class: 'qk-tags' });
    if (k.tags.length) for (const t of k.tags) tags.append(el('span', { class: 'res-tag' }, t));
    else tags.append(el('span', { class: 'muted' }, 'No problem tag yet: it can be tagged once it is in the question bank.'));
    const prev = el('button', { type: 'button', class: 'chip', 'aria-label': 'Previous problem' }, '‹');
    const next = el('button', { type: 'button', class: 'chip', 'aria-label': 'Next problem' }, '›');
    prev.disabled = i === 0; next.disabled = i === list.length - 1;
    prev.addEventListener('click', () => { qkAt = list[i - 1].k.id; renderKeep(); });
    next.addEventListener('click', () => { qkAt = list[i + 1].k.id; renderKeep(); });
    const keep = el('button', { type: 'button', class: 'btn' }, 'Add to the question bank');
    const skip = el('button', { type: 'button', class: 'btn btn-outline' }, 'Discard');
    const after = () => { qkAt = (list[i + 1] || list[i - 1] || { k: {} }).k.id || null; renderKeep(); };
    keep.addEventListener('click', async () => {
      keep.disabled = skip.disabled = true;
      try { await keepCheck(c, k); toast('Added to your question bank.', 2000); after(); }
      catch { keep.disabled = skip.disabled = false; toast('Could not copy that problem into your resources.', 4000); }
    });
    skip.addEventListener('click', async () => { k.qb = 'no'; await saveSkills(c); after(); });
    body.replaceChildren(
      elWith('div', { class: 'qk-nav' }, prev, el('span', { class: 'qk-pos' }, `${i + 1} of ${list.length}`), next),
      pic,
      elWith('div', { class: 'qk-meta' }, el('strong', {}, nameOf(c)), el('span', { class: 'muted' }, ` · ${dayText(k.date)} · ${n.ok} correct · ${n.fix} corrected · ${n.miss} mistake${n.miss === 1 ? '' : 's'}`)),
      tags,
      elWith('div', { class: 'qk-acts' }, keep, skip));
  }
  async function keepCheck(c, k) {
    const f = await (await (await dirIn(await skillsDir(c), 'pics')).getFileHandle(k.pic)).getFile();
    const d = await dirPath('resources');
    const ext = (/\.[a-z0-9]{2,5}$/i.exec(k.pic) || ['.png'])[0];
    const file = await freeName(d, `${nameOf(c)} problem ${k.date || isoDay()}${ext}`);
    await writeFile(d, file, f);
    R.items.push({ id: B.randCode(8), folder: null, added: Date.now(), file, name: `${nameOf(c)} · problem · ${dayText(k.date)}`, size: f.size,
      tags: k.tags.slice(), qOf: { code: c.code, id: k.id } });
    await R.save(); R.redraw();
    k.qb = 'kept';
    await saveSkills(c);
    renderBank();
  }
  function wireKeep() { /* drawn with the Resources page (renderKeep) */ }

  // ---------- Make a resource: letter-size pages of questions and text, saved as a PDF ----------
  // Questions are dragged in from Tagged questions; each can be moved and resized (it keeps its shape). Text boxes
  // are typed into. Saved, every page becomes a picture in a PDF, kept in Your resources with every question's tags.
  const PW = 612, PH = 792, TXT_PAD = 4, TXT_LH = 1.35;
  let mkSel = null, mkK = 1;
  const mkSave = () => saveSoon(MAIN);
  // Pages sit side by side and scroll sideways, as big as the window's height allows.
  const PAGE_TYPE = 'application/x-rtn-page';
  function renderMaker() {
    const d = MAIN.build, box = $('#mk-pages');
    $('#mk-start').hidden = !!d;
    $('#mk-acts').hidden = !d;
    box.hidden = !d;
    $('#mk-h').textContent = d ? d.name : 'Make a resource';
    if (!d) { box.replaceChildren(); urlPool('maker'); return; }
    const sx = box.scrollLeft;
    mkK = Math.min(1.15, Math.max(0.5, (innerHeight - 230) / PH));
    const k = mkK, keep = urlPool('maker');
    box.replaceChildren(...d.pages.map((pg, pi) => {
      const page = el('div', { class: 'mk-page' });
      page.style.width = PW * k + 'px';
      page.style.height = PH * k + 'px';
      page._pg = pg;
      if (pg.bg) {
        const bg = el('img', { class: 'mk-bg', alt: '', draggable: 'false' });
        page.append(bg);
        mkBgBlob(pg.bg).then(blob => { if (blob) bg.src = keep(URL.createObjectURL(blob)); else page.append(el('span', { class: 'mk-gone mk-bg-gone' }, 'This page\u2019s file is gone.')); });
      }
      for (const e of pg.els) page.append(mkEl(e, pg, k, keep));
      page.addEventListener('pointerdown', ev => { mkPg = pg; if (ev.target === page || ev.target.classList.contains('mk-bg')) { mkSel = null; mkMark(); } });
      page.addEventListener('dragover', ev => { if ([...ev.dataTransfer.types].includes(Q_TYPE)) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; page.classList.add('drop-here'); } });
      page.addEventListener('dragleave', ev => { if (!page.contains(ev.relatedTarget)) page.classList.remove('drop-here'); });
      page.addEventListener('drop', async ev => {
        page.classList.remove('drop-here');
        const id = ev.dataTransfer.getData(Q_TYPE), r = id && R.byId(id);
        if (!r) return;
        ev.preventDefault(); ev.stopPropagation();
        const rect = page.getBoundingClientRect(), px = (ev.clientX - rect.left) / k, py = (ev.clientY - rect.top) / k;
        const size = await picSize(r);
        // About as big as it was on its page (a PDF page is cut at 1600 across), and never off the paper.
        let w = Math.min(PW - 72, Math.max(140, size.w * PW / 1600)), h = w * size.h / size.w;
        if (h > PH - 72) { h = PH - 72; w = h * size.w / size.h; }
        const e = { k: 'q', id, x: Math.max(0, Math.min(PW - w, px - w / 2)), y: Math.max(0, Math.min(PH - h, py - 20)), w, h };
        pg.els.push(e); mkSel = e;
        mkSave(); renderMaker();
      });
      // The page's own bar: drag it to put the page somewhere else; ⋯ moves, copies, adds or removes pages.
      const grab = elWith('span', { class: 'mk-grab', draggable: 'true', title: 'Drag to move this page' }, el('span', { class: 'drag', 'aria-hidden': 'true' }, '⠿'), el('span', {}, `Page ${pi + 1}`));
      const move = to => { const [m] = d.pages.splice(pi, 1); d.pages.splice(to, 0, m); mkSave(); renderMaker(); };
      const items = [];
      if (pi > 0) items.push(['Move left', () => move(pi - 1)]);
      if (pi < d.pages.length - 1) items.push(['Move right', () => move(pi + 1)]);
      items.push(['Copy this page', () => { d.pages.splice(pi + 1, 0, JSON.parse(JSON.stringify(pg))); mkSave(); renderMaker(); }]);
      if (mkClipboard) items.push(['Paste here', () => mkPaste(pg)]);
      items.push(['Add a blank page after', () => { d.pages.splice(pi + 1, 0, { els: [] }); mkSave(); renderMaker(); }]);
      if (d.pages.length > 1) items.push(['Remove page', async () => {
        if ((pg.els.length || pg.bg) && !await ask(`Remove page ${pi + 1} and everything on it?`)) return;
        d.pages.splice(pi, 1); mkSave(); renderMaker();
      }, true]);
      const head = elWith('div', { class: 'mk-page-head' }, grab, moreMenu(items, `More for page ${pi + 1}`));
      const sheet = elWith('div', { class: 'mk-sheet' }, head, page);
      grab.addEventListener('dragstart', ev => { ev.dataTransfer.setData(PAGE_TYPE, String(pi)); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setDragImage(sheet, 30, 14); sheet.classList.add('dragging'); });
      grab.addEventListener('dragend', () => sheet.classList.remove('dragging'));
      const side = ev => (ev.clientX < sheet.getBoundingClientRect().left + sheet.offsetWidth / 2 ? 'before' : 'after');
      sheet.addEventListener('dragover', ev => {
        if (![...ev.dataTransfer.types].includes(PAGE_TYPE)) return;
        ev.preventDefault(); ev.dataTransfer.dropEffect = 'move';
        const sd = side(ev);
        sheet.classList.toggle('drop-before', sd === 'before'); sheet.classList.toggle('drop-after', sd === 'after');
      });
      sheet.addEventListener('dragleave', ev => { if (!sheet.contains(ev.relatedTarget)) sheet.classList.remove('drop-before', 'drop-after'); });
      sheet.addEventListener('drop', ev => {
        sheet.classList.remove('drop-before', 'drop-after');
        if (![...ev.dataTransfer.types].includes(PAGE_TYPE)) return;
        ev.preventDefault();
        const from = Number(ev.dataTransfer.getData(PAGE_TYPE));
        let to = pi + (side(ev) === 'after' ? 1 : 0);
        if (!(from >= 0) || from === to || from + 1 === to) return;
        if (from < to) to--;
        const [m] = d.pages.splice(from, 1); d.pages.splice(to, 0, m); mkSave(); renderMaker();
      });
      return sheet;
    }));
    box.scrollLeft = sx;
  }
  // A page's background, when a file is being edited: a PDF's page or a picture, kept while the maker is open.
  const mkBgs = new Map(), mkBgFiles = new Map();
  function mkBgBlob(bg) {
    const k = [bg.lib, bg.id, bg.part || 0, bg.page || 0].join('#');
    if (!mkBgs.has(k)) mkBgs.set(k, (async () => {
      const fk = [bg.lib, bg.id, bg.part || 0].join('#');
      if (!mkBgFiles.has(fk)) mkBgFiles.set(fk, (async () => {
        const L = await libFor(bg.lib), it = L && L.byId(bg.id), part = it && partsOf(it)[bg.part || 0];
        return part ? { f: await L.file(part), pdf: isPdfName(part.file) } : null;
      })());
      const src = await mkBgFiles.get(fk);
      if (!src || !src.f) return null;
      return src.pdf ? (await B.pdfPage(src.f, bg.page || 0, 1700)).blob : src.f;
    })().catch(() => null));
    return mkBgs.get(k);
  }
  // Edit in resource maker: every page of the file becomes a page here, with the file as its background; questions and
  // text go on top. Saving makes a new PDF in Your resources; the file itself doesn't change.
  async function editInMaker(L, it) {
    if (MAIN.build && !await ask(`Open "${it.name}" in the resource maker? "${MAIN.build.name}" is there now and will be thrown away.`)) return;
    toast('Opening it in the resource maker…', 30000);
    mkBgs.clear(); mkBgFiles.clear();
    try {
      const pages = [];
      for (const [pi, part] of partsOf(it).entries()) {
        if (!isPdfName(part.file)) { pages.push({ bg: { lib: L.key, id: it.id, part: pi, page: 0 }, els: [] }); continue; }
        const f = await L.file(part);
        if (!f) continue;
        const n = (await B.pdfPage(f, 0, 1700)).pages;
        for (let p = 0; p < n; p++) pages.push({ bg: { lib: L.key, id: it.id, part: pi, page: p }, els: [] });
      }
      if (!pages.length) { toast('Could not open that file.', 4000); return; }
      MAIN.build = { name: it.name.replace(/\.pdf$/i, ''), from: { lib: L.key, id: it.id }, pages }; mkSel = null;
      mkSave();
      if ($('#preview').open) $('#preview').close();
      if ($('#res-view').hidden) showResources(); else renderMaker();
      toast(`"${it.name}" is in the resource maker: ${pages.length} page${pages.length > 1 ? 's' : ''}.`, 3000);
      requestAnimationFrame(() => $('#maker').scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch { toast('Could not open that file.', 4000); }
  }
  function picSize(r) {
    return R.file(partsOf(r)[0]).then(f => new Promise(res => {
      if (!f) { res({ w: 800, h: 300 }); return; }
      const u = URL.createObjectURL(f), im = new Image();
      im.onload = () => { res({ w: im.naturalWidth || 800, h: im.naturalHeight || 300 }); URL.revokeObjectURL(u); };
      im.onerror = () => { res({ w: 800, h: 300 }); URL.revokeObjectURL(u); };
      im.src = u;
    }));
  }
  // A question or a text box on a page. Chosen, it has a small bar above it: Crop (questions), Copy and Cut.
  // Drag it to move it, onto another page too; drag its corner to resize it. Cropping shows the whole question
  // faintly, with a handle on each side to drag in or back out.
  const NOCROP = { l: 0, t: 0, r: 0, b: 0 };
  let mkCrop = null, mkClipboard = null, mkPg = null;
  function mkEl(e, pg, k, keep) {
    const n = el('div', { class: 'mk-el ' + (e.k === 'q' ? 'mk-q' : 'mk-t') + (mkSel === e ? ' on' : '') + (mkCrop === e ? ' cropping' : '') });
    n._mk = e;
    let img = null, ghost = null;
    const place = () => {
      n.style.left = e.x * k + 'px'; n.style.top = e.y * k + 'px'; n.style.width = e.w * k + 'px';
      if (e.k === 'q') n.style.height = e.h * k + 'px';
      n.classList.toggle('tools-below', e.y * k < 44);
      if (img) {
        const c = e.crop || NOCROP, fw = e.w / (1 - c.l - c.r), fh = e.h / (1 - c.t - c.b);
        for (const m of [img, ghost]) {
          m.style.width = fw * k + 'px'; m.style.height = fh * k + 'px';
          m.style.left = -c.l * fw * k + 'px'; m.style.top = -c.t * fh * k + 'px';
        }
      }
    };
    const tools = el('div', { class: 'mk-tools' });
    const tool = (text, run) => { const b = el('button', { type: 'button', class: 'mk-tool' }, text); b.addEventListener('click', run); tools.append(b); return b; };
    if (e.k === 'q') {
      const r = R.byId(e.id);
      if (r) {
        const clip = el('div', { class: 'mk-clip' });
        img = el('img', { alt: r.name, draggable: 'false' });
        ghost = el('img', { class: 'mk-ghost', alt: '', draggable: 'false' });
        clip.append(img);
        n.append(ghost, clip);
        R.file(partsOf(r)[0]).then(f => { if (f) img.src = ghost.src = keep(URL.createObjectURL(f)); });
      } else n.append(el('span', { class: 'mk-gone' }, 'This question was deleted.'));
      const cb = tool(mkCrop === e ? 'Done cropping' : 'Crop', () => { mkCrop = mkCrop === e ? null : e; mkSel = e; mkMark(); });
      cb.classList.add('mk-crop-btn');
      for (const side of ['n', 'e', 's', 'w']) n.append(el('span', { class: 'mk-ch mk-ch-' + side, 'data-side': side, title: 'Drag to crop' }));
    } else {
      const t = el('div', { class: 'mk-txt', contenteditable: 'plaintext-only', spellcheck: 'true', 'aria-label': 'Text box' });
      t.textContent = e.text || '';
      t.style.fontSize = (e.size || 14) * k + 'px';
      t.style.padding = TXT_PAD * k + 'px';
      t.addEventListener('input', () => { e.text = t.innerText; mkSave(); });
      n.append(el('div', { class: 'mk-grip', title: 'Drag to move' }), t);
    }
    tool('Copy', () => mkCopy(e, false));
    tool('Cut', () => mkCopy(e, true));
    place();
    const x = el('button', { type: 'button', class: 'mk-x', 'aria-label': 'Remove from the page', title: 'Remove' }, '×');
    x.addEventListener('click', () => mkRemove(e));
    const sz = el('span', { class: 'mk-size', title: 'Drag to resize' });
    n.append(tools, x, sz);
    n.addEventListener('dblclick', ev => { if (e.k === 'q' && !ev.target.closest('.mk-tools')) { mkCrop = mkCrop === e ? null : e; mkSel = e; mkMark(); } });
    n.addEventListener('pointerdown', ev => {
      if (ev.button || ev.target.closest('.mk-x, .mk-tools')) return;
      mkSel = e; mkPg = pg; mkMark();
      if (ev.target.closest('.mk-txt')) return;            // typing in it
      ev.preventDefault();
      const side = ev.target.dataset && ev.target.dataset.side, resize = ev.target === sz, moving = !side && !resize;
      const sx = ev.clientX, sy = ev.clientY, o = { ...e }, c0 = { ...(e.crop || NOCROP) };
      const fw = o.w / (1 - c0.l - c0.r), fh = (o.h || 1) / (1 - c0.t - c0.b), MIN = 0.04, hOf = () => (e.k === 'q' ? e.h : 24);
      const box = $('#mk-pages'), sl0 = box.scrollLeft, page = n.parentElement, sheet = page.parentElement;
      let last = ev, auto = 0;
      try { n.setPointerCapture(ev.pointerId); } catch { /* not a live pointer */ }
      if (moving) { page.classList.add('mk-moving'); sheet.classList.add('lifted'); }
      const apply = () => {
        const dx = (last.clientX - sx + (moving ? box.scrollLeft - sl0 : 0)) / k, dy = (last.clientY - sy) / k;
        if (side) {
          const c = { ...c0 };
          if (side === 'w') { c.l = Math.max(0, c0.l - o.x / fw, Math.min(c0.l + dx / fw, 1 - c0.r - MIN)); e.x = o.x + (c.l - c0.l) * fw; }
          if (side === 'e') c.r = Math.max(0, c0.r - (PW - o.x - o.w) / fw, Math.min(c0.r - dx / fw, 1 - c0.l - MIN));
          if (side === 'n') { c.t = Math.max(0, c0.t - o.y / fh, Math.min(c0.t + dy / fh, 1 - c0.b - MIN)); e.y = o.y + (c.t - c0.t) * fh; }
          if (side === 's') c.b = Math.max(0, c0.b - (PH - o.y - o.h) / fh, Math.min(c0.b - dy / fh, 1 - c0.t - MIN));
          e.w = (1 - c.l - c.r) * fw; e.h = (1 - c.t - c.b) * fh;
          e.crop = c.l || c.t || c.r || c.b ? c : undefined;
        } else if (resize) {
          e.w = Math.max(40, Math.min(PW - e.x, o.w + dx));
          if (e.k === 'q') { e.h = e.w * o.h / o.w; if (e.y + e.h > PH) { e.h = PH - e.y; e.w = e.h * o.w / o.h; } }
        } else { e.x = o.x + dx; e.y = o.y + dy; }      // free while dragging: it may go to another page
        place();
      };
      // Dragging near the sides of the pages scrolls them, to reach another page.
      const roll = () => {
        auto = 0;
        const b = box.getBoundingClientRect(), v = last.clientX < b.left + 70 ? -16 : last.clientX > b.right - 70 ? 16 : 0;
        if (!v) return;
        box.scrollLeft += v; apply();
        auto = requestAnimationFrame(roll);
      };
      const move = m => { last = m; apply(); if (moving && !auto) auto = requestAnimationFrame(roll); };
      const up = () => {
        n.removeEventListener('pointermove', move); n.removeEventListener('pointerup', up); n.removeEventListener('pointercancel', up);
        cancelAnimationFrame(auto);
        let other = null;
        if (moving) {
          page.classList.remove('mk-moving'); sheet.classList.remove('lifted');
          // Let go over another page: it goes on that page, where it was dropped.
          const r = n.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + Math.min(r.height / 2, 30);
          other = [...$$('#mk-pages .mk-page')].find(p => { const b = p.getBoundingClientRect(); return p !== page && cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom; }) || null;
          if (other) {
            const b = other.getBoundingClientRect();
            e.x = (r.left - b.left) / k; e.y = (r.top - b.top) / k;
            pg.els.splice(pg.els.indexOf(e), 1); other._pg.els.push(e); mkPg = other._pg;
          }
          e.x = Math.max(0, Math.min(PW - e.w, e.x));
          e.y = Math.max(0, Math.min(PH - hOf(), e.y));
        }
        mkSave();
        if (other) renderMaker(); else place();
      };
      n.addEventListener('pointermove', move);
      n.addEventListener('pointerup', up);
      n.addEventListener('pointercancel', up);
    });
    return n;
  }
  // Copy and Cut keep a question or text box to paste (Ctrl+C, Ctrl+X, Ctrl+V work too). Paste puts it on the page
  // last worked on, or on the page whose ⋯ said Paste here.
  function mkCopy(e, cut) {
    mkClipboard = JSON.parse(JSON.stringify(e));
    $('#mk-paste').disabled = false;
    if (cut) mkRemove(e); else toast('Copied. Paste puts it on the page you\u2019re working on.', 2200);
  }
  function mkPaste(pg) {
    const d = MAIN.build;
    if (!d || !mkClipboard) return;
    if (!pg) pg = d.pages.find(p => p.els.includes(mkSel)) || (d.pages.includes(mkPg) ? mkPg : d.pages[0]);
    const e = JSON.parse(JSON.stringify(mkClipboard));
    // On top of one just like it: a little down and to the right, so both show.
    while (pg.els.some(v => Math.abs(v.x - e.x) < 2 && Math.abs(v.y - e.y) < 2)) { e.x += 18; e.y += 18; }
    e.x = Math.max(0, Math.min(PW - e.w, e.x));
    e.y = Math.max(0, Math.min(PH - (e.k === 'q' ? e.h : 24), e.y));
    pg.els.push(e); mkSel = e; mkPg = pg; mkCrop = null;
    mkSave(); renderMaker();
  }
  function wireDragScroll() {
    let vy = 0, vx = 0, seen = 0, raf = 0, page = null, pages = null;
    const speed = (d, zone) => (d < zone ? Math.ceil(((zone - d) / zone) * 26) : 0);
    const tick = () => {
      raf = 0;
      if (performance.now() - seen > 200 || (!vy && !vx)) return;
      if (vy && page) page.scrollTop += vy;
      if (vx && pages) pages.scrollLeft += vx;
      raf = requestAnimationFrame(tick);
    };
    document.addEventListener('dragover', e => {
      const t = [...e.dataTransfer.types];
      if (!t.includes(Q_TYPE) && !t.includes(PAGE_TYPE)) return;
      page = $('#res-view').closest('.detail') || document.scrollingElement;
      const r = page.getBoundingClientRect(), top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight), zone = 110;
      vy = speed(e.clientY - top, zone) ? -speed(e.clientY - top, zone) : speed(bottom - e.clientY, zone);
      pages = $('#mk-pages');
      vx = 0;
      if (!pages.hidden) {
        const p = pages.getBoundingClientRect();
        if (e.clientY >= p.top && e.clientY <= p.bottom) vx = speed(e.clientX - p.left, 90) ? -speed(e.clientX - p.left, 90) : speed(p.right - e.clientX, 90);
      }
      seen = performance.now();
      if (!raf && (vy || vx)) raf = requestAnimationFrame(tick);
    });
    const stop = () => { vy = vx = 0; };
    document.addEventListener('drop', stop);
    document.addEventListener('dragend', stop);
  }
  function mkMark() {
    if (mkCrop && mkCrop !== mkSel) mkCrop = null;
    for (const n of $$('#mk-pages .mk-el')) {
      n.classList.toggle('on', n._mk === mkSel);
      n.classList.toggle('cropping', n._mk === mkCrop);
      const b = n.querySelector('.mk-crop-btn');
      if (b) b.textContent = n._mk === mkCrop ? 'Done cropping' : 'Crop';
    }
  }
  function mkRemove(e) {
    for (const pg of (MAIN.build || { pages: [] }).pages) { const i = pg.els.indexOf(e); if (i >= 0) pg.els.splice(i, 1); }
    if (mkSel === e) mkSel = null;
    if (mkCrop === e) mkCrop = null;
    mkSave(); renderMaker();
  }
  // Text on the PDF's page: the same font, size and wrapping as in its box.
  function drawText(x, e, S) {
    const size = (e.size || 14) * S, lh = size * TXT_LH, maxW = (e.w - 2 * TXT_PAD) * S;
    x.fillStyle = '#1d1b2e';
    x.font = `${size}px "Segoe UI", system-ui, Arial, sans-serif`;
    x.textBaseline = 'top';
    let y = (e.y + TXT_PAD) * S + (lh - size) / 2;
    const left = (e.x + TXT_PAD) * S;
    for (const para of String(e.text || '').split('\n')) {
      let line = '';
      for (const word of para.split(/(\s+)/)) {
        const tryLine = line + word;
        if (line && x.measureText(tryLine.trimEnd()).width > maxW) { x.fillText(line.trimEnd(), left, y); y += lh; line = word.trimStart(); }
        else line = tryLine;
      }
      x.fillText(line.trimEnd(), left, y);
      y += lh;
    }
  }
  async function mkSavePdf() {
    const d = MAIN.build;
    if (!d) return;
    const els = d.pages.flatMap(p => p.els);
    if (!d.pages.some(p => p.bg) && !els.some(e => (e.k === 'q' && R.byId(e.id)) || (e.k === 't' && (e.text || '').trim()))) { toast('Put a question or some text on a page first.', 3000); return; }
    const btn = $('#mk-save');
    btn.disabled = true;
    toast('Making the PDF…', 60000);
    try {
      const W = 1700, S = W / PW, pages = [];
      for (const pg of d.pages) {
        const c = document.createElement('canvas');
        c.width = W; c.height = Math.round(PH * S);
        const x = c.getContext('2d');
        x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
        // The file's page, as big as fits on the paper, in the middle.
        const bgb = pg.bg && await mkBgBlob(pg.bg);
        if (bgb) {
          const bmp = await createImageBitmap(bgb), f = Math.min(c.width / bmp.width, c.height / bmp.height);
          x.drawImage(bmp, (c.width - bmp.width * f) / 2, (c.height - bmp.height * f) / 2, bmp.width * f, bmp.height * f);
          bmp.close();
        }
        for (const e of pg.els) {
          if (e.k === 't') { drawText(x, e, S); continue; }
          const r = R.byId(e.id), f = r && await R.file(partsOf(r)[0]);
          if (!f) continue;
          const bmp = await createImageBitmap(f), c = e.crop || NOCROP;
          x.drawImage(bmp, c.l * bmp.width, c.t * bmp.height, (1 - c.l - c.r) * bmp.width, (1 - c.t - c.b) * bmp.height, e.x * S, e.y * S, e.w * S, e.h * S);
          bmp.close();
        }
        const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
        pages.push({ w: c.width, h: c.height, bytes: new Uint8Array(await blob.arrayBuffer()) });
      }
      const pdf = B.imagesPdf(pages), dir = await dirPath('resources');
      const file = await freeName(dir, (d.name || 'Resource') + '.pdf');
      await writeFile(dir, file, pdf);
      // Every tag any of its questions has, and the edited file's own.
      const tags = [], src = d.from && (await libFor(d.from.lib).catch(() => null)), si = src && src.byId(d.from.id);
      if (si) for (const t of tagsOf(si)) if (!tags.some(v => tagKey(v) === tagKey(t))) tags.push(t);
      for (const e of els) if (e.k === 'q') { const r = R.byId(e.id); if (r) for (const t of tagsOf(r)) if (!tags.some(v => tagKey(v) === tagKey(t))) tags.push(t); }
      const it = { id: B.randCode(8), folder: null, added: Date.now(), file, name: d.name || file, named: true, size: pdf.size, pages: pages.length, made: true };
      if (tags.length) it.tags = tags;
      R.items.push(it);
      await R.save(); R.redraw();
      MAIN.build = null; mkSel = null; saveSoon(MAIN);
      renderMaker(); renderStationsSoon();
      toast(`Saved "${it.name}" to Your resources${tags.length ? `, with ${tags.length} tag${tags.length > 1 ? 's' : ''}` : ''}.`, 4000);
    } catch { toast('Could not make that PDF.', 5000); }
    finally { btn.disabled = false; }
  }
  function wireMaker() {
    $('#mk-new').addEventListener('click', async () => {
      const name = (await askText('Name the new resource') || '').trim().slice(0, 80);
      if (!name) return;
      MAIN.build = { name, pages: [{ els: [] }] }; mkSel = null;
      mkSave(); renderMaker();
      $('#maker').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('#mk-rename').addEventListener('click', async () => {
      const d = MAIN.build, name = d && (await askText('Name this resource', d.name) || '').trim().slice(0, 80);
      if (name) { d.name = name; mkSave(); renderMaker(); }
    });
    $('#mk-discard').addEventListener('click', async () => {
      if (!MAIN.build || !await ask(`Throw away "${MAIN.build.name}"? Its questions stay in Tagged questions${MAIN.build.from ? ', and the file you were editing stays as it was' : ''}.`)) return;
      MAIN.build = null; mkSel = null; mkSave(); renderMaker();
    });
    $('#mk-add-page').addEventListener('click', () => {
      MAIN.build.pages.push({ els: [] }); mkSave(); renderMaker();
      const sheets = $$('#mk-pages .mk-sheet');
      sheets[sheets.length - 1].scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    });
    $('#mk-add-text').addEventListener('click', () => {
      const d = MAIN.build, pg = d.pages.find(p => p.els.includes(mkSel)) || d.pages[d.pages.length - 1];
      const e = { k: 't', text: '', x: 54, y: Math.min(PH - 60, 54 + pg.els.filter(v => v.k === 't').length * 40), w: 320, size: 14 };
      pg.els.push(e); mkSel = e;
      mkSave(); renderMaker();
      const n = [...$$('#mk-pages .mk-el')].find(v => v._mk === e);
      if (n) n.querySelector('.mk-txt').focus();
    });
    $('#mk-save').addEventListener('click', mkSavePdf);
    wireDragScroll();
    $('#mk-paste').addEventListener('click', () => mkPaste());
    // Delete (or Backspace) takes off what's chosen; Ctrl+C, Ctrl+X and Ctrl+V copy, cut and paste it; Enter or Esc
    // ends cropping. Not while typing in something.
    document.addEventListener('keydown', e => {
      if (!MAIN.build || $('#res-view').hidden || $('#preview').open) return;
      if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]')) return;
      const key = e.key.toLowerCase(), ctl = (e.ctrlKey || e.metaKey) && !e.altKey;
      if (ctl && key === 'v' && mkClipboard) { e.preventDefault(); mkPaste(); return; }
      if (!mkSel) return;
      if (ctl && (key === 'c' || key === 'x')) { e.preventDefault(); mkCopy(mkSel, key === 'x'); }
      else if (mkCrop && (e.key === 'Enter' || e.key === 'Escape')) { e.preventDefault(); mkCrop = null; mkMark(); }
      else if (['Delete', 'Backspace'].includes(e.key)) { e.preventDefault(); mkRemove(mkSel); }
    });
    let rt;
    addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (!$('#res-view').hidden && MAIN.build) renderMaker(); }, 150); });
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

  // A classroom's Resources section: your resources (not the questions), and canvases kept as resources.
  function renderClassRes() {
    // narrow: false, so a folder just made here shows while it's still empty.
    mountLib(R, { box: $('#cv-res-files'), q: $('#cv-res-q'), none: $('#cv-res-none'), pool: 'class-res', keepQ: false, narrow: false, filter: it => !isClip(it) });
    drawResCanvases();
  }
  // A copy of a resource in a classroom: in its own files (or beside a canvas), in folder, with the resource's tags.
  async function resToClass(L, r, folder = null, canvas = null) {
    const c = L.c;
    try {
      const d = await partDir(c.code, canvas, true), parts = [];
      for (const p of partsOf(r)) {
        const f = await R.file(p);
        if (!f) continue;
        const name = await freeName(d, p.name || p.file);
        await writeFile(d, name, f);
        parts.push({ file: name, name: p.name || p.file, size: f.size, canvas: canvas || null, ...(p.pick ? { pick: p.pick } : {}) });
      }
      if (!parts.length) { toast("That resource's file is missing from your folder.", 4000); return; }
      const it = { id: B.randCode(8), folder: folder || null, added: Date.now() };
      setParts(L, it, parts);
      if (r.named || !isStack(r)) { it.name = r.name; if (r.named) it.named = true; }
      if (r.qtag) it.qtag = true;
      if (tagsOf(r).length) it.tags = tagsOf(r).slice();
      L.items.push(it);
      await L.save(); L.redraw();
      toast(`Copied "${it.name}" into ${nameOf(c)}'s files.`, 3000);
    } catch { toast('Could not copy that resource.', 4000); }
  }

  // ---------- lessons: canvases for designing a lesson ----------
  // A lesson canvas is a canvas kept in resources (Classroom Data/resource-canvases/<id>), so it can be dragged into any
  // classroom's Canvases. It opens on the same board, with no students: in their place, a Classrooms panel to look at
  // any classroom's canvases, files and skills while designing.
  function showLessons() { showPage('lessons-view', { lessons: '' }); renderLessons(); }
  const lessonOrder = () => [...R.canvases].sort((a, b) => (b.updated || b.added || 0) - (a.updated || a.added || 0));
  function renderLessons() {
    if ($('#lessons-view').hidden) return;
    const keep = urlPool('lessons');
    const list = lessonOrder();
    $('#lesson-list').replaceChildren(...list.map(z => {
      const li = el('li', { class: 'res-cv' });
      const a = el('a', { class: 'canvas-card', href: `teach.html?lesson=${encodeURIComponent(z.id)}&open`, title: `Open ${z.name}` });
      a.addEventListener('click', e => { if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; e.preventDefault(); openLesson(z.id); });
      const th = el('span', { class: 'cc-thumb' });
      resCanvasDir(z.id, false).then(d => dirIn(d, 'pages', false)).then(d => d.getFileHandle('page-01.webp')).then(h => h.getFile())
        .then(f => th.append(el('img', { alt: '', src: keep(URL.createObjectURL(f)) }))).catch(() => {});
      a.append(th, el('span', { class: 'cc-name' }, z.name),
        el('span', { class: 'cc-meta' }, `${z.pages || 1} page${(z.pages || 1) > 1 ? 's' : ''} · ${z.updated ? 'edited ' + whenText(z.updated) : 'saved ' + dateText(z.added || Date.now())}`));
      const more = moreMenu([
        ['Rename', async () => { const n = (await askText('Name', z.name) || '').trim().slice(0, 60); if (n) { z.name = n; await R.save(); renderLessons(); } }],
        ['Remove', async () => {
          if (!await ask(`Remove the lesson whiteboard "${z.name}"? It goes from Lessons and Resources. Whiteboards already started from it in a classroom stay.`)) return;
          R.canvases = R.canvases.filter(x => x !== z);
          await R.save();
          (await dirPath('resource-canvases')).removeEntry(z.id, { recursive: true }).catch(() => {});
          renderLessons();
        }, true],
      ], `More for ${z.name}`);
      more.classList.add('res-cv-more');
      li.append(a, more);
      return li;
    }));
    $('#lesson-none').hidden = list.length > 0;
  }
  async function newLesson() {
    const day = `Lesson ${dateText(Date.now())}`;
    let name = day, n = 2;
    while (R.canvases.some(z => z.name === name)) name = `${day} (${n++})`;
    const rid = B.randCode(8), d = await resCanvasDir(rid);
    await writeJson(d, 'info.json', { name, created: Date.now(), updated: Date.now(), pages: 1 });
    R.canvases.push({ id: rid, name, pages: 1, added: Date.now(), updated: Date.now(), lesson: true });
    await R.save();
    await openLesson(rid);
  }
  let boardLesson = null;                  // the lesson canvas open on the board
  async function openLesson(rid) {
    const z = R.canvases.find(x => x.id === rid);
    if (!z) { toast('That lesson whiteboard is gone.'); showLessons(); return; }
    loading(true);
    try {
      const d = await resCanvasDir(rid, false);
      const info = await readJson(d, 'info.json', { name: z.name, created: z.added || Date.now() });
      info.name = z.name;
      $('#cv-load-name').textContent = z.name;
      const board = await readJson(d, 'board.json', null);
      const state = board ? await loadPictures(d, board) : {};
      startLesson(z, d, info, state);
    } catch (err) { console.error('Opening a lesson whiteboard:', err); toast('Could not open that lesson whiteboard.', 5000); $('#dash').hidden = false; showLessons(); } finally { loading(false); }
  }
  function startLesson(z, d, info, state) {
    boardLesson = z;
    boardCanvas = 'lesson:' + z.id;
    setUrl({ lesson: z.id, open: '' });
    $('#dash').hidden = true;
    document.title = `${z.name} | Lesson`;
    const written = new Set();
    B.host({
      prefs: { ...MAIN.settings },
      solo: true,
      room: 'L' + z.id,
      title: z.name,
      canvas: `lesson/${z.id}`,
      data: state,
      backLabel: '← Lessons',
      save: (st, thumbs) => saveBoard(null, d, info, st, thumbs, written, z),
      upload: f => saveUpload(d, f),
      pdfFile: async ref => {
        if (ref.startsWith('up:')) return (await (await dirIn(d, 'uploads', false)).getFileHandle(ref.slice(3))).getFile();
        if (ref.startsWith('res:')) return partFile(ref.slice(4));
        return null;
      },
      picked: (ref, pages) => {
        if (!ref.startsWith('res:')) return;
        for (const it of R.items) for (const p of partsOf(it)) if (p.file === ref.slice(4)) { if (p.pick !== pages) { setPick(it, p, pages); R.save(); } return; }
      },
      back: () => { location.href = `${location.pathname}?lessons`; },
    });
    // Its panels: your resources, and the Classrooms panel (where the students' panel would be).
    boardClass = { name: z.name, code: '', actions: [], lesson: true };
    buildLibrary(null);
    buildClassViewer(z);
    wireBoardDrop();
    layoutPanels();
  }

  // The Classrooms panel on a lesson canvas: pick a classroom, then look at its canvases (page by page), its files and
  // its skills. Look only: nothing comes across. "Enter this canvas" opens it; its back button comes back here.
  function buildClassViewer(z) {
    PANELS.push('cls-panel');
    const { panel, setOpen } = sidePanel(boardClass, 'cls-panel', 'Classrooms', 'Look at a classroom', '<div class="lv-body"></div>');
    $('.sp-class', panel).textContent = 'Look at any classroom while you plan. Nothing here changes it.';
    const body = $('.lv-body', panel);
    let cls = null, tab = 'canvases';
    const keep = () => urlPool('lv-panel');
    const draw = async () => {
      const pool = keep();
      if (!cls) {
        const list = [...classrooms.values()].filter(c => !c.archived).sort((a, b) => b.updated - a.updated);
        const ul = el('ul', { class: 'lv-classes' });
        for (const c of list) {
          const b = el('button', { type: 'button', class: 'lv-class' });
          const dot = el('span', { class: 'class-dot' });
          dot.style.setProperty('--dot', DOTS[[...c.code].reduce((h, ch) => h * 31 + ch.charCodeAt(0) >>> 0, 7) % DOTS.length]);
          b.append(dot, el('span', { class: 'lv-class-name' }, nameOf(c)), el('span', { class: 'lv-class-when' }, whenText(c.updated)));
          b.addEventListener('click', () => { cls = c; tab = 'canvases'; draw(); });
          const li = el('li');
          li.append(b);
          ul.append(li);
        }
        body.replaceChildren(list.length ? ul : el('p', { class: 'muted' }, 'No classrooms yet.'));
        return;
      }
      const c = cls;
      const back = el('button', { type: 'button', class: 'link-btn lv-back' }, '← All classrooms');
      back.addEventListener('click', () => { cls = null; draw(); });
      const tabs = el('div', { class: 'set-seg lv-tabs', role: 'group', 'aria-label': 'Show' });
      for (const [k, n] of [['canvases', 'Whiteboards'], ['files', 'Files'], ['skills', 'Skills']]) {
        const b = el('button', { type: 'button', 'aria-pressed': String(tab === k) }, n);
        b.addEventListener('click', () => { tab = k; draw(); });
        tabs.append(b);
      }
      const box = el('div', { class: 'lv-tab' });
      body.replaceChildren(back, el('h3', { class: 'lv-h' }, nameOf(c)), tabs, box);
      if (tab === 'canvases') {
        const list = await listCanvases(c.code);
        if (cls !== c || tab !== 'canvases') return;
        if (!list.length) { box.append(el('p', { class: 'muted' }, 'No whiteboards yet.')); return; }
        const ul = el('ul', { class: 'lv-canvases' });
        for (const zc of list) {
          const b = el('button', { type: 'button', class: 'canvas-card lv-cv', title: `Look at ${zc.name}` });
          const th = el('span', { class: 'cc-thumb' });
          firstPage(c.code, zc.id).then(u => { if (u) th.append(el('img', { alt: '', src: pool(u) })); });
          b.append(th, el('span', { class: 'cc-name' }, zc.name), el('span', { class: 'cc-meta' }, `${whenText(zc.updated || Date.now())} · ${zc.pages || 1} page${(zc.pages || 1) > 1 ? 's' : ''}`));
          b.addEventListener('click', () => lookAtCanvas(c, zc, z));
          const li = el('li');
          li.append(b);
          ul.append(li);
        }
        box.append(ul);
      } else if (tab === 'files') {
        const L = await classLib(c);
        if (cls !== c || tab !== 'files') return;
        const items = L.items.filter(it => !isClip(it));
        if (!items.length) { box.append(el('p', { class: 'muted' }, 'No files yet.')); return; }
        box.append(el('p', { class: 'muted lv-tip' }, 'Click one to page through it.'));
        const ul = el('ul', { class: 'rp-items' });
        for (const it of items) {
          const b = el('button', { type: 'button', class: 'rp-item', title: `Look at ${it.name}` });
          const th = el('span', { class: 'rp-thumb' });
          thumbInto(th, L, it, pool);
          b.append(th, el('span', { class: 'rp-name' }, it.name));
          b.addEventListener('click', () => openPreview(L, it));
          const li = el('li');
          li.append(b);
          ul.append(li);
        }
        box.append(ul);
      } else {
        const S = await skillsOf(c);
        if (cls !== c || tab !== 'skills') return;
        // Strengths, growths and weaknesses, then each skill with how its steps went, then the problems themselves.
        const traits = el('div', { class: 'lv-traits' });
        const stats = traitStats(S, cutOf(c));
        for (const [k, n] of [['str', 'Strengths'], ['grow', 'Growing'], ['weak', 'Weaknesses']]) {
          const list = traitTags(c, k, stats);
          if (!list.length) continue;
          traits.append(el('h4', {}, n), elWith('p', { class: 'lv-trait' }, list.join(', ')));
        }
        if (traits.childNodes.length) box.append(traits);
        const rows = skillRows(S.checks);
        if (rows.length) {
          box.append(el('h4', {}, 'Skills'));
          const ul = el('ul', { class: 'in-skills lv-skills' });
          for (const r of rows.sort((a, b) => b.total - a.total)) ul.append(skillRow(r, false));
          box.append(ul);
        }
        const checks = S.checks.slice().sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        if (checks.length) {
          box.append(el('h4', {}, 'Problems'));
          const ul = el('ul', { class: 'sk-list' });
          for (const k of checks) ul.append(checkCard(c, k, () => bigPic(c, k.pic, '')));
          box.append(ul);
        }
        if (!traits.childNodes.length && !rows.length && !checks.length) box.append(el('p', { class: 'muted' }, 'No skill checks or strengths yet.'));
      }
    };
    $('#cls-panel-btn').addEventListener('click', () => { if (!panel.hidden) draw(); });
    draw();
    setOpen(innerWidth > 700);
  }
  // One of a classroom's canvases, page by page, from its page pictures.
  let lvAt = null;                         // { c, zc, z, pg, n }
  async function lookAtCanvas(c, zc, z) {
    let n = zc.pages || 1;
    try { const d = await dirIn(await canvasDir(c.code, zc.id), 'pages', false); n = 0; for (const { name } of await listDir(d)) if (/^page-\d+\.webp$/.test(name)) n++; } catch { n = 0; }
    lvAt = { c, zc, z, pg: 0, n };
    $('#lv-title').textContent = `${nameOf(c)} · ${zc.name}`;
    lvDraw();
    if (!$('#lv-dlg').open) $('#lv-dlg').showModal();
  }
  async function lvDraw() {
    const a = lvAt;
    if (!a) return;
    const img = $('#lv-img'), keep = urlPool('lv-dlg');
    img.removeAttribute('src');
    $('#lv-none').hidden = a.n > 0;
    img.hidden = !a.n;
    $('#lv-page').textContent = a.n ? `Page ${a.pg + 1} of ${a.n}` : '';
    $('#lv-prev').disabled = a.pg <= 0;
    $('#lv-next').disabled = a.pg >= a.n - 1;
    if (!a.n) return;
    try {
      const d = await dirIn(await canvasDir(a.c.code, a.zc.id), 'pages', false);
      const f = await (await d.getFileHandle(`page-${String(a.pg + 1).padStart(2, '0')}.webp`)).getFile();
      if (lvAt === a) img.src = keep(URL.createObjectURL(f));
    } catch { /* that page has no picture yet */ }
  }
  function wireLessonViewer() {
    const step = d => { if (!lvAt) return; lvAt.pg = Math.max(0, Math.min(lvAt.n - 1, lvAt.pg + d)); lvDraw(); };
    $('#lv-prev').addEventListener('click', () => step(-1));
    $('#lv-next').addEventListener('click', () => step(1));
    $('#lv-dlg').addEventListener('keydown', e => { if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); });
    $('#lv-close').addEventListener('click', () => $('#lv-dlg').close());
    $('#lv-dlg').addEventListener('click', e => { if (e.target === $('#lv-dlg')) $('#lv-dlg').close(); });
    $('#lv-dlg').addEventListener('close', () => { lvAt = null; urlPool('lv-dlg'); });
    // Enter it: the lesson is saved, the classroom's canvas opens, and its back button comes back to the lesson.
    $('#lv-enter').addEventListener('click', async () => {
      const a = lvAt;
      if (!a) return;
      $('#lv-dlg').close();
      try { await B.saveNow(); } catch { /* the lesson keeps its last save */ }
      location.href = `teach.html?c=${encodeURIComponent(a.c.code)}&canvas=${encodeURIComponent(a.zc.id)}&open&from=${encodeURIComponent(a.z.id)}`;
    });
  }

  // ---------- skills, added up (Insights, and a classroom's Skills on a lesson canvas) ----------
  // For each tag: how its steps went. A step counts for its own tags and its problem's tags (once each).
  // recent: steps of problems in the last 4 weeks; before: the ones before that.
  const RECENT_DAYS = 28;
  function skillRows(checks) {
    const cut = isoDay(Date.now() - RECENT_DAYS * 86400000), m = new Map();
    const blank = tag => ({ tag, ok: 0, fix: 0, miss: 0, total: 0, early: { ok: 0, n: 0 }, late: { ok: 0, n: 0 }, last: '' });
    for (const k of checks) {
      const recent = (k.date || '') >= cut;
      for (const s of k.steps) {
        const tags = new Map();
        for (const t of [...k.tags, ...s.tags]) tags.set(tagKey(t), t);
        for (const [key, t] of tags) {
          if (!m.has(key)) m.set(key, blank(t));
          const r = m.get(key);
          r[s.kind]++; r.total++;
          const half = recent ? r.late : r.early;
          half.n++; if (s.kind === 'ok') half.ok++;
          if ((k.date || '') > r.last) r.last = k.date || '';
        }
      }
    }
    return [...m.values()];
  }
  const pctOf = (a, b) => Math.round((a / Math.max(1, b)) * 100);
  // How a skill is going: correct share now, and against before the last 4 weeks when both have a few steps.
  function trendOf(r) {
    if (r.early.n < 3 || r.late.n < 3) return null;
    return pctOf(r.late.ok, r.late.n) - pctOf(r.early.ok, r.early.n);
  }
  function skillRow(r, withTrend) {
    const li = el('li', { class: 'in-skill' });
    const bar = el('span', { class: 'sk-bar in-bar', title: `${r.tag}: ${r.ok} correct, ${r.fix} corrected, ${r.miss} mistakes` });
    for (const kind of ['ok', 'fix', 'miss']) if (r[kind]) bar.append(el('span', { class: KINDS[kind][1], style: `flex:${r[kind]}` }));
    const t = withTrend ? trendOf(r) : null;
    const tr = t == null ? el('span', { class: 'in-trend muted' }, withTrend ? '—' : '')
      : el('span', { class: 'in-trend' + (t > 0 ? ' up' : t < 0 ? ' down' : ''), title: `Correct steps: ${pctOf(r.early.ok, r.early.n)}% before the last 4 weeks, ${pctOf(r.late.ok, r.late.n)}% in them` },
        t > 0 ? `↑ ${t} pts` : t < 0 ? `↓ ${-t} pts` : 'Same');
    li.append(el('strong', { class: 'in-tag' }, r.tag), bar, el('span', { class: 'in-pc' }, `${pctOf(r.ok, r.total)}% correct`), el('span', { class: 'in-n muted' }, `${r.total} step${r.total === 1 ? '' : 's'}`));
    if (withTrend) li.append(tr);
    return li;
  }

  // ---------- time on the site ----------
  // Every 15 seconds the tab is in front, the part of the site showing gets 15 seconds. Kept by day in this browser
  // (rtn-time), and copied into the folder (time.json) every few minutes, so it survives a cleared browser.
  const TIME_KEY = 'rtn-time', TIME_TICK = 15000;
  const SECTIONS = ['Home', 'Classrooms', 'Canvases', 'Lessons', 'Resources', 'Tags', 'Insights', 'Settings'];
  function sectionNow() {
    if ($('#dash').hidden) return boardLesson ? 'Lessons' : boardCanvas ? 'Canvases' : null;
    const on = id => !$('#' + id).hidden;
    if (on('home')) return 'Home';
    if (on('class-view') || on('class-none') || on('canvas-view')) return 'Classrooms';
    if (on('lessons-view')) return 'Lessons';
    if (on('res-view')) return 'Resources';
    if (on('tags-view')) return 'Tags';
    if (on('insights-view')) return 'Insights';
    if (on('settings-view')) return 'Settings';
    return null;
  }
  const timeLoad = () => { try { const j = JSON.parse(localStorage.getItem(TIME_KEY) || '{}'); return j && typeof j === 'object' ? j : {}; } catch { return {}; } };
  let timeLast = Date.now();
  function timeTick() {
    const t = Date.now(), gone = Math.min(t - timeLast, TIME_TICK + 5000);
    timeLast = t;
    if (document.hidden || !data) return;
    const s = sectionNow();
    if (!s) return;
    const all = timeLoad(), day = isoDay(t);
    all[day] = all[day] || {};
    all[day][s] = Math.round((all[day][s] || 0) + gone / 1000);
    try { localStorage.setItem(TIME_KEY, JSON.stringify(all)); } catch { /* full: skip */ }
  }
  // The folder's copy and this browser's, put together: for each day and part, the larger.
  async function timeSync() {
    if (!data) return;
    const file = await readJson(data, 'time.json', {}) || {}, mine = timeLoad();
    let changed = false;
    for (const [day, o] of Object.entries(file)) for (const [s, v] of Object.entries(o || {})) {
      if (!mine[day]) mine[day] = {};
      if ((mine[day][s] || 0) < v) { mine[day][s] = v; }
    }
    for (const [day, o] of Object.entries(mine)) for (const [s, v] of Object.entries(o)) if (!file[day] || (file[day][s] || 0) < v) changed = true;
    try { localStorage.setItem(TIME_KEY, JSON.stringify(mine)); } catch { /* fine */ }
    if (changed) await writeJson(data, 'time.json', mine).catch(() => {});
  }
  let timeOn = false;
  function startTimeKeeping() {
    timeLast = Date.now();
    setInterval(timeTick, TIME_TICK);
    document.addEventListener('visibilitychange', () => { if (document.hidden) timeTick(); else timeLast = Date.now(); });
    timeSync().catch(() => {});
    setInterval(() => timeSync().catch(() => {}), 5 * 60000);
    addEventListener('pagehide', () => timeTick());
  }

  // ---------- Insights (the lightbulb): lessons, skills and time ----------
  function showInsights() { showPage('insights-view', { insights: '' }); timeTick(); renderInsights(); }
  const weekStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
  const shortDay = t => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
  const hrs = s => { const m = Math.round(s / 60); return s > 0 && m < 1 ? 'under 1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`; };
  // Lessons taught: one for each day a classroom had its lesson bar started.
  function lessonDays(only) {
    const out = [];
    for (const c of classrooms.values()) {
      if (only && c.code !== only) continue;
      const byDay = new Map();
      for (const l of c.lessons || []) {
        const day = isoDay(l.start), ms = Math.max(0, (l.end || l.start) - l.start);
        const o = byDay.get(day) || { c, day, start: l.start, ms: 0 };
        o.ms += ms; o.start = Math.min(o.start, l.start);
        byDay.set(day, o);
      }
      out.push(...byDay.values());
    }
    return out.sort((a, b) => a.start - b.start);
  }
  // Columns, one per entry: { label, value, tip }. The tallest fills the box.
  function columns(list, unit) {
    const max = Math.max(1, ...list.map(d => d.value));
    const box = el('div', { class: 'in-cols', role: 'img', 'aria-label': list.map(d => `${d.label}: ${d.value} ${unit}`).join(', ') });
    const top = el('div', { class: 'in-axis' }, `${Math.round(max * 10) / 10} ${unit}`);
    const row = el('div', { class: 'in-col-row' });
    for (const d of list) {
      const col = el('div', { class: 'in-col', title: d.tip });
      const bar = el('div', { class: 'in-col-bar' + (d.value ? '' : ' zero') });
      bar.style.height = `${(d.value / max) * 100}%`;
      col.append(elWith('div', { class: 'in-col-track' }, bar), el('span', { class: 'in-col-label' }, d.label));
      row.append(col);
    }
    box.append(top, row);
    return box;
  }
  // Bars across, one per entry: { label, value, text, tip }.
  function barsAcross(list) {
    const max = Math.max(1, ...list.map(d => d.value));
    const ul = el('ul', { class: 'in-hbars' });
    for (const d of list) {
      const li = el('li', { title: d.tip });
      const bar = el('span', { class: 'in-hbar' });
      bar.style.width = `${Math.max(d.value ? 1.5 : 0, (d.value / max) * 100)}%`;
      li.append(el('span', { class: 'in-hlabel' }, d.label), elWith('span', { class: 'in-htrack' }, bar), el('span', { class: 'in-hval' }, d.text));
      ul.append(li);
    }
    return ul;
  }
  function tile(n, label, sub) {
    return elWith('div', { class: 'in-tile' }, el('span', { class: 'in-tile-n' }, n), el('span', { class: 'in-tile-l' }, label), ...(sub ? [el('span', { class: 'in-tile-s muted' }, sub)] : []));
  }
  function fillClassPick(sel) {
    const was = sel.value;
    sel.replaceChildren(el('option', { value: '' }, 'All classrooms'),
      ...[...classrooms.values()].filter(c => !c.archived).sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map(c => el('option', { value: c.code }, nameOf(c))));
    sel.value = [...sel.options].some(o => o.value === was) ? was : '';
  }
  let inTimeRange = '28';
  async function renderInsights() {
    if ($('#insights-view').hidden) return;
    fillClassPick($('#in-les-class'));
    fillClassPick($('#in-sk-class'));
    // Lessons
    const only = $('#in-les-class').value, days = lessonDays(only), now = Date.now();
    const thisWeek = weekStart(now), weeks = [];
    for (let i = 11; i >= 0; i--) { const s = new Date(thisWeek); s.setDate(s.getDate() - 7 * i); weeks.push(s.getTime()); }
    const inWeek = (w, d) => d.start >= w && d.start < w + 7 * 86400000;
    const month = new Date(now); month.setDate(1); month.setHours(0, 0, 0, 0);
    const totalMs = days.reduce((a, d) => a + d.ms, 0), monthDays = days.filter(d => d.start >= month.getTime());
    $('#in-tiles').replaceChildren(
      tile(String(days.filter(d => inWeek(thisWeek, d)).length), 'lessons this week'),
      tile(String(monthDays.length), 'lessons this month', hrs(monthDays.reduce((a, d) => a + d.ms, 0) / 1000)),
      tile(String(days.length), 'lessons in all', days.length ? `${hrs(totalMs / 1000)} · since ${shortDay(days[0].start)}` : ''));
    $('#in-weeks').replaceChildren(columns(weeks.map(w => {
      const n = days.filter(d => inWeek(w, d)), ms = n.reduce((a, d) => a + d.ms, 0);
      return { label: shortDay(w), value: n.length, tip: `Week of ${shortDay(w)}: ${n.length} lesson${n.length === 1 ? '' : 's'}${n.length ? `, ${hrs(ms / 1000)}` : ''}${n.length && !only ? ` (${[...new Set(n.map(d => nameOf(d.c)))].join(', ')})` : ''}` };
    }), 'lessons'));
    $('#in-les-none').hidden = days.length > 0;
    // Each classroom: lessons and hours, when looking at all of them.
    const per = new Map();
    for (const d of days) { const o = per.get(d.c.code) || { c: d.c, n: 0, ms: 0 }; o.n++; o.ms += d.ms; per.set(d.c.code, o); }
    $('#in-per-class').replaceChildren(...(!only && per.size > 1 ? [el('h4', {}, 'By classroom'), barsAcross([...per.values()].sort((a, b) => b.n - a.n).map(o => ({ label: nameOf(o.c), value: o.n, text: `${o.n} · ${hrs(o.ms / 1000)}`, tip: `${nameOf(o.c)}: ${o.n} lesson${o.n === 1 ? '' : 's'}, ${hrs(o.ms / 1000)}` })))] : []));
    // Skills
    const skOnly = $('#in-sk-class').value, checks = [];
    for (const c of [...classrooms.values()].filter(c => !c.archived && (!skOnly || c.code === skOnly))) {
      try { checks.push(...(await skillsOf(c)).checks); } catch { /* skip it */ }
    }
    if ($('#insights-view').hidden) return;
    let rows = skillRows(checks);
    const cut = isoDay(now - RECENT_DAYS * 86400000);
    if ($('#in-sk-recent').checked) rows = rows.filter(r => r.last >= cut);
    const sort = $('#in-sk-sort').value;
    const SORTS = {
      miss: (a, b) => (b.miss + b.fix) / b.total - (a.miss + a.fix) / a.total || b.total - a.total,
      used: (a, b) => b.total - a.total,
      up: (a, b) => (trendOf(b) ?? -999) - (trendOf(a) ?? -999),
      az: (a, b) => a.tag.localeCompare(b.tag),
    };
    rows.sort(SORTS[sort] || SORTS.miss);
    // The ones to look at: at least 5 steps, and fewer than 60% right first time.
    const weak = rows.filter(r => r.total >= 5 && r.ok / r.total < 0.6).sort(SORTS.miss).slice(0, 3);
    $('#in-explain').replaceChildren(...(weak.length ? [el('h4', {}, 'May need a better explanation'),
      elWith('ul', { class: 'in-skills' }, ...weak.map(r => skillRow(r, true))),
      el('p', { class: 'muted card-note' }, 'Skills with at least 5 steps where fewer than 6 in 10 were right the first time.')] : []));
    $('#in-skill-list').replaceChildren(rows.length ? elWith('ul', { class: 'in-skills' }, ...rows.map(r => skillRow(r, true)))
      : el('p', { class: 'muted' }, checks.length ? 'No skills in the last 4 weeks.' : 'No skill checks yet. On a whiteboard, the Skill check tool marks a problem and each step.'));
    // Time on the site
    const all = timeLoad(), from = inTimeRange === 'all' ? '' : isoDay(now - (+inTimeRange - 1) * 86400000);
    const sum = Object.fromEntries(SECTIONS.map(s => [s, 0]));
    for (const [day, o] of Object.entries(all)) if (day >= from) for (const [s, v] of Object.entries(o)) if (s in sum) sum[s] += v;
    const total = Object.values(sum).reduce((a, b) => a + b, 0);
    for (const b of $$('#in-time-range [data-v]')) b.setAttribute('aria-pressed', String(b.dataset.v === inTimeRange));
    $('#in-time-total').textContent = total ? `${hrs(total)} in all` : '';
    // Time on whiteboards is kept under its old name, "Canvases".
    const secName = s => (s === 'Canvases' ? 'Whiteboards' : s);
    $('#in-time-chart').replaceChildren(total ? barsAcross(SECTIONS.filter(s => sum[s]).sort((a, b) => sum[b] - sum[a]).map(s => ({ label: secName(s), value: sum[s], text: hrs(sum[s]), tip: `${secName(s)}: ${hrs(sum[s])} (${pctOf(sum[s], total)}%)` })))
      : el('p', { class: 'muted' }, 'Nothing counted yet. Time is counted from now on, while this page is in front.'));
    // Hours a week, over the last 12 weeks.
    const wk = weeks.map(w => {
      let s = 0;
      for (const [day, o] of Object.entries(all)) { const [y, m, d] = day.split('-').map(Number), t = new Date(y, m - 1, d).getTime(); if (t >= w && t < w + 7 * 86400000) for (const v of Object.values(o)) s += v; }
      return { label: shortDay(w), value: Math.round(s / 360) / 10, tip: `Week of ${shortDay(w)}: ${hrs(s)}` };
    });
    $('#in-time-weeks').replaceChildren(...(wk.some(d => d.value) ? [el('h4', {}, 'Hours a week'), columns(wk, 'hr')] : []));
  }
  function wireInsights() {
    for (const id of ['#in-les-class', '#in-sk-class', '#in-sk-sort', '#in-sk-recent']) $(id).addEventListener('change', renderInsights);
    for (const b of $$('#in-time-range [data-v]')) b.addEventListener('click', () => { inTimeRange = b.dataset.v; renderInsights(); });
  }

  // ---------- canvases kept as resources ----------
  // "Save as a resource" on a canvas's page copies the whole canvas (its board, pictures, files and page previews) into
  // Classroom Data/resource-canvases/<id>. Dragging one into a classroom's Canvases starts a new canvas from a copy.
  const CANVAS_RES = 'application/x-rtn-canvas-res';
  const resCanvasDir = async (id, create = true) => dirIn(await dirPath('resource-canvases'), id, create);
  async function copyDir(src, dst) {
    for (const { name, h } of await listDir(src)) {
      if (h.kind === 'directory') await copyDir(h, await dirIn(dst, name));
      else await writeFile(dst, name, await h.getFile());
    }
  }
  async function canvasToRes(code, id) {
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
      if (current === c && !$('#class-view').hidden) await renderCanvases();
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
    const here = current && !$('#class-view').hidden ? current : null;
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
  function drawResCanvases() {
    const list = [...R.canvases].sort((a, b) => (b.added || 0) - (a.added || 0));
    if (!$('#res-view').hidden) {
      const keep = urlPool('res-cv');
      $('#res-canvases').replaceChildren(...list.map(z => resCanvasCard(z, keep)));
      $('#res-canvases-box').hidden = !list.length;
    }
    if (current && !$('#class-view').hidden) {
      const keep = urlPool('cv-res-cv');
      $('#cv-res-canvases').replaceChildren(...list.map(z => resCanvasCard(z, keep)));
      $('#cv-res-no-canvas').hidden = list.length > 0;
    }
  }
  // The classroom's page takes them: a resource dropped anywhere on Files, a canvas anywhere on Canvases.
  // While dragging, the page scrolls when the pointer is near its top or bottom edge.
  function wireClassDrops() {
    const fc = $('#cv-files').closest('.card'), cc = $('#cv-canvases').closest('.card');
    const resDrag = () => draggingRes && draggingRes.L === R && current;
    fc.addEventListener('dragover', e => { if (!resDrag()) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; fc.classList.add('drop-here'); });
    fc.addEventListener('dragleave', e => { if (!fc.contains(e.relatedTarget)) fc.classList.remove('drop-here'); });
    fc.addEventListener('drop', async e => {
      fc.classList.remove('drop-here');
      if (!resDrag()) return;
      e.preventDefault();
      const it = draggingRes.it, c = current;
      await resToClass(await classLib(c), it);
    });
    const isCv = e => [...e.dataTransfer.types].includes(CANVAS_RES) && current;
    cc.addEventListener('dragover', e => { if (!isCv(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; cc.classList.add('drop-here'); });
    cc.addEventListener('dragleave', e => { if (!cc.contains(e.relatedTarget)) cc.classList.remove('drop-here'); });
    cc.addEventListener('drop', e => {
      cc.classList.remove('drop-here');
      if (!isCv(e)) return;
      e.preventDefault();
      canvasFromRes(e.dataTransfer.getData(CANVAS_RES), current.code);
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
  function moreMenu(items, label = 'More') {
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
  function closeMenus(but = null) {
    for (const m of $$('.more-menu:not([hidden])')) if (m !== but) { m.hidden = true; m.parentElement.classList.remove('open'); }
  }
  function wireMenus() {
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
    try { await navigator.clipboard.writeText(link); toast(`Copied the link for ${nameOf(classrooms.get(code))}.`); } catch { await askText('Copy the student link:', link); }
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
    if (!await ask(`Delete ${codes.length === 1 ? 'the old classroom' : `the ${codes.length} old classrooms`} saved only in this browser (${codes.join(', ')})? Their boards and pictures are removed for good. Your classroom folder isn't touched.`)) return;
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
    if (window.RTNLog) RTNLog.add('page', `teach.html${Object.keys(p).length ? '?' + Object.entries(p).map(([k, v]) => (v === '' ? k : `${k}=${v}`)).join('&') : ''}`);
    const u = new URL(location.href);
    u.search = '';
    for (const [k, v] of Object.entries(p)) u.searchParams.set(k, v);
    history.replaceState(null, '', u.pathname + u.search.replace(/=(&|$)/g, '$1'));
  }

  // ---------- wiring ----------
  $('#new-class').addEventListener('click', newClassroom);
  $('#set-open').addEventListener('click', showSettings);
  // The round button under the gear: your name, and the folder.
  function meOpen(on) {
    $('#me-pop').hidden = !on;
    $('#rail-me').setAttribute('aria-expanded', String(on));
    if (on) { $('#me-name').value = myName(); $('#me-name').focus(); $('#me-name').select(); }
  }
  $('#rail-me').addEventListener('click', () => meOpen($('#me-pop').hidden));
  $('#me-form').addEventListener('submit', async e => {
    e.preventDefault();
    const n = cleanName($('#me-name').value);
    if (!n) { $('#me-name').focus(); return; }
    await setName(n);
    meOpen(false);
    toast(`Saved. Hello, ${n}!`, 2200);
  });
  $('#me-folder-btn').addEventListener('click', () => { meOpen(false); pickFolder(true); });
  document.addEventListener('pointerdown', e => { if (!$('#me-pop').hidden && !e.target.closest('#me-pop, #rail-me')) meOpen(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#me-pop').hidden) meOpen(false); });
  $('#rail-lessons').addEventListener('click', showLessons);
  $('#rail-insights').addEventListener('click', showInsights);
  $('#lesson-new').addEventListener('click', () => newLesson().catch(() => toast('Could not make a lesson whiteboard.', 5000)));
  wireLessonViewer();
  wireInsights();
  $('#rail-class').addEventListener('click', () => { if (!current) showClassrooms(); else if (shownCanvas && !$('#canvas-view').hidden) showClassroom(current.code); });
  // The rail: Home, or a part of Home (Resources, Tags, RTNC ideas) scrolled into view.
  for (const b of $$('#rail [data-go]')) b.addEventListener('click', () => {
    if (b.dataset.go === 'Resources') { showResources(); return; }
    if (b.dataset.go === 'Tags') { showTags(); return; }
    if (!$('#home').hidden && b.dataset.go === 'home') { $('#detail').scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if ($('#home').hidden) showHome();
    const sec = b.dataset.go === 'home' ? null : $(`#home [aria-label="${b.dataset.go}"]`);
    requestAnimationFrame(() => sec ? sec.scrollIntoView({ behavior: 'smooth', block: 'start' }) : $('#detail').scrollTo({ top: 0 }));
  });
  buildCanvasSettings();
  wireClassDrops();
  // Light, dark, or whatever the computer is set to. Kept in this browser; the head of the page puts it on before drawing.
  const darkQ = matchMedia('(prefers-color-scheme: dark)');
  const themePick = () => { try { return localStorage.getItem('rtn-theme') || 'light'; } catch { return 'light'; } };
  function applyTheme() {
    const t = themePick(), dark = t === 'dark' || (t === 'auto' && darkQ.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    for (const b of $$('[data-theme-pick]')) b.setAttribute('aria-pressed', String(b.dataset.themePick === t));
    dispatchEvent(new Event('rtn-theme'));       // the board redraws its paper
  }
  for (const b of $$('[data-theme-pick]')) b.addEventListener('click', () => { localStorage.setItem('rtn-theme', b.dataset.themePick); applyTheme(); });
  darkQ.addEventListener('change', applyTheme);
  applyTheme();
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
  $('#store-change').addEventListener('click', async () => {
    if (await ask('Use a different folder? Your classrooms stay in the current folder: copy its "Classroom Data" folder into the new one if you want them there too.')) pickFolder();
  });
  $('#import-btn').addEventListener('click', importOld);
  $('#import-ignore').addEventListener('click', ignoreOld);
  $('#import-delete').addEventListener('click', deleteOld);
  $('#res-new-folder').addEventListener('click', () => newFolder(R, null));
  $('#res-add').addEventListener('click', () => chooseFiles(f => addFiles(R, f)));
  $('#res-q').addEventListener('input', () => renderResources());
  wireTagsPage();
  wireMenus();
  wireStations();
  $('#tg-add').addEventListener('submit', e => {
    e.preventDefault();
    const t = cleanTag($('#tg-add-text').value);
    if (!t) return;
    $('#tg-add-text').value = '';
    const had = allTags().find(o => tagKey(o.tag) === tagKey(t));
    if (had) { toast(`"${had.tag}" is already a tag, in ${had.group}.`, 3000); return; }
    bankTag(t);
    if (tgFolder !== homeFolder(tagKey(t))) { MAIN.tags.where[tagKey(t)] = tgFolder; saveSoon(MAIN); }
    renderTagsPage();
  });
  $('#ideas-export').addEventListener('click', exportIdeas);
  // Settings › Background log (debug-log.js).
  if (window.RTNLog) {
    $('#set-log-on').checked = !RTNLog.off();
    $('#set-log-on').addEventListener('change', e => { RTNLog.add('log', e.target.checked ? 'Log switched on' : 'Log switched off'); RTNLog.setOff(!e.target.checked); });
    $('#set-log-save').addEventListener('click', async () => {
      const d = new Date(), pad = v => String(v).padStart(2, '0');
      const link = el('a', { href: URL.createObjectURL(new Blob([await RTNLog.text()], { type: 'text/plain;charset=utf-8' })),
        download: `RTNC log ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}.txt` });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    });
    $('#set-log-clear').addEventListener('click', async () => {
      if (!await ask('Clear the whole log?')) return;
      await RTNLog.clear();
      toast('The log is cleared.');
    });
  } else for (const id of ['#set-log-on', '#set-log-save', '#set-log-clear']) $(id).disabled = true;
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
  $('#ideas-clear').addEventListener('click', async () => {
    const n = MAIN.ideas.length;
    if (!n || !await ask(`Are you sure? This deletes all ${n} RTNC idea${n > 1 ? 's' : ''} for good. (Export them as text first if you want a copy.)`)) return;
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
  $('#str-new-folder').addEventListener('click', () => newFolder(R, null));
  $('#cv-files-add').addEventListener('click', () => { const c = current; chooseFiles(async f => addFiles(await classLib(c), f)); });
  $('#cv-files-q').addEventListener('input', () => renderClassFiles());
  $('#cv-files-folder').addEventListener('click', async () => { const c = current; newFolder(await classLib(c), null); });
  $('#cv-res-folder').addEventListener('click', () => newFolder(R, null));
  $('#cz-files-add').addEventListener('click', () => { const c = current, id = shownCanvas.id; chooseFiles(async f => addFiles(await classLib(c), f, null, id)); });
  $('#cz-files-q').addEventListener('input', () => renderCanvasFiles(shownCanvas.id));
  $('#sk-dlg-close').addEventListener('click', () => $('#sk-dlg').close());
  // Submit: done with this problem. A tag still being typed is kept first (leaving its box adds it).
  $('#sk-dlg-submit').addEventListener('click', () => {
    if (document.activeElement && $('#sk-dlg').contains(document.activeElement)) document.activeElement.blur();
    if (skOpen) skOpen.submitted = true;
    $('#sk-dlg').close();
  });
  $('#sk-dlg').addEventListener('close', async () => {
    if ($('#sk-dlg').open) return;
    const o = skOpen;
    skOpen = null;
    $('#sk-dlg-body').replaceChildren();
    // A problem from Skills to tag stays there, tags and all, until it's submitted (or has no tags again).
    if (o && o.listed) {
      const S = await skillsOf(o.c), wait = !o.submitted && !noTags(o.k);
      if (S.checks.includes(o.k) && !!o.k.toTag !== wait) {
        if (wait) o.k.toTag = true; else delete o.k.toTag;
        dirtySk = true;
        await saveSkills(o.c);
      }
    }
    if (!dirtySk) return;
    // Under the tag window: it shows the change now, and the page under both once it closes too.
    if ($('#tag-dlg').open) { drawTagWindow(); return; }
    skRedrawPage();
  });
  // After the skill checks were changed in a window: the page under it (Home, a classroom or a canvas).
  function skRedrawPage() {
    if (!dirtySk) return;
    if (!$('#home').hidden) { dirtySk = false; renderUntagged(); return; }
    if (!current) return;
    dirtySk = false;
    if (!$('#class-view').hidden) renderSkills();
    if (!$('#canvas-view').hidden && shownCanvas) renderCanvasSkills(shownCanvas.id);
  }
  $('#big-pic').addEventListener('click', () => $('#big-pic').close());
  $('#tag-dlg-close').addEventListener('click', () => $('#tag-dlg').close());
  $('#tag-dlg').addEventListener('close', () => {
    if ($('#tag-dlg').open) return;
    // A tag still being typed is kept (leaving its box adds it) before the window empties.
    if (document.activeElement && $('#tag-dlg').contains(document.activeElement)) document.activeElement.blur();
    tagWin = null;
    $('#tag-dlg-body').replaceChildren();
    if (!$('#sk-dlg').open) skRedrawPage();
  });
  for (const d of [$('#sk-dlg'), $('#tag-dlg')]) d.addEventListener('click', e => { if (e.target === d) d.close(); });
  tabbable($('#cv-notes'));
  wirePreview();
  wireFileDrop();
  $('#cv-name').addEventListener('input', e => { current.name = e.target.value.trim(); saveSoon(); });
  $('#cv-sub').addEventListener('input', e => { current.sub = e.target.value.replace(/\s+/g, ' ').trim().slice(0, 80); saveSoon(); });
  $('#cv-gear').addEventListener('click', () => openClassSettings(current));
  wireClassSettings();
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
    if (!await ask(`Delete "${nameOf(c)}" from your folder for good? Its notes, to-dos, whiteboards, pictures and PDFs are all removed, and its student link stops working. This cannot be undone.`)) return;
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
    if (!await ask(`Delete the whiteboard "${z.info.name}" for good? Its pages, pictures and PDFs are removed. This cannot be undone.`)) return;
    await removeDir(await dirPath('classrooms', current.code, 'canvases'), z.id);
    if (current.lastCanvas === z.id) { current.lastCanvas = null; await saveClass(current, false); }
    await showClassroom(current.code);
    toast('Whiteboard deleted.');
  });

  // ---------- Quote of the day (header) and This day in mathematics (Home) ----------
  // The data is in math-days.js: a quote and a piece of history for every day of the year, keyed MM-DD.
  (function mathDays() {
    const M = window.RTN_MATHDAYS;
    if (!M) return;
    const wiki = t => 'https://en.wikipedia.org/wiki/' + encodeURIComponent(t.replace(/ /g, '_'));
    const key = d => String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const link = (text, title) => el('a', { href: wiki(title), target: '_blank', rel: 'noopener', title: 'Wikipedia: ' + title }, text);
    let away = 0;              // days from today shown in the card
    let today = key(new Date());
    function quote() {
      const q = M.quotes[key(new Date())];
      if (!q) return;
      const [text, who, page, src] = q;
      $('#dq-text').textContent = text;
      $('#dq-text').title = src ? `${text}\n— ${who}, ${src}` : text;
      const a = $('#dq-who');
      a.textContent = who; a.href = wiki(page);
      a.title = (src ? src + ' · ' : '') + 'Wikipedia: ' + page;
      $('#dash-quote').hidden = false;
      $('#dq-acts').hidden = false;
      starLook($('#dq-star'), key(new Date()));
    }

    // ---------- Every quote, and the teacher's favourites (kept in this browser, by day MM-DD) ----------
    const FAV_KEY = 'rtn-teach-quote-favs';
    const favs = new Set((() => { try { const a = JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); return Array.isArray(a) ? a.filter(k => M.quotes[k]) : []; } catch { return []; } })());
    const saveFavs = () => { try { localStorage.setItem(FAV_KEY, JSON.stringify([...favs].sort())); } catch { toast('Could not save your favourite quotes in this browser.'); } };
    const dayName = k => { const [m, d] = k.split('-').map(Number); return new Date(2024, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric' }); };
    const plain = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const allKeys = Object.keys(M.quotes).sort();
    const hay = Object.fromEntries(allKeys.map(k => { const [t, w, , s] = M.quotes[k]; return [k, plain([t, w, s || '', dayName(k)].join(' • '))]; }));
    let qtView = 'all';
    function starLook(b, k) {
      const on = favs.has(k);
      b.textContent = on ? '★' : '☆';
      b.setAttribute('aria-pressed', String(on));
      b.dataset.k = k;
      b.title = on ? 'Remove from your favourite quotes' : 'Save to your favourite quotes';
      b.setAttribute('aria-label', b.title);
    }
    // In Favourites, a quote whose star is taken off stays in the list (faded) until the list is drawn again, so a slip can be undone.
    function toggleFav(k) {
      if (favs.has(k)) favs.delete(k); else favs.add(k);
      saveFavs();
      for (const b of $$(`.qt-star[data-k="${k}"]`)) starLook(b, k);
      qtCounts();
    }
    function qtCounts() {
      $('#qt-n-all').textContent = allKeys.length;
      $('#qt-n-fav').textContent = favs.size;
    }
    function qtRow(k) {
      const [text, who, page, src] = M.quotes[k];
      const isToday = k === key(new Date());
      const star = el('button', { type: 'button', class: 'qt-star' });
      starLook(star, k);
      const when = elWith('span', { class: 'qt-day' }, dayName(k));
      if (isToday) when.append(el('span', { class: 'qt-today' }, 'Today'));
      const by = elWith('p', { class: 'qt-by' }, '— ', link(who, page));
      if (src) by.append(el('span', { class: 'qt-src' }, ', ' + src));
      const li = elWith('li', { class: 'qt-item' + (isToday ? ' is-today' : ''), 'data-k': k },
        star, elWith('div', { class: 'qt-body' }, when, el('blockquote', { class: 'qt-text' }, text), by));
      return li;
    }
    // Shows the quotes for the switch (All or Favourites) and the search; each row keeps its own star.
    function qtDraw() {
      const words = plain($('#qt-search').value).split(/\s+/).filter(Boolean);
      const keys = allKeys.filter(k => (qtView === 'all' || favs.has(k)) && words.every(w => hay[k].includes(w)));
      $('#qt-list').replaceChildren(...keys.map(qtRow));
      $('#qt-list').dataset.view = qtView;
      for (const b of $$('#qt-view .seg')) b.setAttribute('aria-pressed', String(b.dataset.view === qtView));
      qtCounts();
      qtNone();
      $('#qt-today').hidden = qtView !== 'all' || !!words.length;
    }
    function qtNone() {
      const none = $('#qt-none');
      none.hidden = !!$('#qt-list').childElementCount;
      none.textContent = qtView === 'fav' && !favs.size
        ? 'No favourites yet. Press ☆ beside a quote to save it here.'
        : 'No quotes match your search.';
    }
    function qtToToday() {
      const li = $(`#qt-list .qt-item[data-k="${key(new Date())}"]`);
      if (li) li.scrollIntoView({ block: 'center' });
    }
    function qtOpen() {
      qtView = 'all';
      $('#qt-search').value = '';
      $('#qt-people').replaceChildren(...[...new Set(allKeys.map(k => M.quotes[k][1]))].sort((a, b) => a.localeCompare(b)).map(n => el('option', { value: n })));
      qtDraw();
      $('#qt-dlg').showModal();
      qtToToday();
    }
    $('#dq-star').addEventListener('click', () => toggleFav($('#dq-star').dataset.k));
    $('#dq-all').addEventListener('click', qtOpen);
    $('#qt-list').addEventListener('click', e => { const b = e.target.closest('.qt-star'); if (b) toggleFav(b.dataset.k); });
    for (const b of $$('#qt-view .seg')) b.addEventListener('click', () => { qtView = b.dataset.view; qtDraw(); $('#qt-list').scrollTop = 0; if (qtView === 'all' && !$('#qt-search').value) qtToToday(); });
    $('#qt-search').addEventListener('input', () => { qtDraw(); $('#qt-list').scrollTop = 0; });
    $('#qt-today').addEventListener('click', qtToToday);
    $('#qt-close').addEventListener('click', () => $('#qt-dlg').close());
    $('#qt-dlg').addEventListener('click', e => { if (e.target === $('#qt-dlg')) $('#qt-dlg').close(); });
    $('#qt-dlg').addEventListener('close', () => $('#qt-list').replaceChildren());

    function day() {
      const d = new Date(); d.setDate(d.getDate() + away);
      const x = M.days[key(d)];
      if (!x) return;
      $('#mday-date').textContent = d.toLocaleDateString([], { month: 'long', day: 'numeric' });
      $('#mday-date').classList.toggle('away', away !== 0);
      $('#mday-date').title = away ? 'Back to today' : 'Today';
      $('#mday-when').textContent = (x.k === 'b' ? 'Born on this day in ' : x.k === 'd' ? 'Died on this day in ' : 'On this day in ') + x.y + (x.o ? ' (Old Style date)' : '');
      const a = $('#mday-link');
      a.textContent = x.n || x.t; a.href = wiki(x.w); a.title = 'Wikipedia: ' + x.w;
      $('#mday-desc').textContent = x.d;
      const more = $('#mday-more');
      more.replaceChildren();
      if (x.l && x.l.length) {
        more.append('More: ');
        x.l.forEach((t, i) => { if (i) more.append(' · '); more.append(link(t, t)); });
      }
      more.hidden = !more.childNodes.length;
      const also = $('#mday-also');
      also.replaceChildren();
      if (x.a.length) {
        also.append('Also on this day: ');
        x.a.forEach(([k, y, n, w, o], i) => {
          if (i) also.append(', ');
          also.append(link(n, w), ` (${k === 'b' ? 'born' : 'died'} ${y}${o ? ', Old Style' : ''})`);
        });
      }
      also.hidden = !x.a.length;
      $('#mday').hidden = false;
    }
    $('#mday-prev').addEventListener('click', () => { away--; day(); });
    $('#mday-next').addEventListener('click', () => { away++; day(); });
    $('#mday-date').addEventListener('click', () => { away = 0; day(); });
    $('#dq-text').addEventListener('click', () => $('#dash-quote').classList.toggle('open'));
    // The greeting at the top of Home: the date, and good morning, afternoon or evening.
    function hello() {
      const d = new Date(), h = d.getHours();
      $('#hello-date').textContent = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
      const n = myName();
      $('#hello-h').textContent = `Good ${h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'}${n ? `, ${n}` : ''}`;
    }
    sayHello = hello;
    hello();
    // A new day while the page stays open (or wakes from sleep): move on to the new quote and history.
    const tick = () => { hello(); const k = key(new Date()); if (k !== today) { today = k; quote(); if (!away) day(); } };
    setInterval(tick, 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
    quote(); day();
  })();

  start().catch(() => askForFolder());
})();

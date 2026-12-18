// Classrooms: the list, each one's page, and its link code
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { cleanName, data, dirPath, listDir, readJson, showName, writeJson } from './folder.js?v=51';
import { shared } from './shared.js?v=51';
import { $, B, el, toast, whenText } from './core.js?v=51';
import { refreshTodos } from './todos.js?v=51';
import { hwBadge, hwWaiting } from './subpages.js?v=51';
import { renderCanvases } from './canvases.js?v=51';
import { renderSettings } from './classroom-settings.js?v=51';
import { renderTraits } from './traits.js?v=51';
import { refreshIdeas } from './ideas.js?v=51';
import { isoDay } from './skill-checks.js?v=51';
import { renderSkills } from './skills-panel.js?v=51';
import { cleanTag } from './tags.js?v=51';
import { renderClassFiles, renderClassRes, renderStationsSoon } from './resources.js?v=51';
import { continueClass, copyLink, moreMenu } from './canvas-resources.js?v=51';
import { setUrl } from './old-classrooms.js?v=51';

// ---------- classrooms ----------
export const classrooms = new Map();          // code -> classroom.json contents
shared.current = null;                    // the classroom showing
shared.hwT = null;                        // homework (js/homework/teacher.js), once the folder is open
export const classDir = code => dirPath('classrooms', code);

export async function loadClassrooms() {
  classrooms.clear();
  const all = await dirPath('classrooms');
  for (const { name, h } of await listDir(all)) {
    if (h.kind !== 'directory') continue;
    const c = await readJson(h, 'classroom.json');
    if (c && c.code === name) classrooms.set(c.code, normClass(c));
  }
  renderList();
}
export function normClass(c) {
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
export const MAIN = { code: 'main', main: true, name: 'Main', actions: [], ideas: [], notes: '', tags: { add: [], hide: [], folders: [], where: {} }, work: [], build: null, settings: {} };
// Settings (on Home): praise for correct steps, and its phrases.
export const PRAISE = ['Nice!', 'Wow!', 'Great work!', 'Awesome!', 'Well done!', 'Yes!', 'Nailed it!', 'Exactly!', 'Perfect!', 'You got it!', 'Brilliant!', 'Way to go!', 'Smart move!', 'Love it!'];
// What a new student starts with (as on a student's card in a canvas's Students panel): the laser pointer and their
// tools locked, unless changed. An older "a pen, every tool free" choice carries over.
export const STU_USUAL = { tool: 'laser', color: '#1d1b2e', size: 1, follow: false, lockTools: true, lockView: false, paused: false };
export function tidyStu(v, old) {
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
export const CUT_USUAL = { str: 70, weak: 40 };
function tidyCut(v, d) {
  if (!v || typeof v !== 'object') return d;
  const n = (x, u) => Math.max(1, Math.min(100, Math.round(Number(x)) || u));
  return { str: n(v.str, CUT_USUAL.str), weak: n(v.weak, CUT_USUAL.weak) };
}
// The cutoffs a classroom uses: its own, else the main Settings'.
export const cutOf = c => (c && c.prefs && c.prefs.cut) || MAIN.settings.cut || CUT_USUAL;
// Times-table cards, practiced in a classroom: { 'YYYY-MM-DD': { '7x8': [right, wrong] } }, the last 90 days kept.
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
// The heat map: right and wrong for each fact over the classroom's last few practice sessions (days practiced).
export function factStats(c) {
  const f = c.facts || {}, out = {};
  for (const day of Object.keys(f).sort().slice(-classPrefs(c).factDays))
    for (const [k, [r, w]] of Object.entries(f[day])) { const e = out[k] || (out[k] = [0, 0]); e[0] += r; e[1] += w; }
  return out;
}
export function recordFact(c, a, b, ok) {
  const day = isoDay(), f = c.facts || (c.facts = {}), d = f[day] || (f[day] = {}), k = `${a}x${b}`;
  const e = d[k] || (d[k] = [0, 0]);
  e[ok ? 0 : 1]++;
  saveSoon(c);
}
export const mainPrefs = () => tidyPrefs({ stu: MAIN.settings.stu, praise: MAIN.settings.praise, phrases: MAIN.settings.phrases });
export function classPrefs(c) {
  if (!c.prefs) { c.prefs = mainPrefs(); saveClass(c, false).catch(() => {}); }
  return c.prefs;
}
// What the mouse and the reMarkable pen hold when a canvas opens.
export const START_TOOLS = [['pen', 'Pen'], ['hl', 'Highlighter'], ['eraser', 'Eraser'], ['laser', 'Laser pointer'], ['select', 'Select'], ['win', 'Move windows'], ['hand', 'Move the board']];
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
export function tidyWgSizes(v) {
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
export async function loadMain() {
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
  // A resource that was being made in the old resource maker: kept as it was saved, so main.json doesn't lose it.
  MAIN.build = j.build && typeof j.build === 'object' ? j.build : null;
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
    if (j.tags && typeof j.tags === 'object') { MAIN.tags = j.tags; shared.suggestN = -1; }
    if (Array.isArray(j.work)) MAIN.work = j.work;
    MAIN.build = j.build || null;
    MAIN.settings = tidySettings(j.settings);
    renderSettings();
    showName();
    renderStationsSoon();
  }
  refreshIdeas();
  refreshTodos();
};
export async function saveClass(c, touch = true) {
  if (c.main) {
    const body = { actions: c.actions, ideas: c.ideas, tags: c.tags, work: c.work, build: c.build, settings: c.settings };
    await writeJson(data, 'main.json', body);
    if (mainBc) try { mainBc.postMessage(body); } catch { /* fine */ }
    return;
  }
  if (touch) c.updated = Date.now();
  await writeJson(await classDir(c.code), 'classroom.json', c);
}
export async function newClassroom() {
  let code;
  do code = B.randCode(6); while (classrooms.has(code));
  const c = normClass({ code, name: '', created: Date.now(), prefs: mainPrefs() });
  classrooms.set(code, c);
  await saveClass(c);
  renderList();
  await showClassroom(code);
  $('#cv-name').focus();
}
export const nameOf = c => c.name || `Classroom ${c.code}`;

// Each classroom's dot in the sidebar: a color of its own, the same every time (from its room code).
export const DOTS = ['#fa847d', '#04b785', '#f25ea2', '#efab05', '#4963de', '#ae7cfa', '#10c1c9', '#e47c22'];
export function renderList() {
  const q = $('#search').value.trim().toLowerCase(), showArch = $('#show-archived').checked;
  const shown = id => !$('#' + id).hidden;
  // The list of classrooms sits beside the page only in Classrooms: a classroom, one of its canvases, or none yet.
  const inClasses = !!shared.current || shown('class-none');
  $('.dash-body').classList.toggle('no-list', !inClasses);
  $('#rail-class').classList.toggle('on', inClasses);
  $('#rail-home').classList.toggle('on', !shared.current && shown('home'));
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
    const b = el('button', { type: 'button', class: 'class-item' + (shared.current && shared.current.code === c.code ? ' on' : '') + (c.archived ? ' archived' : '') });
    const open = c.actions.filter(a => !a.done).length;
    b.style.setProperty('--dot', DOTS[[...c.code].reduce((h, ch) => h * 31 + ch.charCodeAt(0) >>> 0, 7) % DOTS.length]);
    b.append(el('span', { class: 'ci-name' }, nameOf(c)));
    if (c.sub) b.append(el('span', { class: 'ci-sub' }, c.sub));
    const asks = hwWaiting(c.code);
    b.append(el('span', { class: 'ci-meta' }, `${whenText(c.updated)}${open ? ` · ${open} to-do${open > 1 ? 's' : ''}` : ''}${asks ? ` · ${asks} question${asks > 1 ? 's' : ''}` : ''}${c.archived ? ' · archived' : ''}`));
    b.addEventListener('click', () => showClassroom(c.code));
    const more = moreMenu([[c.lastCanvas ? 'Continue the last whiteboard' : 'Start a whiteboard', () => continueClass(c.code)], ['Copy the student link', () => copyLink(c.code)]], `More for ${nameOf(c)}`);
    more.classList.add('ci-more');
    li.className = 'class-row' + (shared.current && shared.current.code === c.code ? ' on' : '');
    li.append(b, more);
    ul.append(li);
  }
  const empty = $('#list-empty');
  empty.hidden = list.length > 0;
  empty.textContent = classrooms.size ? 'Nothing matches.' : 'No classrooms yet.';
}

export async function showClassroom(code) {
  const c = classrooms.get(code);
  if (!c) return;
  shared.current = c;
  setUrl({ c: code });
  $('#home').hidden = true;
  $('#settings-view').hidden = true;
  $('#res-view').hidden = $('#tags-view').hidden = $('#class-none').hidden = $('#lessons-view').hidden = $('#insights-view').hidden = true;
  $('#canvas-view').hidden = $('#hw-view').hidden = true;
  $('#class-view').hidden = false;
  $('#detail').scrollTop = 0;
  hwBadge();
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
export function saveSoon(c = shared.current) {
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
const savedNotes = c => [shared.current === c && $('#cv-saved'), shared.boardClass === c && $('#np-saved')].filter(Boolean);

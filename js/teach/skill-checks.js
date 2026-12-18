// Skill checks
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './ideas.js?v=51';
import { shared } from './shared.js?v=51';
import { $, $$, ask, B, dateText, el, toast } from './core.js?v=51';
import { dirIn, dirPath, readJson, writeFile, writeJson } from './folder.js?v=51';
import { classPrefs, classrooms, nameOf, saveSoon } from './classrooms.js?v=51';
import { sortable } from './todos.js?v=51';
import { closePanel, layoutPanels, narrow, PANELS } from './board-panels.js?v=51';
import { tagInput } from './tag-input.js?v=51';
import { pickPraise } from './classroom-settings.js?v=51';
import { moveIn, refocusHandle, refreshTraits, sortHandle, TRAITS } from './traits.js?v=51';
import { tagKey } from './tags.js?v=51';

// ---------- skill checks ----------
// On a board: capture the problem a student is working on (a box, or a free-form loop), then each step as it
// comes: a correct step (green), a corrected mistake (yellow) or a mistake (red). Kept with the classroom in
// skills/skills.json, the pictures in skills/pics. The classroom's page sorts them by tag and graphs them.
export const KINDS = { ok: ['Correct step', 'k-ok'], fix: ['Corrected mistake', 'k-fix'], miss: ['Mistake', 'k-miss'] };
export const skillSets = new Map();             // code -> { checks: [...] }
const skillsDir = c => dirPath('classrooms', c.code, 'skills');
// One read of the file at a time per classroom: two parts of the page asking at once get the same problems, so a
// change made on one is the change that gets saved (two reads made two copies, and the wrong one was saved).
const skillLoads = new Map();
export async function skillsOf(c) {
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
export const noTags = k => !k.tags.length && k.steps.every(s => !s.tags.length);
export const toTag = k => noTags(k) || !!k.toTag;
// Saves take turns, each writing the problems as they are when its turn comes, so an older save can't finish last.
export const skillSaves = new Map();
export async function saveSkills(c) {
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
export function picImg(c, name, alt, cls) {
  const img = el('img', { alt, class: cls || '' });
  picUrl(c, name).then(u => { if (u) img.src = u; });
  return img;
}
export function bigPic(c, name, alt, note = '') {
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
export const stepNote = (c, s, label) => noteBox(c, s, `Note on ${label}`, NOTE_PH[s.kind] || NOTE_PH.ok);
export const probNote = (c, k) => noteBox(c, k, 'Note on the problem', NOTE_PH.problem);
export const isoDay = (t = Date.now()) => { const d = new Date(t), p = v => String(v).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
export const dayText = iso => { const [y, m, d] = String(iso).split('-').map(Number); return y ? dateText(new Date(y, m - 1, d)) : ''; };
export const countSteps = k => { const n = { ok: 0, fix: 0, miss: 0 }; for (const s of k.steps) n[s.kind]++; return n; };
// Tags used on skill checks and in strengths, growths and weaknesses (so they're offered everywhere).
export function usedTags() {
  const out = [];
  for (const S of skillSets.values()) for (const k of S.checks) { out.push(...k.tags); for (const s of k.steps) out.push(...s.tags); }
  for (const c of classrooms.values()) for (const [k] of TRAITS) out.push(...((c.traits && c.traits[k]) || []));
  return out;
}

// One skill check, to look at and change: the problem, its date and tags, and its steps in order.
// o.board: buttons to capture more steps; o.changed: after any change; o.gone: after it's deleted.
export function checkEditor(c, chk, o = {}) {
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
export function buildSkillPanel(c) {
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
      cur = { id: B.randCode(8), date: isoDay(), created: Date.now(), canvas: shared.boardCanvas, pg: got.pg, tags: [], pic, steps: [] };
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
      const here = canvasChecks(S, shared.boardCanvas);
      if (here.length) {
        body.append(el('h3', {}, 'On this whiteboard'), el('p', { class: 'muted sk-hint' }, 'Pick one to add more steps to it. Drag ⠿ to change the order.'),
          checkList(c, S, here, k => { cur = k; draw(); }, draw, 'sk-panel-list'));
      }
      const others = S.checks.filter(k => k.canvas !== shared.boardCanvas).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.created - a.created).slice(0, 8);
      if (others.length) {
        body.append(el('h3', {}, 'Earlier, on other whiteboards'));
        const ul = el('ul', { class: 'sk-list' });
        for (const k of others) ul.append(checkCard(c, k, () => { cur = k; draw(); }));
        body.append(ul);
      }
    } else {
      const back = el('button', { type: 'button', class: 'link-btn sk-back' }, '← Done with this one');
      back.addEventListener('click', () => { cur = null; draw(); });
      const at = canvasChecks(S, shared.boardCanvas).indexOf(chk);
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
export function checkCard(c, k, open, num) {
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
export const canvasChecks = (S, id) => S.checks.filter(k => k.canvas === id);
function moveCheck(S, list, from, to) {
  const moved = list.slice();
  moveIn(moved, from, to);
  const on = new Set(list);
  let j = 0;
  S.checks = S.checks.map(k => (on.has(k) ? moved[j++] : k));
}
// The numbered list, two across: click one to open it, drag ⠿ to change the order.
export function checkList(c, S, list, open, after, sel) {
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

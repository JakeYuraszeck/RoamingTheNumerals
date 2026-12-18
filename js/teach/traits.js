// Putting things in order; strengths, growths and weaknesses
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './classroom-settings.js?v=50';
import { shared } from './shared.js?v=50';
import { $, $$, dateText, el } from './core.js?v=50';
import { CUT_USUAL, cutOf, saveSoon } from './classrooms.js?v=50';
import { tagInput } from './tag-input.js?v=50';
import {
  bigPic, countSteps, dayText, KINDS, picImg, probNote, saveSkills, skillSets, skillsOf, stepNote,
} from './skill-checks.js?v=50';
import { openCheck } from './skills-panel.js?v=50';
import { tagKey } from './tags.js?v=50';
import { closeMenus, moreMenu } from './canvas-resources.js?v=50';

// ---------- putting things in order ----------
// A list whose rows can be put in another order: drag a row by its ⠿ handle, or focus the handle and press ↑ or ↓.
// done(from, to) moves it in the data (and draws the list again).
export function sortHandle(label) {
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
export function refocusHandle(sel, i) { requestAnimationFrame(() => { const h = $$(sel)[i]; if (h) h.focus(); }); }
export const moveIn = (arr, from, to) => { const [x] = arr.splice(from, 1); arr.splice(to, 0, x); };

// ---------- strengths, growths and weaknesses ----------
// Each row has two kinds of tag. Yours: typed in, kept in c.traits (and the day each went in, in c.traitAt).
// The skill checks': worked out afresh from the steps each time (never saved), so a refresh can't take yours away
// or put a tag in twice. Each tag counts as correct, corrected or mistake: once for every step tagged with it, and
// once for every problem tagged with it (correct if every step was; otherwise corrected if more of its mistakes
// were corrected than not, else mistake). Its row comes from the cutoffs in Settings (or the classroom's own): a
// weakness at weak% mistakes or more, else a strength at str% correct or more, else growing. One count is enough.
// Any tag can be dragged to another row, only for your own order: yours moves with it, and a skill-check tag stays
// where you put it (c.traitMove: tagKey -> row) until its ⋯ menu puts it back where the skill checks place it.
export const TRAITS = [['str', 'Strengths', 't-str'], ['grow', 'Growths', 't-grow'], ['weak', 'Weaknesses', 't-weak']];
const traitLabel = k => (TRAITS.find(t => t[0] === k) || [k, k])[1];
// How a whole problem went: correct if every step was; otherwise corrected if more of its mistakes were, else mistake.
const probKind = k => { const n = countSteps(k); return !n.fix && !n.miss ? 'ok' : n.fix > n.miss ? 'fix' : 'miss'; };
// tagKey -> { tag, ok, fix, miss, total, last, kind }: how it went, and the row the skill checks put it in.
export function traitStats(S, cut = CUT_USUAL) {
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
// The three shares, colored: 50% ✓ 25% fixed 25% ✗.
function pctLine(r, cls = 'trait-pc') {
  const pc = el('span', { class: cls, 'aria-label': `${pctTxt(r, 'ok')} correct, ${pctTxt(r, 'fix')} corrected, ${pctTxt(r, 'miss')} mistakes` });
  pc.append(el('span', { class: 'tp-ok' }, `${pctTxt(r, 'ok')} ✓`), el('span', { class: 'tp-fix' }, `${pctTxt(r, 'fix')} fixed`), el('span', { class: 'tp-miss' }, `${pctTxt(r, 'miss')} ✗`));
  return pc;
}
export const traitAtKey = (k, t) => k + '|' + tagKey(t);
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
export const traitTags = (c, k, stats) => traitItems(c, k, stats).map(i => i.tag);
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
export function renderTraits(box, c) {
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
shared.tagWin = null;                       // { c, tag, k: the problem open, or null for the list; s: the step picked }
async function openTagWindow(c, tag) {
  await skillsOf(c);
  shared.tagWin = { c, tag, k: null, s: null };
  drawTagWindow();
  const d = $('#tag-dlg');
  if (!d.open) d.showModal();
  $('#tag-dlg-body').scrollTop = 0;
}
const kindName = { ok: 'Correct', fix: 'Corrected mistake', miss: 'Mistake' };
const probName = { ok: 'Every step correct', fix: 'Mistakes mostly corrected', miss: 'Mistakes mostly left' };
export function drawTagWindow() {
  const W = shared.tagWin;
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
  const changed = () => { shared.dirtySk = true; saveSkills(c); };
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
export function refreshTraits(c) {
  for (const b of traitBoxes) {
    if (!b.isConnected) { traitBoxes.delete(b); continue; }
    if (b.traitClass !== c) continue;
    if (b.contains(document.activeElement)) b.traitStale = true; else b.traitRedraw();
  }
}

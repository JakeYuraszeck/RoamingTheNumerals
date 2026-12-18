// The Tags page: folders on the left, a folder's tags on the right
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import {
  allTags, bankTag, cleanTag, hasTag, loadTagHolders, retagAll, TAG_GROUPS, tagKey, tagsOf, tagUses,
} from './tags.js?v=50';
import { shared } from './shared.js?v=50';
import { $, $$, ask, askText, B, el, elWith, toast } from './core.js?v=50';
import { classrooms, MAIN, nameOf, saveSoon, showClassroom } from './classrooms.js?v=50';
import { layoutPanels } from './board-panels.js?v=50';
import { deleteLibItem } from './saved-graphs.js?v=50';
import { TRAITS } from './traits.js?v=50';
import { editText } from './ideas.js?v=50';
import { countSteps, dayText, picImg, skillSets } from './skill-checks.js?v=50';
import { openCheck } from './skills-panel.js?v=50';
import { classLibs, partsOf, R } from './libraries.js?v=50';
import { openPreview, placeOf, thumbInto } from './previews.js?v=50';
import { drawBody, homeTagUI, qMode, qSide, renameItem } from './file-question.js?v=50';
import { isClip, openClipSource, renderStationsSoon } from './resources.js?v=50';
import { closeMenus, moreMenu, urlPool } from './canvas-resources.js?v=50';

// ---------- the Tags page: folders on the left, a folder's tags on the right ----------
// The ready-made folders come from js/data/tags.js; your own folders sit above them. A tag can be dragged (or moved from its
// ⋯ menu) into any folder. Every tag is counted across resources, classroom files, skill checks and traits.
shared.tagsCounted = false; export let tgFolder = 'Your tags'; let tgBusy = false;
const TAG_TYPE = 'application/x-rtn-tag';
export async function renderTagsPage() {
  if ($('#tags-view').hidden || tgBusy) return;
  if (!shared.tagsCounted) {
    tgBusy = true;
    try { await loadTagHolders(); shared.tagsCounted = true; } finally { tgBusy = false; }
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
export const tagFolders = () => ['Your tags', ...MAIN.tags.folders, ...TAG_GROUPS.map(g => g.group)];
export const homeFolder = k => (TAG_GROUPS.find(g => (g.tags || []).some(t => tagKey(t) === k)) || { group: 'Your tags' }).group;
function moveTag(tag, folder) {
  const k = tagKey(tag);
  bankTag(tag);
  if (folder === homeFolder(k)) delete MAIN.tags.where[k]; else MAIN.tags.where[k] = folder;
  saveSoon(MAIN); shared.suggestN = -1;
  toast(`Moved "${tag}" to ${folder}.`, 2200);
  renderTagsPage();
}
export function wireTagsPage() {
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
    tgFolder = n; saveSoon(MAIN); shared.suggestN = -1; renderTagsPage();
  });
  $('#tg-folder-delete').addEventListener('click', async () => {
    const f = tgFolder;
    if (!await ask(`Delete the folder "${f}"? Its tags go back to their usual folders; no tag is deleted.`)) return;
    MAIN.tags.folders = MAIN.tags.folders.filter(x => x !== f);
    for (const [k, v] of Object.entries(MAIN.tags.where)) if (v === f) delete MAIN.tags.where[k];
    tgFolder = 'Your tags'; saveSoon(MAIN); shared.suggestN = -1; renderTagsPage();
  });
}

// Tags for what's typed: every word has to start a word of the tag, or a word of its area ("geo" finds all of geometry).
const wordsOf = t => t.split(/[^a-z0-9]+/).filter(Boolean);
export function findTags(q) {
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
  if (!tag || !shared.pvLib) return;
  if (on) bankTag(tag);
  const rest = tagsOf(it).filter(x => tagKey(x) !== tagKey(tag));
  it.tags = on ? rest.concat(tag) : rest;
  if (!it.tags.length) delete it.tags;
  shared.pvDirty = true;
  await shared.pvLib.save();
}
let tagHi = 0;              // the highlighted match (arrow keys move it, Enter adds it)
export function renderTagBar() {
  const it = shared.pvItem;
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
  const it = shared.pvItem, box = $('#pv-tag-list'), q = $('#pv-tag-q').value;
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
    if (!shared.pvQueue || shared.pvQueue.at >= shared.pvQueue.list.length - 1) { $('#preview').close(); return; }
    shared.pvQueue.at++;
    openPreview(shared.pvQueue.L, shared.pvQueue.list[shared.pvQueue.at]);
  });
  $('#pv-rename').addEventListener('click', async () => {
    if (shared.pvItem && await renameItem(shared.pvLib, shared.pvItem)) $('#pv-name').textContent = shared.pvItem.name;
  });
}
// An item matches a search when every word is in its name, one of its tags, or its folder's name.
export function libMatches(L, it, q) {
  const words = tagKey(q).split(' ').filter(Boolean);
  const hay = [it.name, ...partsOf(it).map(p => p.name), ...tagsOf(it), L.folderPath(L.folderOf(it))].join(' | ').toLowerCase();
  return words.every(w => hay.includes(w));
}
// Best first: a tag that is exactly what was typed, then a tag starting with it, then the rest; newest first within each.
export function searchLib(L, q, keep = () => true) {
  const k = tagKey(q);
  const rank = it => (tagsOf(it).some(t => tagKey(t) === k) ? 0 : tagsOf(it).some(t => tagKey(t).startsWith(k)) ? 1 : 2);
  return L.items.filter(it => keep(it) && libMatches(L, it, q)).sort((a, b) => rank(a) - rank(b) || (b.added || 0) - (a.added || 0));
}
export function wirePreview() {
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
    $(id).addEventListener('click', () => { shared.pvSel = mode; drawBody(); });
  }
  $('#pv-q-open').addEventListener('click', () => qMode(true));
  $('#pv-to-board').addEventListener('click', () => {
    const L = shared.pvLib, it = shared.pvItem;
    d.close();
    if (L && it) libInsert(L, it);
  });
  $('#pv-delete').addEventListener('click', async () => {
    closeMenus();
    const L = shared.pvLib, it = shared.pvItem;
    if (!L || !it || !await deleteLibItem(L, it)) return;
    // A question deleted while its file shows: back to the file. Anything else: the preview closes.
    if (shared.pvQ && shared.pvBase && shared.pvBase.it !== it) { shared.pvItem = shared.pvBase.it; shared.pvLib = shared.pvBase.L; shared.pvDirty = true; qSide(); renderTagBar(); }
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
    const libs = new Set([shared.pvLib, shared.pvBase && shared.pvBase.L].filter(Boolean));
    shared.pvQueue = null; shared.pvItem = null; shared.pvLib = null; shared.pvBase = null; shared.pvSel = null; shared.pvQ = false; shared.pvDraw++;
    d.classList.remove('qmode');
    homeTagUI(); $('#pv-tagpane').hidden = true; $('#pv-q-pages').hidden = true;
    if (shared.pvDirty) { shared.pvDirty = false; for (const L of libs) L.redraw(); R.redraw(); }
    renderStationsSoon();
  });
  wireTags();
}

// What the board needs to add an item: its files, where they're kept, and the pages chosen before.
export async function libInsert(L, it, x, y) {
  const parts = partsOf(it);
  const files = await Promise.all(parts.map(p => L.file(p)));
  const ok = parts.map((p, i) => i).filter(i => files[i]);
  if (!ok.length) { toast('That file is missing from your folder.'); return false; }
  // A PDF's pages are chosen before anything goes on the board.
  B.insert(ok.map(i => files[i]), x, y, { stack: ok.length > 1, refs: ok.map(i => L.ref(parts[i])), picks: ok.map(i => parts[i].pick || null), choose: true });
  return true;
}

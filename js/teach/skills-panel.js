// Skills: one panel for a classroom's page (all its problems) and a canvas's page (that canvas's)
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import {
  canvasChecks, checkCard, checkEditor, checkList, countSteps, dayText, KINDS, skillSaves, skillSets, skillsOf,
  toTag,
} from './skill-checks.js?v=51';
import { shared } from './shared.js?v=51';
import { $, B, el } from './core.js?v=51';
import { dirIn, exists, listDir, readJson, writeFile, writeJson } from './folder.js?v=51';
import { classrooms, nameOf, saveClass } from './classrooms.js?v=51';
import { clampN, openCanvas } from './canvases.js?v=51';
import { R } from './libraries.js?v=51';
import { tagKey } from './tags.js?v=51';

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
const skPanels = {};
// Redraw whichever panel is showing (after a change that touches every page, like the lesson days).
function skAgain() { for (const P of Object.values(skPanels)) if (P.again && !P.box.closest('[hidden]')) P.again(); }
// The panel's frame, made once per page; renderSkillPanel fills it.
export function skillPanel(box, scope) {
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
        <div class="sk-graph-row">
          <div class="sk-graph"></div>
          <div class="sk-filters"></div>
        </div>
        <div class="sk-order" hidden>
          <h4>Problems, in the order you did them</h4>
          <p class="muted card-note">The same order as the Skill check window on the board. Drag <span aria-hidden="true">⠿</span> to change it; click one to open it.</p>
          <div class="sk-order-list"></div>
        </div>
        <div class="sk-recent">
          <div class="sk-sub-head sk-recent-head">
            <h4>Recent skill checks</h4>
            <input type="search" class="sk-q" placeholder="Look for a tag…" aria-label="Look for skill checks by tag" maxlength="40">
          </div>
          <div class="sk-days"></div>
        </div>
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
  // Looking for skill checks by tag redraws only the list, so the box keeps its place.
  P.q = '';
  q('.sk-q').addEventListener('input', e => { P.q = e.target.value; if (P.drawDays) P.drawDays(); });
  q('.sk-q').addEventListener('keydown', e => { if (e.key === 'Escape' && e.target.value) { e.preventDefault(); e.target.value = P.q = ''; if (P.drawDays) P.drawDays(); } });
  return (skPanels[scope] = P);
}
// Fill a panel with these problems (in the order they were done): the untagged ones to tag, the graph with its
// filters (by problem tag, beside it; along the bottom by lesson day or by problem), then the recent skill checks.
// o: key (whose problems: a classroom or a canvas), name, empty (what to say with none), ordered (list them in order).
export function renderSkillPanel(P, c, S, checks, o) {
  const q = sel => P.box.querySelector(sel), again = () => P.again && P.again();
  q('.sk-count').textContent = checks.length ? `${checks.length} problem${checks.length > 1 ? 's' : ''}` : '';
  q('.sk-empty').innerHTML = o.empty;
  q('.sk-empty').hidden = checks.length > 0;
  q('.sk-body').hidden = !checks.length;
  if (!checks.length) return;
  // Skills to tag, the same as on Home: a card for each problem with no tags yet (or tagged and not yet submitted);
  // click one to tag it in the Skill check window, and Submit there takes it off the list.
  const rv = q('.sk-review'), pending = checks.filter(toTag);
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
  // Filter by problem tag, beside the graph: each tag switches its problems in or out of the graph.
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
  q('.sk-filters').replaceChildren(fhead, ptags.size ? plist : el('p', { class: 'muted' }, 'No problem tags yet.'));
  // The recent skill checks, newest first, a lesson day at a time, scrolling sideways. The box above them finds the
  // ones with a tag (on the problem or any step) like what's typed. A new classroom or canvas starts it empty.
  if (P.qKey !== o.key) { P.qKey = o.key; P.q = ''; }
  if (document.activeElement !== q('.sk-q')) q('.sk-q').value = P.q;
  P.drawDays = () => {
    const look = tagKey(P.q || ''), like = t => tagKey(t).includes(look);
    const list = checks.filter(k => !look || k.tags.some(like) || k.steps.some(s => s.tags.some(like)))
      .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.created - a.created);
    const days = new Map();
    for (const k of list) { if (!days.has(k.date)) days.set(k.date, []); days.get(k.date).push(k); }
    const box = q('.sk-days');
    if (!list.length) { box.replaceChildren(el('p', { class: 'muted sk-days-none' }, `No skill check has a tag like "${P.q.trim()}".`)); return; }
    box.replaceChildren(...[...days].map(([d, ks]) => {
      const day = el('section', { class: 'sk-day', 'aria-label': dayText(d) || 'No date' });
      day.append(el('h5', { class: 'sk-day-h' }, `${dayText(d) || 'No date'} · ${ks.length} problem${ks.length > 1 ? 's' : ''}`));
      const ul = el('ul', { class: 'sk-list sk-day-list' });
      for (const k of ks) ul.append(checkCard(c, k, () => openCheck(c, k)));
      day.append(ul);
      return day;
    }));
    box.scrollLeft = 0;
  };
  P.drawDays();
}
// The classroom's page: every problem of the classroom, in the order they were done.
export async function renderSkills() {
  const c = shared.current, S = await skillsOf(c);
  if (shared.current !== c) return;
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
export async function renderUntagged() {
  const run = ++untagRun, out = [];
  // Another tab may have added checks: read them again (once this tab's saves are written), unless a board in this
  // tab is keeping them.
  await Promise.all([...skillSaves.values()]);
  if (run !== untagRun) return;
  if (!shared.boardClass) skillSets.clear();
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
shared.skOpen = null;
export function openCheck(c, k) {
  const d = $('#sk-dlg');
  if (!d.open || !shared.skOpen || shared.skOpen.k !== k) shared.skOpen = { c, k, listed: toTag(k), submitted: false };
  const redraw = () => {
    const go = el('button', { type: 'button', class: 'chip' }, 'Open its whiteboard');
    go.hidden = !k.canvas;
    go.addEventListener('click', () => { d.close(); openCanvas(c.code, k.canvas); });
    const S = skillSets.get(c.code), at = S && k.canvas ? canvasChecks(S, k.canvas).indexOf(k) : -1;
    $('#sk-dlg-body').replaceChildren(go, checkEditor(c, k, { n: at >= 0 ? at + 1 : 0, changed: () => { shared.dirtySk = true; }, redraw: () => { shared.dirtySk = true; redraw(); }, gone: () => { shared.dirtySk = true; d.close(); } }));
  };
  redraw();
  if (!d.open) d.showModal();
}
shared.dirtySk = false;

// Pictures sit in the board as data: URLs; in the folder they are files of their own, named by their content.
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
function dataUrlBlob(src) {
  const i = src.indexOf(','), type = src.slice(5, src.indexOf(';'));
  const bin = atob(src.slice(i + 1)), out = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
  return new Blob([out], { type });
}
const blobUrl = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
export async function loadPictures(d, board) {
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
export async function saveBoard(c, d, info, st, thumbs, written, z) {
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
export const STACKS = 'stacks.json';
export async function saveUpload(d, f, stack) {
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
export async function readStacks(ud) {
  const j = await readJson(ud, STACKS, null);
  return j && Array.isArray(j.stacks) ? j.stacks.filter(x => x && typeof x.id === 'string' && Array.isArray(x.files)) : [];
}
// A name for a file in d that isn't taken yet: "worksheet.pdf", then "worksheet (2).pdf", ...
export async function freeName(d, want) {
  const base = String(want).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120) || 'file';
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base, ext = dot > 0 ? base.slice(dot) : '';
  let name = base, n = 2;
  while (await exists(d, name)) name = `${stem} (${n++})${ext}`;
  return name;
}

export async function removeDir(parent, name) { await parent.removeEntry(name, { recursive: true }); }

// Insights: skills added up, time on the site, lessons
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { boardLesson } from './lessons.js?v=51';
import { shared } from './shared.js?v=51';
import { $, $$, el, elWith } from './core.js?v=51';
import { data, readJson, writeJson } from './folder.js?v=51';
import { classrooms, nameOf } from './classrooms.js?v=51';
import { showPage } from './todos.js?v=51';
import { isoDay, KINDS, skillsOf } from './skill-checks.js?v=51';
import { tagKey } from './tags.js?v=51';

// ---------- skills, added up (Insights, and a classroom's Skills on a lesson canvas) ----------
// For each tag: how its steps went. A step counts for its own tags and its problem's tags (once each).
// recent: steps of problems in the last 4 weeks; before: the ones before that.
const RECENT_DAYS = 28;
export function skillRows(checks) {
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
export function skillRow(r, withTrend) {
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
  if ($('#dash').hidden) return boardLesson ? 'Lessons' : shared.boardCanvas ? 'Canvases' : null;
  const on = id => !$('#' + id).hidden;
  if (on('home')) return 'Home';
  if (on('class-view') || on('class-none') || on('canvas-view') || on('hw-view')) return 'Classrooms';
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
shared.timeOn = false;
export function startTimeKeeping() {
  timeLast = Date.now();
  setInterval(timeTick, TIME_TICK);
  document.addEventListener('visibilitychange', () => { if (document.hidden) timeTick(); else timeLast = Date.now(); });
  timeSync().catch(() => {});
  setInterval(() => timeSync().catch(() => {}), 5 * 60000);
  addEventListener('pagehide', () => timeTick());
}

// ---------- Insights (the lightbulb): lessons, skills and time ----------
export function showInsights() { showPage('insights-view', { insights: '' }); timeTick(); renderInsights(); }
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
export function wireInsights() {
  for (const id of ['#in-les-class', '#in-sk-class', '#in-sk-sort', '#in-sk-recent']) $(id).addEventListener('change', renderInsights);
  for (const b of $$('#in-time-range [data-v]')) b.addEventListener('click', () => { inTimeRange = b.dataset.v; renderInsights(); });
}

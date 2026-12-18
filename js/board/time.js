// Time: timer, stopwatch and clock in the top bar, and the lesson bar
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './startup.js?v=50';
import { shared } from './shared.js?v=50';
import { LOG } from './settings.js?v=50';
import { $, $$, clamp, now, num } from './helpers.js?v=50';
import { role } from './board-state.js?v=50';
import { closePops } from './toolbar.js?v=50';
import { toast } from './pages.js?v=50';
import { students } from './remarkable.js?v=50';
import { hostBroadcast } from './connection.js?v=50';
import { chime } from './students.js?v=50';
import { save } from './adding-files.js?v=50';
import { myTz } from './student.js?v=50';

// ---------- time: timer, stopwatch and clock, in one place in the top bar ----------
// The teacher always has the chip in the top bar. Setting a timer (or starting the stopwatch) shows it in every
// student's top bar too, until the teacher hides it again. The clock shows each person their own time.
const TM_MODES = { timer: 'Timer', watch: 'Stopwatch', clock: 'Clock' };
const TM_STEP = 30000;                    // the timer goes up and down in half minutes
const TM_MAX = 99 * 60000;
const tm = { on: false, mode: 'timer', timer: { dur: 5 * 60000, left: 5 * 60000, run: false, at: 0, rang: false }, watch: { left: 0, run: false, at: 0 } };
let tmTick = null;
// A timer's time left, or a stopwatch's time so far, in ms. While running, left is the value at time at.
const tmValue = k => {
  const w = tm[k];
  if (k === 'timer') return w.run ? Math.max(0, w.left - (now() - w.at)) : w.left;
  return w.run ? w.left + (now() - w.at) : w.left;
};
export const tmWire = () => ({ on: tm.on, mode: tm.mode, timer: { dur: tm.timer.dur, left: Math.round(tmValue('timer')), run: tm.timer.run },
  watch: { left: Math.round(tmValue('watch')), run: tm.watch.run } });
// o: what tmWire gives, plus saved (when it was saved, so a running timer keeps counting across a reload).
export function tmApply(o) {
  if (!o || typeof o !== 'object') return;
  tm.on = !!o.on;
  tm.mode = TM_MODES[o.mode] ? o.mode : 'timer';
  const gone = o.saved ? clamp(Date.now() - num(o.saved), 0, 1e9) : 0;
  const t = o.timer || {}, w = o.watch || {};
  tm.timer.dur = clamp(num(t.dur, 5 * 60000), 0, TM_MAX);
  tm.timer.run = !!t.run;
  tm.timer.left = clamp(num(t.left, tm.timer.dur) - (tm.timer.run ? gone : 0), 0, 1e9);
  tm.timer.at = now();
  tm.timer.rang = !tm.timer.run && tm.timer.left <= 0;
  tm.watch.run = !!w.run;
  tm.watch.left = clamp(num(w.left) + (tm.watch.run ? gone : 0), 0, 1e9);
  tm.watch.at = now();
  tmRender();
}
function tmSend() { if (role.host) { hostBroadcast({ t: 'time', tm: tmWire() }); save(); } }
export function buildTime() {
  if (!role.host) {
    for (const c of [$('#time-chip'), $('#lesson-bar')]) { c.classList.add('view-only'); c.tabIndex = -1; c.removeAttribute('aria-haspopup'); }
    setInterval(lsRender, 1000);
    return;
  }
  const open = e => {
    e.stopPropagation();
    const pop = $('#time-pop'), was = pop.hidden;
    closePops();
    if (was) openTimePop();
  };
  $('#time-chip').addEventListener('click', open);
  $('#lesson-bar').addEventListener('click', e => { if (!lesson.end) { e.stopPropagation(); closePops(); lsGo(); } else open(e); });
  $('#ls-go').addEventListener('click', lsGo);
  $('#time-pop').addEventListener('pointerdown', e => e.stopPropagation());
  for (const b of $$('#tm-modes [data-mode]')) b.addEventListener('click', () => { tm.mode = b.dataset.mode; tmRender(); tmSend(); });
  for (const b of $$('#tm-presets [data-sec]')) b.addEventListener('click', () => tmSet('set', +b.dataset.sec * 1000));
  $('#tm-less').addEventListener('click', () => tmSet('adj', -TM_STEP));
  $('#tm-more').addEventListener('click', () => tmSet('adj', TM_STEP));
  $('#tm-go').addEventListener('click', () => tmSet(tm[tm.mode].run ? 'pause' : 'start'));
  $('#tm-reset').addEventListener('click', () => tmSet('reset'));
  $('#tm-show').addEventListener('click', () => { tm.on = !tm.on; tmRender(); tmSend(); });
  // The lesson bar: when the lesson ends, typed as a time of day or picked as minutes from now.
  $('#ls-form').addEventListener('submit', e => { e.preventDefault(); lsSetAt($('#ls-end').value); });
  for (const b of $$('#ls-quick [data-lmin]')) b.addEventListener('click', () => lsSet(Date.now(), Date.now() + +b.dataset.lmin * 60000));
  $('#ls-clear').addEventListener('click', () => lsSet(0, 0));
  $('#ls-show').addEventListener('click', () => { lesson.rang = true; lsSet(lesson.start, lesson.end, !lesson.on); });
  setInterval(lsRender, 1000);
}
function openTimePop() {
  const pop = $('#time-pop'), b = $('#time-chip').getBoundingClientRect();
  pop.hidden = false;
  $('#time-chip').setAttribute('aria-expanded', 'true');
  tmRender();
  lsRender();
  const r = pop.getBoundingClientRect();
  Object.assign(pop.style, { left: Math.round(clamp(b.left + b.width / 2 - r.width / 2, 8, innerWidth - r.width - 8)) + 'px', top: Math.round(b.bottom + 8) + 'px', bottom: 'auto', transform: 'none' });
}
function tmSet(what, d) {
  let k = tm.mode;
  if (what === 'set') { k = tm.mode = 'timer'; }
  if (k === 'clock') return;
  const w = tm[k], v = tmValue(k);
  if (what === 'set') {
    // Picking a time starts the timer straight away, and shows it to the students.
    w.dur = clamp(d, TM_STEP, TM_MAX); w.left = w.dur; w.run = true; w.rang = false; tm.on = true;
  } else if (what === 'start') {
    w.left = k === 'timer' && v <= 0 ? w.dur : v; w.run = true; tm.on = true;
    if (k === 'timer') w.rang = false;
  } else if (what === 'pause') { w.left = v; w.run = false; }
  else if (what === 'reset') { w.run = false; w.left = k === 'timer' ? w.dur : 0; if (k === 'timer') w.rang = false; }
  else if (what === 'adj') {
    if (k !== 'timer') return;
    // Half a minute more or less: on the time left while it runs, and on the time it is set for.
    w.left = clamp(Math.round(v / 1000) * 1000 + d, 0, TM_MAX);
    w.dur = clamp(w.run ? Math.max(w.dur + d, w.left) : w.left, TM_STEP, TM_MAX);
    if (!w.run) w.left = Math.max(w.left, TM_STEP);
    if (w.left > 0) w.rang = false;
  }
  w.at = now();
  tmRender();
  tmSend();
}
const two = n => String(n).padStart(2, '0');
function fmtTime(ms, tenths) {
  const t = tenths ? Math.floor(ms / 100) : Math.ceil(ms / 1000) * 10, s = Math.floor(t / 10), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
  const main = (h ? `${h}:${two(m)}` : `${m}`) + `:${two(s % 60)}`;
  return tenths ? `${main}.${t % 10}` : main;
}
function clockIn(tz) {
  try { return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) }); } catch { return ''; }
}
const tzPlace = tz => (tz ? tz.split('/').pop().replace(/_/g, ' ') : '');
export function tmRender() {
  const chip = $('#time-chip');
  if (!chip) return;
  // The teacher always has the chip; students see it while the teacher shows it.
  chip.hidden = !role.host && !tm.on;
  chip.classList.toggle('off', role.host && !tm.on);
  chip.title = role.host ? (tm.on ? 'Your students see this too' : 'Only you see this. Set a time to show it to your students.') : '';
  if (!role.host && !tm.on) { $('#time-pop').hidden = true; chip.setAttribute('aria-expanded', 'false'); }
  const live = tm.on || role.host;
  if (live && !tmTick) tmTick = setInterval(tmTickFn, 100);
  if (!live && tmTick) { clearInterval(tmTick); tmTick = null; }
  const k = tm.mode, v = k === 'clock' ? 0 : tmValue(k);
  const done = k === 'timer' && v <= 0 && tm.timer.dur > 0;
  const text = k === 'clock' ? new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : fmtTime(v, k === 'watch');
  $('#time-val').textContent = text;
  $('#time-kind').textContent = TM_MODES[k];
  chip.dataset.mode = k;
  chip.classList.toggle('done', done);
  chip.classList.toggle('paused', k !== 'clock' && !tm[k].run && !done && (k === 'timer' ? v !== tm.timer.dur : v > 0));
  if (!role.host || $('#time-pop').hidden) return;
  for (const b of $$('#tm-modes [data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === k));
  $('#tm-big').textContent = k === 'clock' ? new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : text;
  $('#tm-big').classList.toggle('done', done);
  $('#tm-timer').hidden = k !== 'timer';
  $('#tm-ctl').hidden = k === 'clock';
  $('#tm-clock').hidden = k !== 'clock';
  let sub = '';
  if (k === 'timer') sub = done ? "Time's up!" : tm.timer.run ? 'Counting down' : v === tm.timer.dur ? `Set for ${fmtTime(tm.timer.dur)}` : 'Paused';
  else if (k === 'watch') sub = tm.watch.run ? 'Running' : v ? 'Paused' : '';
  $('#tm-sub').textContent = sub;
  $('#tm-show').textContent = tm.on ? 'Hide it from students' : 'Show it to students';
  $('#tm-show').classList.toggle('tm-away', tm.on);
  $('#tm-note').textContent = tm.on ? 'Your students see this in their top bar.' : 'Only you see this. Picking a time, or Start, shows it to your students.';
  if (k !== 'clock') {
    const w = tm[k];
    $('#tm-go').textContent = w.run ? 'Pause' : done || (k === 'timer' ? v === w.dur : !v) ? 'Start' : 'Resume';
    $('#tm-less').disabled = tmValue('timer') <= 0;
  } else {
    const mine = myTz(), lines = [`You: ${clockIn(mine)}${mine ? ` (${tzPlace(mine)})` : ''}`];
    for (const st of students.values()) {
      if (!st.admitted || !st.online || !st.tz) continue;
      lines.push(`${st.name}: ${clockIn(st.tz)}${st.tz !== mine ? ` (${tzPlace(st.tz)})` : ''}`);
    }
    const t = lines.join('\n');
    if ($('#tm-clock').textContent !== t) $('#tm-clock').textContent = t;
  }
}
function tmTickFn() {
  if (tm.timer.run && tmValue('timer') <= 0) {
    if (!tm.timer.rang) { tm.timer.rang = true; if (tm.on || role.host) { chime(); setTimeout(chime, 600); } }
    if (role.host) { tm.timer.run = false; tm.timer.left = 0; tm.timer.at = now(); tmSend(); }
  }
  tmRender();
}

// ---------- the lesson bar: fills up until the lesson is over ----------
// The teacher sets when the lesson ends. Everyone sees the bar fill from when it was set until then.
// Times travel as "how long, and how far along", since the teacher's and students' clocks may not agree.
export const lesson = { start: 0, end: 0, rang: true, on: true };
shared.lsMin = 50;                   // Go starts a lesson this long (Settings › Lesson length)
// Go: the lesson starts now. Starting the lesson bar is how the teacher page counts lessons taught.
function lsGo() { lsSet(Date.now(), Date.now() + shared.lsMin * 60000); }
export const lsWire = () => (lesson.end ? { dur: lesson.end - lesson.start, done: Date.now() - lesson.start, on: lesson.on } : { dur: 0 });
export function lsApply(o) {
  if (!o || !(num(o.dur) > 0)) { lesson.start = lesson.end = 0; lsRender(); return; }
  lesson.on = o.on !== false;
  lesson.start = Date.now() - clamp(num(o.done), 0, 1e9);
  lesson.end = lesson.start + clamp(num(o.dur), 60000, 24 * 3600000);
  lesson.rang = Date.now() >= lesson.end;
  lsRender();
}
function lsSet(start, end, on = true) {
  if (!role.host) return;
  const was = lesson.start;
  if (end && start) { LOG('lesson', `Lesson ${start === was ? 'changed' : 'started'}: ${Math.round((end - start) / 60000)} min`); if (shared.hostOpts && shared.hostOpts.lesson) shared.hostOpts.lesson({ start, end }); }
  else if (was) { LOG('lesson', 'Lesson bar cleared'); if (shared.hostOpts && shared.hostOpts.lesson) shared.hostOpts.lesson({ start: was, cleared: Date.now() }); }
  lesson.start = start; lesson.end = end; lesson.rang = !end || Date.now() >= end; lesson.on = on;
  hostBroadcast({ t: 'lesson', ls: lsWire() });
  save();
  lsRender();
}
// "15:30" from the time box: today at that time (or tomorrow, if it is a little after midnight now and that time is today's evening).
function lsSetAt(v) {
  const m = /^(\d{1,2}):(\d{2})/.exec(v || '');
  if (!m) { toast('Pick the time the lesson ends.'); return; }
  const d = new Date();
  d.setHours(+m[1], +m[2], 0, 0);
  if (d.getTime() <= Date.now()) { toast('That time has already passed. Pick a later one.'); return; }
  lsSet(Date.now(), d.getTime());
}
const lsLeft = ms => {
  const m = Math.ceil(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
};
export function lsRender() {
  const bar = $('#lesson-bar');
  if (!bar) return;
  // The teacher always has the bar: with no lesson set, it's the Go button.
  bar.hidden = role.host ? false : !lesson.end || !lesson.on;
  bar.classList.toggle('off', role.host && (!lesson.on || !lesson.end));
  bar.classList.toggle('ls-ready', role.host && !lesson.end);
  if (role.host && !$('#time-pop').hidden) {
    $('#ls-clear').hidden = !lesson.end;
    $('#ls-show').hidden = !lesson.end;
    $('#ls-show').textContent = lesson.on ? 'Hide it from students' : 'Show it to students';
    $('#ls-show').className = 'link-btn ' + (lesson.on ? 'tm-away' : 'tm-show');
    const at = lesson.end && new Date(lesson.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    $('#ls-go').textContent = `Go: start a ${shared.lsMin} min lesson now`;
    $('#ls-note').textContent = lesson.end ? `${Date.now() >= lesson.end ? 'Ended' : 'Ends'} at ${at}. ${lesson.on ? 'Your students see the bar.' : 'Only you see the bar.'}` : 'Set when the lesson ends: a bar fills up until then.';
  }
  if (!lesson.end) {
    bar.style.setProperty('--p', '0%');
    bar.classList.remove('done');
    const go = role.host ? `Go · ${shared.lsMin} min lesson` : '';
    if ($('#lb-text').textContent !== go) $('#lb-text').textContent = go;
    bar.title = role.host ? `Start a ${shared.lsMin} minute lesson now. Your students see the bar fill up.` : '';
    return;
  }
  const t = Date.now(), p = clamp((t - lesson.start) / Math.max(1, lesson.end - lesson.start), 0, 1), done = t >= lesson.end;
  bar.style.setProperty('--p', (p * 100).toFixed(2) + '%');
  bar.classList.toggle('done', done);
  const text = done ? 'Lesson complete' : `Lesson · ${lsLeft(lesson.end - t)} left`;
  if ($('#lb-text').textContent !== text) $('#lb-text').textContent = text;
  bar.title = done ? 'The lesson is over' : `The lesson ends at ${new Date(lesson.end).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
  if (done && !lesson.rang) { lesson.rang = true; chime(); }
}

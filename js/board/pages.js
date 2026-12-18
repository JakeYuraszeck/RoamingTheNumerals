// Full screen, pages, paper, and messages on screen
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './export.js?v=50';
import { shared } from './shared.js?v=50';
import { LOG, PAPER } from './settings.js?v=50';
import { $, $$, clamp, el } from './helpers.js?v=50';
import { cleanLys, cleanPaper, lasers, MAX_PAGES, page, paperOf, role } from './board-state.js?v=50';
import { resize } from './view.js?v=50';
import { drawPaper } from './layers.js?v=50';
import { clearSel } from './selection.js?v=50';
import { endAction } from './pen-path.js?v=50';
import { rm, rmEndStroke } from './remarkable.js?v=50';
import { hostBroadcast } from './connection.js?v=50';
import { save } from './adding-files.js?v=50';

// ---------- full screen ----------
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
export const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
export function toggleFullscreen() {
  if (fsElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  const d = document.documentElement;
  const go = d.requestFullscreen || d.webkitRequestFullscreen;
  if (!go) { fullscreenHelp(); return; }
  try {
    const r = go.call(d, { navigationUI: 'hide' });
    if (r && r.catch) r.catch(fullscreenHelp);
    setTimeout(() => { if (!fsElement()) fullscreenHelp(); }, 1200);   // some browsers just ignore the request
  } catch { fullscreenHelp(); }
}
function fullscreenHelp() {
  toast('This browser can\'t go full screen from a page. On an iPhone, tap Share, then "Add to Home Screen", and open the classroom from that icon: it fills the whole screen.', 10000);
}
export function updateFsBtn() {
  const on = !!fsElement(), b = $('#fs-btn');
  b.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
  b.title = on ? (navigator.keyboard && navigator.keyboard.lock ? 'Leave full screen (or hold Esc)' : 'Leave full screen') : 'Full screen';
  b.querySelector('path').setAttribute('d', on ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5');
  // In full screen, Esc belongs to the board: Chrome and Edge then leave full screen only when Esc is held down
  // (they say so at the top). Other browsers have no such lock, and a press of Esc leaves full screen as before.
  const kb = navigator.keyboard;
  if (kb && kb.lock) { if (on) kb.lock(['Escape']).catch(() => {}); else kb.unlock(); }
  setTimeout(resize, 250);
}

// ---------- pages ----------
export function updatePager() {
  $('#page-label').textContent = role.host ? `Page ${page.cur + 1} of ${page.count}` : `Page ${page.cur + 1}`;
  $('#pager').hidden = !role.host && page.count < 2;
  if (role.host) {
    $('#page-prev').disabled = page.cur === 0;
    $('#page-next').disabled = page.cur >= page.count - 1;
  }
}
export function changePage(cur, count, paper, lys) {
  // Finish anything half-done on the old page first.
  if (shared.act && ['draw', 'erase', 'laser', 'lasso', 'move', 'scale', 'rot', 'img', 'shape'].includes(shared.act.kind)) { endAction(); shared.act = { kind: 'none' }; }
  if (shared.act && shared.act.kind === 'mkshape') shared.act = { kind: 'none' };
  shared.draft = null;
  if (role.host && rm.act) rmEndStroke();
  clearSel();
  page.count = clamp(Math.round(count) || 1, 1, MAX_PAGES);
  page.cur = clamp(Math.round(cur) || 0, 0, page.count - 1);
  if (paper) page.paper = cleanPaper(paper);
  if (lys) page.lys = cleanLys(lys);
  lasers.clear();
  updatePaperMenu();
  updatePager();
  shared.dirty = true;
}

// ---------- paper (the teacher picks it for each page) ----------
export function buildPaperMenu() {
  const box = $('#papers');
  for (const [key, P] of Object.entries(PAPER)) {
    const b = el('button', { type: 'button', class: 'paper', 'data-paper': key, title: P.name });
    const c = el('canvas', { width: 128, height: 96, 'aria-hidden': 'true' });
    const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 128, 96);
    const k = 128 / 640;                                   // a 640 by 480 corner of the page
    x.setTransform(k, 0, 0, k, 0, 0);
    drawPaper(x, key, [0, 0, 640, 480], k * 2);
    b.append(c, el('span', {}, P.name));
    b.addEventListener('click', () => setPaper(key, $('#paper-all').checked));
    box.append(b);
  }
  $('#paper-btn').addEventListener('click', e => {
    e.stopPropagation();
    const pop = $('#paper-pop');
    pop.hidden = !pop.hidden;
    $('#paper-btn').setAttribute('aria-expanded', String(!pop.hidden));
  });
  $('#paper-pop').addEventListener('pointerdown', e => e.stopPropagation());
  updatePaperMenu();
}
function setPaper(key, everyPage) {
  if (!role.host || !PAPER[key]) return;
  const list = [];
  for (let i = 0; i < page.count; i++) list[i] = everyPage || i === page.cur ? key : paperOf(i);
  page.paper = list;
  hostBroadcast({ t: 'page', cur: page.cur, count: page.count, paper: page.paper, lys: page.lys });
  updatePaperMenu();
  save();
  shared.dirty = true;
}
export function updatePaperMenu() {
  if (!role.host || !$('#papers')) return;
  const cur = paperOf(page.cur);
  for (const b of $$('#papers .paper')) b.setAttribute('aria-pressed', String(b.dataset.paper === cur));
  $('#paper-name').textContent = PAPER[cur].name;
  const c = $('#ly-paper-c');
  if (c) {
    const x = c.getContext('2d'), k = c.width / 800;
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.setTransform(k, 0, 0, k, 0, 0);
    drawPaper(x, cur, [0, 0, 800, 800 * c.height / c.width], k);
  }
  shared.dirty = true;
}

// ---------- messages on screen ----------
export function setStatus(state, text) { $('#status').dataset.state = state; $('#status-text').textContent = text; $('#status').title = text; }
export function overlay(title, text, btn, spin = true) {
  $('#overlay').hidden = false;
  $('#ov-title').textContent = title;
  $('#ov-text').textContent = text || '';
  $('#ov-spin').hidden = !spin;
  const b = $('#ov-btn');
  b.hidden = !btn;
  if (btn) { b.textContent = btn[0]; b.onclick = btn[1]; }
}
export const hideOverlay = () => { $('#overlay').hidden = true; };
// The browser wouldn't make a live connection. PeerJS checks only once, as the page loads, so a fresh load usually
// fixes it: do that by itself, once. It happens when the computer is short on memory or the browser has a great
// many connections open, not because of the browser itself, whatever PeerJS calls it.
export function rtcBroken() {
  LOG('error', 'The browser would not start a live connection (PeerJS: browser-incompatible)');
  const KEY = 'rtn-rtc-reload', t = Date.now();
  let last = 0;
  try { last = +sessionStorage.getItem(KEY) || 0; } catch { /* fine */ }
  if (t - last > 120000 && window.RTCPeerConnection) {
    try { sessionStorage.setItem(KEY, String(t)); } catch { /* fine */ }
    overlay('Starting the connection again…', "The live connection didn't start, so the page is reloading.");
    setTimeout(() => location.reload(), 1200);
    return;
  }
  fatal(window.RTCPeerConnection ? 'The live connection would not start' : 'This browser cannot run the classroom',
    window.RTCPeerConnection
      ? "The browser refused to open a live connection. This usually means the computer is short on memory or has many tabs open. Close tabs you aren't using, then press Reload."
      : 'Please use a recent Chrome, Safari, Edge or Firefox.');
}
export function fatal(title, text) { overlay(title, text, ['Reload', () => location.reload()], false); }
// This classroom is open in another tab (a room is hosted by one tab): this one stays out of the way (it never saves), with a way back to the classroom.
export let dupTab = false;
export function otherTabOpen() {
  dupTab = true;
  const back = shared.hostOpts && shared.hostOpts.back;
  overlay('This classroom is open in another tab', back ? 'Another tab has this classroom (one of its whiteboards) open. Use that tab, or go back to the classroom from here.' : 'Use the other tab, or close it and reload this one.',
    back ? ['Back to the classroom', () => back()] : ['Reload', () => location.reload()], false);
  const b2 = $('#ov-btn2');
  b2.hidden = false;
  b2.textContent = back ? 'Try again' : 'Close';
  b2.onclick = () => (back ? location.reload() : window.close());
}
let toastT;
export function toast(text, ms = 3200) {
  LOG('message', text);
  const t = $('#toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
}

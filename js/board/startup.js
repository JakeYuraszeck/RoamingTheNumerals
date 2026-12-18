// Start-up shared by both roles
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { fatal, toast, updatePager } from './pages.js?v=50';
import { shared } from './shared.js?v=50';
import { $ } from './helpers.js?v=50';
import { evX, evY, role } from './board-state.js?v=50';
import { frame, resize, setupMinimap, toWorld } from './view.js?v=50';
import { bindInput } from './pointer.js?v=50';
import { clip, CLIP_TAG, copySel, deleteSel, pasteClip, updatePasteBtn } from './clipboard.js?v=50';
import { buildToolbar, placeToolbar, updateToolbar } from './toolbar.js?v=50';
import { buildTime } from './time.js?v=50';
import { insertFiles } from './adding-files.js?v=50';
import { BOARD_HTML } from './board-html.js?v=50';
import { studentPics, stuPicsOn } from './student-pictures.js?v=50';

// ---------- start-up shared by both roles ----------
export function startApp() {
  document.body.classList.add('in-app');
  if (!$('#app').children.length) $('#app').innerHTML = BOARD_HTML;
  $('#app').hidden = false;
  shared.cv = $('#board');
  shared.ctx = shared.cv.getContext('2d');
  // In a narrow window the top bar takes a second row: the windows on the right move down to make room.
  const bar = $('.topbar');
  if (bar && window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty('--tb-x', Math.max(0, Math.round(bar.getBoundingClientRect().height) - 56) + 'px')).observe(bar);
  buildToolbar();
  buildTime();
  bindInput();
  setupMinimap();
  addEventListener('resize', resize);
  // Dropping files: pictures and PDFs for the teacher; never let the browser open the file instead.
  let dropT;
  addEventListener('dragover', e => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = role.host || stuPicsOn ? 'copy' : 'none';
    if (!role.host) return;
    document.body.classList.add('dropping');
    clearTimeout(dropT); dropT = setTimeout(() => document.body.classList.remove('dropping'), 200);
  });
  addEventListener('drop', e => {
    if (!e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    document.body.classList.remove('dropping');
    if (role.host) insertFiles(e.dataTransfer.files, toWorld(evX(e), evY(e)));
    else if (!role.preview) studentPics([...e.dataTransfer.files], toWorld(evX(e), evY(e)));
  });
  // Copy, cut and paste: writing (and for the teacher, pictures) inside the classroom; picture files from elsewhere.
  const inField = e => e.target.closest && e.target.closest('input, textarea');
  for (const ev of ['copy', 'cut']) {
    addEventListener(ev, e => {
      if (inField(e) || !copySel()) return;
      e.preventDefault();
      if (e.clipboardData) e.clipboardData.setData('text/plain', CLIP_TAG);
      updatePasteBtn();
      if (ev === 'cut') deleteSel(); else toast('Copied.', 1200);
    });
  }
  addEventListener('paste', e => {
    if (inField(e)) return;
    const d = e.clipboardData, text = d ? d.getData('text/plain') : '', files = d && d.files;
    if (text !== CLIP_TAG && files && files.length) {
      e.preventDefault();
      if (role.host) insertFiles(files, null);
      else if (!role.preview) studentPics([...files], null);
      return;
    }
    if (clip) { e.preventDefault(); pasteClip(); }
  });
  // Some phones report the new size a moment after they finish turning.
  addEventListener('orientationchange', () => setTimeout(resize, 300));
  if (window.visualViewport) visualViewport.addEventListener('resize', () => { if (shared.cv.clientWidth !== shared.W || shared.cv.clientHeight !== shared.H) resize(); });
  resize();
  updateToolbar();
  updatePager();
  placeToolbar();
  requestAnimationFrame(frame);
  if (!window.Peer) fatal('Could not load the classroom', 'Part of the classroom did not download. Check your internet connection and reload the page.');
}

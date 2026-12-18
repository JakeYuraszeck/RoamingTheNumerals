// Pictures from a student, waiting for the teacher to accept them
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './board-html.js?v=50';
import { shared } from './shared.js?v=50';
import { LOG, TEACHER } from './settings.js?v=50';
import { $, clamp, cleanCode, cleanName, el, num, params, r2, randCode, store } from './helpers.js?v=50';
import { page, role } from './board-state.js?v=50';
import { toast } from './pages.js?v=50';
import { hostSendTo } from './connection.js?v=50';
import { convertHeic, filePicture, insertFiles, isHeic } from './adding-files.js?v=50';
import { send, startStudent, student } from './student.js?v=50';

// ---------- pictures from a student, when the classroom allows it: each waits for the teacher to accept it ----------
export let stuPicsOn = false;
export function setStuPics(on) {
  stuPicsOn = !!on && !role.host && !role.preview;
  const b = $('#stu-pic-btn');
  if (b) b.hidden = !stuPicsOn;
}
export async function studentPics(files, at) {
  const imgs = files.filter(f => f && (/^image\//.test(f.type) || isHeic(f)));
  if (!imgs.length) return;
  if (!stuPicsOn) { toast(`${TEACHER} hasn't turned on adding pictures.`, 4000); return; }
  if (!student.connected) { toast(`You're not connected to ${TEACHER} right now. Try again in a moment.`, 4000); return; }
  toast(imgs.length > 1 ? 'Getting your pictures ready…' : 'Getting your picture ready…', 3000);
  const pics = [];
  for (const f of (await convertHeic(imgs.slice(0, 6))).filter(f => f && /^image\//.test(f.type))) {
    try { const p = await filePicture(f); pics.push({ name: String(f.name || 'Picture').slice(0, 80), src: p.src }); } catch { /* skipped */ }
  }
  if (!pics.length) { toast("That picture couldn't be opened. Try a PNG or a JPEG.", 4000); return; }
  send({ t: 'stupic', id: randCode(8), pics, pg: page.cur, ...(at ? { at: [r2(at[0]), r2(at[1])] } : {}) });
  toast(`Sent to ${TEACHER}. It goes on the board once ${TEACHER} accepts it.`, 5000);
}

// ---------- on the teacher's board: a student's pictures, waiting to be accepted ----------
const picAsks = [];
export function askPics(r) {
  picAsks.push(r);
  LOG('student', `${r.st.name} sent ${r.pics.length} picture${r.pics.length > 1 ? 's' : ''} to add`);
  showPicAsk();
}
function showPicAsk() {
  let box = $('#sp-ask');
  const r = picAsks[0];
  if (!r) { if (box) box.hidden = true; return; }
  if (!box) {
    box = el('div', { id: 'sp-ask', class: 'sp-ask', role: 'alertdialog', 'aria-labelledby': 'sp-ask-h' });
    box.addEventListener('pointerdown', e => e.stopPropagation());
    box.addEventListener('keydown', e => e.stopPropagation());
    document.body.append(box);
  }
  box.hidden = false;
  const n = r.pics.length;
  const strip = el('div', { class: 'sp-ask-pics' });
  for (const p of r.pics) { const i = el('img', { alt: p.name }); i.src = p.src; strip.append(i); }
  const yes = el('button', { type: 'button', class: 'btn' }, 'Add to the board');
  const no = el('button', { type: 'button', class: 'btn btn-outline' }, 'Not now');
  yes.addEventListener('click', () => picAnswer(true));
  no.addEventListener('click', () => picAnswer(false));
  const row = el('div', { class: 'sp-ask-row' });
  row.append(no, yes);
  const kids = [el('h2', { id: 'sp-ask-h' }, `${r.st.name} wants to add ${n > 1 ? `${n} pictures` : 'a picture'}`), strip,
    el('p', { class: 'sp-ask-note' }, `${n > 1 ? 'They go' : 'It goes'} on the board and into this classroom's files.`)];
  if (picAsks.length > 1) kids.push(el('p', { class: 'sp-ask-note' }, `${picAsks.length - 1} more waiting after this.`));
  kids.push(row);
  box.replaceChildren(...kids);
  yes.focus();
}
async function picAnswer(ok) {
  const r = picAsks.shift();
  showPicAsk();
  if (!r) return;
  hostSendTo(r.st, { t: ok ? 'stupicok' : 'stupicno' });
  LOG('student', `${ok ? 'Added' : 'Turned down'} ${r.st.name}'s picture`);
  if (!ok) return;
  try {
    const files = await Promise.all(r.pics.map(async p => {
      const b = await (await fetch(p.src)).blob();
      const ext = (b.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
      return new File([b], `${r.st.name} - ${p.name.replace(/[.][a-z0-9]+$/i, '')}.${ext}`.replace(/[/:*?"<>|]+/g, ' '), { type: b.type });
    }));
    await insertFiles(files, r.at);
  } catch { toast("Couldn't add that picture.", 4000); }
}

// A student who opened the page without a classroom link.
export function showNoRoom() {
  $('#landing').hidden = false;
  $('#land-form').addEventListener('submit', e => {
    e.preventDefault();
    const code = cleanCode($('#land-code').value);
    if (code) location.href = `?room=${code}`;
  });
}

// The teacher's student view: the window holds the student's page in a frame exactly the size of their screen
// (shrunk to fit), laid out as on their device (a tablet's toolbar, their toolbar's spot), so it shows just what they see.
function showPreviewFrame() {
  document.title = 'Student view | Roaming the Numerals';
  let sw = clamp(num(params.get('sw'), 1100), 200, 5000), sh = clamp(num(params.get('sh'), 720), 200, 5000);
  const u = new URL(location.href);
  u.searchParams.set('inner', '1');
  document.body.classList.add('pv-outer');
  const tag = el('div', { id: 'pv-tag', class: 'pv-tag', title: 'This window shows what your student sees. It can\'t write on the board.' }, 'Student view');
  const f = el('iframe', { class: 'pv-frame', title: 'What your student sees' });
  f.src = u.href;
  document.body.append(f, tag);
  const fit = () => {
    const k = Math.min(innerWidth / sw, innerHeight / sh);
    Object.assign(f.style, { width: sw + 'px', height: sh + 'px', transform: `translate(-50%, -50%) scale(${k})` });
    // With room beside the student's screen, the label sits there, off their buttons.
    const side = (innerWidth - sw * k) / 2;
    tag.classList.toggle('pv-side', side >= 150);
    tag.style.maxWidth = side >= 150 ? Math.floor(side - 20) + 'px' : '';
  };
  addEventListener('resize', fit);
  fit();
  addEventListener('message', e => {
    if (e.origin !== location.origin || e.source !== f.contentWindow || !e.data || typeof e.data !== 'object') return;
    const m = e.data;
    if (m.t === 'pvshape') { sw = clamp(num(m.sw, sw), 200, 5000); sh = clamp(num(m.sh, sh), 200, 5000); fit(); }
    else if (m.t === 'pvname' && typeof m.text === 'string') tag.textContent = m.text.slice(0, 120);
  });
}
export function showJoin() {
  if (params.get('preview') === '1') {
    if (params.get('inner') !== '1' && window.top === window) { showPreviewFrame(); return; }
    role.preview = true;
    role.of = String(params.get('of') || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 20);
    role.dev = { fine: params.get('fine') !== '0', coarse: params.get('coarse') === '1', tb: null };
    document.body.classList.toggle('pv-coarse', role.dev.coarse);
    document.title = 'Student view | Roaming the Numerals';
    startStudent('Student view');
    return;
  }
  $('#join').hidden = false;
  $('#join-code').textContent = shared.room;
  const name = $('#join-name');
  name.value = sessionStorage.getItem('rtn-class-myname') || store.get('rtn-class-name', '');
  const go = () => {
    const n = cleanName(name.value);
    if (!n) { name.focus(); return; }
    store.set('rtn-class-name', n);
    sessionStorage.setItem('rtn-class-myname', n);
    $('#join').hidden = true;
    startStudent(n);
  };
  $('#join-form').addEventListener('submit', e => { e.preventDefault(); go(); });
  // Coming back after a reload: skip straight in.
  if (sessionStorage.getItem('rtn-class-joined') === shared.room && cleanName(name.value)) go();
}

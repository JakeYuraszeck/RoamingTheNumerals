// Going back to the classrooms, and the teacher's panel
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { addPage, clearStudent, doSave, insertFiles, save, setPage } from './adding-files.js?v=50';
import { shared } from './shared.js?v=50';
import { COLORS, SIZE_NAMES, STUDENT_TOOL_NAMES, STUDENT_TOOLS } from './settings.js?v=50';
import { $, $$, el, store } from './helpers.js?v=50';
import { page, role } from './board-state.js?v=50';
import { liveEnd, liveShares } from './shared-tab.js?v=50';
import { closePops, placeToolbar } from './toolbar.js?v=50';
import { overlay, toast } from './pages.js?v=50';
import { rm, rmFit, rmRotate, rmSetEnabled, students } from './remarkable.js?v=50';
import { joins, openPreview, previewsSync } from './host.js?v=50';
import { hostBroadcast, hostSendTo, sigEl, sigOf } from './connection.js?v=50';
import {
  admit, deny, findStudent, placeAtMyView, removeStudent, setFollow, setShare, syncFollowers,
} from './students.js?v=50';
import { studentLink } from './board-html.js?v=50';

// Back to the list of classrooms: save first. Students wait until the teacher opens a canvas again.
export async function goBack() {
  shared.thumbsDue = true;
  overlay('Saving…', 'Putting this whiteboard away.');
  for (const id of [...liveShares.keys()]) liveEnd(id, true);   // shared tabs stop; their last pictures stay
  hostBroadcast({ t: 'bye' });           // students keep this board on their screen until the next one opens
  try { await doSave(); } catch { /* doSave reports it */ }
  await new Promise(r => setTimeout(r, 150));
  shared.hostStopped = true;
  try { shared.hostPeer && shared.hostPeer.destroy(); } catch { /* fine */ }
  shared.hostOpts.back();
}

// ---------- teacher panel ----------
export function buildPanel() {
  const link = studentLink(shared.room);
  $('#invite-link').value = link;
  $('#room-code').textContent = shared.room;
  $('#copy-btn').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(link); } catch { $('#invite-link').select(); document.execCommand('copy'); }
    toast('Invite link copied.');
  });
  $('#invite-link').addEventListener('focus', e => e.target.select());
  $('#rm-btn').addEventListener('click', () => rmSetEnabled(!rm.enabled));
  $('#rm-rotate').addEventListener('click', rmRotate);
  $('#insert-btn').addEventListener('click', () => { closePops(); $('#insert-file').click(); });
  $('#insert-file').addEventListener('change', e => { const f = e.target.files; if (f && f.length) insertFiles([...f], null); e.target.value = ''; });
  $('#page-prev').addEventListener('click', () => setPage(page.cur - 1));
  $('#page-next').addEventListener('click', () => setPage(page.cur + 1));
  $('#page-add').addEventListener('click', addPage);
  $('#panel-btn').addEventListener('click', () => setPanel($('#panel').hidden));
  $('#panel-close').addEventListener('click', () => setPanel(false));
  $('#follow-all').addEventListener('click', () => {
    const list = [...students.values()].filter(s => s.admitted);
    if (!list.length) { toast('Nobody is in the classroom right now.'); return; }
    setFollow(list, !list.every(s => s.settings.follow));
  });
  $('#bring-all').addEventListener('click', () => {
    const list = [...students.values()].filter(s => s.admitted && s.online);
    if (!list.length) { toast('Nobody is in the classroom right now.'); return; }
    for (const st of list) placeAtMyView(st, true);   // all of the teacher's screen
  });

  const tools = $('#ctl-tools');
  for (const t of STUDENT_TOOLS) {
    const b = el('button', { type: 'button', 'data-tool': t }, STUDENT_TOOL_NAMES[t]);
    b.addEventListener('click', () => setFor({ tool: { type: t } }));
    tools.append(b);
  }
  const cols = $('#ctl-colors');
  for (const [c, n] of COLORS) {
    const b = el('button', { type: 'button', class: 'swatch', 'aria-label': n, title: n, 'data-color': c });
    b.style.setProperty('--c', c);
    b.addEventListener('click', () => {
      const st = students.get(shared.selected);
      const t = st && st.settings.tool.type;
      setFor({ tool: t === 'pen' || t === 'hl' ? { color: c } : { color: c, type: 'pen' } });
    });
    cols.append(b);
  }
  const sizes = $('#ctl-sizes');
  SIZE_NAMES.forEach((n, i) => {
    const b = el('button', { type: 'button', 'data-size': i }, n);
    b.addEventListener('click', () => setFor({ tool: { size: i } }));
    sizes.append(b);
  });
  $('#ctl-locktools').addEventListener('change', e => setFor({ lockTools: e.target.checked }));
  $('#ctl-lockview').addEventListener('change', e => setFor({ lockView: e.target.checked }));
  $('#ctl-paused').addEventListener('change', e => setFor({ paused: e.target.checked }));
  $('#ctl-carduse').addEventListener('change', e => setFor({ cardUse: e.target.checked }));
  const withSel = fn => () => { const st = students.get(shared.selected); if (st) fn(st); };
  $('#ctl-jump').addEventListener('click', withSel(findStudent));
  $('#show-ptrs').checked = shared.showPtrs;
  $('#show-ptrs').addEventListener('change', e => {
    shared.showPtrs = e.target.checked;
    store.set('rtn-class-ptrs', shared.showPtrs);
    hostBroadcast({ t: 'ptrs', on: shared.showPtrs });
    if (!shared.showPtrs) for (const st of students.values()) st.ptr = null;
    shared.dirty = true;
  });
  $('#ctl-follow').addEventListener('change', e => { const st = students.get(shared.selected); if (st) setFollow([st], e.target.checked); });
  $('#ctl-share').addEventListener('change', e => { const st = students.get(shared.selected); if (st) setShare(st, e.target.checked); });
  $('#ctl-bring').addEventListener('click', withSel(st => { if (!st.online) toast(`${st.name} is offline.`); else placeAtMyView(st, true); }));
  $('#ctl-clear').addEventListener('click', withSel(clearStudent));
  $('#ctl-remove').addEventListener('click', withSel(removeStudent));
  setPanel(!shared.solo && innerWidth > 700);
}

export function setPanel(open) {
  if (shared.solo) open = false;
  $('#panel').hidden = !open;
  $('#panel-btn').setAttribute('aria-expanded', String(open));
  document.body.classList.toggle('panel-open', open);
  rmFit();
  syncFollowers();
  placeToolbar();
  shared.dirty = true;
}

export function selectStudent(sid) {
  const was = shared.selected;
  shared.selected = sid;
  if (was !== sid) previewsSync();
  refreshPanel();
  shared.dirty = true;
}

function setFor(patch) {
  const st = students.get(shared.selected);
  if (!st) return;
  if (patch.tool) st.settings.tool = { ...st.settings.tool, ...patch.tool };
  for (const k of ['lockTools', 'lockView', 'paused', 'cardUse']) if (k in patch) st.settings[k] = patch[k];
  hostSendTo(st, { t: 'settings', settings: st.settings });
  refreshPanel();
  save();
  shared.dirty = true;
}

export function refreshPanel() {
  if (!role.host) return;
  shared.dirty = true;
  const list = [...students.values()];
  const waiting = list.filter(s => !s.admitted).length;
  const count = $('#student-count');
  count.textContent = waiting ? `${waiting} waiting` : list.filter(s => s.online).length;
  count.classList.toggle('knock', !!waiting);
  document.title = (waiting ? `(${waiting}) Someone is waiting · ` : '') + 'Classroom | Roaming the Numerals';
  $('#roster-empty').hidden = list.length > 0;
  const admitted = list.filter(s => s.admitted);
  $('#follow-all').textContent = admitted.length && admitted.every(s => s.settings.follow) ? 'Unlock everyone from my view' : 'Lock everyone to my view';

  const ul = $('#roster');
  ul.replaceChildren();
  const joinText = j => j.state === 'failed' ? "Couldn't connect: slow or blocked internet" : 'Trying to connect…';
  for (const [sid, j] of joins) {
    if (students.has(sid)) continue;          // a student already on the list shows it on their own line
    const li = el('li', { class: 'st off joining' });
    const main = el('div', { class: 'st-main' });
    main.append(el('span', { class: 'st-dot' }), el('span', { class: 'st-name' }, j.name), el('span', { class: 'st-state' }, joinText(j)));
    li.append(main);
    ul.append(li);
  }
  $('#roster-empty').hidden = list.length > 0 || joins.size > 0;
  for (const st of list) {
    const li = el('li', { class: 'st' + (st.online ? '' : ' off') });
    li.dataset.sid = st.sid;
    if (st.sid === shared.selected) li.setAttribute('aria-current', 'true');
    const main = el('button', { type: 'button', class: 'st-main' });
    const dot = el('span', { class: 'st-dot' }); dot.style.setProperty('--c', st.color);
    const j = !st.online && joins.get(st.sid);
    const state = j ? joinText(j) : !st.admitted ? 'Wants to join' : st.online ? (st.loading ? 'Loading the board…' : st.settings.paused ? 'Pencils down' : st.settings.share ? 'You write as them' : st.settings.follow ? 'Following you' : 'In class') : 'Offline';
    main.append(dot, el('span', { class: 'st-name' }, st.name), el('span', { class: 'st-state' }, state));
    if (st.online && st.admitted) main.append(sigEl(sigOf(st), st.rtt));
    main.addEventListener('click', () => {
      if (!st.admitted) return;
      selectStudent(shared.selected === st.sid ? null : st.sid);      // tap the name again to fold the controls away
    });
    main.setAttribute('aria-expanded', String(st.sid === shared.selected));
    if (st.admitted) {
      // The eye: what this student sees, in a window of its own.
      const row = el('div', { class: 'st-row' });
      const eye = el('button', { type: 'button', class: 'st-view', 'aria-label': `See what ${st.name} sees`, title: `Open ${st.name}'s view in its own window. It moves with their screen.` });
      eye.innerHTML = '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
      eye.addEventListener('click', () => openPreview(st));
      row.append(main, eye);
      li.append(row);
    } else li.append(main);
    if (!st.admitted) {
      const k = el('div', { class: 'st-knock' });
      const yes = el('button', { type: 'button', class: 'admit' }, 'Let in');
      const no = el('button', { type: 'button' }, 'Not now');
      yes.addEventListener('click', () => admit(st));
      no.addEventListener('click', () => deny(st));
      k.append(yes, no);
      li.append(k);
    }
    ul.append(li);
  }

  const st = students.get(shared.selected);
  const show = !!(st && st.admitted);
  $('#ctl').hidden = !show;
  if (!show) return;
  const s = st.settings;
  $('#ctl-title').textContent = `${st.name}'s controls`;
  $('#ctl').style.setProperty('--st', st.color);
  for (const b of $$('#ctl-tools button')) b.setAttribute('aria-pressed', String(b.dataset.tool === s.tool.type));
  for (const b of $$('#ctl-colors .swatch')) b.setAttribute('aria-pressed', String(b.dataset.color === s.tool.color));
  for (const b of $$('#ctl-sizes button')) b.setAttribute('aria-pressed', String(+b.dataset.size === s.tool.size));
  $('#ctl-follow').checked = !!s.follow;
  $('#ctl-share').checked = !!s.share;
  $('#ctl-share-name').textContent = st.name;
  $('#ctl-locktools').checked = s.lockTools;
  $('#ctl-lockview').checked = s.lockView;
  $('#ctl-paused').checked = s.paused;
  $('#ctl-carduse').checked = s.cardUse !== false;
}

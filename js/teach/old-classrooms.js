// Classrooms made before this dashboard (kept in this browser), and small things
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { renderRecent } from './canvas-resources.js?v=51';
import { $, ask, B, el, toast } from './core.js?v=51';
import { readJson } from './folder.js?v=51';
import { classrooms, normClass, renderList, saveClass } from './classrooms.js?v=51';
import { refreshTodos } from './todos.js?v=51';
import { canvasDir, newCanvas } from './canvases.js?v=51';
import { saveBoard } from './skills-panel.js?v=51';

// ---------- classrooms made before this dashboard (kept in this browser) ----------
function legacyCodes() {
  let codes = [];
  try { codes = JSON.parse(localStorage.getItem('rtn-class-hosted') || '[]'); } catch { /* none */ }
  const ignored = new Set(ignoredOld());
  return (Array.isArray(codes) ? codes : []).map(B.cleanCode).filter(code => code && !classrooms.has(code) && !ignored.has(code));
}
function ignoredOld() { try { return JSON.parse(localStorage.getItem('rtn-teach-import-ignored') || '[]'); } catch { return []; } }
export function ignoreOld() {
  localStorage.setItem('rtn-teach-import-ignored', JSON.stringify([...new Set([...ignoredOld(), ...legacyCodes()])]));
  checkImport();
  toast('Hidden. They stay in this browser.');
}
export async function deleteOld() {
  const codes = legacyCodes();
  if (!await ask(`Delete ${codes.length === 1 ? 'the old classroom' : `the ${codes.length} old classrooms`} saved only in this browser (${codes.join(', ')})? Their boards and pictures are removed for good. Your classroom folder isn't touched.`)) return;
  let hosted = [];
  try { hosted = JSON.parse(localStorage.getItem('rtn-class-hosted') || '[]'); } catch { /* none */ }
  localStorage.setItem('rtn-class-hosted', JSON.stringify((Array.isArray(hosted) ? hosted : []).filter(c => !codes.includes(B.cleanCode(c)))));
  for (const code of codes) localStorage.removeItem('rtn-class-board-' + code);
  await new Promise(res => {
    const r = indexedDB.open('rtn-classroom', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => res();
    r.onsuccess = () => {
      try {
        const t = r.result.transaction('kv', 'readwrite');
        for (const code of codes) t.objectStore('kv').delete('rtn-class-img-' + code);
        t.oncomplete = t.onerror = () => { r.result.close(); res(); };
      } catch { res(); }
    };
  });
  checkImport();
  toast('Deleted from this browser.');
}
export function checkImport() {
  const codes = legacyCodes();
  $('#import-bar').hidden = !codes.length;
  if (codes.length) $('#import-text').textContent = `Found ${codes.length} classroom${codes.length > 1 ? 's' : ''} from before, saved only in this browser. Copy ${codes.length > 1 ? 'them' : 'it'} into your folder?`;
}
function oldImages(code) {
  return new Promise(res => {
    const r = indexedDB.open('rtn-classroom', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => res([]);
    r.onsuccess = () => {
      try {
        const q = r.result.transaction('kv').objectStore('kv').get('rtn-class-img-' + code);
        q.onsuccess = () => { r.result.close(); res(q.result || []); };
        q.onerror = () => { r.result.close(); res([]); };
      } catch { res([]); }
    };
  });
}
export async function importOld() {
  const codes = legacyCodes();
  const bar = $('#import-bar'), btns = [...bar.querySelectorAll('button')];
  // While it copies: a spinner and how far along it is, and the bar's buttons wait.
  const spin = el('span', { class: 'spinner small-spinner', 'aria-hidden': 'true' });
  bar.prepend(spin);
  bar.setAttribute('aria-busy', 'true');
  for (const b of btns) b.disabled = true;
  let done = 0;
  try {
    for (const code of codes) {
      $('#import-text').textContent = `Copying classroom ${done + 1} of ${codes.length} into your folder…`;
      let board = null;
      try { board = JSON.parse(localStorage.getItem('rtn-class-board-' + code) || 'null'); } catch { /* unreadable */ }
      const c = normClass({ code, name: '', created: Date.now(), students: (board && board.students) || [] });
      await saveClass(c);
      if (board) {
        const id = await newCanvas(code);
        const d = await canvasDir(code, id);
        const info = await readJson(d, 'info.json');
        info.name = 'From before';
        const st = { ...board, images: (await oldImages(code)).filter(im => im && (im.srcs || im.src)).map(im => ({ ...im, srcs: im.srcs || [im.src] })) };
        st.page = st.page || { cur: 0, count: 1, paper: [] };
        await saveBoard(c, d, info, st, null, new Set());
      }
      classrooms.set(code, c);            // only once it's all in the folder, so a retry picks up where this stopped
      done++;
    }
    toast(`Copied ${done} classroom${done === 1 ? '' : 's'} into your folder. Open one and give it a name.`, 5000);
  } catch {
    toast(`Copied ${done} of ${codes.length}, then something went wrong. Press Import them to try the rest again.`, 7000);
  } finally {
    spin.remove();
    bar.removeAttribute('aria-busy');
    for (const b of btns) b.disabled = false;
    renderList();
    refreshTodos();
    renderRecent();
    checkImport();
  }
}

// ---------- small things ----------
export function setUrl(p) {
  if (window.RTNLog) RTNLog.add('page', `teach.html${Object.keys(p).length ? '?' + Object.entries(p).map(([k, v]) => (v === '' ? k : `${k}=${v}`)).join('&') : ''}`);
  const u = new URL(location.href);
  u.search = '';
  for (const [k, v] of Object.entries(p)) u.searchParams.set(k, v);
  history.replaceState(null, '', u.pathname + u.search.replace(/=(&|$)/g, '$1'));
}

// Settings, and a classroom's own settings (its gear, on its page and on its whiteboard)
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './tag-input.js?v=50';
import { shared } from './shared.js?v=50';
import { $, $$, ask, B, el, toast } from './core.js?v=50';
import { root } from './folder.js?v=50';
import {
  classPrefs, classrooms, CUT_USUAL, cutOf, MAIN, mainPrefs, nameOf, PRAISE, saveSoon, START_TOOLS, STU_USUAL,
  tidyStu,
} from './classrooms.js?v=50';
import { drawTagWindow, refreshTraits } from './traits.js?v=50';

// ---------- settings ----------
let lastPraise = '';
export function pickPraise(c) {
  const S = classPrefs(c);
  if (!S.praise || !S.phrases.length) return '';
  const pool = S.phrases.length > 1 ? S.phrases.filter(p => p !== lastPraise) : S.phrases;
  lastPraise = pool[Math.floor(Math.random() * pool.length)];
  return lastPraise;
}
export function setPraise(on) {
  MAIN.settings.praise = !!on;
  saveSoon(MAIN);
  renderSettings();
}
export function setSetting(k, v) { MAIN.settings[k] = v; saveSoon(MAIN); renderSettings(); }

// ---------- a classroom's own settings (its ⚙, on its page and on its whiteboard) ----------
let gearClass = null;
export function openClassSettings(c) {
  if (!c) return;
  gearClass = c;
  classPrefs(c);
  $('#cg-title').textContent = `Settings for ${nameOf(c)}`;
  renderClassSettings();
  const d = $('#cg-dlg');
  if (!d.open) d.showModal();
}
// A change to how the student starts also reaches a student already in the room, if this classroom's board is open.
function setClassStu(patch) {
  const c = gearClass, P = classPrefs(c);
  P.stu = tidyStu({ ...P.stu, ...patch });
  saveSoon(c);
  if (shared.boardClass === c && B.studentStart) B.studentStart(P.stu, patch);
  renderClassSettings();
}
function renderClassSettings() {
  const c = gearClass;
  if (!c) return;
  const P = classPrefs(c), U = P.stu;
  const mark = (box, v) => { for (const b of $$('[data-v]', $(box))) b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); };
  mark('#cg-stu-tool', U.tool); mark('#cg-stu-color', U.color); mark('#cg-stu-size', U.size);
  $('#cg-stu-follow').checked = U.follow; $('#cg-stu-locktools').checked = U.lockTools;
  $('#cg-stu-lockview').checked = U.lockView; $('#cg-stu-paused').checked = U.paused;
  $('#cg-show-checks').checked = P.showChecks;
  $('#cg-praise').checked = P.praise;
  $('#cg-stu-pics').checked = P.stuPics;
  $('#cg-fact-days').value = String(P.factDays);
  const u = cutOf(c), M = MAIN.settings.cut;
  for (const [id, k] of [['#cg-cut-str', 'str'], ['#cg-cut-weak', 'weak']]) if (document.activeElement !== $(id)) $(id).value = String(u[k]);
  $('#cg-cut-note').textContent = P.cut ? `This classroom's own. Your main Settings say ${M.str}% and ${M.weak}%.` : 'The same as your main Settings.';
  $('#cg-cut-main').hidden = !P.cut;
  $('#cg-phrases').replaceChildren(...P.phrases.map((ph, i) => {
    const li = el('li', { class: 'tag-chip set-phrase' }, ph);
    const x = el('button', { type: 'button', 'aria-label': `Remove ${ph}`, title: 'Remove' }, '×');
    x.addEventListener('click', () => { P.phrases.splice(i, 1); saveSoon(c); renderClassSettings(); });
    li.append(x);
    return li;
  }));
  // The same switches in the Skill check window on this classroom's board.
  if (shared.boardClass === c) {
    for (const b of $$('.sk-show-on')) b.checked = P.showChecks;
    for (const b of $$('.sk-praise-on')) b.checked = P.praise;
  }
}
export function wireClassSettings() {
  const d = $('#cg-dlg');
  for (const [t, n] of B.studentTools) {
    const b = el('button', { type: 'button', 'data-v': t }, n);
    b.addEventListener('click', () => setClassStu({ tool: t }));
    $('#cg-stu-tool').append(b);
  }
  for (const [col, n] of B.colors) {
    const b = el('button', { type: 'button', class: 'swatch', 'aria-label': n, title: n, 'data-v': col });
    b.style.setProperty('--c', col);
    b.addEventListener('click', () => setClassStu(['pen', 'hl'].includes(classPrefs(gearClass).stu.tool) ? { color: col } : { color: col, tool: 'pen' }));
    $('#cg-stu-color').append(b);
  }
  B.sizeNames.forEach((n, i) => {
    const b = el('button', { type: 'button', 'data-v': String(i) }, n);
    b.addEventListener('click', () => setClassStu({ size: i }));
    $('#cg-stu-size').append(b);
  });
  for (const [id, k] of [['#cg-stu-follow', 'follow'], ['#cg-stu-locktools', 'lockTools'], ['#cg-stu-lockview', 'lockView'], ['#cg-stu-paused', 'paused']])
    $(id).addEventListener('change', e => setClassStu({ [k]: e.target.checked }));
  const flag = (id, k) => $(id).addEventListener('change', e => { classPrefs(gearClass)[k] = e.target.checked; saveSoon(gearClass); renderClassSettings(); });
  flag('#cg-show-checks', 'showChecks');
  flag('#cg-praise', 'praise');
  flag('#cg-stu-pics', 'stuPics');
  $('#cg-stu-pics').addEventListener('change', () => { if (shared.boardClass === gearClass && B.stuPicsChanged) B.stuPicsChanged(); });
  $('#cg-fact-days').addEventListener('change', e => {
    const v = Math.max(1, Math.min(30, Math.round(Number(e.target.value)) || 3));
    classPrefs(gearClass).factDays = v;
    e.target.value = String(v);
    saveSoon(gearClass);
  });
  // Strengths and weaknesses: a change here gives the classroom cutoffs of its own.
  for (const [id, k] of [['#cg-cut-str', 'str'], ['#cg-cut-weak', 'weak']]) $(id).addEventListener('change', e => {
    const c = gearClass, v = Math.round(Number(e.target.value));
    if (!(v >= 1 && v <= 100)) { renderClassSettings(); return; }
    classPrefs(c).cut = { ...cutOf(c), [k]: v };
    saveSoon(c);
    cutChanged(c);
    renderClassSettings();
  });
  $('#cg-cut-main').addEventListener('click', () => {
    classPrefs(gearClass).cut = null;
    saveSoon(gearClass);
    cutChanged(gearClass);
    renderClassSettings();
  });
  $('#cg-phrase-add').addEventListener('submit', e => {
    e.preventDefault();
    const t = $('#cg-phrase-text').value.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!t) return;
    $('#cg-phrase-text').value = '';
    const P = classPrefs(gearClass);
    if (!P.phrases.includes(t)) P.phrases.push(t);
    saveSoon(gearClass);
    renderClassSettings();
  });
  $('#cg-main').addEventListener('click', async () => {
    if (!await ask('Put this classroom back to your main Settings: how the student starts, the praise, and where strengths and weaknesses begin?', { ok: 'Put back' })) return;
    const c = gearClass, keep = classPrefs(c);
    c.prefs = { ...mainPrefs(), showChecks: keep.showChecks, stuPics: keep.stuPics, factDays: keep.factDays };
    saveSoon(c);
    if (shared.boardClass === c && B.studentStart) B.studentStart(c.prefs.stu, { ...c.prefs.stu });
    cutChanged(c);
    renderClassSettings();
  });
  const close = () => d.close();
  $('#cg-close').addEventListener('click', close);
  $('#cg-done').addEventListener('click', close);
  d.addEventListener('click', e => { if (e.target === d) close(); });
}
// Settings › On a canvas, Students, reMarkable: the buttons are made once, then only marked.
export function buildCanvasSettings() {
  const seg = (box, k) => { for (const b of $$('button', box)) b.addEventListener('click', () => setSetting(k, b.dataset.v)); };
  seg($('#set-tb'), 'tb');
  // A new student: tool, color (which hands them the pen, as on a canvas), thickness, and the switches.
  const stu = patch => setSetting('stu', { ...MAIN.settings.stu, ...patch });
  for (const [t, n] of B.studentTools) {
    const b = el('button', { type: 'button', 'data-v': t }, n);
    b.addEventListener('click', () => stu({ tool: t }));
    $('#set-stu-tool').append(b);
  }
  for (const [c, n] of B.colors) {
    const b = el('button', { type: 'button', class: 'swatch', 'aria-label': n, title: n, 'data-v': c });
    b.style.setProperty('--c', c);
    b.addEventListener('click', () => stu(['pen', 'hl'].includes(MAIN.settings.stu.tool) ? { color: c } : { color: c, tool: 'pen' }));
    $('#set-stu-color').append(b);
  }
  B.sizeNames.forEach((n, i) => {
    const b = el('button', { type: 'button', 'data-v': String(i) }, n);
    b.addEventListener('click', () => stu({ size: i }));
    $('#set-stu-size').append(b);
  });
  for (const [id, k] of [['#set-stu-follow', 'follow'], ['#set-stu-locktools', 'lockTools'], ['#set-stu-lockview', 'lockView'], ['#set-stu-paused', 'paused']])
    $(id).addEventListener('change', e => stu({ [k]: e.target.checked }));
  $('#set-stu-reset').addEventListener('click', () => setSetting('stu', { ...STU_USUAL, color: B.colors[0][0] }));
  for (const [box, k] of [['#set-pen', 'pen'], ['#set-hl', 'hl']]) for (const [c, n] of B.colors) {
    const b = el('button', { type: 'button', class: 'swatch', 'aria-label': n, title: n, 'data-v': c });
    b.style.setProperty('--c', c);
    b.addEventListener('click', () => setSetting(k, c));
    $(box).append(b);
  }
  for (const [box, k] of [['#set-pen-size', 'penSize'], ['#set-hl-size', 'hlSize']]) B.sizeNames.forEach((n, i) => {
    const b = el('button', { type: 'button', 'data-v': String(i) }, n);
    b.addEventListener('click', () => setSetting(k, i));
    $(box).append(b);
  });
  for (const [k, n] of B.papers) $('#set-paper').append(el('option', { value: k }, n));
  $('#set-paper').addEventListener('change', e => setSetting('paper', e.target.value));
  $('#set-lesson-min').addEventListener('change', e => { const v = Math.round(+e.target.value); if (v >= 5 && v <= 240) setSetting('lessonMin', v); else renderSettings(); });
  for (const [id, k] of [['#set-mouse-tool', 'mouseTool'], ['#set-rm-tool', 'rmTool']]) {
    for (const [t, n] of START_TOOLS) $(id).append(el('option', { value: t }, n));
    $(id).addEventListener('change', e => setSetting(k, e.target.value));
  }
  $('#set-rm-auto').addEventListener('change', e => setSetting('rmAuto', e.target.checked));
  // Strengths and weaknesses: for every classroom without cutoffs of its own.
  for (const [id, k] of [['#set-cut-str', 'str'], ['#set-cut-weak', 'weak']]) $(id).addEventListener('change', e => {
    const v = Math.round(Number(e.target.value));
    if (!(v >= 1 && v <= 100)) { renderSettings(); return; }
    setSetting('cut', { ...MAIN.settings.cut, [k]: v });
    cutChanged();
  });
  $('#set-cut-reset').addEventListener('click', () => { setSetting('cut', { ...CUT_USUAL }); cutChanged(); });
}
// New cutoffs (for one classroom, or the main ones for all): its strengths, growths and weaknesses again.
function cutChanged(c) {
  for (const k of classrooms.values()) if (!c || k === c) refreshTraits(k);
  if (shared.tagWin && (!c || shared.tagWin.c === c)) drawTagWindow();
}
export function renderSettings() {
  const S = MAIN.settings;
  if (window.RTNWidgets && window.RTNWidgets.newSizes) window.RTNWidgets.newSizes(S.wgSizes);     // new graphs start so
  for (const b of $$('.praise-on')) b.checked = !!S.praise;
  const mark = (box, v) => { for (const b of $$('[data-v]', $(box))) b.setAttribute('aria-pressed', String(b.dataset.v === String(v))); };
  mark('#set-tb', S.tb);
  const U = S.stu;
  mark('#set-stu-tool', U.tool); mark('#set-stu-color', U.color); mark('#set-stu-size', U.size);
  $('#set-stu-follow').checked = U.follow; $('#set-stu-locktools').checked = U.lockTools;
  $('#set-stu-lockview').checked = U.lockView; $('#set-stu-paused').checked = U.paused;
  $('#set-stu-reset').hidden = Object.entries({ ...STU_USUAL, color: B.colors[0][0] }).every(([k, v]) => U[k] === v);
  mark('#set-pen', S.pen); mark('#set-hl', S.hl); mark('#set-pen-size', S.penSize); mark('#set-hl-size', S.hlSize);
  $('#set-paper').value = S.paper;
  $('#set-lesson-min').value = S.lessonMin;
  $('#set-mouse-tool').value = S.mouseTool; $('#set-rm-tool').value = S.rmTool;
  $('#set-rm-auto').checked = !!S.rmAuto;
  $('#set-cut-str').value = String(S.cut.str);
  $('#set-cut-weak').value = String(S.cut.weak);
  $('#set-cut-reset').hidden = S.cut.str === CUT_USUAL.str && S.cut.weak === CUT_USUAL.weak;
  const ul = $('#set-phrases');
  if (!ul) return;
  ul.replaceChildren(...S.phrases.map((ph, i) => {
    const li = el('li', { class: 'tag-chip set-phrase' }, ph);
    const x = el('button', { type: 'button', 'aria-label': `Remove ${ph}`, title: 'Remove' }, '×');
    x.addEventListener('click', () => { S.phrases.splice(i, 1); saveSoon(MAIN); renderSettings(); });
    li.append(x);
    return li;
  }));
  $('#set-phrases-none').hidden = S.phrases.length > 0;
  $('#set-phrase-reset').hidden = PRAISE.every(p => S.phrases.includes(p));
}

// The reMarkable pen: the bridge files, made next to the Classroom Data folder.
const crlf = lines => lines.join('\r\n') + '\r\n';
const BRIDGE_FILES = {
  'Start reMarkable bridge.bat': crlf(['@echo off', 'title reMarkable bridge', 'cd /d "%~dp0"', 'python remarkable-bridge.py %*', 'pause']),
  'Set up reMarkable (run once).bat': crlf([
    '@echo off',
    'title Set up the reMarkable bridge',
    'cd /d "%~dp0"',
    'echo This sets up the reMarkable pen on this computer. You only need to run it once',
    'echo (and again if a reMarkable software update stops the pen connecting).',
    'echo.',
    'where python >nul 2>nul',
    'if errorlevel 1 (',
    '  echo Python is not installed. Install it from https://www.python.org/downloads/',
    '  echo and tick "Add python.exe to PATH" in the installer. Then run this again.',
    '  pause',
    '  exit /b',
    ')',
    'where ssh >nul 2>nul',
    'if errorlevel 1 (',
    '  echo ssh is missing. In Windows Settings, open System, then Optional features,',
    '  echo and add "OpenSSH Client". Then run this again.',
    '  pause',
    '  exit /b',
    ')',
    'set "KEY=%USERPROFILE%\\.ssh\\id_ed25519_remarkable"',
    'if not exist "%USERPROFILE%\\.ssh" mkdir "%USERPROFILE%\\.ssh"',
    'if not exist "%KEY%" (',
    '  echo Making a login key for the reMarkable...',
    '  ssh-keygen -q -t ed25519 -N "" -C rtn-remarkable -f "%KEY%"',
    ')',
    'echo.',
    'echo Plug the reMarkable into this computer with its USB cable, and unlock it.',
    "echo It asks for the reMarkable's password once. On the reMarkable, open Settings,",
    'echo then General, then About, then Copyrights and licenses: the password is near the bottom.',
    'echo (On a Paper Pro, Developer mode has to be on first.)',
    'echo.',
    'pause',
    'type "%KEY%.pub" | ssh -o StrictHostKeyChecking=accept-new root@10.11.99.1 "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"',
    'echo.',
    'ssh -i "%KEY%" -o BatchMode=yes -o ConnectTimeout=5 root@10.11.99.1 "echo ok" >nul 2>nul',
    'if errorlevel 1 (',
    '  echo That did not work. Check the cable and the password, and run this again.',
    ') else (',
    '  echo All set. Before a lesson, run "Start reMarkable bridge" and keep its window open,',
    "  echo then switch on \"reMarkable pen\" in the classroom's ... menu.",
    ')',
    'pause',
  ]),
};
export async function makeBridge() {
  const btn = $('#set-rm-save');
  btn.disabled = true;
  try {
    const r = await fetch(new URL('tools/remarkable-bridge/remarkable-bridge.py', location.href), { cache: 'no-cache' });
    if (!r.ok) throw new Error('fetch');
    const files = { 'remarkable-bridge.py': await r.text(), ...BRIDGE_FILES };
    const dir = await root.getDirectoryHandle('reMarkable Bridge', { create: true });
    for (const [name, text] of Object.entries(files)) {
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(new Blob([text], { type: 'text/plain' }));
      await w.close();
    }
    $('#set-rm-done').hidden = false;
    $('#set-rm-done').textContent = `Done: the files are in "${root.name} › reMarkable Bridge". Now do step 3.`;
  } catch {
    toast('Could not make the bridge files. Check that the classroom folder is still there, and try again.', 5000);
  } finally { btn.disabled = false; }
}

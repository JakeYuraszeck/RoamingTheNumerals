/*
 * The teaching page's background log: a running list, with the time, of what the page does (buttons pressed, pages
 * opened, tools picked, students joining and leaving, saves, the reMarkable, errors), kept in this browser for the
 * last few days. Settings › Background log saves it as a text file, to look into something odd at a given time.
 * Nothing written on the board is kept, and nothing leaves this computer unless the file is sent on.
 *
 * window.RTNLog.add(kind, text): one line.  window.RTNLog.text(): the whole log, oldest first, as text.
 */
(function () {
  'use strict';
  const DB = 'rtn-debug-log', STORE = 'lines', KEEP = 4 * 24 * 3600 * 1000, MAX_LEN = 300;
  const OFF_KEY = 'rtn-debug-log-off';
  const off = () => { try { return localStorage.getItem(OFF_KEY) === '1'; } catch { return false; } };
  // Each tab gets a short name, so lines from two tabs open at once can be told apart.
  const tab = Math.random().toString(36).slice(2, 6).toUpperCase();
  let queue = [], flushT = null, dbP = null;

  function db() {
    if (!dbP) dbP = new Promise((res, rej) => {
      const q = indexedDB.open(DB, 1);
      q.onupgradeneeded = () => q.result.createObjectStore(STORE, { autoIncrement: true });
      q.onsuccess = () => res(q.result);
      q.onerror = () => rej(q.error);
    });
    return dbP;
  }
  // Lines are written a few at a time, every couple of seconds, so the log costs next to nothing.
  async function flush() {
    flushT = null;
    if (!queue.length) return;
    const list = queue;
    queue = [];
    try {
      const d = await db(), tx = d.transaction(STORE, 'readwrite'), s = tx.objectStore(STORE);
      for (const l of list) s.add(l);
    } catch { /* no log is better than a broken page */ }
  }
  function add(kind, text) {
    if (off()) return;
    let msg = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (msg.length > MAX_LEN) msg = msg.slice(0, MAX_LEN) + '…';
    queue.push({ t: Date.now(), tab, kind: String(kind).slice(0, 12), msg });
    if (!flushT) flushT = setTimeout(flush, 2000);
  }
  // Lines older than a few days go, once when the page opens.
  async function prune() {
    try {
      const d = await db(), s = d.transaction(STORE, 'readwrite').objectStore(STORE), old = Date.now() - KEEP;
      s.openCursor().onsuccess = e => {
        const c = e.target.result;
        if (c && c.value && c.value.t < old) { c.delete(); c.continue(); }
      };
    } catch { /* fine */ }
  }
  async function all() {
    await flush();
    const d = await db();
    return new Promise((res, rej) => {
      const q = d.transaction(STORE).objectStore(STORE).getAll();
      q.onsuccess = () => res(q.result || []);
      q.onerror = () => rej(q.error);
    });
  }
  const pad = (v, n = 2) => String(v).padStart(n, '0');
  const stamp = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; };
  async function text() {
    const list = await all();
    const zone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; } })();
    const head = [`Roaming the Numerals teaching log, saved ${stamp(Date.now())}${zone ? ` (${zone})` : ''}`,
      `Build ${(document.querySelector('meta[name="rtn-build"]') || {}).content || '?'} · ${navigator.userAgent}`,
      'Time · tab · kind · what happened', ''];
    return head.concat(list.map(l => `${stamp(l.t)}  ${l.tab}  ${l.kind.padEnd(7)} ${l.msg}`)).join('\n');
  }
  async function clear() {
    queue = [];
    try { const d = await db(); d.transaction(STORE, 'readwrite').objectStore(STORE).clear(); } catch { /* fine */ }
  }

  // ---------- what's written down by itself ----------
  // A short name for what was clicked: its label, title or text.
  function what(el) {
    const name = el.getAttribute('aria-label') || el.title || el.textContent || el.value || '';
    const id = el.id ? `#${el.id}` : '';
    return `${el.tagName.toLowerCase()}${id} "${String(name).replace(/\s+/g, ' ').trim().slice(0, 60)}"`;
  }
  document.addEventListener('click', e => {
    const el = e.target && e.target.closest && e.target.closest('button, a, [role=menuitem], input[type=checkbox], input[type=radio], select, summary, label');
    if (el) add('click', what(el));
  }, true);
  document.addEventListener('change', e => {
    const el = e.target;
    if (el && el.tagName === 'SELECT') add('change', `${what(el)} → ${el.value}`);
  }, true);
  document.addEventListener('keydown', e => {
    // Shortcuts only (with Ctrl, or a key on its own outside a text box): never what is typed.
    const typing = e.target && e.target.closest && e.target.closest('input, textarea, [contenteditable]');
    if (e.ctrlKey || e.metaKey) add('key', `${e.ctrlKey ? 'Ctrl+' : 'Cmd+'}${e.shiftKey ? 'Shift+' : ''}${e.key}`);
    else if (!typing && (e.key.length === 1 || ['Escape', 'Delete', 'Backspace'].includes(e.key))) add('key', e.key);
  }, true);
  addEventListener('error', e => add('error', `${e.message || 'error'} at ${(e.filename || '').split('/').pop()}:${e.lineno || 0}:${e.colno || 0}${e.error && e.error.stack ? ' · ' + e.error.stack.split('\n').slice(1, 4).join(' | ') : ''}`));
  addEventListener('unhandledrejection', e => {
    const r = e.reason;
    add('error', `Unhandled: ${r && r.message ? r.message : String(r)}${r && r.stack ? ' · ' + r.stack.split('\n').slice(1, 4).join(' | ') : ''}`);
  });
  for (const k of ['error', 'warn']) {
    const orig = console[k].bind(console);
    console[k] = (...a) => { add(k, a.map(v => (v && v.message) || (typeof v === 'string' ? v : (() => { try { return JSON.stringify(v); } catch { return String(v); } })())).join(' ')); orig(...a); };
  }
  document.addEventListener('visibilitychange', () => add('tab', document.hidden ? 'Tab hidden' : 'Tab shown'));
  addEventListener('pagehide', () => { add('tab', 'Page closed or reloaded'); flush(); });
  add('tab', `Page opened: ${location.pathname.split('/').pop()}${location.search}`);
  prune();

  window.RTNLog = { add, text, clear, off, setOff(v) { try { localStorage.setItem(OFF_KEY, v ? '1' : '0'); } catch { /* fine */ } } };
})();

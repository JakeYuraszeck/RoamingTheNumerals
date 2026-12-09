/*
 * Questions asked on the page itself, in place of the browser's own confirm() and prompt() boxes. The browser's
 * boxes freeze the whole page while they wait, and Chrome sometimes fails to draw one: the page then looks blank
 * and nothing can be clicked until it is reloaded. These never block anything.
 *
 * await RTNAsk.ask('Delete it?', { ok: 'Delete', danger: true })   → true or false
 * await RTNAsk.text('Name the folder', 'Old name')                  → the words typed, or null if cancelled
 */
(function () {
  'use strict';
  let open = null;                 // the question showing now; a second one waits its turn
  const waiting = [];

  function show(q) {
    open = q;
    const d = document.createElement('dialog');
    d.className = 'ask-dlg';
    d.setAttribute('aria-label', q.title || 'Question');
    const p = document.createElement('p');
    p.className = 'ask-text';
    p.textContent = q.text;
    d.append(p);
    let inp = null;
    if (q.input) {
      inp = document.createElement('input');
      inp.className = 'ask-in';
      inp.type = 'text';
      inp.value = q.value || '';
      inp.autocomplete = 'off';
      inp.setAttribute('aria-label', q.text);
      d.append(inp);
    }
    const row = document.createElement('div');
    row.className = 'ask-row';
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'ask-no';
    no.textContent = q.cancel || 'Cancel';
    const yes = document.createElement('button');
    yes.type = 'button';
    yes.className = 'ask-yes' + (q.danger ? ' ask-danger' : '');
    yes.textContent = q.ok || 'OK';
    row.append(no, yes);
    d.append(row);
    let done = false;
    const finish = v => {
      if (done) return;
      done = true;
      try { d.close(); } catch { /* fine */ }
      d.remove();
      open = null;
      q.res(v);
      if (waiting.length) show(waiting.shift());
    };
    yes.addEventListener('click', () => finish(inp ? inp.value : true));
    no.addEventListener('click', () => finish(inp ? null : false));
    d.addEventListener('cancel', e => { e.preventDefault(); finish(inp ? null : false); });   // Escape
    d.addEventListener('keydown', e => {
      e.stopPropagation();          // keys typed here are not board shortcuts
      if (e.key === 'Enter' && inp && e.target === inp) { e.preventDefault(); finish(inp.value); }
    });
    // A click on the dimmed page around it cancels.
    d.addEventListener('click', e => {
      if (e.target !== d) return;
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) finish(inp ? null : false);
    });
    document.body.append(d);
    try { d.showModal(); } catch { d.setAttribute('open', ''); }
    if (inp) { inp.focus(); inp.select(); } else (q.danger ? no : yes).focus();
  }
  function queue(q) {
    return new Promise(res => {
      q.res = res;
      if (open) waiting.push(q); else show(q);
    });
  }
  const ask = (text, o = {}) => queue(Object.assign({ text }, o));
  const text = (prompt, value = '', o = {}) => queue(Object.assign({ text: prompt, value, input: true, ok: 'OK' }, o));
  window.RTNAsk = { ask, text };
})();

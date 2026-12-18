/* Roaming the Numerals: the student's homework page (homework.html?k=KEY).
 *
 * The homework link carries the classroom's key. The page lists the assignments with their due dates, and the
 * teacher's comments and grades; an assignment's questions are done one at a time. Each try is a new version of the
 * question (new numbers). A question with set answers says on the spot whether the answer is right; one without is
 * handed in, and the teacher grades it and writes back. The chat beside the work asks the teacher; Highlight and Snip
 * on a question put a picture of that part in the message.
 *
 * Everything goes through hwdb.js (Firebase), so it works while the teacher's page is closed.
 */
(() => {
  'use strict';
  const U = window.RTNHwUI, Q = window.RTNQuestions, { el } = U;
  const $ = s => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const KEY = (params.get('k') || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
  const BASE = 'hw/' + KEY;
  const S = { db: null, hw: null, sets: [], tries: [], chat: [], at: null, draft: { pic: null }, shown: false };
  const teacher = () => (S.hw && S.hw.teacher) || 'your teacher';
  const Teacher = () => (S.hw && S.hw.teacher) || 'Your teacher';

  // ---------- small things ----------
  let toastT = 0;
  function toast(t, ms = 3200) {
    const e = $('#hw-toast');
    e.textContent = t; e.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { e.hidden = true; }, ms);
  }
  function gate(h, p) {
    $('#hw-app').hidden = true;
    $('#hw-gate').hidden = false;
    $('#hw-gate-h').textContent = h;
    $('#hw-gate-p').textContent = p || '';
  }
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(`rtn-hw-${k}-${KEY}`)); return v == null ? d : v; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(`rtn-hw-${k}-${KEY}`, JSON.stringify(v)); } catch { /* full: fine */ } },
  };
  const setOf = id => S.sets.find(s => s.id === id) || null;
  const qTitle = (set, i) => `${set.title || 'Homework'}, question ${i + 1}`;

  // ---------- start ----------
  async function start() {
    if (!KEY) { gate('Open your homework link', 'Open the homework link your teacher sent you. It has your classroom\u2019s key in it.'); return; }
    if (!window.RTNHw || !window.RTNHw.on()) { gate('Homework isn\u2019t ready yet', 'Your teacher hasn\u2019t finished setting up homework. Try again later.'); return; }
    if (!Q) { gate('Something didn\u2019t load', 'Reload this page. If it keeps happening, tell your teacher.'); return; }
    try { S.db = await window.RTNHw.open(); } catch { gate('Couldn\u2019t reach your homework', 'Check your internet connection, then reload this page.'); return; }
    const fail = () => gate('Couldn\u2019t reach your homework', 'Check your internet connection, then reload this page.');
    S.db.doc(BASE, d => {
      if (!d || d.off) { gate('This homework link doesn\u2019t work anymore', 'Ask your teacher for a new homework link.'); return; }
      S.hw = d;
      if (!S.shown) { S.shown = true; $('#hw-gate').hidden = true; $('#hw-app').hidden = false; }
      $('#hw-who').textContent = d.student ? `${d.student}` : '';
      $('#hw-chat-h').textContent = `Ask ${teacher()}`;
      document.title = `Homework${d.student ? ' for ' + d.student : ''} | Roaming the Numerals`;
      render();
    }, fail);
    S.db.col(BASE + '/sets', l => { S.sets = l; render(); }, {}, fail);
    S.db.col(BASE + '/tries', l => { S.tries = l; render(); }, {}, fail);
    S.db.col(BASE + '/chat', l => { S.chat = l; renderChat(); }, {}, fail);
    // Back from an assignment with the browser's back button.
    addEventListener('popstate', () => { const s = history.state; openAt(s && s.set, s && s.qi, false); });
  }

  // ---------- what shows ----------
  let renderT = 0;
  function render() {
    cancelAnimationFrame(renderT);
    renderT = requestAnimationFrame(() => {
      if (!S.hw) return;
      if (S.at && setOf(S.at.set)) renderSet(); else { S.at = null; renderList(); }
    });
  }
  // Not done first, soonest due first; then the finished ones, newest first.
  function ordered() {
    const sc = new Map(S.sets.map(s => [s.id, U.score(s, S.tries)]));
    const open = S.sets.filter(s => !sc.get(s.id).all).sort((a, b) => (a.due || 9e15) - (b.due || 9e15));
    const done = S.sets.filter(s => sc.get(s.id).all).sort((a, b) => (b.due || b.made || 0) - (a.due || a.made || 0));
    return { list: [...open, ...done], sc };
  }
  const resSeen = () => store.get('res', {});
  function renderList() {
    $('#hw-list').hidden = false; $('#hw-set').hidden = true;
    const ul = $('#hw-sets'), { list, sc } = ordered(), seen = resSeen();
    ul.replaceChildren();
    $('#hw-none').hidden = list.length > 0;
    for (const set of list) {
      const s = sc.get(set.id), due = U.dueText(set.due);
      const b = el('button', { type: 'button', class: 'hw-set-card' + (s.all ? ' done' : due.late ? ' late' : due.soon ? ' soon' : '') });
      b.append(el('span', { class: 'hw-sc-title' }, set.title || 'Homework'));
      b.append(el('span', { class: 'hw-sc-due' }, due.text + (due.when && !s.all ? ` · ${due.when}` : '')));
      const n = (set.qs || []).length;
      let state;
      if (s.all) state = 'All done';
      else if (!s.tried) state = `${n} question${n === 1 ? '' : 's'} · not started`;
      else state = `${s.done} of ${n} done` + (s.waiting ? ` · ${s.waiting} waiting for ${teacher()}` : '');
      b.append(el('span', { class: 'hw-sc-state' }, state));
      if (set.res && (set.res.grade || set.res.comment)) {
        const fresh = (set.res.t || 0) > (seen[set.id] || 0);
        b.append(el('span', { class: 'hw-sc-res' + (fresh ? ' fresh' : '') },
          fresh ? el('span', { class: 'hw-badge' }, 'New') : null,
          set.res.grade ? el('b', {}, `Grade: ${set.res.grade}`) : null,
          set.res.comment ? el('span', { class: 'hw-sc-comment' }, `\u201c${set.res.comment}\u201d`) : null));
      }
      if (s.qs.some(x => x.s != null)) b.append(el('span', { class: 'hw-sc-score' }, `${U.ptsText(s.got)} of ${U.ptsText(s.of)} points`));
      b.addEventListener('click', () => openAt(set.id, null));
      ul.append(el('li', {}, b));
    }
  }

  function openAt(setId, qi, push = true) {
    const set = setId && setOf(setId);
    if (!set) { S.at = null; if (push) history.pushState(null, ''); renderList(); scrollTo(0, 0); return; }
    const sc = U.score(set, S.tries);
    // The first question still to do (not done, and not handed in waiting for a grade).
    if (!qi || !(set.qs || []).some(q => q.id === qi)) qi = (sc.qs.find(x => !x.fin && !x.wait) || sc.qs.find(x => !x.fin) || sc.qs[0] || {}).qe?.id || null;
    const same = S.at && S.at.set === setId;
    S.at = { set: setId, qi };
    if (push) history.pushState({ set: setId, qi }, '');
    if (set.res && (set.res.grade || set.res.comment)) { const seen = resSeen(); seen[set.id] = Date.now(); store.set('res', seen); }
    renderSet(true);
    if (!same) scrollTo(0, 0);
  }
  $('#hw-back').addEventListener('click', () => openAt(null));

  function renderSet(fresh) {
    const set = setOf(S.at.set);
    $('#hw-list').hidden = true; $('#hw-set').hidden = false;
    const sc = U.score(set, S.tries), due = U.dueText(set.due);
    $('#hw-set-h').textContent = set.title || 'Homework';
    const dueEl = $('#hw-set-due');
    dueEl.textContent = due.text + (due.when ? ` · ${due.when}` : '');
    dueEl.className = 'hw-due' + (sc.all ? '' : due.late ? ' late' : due.soon ? ' soon' : '');
    $('#hw-set-note').hidden = !set.note;
    $('#hw-set-note').textContent = set.note || '';
    // The teacher's grade and comment on the whole assignment, and the points so far.
    const res = $('#hw-set-res');
    res.replaceChildren();
    const hasRes = set.res && (set.res.grade || set.res.comment);
    if (hasRes) {
      res.append(el('p', { class: 'hw-res-h' }, `From ${teacher()}`));
      if (set.res.grade) res.append(el('p', { class: 'hw-res-grade' }, `Grade: ${set.res.grade}`));
      if (set.res.comment) res.append(el('p', { class: 'hw-res-comment' }, set.res.comment));
    }
    const pts = sc.qs.some(x => x.s != null) ? `${U.ptsText(sc.got)} of ${U.ptsText(sc.of)} points` + (sc.all ? '' : ' so far') : '';
    if (pts) res.append(el('p', { class: 'hw-res-pts' }, pts));
    res.hidden = !hasRes && !pts;
    // The questions, as tabs.
    const tabs = $('#hw-qtabs');
    tabs.replaceChildren(...sc.qs.map((x, i) => {
      const b = el('button', { type: 'button', class: 'hw-qtab' + (x.qe.id === S.at.qi ? ' on' : '') + (x.fin ? ' fin' : x.wait ? ' wait' : x.tries.length ? ' tried' : ''),
        'aria-current': x.qe.id === S.at.qi ? 'true' : null,
        title: x.fin ? (x.right ? 'Right' : 'Graded') : x.wait ? `Handed in: waiting for ${teacher()}` : x.tries.length ? 'Tried' : 'Not tried yet' },
      el('span', { class: 'hw-qtab-n' }, String(i + 1)), el('span', { class: 'hw-qtab-i', 'aria-hidden': 'true' }, x.fin ? '\u2713' : x.wait ? '\u2026' : ''));
      b.addEventListener('click', () => { S.at.qi = x.qe.id; history.replaceState({ set: set.id, qi: x.qe.id }, ''); renderSet(true); });
      return el('li', {}, b);
    }));
    const i = sc.qs.findIndex(x => x.qe.id === S.at.qi);
    if (i >= 0) renderQ(set, sc.qs[i], i, fresh);
  }

  // ---------- one question ----------
  // The version being worked on, kept so a reload shows the same one: { [set:qi]: { vj, done (the try's id) } }.
  const curKey = (set, qe) => set.id + ':' + qe.id;
  const curs = () => store.get('cur', {});
  function curOf(set, qe) {
    const all = curs(), k = curKey(set, qe);
    let c = all[k];
    if (!c || !U.parse(c.vj)) {
      const ver = U.newVer(qe);
      if (!ver) return null;
      c = all[k] = { vj: JSON.stringify(ver), done: null };
      store.set('cur', all);
    }
    return c;
  }
  function nextVer(set, qe) {
    const all = curs();
    delete all[curKey(set, qe)];
    store.set('cur', all);
  }
  let qShown = '';             // what the question area shows, so a change elsewhere doesn't redraw what's being typed
  async function renderQ(set, x, i, fresh) {
    const box = $('#hw-q'), qe = x.qe, cur = curOf(set, qe);
    if (!cur) { box.replaceChildren(el('p', { class: 'hw-muted' }, 'This question couldn\u2019t be made. Tell your teacher.')); return; }
    const done = cur.done ? S.tries.find(t => t.id === cur.done) : null;
    const sig = JSON.stringify([set.id, qe.id, cur.vj.length, cur.vj.slice(-40), cur.done, !!done, done && done._pending, done && done.g, x.tries.length, x.tries.map(t => t.g && t.g.t)]);
    if (!fresh && sig === qShown) return;
    qShown = sig;
    const ver = U.parse(cur.vj), keys = U.keysOf(ver);
    const head = el('div', { class: 'hw-q-head' }, el('h3', {}, `Question ${i + 1}`), statusOf(x));
    // The question, with Highlight and Snip to ask about part of it.
    const card = el('div', { class: 'hw-q-card' });
    const tools = el('div', { class: 'hw-q-tools', role: 'toolbar', 'aria-label': 'Ask about part of the question' });
    card.append(tools);
    const wrap = el('div', { class: 'hw-q-wrap' });
    card.append(wrap);
    // The answer.
    const ans = el('div', { class: 'hw-ans' });
    box.replaceChildren(head, card, ans);
    const cv = await U.paint(ver, Math.max(260, Math.min(760, wrap.clientWidth || box.clientWidth || 700)));
    if (!box.contains(wrap)) return;
    wrap.append(cv);
    markable(wrap, cv, tools, { set, qe, i });
    if (done) answered(ans, set, x, ver, done);
    else answerForm(ans, set, x, ver, keys);
    // Earlier tries.
    const old = x.tries.filter(t => !done || t.id !== done.id).reverse();
    if (old.length) box.append(triesList(old, x));
  }
  function statusOf(x) {
    if (x.right) return el('span', { class: 'hw-pill ok' }, '\u2713 Right');
    if (x.fin && x.s != null) return el('span', { class: 'hw-pill ok' }, `Graded: ${U.ptsText(x.s)} of ${U.ptsText(x.pts)}`);
    if (x.wait) return el('span', { class: 'hw-pill wait' }, `Handed in: waiting for ${teacher()}`);
    if (x.tries.length) return el('span', { class: 'hw-pill' }, `${x.tries.length} tr${x.tries.length === 1 ? 'y' : 'ies'} so far`);
    return el('span', { class: 'hw-pill' }, `${U.ptsText(x.pts)} point${x.pts === 1 ? '' : 's'}`);
  }

  // A box to type an answer in: the question maker's math box when it has one, else a plain one.
  function mathBox(text, change) {
    if (Q.MField) {
      const f = new Q.MField(text || '', { fs: 18, block: true, minW: 160, change: m => change(m.text) });
      return { el: f.el, value: () => f.text };
    }
    const inp = el('input', { type: 'text', class: 'hw-ans-in', autocomplete: 'off', spellcheck: 'false', placeholder: 'Type your answer', value: text || '' });
    inp.addEventListener('input', () => change(inp.value));
    return { el: inp, value: () => inp.value, focus: () => inp.focus() };
  }
  function answerForm(box, set, x, ver, keys) {
    const draftK = curKey(set, x.qe), drafts = store.get('draft', {}), dr = drafts[draftK] || {};
    const keep = () => { const all = store.get('draft', {}); all[draftK] = dr; store.set('draft', all); };
    const form = el('form', { class: 'hw-ans-form' });
    const boxes = new Map();
    let pic = dr.pic || null;
    if (keys.length) {
      form.append(el('p', { class: 'hw-ans-h' }, keys.length > 1 ? 'Your answers' : 'Your answer'));
      for (const k of keys) {
        const b = mathBox((dr.a || {})[k.id], t => { dr.a = { ...(dr.a || {}), [k.id]: t }; keep(); });
        boxes.set(k.id, b);
        form.append(el('label', { class: 'hw-ans-row' }, k.l ? el('span', { class: 'hw-ans-l' }, k.l) : null, b.el,
          k.list ? el('span', { class: 'hw-ans-tip' }, 'commas between, any order') : null));
      }
    } else {
      form.append(el('p', { class: 'hw-ans-h' }, `Your answer and your work (${teacher()} grades this one)`));
      const ta = el('textarea', { class: 'hw-ans-text', rows: '4', maxlength: '4000', placeholder: 'Write your answer, and how you got it…' });
      ta.value = dr.text || '';
      ta.addEventListener('input', () => { dr.text = ta.value; keep(); });
      boxes.set('text', { el: ta, value: () => ta.value });
      form.append(ta);
    }
    // A photo of the work on paper (any question).
    const picBox = el('div', { class: 'hw-ans-pic' });
    const file = el('input', { type: 'file', accept: 'image/*', hidden: true });
    const addPic = el('button', { type: 'button', class: 'hw-chip' }, '\ud83d\udcf7 Add a photo of your work');
    addPic.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      const url = await U.shrink(f, 1600, 450000).catch(() => null);
      if (!url) { toast('That picture couldn\u2019t be used. Try another.'); return; }
      pic = url; dr.pic = url; keep(); showPic();
    });
    function showPic() {
      picBox.replaceChildren(addPic, file);
      if (!pic) return;
      const x2 = el('button', { type: 'button', class: 'hw-x', title: 'Take the photo off', 'aria-label': 'Take the photo off' }, '\u00d7');
      x2.addEventListener('click', () => { pic = null; delete dr.pic; keep(); showPic(); });
      picBox.append(el('span', { class: 'hw-thumb' }, el('img', { src: pic, alt: 'Your photo' }), x2));
      addPic.textContent = '\ud83d\udcf7 Change the photo';
    }
    showPic();
    form.append(picBox);
    const go = el('button', { type: 'submit', class: 'hw-btn' }, keys.length ? 'Check' : 'Hand in');
    const other = el('button', { type: 'button', class: 'hw-btn hw-btn-soft' }, 'Try a different version');
    other.title = 'New numbers, the same kind of question';
    other.addEventListener('click', () => { nextVer(set, x.qe); delete drafts[draftK]; store.set('draft', { ...store.get('draft', {}), [draftK]: undefined }); renderSet(true); });
    form.append(el('div', { class: 'hw-ans-go' }, go, other));
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const a = {};
      for (const [id, b] of boxes) a[id] = String(b.value() || '').trim();
      if (keys.length ? keys.some(k => !a[k.id]) : !a.text && !pic) { toast(keys.length ? 'Type an answer in each box first.' : 'Write your answer (or add a photo) first.'); return; }
      const r = U.check(ver, keys.length ? a : {});
      const ok = r && !r.open ? !!r.all : null;
      go.disabled = true;
      const t = { set: set.id, qi: x.qe.id, vj: JSON.stringify(ver), aj: JSON.stringify({ a, r: r || null }), ok, pic: pic || null, t: Date.now() };
      try {
        const { id, done } = S.db.put(BASE + '/tries', t);
        const all = curs(); all[curKey(set, x.qe)] = { ...all[curKey(set, x.qe)], done: id }; store.set('cur', all);
        const d2 = store.get('draft', {}); delete d2[draftK]; store.set('draft', d2);
        S.tries = [...S.tries.filter(z => z.id !== id), { ...t, id, _pending: true }];
        renderSet(true);
        done.catch(() => toast('Your answer couldn\u2019t be sent. Check your internet connection.', 6000));
      } catch { go.disabled = false; toast('Your answer couldn\u2019t be sent. Check your internet connection.', 6000); }
    });
    box.replaceChildren(form);
  }
  // After a try: right or not (or handed in), the answer given, and on to another version.
  function answered(box, set, x, ver, t) {
    const a = U.parse(t.aj, {}) || {}, keys = U.keysOf(ver);
    const out = el('div', { class: 'hw-result ' + (t.ok === true ? 'ok' : t.ok === false ? 'no' : U.graded(t) ? 'ok' : 'in') });
    out.append(el('p', { class: 'hw-result-h' }, t.ok === true ? '\u2713 Right!' : t.ok === false ? 'Not quite.' : t._pending ? 'Handing in…' : U.graded(t) ? `Graded: ${U.ptsText(+t.g.pts)} of ${U.ptsText(x.pts)}` : `Handed in. ${Teacher()} will grade it.`));
    if (t.ok === false) out.append(el('p', { class: 'hw-muted' }, 'Try a different version: new numbers, the same kind of question. Stuck? Ask in the chat.'));
    out.append(givenEl(a, keys, t));
    if (U.graded(t) || (t.g && t.g.note)) out.append(feedbackEl(t, x));
    if (set.show && ver.ans && ver.ans.items && ver.ans.items.length) {
      const w = el('details', { class: 'hw-worked' }, el('summary', {}, 'See the worked answer'));
      w.addEventListener('toggle', async () => { if (w.open && w.children.length < 2) w.append(await U.paint({ ...ver, h: ver.ans.h, items: ver.ans.items }, Math.min(720, box.clientWidth || 600))); });
      out.append(w);
    }
    const again = el('button', { type: 'button', class: 'hw-btn' }, 'Try a different version');
    again.addEventListener('click', () => { nextVer(set, x.qe); renderSet(true); });
    out.append(el('div', { class: 'hw-ans-go' }, again));
    box.replaceChildren(out);
  }
  function givenEl(a, keys, t) {
    const w = el('div', { class: 'hw-given' });
    const given = (a && a.a) || {};
    if (keys.length) for (const k of keys) {
      const right = a.r ? a.r[k.id] : null;
      w.append(el('p', { class: 'hw-given-row' }, k.l ? el('span', { class: 'hw-ans-l' }, k.l + ' ') : null, U.mathEl(given[k.id]),
        right === true ? el('span', { class: 'hw-mark ok' }, ' \u2713') : right === false ? el('span', { class: 'hw-mark no' }, ' \u2717') : null));
    }
    else if (given.text) w.append(el('p', { class: 'hw-given-text' }, given.text));
    if (t.pic) { const img = el('img', { class: 'hw-given-pic', src: t.pic, alt: 'Your photo of your work' }); img.addEventListener('click', () => U.zoom(t.pic)); w.append(img); }
    return w;
  }
  function feedbackEl(t, x) {
    return el('div', { class: 'hw-fb' }, el('p', { class: 'hw-fb-h' }, `${Teacher()}:` + (U.graded(t) ? ` ${U.ptsText(+t.g.pts)} of ${U.ptsText(x.pts)}` : '')),
      t.g.note ? el('p', { class: 'hw-fb-note' }, t.g.note) : null);
  }
  function triesList(list, x) {
    const d = el('details', { class: 'hw-tries' }, el('summary', {}, `Earlier tries (${list.length})`));
    d.addEventListener('toggle', async () => {
      if (!d.open || d._drawn) return;
      d._drawn = true;
      for (const t of list) {
        const ver = U.parse(t.vj), a = U.parse(t.aj, {}) || {};
        const li = el('div', { class: 'hw-try' });
        li.append(el('p', { class: 'hw-try-h' }, el('b', {}, t.ok === true ? '\u2713 Right' : t.ok === false ? '\u2717 Not right' : U.graded(t) ? `Graded: ${U.ptsText(+t.g.pts)} of ${U.ptsText(x.pts)}` : 'Handed in'),
          ` · ${U.whenText(t.t)}`));
        if (ver) li.append(await U.paint(ver, Math.min(560, (d.clientWidth || 600) - 24)));
        li.append(givenEl(a, U.keysOf(ver), t));
        if (t.g && (U.graded(t) || t.g.note)) li.append(feedbackEl(t, x));
        d.append(li);
      }
    });
    return d;
  }

  // ---------- Highlight and Snip: a picture of part of the question, for the chat ----------
  function markable(wrap, cv, tools, at) {
    const ov = el('canvas', { class: 'hw-q-ov' });
    ov.width = cv.width; ov.height = cv.height;
    ov.style.width = cv.style.width; ov.style.height = cv.style.height;
    wrap.append(ov);
    const c = ov.getContext('2d'), k = cv.width / parseFloat(cv.style.width);
    let mode = null, strokes = [], rect = null, live = null;
    const hl = el('button', { type: 'button', class: 'hw-tool', 'aria-pressed': 'false', title: 'Draw over the part you have a question about' }, '\ud83d\udd8d Highlight');
    const sn = el('button', { type: 'button', class: 'hw-tool', 'aria-pressed': 'false', title: 'Drag a box around the part you have a question about' }, '\u2702 Snip');
    const clr = el('button', { type: 'button', class: 'hw-tool', hidden: true }, 'Clear');
    tools.append(hl, sn, clr);
    const setMode = m => {
      mode = mode === m ? null : m;
      hl.setAttribute('aria-pressed', String(mode === 'hl'));
      sn.setAttribute('aria-pressed', String(mode === 'sn'));
      wrap.classList.toggle('marking', !!mode);
    };
    hl.addEventListener('click', () => setMode('hl'));
    sn.addEventListener('click', () => setMode('sn'));
    clr.addEventListener('click', () => { strokes = []; rect = null; draw(); clr.hidden = true; if (S.draft.from === wrap) setDraft(null); });
    function draw(bare) {
      c.clearRect(0, 0, ov.width, ov.height);
      c.save(); c.scale(k, k);
      c.lineCap = c.lineJoin = 'round'; c.lineWidth = 16; c.strokeStyle = 'rgba(255, 214, 10, 0.45)';
      for (const s of [...strokes, ...(live && live.kind === 'hl' ? [live.pts] : [])]) {
        c.beginPath();
        s.forEach(([x, y], j) => (j ? c.lineTo(x, y) : c.moveTo(x, y)));
        if (s.length === 1) c.lineTo(s[0][0] + 0.1, s[0][1]);
        c.stroke();
      }
      const r = bare ? null : live && live.kind === 'sn' ? live.r : rect;
      if (r) { c.setLineDash([6, 4]); c.lineWidth = 2; c.strokeStyle = '#980453'; c.strokeRect(r[0], r[1], r[2], r[3]); }
      c.restore();
    }
    const at2 = e => { const b = ov.getBoundingClientRect(); return [(e.clientX - b.left) * parseFloat(ov.style.width) / b.width, (e.clientY - b.top) * parseFloat(ov.style.height) / b.height]; };
    ov.addEventListener('pointerdown', e => {
      if (!mode || e.button > 0) return;
      e.preventDefault();
      ov.setPointerCapture(e.pointerId);
      const p = at2(e);
      live = mode === 'hl' ? { kind: 'hl', pts: [p] } : { kind: 'sn', p0: p, r: [p[0], p[1], 0, 0] };
      draw();
    });
    ov.addEventListener('pointermove', e => {
      if (!live) return;
      const p = at2(e);
      if (live.kind === 'hl') live.pts.push(p);
      else live.r = [Math.min(live.p0[0], p[0]), Math.min(live.p0[1], p[1]), Math.abs(p[0] - live.p0[0]), Math.abs(p[1] - live.p0[1])];
      draw();
    });
    const up = async () => {
      if (!live) return;
      const l = live;
      live = null;
      if (l.kind === 'hl') strokes.push(l.pts);
      else if (l.r[2] > 8 && l.r[3] > 8) rect = l.r;
      draw();
      clr.hidden = !strokes.length && !rect;
      // The picture: the snip's box, or around everything highlighted.
      let r = rect;
      if (l.kind === 'hl' || !r) {
        if (!strokes.length) return;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const s of strokes) for (const [x, y] of s) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        const pad = 60;
        r = [x0 - pad, y0 - pad, x1 - x0 + pad * 2, y1 - y0 + pad * 2];
      }
      const W = parseFloat(cv.style.width), H = parseFloat(cv.style.height);
      const x0 = Math.max(0, r[0]), y0 = Math.max(0, r[1]), x1 = Math.min(W, r[0] + r[2]), y1 = Math.min(H, r[1] + r[3]);
      if (x1 - x0 < 4 || y1 - y0 < 4) return;
      const out = el('canvas');
      out.width = Math.round((x1 - x0) * k); out.height = Math.round((y1 - y0) * k);
      const oc = out.getContext('2d');
      oc.drawImage(cv, x0 * k, y0 * k, out.width, out.height, 0, 0, out.width, out.height);
      draw(true);              // the highlights in the picture, not the snip's box
      oc.drawImage(ov, x0 * k, y0 * k, out.width, out.height, 0, 0, out.width, out.height);
      draw();
      const url = await U.shrink(out.toDataURL('image/png'), 1100, 380000);
      if (!url) return;
      setDraft({ pic: url, from: wrap, at: { set: at.set.id, qi: at.qe.id, title: qTitle(at.set, at.i) } });
    };
    ov.addEventListener('pointerup', up);
    ov.addEventListener('pointercancel', up);
  }

  // ---------- the chat ----------
  function setDraft(d) {
    S.draft = d || { pic: null };
    const box = $('#hw-draft');
    box.replaceChildren();
    box.hidden = !S.draft.pic;
    if (!S.draft.pic) return;
    const x = el('button', { type: 'button', class: 'hw-x', title: 'Take the picture off', 'aria-label': 'Take the picture off' }, '\u00d7');
    x.addEventListener('click', () => setDraft(null));
    box.append(el('span', { class: 'hw-thumb' }, el('img', { src: S.draft.pic, alt: 'The part you picked' }), x),
      el('span', { class: 'hw-draft-t' }, S.draft.at ? `About ${S.draft.at.title}` : 'A picture'));
    chatOpen(true);
    $('#hw-text').focus();
  }
  const seenT = () => store.get('seen', 0);
  function renderChat() {
    U.chat($('#hw-msgs'), S.chat, { me: 's', names: { t: Teacher(), s: 'You' }, empty: `No messages yet. Ask ${teacher()} anything about your homework.`,
      open: (set, qi) => openAt(set, qi), zoom: U.zoom });
    markSeen();
  }
  function markSeen() {
    const showing = document.visibilityState === 'visible' && (!narrow() || $('#hw-chat').classList.contains('open'));
    const last = Math.max(0, ...S.chat.filter(m => m.by === 't').map(m => m.t));
    if (showing && last > seenT()) store.set('seen', last);
    const n = S.chat.filter(m => m.by === 't' && m.t > store.get('seen', 0)).length;
    $('#hw-chat-new').hidden = !n;
    $('#hw-chat-new').textContent = n ? `${n} new` : '';
  }
  const narrow = () => matchMedia('(max-width: 899px)').matches;
  function chatOpen(on) {
    $('#hw-chat').classList.toggle('open', on);
    $('#hw-chat-bar').setAttribute('aria-expanded', String(on));
    if (on) { const m = $('#hw-msgs'); m.scrollTop = m.scrollHeight; }
    markSeen();
  }
  $('#hw-chat-bar').addEventListener('click', () => { if (narrow()) chatOpen(!$('#hw-chat').classList.contains('open')); });
  document.addEventListener('visibilitychange', markSeen);
  $('#hw-text').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#hw-send').requestSubmit(); } });
  $('#hw-send').addEventListener('submit', e => {
    e.preventDefault();
    const text = $('#hw-text').value.trim();
    if (!text && !S.draft.pic) return;
    if (!S.db) return;
    const set = S.at && setOf(S.at.set);
    const qi = set && S.at.qi, i = set ? (set.qs || []).findIndex(q => q.id === qi) : -1;
    const at = S.draft.at || (set && i >= 0 ? { set: set.id, qi, title: qTitle(set, i) } : null);
    const m = { by: 's', text, pic: S.draft.pic || null, quote: null, at, t: Date.now(), open: true };
    try {
      const { id, done } = S.db.put(BASE + '/chat', m);
      S.chat = [...S.chat, { ...m, id, _pending: true }];
      done.catch(() => toast('Your message couldn\u2019t be sent. Check your internet connection.', 6000));
    } catch { toast('Your message couldn\u2019t be sent. Check your internet connection.', 6000); return; }
    $('#hw-text').value = '';
    setDraft(null);
    renderChat();
    const box = $('#hw-msgs'); box.scrollTop = box.scrollHeight;
  });

  start();
})();

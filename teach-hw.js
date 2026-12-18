/* Roaming the Numerals: the teacher's side of homework (teach.html). Each classroom has a Homework page of its own,
 * apart from its whiteboards: assignments made from the questions in Resources (Make a question), each with a due
 * date; the student's tries, checked on the spot when a question has set answers, graded here when it doesn't; a
 * grade and a comment for the whole assignment; and the chat with the student. Home lists the students' questions
 * not answered yet, from every classroom.
 *
 * It all goes through hwdb.js (Firebase): the student works while this page is closed. In the classroom's folder:
 *   classrooms/<CODE>/homework/hw.json     { key (in the student's link), made, drafts (assignments not handed out) }
 *   classrooms/<CODE>/homework/copy.json   a copy of what's online (assignments, tries, chat), saved each time the
 *                                          Homework page shows it
 *
 *   window.RTNHomeworkTeach.mount(api) -> { show(code, box), badge(code) }   (teach.js calls it, and api is its helpers)
 */
(() => {
  'use strict';
  const U = window.RTNHwUI;
  if (!U) return;
  const { el } = U;
  const $ = (s, r = document) => r.querySelector(s);
  const HW = () => window.RTNHw;

  let api = null, db = null, me = null, dbErr = null;
  const homes = new Map();        // code -> { key, made, drafts }
  const waiting = new Map();      // code -> the student's messages not answered yet
  const homeSubs = new Map();     // code -> stop listening
  let V = null;                   // the Homework page showing: { code, box, subs, hw, sets, tries, chat, sel, edit, ... }

  const linkOf = key => new URL(`homework.html?k=${key}`, location.href).href;
  const studentOf = c => { const l = (c && c.students) || []; return (l[l.length - 1] || {}).name || ''; };
  const sName = c => studentOf(c) || 'your student';
  const SName = c => studentOf(c) || 'Your student';
  const deny = e => e && (e.code === 'permission-denied' || /permission/i.test(String(e.message || e)));
  function fail(e, what) {
    if (deny(e)) api.toast(`Firebase said no to ${what}. Check that ${me ? me.email : 'your Google account'} is the email in your Firebase security rules (tools/homework/SETUP.md).`, 9000);
    else api.toast(`Couldn't ${what}. Check your internet connection.`, 6000);
  }

  // ---------- the folder ----------
  async function loadHome(code) {
    if (homes.has(code)) return homes.get(code);
    const d = await api.hwDir(code, false).catch(() => null);
    const j = d ? await api.readJson(d, 'hw.json', null) : null;
    const h = { key: j && typeof j.key === 'string' ? j.key : '', made: (j && j.made) || 0, drafts: j && Array.isArray(j.drafts) ? j.drafts : [] };
    homes.set(code, h);
    return h;
  }
  async function saveHome(code) {
    const h = homes.get(code);
    if (!h) return;
    await api.writeJson(await api.hwDir(code, true), 'hw.json', { key: h.key, made: h.made, drafts: h.drafts });
  }
  let copyT = 0;
  function copySoon() {
    clearTimeout(copyT);
    const v = V;
    copyT = setTimeout(async () => {
      if (!v || !v.hw) return;
      const strip = l => l.map(({ _pending, ...x }) => x);
      try { await api.writeJson(await api.hwDir(v.code, true), 'copy.json', { t: Date.now(), hw: v.hw, sets: strip(v.sets), tries: strip(v.tries), chat: strip(v.chat) }); } catch { /* next time */ }
    }, 4000);
  }

  // ---------- start: signed in, every classroom's waiting questions ----------
  async function init() {
    for (const code of api.classrooms.keys()) await loadHome(code).catch(() => {});
    if (!HW() || !HW().on()) { renderHome(); return; }
    try { db = await HW().open(); } catch (e) { dbErr = e; renderHome(); return; }
    await db.auth.watch(u => {
      me = u;
      if (me) watchHomes(); else { for (const f of homeSubs.values()) f(); homeSubs.clear(); waiting.clear(); }
      renderHome();
      if (V) show(V.code, V.box);
      api.badges();
    });
  }
  function watchHomes() {
    if (!db || !me) return;
    for (const [code, h] of homes) {
      if (!h.key || homeSubs.has(code)) continue;
      homeSubs.set(code, db.col(`hw/${h.key}/chat`, list => {
        waiting.set(code, list.filter(m => m.by === 's' && m.open).sort((a, b) => a.t - b.t));
        renderHome();
        api.badges();
      }, { eq: ['open', true] }, () => {}));
    }
  }
  async function signIn() {
    try { await db.auth.signIn(); }
    catch (e) { if (!/popup-closed|cancelled-popup/i.test(String(e && (e.code || e.message)))) api.toast('Signing in didn\u2019t work. Try again.', 5000); }
  }

  // ---------- Home: questions from students, not answered yet ----------
  function renderHome() {
    const sec = $('#hw-home');
    if (!sec) return;
    const anyKey = [...homes.values()].some(h => h.key);
    if (!db || !anyKey) { sec.hidden = true; return; }
    const body = $('#hw-home-body', sec), n = $('#hw-home-n', sec);
    if (!me) {
      sec.hidden = false; n.hidden = true;
      const b = el('button', { type: 'button', class: 'chip' }, 'Sign in with Google');
      b.addEventListener('click', signIn);
      body.replaceChildren(el('p', { class: 'muted card-note' }, 'Sign in to see your students\u2019 questions about their homework.'), b);
      return;
    }
    const all = [];
    for (const [code, list] of waiting) {
      const c = api.classrooms.get(code);
      if (!c || c.archived) continue;
      for (const m of list) all.push({ code, c, m });
    }
    all.sort((a, b) => b.m.t - a.m.t);
    sec.hidden = !all.length;
    n.hidden = !all.length; n.textContent = String(all.length);
    const ul = el('ul', { class: 'hw-wait-list' });
    for (const { code, c, m } of all) {
      const li = el('li', { class: 'hw-wait' });
      li.append(el('p', { class: 'hw-wait-h' }, el('b', {}, studentOf(c) || api.nameOf(c)), el('span', {}, `${studentOf(c) ? api.nameOf(c) + ' · ' : ''}${U.whenText(m.t)}`)));
      const box = el('div');
      U.chat(box, [m], { me: 't', days: false, names: { s: studentOf(c) || 'Student' }, open: (set, qi) => openAt(code, set, qi), zoom: U.zoom });
      li.append(...box.children);
      const f = el('form');
      const inp = el('input', { type: 'text', maxlength: '2000', placeholder: 'Write back…', 'aria-label': `Write back to ${studentOf(c) || 'the student'}` });
      f.append(inp, el('button', { type: 'submit', class: 'chip' }, 'Send'));
      f.addEventListener('submit', e => { e.preventDefault(); const t = inp.value.trim(); if (t) reply(code, t, [m]); });
      const go = el('button', { type: 'button', class: 'chip' }, 'Open the chat');
      go.addEventListener('click', () => api.open(code));
      const done = el('button', { type: 'button', class: 'link-btn' }, 'Mark as answered');
      done.addEventListener('click', () => answered(code, [m]));
      li.append(f, el('div', { class: 'hw-wait-acts' }, go, done));
      ul.append(li);
    }
    body.replaceChildren(ul);
  }
  async function reply(code, text, msgs, pic = null) {
    const h = homes.get(code);
    if (!h || !h.key || !db) return;
    try {
      const { done } = db.put(`hw/${h.key}/chat`, { by: 't', text, pic, quote: null, at: msgs.length === 1 && msgs[0].at ? msgs[0].at : null, t: Date.now(), open: false });
      done.catch(e => fail(e, 'send your message'));
      await answered(code, msgs);
    } catch (e) { fail(e, 'send your message'); }
  }
  async function answered(code, msgs) {
    const h = homes.get(code);
    if (!h || !h.key || !db) return;
    await Promise.all(msgs.filter(m => m.open).map(m => db.merge(`hw/${h.key}/chat/${m.id}`, { open: false }).catch(e => fail(e, 'mark it answered'))));
  }
  function openAt(code, set, qi) {
    api.open(code);
    if (V && V.code === code) { V.sel = set; V.edit = false; V.focusQ = qi; drawDetail(true); drawSets(); }
  }

  // ---------- the Homework page ----------
  function stop() {
    if (!V) return;
    for (const f of V.subs) f();
    V.subs = [];
  }
  async function show(code, box) {
    const c = api.classrooms.get(code);
    if (!c) return;
    const keep = V && V.code === code ? V : null;
    stop();
    V = { code, box, subs: [], hw: null, sets: [], tries: [], chat: [], sel: keep ? keep.sel : null, edit: keep ? keep.edit : false, draft: keep ? keep.draft : null };
    const h = await loadHome(code);
    const head = el('div', { class: 'hw-view-head' }, el('h2', {}, `Homework: ${api.nameOf(c)}`), acctEl());
    if (!HW() || !HW().on()) { box.replaceChildren(head, setupEl()); return; }
    if (dbErr || !db) { box.replaceChildren(head, el('section', { class: 'card' }, el('p', {}, 'Homework couldn\u2019t connect. Check your internet connection, then reload this page.'))); return; }
    if (!me) {
      const b = el('button', { type: 'button', class: 'btn' }, 'Sign in with Google');
      b.addEventListener('click', signIn);
      box.replaceChildren(head, el('section', { class: 'card hw-setup' }, el('h3', {}, 'Sign in to use homework'),
        el('p', {}, 'Homework waits online for your student, so you sign in with the Google account that\u2019s allowed to assign and grade (the one in your Firebase rules). This browser remembers it.'), b));
      return;
    }
    if (!h.key) {
      const b = el('button', { type: 'button', class: 'btn' }, `Turn on homework for ${api.nameOf(c)}`);
      b.addEventListener('click', () => turnOn(code));
      box.replaceChildren(head, el('section', { class: 'card hw-setup' }, el('h3', {}, 'Homework for this classroom'),
        el('p', {}, `Make assignments from your questions in Resources, with due dates. ${studentOf(c) || 'Your student'} gets a homework link: they see what\u2019s due, try each question as many times as they like (new numbers each time), and can ask you questions while they work.`),
        el('p', { class: 'muted' }, 'What they do waits online until you open this page. A copy is kept in this classroom\u2019s folder.'), b));
      return;
    }
    // The page: the link, the assignments and the one picked, and the chat.
    const linkIn = el('input', { readonly: true, value: linkOf(h.key), 'aria-label': 'Homework link' });
    const copy = el('button', { type: 'button', class: 'chip' }, 'Copy');
    copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(linkOf(h.key)); api.toast(`Copied the homework link for ${sName(c)}.`); } catch { linkIn.select(); } });
    const offBtn = el('button', { type: 'button', class: 'link-btn' });
    offBtn.addEventListener('click', () => setOff(code, !(V.hw && V.hw.off)));
    V.offBtn = offBtn;
    const linkRow = el('div', { class: 'hw-linkrow' }, el('label', {}, 'Homework link'), linkIn, copy, offBtn);
    V.list = el('ul', { class: 'hw-asets' });
    const add = el('button', { type: 'button', class: 'chip' }, '+ New assignment');
    add.addEventListener('click', newDraft);
    V.detail = el('section', { class: 'card', hidden: true });
    V.msgs = el('div', { class: 'hw-msgs', 'aria-live': 'polite' });
    V.chatH = el('h3', {}, 'Chat');
    box.replaceChildren(head, linkRow, el('div', { class: 'hw-cols' },
      el('div', { class: 'hw-col' },
        el('section', { class: 'card' }, el('div', { class: 'card-head' }, el('h3', {}, 'Assignments'), add), V.list, V.none = el('p', { class: 'muted', hidden: true }, 'No assignments yet. Press + New assignment.')),
        V.detail),
      chatEl(code)));
    const base = `hw/${h.key}`;
    const err = e => fail(e, 'read the homework');
    V.subs.push(db.doc(base, d => { if (!V || V.code !== code) return; V.hw = d; offBtn.textContent = d && d.off ? 'Turn the link back on' : 'Turn off the link'; linkRow.classList.toggle('off', !!(d && d.off)); syncDoc(code, d); copySoon(); }, err));
    V.subs.push(db.col(base + '/sets', l => { if (!V || V.code !== code) return; V.sets = l; drawSets(); drawDetail(); copySoon(); }, {}, err));
    V.subs.push(db.col(base + '/tries', l => { if (!V || V.code !== code) return; V.tries = l; drawSets(); drawDetail(); copySoon(); }, {}, err));
    V.subs.push(db.col(base + '/chat', l => { if (!V || V.code !== code) return; V.chat = l; drawChat(); copySoon(); }, {}, err));
    drawSets(); drawDetail(true);
  }
  function acctEl() {
    if (!db || !me) return el('span');
    const out = el('button', { type: 'button', class: 'link-btn' }, 'Sign out');
    out.addEventListener('click', async () => { if (await api.ask('Sign out of homework on this computer?', { ok: 'Sign out' })) db.auth.signOut(); });
    return el('span', { class: 'hw-acct' }, `Signed in as ${me.email}${db.kind === 'test' ? ' (test mode: this browser only)' : ''}`, out);
  }
  function setupEl() {
    return el('section', { class: 'card hw-setup' }, el('h3', {}, 'Homework needs setting up once'),
      el('p', {}, 'Homework is done while this page is closed, so it waits online in a free Firebase project (Google\u2019s database), which only you control.'),
      el('ol', {},
        el('li', {}, 'Make a free project at console.firebase.google.com.'),
        el('li', {}, 'Turn on Firestore Database and Google sign-in.'),
        el('li', {}, 'Paste the security rules from tools/homework/firestore.rules, with your Google email in them.'),
        el('li', {}, 'Paste the project\u2019s web settings into hw-config.js, and publish the website.')),
      el('p', { class: 'muted' }, 'Every step, with where to click, is in tools/homework/SETUP.md.'));
  }
  // The student's and your names on the homework, kept up to date.
  function syncDoc(code, d) {
    const c = api.classrooms.get(code), h = homes.get(code);
    if (!d || !c || !h) return;
    const want = { teacher: api.myName() || '', student: studentOf(c) };
    if (d.teacher !== want.teacher || d.student !== want.student) db.merge(`hw/${h.key}`, want).catch(() => {});
  }
  async function turnOn(code) {
    const c = api.classrooms.get(code), h = await loadHome(code);
    const key = HW().key(20);
    try { await db.set(`hw/${key}`, { teacher: api.myName() || '', student: studentOf(c), t: Date.now() }); }
    catch (e) { fail(e, 'turn on homework'); return; }
    h.key = key; h.made = Date.now();
    await saveHome(code).catch(() => api.toast('Couldn\u2019t save the homework key in this classroom\u2019s folder.', 6000));
    watchHomes();
    show(code, V.box);
    api.toast(`Homework is on. Copy the homework link and send it to ${sName(c)}.`, 6000);
  }
  async function setOff(code, off) {
    const h = homes.get(code);
    if (off && !await api.ask(`Turn off the homework link? ${SName(api.classrooms.get(code))} won\u2019t be able to open their homework until you turn it back on. Nothing is deleted.`, { ok: 'Turn off' })) return;
    db.merge(`hw/${h.key}`, { off }).catch(e => fail(e, 'change the link'));
  }

  // ---------- the assignments ----------
  const draftsOf = () => (homes.get(V.code) || { drafts: [] }).drafts;
  function drawSets() {
    if (!V || !V.list) return;
    const drafts = draftsOf();
    const now = Date.now();
    const sets = [...V.sets].sort((a, b) => (b.due || b.made || 0) - (a.due || a.made || 0));
    V.list.replaceChildren();
    V.none.hidden = sets.length + drafts.length > 0;
    for (const d of drafts) V.list.append(setBtn(d, true));
    for (const s of sets) V.list.append(setBtn(s, false, now));
  }
  function setBtn(s, draft, now) {
    const b = el('button', { type: 'button', class: 'hw-aset' + (draft ? ' draft' : '') + (V.sel === s.id ? ' on' : '') });
    b.append(el('b', {}, (s.title || 'Untitled') + (draft ? ' (draft)' : '')));
    const due = U.dueText(s.due, now);
    if (!draft) {
      const sc = U.score(s, V.tries), toGrade = sc.qs.filter(x => x.wait).length;
      if (toGrade) b.classList.add('grade'); else if (sc.all) b.classList.add('done');
      b.append(el('span', {}, `${due.text}${due.late && !sc.all ? ' · past due' : ''}`));
      b.append(el('span', {}, sc.all ? 'All done' : sc.tried ? `${sc.done} of ${sc.qs.length} done` : 'Not started yet',
        toGrade ? el('span', { class: 'hw-need' }, ` · ${toGrade} to grade`) : null,
        s.res && (s.res.grade || s.res.comment) ? ` · graded${s.res.grade ? ': ' + s.res.grade : ''}` : ''));
    } else b.append(el('span', {}, `${(s.qs || []).length} question${(s.qs || []).length === 1 ? '' : 's'} · not handed out yet`));
    if (V.sel === s.id) b.style.borderColor = 'var(--accent)';
    b.addEventListener('click', () => { V.sel = s.id; V.edit = draft; V.draft = null; drawSets(); drawDetail(true); });
    return el('li', {}, b);
  }
  function newDraft() {
    const due = new Date(); due.setDate(due.getDate() + 7); due.setHours(23, 59, 0, 0);
    const d = { id: U.uid() + U.uid(), title: '', note: '', due: +due, made: Date.now(), show: false, qs: [], res: null };
    draftsOf().unshift(d);
    saveHome(V.code).catch(() => {});
    V.sel = d.id; V.edit = true; V.draft = null;
    drawSets(); drawDetail(true);
    const t = $('.hw-ed-title', V.detail);
    if (t) t.focus();
  }

  // What shows under the list: the assignment's editor, or the student's work on it.
  function drawDetail(force) {
    if (!V || !V.detail) return;
    const det = V.detail, a = document.activeElement;
    // Something being typed there isn't redrawn under the teacher's fingers: it redraws when they're done.
    if (!force && det.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { V.later = true; return; }
    if (!force && det.querySelector('[data-dirty]')) { V.later = true; return; }
    V.later = false;
    const draft = draftsOf().find(d => d.id === V.sel), set = V.sets.find(s => s.id === V.sel);
    if (!draft && !set) { det.hidden = true; return; }
    det.hidden = false;
    if (draft || V.edit) editor(det, draft || set, !!draft);
    else work(det, set);
  }
  addEventListener('focusout', () => setTimeout(() => { if (V && V.later) drawDetail(); }, 0));

  // ----- making or changing an assignment -----
  function editor(det, src, isDraft) {
    // Changes to a handed-out assignment are kept apart until Save.
    const s = isDraft ? src : (V.draft && V.draft.id === src.id ? V.draft : (V.draft = JSON.parse(JSON.stringify(src))));
    const c = api.classrooms.get(V.code);
    const keep = () => { if (isDraft) { clearTimeout(V.saveT); V.saveT = setTimeout(() => saveHome(V.code).catch(() => {}), 500); drawSets(); } };
    const title = el('input', { type: 'text', class: 'hw-ed-title', maxlength: '80', placeholder: 'Name it, like Slope practice', value: s.title || '', 'aria-label': 'Assignment name' });
    title.addEventListener('input', () => { s.title = title.value; keep(); });
    const pad = n => String(n).padStart(2, '0');
    const local = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    const due = el('input', { type: 'datetime-local', value: s.due ? local(s.due) : '', 'aria-label': 'Due' });
    due.addEventListener('change', () => { s.due = due.value ? +new Date(due.value) : null; keep(); });
    const note = el('textarea', { rows: '2', maxlength: '1000', placeholder: `A note for ${sName(c)} (optional)` });
    note.value = s.note || '';
    note.addEventListener('input', () => { s.note = note.value; keep(); });
    const show = el('input', { type: 'checkbox' });
    show.checked = !!s.show;
    show.addEventListener('change', () => { s.show = show.checked; keep(); });
    const qsBox = el('ol', { class: 'hw-ed-qs' });
    const drawQs = () => {
      qsBox.replaceChildren(...s.qs.map((qe, i) => {
        const pts = el('input', { type: 'number', min: '0', step: '0.5', value: String(qe.pts ?? 1), 'aria-label': 'Points', title: 'Points' });
        pts.addEventListener('input', () => { qe.pts = Math.max(0, +pts.value || 0); keep(); });
        const up = el('button', { type: 'button', class: 'chip', title: 'Move it up', 'aria-label': `Move ${qe.name || 'it'} up`, disabled: i === 0 }, '\u25b2');
        up.addEventListener('click', () => { s.qs.splice(i - 1, 0, s.qs.splice(i, 1)[0]); keep(); drawQs(); });
        const pv = el('button', { type: 'button', class: 'chip' }, 'Preview');
        const x = el('button', { type: 'button', class: 'chip', title: 'Take it out', 'aria-label': `Take out ${qe.name}` }, '\u00d7');
        x.addEventListener('click', () => { s.qs.splice(i, 1); keep(); drawQs(); });
        const row = el('li', {}, el('div', { class: 'hw-ed-q' }, el('span', { class: 'hw-ed-qn' }, `${i + 1}. ${qe.name || 'Untitled question'}`), kindEl(qe.auto),
          el('label', {}, pts, ' pts'), up, pv, x));
        pv.addEventListener('click', async () => {
          const old = row.querySelector('.hw-pv');
          if (old) { old.remove(); return; }
          const ver = U.newVer(qe);
          const p = el('div', { class: 'hw-pv' }, ver ? await U.paint(ver, Math.min(620, (qsBox.clientWidth || 600) - 20)) : el('p', { class: 'muted' }, 'This question couldn\u2019t be made.'));
          row.append(p);
        });
        return row;
      }));
      if (!s.qs.length) qsBox.append(el('li', { class: 'muted' }, 'No questions yet: pick them below.'));
    };
    drawQs();
    // The question bank: questions from Resources, by name or tag.
    const find = el('input', { type: 'search', placeholder: 'Find a question by name or tag…', 'aria-label': 'Find a question' });
    const pick = el('div', { class: 'hw-pick' });
    let bank = [];
    const drawBank = () => {
      const words = find.value.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = bank.filter(q => words.every(w => (q.name || '').toLowerCase().includes(w) || (q.tags || []).some(t => t.toLowerCase().includes(w))))
        .sort((a, b) => (b.updated || 0) - (a.updated || 0));
      if (!bank.length) { pick.replaceChildren(el('p', { class: 'muted' }, 'No questions yet. Make them in Resources, under Make a question.')); return; }
      if (!hits.length) { pick.replaceChildren(el('p', { class: 'muted' }, 'Nothing matches.')); return; }
      pick.replaceChildren(el('ul', {}, ...hits.map(q => {
        const b = el('button', { type: 'button', title: 'Add it to this assignment', 'aria-label': `Add ${q.name || 'this question'}` }, el('span', {}, q.name || 'Untitled question'),
          (q.tags || []).length ? el('span', { class: 'muted' }, q.tags.join(', ')) : null, kindEl(U.hasKeys(q)), el('span', { 'aria-hidden': 'true' }, '+'));
        b.addEventListener('click', () => {
          s.qs.push({ id: U.uid(), qid: q.id, name: q.name || '', qj: JSON.stringify(q), auto: U.hasKeys(q), pts: 1 });
          keep(); drawQs();
          api.toast(`Added ${q.name || 'the question'}.`, 1800);
        });
        return el('li', {}, b);
      })));
    };
    find.addEventListener('input', drawBank);
    api.questions().then(l => { bank = l; drawBank(); }).catch(() => pick.replaceChildren(el('p', { class: 'muted' }, 'Couldn\u2019t read your questions.')));
    // What to do with it.
    const acts = el('div', { class: 'hw-ed-row' });
    if (isDraft) {
      const go = el('button', { type: 'button', class: 'btn' }, `Assign to ${sName(c)}`);
      go.addEventListener('click', () => assign(s));
      const del = el('button', { type: 'button', class: 'link-btn danger' }, 'Delete this draft');
      del.addEventListener('click', async () => {
        if (!await api.ask(`Delete the draft "${s.title || 'Untitled'}"?`)) return;
        const h = homes.get(V.code); h.drafts = h.drafts.filter(d => d.id !== s.id); await saveHome(V.code).catch(() => {});
        V.sel = null; drawSets(); drawDetail(true);
      });
      acts.append(go, el('span', { class: 'muted' }, 'Drafts are kept on this computer until you assign them.'), del);
    } else {
      const save = el('button', { type: 'button', class: 'btn' }, 'Save changes');
      save.addEventListener('click', () => saveSet(s));
      const back = el('button', { type: 'button', class: 'chip' }, 'Cancel');
      back.addEventListener('click', () => { V.edit = false; V.draft = null; drawDetail(true); });
      const del = el('button', { type: 'button', class: 'link-btn danger' }, 'Take back this assignment');
      del.addEventListener('click', () => takeBack(src));
      acts.append(save, back, del);
    }
    det.replaceChildren(el('div', { class: 'hw-ed' },
      el('h3', {}, isDraft ? 'New assignment' : 'Change the assignment'),
      el('div', { class: 'hw-ed-row' }, title, el('label', {}, 'Due ', due)),
      note,
      el('label', { class: 'toggle' }, show, ' After each try, show the worked answer (the question\u2019s Answer page)'),
      el('h4', {}, 'Questions'),
      el('p', { class: 'muted card-note' }, 'Questions with answers to grade are checked the moment your student answers. The others are handed in for you to grade. Each try is a new version: new numbers.'),
      qsBox, find, pick, acts));
  }
  const kindEl = auto => el('span', { class: 'hw-kind' + (auto ? ' auto' : ''), title: auto ? 'It has answers to grade: checked the moment your student answers' : 'Open-ended: you grade it' }, auto ? 'Checked' : 'You grade');
  // The questions as they are now in Resources (a question changed since it was picked is taken as it is now).
  async function fresh(s) {
    const bank = await api.questions().catch(() => []);
    return s.qs.map(qe => { const q = bank.find(b => b.id === qe.qid); return q ? { ...qe, name: q.name || qe.name, qj: JSON.stringify(q), auto: U.hasKeys(q) } : qe; });
  }
  function clean(s, qs) {
    return { title: String(s.title || '').trim().slice(0, 80) || 'Homework', note: String(s.note || '').slice(0, 1000), due: s.due || null, made: s.made || Date.now(), show: !!s.show,
      qs: qs.map(q => ({ id: q.id, qid: q.qid || '', name: q.name || '', qj: q.qj, auto: !!q.auto, pts: +q.pts >= 0 ? +q.pts : 1 })) };
  }
  async function assign(s) {
    const c = api.classrooms.get(V.code), h = homes.get(V.code);
    if (!s.qs.length) { api.toast('Add a question first.'); return; }
    const body = { ...clean(s, await fresh(s)), res: null, sent: Date.now() };
    try { await db.set(`hw/${h.key}/sets/${s.id}`, body); } catch (e) { fail(e, 'assign it'); return; }
    h.drafts = h.drafts.filter(d => d.id !== s.id);
    await saveHome(V.code).catch(() => {});
    V.edit = false; V.draft = null;
    api.toast(`Assigned to ${sName(c)}. It shows on their homework page now.`, 5000);
    drawSets(); drawDetail(true);
  }
  async function saveSet(s) {
    const h = homes.get(V.code);
    if (!s.qs.length) { api.toast('An assignment needs a question.'); return; }
    try { await db.merge(`hw/${h.key}/sets/${s.id}`, clean(s, await fresh(s))); } catch (e) { fail(e, 'save it'); return; }
    V.edit = false; V.draft = null;
    api.toast('Saved.', 1800);
    drawDetail(true);
  }
  async function takeBack(set) {
    const c = api.classrooms.get(V.code), h = homes.get(V.code);
    const tries = V.tries.filter(t => t.set === set.id);
    if (!await api.ask(`Take back "${set.title}"? It goes from ${sName(c)}'s homework page${tries.length ? `, with their ${tries.length} tr${tries.length === 1 ? 'y' : 'ies'} at it` : ''}. This can't be undone.`, { ok: 'Take back', danger: true })) return;
    try {
      await Promise.all(tries.map(t => db.del(`hw/${h.key}/tries/${t.id}`)));
      await db.del(`hw/${h.key}/sets/${set.id}`);
    } catch (e) { fail(e, 'take it back'); return; }
    V.sel = null; V.edit = false; V.draft = null;
    drawSets(); drawDetail(true);
  }

  // ----- the student's work on an assignment -----
  async function work(det, set) {
    const c = api.classrooms.get(V.code), h = homes.get(V.code);
    const sc = U.score(set, V.tries), due = U.dueText(set.due);
    const edit = el('button', { type: 'button', class: 'chip' }, 'Change the assignment');
    edit.addEventListener('click', () => { V.edit = true; V.draft = null; drawDetail(true); });
    const toGrade = sc.qs.filter(x => x.wait).length;
    const head = el('div', {}, el('div', { class: 'card-head' }, el('h3', {}, set.title || 'Homework'), edit),
      el('p', { class: 'hw-sum' }, el('span', {}, due.text + (due.when ? ` · ${due.when}` : '')),
        el('span', {}, sc.all ? 'All done' : `${sc.done} of ${sc.qs.length} done`),
        toGrade ? el('span', { class: 'hw-need' }, `${toGrade} to grade`) : null,
        sc.qs.some(x => x.s != null) ? el('span', {}, `${U.ptsText(sc.got)} of ${U.ptsText(sc.of)} points`) : null),
      set.note ? el('p', { class: 'muted' }, set.note) : null);
    const qBoxes = el('div', { class: 'hw-col' });
    det.replaceChildren(head, qBoxes, overallEl(set, sc, c, h));
    for (let i = 0; i < sc.qs.length; i++) {
      const x = sc.qs[i];
      const status = x.right ? `Right on try ${x.tries.findIndex(t => t.ok === true) + 1}` : x.wait ? 'Waiting for your grade' : x.s != null ? `Graded: ${U.ptsText(x.s)} of ${U.ptsText(x.pts)}` : x.tries.length ? `${x.tries.length} tr${x.tries.length === 1 ? 'y' : 'ies'}, not right yet` : 'Not tried yet';
      const q = el('div', { class: 'hw-gq', 'data-qi': x.qe.id }, el('div', { class: 'hw-gq-head' }, el('h4', {}, `${i + 1}. ${x.qe.name || 'Question'}`), kindEl(x.qe.auto),
        el('span', { class: x.wait ? 'hw-need' : 'muted' }, status), el('span', { class: 'muted' }, `${U.ptsText(x.pts)} pt${x.pts === 1 ? '' : 's'}`)));
      qBoxes.append(q);
      const list = [...x.tries].reverse();
      const shown = V.all && V.all[x.qe.id] ? list : list.slice(0, 3);
      for (const t of shown) q.append(await tryEl(t, x, set, h));
      if (list.length > shown.length) {
        const more = el('button', { type: 'button', class: 'link-btn' }, `Show all ${list.length} tries`);
        more.addEventListener('click', () => { V.all = { ...(V.all || {}), [x.qe.id]: true }; drawDetail(true); });
        q.append(more);
      }
      if (V.focusQ === x.qe.id) { V.focusQ = null; requestAnimationFrame(() => q.scrollIntoView({ behavior: 'smooth', block: 'start' })); }
      if (!V || V.detail !== det) return;
    }
  }
  async function tryEl(t, x, set, h) {
    const ver = U.parse(t.vj), a = U.parse(t.aj, {}) || {}, keys = U.keysOf(ver), n = x.tries.indexOf(t) + 1;
    const need = t.ok == null && !U.graded(t);
    const box = el('div', { class: 'hw-gtry' + (need ? ' need' : '') });
    box.append(el('p', { class: 'hw-gtry-h' }, el('b', {}, `Try ${n}`), ` · ${U.whenText(t.t)}`,
      set.due && t.t > set.due ? el('span', { class: 'hw-late' }, ' · late') : null,
      ' · ', t.ok === true ? el('span', { class: 'hw-mark ok' }, '\u2713 Right') : t.ok === false ? el('span', { class: 'hw-mark no' }, '\u2717 Not right') : 'Handed in'));
    if (ver) box.append(await U.paint(ver, 560));
    const given = (a && a.a) || {};
    if (keys.length) for (const k of keys) {
      const r = a.r ? a.r[k.id] : null;
      box.append(el('p', { class: 'hw-given-row' }, k.l ? `${k.l} ` : '', U.mathEl(given[k.id], 16),
        r === true ? el('span', { class: 'hw-mark ok' }, ' \u2713') : r === false ? el('span', { class: 'hw-mark no' }, ' \u2717 the answer: ') : null, r === false ? U.mathEl(k.m, 16) : null));
    }
    else if (given.text) box.append(el('p', { class: 'hw-given-text' }, given.text));
    if (t.pic) { const img = el('img', { class: 'hw-given-pic', src: t.pic, alt: 'A photo of the work' }); img.addEventListener('click', () => U.zoom(t.pic)); box.append(img); }
    // The grade: for one with no set answers, or to change what the checking said, or just a note.
    const g = t.g || {};
    const pts = el('input', { type: 'number', min: '0', step: '0.5', value: U.graded(t) ? String(g.pts) : '', placeholder: t.ok === true ? String(x.pts) : '', 'aria-label': 'Points' });
    const note = el('textarea', { maxlength: '2000', placeholder: 'Feedback for this try (optional)' });
    note.value = g.note || '';
    const save = el('button', { type: 'button', class: 'chip' }, U.graded(t) || g.note ? 'Save' : need ? 'Grade it' : 'Add a note');
    const dirty = () => box.setAttribute('data-dirty', '1');
    pts.addEventListener('input', dirty); note.addEventListener('input', dirty);
    save.addEventListener('click', async () => {
      const p = pts.value === '' ? null : Math.max(0, +pts.value);
      if (need && p == null) { api.toast(`Give it points out of ${U.ptsText(x.pts)}.`); pts.focus(); return; }
      try { await db.merge(`hw/${h.key}/tries/${t.id}`, { g: { pts: p, note: note.value.trim(), t: Date.now() } }); }
      catch (e) { fail(e, 'save the grade'); return; }
      box.removeAttribute('data-dirty');
      api.toast('Saved. Your student sees it now.', 2000);
      drawDetail(true);
    });
    box.append(el('div', { class: 'hw-grade' }, el('label', {}, 'Points ', pts, ` of ${U.ptsText(x.pts)}`), save, note));
    return box;
  }
  function overallEl(set, sc, c, h) {
    const r = set.res || {};
    const grade = el('input', { type: 'text', maxlength: '20', value: r.grade || '', placeholder: sc.qs.some(x => x.s != null) ? `${U.ptsText(sc.got)}/${U.ptsText(sc.of)}` : 'A, 9/10…', 'aria-label': 'Grade' });
    const comment = el('textarea', { maxlength: '2000', placeholder: `A comment for ${sName(c)}` });
    comment.value = r.comment || '';
    const box = el('div', { class: 'hw-overall' });
    const dirty = () => box.setAttribute('data-dirty', '1');
    grade.addEventListener('input', dirty); comment.addEventListener('input', dirty);
    const send = el('button', { type: 'button', class: 'btn' }, r.t ? 'Update' : `Send to ${sName(c)}`);
    send.addEventListener('click', async () => {
      try { await db.merge(`hw/${h.key}/sets/${set.id}`, { res: { grade: grade.value.trim(), comment: comment.value.trim(), t: Date.now() } }); }
      catch (e) { fail(e, 'send it'); return; }
      box.removeAttribute('data-dirty');
      api.toast(`Sent. ${SName(c)} sees it on their homework page.`, 3000);
      drawDetail(true);
    });
    box.append(el('h4', {}, 'Grade and comment for the whole assignment'), el('label', {}, 'Grade ', grade), comment,
      el('div', { class: 'hw-ed-row' }, send, r.t ? el('span', { class: 'muted' }, `Sent ${U.whenText(r.t)}`) : null));
    return box;
  }

  // ----- the chat -----
  function chatEl(code) {
    const c = api.classrooms.get(code);
    const ta = el('textarea', { rows: '2', maxlength: '2000', placeholder: `Write to ${sName(c)}…`, 'aria-label': 'Your message' });
    const f = el('form', { class: 'hw-send' });
    const draft = el('div', { class: 'hw-draft', hidden: true });
    let pic = null;
    const file = el('input', { type: 'file', accept: 'image/*', hidden: true });
    const addPic = el('button', { type: 'button', class: 'chip', title: 'Add a picture to your message' }, 'Picture…');
    addPic.addEventListener('click', () => file.click());
    const showPic = () => {
      draft.hidden = !pic;
      draft.replaceChildren();
      if (!pic) return;
      const x = el('button', { type: 'button', class: 'hw-x', 'aria-label': 'Take the picture off' }, '\u00d7');
      x.addEventListener('click', () => { pic = null; showPic(); });
      draft.append(el('span', { class: 'hw-thumb' }, el('img', { src: pic, alt: '' }), x));
    };
    file.addEventListener('change', async () => { const fl = file.files && file.files[0]; file.value = ''; if (fl) { pic = await U.shrink(fl, 1400, 420000).catch(() => null); showPic(); } });
    const send = el('button', { type: 'submit', class: 'btn' }, 'Send');
    f.append(draft, ta, el('div', { class: 'hw-ed-row' }, send, addPic, file));
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } });
    f.addEventListener('submit', e => {
      e.preventDefault();
      const t = ta.value.trim();
      if (!t && !pic) return;
      reply(code, t, V.chat.filter(m => m.by === 's' && m.open), pic);
      ta.value = ''; pic = null; showPic();
    });
    V.markAll = el('button', { type: 'button', class: 'link-btn', hidden: true }, 'Mark all as answered');
    V.markAll.addEventListener('click', () => answered(code, V.chat.filter(m => m.by === 's' && m.open)));
    return el('section', { class: 'card hw-tchat' }, el('div', { class: 'card-head' }, V.chatH, V.markAll), V.msgs, f);
  }
  function drawChat() {
    if (!V || !V.msgs) return;
    const c = api.classrooms.get(V.code), open = V.chat.filter(m => m.by === 's' && m.open).length;
    V.chatH.textContent = open ? `Chat · ${open} waiting` : 'Chat';
    V.markAll.hidden = !open;
    U.chat(V.msgs, V.chat, { me: 't', names: { s: studentOf(c) || 'Student', t: 'You' }, empty: `No messages yet. ${studentOf(c) || 'Your student'} can ask you questions while doing their homework.`,
      open: (set, qi) => { V.sel = set; V.edit = false; V.focusQ = qi; drawSets(); drawDetail(true); }, zoom: U.zoom, toBottom: !V.chatShown });
    V.chatShown = true;
  }

  window.RTNHomeworkTeach = {
    mount(a) {
      api = a;
      init();
      // Leaving the Homework page stops listening to that classroom.
      const view = document.getElementById('hw-view');
      if (view) new MutationObserver(() => { if (view.hidden) { stop(); V = null; } }).observe(view, { attributes: true, attributeFilter: ['hidden'] });
      return {
        show,
        badge: code => (waiting.get(code) || []).length,
        added: async code => { await loadHome(code); watchHomes(); },
      };
    },
  };
})();

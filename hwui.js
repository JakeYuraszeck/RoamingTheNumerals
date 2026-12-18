/* Roaming the Numerals: pieces of homework shared by the student's page (homework.js) and the teacher's (teach-hw.js).
 *
 *   RTNHwUI.paint(ver, maxW)      -> a canvas of one version of a question (as the board shows it: words and math as
 *                                    pictures, graphs drawn by the board's graph), at most maxW pixels wide
 *   RTNHwUI.score(set, tries)     how an assignment stands: each question's tries, right or graded, and the total
 *   RTNHwUI.chat(box, msgs, o)    the messages, in order, with their pictures and what they're about
 *   RTNHwUI.shrink(file or url)   a picture made small enough to send (a photo of work, a snip)
 *   dueText, whenText, el
 */
(() => {
  'use strict';
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v);
    for (const k of kids) if (k != null && k !== false) e.append(k instanceof Node ? k : String(k));
    return e;
  };
  const uid = () => Math.random().toString(36).slice(2, 10);
  const dpr = () => Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  const parse = (s, d = null) => { try { return JSON.parse(s); } catch { return d; } };

  // ---------- times ----------
  const DAY = 86400000;
  const dayStart = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return +d; };
  function whenText(t) {
    const d = new Date(t), now = Date.now(), time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const days = Math.round((dayStart(now) - dayStart(t)) / DAY);
    if (days === 0) return time;
    if (days === 1) return 'Yesterday, ' + time;
    if (days > 1 && days < 7) return d.toLocaleDateString([], { weekday: 'long' }) + ', ' + time;
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }) + ', ' + time;
  }
  // "Due Friday, Dec 20, 11:59 PM", and how far off: { text, soon (within a day), late }
  function dueText(due, now = Date.now()) {
    if (!due) return { text: 'No due date', when: '', late: false, soon: false };
    const d = new Date(due);
    const text = 'Due ' + d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) + ', ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const days = Math.round((dayStart(due) - dayStart(now)) / DAY);
    let when;
    if (due < now) { const ago = Math.round((dayStart(now) - dayStart(due)) / DAY); when = ago === 0 ? 'past due today' : ago === 1 ? 'past due since yesterday' : `past due by ${ago} days`; }
    else if (days === 0) when = 'today';
    else if (days === 1) when = 'tomorrow';
    else when = `in ${days} days`;
    return { text, when, late: due < now, soon: due >= now && due - now < DAY };
  }

  // ---------- a version of a question, drawn ----------
  const imgs = new Map();
  const loadImg = src => {
    if (!imgs.has(src)) imgs.set(src, new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; }));
    return imgs.get(src);
  };
  async function paint(ver, maxW = 720) {
    const Q = window.RTNQuestions, G = window.RTNWidgets && window.RTNWidgets.graph;
    const cv = el('canvas', { class: 'hw-ver-cv' });
    if (!Q || !ver) { cv.width = cv.height = 1; return cv; }
    const bp = Q.boardParts(ver);
    const items = [];
    for (const p of bp.parts) {
      if (p.src) { items.push({ p, r: [p.x, p.y, p.w, p.h], img: await loadImg(p.src) }); continue; }
      if (!G) continue;
      const im = { id: 'hw-' + uid(), x: 0, y: 0, w: p.w, h: p.h, wg: { type: 'graph', k: p.k, st: JSON.parse(JSON.stringify(p.st)) } };
      let crop = null, r = [p.x, p.y, p.w, p.h];
      // A still graph shows just its grid, as the question shows it.
      if (p.lock) { try { crop = G.geom(im, null, { host: true }).graph; r = [p.x + crop[0], p.y + crop[1], crop[2], crop[3]]; } catch { crop = null; } }
      items.push({ p, r, im, crop });
    }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { r } of items) { x0 = Math.min(x0, r[0]); y0 = Math.min(y0, r[1]); x1 = Math.max(x1, r[0] + r[2]); y1 = Math.max(y1, r[1] + r[3]); }
    if (!items.length) { x0 = y0 = 0; x1 = 300; y1 = 60; }
    const pad = 12, bw = x1 - x0 + pad * 2, bh = y1 - y0 + pad * 2;
    const k = Math.min(1.25, maxW / bw), K = k * dpr();
    cv.width = Math.max(1, Math.round(bw * K)); cv.height = Math.max(1, Math.round(bh * K));
    cv.style.width = Math.round(bw * k) + 'px'; cv.style.height = Math.round(bh * k) + 'px';
    const c = cv.getContext('2d');
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    for (const it of items) {
      const ox = (it.p.x - x0 + pad) * K, oy = (it.p.y - y0 + pad) * K;
      if (it.img) { c.drawImage(it.img, (it.r[0] - x0 + pad) * K, (it.r[1] - y0 + pad) * K, it.r[2] * K, it.r[3] * K); continue; }
      if (!it.im) continue;
      c.save();
      c.setTransform(K, 0, 0, K, ox, oy);
      if (it.crop) { c.beginPath(); c.rect(it.crop[0], it.crop[1], it.crop[2], it.crop[3]); c.clip(); }
      try { G.draw(c, it.im, { z: 1, host: true, main: false, still: !!it.p.lock }); } catch { /* a graph that can't draw is left out */ }
      c.restore();
      try { G.forget(it.im.id); } catch { /* fine */ }
    }
    return cv;
  }

  // ---------- how an assignment stands ----------
  // set.qs: [{ id, name, qj (the question as it was assigned), auto (some version of it has set answers), pts }]
  // tries:  [{ id, set, qi, vj, aj, ok (true or false: checked against its set answers; null: the teacher grades it),
  //            g: the teacher's grade { pts, note, t } }]
  const graded = t => !!(t && t.g && t.g.pts !== '' && t.g.pts != null && Number.isFinite(+t.g.pts));
  function score(set, tries) {
    const mine = tries.filter(t => t.set === set.id).sort((a, b) => a.t - b.t);
    let got = 0, of = 0, done = 0, waiting = 0;
    const qs = (set.qs || []).map(qe => {
      const ts = mine.filter(t => t.qi === qe.id), pts = +qe.pts > 0 ? +qe.pts : 1;
      const gs = ts.filter(graded);
      const right = ts.some(t => t.ok === true);
      const last = ts[ts.length - 1] || null;
      // The teacher's grade counts when there is one (the latest graded try); else a right answer counts in full.
      const s = gs.length ? +gs[gs.length - 1].g.pts : right ? pts : null;
      // Handed in and not graded yet: the latest try has no set answers, and no grade.
      const wait = !!last && last.ok == null && !graded(last);
      const fin = right || (s != null && !wait);
      of += pts;
      if (s != null) got += s;
      if (fin) done++;
      if (wait) waiting++;
      return { qe, tries: ts, right, s, pts, wait, fin, last };
    });
    return { qs, got, of, done, waiting, all: qs.length > 0 && done === qs.length, tried: mine.length > 0 };
  }
  const ptsText = n => (Math.round(n * 100) / 100).toString();

  // ---------- pictures small enough to send ----------
  async function shrink(src, max = 1400, limit = 420000) {
    const url = typeof src === 'string' ? src : await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(src); });
    const img = await loadImg(url);
    imgs.delete(url);
    if (!img) return null;
    let s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    for (let tries = 0; tries < 6; tries++) {
      const cv = el('canvas');
      cv.width = Math.max(1, Math.round(img.naturalWidth * s)); cv.height = Math.max(1, Math.round(img.naturalHeight * s));
      const c = cv.getContext('2d');
      c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
      c.drawImage(img, 0, 0, cv.width, cv.height);
      const png = typeof src === 'string' ? cv.toDataURL('image/png') : null;
      if (png && png.length < limit) return png;
      const jpg = cv.toDataURL('image/jpeg', 0.82);
      if (jpg.length < limit) return jpg;
      s *= 0.75;
    }
    return null;
  }

  // ---------- the chat ----------
  // o: { me: 's' | 't', names: { s, t }, open(set, qi) (a message's "about" was clicked), zoom(src) }
  function chat(box, msgs, o) {
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.replaceChildren();
    if (!msgs.length) { box.append(el('p', { class: 'hw-chat-none' }, o.empty || 'No messages yet.')); return; }
    let lastDay = '';
    for (const m of [...msgs].sort((a, b) => a.t - b.t)) {
      const day = new Date(m.t).toDateString();
      if (day !== lastDay && o.days !== false) { lastDay = day; box.append(el('p', { class: 'hw-chat-day' }, new Date(m.t).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' }))); }
      const mine = m.by === o.me;
      const b = el('div', { class: 'hw-msg' + (mine ? ' mine' : '') + (m.by === 's' && m.open && o.me === 't' ? ' waiting' : '') });
      b.append(el('span', { class: 'hw-msg-who' }, mine ? 'You' : (o.names[m.by] || (m.by === 't' ? 'Teacher' : 'Student'))));
      if (m.at && m.at.title) {
        const a = el('button', { type: 'button', class: 'hw-msg-at', title: 'Go to it' }, 'About ' + m.at.title);
        a.addEventListener('click', () => o.open && o.open(m.at.set, m.at.qi));
        b.append(a);
      }
      if (m.quote) b.append(el('blockquote', { class: 'hw-msg-quote' }, m.quote));
      if (m.pic) {
        const img = el('img', { class: 'hw-msg-pic', src: m.pic, alt: 'A picture with the message', title: 'Click to see it bigger' });
        img.addEventListener('click', () => o.zoom && o.zoom(m.pic));
        b.append(img);
      }
      if (m.text) b.append(el('p', { class: 'hw-msg-text' }, m.text));
      b.append(el('span', { class: 'hw-msg-when' }, m._pending ? 'Sending…' : whenText(m.t)));
      box.append(b);
    }
    if (atBottom || o.toBottom) box.scrollTop = box.scrollHeight;
  }

  // A picture, big, over the page; a click or Esc closes it.
  function zoom(src) {
    const z = el('div', { class: 'hw-zoom', role: 'dialog', 'aria-label': 'The picture' }, el('img', { src, alt: '' }));
    const close = () => { z.remove(); removeEventListener('keydown', key); };
    const key = e => { if (e.key === 'Escape') close(); };
    z.addEventListener('click', close);
    addEventListener('keydown', key);
    document.body.append(z);
  }

  // Math as the math box draws it (read only), or as plain text without the question maker.
  function mathEl(text, fs = 18) {
    const Q = window.RTNQuestions;
    if (text && Q && Q.MField) { try { return el('span', { class: 'hw-math' }, new Q.MField(String(text), { fs, ro: true }).el); } catch { /* as text */ } }
    return el('code', {}, text || '\u2014');
  }

  // ---------- versions of a question ----------
  // A new version of an assigned question (make() from the question maker, when it has it), as plain JSON.
  function newVer(qe) {
    const Q = window.RTNQuestions;
    const q = Q && Q.clean(parse(qe.qj));
    if (!q) return null;
    const ver = Q.make ? Q.make(q, {}) : Q.version(q, new Map());
    const { taken, ...plain } = ver;          // taken is a Map, for the maker's own tree: not kept
    return plain;
  }
  // Whether a version's answers are checked on the spot (it has set answers), or the teacher grades it.
  const keysOf = ver => (ver && Array.isArray(ver.keys) ? ver.keys : []);
  function check(ver, answers) {
    const Q = window.RTNQuestions, keys = keysOf(ver);
    if (!keys.length || !Q || !Q.checkAll) return null;
    return Q.checkAll(ver, answers);
  }
  // Whether any version of a question has set answers (a question made as a tree of versions can have both kinds).
  function hasKeys(q) {
    if (!q) return false;
    if (Array.isArray(q.keys) && q.keys.length) return true;
    const walk = list => (list || []).some(n => (Array.isArray(n.keys) && n.keys.length) || walk(n.b));
    return walk(q.vt);
  }

  window.RTNHwUI = { el, uid, parse, paint, score, graded, ptsText, shrink, chat, mathEl, zoom, whenText, dueText, newVer, keysOf, check, hasKeys };
})();

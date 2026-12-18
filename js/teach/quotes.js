// Quote of the day (header) and This day in mathematics (Home)
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './wiring.js?v=50';
import { shared } from './shared.js?v=50';
import { $, $$, el, elWith, toast } from './core.js?v=50';
import { askForFolder, myName, start } from './folder.js?v=50';

// ---------- Quote of the day (header) and This day in mathematics (Home) ----------
// The data is in js/data/math-days.js: a quote and a piece of history for every day of the year, keyed MM-DD.
(function mathDays() {
  const M = window.RTN_MATHDAYS;
  if (!M) return;
  const wiki = t => 'https://en.wikipedia.org/wiki/' + encodeURIComponent(t.replace(/ /g, '_'));
  const key = d => String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const link = (text, title) => el('a', { href: wiki(title), target: '_blank', rel: 'noopener', title: 'Wikipedia: ' + title }, text);
  let away = 0;              // days from today shown in the card
  let today = key(new Date());
  function quote() {
    const q = M.quotes[key(new Date())];
    if (!q) return;
    const [text, who, page, src] = q;
    $('#dq-text').textContent = text;
    $('#dq-text').title = src ? `${text}\n— ${who}, ${src}` : text;
    const a = $('#dq-who');
    a.textContent = who; a.href = wiki(page);
    a.title = (src ? src + ' · ' : '') + 'Wikipedia: ' + page;
    $('#dash-quote').hidden = false;
    $('#dq-acts').hidden = false;
    starLook($('#dq-star'), key(new Date()));
  }

  // ---------- Every quote, and the teacher's favorites (kept in this browser, by day MM-DD) ----------
  const FAV_KEY = 'rtn-teach-quote-favs';
  const favs = new Set((() => { try { const a = JSON.parse(localStorage.getItem(FAV_KEY) || '[]'); return Array.isArray(a) ? a.filter(k => M.quotes[k]) : []; } catch { return []; } })());
  const saveFavs = () => { try { localStorage.setItem(FAV_KEY, JSON.stringify([...favs].sort())); } catch { toast('Could not save your favorite quotes in this browser.'); } };
  const dayName = k => { const [m, d] = k.split('-').map(Number); return new Date(2024, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric' }); };
  const plain = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const allKeys = Object.keys(M.quotes).sort();
  const hay = Object.fromEntries(allKeys.map(k => { const [t, w, , s] = M.quotes[k]; return [k, plain([t, w, s || '', dayName(k)].join(' • '))]; }));
  let qtView = 'all';
  function starLook(b, k) {
    const on = favs.has(k);
    b.textContent = on ? '★' : '☆';
    b.setAttribute('aria-pressed', String(on));
    b.dataset.k = k;
    b.title = on ? 'Remove from your favorite quotes' : 'Save to your favorite quotes';
    b.setAttribute('aria-label', b.title);
  }
  // In Favorites, a quote whose star is taken off stays in the list (faded) until the list is drawn again, so a slip can be undone.
  function toggleFav(k) {
    if (favs.has(k)) favs.delete(k); else favs.add(k);
    saveFavs();
    for (const b of $$(`.qt-star[data-k="${k}"]`)) starLook(b, k);
    qtCounts();
  }
  function qtCounts() {
    $('#qt-n-all').textContent = allKeys.length;
    $('#qt-n-fav').textContent = favs.size;
  }
  function qtRow(k) {
    const [text, who, page, src] = M.quotes[k];
    const isToday = k === key(new Date());
    const star = el('button', { type: 'button', class: 'qt-star' });
    starLook(star, k);
    const when = elWith('span', { class: 'qt-day' }, dayName(k));
    if (isToday) when.append(el('span', { class: 'qt-today' }, 'Today'));
    const by = elWith('p', { class: 'qt-by' }, '— ', link(who, page));
    if (src) by.append(el('span', { class: 'qt-src' }, ', ' + src));
    const li = elWith('li', { class: 'qt-item' + (isToday ? ' is-today' : ''), 'data-k': k },
      star, elWith('div', { class: 'qt-body' }, when, el('blockquote', { class: 'qt-text' }, text), by));
    return li;
  }
  // Shows the quotes for the switch (All or Favorites) and the search; each row keeps its own star.
  function qtDraw() {
    const words = plain($('#qt-search').value).split(/\s+/).filter(Boolean);
    const keys = allKeys.filter(k => (qtView === 'all' || favs.has(k)) && words.every(w => hay[k].includes(w)));
    $('#qt-list').replaceChildren(...keys.map(qtRow));
    $('#qt-list').dataset.view = qtView;
    for (const b of $$('#qt-view .seg')) b.setAttribute('aria-pressed', String(b.dataset.view === qtView));
    qtCounts();
    qtNone();
    $('#qt-today').hidden = qtView !== 'all' || !!words.length;
  }
  function qtNone() {
    const none = $('#qt-none');
    none.hidden = !!$('#qt-list').childElementCount;
    none.textContent = qtView === 'fav' && !favs.size
      ? 'No favorites yet. Press ☆ beside a quote to save it here.'
      : 'No quotes match your search.';
  }
  function qtToToday() {
    const li = $(`#qt-list .qt-item[data-k="${key(new Date())}"]`);
    if (li) li.scrollIntoView({ block: 'center' });
  }
  function qtOpen() {
    qtView = 'all';
    $('#qt-search').value = '';
    $('#qt-people').replaceChildren(...[...new Set(allKeys.map(k => M.quotes[k][1]))].sort((a, b) => a.localeCompare(b)).map(n => el('option', { value: n })));
    qtDraw();
    $('#qt-dlg').showModal();
    qtToToday();
  }
  $('#dq-star').addEventListener('click', () => toggleFav($('#dq-star').dataset.k));
  $('#dq-all').addEventListener('click', qtOpen);
  $('#qt-list').addEventListener('click', e => { const b = e.target.closest('.qt-star'); if (b) toggleFav(b.dataset.k); });
  for (const b of $$('#qt-view .seg')) b.addEventListener('click', () => { qtView = b.dataset.view; qtDraw(); $('#qt-list').scrollTop = 0; if (qtView === 'all' && !$('#qt-search').value) qtToToday(); });
  $('#qt-search').addEventListener('input', () => { qtDraw(); $('#qt-list').scrollTop = 0; });
  $('#qt-today').addEventListener('click', qtToToday);
  $('#qt-close').addEventListener('click', () => $('#qt-dlg').close());
  $('#qt-dlg').addEventListener('click', e => { if (e.target === $('#qt-dlg')) $('#qt-dlg').close(); });
  $('#qt-dlg').addEventListener('close', () => $('#qt-list').replaceChildren());

  function day() {
    const d = new Date(); d.setDate(d.getDate() + away);
    const x = M.days[key(d)];
    if (!x) return;
    $('#mday-date').textContent = d.toLocaleDateString([], { month: 'long', day: 'numeric' });
    $('#mday-date').classList.toggle('away', away !== 0);
    $('#mday-date').title = away ? 'Back to today' : 'Today';
    $('#mday-when').textContent = (x.k === 'b' ? 'Born on this day in ' : x.k === 'd' ? 'Died on this day in ' : 'On this day in ') + x.y + (x.o ? ' (Old Style date)' : '');
    const a = $('#mday-link');
    a.textContent = x.n || x.t; a.href = wiki(x.w); a.title = 'Wikipedia: ' + x.w;
    $('#mday-desc').textContent = x.d;
    const more = $('#mday-more');
    more.replaceChildren();
    if (x.l && x.l.length) {
      more.append('More: ');
      x.l.forEach((t, i) => { if (i) more.append(' · '); more.append(link(t, t)); });
    }
    more.hidden = !more.childNodes.length;
    const also = $('#mday-also');
    also.replaceChildren();
    if (x.a.length) {
      also.append('Also on this day: ');
      x.a.forEach(([k, y, n, w, o], i) => {
        if (i) also.append(', ');
        also.append(link(n, w), ` (${k === 'b' ? 'born' : 'died'} ${y}${o ? ', Old Style' : ''})`);
      });
    }
    also.hidden = !x.a.length;
    $('#mday').hidden = false;
  }
  $('#mday-prev').addEventListener('click', () => { away--; day(); });
  $('#mday-next').addEventListener('click', () => { away++; day(); });
  $('#mday-date').addEventListener('click', () => { away = 0; day(); });
  $('#dq-text').addEventListener('click', () => $('#dash-quote').classList.toggle('open'));
  // The greeting at the top of Home: the date, and good morning, afternoon or evening.
  function hello() {
    const d = new Date(), h = d.getHours();
    $('#hello-date').textContent = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
    const n = myName();
    $('#hello-h').textContent = `Good ${h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening'}${n ? `, ${n}` : ''}`;
  }
  shared.sayHello = hello;
  hello();
  // A new day while the page stays open (or wakes from sleep): move on to the new quote and history.
  const tick = () => { hello(); const k = key(new Date()); if (k !== today) { today = k; quote(); if (!away) day(); } };
  setInterval(tick, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  quote(); day();
})();

start().catch(() => askForFolder());

// Core: the board, small page helpers, dates, and messages
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import { shared } from './shared.js?v=51';

export const B = window.RTNBoard;
if (!B) throw new Error('No whiteboard: the page is reloading.');   // js/board reloads the page itself when it is out of date

export const $ = (s, root = document) => root.querySelector(s);
// Questions on the page itself (js/shared/ask.js), never the browser's own boxes, which freeze the page while they wait.
export const ask = (t, o = {}) => {
  const m = /^(Delete|Remove|Clear|Throw away|Merge|Discard)\b/.exec(t);
  return window.RTNAsk.ask(t, Object.assign(m ? { ok: m[1], danger: m[1] !== 'Merge' } : { ok: 'Yes' }, o));
};
export const askText = (t, v = '') => window.RTNAsk.text(t, v);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const el = (tag, attrs = {}, text) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text != null) e.textContent = text;
  return e;
};
export const elWith = (tag, attrs, ...kids) => { const e = el(tag, attrs); e.append(...kids); return e; };
export const params = new URLSearchParams(location.search);
export const DATA = 'Classroom Data';
export const dateText = t => new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
export const whenText = t => {
  const d = new Date(t), today = new Date();
  if (d.toDateString() === today.toDateString()) return 'Today, ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return dateText(t);
};
export const sizeText = n => (n < 1024 * 1024 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1024 / 1024).toFixed(1) + ' MB');
let toastT;
export function toast(text, ms = 3200) {
  if (window.RTNLog) RTNLog.add('message', text);
  const t = $('#dash-toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
}

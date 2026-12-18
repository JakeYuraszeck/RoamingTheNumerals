// Small helpers used everywhere on the board
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { ALPHABET } from './settings.js?v=51';
import { shared } from './shared.js?v=51';

// ---------- helpers ----------
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const r2 = v => Math.round(v * 100) / 100;
export const now = () => performance.now();
export const randCode = n => Array.from(crypto.getRandomValues(new Uint32Array(n)), x => ALPHABET[x % ALPHABET.length]).join('');
export const cleanName = n => String(n || '').replace(/\s+/g, ' ').trim().slice(0, 24);
export const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
export const numArr = a => (a && a.length < 40000 ? Array.from(a, v => num(v)) : []);
export const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) if (k != null) e.append(k instanceof Node ? k : String(k));
  return e;
};
export const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

export const params = new URLSearchParams(location.search);
export const cleanCode = v => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
shared.room = cleanCode(params.get('room'));
// The teacher page (teach.html) starts the board itself, with a classroom and canvas from the teacher's folder.
export const TEACH_PAGE = document.body.dataset.page === 'teach';
shared.hostOpts = null;
shared.solo = false;                // a lesson canvas: no students, no connection           // { room, title, data, save(state), upload(file), back() } from the teacher page

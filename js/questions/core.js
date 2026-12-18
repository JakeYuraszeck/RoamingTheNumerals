// Core: what it needs, and small helpers
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import { shared } from './shared.js?v=50';

export const M = window.MathKit, WG = window.RTNWidgets, G = WG && WG.graph;
if (!M || !M.Editor) throw new Error('The question maker needs js/math/mathkit.js and js/math/mathedit.js first.');

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const fin = (v, d) => (v !== '' && v != null && Number.isFinite(+v) ? +v : d);
export const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v);
  for (const k of kids) if (k != null) e.append(k instanceof Node ? k : String(k));
  return e;
};
export const uid = () => Math.random().toString(36).slice(2, 10);
export const dpr = () => clamp(window.devicePixelRatio || 1, 1, 3);
export const INK = '#1d1b2e', MAG = '#980453';
export const SHEET_W = 720;
export const SIZES = [14, 16, 18, 20, 22, 24, 28, 32, 40];
export const ALIGN = { c: 'center', r: 'right' };            // a text box's lines: left unless it says so
export const GO = { host: true };

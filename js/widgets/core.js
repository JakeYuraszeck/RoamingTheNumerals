// Core: colors, sizes and small helpers
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import { LW } from './state.js?v=50';

export const M = window.MathKit;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const fin = (v, d) => (Number.isFinite(+v) ? +v : d);
export const COLORS = ['#c2185b', '#313b88', '#2a9d55', '#cd6e14', '#7b3fb5', '#0089b8', '#1d1b2e'];
// A line's own thickness, as a part of the graph's line thickness (Graph settings scales them all): thin to thicker.
export const THICK = [0.5, 1, 1.75, 2.5];
export const LWof = (st, i) => LW(st) * ((st.ex[i] && st.ex[i].w) || 1);
export const UI = '"Segoe UI", system-ui, -apple-system, sans-serif';
export const INK = '#1d1b2e', MUTED = '#7d7a90', LINE = '#e6e4ef', NAVY = '#232b6b', MAG = '#980453', FAINT = '#b9b6c8', GREY = '#4a475c';
export const LOCS = ['panel', 'dock', 'apart'];
export const MAXD = 3;                  // folders go three deep

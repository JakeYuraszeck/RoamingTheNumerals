// Settings: the build check, the log, and the board's fixed numbers
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { shared } from './shared.js?v=50';
import { role } from './board-state.js?v=50';

// Browsers keep each file of the site for a while, so right after an update a page can arrive older than these
// scripts. tools/set-build.mjs raises BUILD, the pages' rtn-build and every ?v= together. If the page doesn't match, load it again, fresh (once).
export const BUILD = '50';
const pageBuild = document.querySelector('meta[name="rtn-build"]');
if (!pageBuild || pageBuild.content !== BUILD) {
  const u = new URL(location.href);
  if (u.searchParams.get('fresh') !== BUILD) { u.searchParams.set('fresh', BUILD); location.replace(u.href); throw new Error('Reloading: this page is older than its scripts.'); }
}

// The teacher's background log (js/shared/debug-log.js, on the teaching page only): what the board does, with the time.
export const LOG = (k, m) => { try { if (role.host && window.RTNLog) window.RTNLog.add(k, m); } catch { /* fine */ } };

// ---------- settings ----------
export const TEACHER = 'Jake';
export const PREFIX = 'rtn-classroom-v1-';            // keeps our room ids apart from others on the public PeerJS server
export const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const COLORS = [
  ['#1d1b2e', 'Black'], ['#313b88', 'Blue'], ['#d62839', 'Red'], ['#2a9d55', 'Green'],
  ['#cd6e14', 'Orange'], ['#8b2fc0', 'Purple'], ['#f5c400', 'Yellow'],
];
export const PICKABLE = c => (c === '#c2185b' || c === '#7b3fb5' ? '#8b2fc0' : c);   // a pen color picked before pink became purple
export const COLOR_SET = new Set(COLORS.map(c => c[0]).concat('#f08c00', '#c2185b', '#7b3fb5'));   // and the old orange, pink and purple, for writing from before
export const SIZES = { pen: [2, 4, 8], hl: [14, 24, 36] };   // line thickness on the board, the same at every zoom
export const SIZE_NAMES = ['Thin', 'Medium', 'Thick'];
export const BOX_COLORS = ['#c2185b', '#2a9d55', '#cd6e14', '#7b3fb5', '#0089b8', '#d62839'];
export const TOOL_NAMES = { pen: 'pen', hl: 'highlighter', eraser: 'eraser', laser: 'laser pointer', select: 'select tool', win: 'window tool', hand: 'move tool', text: 'text tool', snip: 'snip tool', skill: 'skill check', cover: 'hide tool', card: 'card tool' };
export const STUDENT_TOOLS = ['pen', 'hl', 'eraser', 'laser', 'select', 'hand'];   // (no window tool: a student's tools work widgets)
export const STUDENT_TOOL_NAMES = { pen: 'Pen', hl: 'Highlight', eraser: 'Eraser', laser: 'Laser', select: 'Select', hand: 'Move' };
// Paper for each page. Spacing is in board units (a page is PAGE_W by PAGE_H).
export const PAPER = {
  blank: { name: 'Blank' },
  'grid-s': { name: 'Small grid', grid: 20, major: 5 },
  grid: { name: 'Grid', grid: 40 },
  'grid-l': { name: 'Large grid', grid: 80 },
  'dots-s': { name: 'Small dots', dots: 20 },
  dots: { name: 'Dots', dots: 40 },
  'dots-l': { name: 'Large dots', dots: 80 },
  'lines-n': { name: 'Narrow lines', lines: 40 },
  lines: { name: 'Wide lines', lines: 60 },
  'lines-m': { name: 'Lines and margin', lines: 50, margin: 240 },
  hand: { name: 'Handwriting', hand: 44 },
};
export const DEFAULT_PAPER = 'grid';
export const MIN_Z = 0.25, MAX_Z = 4;                 // zoom limits: 25% to 400%
export const LASER_MS = 1100;
export const ERASER_PX = 12;
export const TAB_H = 24;
export const PAGE_W = 3200, PAGE_H = 2400;   // every page is a sheet this big, in board units
export const MAX_PICTURE_PAGES = 60;         // pages one picture can hold (a PDF, or a stack of photos and PDFs)
export const MAX_IMG_PX = 2000;              // pictures are shrunk to at most this many pixels on a side
export const PDFJS = 'https://unpkg.com/pdfjs-dist@4.10.38/build/';
export const RM_PORT = 8765;                          // where the reMarkable bridge listens on the teacher's computer
export const RM_ASPECT = 15340 / 11180;               // width / height of the reMarkable page, held sideways

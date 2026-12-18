// The board's state, shared by teacher and student
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { clamp, num } from './helpers.js?v=51';
import { shared } from './shared.js?v=51';
import { COLORS, DEFAULT_PAPER, PAGE_H, PAGE_W, PAPER } from './settings.js?v=51';
import { images } from './pictures.js?v=51';
import { lvOf } from './cards.js?v=51';
import { student } from './student.js?v=51';

// ---------- board state (shared by teacher and student) ----------
export const role = { host: false, sid: 'T', preview: false };
export const strokes = new Map();       // id -> stroke, in drawing order
export const lasers = new Map();        // key -> { color, pts: [[x, y, time]] }
export const cam = { x: 0, y: 0, z: 1 };   // world point at the top-left of the screen, and zoom
// The pen and the highlighter each keep their own color and thickness (text and shapes use the pen's).
export const inks = { pen: { color: COLORS[0][0], size: 1 }, hl: { color: '#f5c400', size: 1 } };
export const inkFor = t => inks[t === 'hl' ? 'hl' : 'pen'];
export const me = { tool: 'pen' };
Object.defineProperties(me, {
  color: { get: () => inkFor(me.tool).color, set: v => { inkFor(me.tool).color = v; }, enumerable: true },
  size: { get: () => inkFor(me.tool).size, set: v => { inkFor(me.tool).size = v; }, enumerable: true },
});
// The reMarkable pen keeps its own tool, color and thickness, apart from the mouse's. A tap with the pen on the
// toolbar changes the pen's; a click with the mouse changes the mouse's.
export const rmT = { tool: 'pen', shape: 'axes' };
// The pen writes with the same colors and thicknesses as the mouse.
Object.defineProperties(rmT, { color: { get: () => inkFor(rmT.tool).color, set: v => { inkFor(rmT.tool).color = v; } }, size: { get: () => inkFor(rmT.tool).size, set: v => { inkFor(rmT.tool).size = v; } } });
shared.fromPen = false;
export const tgt = () => (shared.fromPen && role.host ? rmT : me);
export const locks = { tools: false, view: false, paused: false, follow: false };   // set by the teacher, students only
export const undoStack = [], redoStack = [];
export const page = { cur: 0, count: 1, paper: [], lys: [] };   // the teacher turns the pages and picks their paper and layers; everyone sees the same
export const MAX_PAGES = 99;
const onPage = s => s.pg === page.cur;
export const shown = s => s.pg === page.cur && !s.hid;     // on this page, and not on a picture page that is put away
export const paperOf = pg => (PAPER[page.paper[pg]] ? page.paper[pg] : DEFAULT_PAPER);
export const onSheet = (x, y) => x >= 0 && y >= 0 && x <= PAGE_W && y <= PAGE_H;
export const cleanPaper = a => (Array.isArray(a) ? a.slice(0, MAX_PAGES).map(k => (PAPER[k] ? k : DEFAULT_PAPER)) : []);
// Layers: each page has a stack of them (layer 0 at the bottom). Writing, shapes, pictures and web windows each sit
// on one. The teacher works on one layer at a time; students always write on the first.
export const MAX_LAYERS = 12;
export const cleanLy = v => clamp(Math.round(num(v)), 0, MAX_LAYERS - 1);
export const cleanLys = a => (Array.isArray(a) ? a.slice(0, MAX_PAGES).map(v => clamp(Math.round(num(v, 1)) || 1, 1, MAX_LAYERS)) : []);
export const lyCount = (pg = page.cur) => clamp(Math.round(num(page.lys[pg], 1)) || 1, 1, MAX_LAYERS);
shared.lyCur = 0;
export function curLayer() { return role.host && !shared.shareSid ? Math.min(shared.lyCur, lyCount() - 1) : 0; }
// Writing on a picture sits on the picture's layer.
export function lyOf(o) {
  if (o.n && o.im) { const im = images.get(o.im); if (im) return Math.min(im.ly || 0, lyCount(o.pg) - 1); }
  return Math.min(o.ly || 0, lyCount(o.pg) - 1);
}
// The tools reach only what is on the card (or the board) where they start (lvCur), and only the teacher's own
// tools keep to one layer.
shared.lvCur = '';
export const onLayer = o => lvOf(o) === shared.lvCur && (!(role.host && !shared.shareSid) || lyOf(o) === curLayer());
export const ptrs = new Map();
shared.W = 0; shared.H = 0; shared.dpr = 1; shared.dirty = true;
shared.net = null;
shared.act = null;                  // what the current pointer gesture is doing
shared.hover = null;
shared.penSeen = false; shared.spaceDown = false;
shared.cv = undefined; shared.ctx = undefined;
shared.cvL = 0; shared.cvT = 0;            // where the board sits on the screen (it has a frame round it for students on a computer)
export const evX = e => e.clientX - shared.cvL, evY = e => e.clientY - shared.cvT;

export const viewLocked = () => !role.host && (locks.view || locks.follow);
export const canChooseTools = () => role.host || !locks.tools || awayOn();
// The teacher closed the board but the student is still on it: they can keep working on their own. What they do is
// kept in their browser and offered to the teacher when that same board opens again.
export const awayOn = () => !role.host && student.away && student.seen && !student.connected;
export const awayIds = new Set();
// While the teacher writes with a student, the teacher's new writing belongs to that student, and the teacher
// can erase and move only what that student could.
shared.shareSid = null;
export const actor = () => (role.host && shared.shareSid) || role.sid;
export const canErase = s => (role.host && !shared.shareSid) || (s.by === actor() && (!awayOn() || awayIds.has(s.id)));

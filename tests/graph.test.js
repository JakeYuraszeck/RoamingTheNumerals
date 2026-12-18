// Tests for the graph widget (js/widgets): folders, points of interest, pins, locked folders, and dragging lines.
// Run from the project folder:  npm test   (or  node tests/graph.test.js)
// It loads the real modules in Node, with a stand-in for the page's canvas.
import { pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ctx2 = new Proxy({ measureText: s => ({ width: String(s).length * 8, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }) },
  { get: (t, k) => (k in t ? t[k] : () => {}), set: () => true });
globalThis.window = globalThis;
globalThis.document = { createElement: () => ({ getContext: () => ctx2 }) };
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = p => import(pathToFileURL(join(root, p)).href + '?v=test');
await load('js/math/mathkit.js');
await load('js/math/mathedit.js');
await load('js/widgets/main.js');

const G = window.RTNWidgets.graph;
let failed = 0;
const ok = (c, m) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) failed++; };

// Nesting three deep, a fourth level is pulled up.
let wg = G.clean({ type: 'graph', k: 1, st: { ex: [
  { id: 'A', fd: true, s: 'A' }, { id: 'B', fd: true, s: 'B', in: 'A' }, { id: 'C', fd: true, s: 'C', in: 'B' }, { id: 'D', fd: true, s: 'D', in: 'C' },
  { id: 'x1', s: 'y=x^2-4', in: 'D' }, { id: 'x2', s: 'y=x', in: 'A' }, { id: 'x3', s: 'y=sin(x)' }] } });
ok(wg.st.ex.find(e => e.id === 'D').in === 'B', 'fourth folder pulled up to third level');
// Old graphs: labels on lines with a moved label.
const old = G.clean({ type: 'graph', k: 1, st: { lab: true, ex: [{ id: 'a', s: 'y=x', lb: [1, 2] }, { id: 'b', s: 'y=2x' }] } });
ok(old.st.ex[0].lab && !old.st.ex[1].lab, 'old graph: moved label stays labelled, other off');

// Points of interest.
const im = { id: 'g1', x: 0, y: 0, w: 800, h: 640, wg: G.clean({ type: 'graph', k: 1, st: { ex: [
  { id: 'p', s: 'y=x^2-4' }, { id: 'q', s: 'y=x' }, { id: 'c', s: 'x^2+y^2=9' }, { id: 't', s: 'y=tan(x)' }], v: { cx: 0, cy: 0, sx: 40, sy: 40 } } }) };
G.draw(ctx2, im, { z: 1, host: true, main: true });
const r = G.rt(im);
G.focus(im, 'p');
G.draw(ctx2, im, { z: 1, host: true, main: true });
const has = (x, y, b) => r.dots.some(d => Math.abs(d.p.x - x) < 1e-6 && Math.abs(d.p.y - y) < 1e-6 && (b === undefined || d.p.b === b || d.p.a === b));
ok(has(2, 0) && has(-2, 0), 'zeros of x^2-4');
ok(has(0, -4), 'minimum / y-intercept (0,-4)');
ok(has((1 + Math.sqrt(17)) / 2, (1 + Math.sqrt(17)) / 2), 'meets y=x');
ok(r.dots.some(d => d.p.b === 'c' || d.p.a === 'c'), 'meets the circle');
G.focus(im, 'c');
G.draw(ctx2, im, { z: 1, host: true, main: true });
ok(r.dots.some(d => Math.abs(d.p.x - 3) < 0.05 && d.p.y === 0), 'circle meets x-axis at 3');
G.focus(im, 't');
G.draw(ctx2, im, { z: 1, host: true, main: true });
ok(!r.dots.some(d => !d.p.b && Math.abs(Math.abs(d.p.x) - Math.PI / 2) < 0.01), 'no false zero at tan\'s break');
// Pins
G.focus(im, 'p'); G.draw(ctx2, im, { z: 1, host: true, main: true });
const zero = r.dots.find(d => Math.abs(d.p.x - 2) < 1e-6 && d.p.y === 0);
G.togglePin(im, zero.p);
G.focus(im, null); G.draw(ctx2, im, { z: 1, host: true, main: true });
ok(r.dots.length === 1 && r.dots[0].pin, 'pinned point stays without focus');
G.togglePin(im, r.dots[0].p); G.draw(ctx2, im, { z: 1, host: true, main: true });
ok(r.dots.length === 0, 'click again: gone');
G.togglePin(im, zero.p);
im.wg.st.ex[0].s = 'y=x^2-9'; G.dropPins(im.wg.st, 'p');
ok(im.wg.st.pins.length === 0, 'equation change drops pins');

// Locked folders: the student can't change what's in one.
const A = G.clean({ type: 'graph', k: 1, st: { ex: [{ id: 'F', fd: true, s: 'F', lk: true }, { id: 'a', s: 'y=x', in: 'F' }, { id: 'b', s: 'y=2x' }] } }).st;
const T1 = JSON.parse(JSON.stringify(A)); T1.ex[2].s = 'y=3x';
ok(G.listOk(A, T1), 'edit outside a locked folder is fine');
const T2 = JSON.parse(JSON.stringify(A)); T2.ex[1].s = 'y=5x';
ok(!G.listOk(A, T2), 'edit inside a locked folder is refused');
const T3 = JSON.parse(JSON.stringify(A)); T3.ex.push({ id: 'n', s: 'y=1', in: 'F', c: '#c2185b' });
ok(!G.listOk(A, T3), 'adding into a locked folder is refused');
const T4 = JSON.parse(JSON.stringify(A)); T4.ex = [T4.ex[2], T4.ex[0], T4.ex[1]];
ok(G.listOk(A, T4), 'moving a line above the locked folder is fine');
const merged = G.fromStudent({ type: 'graph', k: 1, st: A }, { type: 'graph', k: 1, st: T2 });
ok(merged.st.ex[1].s === 'y=x', 'teacher keeps the locked line');
const m2 = G.fromStudent({ type: 'graph', k: 1, st: A }, { type: 'graph', k: 1, st: T1 });
ok(m2.st.ex[2].s === 'y=3x', 'teacher takes the student\'s edit');

// Drop into nested folders via dropAt.
const im2 = { id: 'g2', x: 0, y: 0, w: 600, h: 400, wg: G.clean({ type: 'graph', k: 1, st: { ex: [
  { id: 'A', fd: true, s: 'A' }, { id: 'B', fd: true, s: 'B', in: 'A' }, { id: 'l1', s: 'y=1', in: 'B' }, { id: 'l2', s: 'y=2' }] } }) };
const lg = G.listGeom(im2, [0, 0, 300, 1e6], 1, 0, null, true, false);
const rowB = lg.rows.find(q => q.i === 1);
const drop = G.dropAt(lg, im2, 3, 200, rowB.y + rowB.h + 2);
G.moveTo(im2.wg.st, 3, drop);
ok(im2.wg.st.ex[2].id === 'l2' && im2.wg.st.ex[2].in === 'B', 'line dropped into nested folder B');

console.log(failed ? `${failed} failed` : 'All passed');
process.exit(failed ? 1 : 0);

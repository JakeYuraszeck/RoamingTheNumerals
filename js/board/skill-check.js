// The skill check tool
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { snipBox, snipCanvas } from './snip.js?v=50';
import { shared } from './shared.js?v=50';
import { SIZES } from './settings.js?v=50';
import { $, $$, clamp, now, r2, randCode } from './helpers.js?v=50';
import { cam, curLayer, me, onLayer, page, rmT, role, tgt } from './board-state.js?v=50';
import { segDist } from './pointer.js?v=50';
import { clearSel, inSel, rotP, sel } from './selection.js?v=50';
import { pointInPoly } from './clipboard.js?v=50';
import { pushUndo } from './pen-path.js?v=50';
import { axEnd, axMove, cleanShape, drawShape, SH_HELP, SH_KINDS, shapes, shCopy, snapStep } from './shapes.js?v=50';
import { TEXT_FONT, textCorners, textDims } from './text.js?v=50';
import { FILL_K, FILL_PAD, updateTextBar } from './fill-boxes.js?v=50';
import { setTool } from './toolbar.js?v=50';
import { toast } from './pages.js?v=50';
import { rm } from './remarkable.js?v=50';
import { hostBroadcast } from './connection.js?v=50';
import { save } from './adding-files.js?v=50';

// ---------- the skill check tool ----------
// With the Skill check tool, each box or loop drawn on the board stays marked, with a column of choices beside it:
// a new problem, a correct step, a corrected mistake, a mistake, or discard. The teacher page keeps them.
shared.skillHook = null;              // { open(), free(), hasCheck(), pick(kind, { blob, w, h, pg }), praise() } from the teacher page
export let skillPend = null;              // the part picked, waiting for a choice: { a, box, c, pg }
// Students see the part being picked (in gray), and then a soft flash in the color of what it was marked.
let skNetT = 0;
const skWire = a => ({ t: 'skbox', pg: page.cur, a: a.a.map(r2), b: a.b.map(r2), ...(a.poly ? { poly: a.poly.slice(0, 2000).map(r2) } : {}) });
// The classroom's ⚙ (or the Skill check window) can keep skill checks off the student's screen altogether.
const skHidden = () => !!(shared.skillHook && shared.skillHook.hidden && shared.skillHook.hidden());
export function skNetBox(a, now_) {
  if (!role.host || skHidden()) return;
  const t = Date.now();
  if (!now_ && t - skNetT < 70) return;
  skNetT = t;
  hostBroadcast(skWire(a));
}
export function skillSnip(a) {
  const [x0, y0, w, h] = snipBox(a);
  if (w * cam.z < 6 || h * cam.z < 6) { if (role.host && !skHidden()) hostBroadcast({ t: 'skclear' }); shared.dirty = true; return; }      // just a tap: nothing picked
  skNetBox(a, true);
  skillPend = { a, box: [x0, y0, w, h], c: snipCanvas(a, x0, y0, w, h), pg: page.cur };
  const m = $('#skill-menu'), has = shared.skillHook.hasCheck();
  for (const b of $$('button[data-k]', m)) if (b.dataset.k !== 'new' && b.dataset.k !== 'discard') {
    b.disabled = !has;
    b.title = has ? '' : 'Start a new problem first';
  }
  m.hidden = false;
  placeSkillMenu();
  shared.dirty = true;
}
export function placeSkillMenu() {
  const m = $('#skill-menu');
  if (!skillPend || m.hidden) return;
  const [x0, y0, w, h] = skillPend.box, r = m.getBoundingClientRect(), g = 10;
  let x = (x0 + w - cam.x) * cam.z + g, y = (y0 - cam.y) * cam.z;
  if (x + r.width > shared.W - 8) x = (x0 - cam.x) * cam.z - g - r.width;      // no room on the right: on the left
  m.style.left = clamp(x, 8, Math.max(8, shared.W - r.width - 8)) + shared.cvL + 'px';
  m.style.top = clamp(y, 8, Math.max(8, shared.H - r.height - 8)) + shared.cvT + 'px';
}
export function skillDrop(quiet) {
  if (!skillPend) return;
  skillPend = null;
  if (!quiet && role.host && !skHidden()) hostBroadcast({ t: 'skclear' });
  $('#skill-menu').hidden = true;
  shared.dirty = true;
}
function skillChoose(k) {
  const p = skillPend;
  if (!p || !shared.skillHook) return;
  if (k === 'discard') { skillDrop(); return; }
  if (k !== 'new' && !shared.skillHook.hasCheck()) return;
  if (role.host) {
    const say = k === 'ok' && shared.skillHook.praise ? String(shared.skillHook.praise() || '').slice(0, 40) : '';
    if (!skHidden()) hostBroadcast({ t: 'skflash', k, ...(say ? { say } : {}) });
    // The teacher's own board flashes the same way, with the same praise (handy when sharing the screen).
    if (SK_FLASH[k]) { shared.skShow = { pg: p.pg, a: p.a.a, b: p.a.b, poly: p.a.poly || null, k, t0: now(), say }; shared.dirty = true; }
  }
  skillDrop(true);
  p.c.toBlob(b => { if (b) shared.skillHook.pick(k, { blob: b, w: p.c.width, h: p.c.height, pg: p.pg }); }, 'image/png');
}
export function buildSkillMenu() {
  const m = $('#skill-menu');
  for (const b of $$('button[data-k]', m)) b.addEventListener('click', () => skillChoose(b.dataset.k));
  m.addEventListener('pointerdown', e => e.stopPropagation());
}

// On a student's board: the part the teacher is marking, then the flash. { pg, a, b, poly, k, t0 }
shared.skShow = null;
export const SK_FLASH = { new: ['#313b88', ''], ok: ['#2a9d55', '✓'], fix: ['#e0ac00', '✎'], miss: ['#8a8799', '✗'] };
function drawSkShow(c) {
  const s = shared.skShow;
  if (!s || s.pg !== page.cur) return;
  const x0 = Math.min(s.a[0], s.b[0]), y0 = Math.min(s.a[1], s.b[1]), w = Math.abs(s.b[0] - s.a[0]), h = Math.abs(s.b[1] - s.a[1]);
  let col = '#6b6880', fill = 0.07, line = 0.85, icon = '', v = 1;
  if (s.k) {
    const f = SK_FLASH[s.k] || SK_FLASH.new, p = (now() - s.t0) / (s.say ? 2200 : 1500);
    if (p >= 1) { shared.skShow = null; shared.dirty = true; return; }
    // Up quickly, then a slow fade: once, softly.
    v = p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85;
    col = f[0]; fill = 0.16 * v; line = 0.75 * v; icon = f[1];
    shared.dirty = true;
  }
  const z = cam.z;
  c.save();
  c.beginPath();
  if (s.poly && s.poly.length >= 6) { c.moveTo(s.poly[0], s.poly[1]); for (let i = 2; i + 1 < s.poly.length; i += 2) c.lineTo(s.poly[i], s.poly[i + 1]); c.closePath(); }
  else c.rect(x0, y0, w, h);
  c.fillStyle = col; c.globalAlpha = fill; c.fill();
  c.globalAlpha = line; c.strokeStyle = col; c.lineWidth = 2 / z;
  if (!s.k) c.setLineDash([7 / z, 5 / z]);
  c.stroke();
  c.setLineDash([]);
  if (icon) {
    // A small round mark in the top right corner.
    const b = s.poly && s.poly.length >= 6 ? polyBox(s.poly) : [x0, y0, w, h];
    const r = Math.min(11 / z, Math.min(b[2], b[3]) / 3), pad = Math.min(5 / z, r * 0.5);
    const cx = b[0] + b[2] - r - pad, cy = b[1] + r + pad;
    c.globalAlpha = 0.85 * v;
    c.fillStyle = col;
    c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#fff';
    c.font = `700 ${r * 1.25}px system-ui, sans-serif`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(icon, cx, cy + r * 0.05);
    if (s.say) {
      // A word of praise just above the corner.
      const fs = 16 / z;
      c.font = `700 ${fs}px system-ui, sans-serif`;
      c.textAlign = 'right'; c.textBaseline = 'bottom';
      const tx = b[0] + b[2], ty = b[1] - 6 / z;
      c.globalAlpha = Math.min(1, v * 1.3);
      c.lineJoin = 'round'; c.lineWidth = 4 / z; c.strokeStyle = '#fff';
      c.strokeText(s.say, tx, ty);
      c.fillStyle = col;
      c.fillText(s.say, tx, ty);
    }
  }
  c.restore();
}
function polyBox(p) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 1 < p.length; i += 2) { b[0] = Math.min(b[0], p[i]); b[1] = Math.min(b[1], p[i + 1]); b[2] = Math.max(b[2], p[i]); b[3] = Math.max(b[3], p[i + 1]); }
  return [b[0], b[1], b[2] - b[0], b[3] - b[1]];
}

export function drawSnip(c) {
  drawSkShow(c);
  if (skillPend && skillPend.pg === page.cur) drawSnipShape(c, skillPend.a, true);
  for (const a of [shared.act, rm.act]) {
    if (a && a.kind === 'snip') drawSnipShape(c, a);
    if (a && a.kind === 'fbox' && Math.abs(a.b[0] - a.a[0]) * cam.z >= 4 && Math.abs(a.b[1] - a.a[1]) * cam.z >= 4) {
      // The fill-in box being dragged out, with "Aa" as big as its words will be.
      const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), w = Math.abs(a.b[0] - a.a[0]), h = Math.abs(a.b[1] - a.a[1]);
      c.save();
      c.setLineDash([6 / cam.z, 4 / cam.z]); c.lineWidth = 1.5 / cam.z; c.strokeStyle = 'rgba(49,59,136,.7)';
      c.strokeRect(x0, y0, w, h);
      c.font = `${h * FILL_K}px ${TEXT_FONT}`; c.textBaseline = 'middle'; c.fillStyle = 'rgba(49,59,136,.3)';
      c.fillText('Aa', x0 + h * FILL_PAD, y0 + h / 2);
      c.restore();
    }
    if (a && a.kind === 'tbox' && Math.abs(a.b[0] - a.a[0]) * cam.z >= 4) {
      // The text box being dragged out: its width, and a line's height.
      const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), w = Math.abs(a.b[0] - a.a[0]);
      const h = Math.max(Math.abs(a.b[1] - a.a[1]), shared.textSize * 1.2);
      c.save();
      c.setLineDash([6 / cam.z, 4 / cam.z]); c.lineWidth = 1.5 / cam.z; c.strokeStyle = 'rgba(49,59,136,.7)';
      c.strokeRect(x0, y0, w, h);
      c.restore();
    }
  }
}
function drawSnipShape(c, a, held) {
  {
    const x0 = Math.min(a.a[0], a.b[0]), y0 = Math.min(a.a[1], a.b[1]), w = Math.abs(a.b[0] - a.a[0]), h = Math.abs(a.b[1] - a.a[1]);
    c.save();
    c.fillStyle = held ? 'rgba(152,4,83,.07)' : 'rgba(49,59,136,.08)';
    c.setLineDash([7 / cam.z, 5 / cam.z]); c.lineWidth = 2 / cam.z; c.strokeStyle = '#980453';
    if (a.poly) {
      c.beginPath(); c.moveTo(a.poly[0], a.poly[1]);
      for (let i = 2; i + 1 < a.poly.length; i += 2) c.lineTo(a.poly[i], a.poly[i + 1]);
      c.closePath(); c.fill(); c.stroke();
    } else { c.fillRect(x0, y0, w, h); c.strokeRect(x0, y0, w, h); }
    c.restore();
  }
}

export function shapeHandles(s) {
  if (s.kind === 'text') {
    const [w, h] = textDims(s);
    const hd = { h: 'bw', x: s.x + w, y: s.y + (s.fill ? h : h / 2) };       // a fill-in box: its corner
    if (s.rot) [hd.x, hd.y] = rotP(hd.x, hd.y, s.x, s.y, s.rot);
    return [hd];
  }
  if (s.kind === 'circle') return [{ h: 'c', x: s.cx, y: s.cy }, { h: 'r', x: s.cx + s.r, y: s.cy }];
  if (s.kind === 'poly') { const out = []; for (let i = 0; i < s.pts.length; i += 2) out.push({ h: i / 2, x: s.pts[i], y: s.pts[i + 1] }); return out; }
  const g = 24 / cam.z;
  const hs = [{ h: 'o', x: s.ox, y: s.oy }, { h: 'x0', x: s.ox + (s.x0 || -g), y: s.oy }, { h: 'x1', x: s.ox + (s.x1 || g), y: s.oy },
    { h: 'y0', x: s.ox, y: s.oy + (s.y0 || -g) }, { h: 'y1', x: s.ox, y: s.oy + (s.y1 || g) }];
  if (s.rot) for (const hd of hs) [hd.x, hd.y] = rotP(hd.x, hd.y, s.ox, s.oy, s.rot);
  return hs;
}
// Points along a shape, to tell whether a loop drawn with the select tool goes round it.
export function shapeKeyPts(s) {
  if (s.kind === 'circle') { const q = []; for (let i = 0; i < 8; i++) q.push(s.cx + s.r * Math.cos(i * Math.PI / 4), s.cy + s.r * Math.sin(i * Math.PI / 4)); return q; }
  if (s.kind === 'poly') return s.pts;
  if (s.kind === 'text') return textCorners(s).flat();
  return shapeHandles(s).flatMap(hd => [hd.x, hd.y]);
}
export function shapeBox(s) {
  if (s.kind === 'text') {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of textCorners(s)) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
    return b;
  }
  if (s.kind === 'circle') return [s.cx - s.r, s.cy - s.r, s.cx + s.r, s.cy + s.r];
  if (s.kind === 'poly') { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (let i = 0; i < s.pts.length; i += 2) { b[0] = Math.min(b[0], s.pts[i]); b[1] = Math.min(b[1], s.pts[i + 1]); b[2] = Math.max(b[2], s.pts[i]); b[3] = Math.max(b[3], s.pts[i + 1]); } return b; }
  if (s.rot) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of [[s.x0, s.y0], [s.x1, s.y0], [s.x1, s.y1], [s.x0, s.y1]]) {
      const [px, py] = rotP(s.ox + x, s.oy + y, s.ox, s.oy, s.rot);
      b[0] = Math.min(b[0], px); b[1] = Math.min(b[1], py); b[2] = Math.max(b[2], px); b[3] = Math.max(b[3], py);
    }
    return b;
  }
  return [s.ox + s.x0, s.oy + s.y0, s.ox + s.x1, s.oy + s.y1];
}
export function shapeNear(s, x, y, pad) {
  if (s.kind === 'text') {
    if (s.rot) [x, y] = rotP(x, y, s.x, s.y, -s.rot);
    const [w, h] = textDims(s);
    return x >= s.x - pad && x <= s.x + w + pad && y >= s.y - pad && y <= s.y + h + pad;
  }
  const d = pad + s.w / 2;
  if (s.kind === 'circle') return Math.abs(Math.hypot(x - s.cx, y - s.cy) - s.r) <= d || Math.hypot(x - s.cx, y - s.cy) <= d;
  if (s.kind === 'poly') {
    const p = s.pts, n = p.length;
    for (let i = 0; i < n; i += 2) { const j = (i + 2) % n; if (segDist(x, y, p[i], p[i + 1], p[j], p[j + 1]) <= d) return true; }
    return false;
  }
  if (s.rot) [x, y] = rotP(x, y, s.ox, s.oy, -s.rot);
  return segDist(x, y, s.ox + s.x0, s.oy, s.ox + s.x1, s.oy) <= d + 4 / cam.z || segDist(x, y, s.ox, s.oy + s.y0, s.ox, s.oy + s.y1) <= d + 4 / cam.z;
}
const shapeInside = (s, x, y) => (s.kind === 'text' ? shapeNear(s, x, y, 0) : s.kind === 'circle' ? Math.hypot(x - s.cx, y - s.cy) < s.r : s.kind === 'poly' ? pointInPoly(x, y, s.pts) : false);
// Selected axes: their own handles (the ends of each axis, and the origin) come before the selection's, so an axis
// can be pulled in, even right away.
export function axesHandleGrab(x, y, pad) {
  if (!role.host || shared.shareSid || !shared.shSel || sel.ids.size || sel.shapes.size > 1) return null;
  const s = shapes.get(shared.shSel);
  if (!s || s.kind !== 'axes' || s.pg !== page.cur) return null;
  for (const hd of shapeHandles(s)) if (Math.hypot(x - hd.x, y - hd.y) <= pad * 1.2) return { kind: 'shape', id: s.id, h: hd.h, sx: x, sy: y, s0: shCopy(s), last: 0 };
  return null;
}
// With the select tool: a handle of the selected shape, the selected shape itself, or any shape's outline.
export function shapeGrab(x, y, pad) {
  if (!role.host || shared.shareSid) return null;
  const grab = (s, h) => ({ kind: 'shape', id: s.id, h, sx: x, sy: y, s0: shCopy(s), last: 0 });
  // Text boxes are windows: only the window tool moves them.
  const cur = shared.shSel && shapes.get(shared.shSel) && shapes.get(shared.shSel).kind !== 'text' ? shapes.get(shared.shSel) : null;
  if (cur && cur.pg === page.cur) for (const hd of shapeHandles(cur)) if (Math.hypot(x - hd.x, y - hd.y) <= pad * 1.2) return grab(cur, hd.h);
  if ((sel.ids.size || sel.shapes.size > 1) && inSel(x, y, pad / 3)) return null;
  if (cur && cur.pg === page.cur && (shapeNear(cur, x, y, pad) || shapeInside(cur, x, y))) return grab(cur, 'move');
  let hit = null;
  for (const s of shapes.values()) if (s.kind !== 'text' && s.pg === page.cur && onLayer(s) && shapeNear(s, x, y, pad)) hit = s;
  if (!hit) return null;
  clearSel();
  shared.shSel = hit.id;
  sel.shapes.add(hit.id);
  return grab(hit, 'move');
}
export function shapeDrag(a, x, y, free) {
  const s = shapes.get(a.id), o = a.s0;
  if (!s) return;
  const g = 0, sn = v => r2(v);
  const dx = x - a.sx, dy = y - a.sy;
  if (a.h === 'move') {
    const mx = sn(dx), my = sn(dy);
    if (s.kind === 'text') { s.x = r2(o.x + dx); s.y = r2(o.y + dy); }
    else if (s.kind === 'circle') { s.cx = r2(o.cx + mx); s.cy = r2(o.cy + my); }
    else if (s.kind === 'poly') s.pts = o.pts.map((v, i) => r2(v + (i % 2 ? my : mx)));
    else { s.ox = r2(o.ox + mx); s.oy = r2(o.oy + my); }
  } else if (s.kind === 'text') {
    if (a.h === 'bw' && o.fill) {
      const [lx, ly] = rotP(x, y, o.x, o.y, -(o.rot || 0));
      s.bw = r2(Math.max(16, lx - o.x)); s.bh = r2(Math.max(10, ly - o.y)); s.fs = r2(s.bh * FILL_K);
    } else if (a.h === 'bw') { const [lx] = rotP(x, y, o.x, o.y, -(o.rot || 0)); s.bw = r2(Math.max(o.fs * 2, lx - o.x)); }
  } else if (s.kind === 'circle') {
    if (a.h === 'c') { s.cx = sn(o.cx + dx); s.cy = sn(o.cy + dy); }
    else s.r = Math.max(g || 4, sn(Math.hypot(x - s.cx, y - s.cy)));
  } else if (s.kind === 'poly') {
    const i = a.h * 2;
    s.pts[i] = sn(o.pts[i] + dx); s.pts[i + 1] = sn(o.pts[i + 1] + dy);
  } else if (o.rot) {
    // Turned axes: the drag is worked out along the axes themselves (no grid to snap to).
    const [lx, ly] = rotP(x, y, o.ox, o.oy, -o.rot), [sx, sy] = rotP(a.sx, a.sy, o.ox, o.oy, -o.rot);
    const ldx = lx - sx, ldy = ly - sy, st = s.step;
    const px = lx - o.ox, py = ly - o.oy;            // the pointer, from the origin, along the axes
    if (a.h === 'o') {
      let nx, ny;
      [nx, s.x0, s.x1] = axMove(0, o.x0, o.x1, o.x0, o.x1, ldx, st, v => v);
      [ny, s.y0, s.y1] = axMove(0, o.y0, o.y1, o.y0, o.y1, ldy, st, v => v);
      [s.ox, s.oy] = rotP(o.ox + nx, o.oy + ny, o.ox, o.oy, o.rot).map(r2);
    } else if (a.h === 'x0') s.x0 = axEnd(px, st, true);
    else if (a.h === 'x1') s.x1 = axEnd(px, st);
    else if (a.h === 'y0') s.y0 = axEnd(py, st, true);
    else s.y1 = axEnd(py, st);
  } else {
    const st = s.step, e = { x0: o.ox + o.x0, x1: o.ox + o.x1, y0: o.oy + o.y0, y1: o.oy + o.y1 };
    if (a.h === 'o') {
      // Move the origin inside the axes; their ends stay put (so you can show just one quadrant).
      [s.ox, s.x0, s.x1] = axMove(o.ox, e.x0, e.x1, o.x0, o.x1, dx, st, sn);
      [s.oy, s.y0, s.y1] = axMove(o.oy, e.y0, e.y1, o.y0, o.y1, dy, st, sn);
    } else if (a.h === 'x0') s.x0 = axEnd(sn(x) - s.ox, st, true);       // in past half a step, that half goes
    else if (a.h === 'x1') s.x1 = axEnd(sn(x) - s.ox, st);
    else if (a.h === 'y0') s.y0 = axEnd(sn(y) - s.oy, st, true);
    else s.y1 = axEnd(sn(y) - s.oy, st);
  }
  // Not everything at once: the last half of the last axis stays.
  if (s.kind === 'axes' && !s.x0 && !s.x1 && !s.y0 && !s.y1) s[a.h] = a.h.endsWith('0') ? -s.step : s.step;
  shared.dirty = true;
  if (Date.now() - a.last > 40) { a.last = Date.now(); shNet.put(s); }
}
export function shapeDone(a) {
  const s = shapes.get(a.id);
  if (!s) return;
  shNet.put(s);
  if (JSON.stringify(s) !== JSON.stringify(a.s0)) pushUndo({ type: 'shapes', before: [{ id: s.id, sh: a.s0 }], after: [{ id: s.id, sh: shCopy(s) }] });
  save();
}
export const shNet = {
  put(s) { if (role.host) hostBroadcast({ t: 'shape', s }); },
  del(ids) { if (role.host) hostBroadcast({ t: 'shapedel', ids }); },
};
// Put shapes into the state the snapshots describe ({ id, sh }, sh = null for "not there").
export function shApply(list) {
  for (const { id, sh } of list) {
    if (!sh) { if (shapes.delete(id)) shNet.del([id]); if (shared.shSel === id) { shared.shSel = null; updateTextBar(); } continue; }
    const s = shCopy(sh);
    shapes.set(id, s);
    shNet.put(s);
  }
  save();
  shared.dirty = true;
}
export function addShape(o, st = me) {
  const s = cleanShape({ ...o, id: 'S' + randCode(8), pg: page.cur, ly: curLayer(), lv: shared.lvCur, color: st.color, w: SIZES.pen[st.size] });
  if (!s) return;
  shapes.set(s.id, s);
  shNet.put(s);
  pushUndo({ type: 'shapes', before: [{ id: s.id, sh: null }], after: [{ id: s.id, sh: shCopy(s) }] });
  save();
  // Ready to adjust: the select tool, with the new shape selected.
  setTool('select');
  clearSel();
  shared.shSel = s.id;
  shared.dirty = true;
}

// Making a shape: the toolbox picks the kind, then the board is drawn on.
export function startShape(kind) {
  if (!role.host || !SH_KINDS.includes(kind)) return;
  tgt().shape = kind;
  setTool('shape');
  toast(SH_HELP[kind], 6000);
}
// One more corner of the polygon being made (st: the mouse's tools or the pen's).
export function polyTap(pt, st) {
  if (shared.draft && shared.draft.st !== st) shared.draft = null;
  if (!shared.draft) shared.draft = { pts: [], st };
  const q = shared.draft.pts, n = q.length;
  // Back on the first corner (or the last one again, a double tap): the polygon is done.
  const near = (i, r) => Math.hypot(pt[0] - q[i], pt[1] - q[i + 1]) <= r;
  if (n >= 6 && (near(0, Math.max(10 / cam.z, 1)) || near(n - 2, 1))) { finishPoly(); return; }
  if (n && near(n - 2, 1)) return;
  q.push(pt[0], pt[1]);
  shared.draft.hover = pt;
  shared.dirty = true;
}
export function finishPoly() {
  const q = shared.draft && shared.draft.pts, st = (shared.draft && shared.draft.st) || me;
  shared.draft = null;
  if (!q || q.length < 6) { shared.dirty = true; return; }
  shared.fromPen = st === rmT;
  try { addShape({ kind: 'poly', pts: q }, st); } finally { shared.fromPen = false; }
}
// The shape a drag from a to b makes.
export function shapeFromDrag(kind, a, b, free) {
  const g = snapStep();
  if (kind === 'circle') {
    let r = Math.hypot(b[0] - a[0], b[1] - a[1]);
    r = r < 4 ? g * 3 : r2(r);
    return { kind, cx: a[0], cy: a[1], r };
  }
  let x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]);
  if (x1 - x0 < g * 2 && y1 - y0 < g * 2) { x0 = a[0] - g * 8; x1 = a[0] + g * 8; y0 = a[1] - g * 6; y1 = a[1] + g * 6; }
  const ox = r2((x0 + x1) / 2), oy = r2((y0 + y1) / 2);
  return { kind: 'axes', ox, oy, step: g, x0: Math.min(-g, r2(x0 - ox)), x1: Math.max(g, r2(x1 - ox)), y0: Math.min(-g, r2(y0 - oy)), y1: Math.max(g, r2(y1 - oy)) };
}
// What is being made, drawn faintly until it is done.
export function drawDraft(c) {
  const mks = [shared.act, rm.act].filter(a => a && a.kind === 'mkshape');
  if (!mks.length && !shared.draft) return;
  c.save();
  c.globalAlpha = 0.6;
  for (const mk of mks) {
    const st = mk.st || me;
    const s = cleanShape({ ...shapeFromDrag(st.shape, mk.a, mk.b, mk.free), color: st.color, w: SIZES.pen[st.size] });
    if (s) drawShape(c, s);
  }
  if (shared.draft && shared.draft.pts.length) {
    const q = shared.draft.pts, h = shared.draft.hover, st = shared.draft.st || me;
    c.strokeStyle = c.fillStyle = st.color;
    c.lineWidth = SIZES.pen[st.size];
    c.lineCap = c.lineJoin = 'round';
    c.beginPath(); c.moveTo(q[0], q[1]);
    for (let i = 2; i < q.length; i += 2) c.lineTo(q[i], q[i + 1]);
    if (h) c.lineTo(h[0], h[1]);
    c.stroke();
    c.globalAlpha = 1;
    for (let i = 0; i < q.length; i += 2) { c.beginPath(); c.arc(q[i], q[i + 1], 4 / cam.z, 0, Math.PI * 2); c.fill(); }
    if (q.length >= 6) {
      c.strokeStyle = '#2a9d55'; c.lineWidth = 2 / cam.z;
      c.beginPath(); c.arc(q[0], q[1], 10 / cam.z, 0, Math.PI * 2); c.stroke();
    }
  }
  c.restore();
}
// The selected shape's handles.
export function drawShapeSel(c) {
  const s = shared.shSel && shapes.get(shared.shSel);
  if (!s || s.pg !== page.cur) return null;
  c.save();
  const b = shapeBox(s), pad = 8 / cam.z;
  c.setLineDash([]);
  const hs = 6 / cam.z;
  for (const hd of shapeHandles(s)) {
    c.fillStyle = hd.h === 'move' ? '#313b88' : '#fff'; c.strokeStyle = '#313b88'; c.lineWidth = 2 / cam.z;
    c.beginPath(); c.arc(hd.x, hd.y, hs, 0, Math.PI * 2); c.fill(); c.stroke();
  }
  c.restore();
  return [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
}

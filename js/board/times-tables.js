// Times-table cards (0 to 12)
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './fill-boxes.js?v=50';
import { shared } from './shared.js?v=50';
import { PAGE_W } from './settings.js?v=50';
import { $, $$, clamp, el, now, num, r2, store } from './helpers.js?v=50';
import { cam, page, role } from './board-state.js?v=50';
import { closePops } from './toolbar.js?v=50';
import { toast } from './pages.js?v=50';
import { hostBroadcast } from './connection.js?v=50';
import { boxList } from './students.js?v=50';

// ---------- times-table cards (0 to 12) ----------
// The teacher picks facts on a 13 × 13 table, colored by how the student did in the classroom's last few sessions.
// Start shuffles them into a stack; the top card shows to everyone. The teacher flips it, then marks it: Correct
// sends it to the back of the stack, Wrong puts it one card back (it comes again after the next). End stops.
export let tt = null;                                   // { stack: [[a, b], …], flip, right, wrong, at: {pg, x, y, w, h} } (the teacher's)
let ttSel = new Set(store.get('rtn-class-tt-sel', []).filter(k => /^\d+x\d+$/.test(k)));
// The card showing, as both screens draw it on the board: { pg, x, y, w, h, a, b, flip, ft } (ft: when it last flipped).
export let ttCard = null;
export const ttWire = () => (tt && tt.stack.length ? { ...tt.at, a: tt.stack[0][0], b: tt.stack[0][1], flip: tt.flip } : null);
export function ttShow(s) {
  const was = ttCard;
  ttCard = s ? { ...s, ft: was && was.a === s.a && was.b === s.b && !was.flip !== !s.flip ? now() : 0 } : null;
  if (role.host && tt) $('#tt-count').textContent = `${tt.stack.length} card${tt.stack.length === 1 ? '' : 's'} · ${tt.right} right · ${tt.wrong} wrong`;
  shared.dirty = true;
}
function ttSend() { const s = ttWire(); ttShow(s); hostBroadcast({ t: 'tt', s }); }
export const ttIn = (x, y) => !!ttCard && ttCard.pg === page.cur && x >= ttCard.x && x <= ttCard.x + ttCard.w && y >= ttCard.y && y <= ttCard.y + ttCard.h;
export const TT_R = 340 / 190;                          // a card's width over its height
// The teacher's size handle, on the card's bottom-right corner.
export const ttGrip = (x, y) => !!ttCard && ttCard.pg === page.cur && Math.hypot(x - ttCard.x - ttCard.w, y - ttCard.y - ttCard.h) <= 12 / cam.z;
// Drawn on the board like anything else on the page: it pans and zooms with it. Flipping turns it over (0.4 s).
export function drawTT(c) {
  const k = ttCard;
  if (!k || k.pg !== page.cur) return;
  const z = c.getTransform().a || 1, p = k.ft ? Math.min(1, (now() - k.ft) / 400) : 1;
  if (p < 1) shared.dirty = true;
  const back = p < 0.5 ? !k.flip : k.flip, sx = Math.max(0.02, Math.abs(Math.cos(p * Math.PI)));
  c.save();
  c.translate(k.x + k.w / 2, k.y + k.h / 2);
  c.scale(sx, 1);
  const r = k.h * 0.1;
  c.beginPath(); c.roundRect(-k.w / 2, -k.h / 2, k.w, k.h, r);
  c.shadowColor = 'rgba(29,27,46,.3)'; c.shadowBlur = 16 * (z > 0.2 ? shared.dpr : 0.3); c.shadowOffsetY = 5 * (z > 0.2 ? shared.dpr : 0.3);
  c.fillStyle = back ? '#f3f7ff' : '#fff';
  c.fill();
  c.shadowColor = 'transparent';
  c.lineWidth = 2 / z * shared.dpr; c.strokeStyle = '#d9dbea'; c.stroke();
  const txt = back ? `${k.a} × ${k.b} = ${k.a * k.b}` : `${k.a} × ${k.b}`;
  let fs = k.h * (back ? 0.24 : 0.28);
  c.font = `700 ${fs}px system-ui, sans-serif`;
  const tw = c.measureText(txt).width;
  if (tw > k.w * 0.86) { fs *= k.w * 0.86 / tw; c.font = `700 ${fs}px system-ui, sans-serif`; }
  c.fillStyle = '#1d1b2e'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(txt, 0, fs * 0.04);
  c.restore();
  if (role.host && tt && c === shared.ctx && p >= 1) {
    // Drag this corner to make the card bigger or smaller.
    c.beginPath(); c.arc(k.x + k.w, k.y + k.h, 6 / z * shared.dpr, 0, Math.PI * 2);
    c.fillStyle = '#fff'; c.fill();
    c.lineWidth = 2 / z * shared.dpr; c.strokeStyle = '#313b88'; c.stroke();
  }
}
// The teacher's buttons, under the card on the board (they go where it goes).
export function placeTTCtl() {
  const bar = $('#tt-ctl');
  if (!bar) return;
  const k = ttCard, on = !!(k && tt && k.pg === page.cur);
  bar.hidden = !on;
  if (!on) return;
  bar.style.left = Math.round((k.x + k.w / 2 - cam.x) * cam.z + shared.cvL - bar.offsetWidth / 2) + 'px';
  bar.style.top = Math.round((k.y + k.h - cam.y) * cam.z + shared.cvT + 10) + 'px';
}
function ttDraw() {
  const stats = shared.hostOpts && shared.hostOpts.facts ? shared.hostOpts.facts.stats() : {}, grid = $('#tt-grid');
  const days = shared.hostOpts && shared.hostOpts.facts ? shared.hostOpts.facts.days() : 0;
  $('#tt-heat').textContent = shared.hostOpts && shared.hostOpts.facts ? `Colors show how your student did in the last ${days} session${days === 1 ? '' : 's'}.` : '';
  $('#tt-key').hidden = !(shared.hostOpts && shared.hostOpts.facts);
  const cells = [el('span', { class: 'tt-x' }, '×')];
  const head = (txt, keys, label) => {
    const b = el('button', { type: 'button', class: 'tt-hd', title: label }, String(txt));
    b.addEventListener('click', () => { const all = keys.every(k => ttSel.has(k)); for (const k of keys) if (all) ttSel.delete(k); else ttSel.add(k); ttDraw(); });
    return b;
  };
  const R13 = [...Array(13).keys()];
  for (const b of R13) cells.push(head(b, R13.map(a => `${a}x${b}`), `Every fact × ${b}`));
  for (const a of R13) {
    cells.push(head(a, R13.map(b => `${a}x${b}`), `Every fact ${a} ×`));
    for (const b of R13) {
      const k = `${a}x${b}`, st = stats[k], n = st ? st[0] + st[1] : 0, p = n ? st[0] / n : -1;
      const lvl = n ? (p >= 0.8 ? 3 : p >= 0.5 ? 2 : 1) : 0;
      const c = el('button', { type: 'button', class: `tt-c tt-k${lvl}`, 'aria-pressed': String(ttSel.has(k)), 'data-k': k, 'data-a': String(a), 'data-b': String(b),
        title: `${a} × ${b} = ${a * b}${n ? ` · ${st[0]} of ${n} right` : ''}` }, String(a * b));
      cells.push(c);
    }
  }
  grid.replaceChildren(...cells);
  ttPickHide();
  ttCount();
}
// Dragging across the table marks a block of squares; letting go asks whether to include them or leave them out.
// A click without a drag turns one square on or off.
let ttDrag = null, ttPick = null;
const ttRect = (s, e) => {
  const out = [];
  for (let a = Math.min(s.a, e.a); a <= Math.max(s.a, e.a); a++) for (let b = Math.min(s.b, e.b); b <= Math.max(s.b, e.b); b++) out.push(`${a}x${b}`);
  return out;
};
const ttMark = keys => { const on = new Set(keys); for (const c of $$('#tt-grid .tt-c')) c.classList.toggle('tt-drag', on.has(c.dataset.k)); };
function ttPickHide() { ttPick = null; const p = $('#tt-pick'); if (p) p.hidden = true; ttMark([]); }
function ttSet(keys, on) {
  for (const k of keys) if (on) ttSel.add(k); else ttSel.delete(k);
  for (const c of $$('#tt-grid .tt-c')) c.setAttribute('aria-pressed', String(ttSel.has(c.dataset.k)));
  ttCount();
}
function ttPickShow(keys, x, y) {
  ttPick = keys;
  const d = $('#tt-dlg'), bar = $('#tt-pick'), r = d.getBoundingClientRect(), all = keys.every(k => ttSel.has(k)), none = !keys.some(k => ttSel.has(k));
  $('#tt-pick-n').textContent = `${keys.length} facts`;
  $('#tt-in').disabled = all; $('#tt-out').disabled = none;
  bar.hidden = false;
  const bw = bar.offsetWidth, bh = bar.offsetHeight, top = y - r.top + 16;
  bar.style.left = clamp(x - r.left - bw / 2, 8, r.width - bw - 8) + 'px';
  bar.style.top = d.scrollTop + (top + bh > r.height - 8 ? y - r.top - bh - 16 : top) + 'px';
  (all ? $('#tt-out') : $('#tt-in')).focus();
}
function ttCount() {
  store.set('rtn-class-tt-sel', [...ttSel]);
  $('#tt-n').textContent = ttSel.size ? `${ttSel.size} card${ttSel.size === 1 ? '' : 's'}` : 'None picked';
  $('#tt-go').disabled = !ttSel.size;
}
export function wireTT() {
  const d = $('#tt-dlg');
  if (!d || d.dataset.wired) return;
  d.dataset.wired = '1';
  $('#tt-add').addEventListener('click', () => { closePops(); ttDraw(); d.showModal(); });
  $('#tt-close').addEventListener('click', () => d.close());
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  d.addEventListener('keydown', e => e.stopPropagation());
  const grid = $('#tt-grid'), at = e => { const c = document.elementFromPoint(e.clientX, e.clientY); return c && c.closest ? c.closest('#tt-grid .tt-c') : null; };
  grid.addEventListener('pointerdown', e => {
    const c = e.target.closest('.tt-c');
    if (!c || e.button !== 0) return;
    e.preventDefault();
    ttPickHide();
    const s = { a: +c.dataset.a, b: +c.dataset.b };
    ttDrag = { s, e: s, id: e.pointerId };
    try { grid.setPointerCapture(e.pointerId); } catch { /* fine: the drag still follows the pointer over the grid */ }
    ttMark([c.dataset.k]);
  });
  grid.addEventListener('pointermove', e => {
    if (!ttDrag || e.pointerId !== ttDrag.id) return;
    const c = at(e);
    if (!c || (+c.dataset.a === ttDrag.e.a && +c.dataset.b === ttDrag.e.b)) return;
    ttDrag.e = { a: +c.dataset.a, b: +c.dataset.b };
    ttMark(ttRect(ttDrag.s, ttDrag.e));
  });
  const up = e => {
    if (!ttDrag || e.pointerId !== ttDrag.id) return;
    const keys = ttRect(ttDrag.s, ttDrag.e);
    ttDrag = null;
    if (e.type === 'pointercancel') { ttMark([]); return; }
    if (keys.length === 1) { ttMark([]); ttSet(keys, !ttSel.has(keys[0])); return; }
    ttPickShow(keys, e.clientX, e.clientY);
  };
  grid.addEventListener('pointerup', up);
  grid.addEventListener('pointercancel', up);
  // From the keyboard (Enter or Space on a square): one square on or off.
  grid.addEventListener('click', e => { const c = e.target.closest('.tt-c'); if (c && e.detail === 0) ttSet([c.dataset.k], !ttSel.has(c.dataset.k)); });
  $('#tt-in').addEventListener('click', () => { if (ttPick) ttSet(ttPick, true); ttPickHide(); });
  $('#tt-out').addEventListener('click', () => { if (ttPick) ttSet(ttPick, false); ttPickHide(); });
  // Escape, or a click anywhere else, lets the marked squares go without changing them.
  d.addEventListener('cancel', e => { if (ttPick) { e.preventDefault(); ttPickHide(); } });
  d.addEventListener('pointerdown', e => { if (ttPick && !e.target.closest('#tt-pick, #tt-grid')) ttPickHide(); });
  $('#tt-none').addEventListener('click', () => { ttSel.clear(); ttDraw(); });
  $('#tt-all').addEventListener('click', () => { for (let a = 0; a <= 12; a++) for (let b = 0; b <= 12; b++) ttSel.add(`${a}x${b}`); ttDraw(); });
  $('#tt-go').addEventListener('click', () => {
    const stack = [...ttSel].map(k => k.split('x').map(Number));
    for (let i = stack.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [stack[i], stack[j]] = [stack[j], stack[i]]; }
    if (!stack.length) return;
    // On the page, in the middle of what the student sees (or, with no student here, of what the teacher sees).
    const sv = boxList().map(st => st.view)[0];
    const vx = sv ? sv.x : cam.x, vy = sv ? sv.y : cam.y, vw = sv ? sv.w : shared.W / cam.z, vh = sv ? sv.h : shared.H / cam.z;
    const sw = num(store.get('rtn-class-tt-w', 0));          // the size the teacher last made it (as at 100% zoom)
    const w = r2(Math.min(PAGE_W, sw > 0 ? sw : 544)), h = r2(w / TT_R);
    const at = ttCard && ttCard.pg === page.cur ? { pg: ttCard.pg, x: ttCard.x, y: ttCard.y, w: ttCard.w, h: ttCard.h }
      : { pg: page.cur, x: r2(vx + vw / 2 - w / 2), y: r2(vy + vh / 2 - h / 2), w, h };
    tt = { stack, flip: false, right: 0, wrong: 0, at };
    d.close();
    ttSend();
  });
  $('#tt-turn').addEventListener('click', () => { if (!tt) return; tt.flip = !tt.flip; ttSend(); });
  const mark = ok => {
    if (!tt || !tt.stack.length) return;
    const [a, b] = tt.stack.shift();
    if (ok) { tt.right++; tt.stack.push([a, b]); } else { tt.wrong++; tt.stack.splice(Math.min(1, tt.stack.length), 0, [a, b]); }
    tt.flip = false;
    if (shared.hostOpts && shared.hostOpts.facts) shared.hostOpts.facts.record(a, b, ok);
    ttSend();
  };
  $('#tt-ok').addEventListener('click', () => mark(true));
  $('#tt-miss').addEventListener('click', () => mark(false));
  $('#tt-end').addEventListener('click', () => {
    if (!tt) return;
    const r = tt.right, w = tt.wrong;
    tt = null;
    ttSend();
    if (r + w) toast(`Times-table cards: ${r} right, ${w} wrong.`, 3500);
  });
}

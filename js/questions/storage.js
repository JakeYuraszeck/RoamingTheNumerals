// Saved questions, made safe
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import './text.js?v=50';
import { ALIGN, clamp, fin, SHEET_W, uid, WG } from './core.js?v=50';
import { readChance } from './trees.js?v=50';
import { NAME, SETS } from './variables.js?v=50';

// ---------- saved questions, made safe ----------
export function cleanRuns(r) {
  const out = [];
  for (const x of Array.isArray(r) ? r : []) {
    if (typeof x === 'string') { if (x) out.push(x.slice(0, 4000)); } else if (x && typeof x.m === 'string' && x.m.trim()) out.push(typeof x.id === 'string' && /^[a-z0-9]{1,16}$/.test(x.id) ? { m: x.m.slice(0, 8000), id: x.id } : { m: x.m.slice(0, 8000) });
  }
  return out;
}
export const fdName = t => (typeof t === 'string' ? t.replace(/\s+/g, ' ').trim().slice(0, 40) : '');
function cleanVar(v) {
  const fd = fdName(v.fd) ? { fd: fdName(v.fd) } : {};
  if (typeof v.f === 'string') return { n: v.n, f: v.f.slice(0, 2000), ...fd };
  const set = SETS[v.set] ? v.set : 'Z';
  let iv = typeof v.iv === 'string' ? v.iv.slice(0, 160) : '';
  if (!iv) {                                   // saved before interval notation: from, to, never 0
    let lo = fin(v.lo, -10), hi = fin(v.hi, 10);
    if (lo > hi) [lo, hi] = [hi, lo];
    iv = !v.nz || lo > 0 || hi < 0 ? `[${lo}, ${hi}]` : lo === 0 ? `(0, ${hi}]` : hi === 0 ? `[${lo}, 0)` : `[${lo}, 0) ∪ (0, ${hi}]`;
  }
  return { n: v.n, set, iv, ...fd };
}
// A page's text boxes and graphs.
function cleanItems(list) {
  const items = [];
  for (const it of Array.isArray(list) ? list : []) {
    if (!it || typeof it !== 'object') continue;
    const base = { id: typeof it.id === 'string' && /^[a-z0-9]{1,16}$/.test(it.id) ? it.id : uid(), x: clamp(fin(it.x, 20), 0, SHEET_W - 40), y: clamp(fin(it.y, 20), 0, 4000) };
    if (it.k === 't') items.push({ ...base, k: 't', w: clamp(fin(it.w, 320), 60, SHEET_W), fs: clamp(fin(it.fs, 22), 10, 72), ...(ALIGN[it.al] ? { al: it.al } : {}), runs: cleanRuns(it.runs) });
    else if (it.k === 'g' && WG) {
      const wg = WG.clean(it.wg);
      if (wg && wg.type === 'graph' && !wg.st.calc) {
        wg.st.loc = 'panel';
        // Lines that follow math in a text box: line id -> the math's id.
        const links = {};
        if (it.links && typeof it.links === 'object') for (const [l, r] of Object.entries(it.links)) if (wg.st.ex.some(e => e.id === l && !e.fd) && typeof r === 'string' && /^[a-z0-9]{1,16}$/.test(r)) links[l] = r;
        items.push({ ...base, k: 'g', w: clamp(fin(it.w, 360), 220, SHEET_W), h: clamp(fin(it.h, 260), 160, 1400), still: it.still ? 1 : 0, wg, ...(Object.keys(links).length ? { links } : {}) });
      }
    }
  }
  return items;
}
const cleanPage = (p, hd) => ({ h: clamp(fin(p && p.h, hd), 120, 2000), items: cleanItems(p && p.items) });
const okId = id => typeof id === 'string' && /^[a-z0-9]{1,16}$/.test(id);
// The set answers: { id, l (the words before it: 'x ='), m (the math it equals), list (1: a list, in any order),
// tol (close enough: within this) }.
function cleanKeys(list) {
  const out = [];
  for (const k of Array.isArray(list) ? list : []) {
    if (!k || typeof k !== 'object' || out.length >= 20) continue;
    const tol = fin(k.tol, 0);
    out.push({ id: okId(k.id) && !out.some(x => x.id === k.id) ? k.id : uid(), l: typeof k.l === 'string' ? k.l.replace(/\s+/g, ' ').slice(0, 60) : '', m: typeof k.m === 'string' ? k.m.slice(0, 2000) : '',
      ...(k.list ? { list: 1 } : {}), ...(tol > 0 ? { tol } : {}) });
  }
  return out;
}
// A version's own things: its question page, its answer page, its set answers.
function cleanLeaf(src, out) {
  Object.assign(out, cleanPage(src, 360));
  if (src.ans && typeof src.ans === 'object') out.ans = cleanPage(src.ans, 240);
  const keys = cleanKeys(src.keys);
  if (keys.length) out.keys = keys;
  return out;
}
// The tree of whole versions: each branch { id, d (its note), p (its chance, as set) } and then its versions under
// it (b), or it is a version (cleanLeaf).
function cleanTree(bs, ids, depth) {
  const out = [];
  for (const b of Array.isArray(bs) ? bs : []) {
    if (!b || typeof b !== 'object' || out.length >= 30) continue;
    const x = { id: okId(b.id) && !ids.has(b.id) ? b.id : uid() };
    ids.add(x.id);
    const d = typeof b.d === 'string' ? b.d.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    if (d) x.d = d;
    if (typeof b.p === 'string' && readChance(b.p)) x.p = b.p.trim().slice(0, 12);
    const kids = depth < 6 && Array.isArray(b.b) && b.b.length ? cleanTree(b.b, ids, depth + 1) : [];
    if (kids.length) x.b = kids; else cleanLeaf(b, x);
    out.push(x);
  }
  return out;
}
export function cleanQ(q) {
  if (!q || typeof q !== 'object') return null;
  const now = Date.now();
  const out = { id: /^[a-z0-9]{4,16}$/.test(q.id) ? q.id : uid(), name: String(q.name || 'Question').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Question',
    created: fin(q.created, now), updated: fin(q.updated, now), vars: [] };
  const tags = [];
  for (const t of Array.isArray(q.tags) ? q.tags : []) {
    const v = typeof t === 'string' ? t.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
    if (v && !tags.some(x => x.toLowerCase() === v.toLowerCase()) && tags.length < 30) tags.push(v);
  }
  if (tags.length) out.tags = tags;
  const seen = new Set();
  for (const v of Array.isArray(q.vars) ? q.vars : []) if (v && NAME.test(v.n) && !seen.has(v.n)) { seen.add(v.n); out.vars.push(cleanVar(v)); }
  const fds = [];
  for (const f of [...(Array.isArray(q.vfd) ? q.vfd : []), ...out.vars.map(v => ({ n: v.fd }))]) {
    const n = f && fdName(f.n);
    if (n && !fds.some(x => x.n === n) && fds.length < 40) fds.push(f.shut ? { n, shut: 1 } : { n });
  }
  if (fds.length) out.vfd = fds;
  // A tree of whole versions, or just the one (one branch alone is no tree: it is the question).
  let vt = Array.isArray(q.vt) ? cleanTree(q.vt, new Set(), 0) : [];
  while (vt.length === 1 && vt[0].b) vt = vt[0].b;
  if (vt.length > 1) out.vt = vt; else cleanLeaf(vt.length ? vt[0] : q, out);
  return out;
}

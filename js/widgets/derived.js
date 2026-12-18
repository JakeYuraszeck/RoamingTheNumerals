// What's worked out from the state (kept per widget, never sent)
// Part of the widgets (js/widgets): its modules run one after another, in a fixed order (see main.js).

import { texts } from './state.js?v=50';
import { M } from './core.js?v=50';

// ---------- what's worked out from the state (kept per widget, never sent) ----------
const rts = new Map();
export function rt(im) {
  let r = rts.get(im.id);
  if (!r) rts.set(im.id, r = { scroll: 0, lbx: [], dots: [], focus: null, hot: null });
  if (!im.wg || im.wg.type !== 'graph') return r;
  const st = im.wg.st, key = JSON.stringify([texts(st), st.deg]);
  if (r.key !== key) {
    r.key = key;
    r.an = M.analyze(texts(st), { deg: st.deg });
    r.cc = new Map();
    r.labs = new Map();
    r.pk = null;
  }
  return r;
}
export function forget(id) { rts.delete(id); }
// Is the graph's own window of equations on the board? (js/board answers; without it, the list is in the panel.)
export const hooks = { apart: () => false };
export const locOf = im => (im.wg.st.calc ? 'dock' : im.wg.st.loc === 'apart' && !hooks.apart(im.id) ? 'panel' : im.wg.st.loc);
// o: { host (the teacher), stu (a student who may change things now) }. Who can change the list here, and whether
// locked folders hold (they hold for the student).
export const canOf = (im, o) => !!o.host || (!!o.stu && !im.wg.st.lock);

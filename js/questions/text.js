// A text box's words and math
// Part of the question maker (js/questions): its modules run one after another, in a fixed order (see main.js).

import './math-box.js?v=51';
import { el } from './core.js?v=51';

// ---------- a text box's words and math ----------
export function putRuns(div, runs, mk) {
  div.replaceChildren();
  for (const r of runs) {
    if (typeof r === 'string') r.split('\n').forEach((part, i) => { if (i) div.append(el('br')); if (part) div.append(document.createTextNode(part)); });
    else div.append(mk(r));
  }
  const last = runs[runs.length - 1];
  if (typeof last === 'string' && last.endsWith('\n')) div.append(el('br'));
  else if (last && typeof last === 'object') div.append(document.createTextNode('​'));
}
export function readRuns(div) {
  const out = [];
  const push = s => { if (!s) return; if (typeof out[out.length - 1] === 'string') out[out.length - 1] += s; else out.push(s); };
  const walk = node => {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3) push(ch.data.replace(/​/g, ''));
      else if (ch._mf) { const t = (ch._mf.ed ? ch._mf.ed.text() : ch._mf.text).trim(); if (t) out.push(ch._rid ? { m: t, id: ch._rid } : { m: t }); }
      else if (ch.nodeName === 'BR') push('\n');
      else if (ch.nodeType === 1) { if ((ch.nodeName === 'DIV' || ch.nodeName === 'P') && out.length) push('\n'); walk(ch); }
    }
  };
  walk(div);
  if (div.lastChild && div.lastChild.nodeName === 'BR' && typeof out[out.length - 1] === 'string') {
    const s = out[out.length - 1].replace(/\n$/, '');
    if (s) out[out.length - 1] = s; else out.pop();
  }
  return out;
}
// $…$ written out in the words (pasted, or typed before a math box could start) becomes a math box.
export function splitDollars(runs) {
  const out = [];
  const push = s => { if (!s) return; if (typeof out[out.length - 1] === 'string') out[out.length - 1] += s; else out.push(s); };
  for (const r of runs) {
    if (typeof r !== 'string') { out.push(r); continue; }
    r.split(/\$([^$\n]+)\$/).forEach((p, i) => { if (i % 2) { if (p.trim()) out.push({ m: p.trim() }); } else push(p); });
  }
  return out;
}
export const hasDollars = runs => runs.some(r => typeof r === 'string' && /\$[^$\n]+\$/.test(r));
// The cursor just before or after a node in a text box.
export function caretBy(div, node, after) {
  if (after && !node.nextSibling) div.append(document.createTextNode('​'));
  div.focus({ preventScroll: true });
  const r = document.createRange();
  if (after) r.setStartAfter(node); else r.setStartBefore(node);
  r.collapse(true);
  const s = getSelection();
  s.removeAllRanges(); s.addRange(r);
}

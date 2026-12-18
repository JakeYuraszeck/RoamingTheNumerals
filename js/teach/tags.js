// Tags, and managing them on Home
// Part of the teacher's pages (js/teach): its modules run one after another, in a fixed order (see main.js).

import './file-question.js?v=50';
import { shared } from './shared.js?v=50';
import { classrooms, MAIN, saveClass, saveSoon } from './classrooms.js?v=50';
import { traitAtKey, TRAITS } from './traits.js?v=50';
import { saveSkills, skillSets, skillsOf, usedTags } from './skill-checks.js?v=50';
import { classLib, classLibs, R } from './libraries.js?v=50';
import { tagFolders } from './tags-page.js?v=50';

// ---------- tags ----------
// Short labels for what something practices (js/data/tags.js has the list, by area). Typing a new one makes your own tag.
// The same tags go on resources, classroom files, skill checks, and a classroom's strengths, growths and weaknesses.
export const TAG_GROUPS = Array.isArray(window.RTN_TAGS) ? window.RTN_TAGS : [];
export const tagKey = t => String(t).replace(/\s+/g, ' ').trim().toLowerCase();
export const cleanTag = t => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 40);
export const tagsOf = it => (Array.isArray(it.tags) ? it.tags : []);
export const hasTag = (it, t) => tagsOf(it).some(x => tagKey(x) === tagKey(t));
// Every tag there is: your own (added to the bank, or used somewhere) first, then the built-in list's.
export function allTags() {
  const seen = new Set(MAIN.tags.hide), list = [], mine = [];
  for (const g of TAG_GROUPS) for (const t of g.tags || []) {
    const k = tagKey(t);
    if (!seen.has(k)) { seen.add(k); list.push({ tag: t, group: g.group }); }
  }
  const used = MAIN.tags.add.concat([...R.items, ...[...classLibs.values()].flatMap(L => L.items)].flatMap(tagsOf), usedTags());
  for (const t of used) {
    const k = tagKey(t);
    if (!seen.has(k)) { seen.add(k); mine.push({ tag: t, group: 'Your tags' }); }
  }
  mine.sort((a, b) => a.tag.localeCompare(b.tag));
  // Tags moved into another folder (Tags page) are listed there.
  const order = tagFolders(), where = MAIN.tags.where || {};
  const out = mine.concat(list).map(e => { const w = where[tagKey(e.tag)]; return w && order.includes(w) ? { ...e, group: w } : e; });
  return out.map((e, i) => [order.indexOf(e.group), i, e]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map(x => x[2]);
}
const builtIn = k => TAG_GROUPS.some(g => (g.tags || []).some(t => tagKey(t) === k));
// A tag never seen before goes straight into the bank, so it's offered everywhere from then on.
export function bankTag(t) {
  t = cleanTag(t);
  const k = tagKey(t);
  if (!t) return;
  let changed = false;
  if (MAIN.tags.hide.includes(k)) { MAIN.tags.hide = MAIN.tags.hide.filter(v => v !== k); changed = true; }
  if (!builtIn(k) && !MAIN.tags.add.some(v => tagKey(v) === k)) { MAIN.tags.add.push(t); changed = true; }
  if (changed) { saveSoon(MAIN); shared.suggestN = -1; }
}
// How often each tag is used in one classroom: its skill checks and their steps, its files, and its
// strengths, growths and weaknesses. tagKey -> count.
export function classTagCounts(c) {
  const n = new Map(), add = list => { for (const t of list || []) { const k = tagKey(t); n.set(k, (n.get(k) || 0) + 1); } };
  const S = c && skillSets.get(c.code);
  if (S) for (const k of S.checks) { add(k.tags); for (const st of k.steps) add(st.tags); }
  const L = c && classLibs.get(c.code);
  if (L) for (const it of L.items) add(tagsOf(it));
  if (c && c.traits) for (const [k] of TRAITS) add(c.traits[k]);
  return n;
}

// ---------- managing tags (Home) ----------
// Every classroom's files and skill checks, loaded so a tag can be counted, renamed or taken off everywhere.
export async function loadTagHolders() {
  for (const c of classrooms.values()) { try { await classLib(c); await skillsOf(c); } catch { /* a classroom folder that can't be read */ } }
}
export function tagUses() {
  const n = new Map(), add = list => { for (const t of list || []) { const k = tagKey(t); n.set(k, (n.get(k) || 0) + 1); } };
  for (const it of R.items) add(tagsOf(it));
  for (const L of classLibs.values()) for (const it of L.items) add(tagsOf(it));
  for (const S of skillSets.values()) for (const k of S.checks) { add(k.tags); for (const st of k.steps) add(st.tags); }
  for (const c of classrooms.values()) if (c.traits) for (const [k] of TRAITS) add(c.traits[k]);
  return n;
}
// Change one tag to another everywhere (to: null takes it off). Tags that end up twice on something are kept once.
export async function retagAll(from, to) {
  const fk = tagKey(from);
  const fix = arr => {
    if (!Array.isArray(arr) || !arr.some(t => tagKey(t) === fk)) return null;
    const out = [];
    for (const t of arr) { const v = tagKey(t) === fk ? to : t; if (v && !out.some(o => tagKey(o) === tagKey(v))) out.push(v); }
    return out;
  };
  const items = async (L, save) => {
    let ch = false;
    for (const it of L.items) { const nt = fix(it.tags); if (nt) { if (nt.length) it.tags = nt; else delete it.tags; ch = true; } }
    if (ch) await save();
  };
  await items(R, () => R.save());
  for (const L of classLibs.values()) await items(L, () => L.save());
  for (const [code, S] of skillSets) {
    let ch = false;
    for (const k of S.checks) {
      const nt = fix(k.tags); if (nt) { k.tags = nt; ch = true; }
      for (const st of k.steps) { const ns = fix(st.tags); if (ns) { st.tags = ns; ch = true; } }
    }
    if (ch && classrooms.has(code)) await saveSkills(classrooms.get(code));
  }
  for (const c of classrooms.values()) {
    let ch = false;
    if (c.traits) for (const [k] of TRAITS) {
      const nt = fix(c.traits[k]); if (nt) { c.traits[k] = nt; ch = true; }
      // The day it went in goes with the new name.
      const at = c.traitAt && c.traitAt[traitAtKey(k, fk)];
      if (at) { delete c.traitAt[traitAtKey(k, fk)]; if (to && !c.traitAt[traitAtKey(k, to)]) c.traitAt[traitAtKey(k, to)] = at; ch = true; }
    }
    // A skill-check tag you moved stays moved under its new name.
    if (c.traitMove && c.traitMove[fk]) {
      const row = c.traitMove[fk];
      delete c.traitMove[fk];
      if (to && !c.traitMove[tagKey(to)]) c.traitMove[tagKey(to)] = row;
      ch = true;
    }
    if (ch) await saveClass(c, false);
  }
  // The bank: the old name goes, the new one stays (in the same folder).
  const was = MAIN.tags.where[fk];
  delete MAIN.tags.where[fk];
  if (to && was && !MAIN.tags.where[tagKey(to)]) MAIN.tags.where[tagKey(to)] = was;
  MAIN.tags.add = MAIN.tags.add.filter(v => tagKey(v) !== fk);
  if (builtIn(fk) && !MAIN.tags.hide.includes(fk)) MAIN.tags.hide.push(fk);
  if (to) bankTag(to);
  await saveClass(MAIN);
  shared.suggestN = -1;
}

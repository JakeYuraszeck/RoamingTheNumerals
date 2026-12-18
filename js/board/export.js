// Saving the board as a picture or a PDF
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './toolbar.js?v=50';
import { shared } from './shared.js?v=50';
import { PAGE_H, PAGE_W } from './settings.js?v=50';
import { el } from './helpers.js?v=50';
import { lyOf, page, paperOf, shown, strokes } from './board-state.js?v=50';
import { anchorImg, listKeys, placed, srcKey } from './strokes.js?v=50';
import { clipSheet, drawBoard, drawPaper, drawStrokes, hlTint, paperGroups } from './layers.js?v=50';
import { contentRect, images, imgEl } from './pictures.js?v=50';
import { axesParts, shapes } from './shapes.js?v=50';
import { textLines } from './text.js?v=50';
import { FILL_PAD, fillFs } from './fill-boxes.js?v=50';
import { cards, cdDesc, lvOf } from './cards.js?v=50';
import { shapeBox } from './skill-check.js?v=50';
import { drawWidget, imReach, isGraph } from './widgets.js?v=50';
import { liveEl } from './shared-tab.js?v=50';
import { toast } from './pages.js?v=50';

export function exportPNG() {
  placed();
  const list = [...strokes.values()].filter(shown), pics = [...images.values()].filter(im => im.pg === page.cur), shs = [...shapes.values()].filter(sh => sh.pg === page.cur);
  if (!list.length && !pics.length && !shs.length) { toast('This page is empty, so there is nothing to save yet.'); return; }
  const bb = contentBox(list, pics, 40, shs);
  const bx = bb[0], by = bb[1], bw = bb[2] - bb[0], bh = bb[3] - bb[1];
  const k = Math.min(2, 4000 / Math.max(bw, bh));
  const c = document.createElement('canvas');
  c.width = Math.ceil(bw * k); c.height = Math.ceil(bh * k);
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.setTransform(k, 0, 0, k, -bx * k, -by * k);
  clipSheet(x);
  drawPaper(x, paperOf(page.cur), [bx, by, bx + bw, by + bh], k);
  drawBoard(x, null);
  c.toBlob(blob => {
    download(blob, `classroom-${shared.room}-page${page.cur + 1}-${new Date().toISOString().slice(0, 10)}.png`);
  }, 'image/png');
}
// What is on the page, plus a margin, never reaching past the edge of the page.
function contentBox(list, pics, pad, shs = []) {
  const bb = [Infinity, Infinity, -Infinity, -Infinity];
  for (const sh of shs) {
    const b = shapeBox(sh), m = sh.kind === 'axes' ? sh.step + 20 : sh.w;
    bb[0] = Math.min(bb[0], b[0] - m); bb[1] = Math.min(bb[1], b[1] - m); bb[2] = Math.max(bb[2], b[2] + m); bb[3] = Math.max(bb[3], b[3] + m);
  }
  for (const s of list) {
    bb[0] = Math.min(bb[0], s.bb[0] - s.w); bb[1] = Math.min(bb[1], s.bb[1] - s.w);
    bb[2] = Math.max(bb[2], s.bb[2] + s.w); bb[3] = Math.max(bb[3], s.bb[3] + s.w);
  }
  for (const im of pics) {
    const q = im.wg ? imReach(im) : [im.x, im.y, im.x + im.w, im.y + im.h];
    bb[0] = Math.min(bb[0], q[0]); bb[1] = Math.min(bb[1], q[1]);
    bb[2] = Math.max(bb[2], q[2]); bb[3] = Math.max(bb[3], q[3]);
  }
  const out = [Math.max(0, bb[0] - pad), Math.max(0, bb[1] - pad), Math.min(PAGE_W, bb[2] + pad), Math.min(PAGE_H, bb[3] + pad)];
  if (out[2] - out[0] < 10) { out[0] = Math.max(0, out[0] - 10); out[2] = out[0] + 20; }
  if (out[3] - out[1] < 10) { out[1] = Math.max(0, out[1] - 10); out[3] = out[1] + 20; }
  return out;
}
export function download(blob, name) {
  const a = el('a', { download: name });
  a.href = URL.createObjectURL(blob);
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// Every page with writing or pictures becomes one PDF page, cropped to what is on it. Ink stays sharp at any zoom.
// A page with cards comes first with every card closed, then once for each way its cards can be open (a card opens
// only on an open card): each card is a link to the page where it is open, and an open card back to where it is
// closed.
export async function exportPDF() {
  const pages = [];
  placed();
  for (let pg = 0; pg < page.count; pg++) {
    const list = [...strokes.values()].filter(s => s.pg === pg && !s.hid), pics = [...images.values()].filter(im => im.pg === pg), shs = [...shapes.values()].filter(sh => sh.pg === pg);
    const byLy = (a, b) => lyOf(a) - lyOf(b);
    list.sort(byLy); pics.sort(byLy); shs.sort(byLy);
    const cds = [...cards.values()].filter(c => c.pg === pg);
    if (list.length || pics.length || shs.length) pages.push({ list, pics, shs, pg, cds });
  }
  if (!pages.length) { toast('There is nothing to save yet.'); return; }
  toast('Making the PDF…', 20000);
  const enc = new TextEncoder();
  const f = v => String(Math.round(v * 100) / 100);
  const rgb = h => [1, 3, 5].map(i => f(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');
  const join = parts => {
    const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
    let i = 0;
    for (const x of parts) { out.set(x, i); i += x.length; }
    return out;
  };
  const objs = [enc.encode('<< /Type /Catalog /Pages 2 0 R >>'), null, enc.encode('<< /Type /ExtGState /BM /Darken >>'),
    enc.encode('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'), enc.encode('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>'),
    enc.encode('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>')];
  const stream = (dict, bytes) => {
    objs.push(join([enc.encode(`<< ${dict} /Length ${bytes.length} >>\nstream\n`), bytes, enc.encode('\nendstream')]));
    return objs.length;
  };
  // Every PDF page there will be, so the links can point at pages not made yet: { P, open: the open cards' ids }.
  const out = [];
  let capped = false;
  for (const P of pages) {
    const ids = new Set(P.cds.map(c => c.id));
    P.paOf = c => (c.pa && ids.has(c.pa) ? c.pa : '');
    const combos = cardCombos(P.cds, P.paOf);
    if (combos.capped) capped = true;
    P.idx = new Map();
    for (const s of combos) { P.idx.set(s.slice().sort().join(), out.length); out.push({ P, open: new Set(s) }); }
  }
  const pageObj = out.map(() => { objs.push(null); return objs.length; });
  const pics = new Map();            // picture id -> its image's object number (each picture goes in once)
  const wgPics = new Map();          // widget id -> { n, r: where it goes } or null
  const kids = [];
  for (let pi = 0; pi < out.length; pi++) {
    const { P, open } = out[pi], { list, shs, pg, cds } = P;
    // The same size for every way the cards are open: room for each card open.
    const bb = contentBox(list, P.pics, 30, shs);
    for (const c of cds) for (const r of [c.r0, c.r1]) { bb[0] = Math.min(bb[0], r[0] - 12); bb[1] = Math.min(bb[1], r[1] - 12); bb[2] = Math.max(bb[2], r[0] + r[2] + 12); bb[3] = Math.max(bb[3], r[1] + r[3] + 12); }
    bb[0] = Math.max(0, bb[0]); bb[1] = Math.max(0, bb[1]); bb[2] = Math.min(PAGE_W, bb[2]); bb[3] = Math.min(PAGE_H, bb[3]);
    const bx = bb[0], by = bb[1], bw = bb[2] - bb[0], bh = bb[3] - bb[1];
    const k = Math.min(0.75, 14000 / Math.max(bw, bh));      // 0.75 pt per board unit; PDF pages top out near 14400 pt
    const PW = bw * k, PH = bh * k;
    const ops = [`${f(k)} 0 0 ${f(-k)} ${f(-bx * k)} ${f(PH + by * k)} cm`, '1 J 1 j', `0 0 ${PAGE_W} ${PAGE_H} re W n`];
    const rect = r => `${f(r[0])} ${f(r[1])} ${f(r[2])} ${f(r[3])} re`;
    const paperOps = r => {
      for (const g of paperGroups(paperOf(pg), r, k * 1.4)) {
        ops.push(`${rgb(g.color)} RG`);
        if (g.segs.length) {
          ops.push(`${f(g.w)} w`, g.dash ? `[${g.dash.map(f).join(' ')}] 0 d` : '[] 0 d');
          for (let i = 0; i < g.segs.length; i += 4) ops.push(`${f(g.segs[i])} ${f(g.segs[i + 1])} m ${f(g.segs[i + 2])} ${f(g.segs[i + 3])} l`);
          ops.push('S');
        }
        if (g.dots.length) {
          ops.push(`${f(g.rad * 2)} w`, '[] 0 d');     // a dot: a round cap on a zero-length line
          for (let i = 0; i < g.dots.length; i += 2) ops.push(`${f(g.dots[i])} ${f(g.dots[i + 1])} m ${f(g.dots[i])} ${f(g.dots[i + 1])} l`);
          ops.push('S');
        }
      }
      ops.push('[] 0 d');
    };
    paperOps([bx, by, bx + bw, by + bh]);
    const links = [];
    // What is on the board (lv '') or on one card: each picture, then the writing on it (cut off at its edges), the
    // shapes, the writing; then the cards on it (clip: where they can be seen, for their links).
    const levelOps = async (lv, clip) => {
      for (const im of P.pics) {
        if (lvOf(im) !== lv) continue;
        if (im.kc) ops.push(`q ${rect(im.kc)} W n`);
        if (im.wg) { await widgetOps(im); if (im.kc) ops.push('Q'); continue; }
        let n = pics.get(im.id);
        if (n === undefined) {
          const jpg = await pictureJpeg(im);
          n = jpg ? stream(`/Type /XObject /Subtype /Image /Width ${jpg.w} /Height ${jpg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`, jpg.bytes) : 0;
          pics.set(im.id, n);
        }
        if (n) {
          const r = contentRect(im);
          ops.push(`q ${f(im.x)} ${f(im.y)} ${f(im.w)} ${f(im.h)} re W n ${f(r.w)} 0 0 ${f(-r.h)} ${f(r.x)} ${f(r.y + r.h)} cm /Im${n} Do Q`);
        }
        const on = list.filter(s => s.n && s.im === im.id);
        if (on.length) { ops.push(`q ${f(im.x)} ${f(im.y)} ${f(im.w)} ${f(im.h)} re W n`); inkOps(on); ops.push('Q'); }
        if (im.kc) ops.push('Q');
      }
      for (const sh of shs) {
        if (lvOf(sh) !== lv) continue;
        if (sh.kc) ops.push(`q ${rect(sh.kc)} W n`);
        shapeOps(sh);
        if (sh.kc) ops.push('Q');
      }
      inkOps(list.filter(s => !s.n && lvOf(s) === lv));
      for (const c of cds) {
        if (P.paOf(c) !== lv) continue;
        const on = open.has(c.id), r = on ? c.r1 : c.r0;
        ops.push('q', `${rect(r)} W n`, '1 1 1 rg', `${rect(r)} f`);
        paperOps([r[0], r[1], r[0] + r[2], r[1] + r[3]]);
        const x0 = Math.max(r[0], clip[0]), y0 = Math.max(r[1], clip[1]), x1 = Math.min(r[0] + r[2], clip[2]), y1 = Math.min(r[1] + r[3], clip[3]);
        if (x1 > x0 && y1 > y0) {
          const next = new Set(open);
          if (on) { next.delete(c.id); for (const d of cdDesc(c.id)) next.delete(d.id); } else next.add(c.id);
          const to = P.idx.get([...next].sort().join());
          if (to !== undefined) links.push({ r: [x0, y0, x1, y1], to });
        }
        await levelOps(c.id, [x0, y0, x1, y1]);
        ops.push('Q', `q 0.6 0.63 0.78 RG ${f(1 / k)} w ${rect(r)} S Q`);
      }
    };
    // A widget (a graph, a calculator, a graph's list in its own window): drawn as on the board, then put in as a
    // picture with see-through parts; the writing on it stays sharp (on a graph's list: not cut off at the graph).
    async function widgetOps(im) {
      let w = wgPics.get(im.id);
      if (w === undefined) {
        w = await widgetImage(im);
        if (w) {
          const sm = w.alpha ? stream(`/Type /XObject /Subtype /Image /Width ${w.w} /Height ${w.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, w.alpha) : 0;
          w.n = stream(`/Type /XObject /Subtype /Image /Width ${w.w} /Height ${w.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /${w.flate ? 'FlateDecode' : 'DCTDecode'}${sm ? ` /SMask ${sm} 0 R` : ''}`, w.bytes);
          pics.set(im.id, w.n);
          w.alpha = w.bytes = null;
        }
        wgPics.set(im.id, w);
      }
      if (w) ops.push(`q ${f(w.r[2])} 0 0 ${f(-w.r[3])} ${f(w.r[0])} ${f(w.r[1] + w.r[3])} cm /Im${w.n} Do Q`);
      const on = list.filter(s => s.n && s.im === im.id), keys = isGraph(im) ? listKeys(im) : null;
      const inside = keys ? on.filter(s => !keys.has(s.ok)) : on, onList = keys ? on.filter(s => keys.has(s.ok)) : [];
      if (inside.length) { ops.push(`q ${f(im.x)} ${f(im.y)} ${f(im.w)} ${f(im.h)} re W n`); inkOps(inside); ops.push('Q'); }
      if (onList.length) inkOps(onList);
    }
    await levelOps('', [bx, by, bx + bw, by + bh]);
    function shapeOps(sh) {
      ops.push('q', `${rgb(sh.color)} RG ${rgb(sh.color)} rg`, `${f(sh.w)} w`);
      if (sh.kind === 'text' && sh.fill) {
        const co = Math.cos(sh.rot || 0), si = Math.sin(sh.rot || 0), fs = fillFs(sh), pad = sh.bh * FILL_PAD;
        ops.push(`${f(co)} ${f(si)} ${f(-si)} ${f(co)} ${f(sh.x)} ${f(sh.y)} cm`, '0.56 0.58 0.76 RG 1 w', `0 0 ${f(sh.bw)} ${f(sh.bh)} re S`);
        if (sh.t) ops.push(`BT /F3 ${f(fs)} Tf 1 0 0 -1 ${f(pad)} ${f(sh.bh / 2 + fs * 0.33)} Tm (${pdfText(sh.t)}) Tj ET`);
      } else if (sh.kind === 'text') {
        const co = Math.cos(sh.rot || 0), si = Math.sin(sh.rot || 0);
        textLines(sh).forEach((l, i) => {
          const ly = (i * 1.2 + 0.9) * sh.fs;
          ops.push(`BT /F3 ${f(sh.fs)} Tf ${f(co)} ${f(si)} ${f(si)} ${f(-co)} ${f(sh.x - si * ly)} ${f(sh.y + co * ly)} Tm (${pdfText(l)}) Tj ET`);
        });
      } else if (sh.kind === 'circle') {
        const { cx, cy, r } = sh, k = 0.5523 * r;
        ops.push(`${f(cx + r)} ${f(cy)} m ${f(cx + r)} ${f(cy + k)} ${f(cx + k)} ${f(cy + r)} ${f(cx)} ${f(cy + r)} c ${f(cx - k)} ${f(cy + r)} ${f(cx - r)} ${f(cy + k)} ${f(cx - r)} ${f(cy)} c`,
          `${f(cx - r)} ${f(cy - k)} ${f(cx - k)} ${f(cy - r)} ${f(cx)} ${f(cy - r)} c ${f(cx + k)} ${f(cy - r)} ${f(cx + r)} ${f(cy - k)} ${f(cx + r)} ${f(cy)} c S`);
        const d = Math.max(2.5, sh.w * 0.9);
        ops.push(`${f(d * 2)} w ${f(cx)} ${f(cy)} m ${f(cx)} ${f(cy)} l S`);
      } else if (sh.kind === 'poly') {
        const q = sh.pts;
        ops.push(`${f(q[0])} ${f(q[1])} m ` + Array.from({ length: q.length / 2 - 1 }, (_, i) => `${f(q[2 * i + 2])} ${f(q[2 * i + 3])} l`).join(' ') + ' h S');
      } else {
        const P = axesParts(sh);
        if (sh.rot) {
          const co = Math.cos(sh.rot), si = Math.sin(sh.rot);
          ops.push(`${f(co)} ${f(si)} ${f(-si)} ${f(co)} ${f(sh.ox - sh.ox * co + sh.oy * si)} ${f(sh.oy - sh.ox * si - sh.oy * co)} cm`);
        }
        for (const [x1, y1, x2, y2, lw] of P.lines) ops.push(`${f(lw)} w ${f(x1)} ${f(y1)} m ${f(x2)} ${f(y2)} l S`);
        for (const t of P.tris) ops.push(`${f(t[0])} ${f(t[1])} m ${f(t[2])} ${f(t[3])} l ${f(t[4])} ${f(t[5])} l h f`);
        for (const l of P.labels) {
          const wd = l.t.length * l.fs * 0.556, x = l.align === 'right' ? l.x - wd : l.align === 'center' ? l.x - wd / 2 : l.x;
          const y = l.base === 'top' ? l.y + l.fs * 0.75 : l.y + l.fs * 0.35;
          ops.push(`BT /${l.it ? 'F2' : 'F1'} ${f(l.fs)} Tf 1 0 0 -1 ${f(x)} ${f(y)} Tm (${pdfText(l.t)}) Tj ET`);
        }
      }
      ops.push('Q');
    }
    function inkOps(ink) {
      for (const pass of ['hl', 'pen']) for (const s of ink) if (s.tool === pass) strokeOps(s);
    }
    function strokeOps(s) {
      {
        const p = s.pts, n = p.length / 2;
        if (!n) return;
        const ws = s.ws;
        ops.push('q');
        if (s.kc) ops.push(`${rect(s.kc)} W n`);       // a copy cut off at a card's edge
        if (s.tool === 'hl') ops.push('/GS1 gs');
        ops.push(`${rgb(s.tool === 'hl' ? hlTint(s.color) : s.color)} RG`, `${f(ws ? ws[0] : s.w)} w`, `${f(p[0])} ${f(p[1])} m`);
        if (n === 1) ops.push(`${f(p[0])} ${f(p[1])} l`);      // a dot: a round cap on a zero-length line
        const step = s.w * 0.08;
        let band = ws ? Math.round(ws[0] / step) : 0;
        for (let i = 1; i < n; i++) {
          ops.push(`${f(p[2 * i])} ${f(p[2 * i + 1])} l`);
          if (ws) {
            const b = Math.round(ws[i] / step);
            if (b !== band) { band = b; ops.push('S', `${f(ws[i])} w`, `${f(p[2 * i])} ${f(p[2 * i + 1])} m`); }
          }
        }
        ops.push('S', 'Q');
      }
    }
    const content = stream('', enc.encode(ops.join('\n')));
    // The links, on top of one another in drawing order (a card on an open card is over it).
    const annots = links.map(({ r, to }) => {
      const q = [(r[0] - bx) * k, PH - (r[3] - by) * k, (r[2] - bx) * k, PH - (r[1] - by) * k];
      objs.push(enc.encode(`<< /Type /Annot /Subtype /Link /Rect [${q.map(f).join(' ')}] /Border [0 0 0] /Dest [${pageObj[to]} 0 R /Fit] >>`));
      return objs.length + ' 0 R';
    });
    const xo = [...pics.values()].filter(Boolean).map(n => `/Im${n} ${n} 0 R`);
    objs[pageObj[pi] - 1] = enc.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(PW)} ${f(PH)}] /Resources << /ExtGState << /GS1 3 0 R >> /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> /XObject << ${xo.join(' ')} >> >> /Contents ${content} 0 R${annots.length ? ` /Annots [${annots.join(' ')}]` : ''} >>`);
    kids.push(pageObj[pi]);
  }
  objs[1] = enc.encode(`<< /Type /Pages /Kids [${kids.map(n => n + ' 0 R').join(' ')}] /Count ${kids.length} >>`);
  const parts = [enc.encode('%PDF-1.4\n')];
  let len = parts[0].length;
  const offs = [];
  objs.forEach((o, i) => {
    offs.push(len);
    for (const x of [enc.encode(`${i + 1} 0 obj\n`), o, enc.encode('\nendobj\n')]) { parts.push(x); len += x.length; }
  });
  parts.push(enc.encode(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`));
  download(new Blob(parts, { type: 'application/pdf' }), `classroom-${shared.room}-${new Date().toISOString().slice(0, 10)}.pdf`);
  toast((kids.length === 1 ? 'Saved 1 page as a PDF.' : `Saved ${kids.length} pages as a PDF.`) + (capped ? ' A page had too many cards to show every way they open, so some are left out.' : ''), capped ? 6000 : 3000);
}
// Every way the cards on one page can be open (each a list of the open cards' ids), all closed first. A card opens
// only on an open card (or the board). At most 64 ways a page.
function cardCombos(cds, paOf, cap = 64) {
  const kids = new Map();
  for (const c of cds) { const p = paOf(c); if (!kids.has(p)) kids.set(p, []); kids.get(p).push(c); }
  let capped = false;
  const ways = (p, d) => {
    let all = [[]];
    for (const c of kids.get(p) || []) {
      const inner = d < 30 ? ways(c.id, d + 1) : [[]], next = [];
      for (const w of all) {
        if (next.length >= cap) { capped = true; break; }
        next.push(w);
        for (const i of inner) { if (next.length >= cap) { capped = true; break; } next.push([...w, c.id, ...i]); }
      }
      all = next;
    }
    return all;
  };
  const out = ways('', 0);
  out.capped = capped;
  return out;
}
// Text for a PDF string: plain characters only, with ( ) and \ escaped.
const pdfText = t => String(t).replace(/[^\x20-\x7e]/g, '?').replace(/[()\\]/g, m => '\\' + m).slice(0, 2000);
// A widget as a picture for the PDF, drawn as on the board at about 300 dots an inch (less for a very big one):
// { w, h, r: the part of the board it covers, bytes, flate, alpha (its see-through parts, or null) }.
async function widgetImage(im) {
  try {
    const q = imReach(im), pad = 6, r = [q[0] - pad, q[1] - pad, q[2] - q[0] + pad * 2, q[3] - q[1] + pad * 2];
    if (!(r[2] > 0 && r[3] > 0)) return null;
    const s = Math.min(4, Math.sqrt(9e6 / (r[2] * r[3]))), w = Math.max(1, Math.ceil(r[2] * s)), h = Math.max(1, Math.ceil(r[3] * s));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.setTransform(w / r[2], 0, 0, h / r[3], -r[0] * w / r[2], -r[1] * h / r[3]);
    drawWidget(x, im);
    if (typeof CompressionStream !== 'function') {           // no way to pack it see-through here: on white
      x.globalCompositeOperation = 'destination-over'; x.setTransform(1, 0, 0, 1, 0, 0); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
      const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.92));
      return { w, h, r, bytes: new Uint8Array(await blob.arrayBuffer()), flate: false, alpha: null };
    }
    const d = x.getImageData(0, 0, w, h).data, rgb = new Uint8Array(w * h * 3), a = new Uint8Array(w * h);
    let solid = true;
    for (let i = 0, j = 0, k = 0; i < d.length; i += 4, j += 3, k++) { rgb[j] = d[i]; rgb[j + 1] = d[i + 1]; rgb[j + 2] = d[i + 2]; a[k] = d[i + 3]; if (d[i + 3] !== 255) solid = false; }
    const pack = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
    return { w, h, r, bytes: await pack(rgb), flate: true, alpha: solid ? null : await pack(a) };
  } catch { return null; }
}
// A picture as JPEG bytes on white, for the PDF.
async function pictureJpeg(im) {
  const e = im.live ? liveEl(im) : imgEl(im);
  if (!e) return null;
  if (!e.complete || !e.naturalWidth) await new Promise(r => { e.addEventListener('load', r, { once: true }); e.addEventListener('error', r, { once: true }); });
  if (!e.naturalWidth) return null;
  const c = document.createElement('canvas');
  c.width = e.naturalWidth; c.height = e.naturalHeight;
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(e, 0, 0);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  return { w: c.width, h: c.height, bytes: new Uint8Array(await blob.arrayBuffer()) };
}

// ---------- a picture with its writing, as a PDF in the classroom's files ----------
// Every page of the picture (a PDF's pages, or a stack of photos), with what was written on each page drawn in.
export async function savePictureToFiles(im) {
  if (im.live || im.wg || !shared.hostOpts || !shared.hostOpts.upload) return;
  toast('Making the PDF…', 2000);
  try {
    placed();
    const pages = [];
    for (let i = 0; i < im.srcs.length; i++) {
      const e = imgEl(im, i);
      if (!e.complete || !e.naturalWidth) await new Promise(r => { e.addEventListener('load', r, { once: true }); e.addEventListener('error', r, { once: true }); });
      if (!e.naturalWidth) continue;
      const key = srcKey(im.srcs[i]);
      const ink = [...strokes.values()].filter(s => s.n && s.pg === im.pg && s.ok === key && (s.on === im.id || anchorImg(s) === im));
      // The page at its own size (at most 2400 across); writing is kept in thousandths of the page's width.
      const k = Math.min(1, 2400 / e.naturalWidth), cw = Math.round(e.naturalWidth * k), ch = Math.round(e.naturalHeight * k);
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, cw, ch);
      x.drawImage(e, 0, 0, cw, ch);
      x.setTransform(cw / 1000, 0, 0, cw / 1000, 0, 0);
      const list = ink.map(s => {
        const o = { tool: s.tool, color: s.color, w: s.n.w, pts: s.n.pts, ws: s.n.ws || null, bb: [-Infinity, -Infinity, Infinity, Infinity] };
        return o;
      });
      drawStrokes(x, null, list);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.88));
      pages.push({ w: cw, h: ch, bytes: new Uint8Array(await blob.arrayBuffer()) });
    }
    if (!pages.length) { toast('Could not read the pages of that picture.', 4000); return; }
    const base = (im.pdf && im.pdf.name ? im.pdf.name.replace(/\.pdf$/i, '') : 'Picture') + ' (with writing)';
    const file = new File([imagesPdf(pages)], base.slice(0, 120) + '.pdf', { type: 'application/pdf' });
    await shared.hostOpts.upload(file);
    toast(`Saved "${file.name}" to this classroom's Files.`, 4000);
  } catch { toast('Could not save that PDF.', 4000); }
}
// A PDF of whole-page pictures (JPEG), each page a letter-size width.
export function imagesPdf(pages) {
  const enc = new TextEncoder(), objs = [null, null], kids = [];
  for (const pg of pages) {
    const PW = 612, PH = Math.round(612 * pg.h / pg.w * 100) / 100;
    objs.push([enc.encode(`<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\nstream\n`), pg.bytes, enc.encode('\nendstream')]);
    const img = objs.length, body = enc.encode(`q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`);
    objs.push([enc.encode(`<< /Length ${body.length} >>\nstream\n`), body, enc.encode('\nendstream')]);
    const content = objs.length;
    objs.push([enc.encode(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${img} 0 R >> >> /Contents ${content} 0 R >>`)]);
    kids.push(objs.length);
  }
  objs[0] = [enc.encode('<< /Type /Catalog /Pages 2 0 R >>')];
  objs[1] = [enc.encode(`<< /Type /Pages /Kids [${kids.map(n => n + ' 0 R').join(' ')}] /Count ${kids.length} >>`)];
  const parts = [enc.encode('%PDF-1.4\n')], offs = [];
  let len = parts[0].length;
  objs.forEach((o, i) => {
    offs.push(len);
    for (const x of [enc.encode(`${i + 1} 0 obj\n`), ...o, enc.encode('\nendobj\n')]) { parts.push(x); len += x.length; }
  });
  parts.push(enc.encode(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('') +
    `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`));
  return new Blob(parts, { type: 'application/pdf' });
}

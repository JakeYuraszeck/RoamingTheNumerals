// Start: which screen to show, and window.RTNBoard for the other scripts
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import { showJoin, showNoRoom } from './student-pictures.js?v=51';
import { shared } from './shared.js?v=51';
import {
  BUILD, COLOR_SET, COLORS, DEFAULT_PAPER, PAPER, SIZE_NAMES, STUDENT_TOOL_NAMES, STUDENT_TOOLS,
} from './settings.js?v=51';
import { $$, clamp, cleanCode, randCode, TEACH_PAGE } from './helpers.js?v=51';
import { page, tgt } from './board-state.js?v=51';
import { imgsChanged, srcKey } from './strokes.js?v=51';
import { toWorld } from './view.js?v=51';
import { dropEls, images, imgNet, saveImages, wgCopy } from './pictures.js?v=51';
import { endCapture, startCapture } from './snip.js?v=51';
import { skillDrop, skillPend } from './skill-check.js?v=51';
import { isGraph, placeWgEdit, qAdd, wgAdd, wgChanged, wgEdit, wgFromSaved, wgReplace } from './widgets.js?v=51';
import { wgLoc, wgNotify, wgSliderWin, wirePanelCanvas } from './widgets-panel.js?v=51';
import { placeToolbar, setTool, updateToolbar } from './toolbar.js?v=51';
import { imagesPdf } from './export.js?v=51';
import { rmFit, students } from './remarkable.js?v=51';
import { startHost, stuPicsAllowed } from './host.js?v=51';
import { hostBroadcast, hostNet, hostSendTo } from './connection.js?v=51';
import { setFollow, syncFollowers } from './students.js?v=51';
import { convertHeic, doSave, insertFiles, isHeic, pdfCover, pdfPage, save } from './adding-files.js?v=51';
import { refreshPanel } from './teacher-panel.js?v=51';
import { studentNet } from './student.js?v=51';
import { studentLink } from './board-html.js?v=51';

if (TEACH_PAGE) {
  window.RTNBoard = {
    build: BUILD,
    // For the teacher's Settings: the pen colors, sizes and papers to choose from.
    colors: COLORS, sizeNames: SIZE_NAMES, studentTools: STUDENT_TOOLS.map(t => [t, STUDENT_TOOL_NAMES[t]]), papers: Object.entries(PAPER).map(([k, v]) => [k, v.name]), defaultPaper: DEFAULT_PAPER,
    srcKey, studentLink, randCode, cleanCode, convertHeic, isHeic,
    host(opts) { shared.net = hostNet; startHost(opts); },
    // Save now (with page previews), before leaving the page some other way than the back button.
    async saveNow() { shared.thumbsDue = true; await doSave(); },
    // Add pictures or PDFs to the board: where they were dropped (screen position), or in view.
    insert(files, clientX, clientY, opts = {}) { insertFiles(files, clientX == null ? null : toWorld(clientX - shared.cvL, clientY - shared.cvT), false, typeof opts === 'boolean' ? { stack: opts } : opts); },
    // A panel opened or closed: the board's free area changed.
    layout() { rmFit(); syncFollowers(); placeToolbar(); shared.dirty = true; shared.wgPanelDirty = true; },
    pdfCover, pdfPage, imagesPdf,
    // A widget from the Widgets panel: where it was dropped (screen position), or in the middle of the view.
    addWidget(type, clientX, clientY) { wgAdd(type, clientX == null ? null : toWorld(clientX - shared.cvL, clientY - shared.cvT)); },
    widgets: () => (window.RTNWidgets ? window.RTNWidgets.list : []),
    // The Widgets panel: hooks { canvas (where the graph's equations are drawn when they're in the panel),
    // show(info: the graph it's for, or null), use(id: a graph was flipped to Use, or its equations came to the panel) }.
    wgPanel(h) { shared.wgPanel = h || null; if (h && h.canvas) wirePanelCanvas(h.canvas); wgNotify(); shared.wgPanelDirty = true; },
    // A setting from the panel: { deg, grid, nums, lock, ax: [x name, y name], lw, pfs (coordinates' size), es (the graph's controls' size), nfs, efs (sizes), xs, ys
    // (the grid's steps, as typed; '' is automatic) }.
    wgSet(id, patch) {
      const im = images.get(id);
      if (!isGraph(im) || !patch) return;
      const st = im.wg.st;
      for (const k of ['deg', 'grid', 'nums', 'lock']) if (k in patch) st[k] = !!patch[k];
      const R = { lw: [0.5, 12], pfs: [1, 40], es: [0.6, 3], nfs: [8, 32], efs: [12, 44] };
      for (const k in R) if (k in patch && Number.isFinite(+patch[k])) st[k] = clamp(+patch[k], R[k][0], R[k][1]);
      for (const k of ['xs', 'ys']) if (k in patch) { const t = String(patch[k] || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 16); if (t) st[k] = t; else delete st[k]; }
      if (Array.isArray(patch.ax)) st.ax = patch.ax.slice(0, 2).map(t => String(t || '').replace(/[\r\n]+/g, ' ').slice(0, 24));
      if ('sv' in patch) { if (/^[A-Za-z0-9]{1,16}$/.test(patch.sv || '')) st.sv = patch.sv; else delete st.sv; }   // the saved graph it came from
      wgChanged(im, true);
    },
    // Saved graphs (js/teach keeps them, for every classroom): a graph as it is now ({ k, w, h, st }), one added from
    // them (at a point on the screen, or in the middle), or one put in place of a graph on the board (undo puts it back).
    wgGet(id) { const im = images.get(id); return isGraph(im) ? { k: im.wg.k, w: im.w, h: im.h, st: wgCopy(im.wg).st } : null; },
    wgAddSaved(sv, clientX, clientY) { wgFromSaved(sv, clientX == null ? null : toWorld(clientX - shared.cvL, clientY - shared.cvT)); },
    // A version of a question from the Question bank (js/questions boardParts): where it was dropped, or in view.
    addQuestion(q, clientX, clientY) { qAdd(q, clientX == null ? null : toWorld(clientX - shared.cvL, clientY - shared.cvT)); },
    wgReplace(id, sv) { return wgReplace(id, sv); },
    wgLoc(id, loc) { wgLoc(images.get(id), loc); },
    wgSliderWin(id, on) { wgSliderWin(images.get(id), !!on); },
    // The panel was shown or hidden, or got wider: its list is drawn again.
    wgRedraw() { shared.wgPanelDirty = true; if (wgEdit && wgEdit.where === 'panel') placeWgEdit(); },
    // A picture of part of the board: the teacher drags a box (or, free, a loop). Resolves { blob, w, h, pg }, or
    // null if another tool was picked instead.
    capture: startCapture,
    // How much of the left side a window covers (0: none), so the toolbar keeps clear of it.
    leftInset(px) { shared.leftInset = Math.max(0, Math.round(px) || 0); placeToolbar(); },
    cancelCapture: endCapture,
    // The Skill check tool on the toolbar: hooks { open(), free(), hasCheck(), pick(kind, { blob, w, h, pg }) }.
    skillTool(h) { shared.skillHook = h || null; if (!h && tgt().tool === 'skill') setTool('pen'); skillDrop(); updateToolbar(); },
    // The classroom's ⚙ turned pictures from students on or off.
    stuPicsChanged() { hostBroadcast({ t: 'picsok', on: stuPicsAllowed() }); },
    // A file is being deleted: the pictures on this board made from it ({ id, pg, here: on the page showing }).
    fileUses(refs) {
      const set = new Set(refs), out = [];
      for (const im of images.values()) {
        if ((im.pdf && set.has(im.pdf.ref)) || (im.refs || []).some(r => set.has(r))) out.push({ id: im.id, pg: im.pg, here: im.pg === page.cur });
      }
      return out;
    },
    // ...and off the board they go: a picture all from that file goes; a stack loses just that file's pages.
    dropFile(refs) {
      const set = new Set(refs), gone = [];
      for (const im of [...images.values()]) {
        const rs = im.refs || im.srcs.map(() => (im.pdf && im.pdf.ref) || null);
        if (!rs.some(r => set.has(r))) continue;
        const keep = rs.map((r, i) => i).filter(i => !set.has(rs[i]));
        if (!keep.length) { images.delete(im.id); dropEls(im.id); gone.push(im.id); continue; }
        im.srcs = keep.map(i => im.srcs[i]);
        im.refs = keep.map(i => rs[i]);
        im.cur = clamp(im.cur, 0, im.srcs.length - 1);
        delete im.toc; delete im.pdf;
        dropEls(im.id);
        imgNet.put(im);
      }
      if (gone.length) imgNet.del(gone);
      if (shared.imgSel && !images.has(shared.imgSel)) shared.imgSel = null;
      saveImages();
      imgsChanged();
      shared.dirty = true;
    },
    // The classroom's ⚙ changed how its student starts: new students start so, and `patch` (what changed) reaches
    // the students already let in.
    studentStart(stu, patch) {
      shared.stuStart = stu && typeof stu === 'object' ? stu : null;
      if (!patch) return;
      const list = [...students.values()].filter(s => s.admitted);
      for (const st of list) {
        const t = st.settings.tool;
        if ('tool' in patch && STUDENT_TOOLS.includes(patch.tool)) t.type = patch.tool;
        if ('color' in patch && COLOR_SET.has(patch.color)) t.color = patch.color;
        if ('size' in patch && [0, 1, 2].includes(patch.size)) t.size = patch.size;
        for (const k of ['lockTools', 'lockView', 'paused']) if (k in patch) st.settings[k] = !!patch[k];
        hostSendTo(st, { t: 'settings', settings: st.settings });
      }
      if ('follow' in patch && list.length) setFollow(list, !!patch.follow);
      refreshPanel();
      save();
      shared.dirty = true;
    },
    // The Skill check window says a problem is (or isn't) going: the step choices are grayed out without one.
    skillChanged() { if (skillPend) { const has = shared.skillHook && shared.skillHook.hasCheck(); for (const b of $$('#skill-menu button[data-k]')) if (!['new', 'discard'].includes(b.dataset.k)) b.disabled = !has; } },
  };
} else if (!shared.room) showNoRoom();
else { shared.net = studentNet; showJoin(); }

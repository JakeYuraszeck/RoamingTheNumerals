// State that more than one module of the whiteboard (js/board) changes. (An imported variable can't be assigned, so these live on
// one object.) Each is first set in the module listed, where it was declared before the split:
//   helpers.js: room, hostOpts, solo
//   board-state.js: fromPen, lyCur, lvCur, W, H, dpr, dirty, net, act, hover, penSeen, spaceDown, cv, ctx, cvL, cvT, shareSid
//   strokes.js: anchorsDirty
//   selection.js: selSent, selFree
//   pictures.js: imgSel, picMore
//   shapes.js: shSel, draft
//   text.js: textSize, textEdit, measCtx
//   cards.js: regionFree, cardHow
//   snip.js: snipBack, capture
//   skill-check.js: skillHook, skShow
//   widgets.js: wgDrag, wgHold, wgCur, wgPanel, wgPanelDirty, wgPanelAct
//   toolbar.js: tbPref, stuStart, leftInset
//   time.js: lsMin
//   remarkable.js: showPtrs, selected, hostPeer, hostTries, hostStopped
//   adding-files.js: thumbsDue

export const shared = {};

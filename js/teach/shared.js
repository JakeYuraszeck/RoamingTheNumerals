// State that more than one module of the teacher's pages (js/teach) changes. (An imported variable can't be assigned, so these live on
// one object.) Each is first set in the module listed, where it was declared before the split:
//   folder.js: sayHello
//   classrooms.js: current, hwT
//   saved-graphs.js: boardClass, boardCanvas
//   tag-input.js: suggestN
//   traits.js: tagWin
//   skills-panel.js: skOpen, dirtySk
//   previews.js: pvQueue, pvItem, pvLib, pvDirty
//   file-question.js: pvBase, pvSel, pvDraw, pvQ
//   tags-page.js: tagsCounted
//   library-view.js: draggingRes
//   insights.js: timeOn

export const shared = {};

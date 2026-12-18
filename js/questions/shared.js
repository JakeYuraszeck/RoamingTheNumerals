// State that more than one module of the question maker (js/questions) changes. (An imported variable can't be assigned, so these live on
// one object.) Each is first set in the module listed, where it was declared before the split:
//   math-box.js: dollarAt

export const shared = {};

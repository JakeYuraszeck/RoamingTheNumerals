/* Roaming the Numerals: making questions, on the teacher's Resources page (Make a question).
 *
 * A question has two pages: the question, and its answer (written the same way, with the same variables, so the
 * worked answer shows each version's numbers), and under the answer, the answers to grade (math with the variables in
 * it, checked against what a student types). A whole question can be a probability tree of versions (+ Another
 * version): each branch is a whole version, its words, math and graphs, its answer and answers to grade; a branch can
 * split again. Each time the question is made, a version is picked by the chances, then the numbers.
 *
 * A question is a small sheet with text boxes and graphs on it. A text box is typed in the board's text font; $ starts
 * a math box in it, which types the way the calculator and the graph do (js/math/mathedit.js). $ again, → at its end, Enter
 * or Esc goes back out to the text. A graph is the board's graph (js/widgets draws it): its lines are typed in the
 * panel beside the sheet, and it is kept as a still picture or stays a graph to move around.
 *
 * Letters can be made variables. An independent one takes its value from ℤ, ℕ, ℝ or ℂ, in a range (intervals and
 * lists joined by ∪, maybe leaving some out); each end is typed as on the calculator, with functions and other variables
 * in it ([1, 2a], (0, √b]). A dependent one is worked out from the others (d = a² + b). Each gets its value after the
 * ones it uses; each time the question is made, they get new values. A math box puts the numbers in, tidied (a + b is 3 + 4, + −3 is − 3, 1x is x, 0x goes),
 * and works out the parts marked to calculate (Calculate: ⟦a + b⟧ is 7; exact when it can be, a decimal when not; a
 * part with other letters in it is worked out as far as it goes). A graph's lines always work out what they can.
 *
 * Part of the math can be a probability tree: the part branches into other ways it can go (and a branch can branch
 * again), each with its chance. Chances start even at each split. Each time the question is made, a branch is picked at
 * every split. The tree is made in a window of its own (Probability tree, beside the math box being typed in). A split
 * can come after another split in the same math (dragged onto it there): it then has its own branches under each of
 * that one's branches, and what it picks depends on what that one picked.
 *
 * Math in a text box can go in a graph as a line (Graph it, or + From the math in the graph's panel): the line follows
 * the math as it changes, and picks the same branches, until the line is changed itself.
 *
 * Kept in Classroom Data/questions.json: { v: 1, questions: [{ id, name, tags, created, updated, vars, vfd, and either
 *   the one version's things (h, items, ans, keys) or vt, the tree of versions }] }
 *   vt:    [{ id, d (its note), p (its chance, as set: '1/4'; none: an even share), and b (the branches under it) or,
 *          a version, its own h, items, ans, keys }]
 *   ans:   the answer page, { h, items } (items as below)
 *   keys:  the answers to grade: [{ id, l (words before it, 'x ='), m (the math it equals, variables in it; an equation
 *          is fine), list (1: several, with commas, in any order), tol (close enough: within this) }]; none: open-ended
 *   vars:  [{ n (the letter), set: Z N R C, iv: where its values come from, in interval notation ('[-10, 0) ∪ (0, 10]') }
 *          or, dependent, { n, f: the math it equals }; either with fd, the folder it's in]
 *   vfd:   the folders of variables, in order: [{ n: its name, shut (1: folded up) }]
 *   items: a text box { id, k: 't', x, y, w, fs, al (c, r: lines centered or to the right), runs: ['text', { m: math, id }] }
 *          (math with a tree in it has each split as ⟪branch¦branch⟫, a chance that was set as ⦃1/4⦄ at its branch's start,
 *          then a description as ⦗…⦘; a part to calculate is ⟦…⟧)
 *          a graph    { id, k: 'g', x, y, w, h, still (1: a picture), wg (the graph's own state, as on the board),
 *                       links ({ line id: the id of the math it follows }) }
 *
 * Questions can have tags, and a board's Library (js/teach) finds them by name or tag, makes a version, and puts it
 * on the board: version(q, m, pins) makes one, view(ver, width) shows it, boardParts(ver) is what the board takes;
 * pickTree(q, pins, { notesOnly, changed }) is a little tree to pick its branches by hand (pins: a Map it changes).
 *
 * For homework (a question handed out, and the student's answers checked): make(q, { state, pins }) is a version (as
 * version() makes; ver.state makes the same one again, so keep it with the student's work); check(ver, keyId, text)
 * says whether a student's answer (math as a math box types it) is right; checkAll(ver, { keyId: text }) checks them
 * all ({ [keyId]: true/false, all, open: no answers to grade }). view(ver.ans, width) draws its answer page.
 *
 *   window.RTNQuestions.mount(box, { load, save, ask, askText, toast, count, tags (get, set) -> a tag box })
 */

// The modules run in this order, each after the one before it (each imports the one before it first):
//   core.js
//   exact.js
//   substitute.js
//   trees.js
//   calc.js
//   variables.js
//   math-box.js
//   text.js
//   storage.js
//   version.js
//   answers.js
//   station.js
import './station.js?v=51';

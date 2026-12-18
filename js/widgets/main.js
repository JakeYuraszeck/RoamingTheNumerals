/* Roaming the Numerals: widgets, things to play with that sit on the whiteboard.
 *
 * A widget lives on the board like a picture (js/board moves, sizes, saves and shares it). This file knows what
 * each kind of widget looks like and what a tap or drag on it does. Everything is in board units, drawn by the board
 * itself, so writing can go on top of it and it zooms with the board.
 *
 * The graph: a top bar (grab it to move the graph; double-click its name to rename it) over a coordinate grid. Its
 * list of equations, sliders and folders (folders can hold folders, three deep) sits in one of three places: the
 * teacher's Widgets panel (the first place), hanging under the grid (as long as the list is), or a window of its own
 * on the board (an 'eqs' widget tied to the graph). The same list code draws it in all three. A curve whose Label box
 * is ticked carries its equation, which can be dragged to just outside the graph. Point at a curve and its points of
 * interest show (highest and lowest points, where it meets the axes and other curves); click one to keep its
 * coordinates showing.
 *
 * The calculator: a window holding just a list, like the graph's equations in their own window but standing alone.
 * It is a graph underneath (st.calc), so its list types, scrolls, shares and locks the same way; it draws no grid.
 *
 * window.RTNWidgets = { list, graph, clean }
 */

// The modules run in this order, each after the one before it (each imports the one before it first):
//   core.js
//   state.js
//   derived.js
//   list.js
//   geometry.js
//   curves.js
//   points.js
//   labels.js
//   draw.js
//   hit.js
//   changes.js
import './changes.js?v=51';

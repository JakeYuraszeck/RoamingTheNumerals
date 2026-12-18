/* Roaming the Numerals: the whiteboard, for the teacher (teach.html) and the student (classroom.html).
 *
 * The teacher's browser is the host and keeps the real copy of the board.
 * Students connect straight to it over WebRTC (PeerJS), so the website can
 * stay a static GitHub Pages site. The host decides what each student
 * receives: the teacher's writing and their own, never another student's.
 *
 * Other scripts reach the board through window.RTNBoard (set in start.js).
 */

// The modules run in this order, each after the one before it (each imports the one before it first):
//   settings.js
//   helpers.js
//   board-state.js
//   strokes.js
//   view.js
//   layers.js
//   pointer.js
//   selection.js
//   clipboard.js
//   pictures.js
//   pen-path.js
//   shapes.js
//   text.js
//   fill-boxes.js
//   times-tables.js
//   cards.js
//   snip.js
//   skill-check.js
//   widgets.js
//   widgets-panel.js
//   shared-tab.js
//   toolbar.js
//   export.js
//   pages.js
//   startup.js
//   time.js
//   remarkable.js
//   host.js
//   connection.js
//   students.js
//   adding-files.js
//   teacher-panel.js
//   student.js
//   board-html.js
//   student-pictures.js
//   start.js
import './start.js?v=50';

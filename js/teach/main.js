/* Roaming the Numerals: the teacher's side of the classroom (teach.html).
 *
 * A dashboard of classrooms (name, student link, notes, to-dos) and the canvases worked on in each. Everything is
 * kept in a folder on the teacher's computer, never on the website. Chrome and Edge let a page read and write a
 * folder the user picks (the File System Access API); the folder is remembered, and the browser asks once per
 * visit before the page may use it again.
 *
 * In the chosen folder:
 *   Classroom Data/
 *     classrooms/<CODE>/classroom.json          name, link code, notes, to-dos, students
 *     classrooms/<CODE>/canvases/<id>/info.json  canvas name, dates, page count
 *     .../canvases/<id>/board.json                the writing and where the pictures sit
 *     .../canvases/<id>/pictures/                 the picture and PDF pages shown on the board
 *     .../canvases/<id>/uploads/                  the files as they were added
 *     .../canvases/<id>/pages/                    a small picture of each page
 *     classrooms/<CODE>/files.json               every file of the classroom (its canvases' too): folders, tags, stacks
 *     classrooms/<CODE>/files/                   files added to the classroom itself
 *     classrooms/<CODE>/skills/                  skill checks (skills.json) and their pictures (pics/)
 *     main.json                                  to-dos that belong to no classroom, and RTNC ideas
 *     graphs.json                                saved graphs and calculators, in folders, for every whiteboard
 *     questions.json                             questions made on the Resources page (js/questions)
 *
 * The whiteboard itself is js/board, reached through window.RTNBoard.
 */

// The modules run in this order, each after the one before it (each imports the one before it first):
//   core.js
//   folder.js
//   classrooms.js
//   todos.js
//   subpages.js
//   canvases.js
//   board-panels.js
//   widgets-panel.js
//   saved-graphs.js
//   tag-input.js
//   classroom-settings.js
//   traits.js
//   ideas.js
//   skill-checks.js
//   skills-panel.js
//   libraries.js
//   previews.js
//   file-question.js
//   tags.js
//   tags-page.js
//   library-view.js
//   resources.js
//   lessons.js
//   insights.js
//   canvas-resources.js
//   old-classrooms.js
//   wiring.js
//   quotes.js
import './quotes.js?v=50';

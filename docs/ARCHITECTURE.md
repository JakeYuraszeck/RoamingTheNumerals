# How the site is put together

Read this before changing the code. `README.md` has the folder layout and how to run the site.

## The big picture

- **A static site.** GitHub Pages serves the files as they are. There is no build step and no server code.
- **The teacher's browser is the server.** On `teach.html` the teacher's browser keeps every classroom in a folder on
  the teacher's computer (the File System Access API, so Chrome or Edge), and hosts each lesson. A student opens
  `classroom.html` from a link and connects straight to the teacher's browser over WebRTC (PeerJS).
- **Homework is the one thing kept online,** in Firebase, so students can work while the teacher's page is closed.

## Pages and what they load

| Page | Who | Stylesheets | Scripts, in order |
|---|---|---|---|
| `index.html` | everyone | `css/site.css` | `js/data/math-equations.js`, `js/site/math-background.js`, `js/site/nav-scroll.js` (classic, `defer`) |
| `booking-*.html` | everyone | `css/booking.css` | `js/site/booking.js` (classic, `defer`) |
| `teach.html` | the teacher | `css/board.css`, `css/teach/*.css`, `css/homework.css` | PeerJS, then modules: `shared/ask`, `shared/debug-log`, `math/mathkit`, `math/mathedit`, `widgets`, `questions`, `board`, `data/tags`, `data/math-days`, `homework/config`, `homework/db`, `homework/ui`, `homework/teacher`, `teach` |
| `classroom.html` | a student | `css/board.css` | PeerJS, then modules: `shared/ask`, `math/mathkit`, `math/mathedit`, `widgets`, `board` |
| `homework.html` | a student | `css/homework.css` | modules: `homework/config`, `math/mathkit`, `math/mathedit`, `widgets`, `questions`, `homework/db`, `homework/ui`, `homework/student` |

Module scripts run after the page has been read, one at a time, in the order of their tags. That order matters: a
package uses what the packages before it put on `window`.

## The packages

Each folder in `js/` is one package. Packages do not import each other. Each one puts its public API on `window`,
and later packages use it from there:

| Package | What it is | Its API |
|---|---|---|
| `js/math/` | `mathkit.js` reads math and works it out; `mathedit.js` is the math typing box | `window.MathKit` |
| `js/widgets/` | graphs and calculators that sit on the board | `window.RTNWidgets` |
| `js/questions/` | the question maker: variables, versions, answers, and drawing a question | `window.RTNQuestions` |
| `js/board/` | the whiteboard, for the teacher (the host) and the student | `window.RTNBoard` |
| `js/teach/` | the teacher's pages: Home, Classrooms, Resources, Tags, Insights, Settings | (none; it is the last script) |
| `js/homework/` | `config.js` Firebase settings, `db.js` reading and writing homework, `ui.js` the pieces both sides share, `teacher.js` the teacher's Homework page, `student.js` the student's page | `window.RTN_HW_CONFIG`, `window.RTNHw`, `window.RTNHwUI`, `window.RTNHomeworkTeach` |
| `js/shared/` | `ask.js` questions asked on the page (instead of `prompt` and `confirm`); `debug-log.js` the background log | `window.RTNAsk`, `window.RTNLog` |
| `js/data/` | tags, the quotes and dates of the day, the home page's equations | `window.RTN_TAGS`, `window.RTN_MATHDAYS`, `window.MATH_BG` |
| `js/site/` | small scripts for the public pages | (none) |

## Inside a package: the module chain

The four big packages (`board`, `teach`, `questions`, `widgets`) were each one long file. They are now split into
modules by topic, and the split keeps the old behavior exactly: **the modules still run one after another, in a
fixed order**, as the code did when it was one file.

- `main.js` lists the modules in the order they run, and imports only the last one.
- Each module imports the one before it **first**, then anything else it needs.
- When a module is imported, the browser runs what it imports first, in order, and runs each module only once. So
  importing the last module runs the whole chain from the first.

To add code:

- **A function or constant used elsewhere:** put it in the module it belongs to, `export` it, and `import` it where it
  is used. Function declarations are ready before any module runs, so they can be used anywhere.
- **Code that runs when the page loads** (sets up buttons, reads settings) runs where it sits in the chain. If it uses
  something set up by a module further along, it has to move after that module.
- **A new module:** add it to the chain. Make it import the module before it first, make the module after it import
  the new one first instead, and add it to the list in `main.js`.

## `shared.js`: variables several modules change

An imported variable can't be assigned in the module that imports it. So a variable that more than one module
assigns lives on one object, `shared`, in the package's `shared.js`, and every module writes `shared.dirty = true`
rather than `dirty = true`. The comment at the top of each `shared.js` lists its variables and where each is first
set. A variable that only its own module assigns stays an ordinary `let` there, and others import it to read it.

`js/widgets` has no `shared.js`: none of its variables are assigned outside their own module.

## The build number and `?v=`

Browsers keep copies of scripts and stylesheets. So that a student never runs today's board against yesterday's
scripts, every link carries the build number: `css/board.css?v=50`, `<script src="js/board/main.js?v=50">`, and
every `import './settings.js?v=50'` inside the modules.

**All of them must match.** To a browser, `settings.js?v=50` and `settings.js?v=51` are two different modules: if two
imports disagree, that module runs twice, with two separate copies of its variables, and the board breaks in odd
ways. Never change one by hand. Run:

```
node tools/set-build.mjs 51
```

It changes every `?v=` in the pages and in `js/`, each page's `<meta name="rtn-build">`, and `BUILD` in
`js/board/settings.js`, then checks that they all agree.

When a page doesn't match its scripts (the browser kept an old copy of the page), `js/board/settings.js` sees that
the page's `rtn-build` differs from its `BUILD` and loads the page again, once, with `?fresh=` and the build number.
A module can't `return` from its top level, so it then throws, to stop the rest of the old run.

## Stylesheets

`css/teach/` is the teacher's pages in parts that load in this order (later rules win, as before):
`dashboard`, `home`, `look`, `pages`, `question-maker`, `more-pages`, `board-library`, `quotes`.
`css/board.css` is the whiteboard, used on both `teach.html` and `classroom.html`.

## Where the teacher's data lives

In the folder the teacher picks (`Classroom Data`): `main.json` (settings, tags, to-dos), `questions.json` (the
question bank), `time.json`, and a folder per classroom with `classroom.json` and its whiteboards
(`canvases/<date>/board.json`, `info.json`, and a picture of each page). Nothing about students leaves the teacher's
computer except homework, which is in Firebase (see `tools/homework/SETUP.md`).

## Tests

`npm test` runs `tests/graph.test.js`: it loads `js/math` and `js/widgets` in Node and checks the graph widget's
folders, points of interest, pins, locked folders, and dragging lines into folders. The rest of the site is checked
by hand in a browser: the teacher's pages, a whiteboard with a student joined from a second tab, the homework page,
and the public pages.

## Large pieces still to split

- `js/questions/station.js` (about 2,100 lines) is one function, `mount`, that builds the question maker. Its parts
  share many local variables, so splitting it is a rewrite, not a move.
- `js/board/widgets.js` (about 790 lines) is the largest board module.

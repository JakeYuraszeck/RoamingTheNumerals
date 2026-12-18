# Roaming the Numerals

The website for Roaming the Numerals math tutoring (roamingthenumerals.com): the public pages, booking, and the
online classroom, a shared whiteboard the teacher and a student use together during lessons.

It is a static site, served by GitHub Pages. There is no build step: the files in this folder are the website.

## What's where

```
index.html, booking-*.html     the public pages
teach.html                     the teacher's pages: classrooms, whiteboards, resources, tags, insights
classroom.html                 the student's whiteboard (they join from a link)
homework.html                  the student's homework (from a link)
favicon.ico, CNAME             served from the top of the site, so they stay here

css/                           stylesheets
  site.css, booking.css          the public pages
  board.css                      the whiteboard (on teach.html and classroom.html)
  teach/                         the teacher's pages, in 8 parts that load in order
  homework.css                   homework, for the student and the teacher

js/                            scripts (ES modules), one folder per part of the site
  board/                         the whiteboard
  teach/                         the teacher's pages
  questions/                     the question maker (Resources › Make a question)
  widgets/                       graphs and calculators on the board
  math/                          reading, working out and typing math (mathkit, mathedit)
  homework/                      homework: the student's page, the teacher's, and the online mailbox (Firebase)
  shared/                        small pieces several pages use (questions on the page, the background log)
  data/                          data: tags, quotes of the day, the home page's background equations
  site/                          the public pages' small scripts

assets/
  brand/                         the logo and the color palette
  icons/                         favicons and the home-screen icon
  images/                        photos and pictures

docs/ARCHITECTURE.md           how the parts fit together (read this before changing the code)
tests/                         tests that run in Node
tools/                         things used while working on the site, not by it:
  set-build.mjs                  raises the build number everywhere at once
  homework/                      setting up Firebase for homework (SETUP.md) and its security rules
  math-background/               rebuilds the home page's background equations
  remarkable-bridge/             connects a reMarkable tablet as the teacher's pen
  processing/                    a Processing sketch (rotating text)
```

## Working on it

The pages must be served, not opened as files (scripts are ES modules, which browsers only run from a server).
From this folder:

```
npm run serve          serves the site at http://localhost:8765/
```

or any static server, such as `python -m http.server 8000`.

The teacher's pages need Chrome or Edge: they keep classrooms in a folder on the teacher's computer.

```
npm test               runs the tests in tests/
```

## Publishing a change

1. Raise the build number, so browsers fetch fresh copies of everything:
   `npm run set-build -- 51` (or `node tools/set-build.mjs 51`). It changes every `?v=` in the pages and the
   scripts, the pages' `rtn-build`, and `BUILD` in `js/board/settings.js`, then checks they all match.
2. Commit and push to `main`. GitHub Pages publishes it.

## Homework

Homework is kept online in Firebase so students can work while the teacher's page is closed. Setting it up is
described in `tools/homework/SETUP.md`; the web settings go in `js/homework/config.js`.

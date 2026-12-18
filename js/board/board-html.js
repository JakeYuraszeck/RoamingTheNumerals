// The board's HTML, the same on both pages
// Part of the whiteboard (js/board): its modules run one after another, in a fixed order (see main.js).

import './student.js?v=50';

// =====================================================================
// ENTRY: which screen to show
// =====================================================================
// The board itself, the same on both pages (parts marked host-only show for the teacher alone).
export const BOARD_HTML = `    <canvas id="board" aria-label="Shared whiteboard"></canvas>
    <canvas id="minimap" class="minimap" aria-label="Map of the page"></canvas>
    <div id="layers" class="layers host-only" role="dialog" aria-label="Layers and paper" hidden>
      <div class="ly-top"><b>Layers</b><button id="ly-close" type="button" class="ly-x" aria-label="Close the layers">×</button></div>
      <p class="ly-hint">Click a layer to work on it. Drag one onto another to merge them.</p>
      <div id="ly-list" class="ly-list"></div>
      <button id="ly-add" type="button" class="chip ly-add">+ New layer</button>
      <button id="paper-btn" type="button" class="ly-paper" aria-expanded="false" aria-controls="paper-pop" title="Paper for this page"><canvas id="ly-paper-c" width="320" height="110" aria-hidden="true"></canvas><span>Paper: <span id="paper-name"></span></span></button>
      <div id="paper-pop" class="ly-papers paper-pop" hidden>
        <div class="pop-title">Paper for this page</div>
        <div id="papers" class="papers"></div>
        <label class="toggle"><input type="checkbox" id="paper-all"> Use it on every page</label>
      </div>
    </div>

    <header class="topbar">
      <button id="back-btn" type="button" class="chip back-btn host-only" title="Save and go back to your classrooms">← Classrooms</button>
      <div class="tb-brand"><img src="assets/brand/logo-shape.png" alt="" width="400" height="437"><span>Classroom</span></div>
      <span id="canvas-name" class="canvas-name host-only"></span>
      <span id="status" class="status" data-state="wait"><span class="dot"></span><span id="status-text">Connecting…</span></span>
      <div id="pager" class="pager">
        <button id="page-prev" type="button" class="host-only" aria-label="Previous page" title="Previous page (Page Up)">‹</button>
        <span id="page-label">Page 1</span>
        <button id="page-next" type="button" class="host-only" aria-label="Next page" title="Next page (Page Down)">›</button>
        <button id="page-add" type="button" class="host-only" aria-label="Add a page" title="Add a new page">+</button>
      </div>
      <button id="time-chip" type="button" class="time-chip" aria-haspopup="true" aria-expanded="false" aria-controls="time-pop" hidden><span id="time-kind" class="time-kind"></span><span id="time-val" class="time-val"></span></button>
      <button id="lesson-bar" type="button" class="lesson-bar" aria-haspopup="true" aria-controls="time-pop" hidden><span class="lb-fill" aria-hidden="true"></span><span id="lb-text" class="lb-text"></span></button>
      <span id="paused-chip" class="paused-chip" role="status" hidden>✋ Pencils down</span>
      <div class="tb-right">
        <div class="zoom" id="zoom-ctl">
          <button id="zoom-out" type="button" aria-label="Zoom out">−</button>
          <button id="zoom-reset" type="button" title="Back to 100%">100%</button>
          <button id="zoom-in" type="button" aria-label="Zoom in">+</button>
        </div>
        <button id="fs-btn" class="icon-chip" type="button" aria-label="Full screen" title="Full screen"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
        <button id="panel-btn" class="chip host-only" type="button" aria-expanded="false" aria-controls="panel">Students <span id="student-count" class="count">0</span></button>
      </div>
    </header>

    <div id="banner" class="banner" role="status" hidden></div>
    <div id="review" class="review host-only" role="dialog" aria-label="Work done while you were away" hidden>
      <p id="rv-text" class="rv-text"></p>
      <div class="rv-row">
        <div id="rv-view" class="seg rv-view" role="group" aria-label="Show"><button type="button" data-after="0">Before</button><button type="button" data-after="1">After</button></div>
        <button id="rv-go" type="button" class="chip" hidden>Go to that page</button>
        <button id="rv-no" type="button" class="chip rv-no">Discard</button>
        <button id="rv-ok" type="button" class="chip rv-ok">Accept changes</button>
      </div>
    </div>
    <div id="sel-bar" class="sel-bar" role="toolbar" aria-label="Selected writing" hidden>
      <button id="sel-copy" type="button" title="Copy (Ctrl+C)">Copy</button>
      <button id="sel-dup" type="button" title="Duplicate (Ctrl+D)">Duplicate</button>
      <button id="sel-fliph" type="button" title="Flip left to right" aria-label="Flip left to right">⇋ Flip</button>
      <button id="sel-flipv" type="button" title="Flip upside down" aria-label="Flip upside down">⇵ Flip</button>
      <button id="sel-del" type="button" class="sel-del" title="Delete">Delete</button>
    </div>
    <div id="pic-bar" class="pic-bar host-only" role="toolbar" aria-label="Picture" hidden>
      <span id="pic-pages" class="pic-group"><button id="pic-prev" type="button" aria-label="Previous page of this picture" title="Previous page">‹</button><span id="pic-page" class="pic-page"></span><button id="pic-next" type="button" aria-label="Next page of this picture" title="Next page">›</button></span>
      <button id="pic-crop" type="button" aria-pressed="false" title="Choose which part of the page shows">Crop</button>
      <span id="pic-zoom" class="pic-group" hidden><button id="pic-zout" type="button" aria-label="Zoom out inside the picture" title="Zoom out">−</button><button id="pic-zin" type="button" aria-label="Zoom in inside the picture" title="Zoom in">+</button></span>
      <button id="pic-live" type="button" title="Choose which part of the shared tab shows" hidden>Shared tab…</button>
      <button id="pic-more-btn" type="button" class="pic-more-btn" aria-expanded="false" aria-label="More for this picture" title="More">⋯</button>
      <span id="pic-more" class="pic-more" hidden>
        <button id="pic-choose" type="button" title="Choose which pages of the PDF are in this picture" hidden>Pages…</button>
        <button id="pic-toc" type="button" aria-haspopup="true" aria-expanded="false" title="Jump to a chapter" hidden>Chapters ▾</button>
        <button id="pic-files" type="button" title="Save every page, with the writing on it, as a PDF in this classroom's Files" hidden>Save to Files</button>
        <button id="pic-copy" type="button" title="Copy the picture and the writing on it (Ctrl+C)">Copy</button>
        <button id="pic-dup" type="button" title="Duplicate (Ctrl+D)">Duplicate</button>
        <button id="pic-del" type="button" class="pic-del">Delete</button>
      </span>
    </div>

    <dialog id="pp" class="pp" aria-labelledby="pp-name">
      <div class="pp-head">
        <div class="pp-title"><h2 id="pp-name"></h2><p id="pp-meta"></p></div>
        <button id="pp-x" type="button" class="x" aria-label="Cancel">×</button>
      </div>
      <div class="pp-main">
        <section class="pp-view" aria-label="Pages">
          <div class="pp-nav">
            <button id="pp-prev" type="button" class="chip" aria-label="Previous page">‹</button>
            <label>Page <input id="pp-at" inputmode="numeric" autocomplete="off" aria-label="Page to show"> of <span id="pp-n"></span></label>
            <button id="pp-next" type="button" class="chip" aria-label="Next page">›</button>
            <button id="pp-take" type="button" class="chip pp-take"></button>
          </div>
          <div id="pp-big" class="pp-big"><canvas id="pp-canvas"></canvas></div>
          <div id="pp-strip" class="pp-strip" aria-label="All pages"></div>
        </section>
        <aside class="pp-side" aria-label="Chapters">
          <p class="pop-title">Chapters</p>
          <div id="pp-toc" class="pp-toc"></div>
        </aside>
      </div>
      <div class="pp-foot">
        <label for="pp-pages">Pages to add</label>
        <input id="pp-pages" autocomplete="off" spellcheck="false" placeholder="e.g. 1-5, 9, 12-14">
        <span id="pp-count" class="pp-count" aria-live="polite"></span>
        <button id="pp-all" type="button" class="chip">Whole PDF</button>
        <span class="pp-gap"></span>
        <button id="pp-cancel" type="button" class="chip">Cancel</button>
        <button id="pp-ok" type="button" class="btn pp-ok">Add to whiteboard</button>
      </div>
    </dialog>

    <div id="toc-pop" class="pop toc-pop host-only" role="dialog" aria-label="Chapters" hidden>
      <p class="pop-title">Chapters</p>
      <div id="toc-list" class="toc-list"></div>
    </div>

    <nav id="toolbar" class="toolbar" aria-label="Drawing tools">
      <button id="tb-grip" type="button" class="tb-grip" aria-label="Move the toolbar" title="Drag to move the toolbar. Double-tap to put it back."><svg viewBox="0 0 24 24"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg></button>
      <div id="tool-buttons" class="tb-tools">
        <button type="button" data-tool="pen" aria-label="Pen" title="Pen (P)"><svg viewBox="0 0 24 24"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 013 3L8 19z"/><path d="M14.5 6.5l3 3"/></svg></button>
        <button type="button" data-tool="hl" aria-label="Highlighter" title="Highlighter (H)"><svg viewBox="0 0 24 24"><path d="M9 14l-4 4v2h5l2-2"/><path d="M9 14l3 3 8-8-3-3z"/><path d="M4 22h16" opacity=".5"/></svg></button>
        <button type="button" data-tool="eraser" aria-label="Eraser" title="Eraser (E)"><svg viewBox="0 0 24 24"><path d="M8 20h12"/><path d="M4.5 15.5l9-9a2 2 0 012.8 0l2.2 2.2a2 2 0 010 2.8L11 19H8z"/><path d="M9.5 10.5l5 5"/></svg></button>
        <button type="button" data-tool="laser" aria-label="Laser pointer" title="Laser pointer (L)"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg></button>
        <button type="button" data-tool="select" aria-label="Select writing" title="Select writing and math (S): drag a box (or draw a loop) around it, then drag, turn or resize it"><svg viewBox="0 0 24 24"><rect x="2.5" y="3" width="13" height="10.5" rx="1" stroke-dasharray="2.2 2.4"/><path d="M14.6 13.6l3.5 1.3 4.2 4.2a1.5 1.5 0 01-2.1 2.1l-4.2-4.2z"/><path d="M18.1 14.9l-2.1 2.1"/></svg></button>
        <button type="button" data-tool="win" class="host-only" aria-label="Window tool" title="Move, size and crop pictures, PDFs and shared tabs, and use widgets (W)"><svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="15" height="12" rx="1.5"/><path d="M3 8.5h15"/><path d="M14.5 14.5l6 6M20.5 16.5v4h-4"/></svg></button>
        <button type="button" data-tool="card" class="host-only" aria-label="Cards" title="Cards: drag a box round part of the board to make a card with room round it. Tap a card to open, close or delete it"><svg viewBox="0 0 24 24"><rect x="7" y="3.6" width="13.4" height="10.4" rx="2"/><path d="M4 8.2v9.6a2 2 0 002 2h11.2"/></svg></button>
        <button type="button" data-tool="skill" class="host-only" aria-label="Skill check" title="Skill check: mark the problem, then each step" hidden><svg viewBox="0 0 24 24"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/></svg></button>
        <button type="button" data-tool="hand" aria-label="Move the board" title="Move the board (V, or hold Space)"><svg viewBox="0 0 24 24"><path d="M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3"/></svg></button>
      </div>
      <button id="style-btn" type="button" class="tb-style" aria-haspopup="true" aria-expanded="false" aria-controls="style-pop" aria-label="Color and thickness" title="Color and thickness"><span class="style-dot"></span></button>
      <span id="locked-note" class="locked-note" hidden><span class="style-dot"></span><span id="locked-text"></span></span>
      <button id="tools-btn" type="button" class="host-only" aria-label="Toolbox: math tools, text, snip" title="Toolbox: math tools, text, snip" aria-haspopup="true" aria-expanded="false" aria-controls="tools-pop"><svg viewBox="0 0 24 24"><path d="M3.5 9.5h17v9a1.5 1.5 0 01-1.5 1.5H5a1.5 1.5 0 01-1.5-1.5z"/><path d="M9 9.5V7a1.5 1.5 0 011.5-1.5h3A1.5 1.5 0 0115 7v2.5"/><path d="M3.5 13.5h17M10.5 13.5v2h3v-2"/></svg></button>
      <span class="tb-sep" aria-hidden="true"></span>
      <button id="undo-btn" type="button" aria-label="Undo" title="Undo (Ctrl+Z)"><svg viewBox="0 0 24 24"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/></svg></button>
      <button id="redo-btn" type="button" aria-label="Redo" title="Redo (Ctrl+Y)"><svg viewBox="0 0 24 24"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/></svg></button>
      <button id="more-btn" type="button" aria-label="More options" title="More options" aria-haspopup="true" aria-expanded="false" aria-controls="more-pop"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/></svg></button>
    </nav>

    <div id="skill-menu" class="skill-menu host-only" role="menu" aria-label="What this is" hidden>
      <button type="button" data-k="new" class="sk-m-new">New problem</button>
      <button type="button" data-k="ok" class="sk-m-ok">Correct step</button>
      <button type="button" data-k="fix" class="sk-m-fix">Corrected mistake</button>
      <button type="button" data-k="miss" class="sk-m-miss">Mistake</button>
      <button type="button" data-k="discard" class="sk-m-x">Discard</button>
    </div>

    <div id="card-menu" class="skill-menu card-menu host-only" role="menu" aria-label="Card" hidden>
      <p class="card-m-t"></p>
      <button type="button" data-k="open" class="card-m-open">Open it</button>
      <button type="button" data-k="del" class="card-m-del" title="What is on it goes back on the board">Delete card</button>
      <button type="button" data-k="x" class="sk-m-x">Never mind</button>
    </div>

    <div id="style-pop" class="pop" hidden>
      <div id="swatches" class="swatches" aria-label="Color"></div>
      <div id="sizes" class="sizes" aria-label="Thickness"></div>
    </div>

    <div id="sel-pop" class="pop sel-pop" hidden>
      <div class="region-pick" role="group" aria-label="Select with">
        <button type="button" data-selby="rect" aria-pressed="true">Rectangle</button><button type="button" data-selby="free" aria-pressed="false">Free form</button>
      </div>
    </div>

    <div id="tools-pop" class="pop menu host-only" hidden>
      <div class="pop-title">Math</div>
      <button type="button" data-shape="axes" title="Drag a box"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21V3M3 12h18"/><path d="M9.6 5.4L12 3l2.4 2.4M18.6 9.6L21 12l-2.4 2.4"/><path d="M7.5 10.8v2.4M16.5 10.8v2.4M10.8 7.5h2.4M10.8 16.5h2.4"/></svg>Coordinate axes</button>
      <button type="button" data-shape="circle" title="The center, then the radius"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 12h8.5"/><circle cx="12" cy="12" r=".6" fill="currentColor"/></svg>Circle</button>
      <button type="button" data-shape="poly" title="Tap each corner"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l8.6 6.2-3.3 10.2H6.7L3.4 9.4z"/></svg>Polygon</button>
      <button type="button" id="tt-add" title="0 to 12"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.8" y="5.5" width="18.4" height="13" rx="2.6"/><path d="M9.6 9.6l4.8 4.8M14.4 9.6l-4.8 4.8"/></svg>Times-table cards</button>
      <div class="pop-title menu-sep">On the board</div>
      <button type="button" id="text-add" title="Times New Roman"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7V4.5h14V7M12 4.5v15M9 19.5h6"/></svg>Text</button>
      <button type="button" id="fill-add" title="A box your student types in"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.8" y="6.5" width="18.4" height="11" rx="2.2"/><path d="M6.6 9.6v4.8"/><path d="M10 15h7" opacity=".55"/></svg>Fill-in box</button>
      <button type="button" id="snip-add" title="Copy part of the board"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6.5" cy="7" r="2.6"/><circle cx="6.5" cy="17" r="2.6"/><path d="M8.7 8.4L20 16.5M8.7 15.6L20 7.5"/></svg>Snip</button>
      <button type="button" id="live-btn" title="Live, in a window"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.8" y="4.5" width="18.4" height="15" rx="2.2"/><path d="M2.8 8.6h18.4"/><path d="M10.2 11.6l4.6 2.7-4.6 2.7z"/></svg>Share a browser tab</button>
      <div class="pop-title menu-sep">Hide</div>
      <div class="region-pick" role="group" aria-label="Mark out with">
        <button type="button" data-region="box">Box</button><button type="button" data-region="free">Free form</button>
      </div>
      <button type="button" id="cover-add" title="Reveal it later"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.6 12S6 5.8 12 5.8 21.4 12 21.4 12 18 18.2 12 18.2 2.6 12 2.6 12z"/><circle cx="12" cy="12" r="2.7"/><path d="M4.5 19.5l15-15"/></svg>Hide writing</button>
    </div>
    <div id="cover-btns" class="cover-btns host-only"></div>
    <dialog id="tt-dlg" class="tt-dlg host-only" aria-labelledby="tt-h">
      <div class="tt-head"><h2 id="tt-h">Times-table cards</h2><button type="button" id="tt-close" class="x" aria-label="Close">×</button></div>
      <p class="tt-note">Pick the facts to practice: click a square, or drag across several and choose to include them or leave them out. A number along the top or side picks its whole row or column. <span id="tt-heat"></span></p>
      <div id="tt-grid" class="tt-grid"></div>
      <div id="tt-pick" class="tt-pick" hidden><span id="tt-pick-n"></span><button type="button" id="tt-in" class="tt-in">Include</button><button type="button" id="tt-out">Leave out</button></div>
      <div id="tt-key" class="tt-key"><span><i class="tt-k0"></i>Not practiced</span><span><i class="tt-k1"></i>Under half right</span><span><i class="tt-k2"></i>Half or more</span><span><i class="tt-k3"></i>4 in 5 or more</span></div>
      <div class="tt-foot"><button type="button" id="tt-none" class="chip">Clear</button><button type="button" id="tt-all" class="chip">All</button><span id="tt-n" class="tt-n"></span><button type="button" id="tt-go" class="btn">Start</button></div>
    </dialog>
    <div id="tt-ctl" class="tt-ctl host-only" hidden>
      <button type="button" id="tt-turn">Flip</button><button type="button" id="tt-ok" class="tt-ok">Correct</button><button type="button" id="tt-miss" class="tt-miss">Wrong</button><button type="button" id="tt-end">End</button>
      <span id="tt-count" class="tt-count"></span>
    </div>
    <div id="text-bar" class="text-bar host-only" role="toolbar" aria-label="Text size" hidden>
      <span class="tx-label">Text size</span>
      <button id="tx-smaller" type="button" aria-label="Smaller text" title="Smaller">A−</button>
      <select id="tx-size" aria-label="Text size"></select>
      <button id="tx-bigger" type="button" aria-label="Bigger text" title="Bigger">A+</button>
    </div>

    <div id="time-pop" class="pop time-pop host-only" hidden>
      <div id="tm-modes" class="seg tm-modes" role="group" aria-label="Kind">
        <button type="button" data-mode="timer">Timer</button><button type="button" data-mode="watch">Stopwatch</button><button type="button" data-mode="clock">Clock</button>
      </div>
      <div id="tm-big" class="tm-big"></div>
      <div id="tm-sub" class="tm-sub"></div>
      <div id="tm-timer" class="tm-timer">
        <div id="tm-presets" class="tm-presets"><button type="button" data-sec="30">½</button><button type="button" data-sec="60">1</button><button type="button" data-sec="120">2</button><button type="button" data-sec="180">3</button><button type="button" data-sec="300">5</button><button type="button" data-sec="600">10</button><button type="button" data-sec="900">15</button><span>min</span></div>
        <div class="tm-adj"><button id="tm-less" type="button">−30 s</button><button id="tm-more" type="button">+30 s</button></div>
      </div>
      <div id="tm-ctl" class="tm-ctl"><button id="tm-go" type="button" class="tm-go">Start</button><button id="tm-reset" type="button">Reset</button></div>
      <div id="tm-clock" class="tm-clock" hidden></div>
      <p id="tm-note" class="muted tm-note"></p>
      <button id="tm-show" type="button" class="link-btn tm-show"></button>
      <div class="tm-lesson">
        <div class="pop-title">Lesson bar</div>
        <button id="ls-go" type="button" class="ls-go"></button>
        <form id="ls-form" class="tm-lrow"><label>Ends at <input id="ls-end" type="time"></label><button type="submit">Set</button></form>
        <div id="ls-quick" class="tm-presets"><button type="button" data-lmin="30">30</button><button type="button" data-lmin="45">45</button><button type="button" data-lmin="60">60</button><button type="button" data-lmin="90">90</button><span>min from now</span></div>
        <p id="ls-note" class="tm-sub ls-note"></p>
        <button id="ls-show" type="button" class="link-btn tm-show" hidden>Show it to students</button>
        <button id="ls-clear" type="button" class="link-btn tm-away" hidden>Clear the lesson bar</button>
      </div>
    </div>

    <div id="more-pop" class="pop menu" hidden>
      <button id="paste-btn" type="button" hidden>Paste <span class="menu-note">Ctrl+V</span></button>
      <button id="insert-btn" type="button" class="host-only">Insert a picture or PDF…</button>
      <button id="rm-btn" type="button" class="host-only" role="menuitemcheckbox" aria-checked="false">reMarkable pen <span id="rm-status" class="menu-note"></span></button>
      <button id="rm-rotate" type="button" class="host-only sub" hidden>Rotate the reMarkable page</button>
      <button id="stu-pic-btn" type="button" hidden>Add a picture…</button>
      <button id="pdf-btn" type="button">Save all pages as a PDF</button>
      <button id="save-btn" type="button">Save this page as a picture</button>
      <button id="clear-mine-btn" type="button">Clear my writing</button>
      <button id="clear-btn" type="button" class="host-only danger">Clear all writing on this page</button>
    </div>


    <aside id="live-panel" class="live-panel host-only" aria-label="Shared tab" hidden>
      <div class="lp-head">
        <h2>Shared tab</h2>
        <span id="lp-name" class="lp-name"></span>
        <button id="lp-close" type="button" class="x" aria-label="Hide the shared tab panel">×</button>
      </div>
      <div id="lp-stage" class="lp-stage">
        <video id="lp-video" muted playsinline></video>
        <img id="lp-still" alt="" hidden>
        <div id="lp-crop" class="lp-crop" role="application" aria-label="The part your students see">
          <i data-h="nw"></i><i data-h="n"></i><i data-h="ne"></i><i data-h="e"></i><i data-h="se"></i><i data-h="s"></i><i data-h="sw"></i><i data-h="w"></i>
        </div>
      </div>
      <p id="lp-note" class="muted lp-note"></p>
      <div class="lp-row">
        <button id="lp-whole" type="button" class="chip">Whole tab</button>
        <button id="lp-stop" type="button" class="chip lp-stop">Stop sharing</button>
        <button id="lp-open" type="button" class="chip">Open the page</button>
        <button id="lp-again" type="button" class="chip lp-again" hidden>Share a tab</button>
      </div>
      <label class="lp-link">Link <input id="lp-url" type="url" placeholder="The tab's link, so Share again can open it" autocomplete="off" spellcheck="false"></label>
    </aside>

    <aside id="panel" class="panel host-only" aria-label="Students" hidden>
      <div class="panel-head">
        <h2>Students</h2>
        <button id="panel-close" type="button" class="x" aria-label="Hide the students panel">×</button>
      </div>
      <div class="invite-box">
        <p>Room <strong id="room-code"></strong>. Send this link to your student:</p>
        <div class="invite-row">
          <input id="invite-link" readonly aria-label="Invite link">
          <button id="copy-btn" type="button" class="chip">Copy</button>
        </div>
      </div>
      <ul id="roster" class="roster"></ul>
      <p id="roster-empty" class="muted">No students yet.</p>
      <button id="bring-all" type="button" class="wide">Bring everyone to my view</button>
      <button id="follow-all" type="button" class="wide follow-all">Lock everyone to my view</button>
      <label class="toggle ptr-toggle"><input type="checkbox" id="show-ptrs"> See students' mouse pointers</label>

      <section id="ctl" class="ctl" hidden>
        <h3 id="ctl-title" class="ctl-head"></h3>
        <div class="ctl-card">
          <div class="ctl-label">Tool</div>
          <div id="ctl-tools" class="seg"></div>
          <div class="ctl-label">Color</div>
          <div id="ctl-colors" class="swatches small"></div>
          <div class="ctl-label">Thickness</div>
          <div id="ctl-sizes" class="seg"></div>
        </div>
        <div class="ctl-card">
          <div class="ctl-label">Together</div>
          <label class="toggle"><input type="checkbox" id="ctl-follow"> Follow me (lock their view to mine)</label>
          <label class="toggle"><input type="checkbox" id="ctl-share"> Write as <span id="ctl-share-name"></span></label>
        </div>
        <div class="ctl-card">
          <div class="ctl-label">Limits</div>
          <label class="toggle"><input type="checkbox" id="ctl-locktools"> Lock their tools</label>
          <label class="toggle"><input type="checkbox" id="ctl-lockview"> Lock their view (only you move it)</label>
          <label class="toggle"><input type="checkbox" id="ctl-paused"> Pencils down (pause their pen)</label>
          <label class="toggle"><input type="checkbox" id="ctl-carduse"> They can open and resize cards</label>
        </div>
        <div class="ctl-card">
          <div class="ctl-label">Actions</div>
          <div class="ctl-actions">
            <button id="ctl-jump" type="button">Find them on the board</button>
            <button id="ctl-bring" type="button">Bring to my view</button>
            <button id="ctl-clear" type="button">Clear their writing on this page</button>
            <button id="ctl-remove" type="button" class="danger">Remove from class</button>
          </div>
        </div>
        <p class="muted small-print">Drag a student's name tab to move their view. Drag a corner to zoom them in or out.</p>
      </section>
    </aside>


    <div id="overlay" class="overlay" hidden>
      <div class="overlay-card" role="alertdialog" aria-labelledby="ov-title" aria-describedby="ov-text">
        <div class="spinner" id="ov-spin" aria-hidden="true"></div>
        <h2 id="ov-title"></h2>
        <p id="ov-text"></p>
        <button id="ov-btn" type="button" class="btn" hidden></button>
        <button id="ov-btn2" type="button" class="btn btn-outline ov-btn2" hidden></button>
      </div>
    </div>
    <input id="insert-file" type="file" accept="image/*,.heic,.heif,application/pdf,.pdf" multiple hidden>
    <input id="stu-pic-file" type="file" accept="image/*,.heic,.heif" multiple hidden>
    <div id="rm-cursor" class="rm-cursor" hidden></div>
    <div id="toast" class="toast" role="status" aria-live="polite" hidden></div>
  `;
export const studentLink = code => new URL(`classroom.html?room=${code}`, location.href).href;

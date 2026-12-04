// Copies the design lab's app-window CSS into src/lab.css, verbatim. Run after changing the lab:
//   node packages/design-system/scripts/copy-lab.mjs
// Each block is found by its first and last lines, not by line numbers, so the lab can grow without breaking the copy
// (the user, 2026-11-29: the old fixed line ranges went stale and lab.css was edited by hand in #64 and #65).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(import.meta.dirname, "../../..");
const page = readFileSync(join(root, "docs/design/ion-design-lab.html"), "utf8").split("\n");
const lab = page.slice(
  0,
  page.findIndex((l) => l.includes("</style>")),
);

// The blocks of the lab's CSS that style the app window: [first line starts with, last line starts with, what they
// hold], in the lab's order but for the palette. The first marker must be on one line only; the last is the first line
// at or after it that starts with it. A line an earlier block took (kbd, .pempty inside the palette) isn't copied twice.
const BLOCKS = [
  [":focus-visible{", "@media (prefers-reduced-motion: reduce){", "general (buttons, focus, icons, spinner)"],
  [".brand{", ".brand i{", "brand wordmark"],
  ["/* window */", ".tree .x{", "window, rail, chats sidebar, chat, empty state, tools"],
  [
    "/* ions (agent layer) */",
    "@media (prefers-reduced-motion: reduce){.typing i,",
    "ions: panel, ion chat, bubbles, thread links, quick replies",
  ],
  [
    ".settings{",
    ".btn.bad{",
    "settings: nav, groups, rows, switches, ion page, agent and colour pickers; a bad button",
  ],
  ["/* new-ion card */", ".ir .nw{", "ions: new-ion card, notes"],
  ["kbd{", "kbd{", "keys (kbd)"],
  [".pempty{", ".pempty{", "empty lists"],
  ["/* chips, project picker, stats */", ".spk rect.z{", "chips, project picker"],
  ["/* activity */", ".pban .g{", "activity: its row, upcoming and recent runs, pause all"],
  ["/* project menu */", ".head .hname{", "project menu"],
  [".fin{", ".fin:focus{", "form fields"],
  [".fl{", ".fl{", "field labels"],
  [".seg{", ".seg .lucide{", "segmented control"],
  [".btn[disabled]{", ".btn[disabled]{", "disabled button"],
  [".ihead .pwrap{margin-left:14px}", ".chief .wd{", "ions: ion chief tile"],
  [".route{", ".route .why{", "ions: route card"],
  ["/* scalable ions panel */", ".stack .more{", "ions: scalable panel rows"],
  [".nb{", ".nb{", "count badge"],
  [".star{", ".star.on .lucide{", "ions: star"],
  [".stari{", ".stari.sm{", "starred project"],
  [".chief .nb{", ".utag::before{", "ions: needs pinned atop ion chief"],
  [".pinl{", ".pmenu .nb+.ck{", "pins, await (hidden), project menu search"],
  [".nic{", ".seg.sm button{", "notification icons; segmented control, small"],
  ["/* ===== media ===== */", ".aic{", "media: code blocks"],
  [
    ".inchat{",
    ".task:has(.tw) .ib{",
    "panel: in this chat (.inchat), its label (.lh2), media rows (.mrow); tasks",
  ],
  [".pins.mini{", ".pinh .ib{", "ions: needs strip, collapsed"],
  ["/* brain picker */", ".wsrc{", "brain picker; work"],
  ["/* suggestions: ", ".sugg .done .lucide{", "ions: suggestion cards"],
  [".srow .val .ebars{", ".srow .val .ebars{", "settings: effort bars in a value"],
  [".slot{", ".slot .lucide{", "settings: ion's model slots"],
  [".val .bsep{", ".val .bsep{", "settings: model separator"],
  [
    ".trow{",
    "@media (max-width:1100px){",
    "settings: tools rows, agents' status, stacked rows; Tools tabs, events and their hooks, menus; the sandbox's items",
  ],
  [".arow,.drow{", ".arow,.drow{", "activity: rows"],
  [
    "/* project ions */",
    ".chip.mono,.mono{",
    "ions: project ion rows, a thread open beside its ion's chat; routines' instructions",
  ],
  ["/* the frame: ", ".side,.ipanel{", "the frame: the top strip, each screen inside it; the sidebar hidden"],
  ["/* queued messages: ", ".qline .ib .lucide{", "queued messages above the message box"],
  [
    "/* the question box (the user, 2026-11-30)",
    ".cbox.locked textarea,",
    "the question box above the message box and in ion chief's thread; the message box locked while it waits",
  ],
  ["/* settings: General's chats at once", ".keys{", "settings: chats at once, times, a shortcut's keys"],
  [
    '/* the message box\'s "/" and "@"',
    ".stools{",
    "the message box's / and @ menu, picks as chips; a server's tools",
  ],
  [
    "/* settings: Memory: ",
    ".head .todos{",
    "settings: Memory (whose, search, rows, a file, history, to-dos); ion chief's open to-dos",
  ],
  ["/* first run (Plan 21)", ".ffolder{", "the first run: your agents, pick a folder, ask (Plan 21)"],
  // Out of the lab's order: the palette's search box (.pin) must come after the pinned needs' .pin to win in the app.
  ["/* search palette */", ".pfoot .sp{", "search palette (Plan 21 Task 4: the app's Search)"],
  [
    "/* Plan 21 Task 4: Settings' More",
    "@media (max-width:1180px){",
    "Settings' More; a chat beside its ion in a narrow window (Plan 21 Task 4)",
  ],
];

// Lab lines the app doesn't take from here: the lab's page scroller, and the access pill, which the app ships in
// apps/desktop/src/app.css.
const SKIP = [".scroller", "/* The access pill", ".apill.full"];

function find([from, to, what]) {
  const starts = lab.flatMap((l, i) => (l.startsWith(from) ? [i] : []));
  if (starts.length !== 1)
    throw new Error(`"${from}" (${what}) is on ${starts.length} lines of the lab, not one`);
  const end = lab.findIndex((l, i) => i >= starts[0] && l.startsWith(to));
  if (end < 0) throw new Error(`no "${to}" after "${from}" (${what}) in the lab`);
  return { a: starts[0], b: end, what };
}

/** lab.css as the lab has it now. */
export function labCss() {
  const out = [
    "/*",
    "  The design lab's app window (docs/design/ion-design-lab.html), copied verbatim by scripts/copy-lab.mjs: every",
    "  rule below is the lab's, in the lab's order but the search palette, last so its .pin wins. Only the block at the",
    '  end ("app: not in the lab") is ion\'s own. Change the lab, then copy again.',
    "*/",
    "",
  ];
  const taken = new Set();
  for (const { a, b, what } of BLOCKS.map(find)) {
    out.push(`/* lab: ${what} */`);
    for (let i = a; i <= b; i++) {
      if (taken.has(i) || SKIP.some((s) => lab[i].startsWith(s))) continue;
      taken.add(i);
      out.push(lab[i]);
    }
    out.push("");
  }
  out.push(
    "/* app: not in the lab */",
    '/* A short line part that mustn\'t break at its hyphen ("Needs sign-in" read "sign- / in" at 900 wide; tour 2026-11-29). */',
    ".trow .s .part.nw{white-space:nowrap}",
    "/* The lab draws the app as a picture on a page; the app fills its own window. */",
    ".win{min-width:0;width:100vw;height:100vh;border-radius:0;border:0;box-shadow:none}",
    "/* The window's own red, yellow and green buttons sit in the rail's top strip (Tauri trafficLightPosition). */",
    ".lights:empty{height:11px}",
    "",
  );
  return out.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(import.meta.dirname, "../src/lab.css"), labCss());
}

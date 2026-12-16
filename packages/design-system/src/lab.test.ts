import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { labCss } from "../scripts/copy-lab.mjs";

const here = import.meta.dirname;
const lab = readFileSync(join(here, "lab.css"), "utf8");
const page = readFileSync(join(here, "../../../docs/design/ion-design-lab.html"), "utf8");

// Plan 08: the app's look is the design lab's, copied, not redrawn.
describe("lab.css", () => {
  // The user, 2026-12-03: the native thinking bubble rendered without dots.
  it("includes the thinking dots, animation and reduced-motion styles", () => {
    expect(lab).toContain(".typing i{");
    expect(lab).toContain(".typing i:nth-child(3){animation-delay:.4s}");
    expect(lab).toContain("@keyframes blink");
    expect(lab).toContain("@media (prefers-reduced-motion: reduce){.typing i,");
  });
  it("holds the lab's rules for every part of the app window", () => {
    const selectors = [
      // Tour, 2026-11-29: a key's name (Needs a key: X) read in the app's own font; the lab's .mono was missing.
      ".chip.mono,.mono{",
      ".win{",
      // The user, 2026-11-29: what's allowed past ion's sandbox for a chat, one line each in its side panel.
      ".allowed{",
      ".alw{",
      // The question box (the user, 2026-11-30): its options, its typed answer, and the message box locked.
      ".qbox{",
      ".qopt{",
      ".qtype{",
      ".cbox.locked textarea,",
      ".rail{",
      ".rb{",
      ".side{",
      ".shead{",
      ".proj{",
      ".grp{",
      ".gl{",
      ".r{",
      ".r .tt{",
      ".r .tm{",
      ".spin{",
      ".chat{",
      ".head{",
      ".split{",
      ".convo{",
      ".msgs{",
      ".u{",
      ".a{",
      ".foot{",
      ".await{",
      ".cbox{",
      ".cbox.big{",
      ".pill{",
      ".send{",
      ".tools{",
      ".ttabs{",
      ".fh{",
      ".ln{",
      ".tree{",
      ".empty{",
      ".work{",
      ".wh{",
      ".ws{",
      ".bpop{",
      ".bp-row{",
      ".cblock{",
      ".ch{",
      ".pmenu{",
    ];
    for (const sel of selectors) expect(lab.includes(sel), sel).toBe(true);
  });

  // The user, 2026-11-29: copy-lab's fixed line ranges went stale as the lab grew, so lab.css was edited by hand (#64,
  // #65). The script finds each block by its first and last lines now, and its copy must be this file, byte for byte.
  it("is what copy-lab makes from the lab today", () => {
    expect(labCss()).toBe(lab);
  });

  // Cloud handoff, 2026-12-04: the narrow tour clipped long trade-offs behind an ellipsis.
  it("wraps question trade-offs and scrolls the chat's option list when it gets tall", () => {
    const option = lab.match(/\.qopt \.why\{([^}]+)\}/)?.[1];
    expect(option).toContain("overflow-wrap:anywhere");
    expect(option).not.toMatch(/nowrap|ellipsis/);
    expect(lab).toMatch(/\.foot \.qopts\{[^}]*max-height:[^;]+;overflow-y:auto/);
  });

  it("copies each rule exactly as the lab has it", () => {
    const copied = lab.slice(0, lab.indexOf("/* app: not in the lab */"));
    // A whole rule on one line: starts like a selector, holds a "{", ends with "}".
    const rules = copied
      .split("\n")
      .map((l) => l.trimEnd())
      .filter((l) => /^[.@a-z]/.test(l) && l.includes("{") && l.endsWith("}"));
    expect(rules.length).toBeGreaterThan(100);
    for (const r of rules) expect(page.includes(r.trim()), r).toBe(true);
  });

  it("only changes what makes the lab's picture a real window", () => {
    const own = lab.slice(lab.indexOf("/* app: not in the lab */"));
    expect(own).toMatch(
      /\.win\{min-width:0;width:100vw;height:100vh;border-radius:0;border:0;box-shadow:none\}/,
    );
  });

  // Tour, 2026-11-21: the Agents chip ("Also loads its own") made its row taller than the others.
  it("keeps an Agents row the same height with a chip in it", () => {
    expect(lab).toMatch(/\.hrow \.chip\{[^}]*padding:0 8px;line-height:18px/);
    // And a Tools row's chip ("From Claude Code" in Import's preview).
    expect(lab).toMatch(/\.trow \.tname\+\.chip\{[^}]*padding:0 8px;line-height:18px/);
  });

  // Plan 24 Task 7 live check, 2026-11-29: security-guidance's "Edit|Write|MultiEdit|NotebookEdit · runs Python · …
  // uses your Claude account" ran under its switch in Settings → Tools → Hooks: the " · " between a part's uses took
  // their nowrap, so the line had nowhere to break.
  it("lets a part's line break between what it uses", () => {
    for (const css of [lab, page]) expect(css).toContain(".trow .s .use::before{white-space:normal}");
  });

  // Plan 24 Task 7 tour, 2026-11-29: at 900×700 a catalog's header broke "superpowers-marketplace" and its source over
  // two lines each; the name and commit stay whole, the source is cut short.
  it("keeps a catalog's header on one line", () => {
    const rule =
      ".srow.ev.cat .g{white-space:nowrap;min-width:0}.srow.ev.cat .g .s{overflow:hidden;text-overflow:ellipsis;min-width:0}.srow.ev.cat .g .mono{flex-shrink:0}";
    for (const css of [lab, page]) expect(css).toContain(rule);
  });

  // Tour, 2026-11-21: each Tools row sized its own actions, so the agents' faces sat at a different place per row.
  it("lines up the agents' faces on every Tools row", () => {
    expect(lab).toMatch(/\.trow \.acts2\{[^}]*justify-content:flex-end;min-width:150px/);
  });

  // The user, 2026-11-21 (Plan 19): Settings → Memory, between Ions and Tools, drawn in the lab first (renderMemory).
  it("holds the lab's Memory page: whose, rows, a file, its history, to-dos, and ion chief's count", () => {
    for (const sel of [
      ".mscope{",
      ".trow .mby{",
      ".mhead{",
      ".mtext{",
      ".srow .when{",
      ".mfold{",
      ".head .todos{",
      // Task review, 2026-11-22: the switch's icon, named on hover.
      ".msee{",
    ])
      expect(lab.includes(sel), sel).toBe(true);
    expect(page).toContain("function renderMemory(){");
    const nav = page.slice(
      page.indexOf('<nav class="snav">'),
      page.indexOf("</nav>", page.indexOf('<nav class="snav">')),
    );
    // Dec 16 native tour: Ions and Connected Apps are first-level settings.
    const at = (id: string) => nav.indexOf(`data-snav="${id}"`);
    expect(at("harness")).toBeLessThan(at("memory"));
    expect(at("memory")).toBeLessThan(nav.indexOf("data-smore"));
    expect(at("ions")).toBeGreaterThan(at("memory"));
    expect(at("tools")).toBeGreaterThan(at("ions"));
    expect(at("tools")).toBeLessThan(nav.indexOf("data-smore"));
    for (const id of ["notif", "keys"]) {
      expect(nav.indexOf("data-smore")).toBeLessThan(at(id));
      expect(nav).toMatch(new RegExp(`data-snav="${id}" data-tucked hidden`));
    }
  });

  // Plan 21 Task 4 (Task 3's tour, 2026-11-24): at 900×700 the Ions screen with a chat open beside its ion gave the chat
  // ~100 px, one word per line. In a narrow window the ions list steps aside while a chat is open beside.
  it("gives a chat open beside its ion room in a narrow window", () => {
    expect(lab).toMatch(
      /@media \(max-width:1180px\)\{\.ions:has\(\.ichat\.peek\)\{grid-template-columns:minmax\(0,1fr\)\}\.ions:has\(\.ichat\.peek\) \.ipanel\{display:none\}\}/,
    );
  });

  // Plan 21 Task 4: the app's Search is the lab's palette.
  it("holds the lab's Search palette and Settings' More", () => {
    for (const sel of [".pal{", ".pbox{", ".pin{", ".pres{", ".pg{", ".pr{", ".pfoot{", ".snav .smore{"])
      expect(lab.includes(sel), sel).toBe(true);
  });
});

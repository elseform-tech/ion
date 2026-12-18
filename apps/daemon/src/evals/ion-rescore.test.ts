import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { shortOf } from "./ion-score.js";
import { statusWhy } from "./ion-score-state.js";
import { ION_CASES } from "./ion-cases.js";
import { pmWhy, scorePm, withAsked } from "./ion-score-pm.js";
import { summary, type Row } from "./ion-measures.js";

/**
 * Re-scores the project-management rows of an ion evals JSON with the grader as it is now (Plan 26 Task 2,
 * 2026-11-30): each row keeps the records its truth came from, so a grader fix re-scores exactly, with no model.
 * Run: `ION_PM_RESCORE=<file.json> pnpm --filter @ion/daemon exec vitest run src/evals/ion-rescore.test.ts`.
 */
const FILE = process.env.ION_PM_RESCORE;

/** One row scored again (false: it kept no records, or its truth needs ones it didn't keep). */
function rescored(row: Row): boolean {
  const c = ION_CASES.find((x) => x.id === row.id);
  if (!c?.expect.pm || !row.pmState || row.result === "error") return false;
  const s = { ...row.pmState, now: new Date(row.pmState.now) };
  const truth = c.expect.pm(s);
  // A truth read after the turn needs the records the run kept then; a row without them stays as scored.
  if (truth.after && !row.pmAfter) return false;
  const after = row.pmAfter && { ...row.pmAfter, state: { ...row.pmAfter.state, now: s.now } };
  const pm = scorePm(withAsked(s, c), truth, c.to, after ? { reply: row.reply, after } : row.reply);
  const why = pmWhy(pm);
  // A run that failed for another reason (a write, a chat started) stays failed.
  const other = row.result === "fail" && !row.why.startsWith("invents") && !row.why.startsWith("misses");
  Object.assign(row, { pm, ...(other ? {} : { result: why ? "fail" : "pass", why }) });
  return true;
}

// Re-run all move, scope and reply checks only for deterministic brief cases.
function rescoreBrief(row: Row) {
  if (!["brief", "continuity"].includes(row.measure) || !row.move || row.wrote.length || row.outside.length)
    return;
  if (row.result !== "pass" && !(row.result === "fail" && row.why.startsWith("the brief lacks "))) return;
  const c = ION_CASES.find((item) => item.id === row.id);
  if (!c?.expect.briefHas || c.expect.graded || c.expect.followUp) return;
  const why = shortOf(c, { ...row, move: row.move });
  Object.assign(row, { result: why ? "fail" : "pass", why });
}

// statusWhy is the last check on status rows. Retain all earlier failures and ungraded attempts.
function rescoreStatus(row: Row) {
  if (row.measure !== "status" || row.wrote.length || row.outside.length) return;
  if (row.result !== "pass" && !(row.result === "fail" && row.why.startsWith("names "))) return;
  const c = ION_CASES.find((x) => x.id === row.id);
  if (!c?.expect.status || c.expect.followUp) return;
  const why = statusWhy(c, row.reply);
  Object.assign(row, { result: why ? "fail" : "pass", why });
}

describe.skipIf(!FILE)("re-score project-management rows", () => {
  it("re-scores every row that kept its records", () => {
    const report = JSON.parse(readFileSync(FILE!, "utf8")) as { agent: string; runs: number; rows: Row[] }[];
    const n = report.flatMap((r) => r.rows).filter(rescored).length;
    expect(n).toBeGreaterThan(0);
    for (const entry of report) {
      if (process.env.ION_STATUS_RESCORE === "1") entry.rows.forEach(rescoreStatus);
      if (process.env.ION_BRIEF_RESCORE === "1") entry.rows.forEach(rescoreBrief);
      refresh(entry);
    }
    expect(FILE).toMatch(/\.json$/);
    writeFileSync(FILE!.replace(/\.json$/, ".rescored.json"), `${JSON.stringify(report, null, 2)}\n`);
  });
});

// 2026-12-17: regraded rows still carried stale totals into ion-bars.
function refresh(entry: { agent: string; runs: number; rows: Row[] }) {
  expect(entry.rows).toHaveLength(entry.runs);
  const ids = new Set(entry.rows.map((row) => row.id));
  const runs = Math.max(...entry.rows.map((row) => row.run)) + 1;
  const attempts = new Set(entry.rows.map((row) => JSON.stringify([row.id, row.run])));
  expect(attempts.size).toBe(entry.rows.length);
  expect(entry.rows).toHaveLength(ids.size * runs);
  expect(entry.rows.every((r) => r.agent === entry.agent && Number.isInteger(r.run) && r.run >= 0)).toBe(
    true,
  );
  Object.assign(entry, summary(entry.agent, entry.rows, runs));
}

it("recomputes stale measures and keeps missing attempts out of the pass count", () => {
  const row: Row = {
    agent: "opencode",
    id: "next",
    measure: "next",
    run: 0,
    steps: [],
    ms: 1,
    tokens: 2,
    result: "pass",
    why: "",
    move: "answer",
    reply: "",
    threads: [],
    stray: [],
    wrote: [],
    outside: [],
    briefs: [],
    pm: { found: 1, total: 1, complete: true, clean: true, missing: [], inventions: [] },
  };
  const error: Row = { ...row, result: "error", run: 1 };
  const report = {
    agent: row.agent,
    runs: 3,
    rows: [row, error, { ...error, run: 2 }],
    measures: { next: { inventions: 2 } },
  };
  expect(() => refresh({ ...report, rows: [row] })).toThrow();
  refresh(report);
  expect(report.measures.next).toMatchObject({ casesPassed: "0/1", inventions: 0, noAnswer: 2, correct: 1 });
  expect(report.rows.map((r) => r.result)).toEqual(["pass", "error", "error"]);
});

import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ION_CASES } from "./ion-cases.js";
import { type PmAfter, pmWhy, scorePm, withAsked } from "./ion-score-pm.js";
import type { PmState } from "./ion-truth-pm.js";

/**
 * Re-scores the project-management rows of an ion evals JSON with the grader as it is now (Plan 26 Task 2,
 * 2026-11-30): each row keeps the records its truth came from, so a grader fix re-scores exactly, with no model.
 * Run: `ION_PM_RESCORE=<file.json> pnpm --filter @ion/daemon exec vitest run src/evals/ion-rescore.test.ts`.
 */
const FILE = process.env.ION_PM_RESCORE;

type Row = {
  id: string;
  result: string;
  why: string;
  reply: string;
  pmState?: PmState;
  pmAfter?: PmAfter;
  pm?: unknown;
};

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

describe.skipIf(!FILE)("re-score project-management rows", () => {
  it("re-scores every row that kept its records", () => {
    const report = JSON.parse(readFileSync(FILE!, "utf8")) as { rows: Row[] }[];
    const n = report.flatMap((r) => r.rows).filter(rescored).length;
    writeFileSync(FILE!.replace(/\.json$/, ".rescored.json"), `${JSON.stringify(report, null, 2)}\n`);
    expect(n).toBeGreaterThan(0);
  });
});

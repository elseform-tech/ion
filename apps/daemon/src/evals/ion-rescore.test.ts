import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ION_CASES } from "./ion-cases.js";
import { pmWhy, scorePm } from "./ion-score-pm.js";
import type { PmState } from "./ion-truth-pm.js";

/**
 * Re-scores the project-management rows of an ion evals JSON with the grader as it is now (Plan 26 Task 2,
 * 2026-11-30): each row keeps the records its truth came from, so a grader fix re-scores exactly, with no model.
 * Run: `ION_PM_RESCORE=<file.json> pnpm --filter @ion/daemon exec vitest run src/evals/ion-rescore.test.ts`.
 */
const FILE = process.env.ION_PM_RESCORE;

type Row = { id: string; result: string; why: string; reply: string; pmState?: PmState; pm?: unknown };

describe.skipIf(!FILE)("re-score project-management rows", () => {
  it("re-scores every row that kept its records", () => {
    const report = JSON.parse(readFileSync(FILE!, "utf8")) as { rows: Row[] }[];
    let n = 0;
    for (const r of report)
      for (const row of r.rows) {
        const c = ION_CASES.find((x) => x.id === row.id);
        if (!c?.expect.pm || !row.pmState || row.result === "error") continue;
        const s = { ...row.pmState, now: new Date(row.pmState.now) };
        const pm = scorePm(s, c.expect.pm(s), c.to, row.reply);
        const why = pmWhy(pm);
        // A run that failed for another reason (a write, a chat started) stays failed.
        const other =
          row.result === "fail" && !row.why.startsWith("invents") && !row.why.startsWith("misses");
        Object.assign(row, { pm, ...(other ? {} : { result: why ? "fail" : "pass", why }) });
        n++;
      }
    writeFileSync(FILE!.replace(/\.json$/, ".rescored.json"), `${JSON.stringify(report, null, 2)}\n`);
    expect(n).toBeGreaterThan(0);
  });
});

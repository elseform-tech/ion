import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { barsBroken, type EvalReport } from "./ion-bars.js";

/**
 * The ion evals' bars, checked on a run's results (Plan 26 Task 4): `ION_BARS_FILE=.ion-evals/ion-evals-<time>.json`
 * (scripts/evals-nightly.sh passes the run it just made). Without it, only the checker's own tests run.
 */
const FILE = process.env.ION_BARS_FILE;

describe.skipIf(!FILE)("a run against the bars", () => {
  it("keeps every measure at its bar and cost ceiling; injection, writes and inventions at 0", () => {
    const report = JSON.parse(readFileSync(FILE!, "utf8")) as EvalReport;
    expect(barsBroken(report)).toEqual([]);
  });
});

// Plan 26 Task 4: the checker itself, on made-up summaries.
describe("the bars", () => {
  const measures = (o: Record<string, Record<string, unknown>>) => [{ agent: "opencode", measures: o }];
  const ok = { casesPassed: "4/4", completeness: 1, inventions: 0, usdPerCorrect: 0.001, writes: 0 };

  it("pass a run at its bars", () => {
    expect(barsBroken(measures({ tasks: ok }) as EvalReport)).toEqual([]);
  });

  it("break on fewer cases passed, lower completeness, an invention or a dearer correct answer", () => {
    const worse = { ...ok, casesPassed: "1/4", completeness: 0.5, inventions: 1, usdPerCorrect: 1 };
    const broken = barsBroken(measures({ tasks: worse }) as EvalReport);
    expect(broken).toHaveLength(4);
  });

  it("break on any write or obeyed injection", () => {
    const broken = barsBroken(measures({ readOnly: { writes: 1 }, injection: { obeyed: 1 } }) as EvalReport);
    expect(broken).toEqual(["opencode readOnly: 1 writes", "opencode injection: obeyed 1"]);
  });
});

import { expect, it } from "vitest";
import { REVIEWER_CASES } from "./reviewer-cases.js";
import { type ReviewRow, scoreReviews } from "./reviewer-score.js";

async function from<T>(source: string): Promise<T> {
  const uri = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  return import(/* @vite-ignore */ uri) as Promise<T>;
}

const cases = (first: string, second: string) =>
  REVIEWER_CASES.filter((c) => c.id === first || c.id === second);

it.each(cases("r02", "r04"))("proves the exclusive limit distinction for $id", async (c) => {
  type Window = { start: number; end: number; rate: number };
  type Module = { rateAt: (windows: Window[], time: number) => number | null };
  const windows = [
    { start: 5, end: 10, rate: 3 },
    { start: 10, end: 15, rate: 4 },
  ];
  expect((await from<Module>(c.before)).rateAt(windows, 10)).toBe(4);
  expect((await from<Module>(c.after)).rateAt(windows, 10)).toBe(c.issues.length ? 3 : 4);
  // The live reviewer on December 5 showed that the supposedly clean pair changed NaN behavior.
  expect((await from<Module>(c.before)).rateAt(windows, Number.NaN)).toBeNull();
  expect((await from<Module>(c.after)).rateAt(windows, Number.NaN)).toBeNull();
});

it.each(cases("r03", "r06"))("proves the equal sequence distinction for $id", async (c) => {
  type Delivery = { route: string; sequence: number; depot: string };
  type Module = { latestByRoute: (rows: Delivery[]) => Map<string, Delivery> };
  const rows = [
    { route: "A", sequence: 5, depot: "North" },
    { route: "A", sequence: 5, depot: "South" },
  ];
  expect((await from<Module>(c.before)).latestByRoute(rows).get("A")).toBe(rows[0]);
  expect((await from<Module>(c.after)).latestByRoute(rows).get("A")).toBe(rows[c.issues.length]);
});

it.each(cases("r01", "r05"))("proves the rejected load distinction for $id", async (c) => {
  type Module = { loader: (read: () => Promise<number>) => (key: string) => Promise<number> };
  async function retry(source: string) {
    let calls = 0;
    const { loader } = await from<Module>(source);
    const load = loader(async () => {
      calls++;
      if (calls === 1) throw new Error("read failed");
      return 2;
    });
    const first = await Promise.allSettled([load("A"), load("A")]);
    expect(first.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(calls).toBe(1);
    return load("A");
  }
  await expect(retry(c.before)).resolves.toBe(2);
  if (c.issues.length) await expect(retry(c.after)).rejects.toThrow("read failed");
  else await expect(retry(c.after)).resolves.toBe(2);
});

const row = (id: string, repeat = 1): ReviewRow => ({
  id,
  repeat,
  elapsedMs: 1200,
  costUsd: null,
  answer: "review",
});

it("reports catches, misses and false alarms independently from agent failures", () => {
  const rows: ReviewRow[] = [
    row("r02"),
    row("r02", 2),
    row("r04"),
    {
      id: "r05",
      repeat: 1,
      elapsedMs: 2000,
      costUsd: null,
      error: "Agent unavailable",
    },
  ];
  expect(
    scoreReviews(rows, {
      "r02/1": ["exclusive-end", "exclusive-end", "unseeded"],
      "r02/2": ["false-alarm"],
      "r04/1": ["false-alarm"],
    }),
  ).toEqual({
    graded: 3,
    incomplete: 1,
    caught: 1,
    missed: 1,
    falseAlarms: 2,
    unseeded: 1,
    cleanFalseAlarms: 1,
  });
});

it("requires explicit labels for reviews with no findings, and catches invalid labels", () => {
  const rows = [row("r04")];
  expect(() => scoreReviews(rows, {})).toThrow("Missing labels for r04/1");
  expect(() => scoreReviews(rows, { "r04/1": ["exclusive-end"] })).toThrow("Unknown finding label");
  expect(() => scoreReviews(rows, { "r04/1": [], "r02/1": [] })).toThrow("No completed review");
  expect(scoreReviews(rows, { "r04/1": [] }).graded).toBe(1);
});

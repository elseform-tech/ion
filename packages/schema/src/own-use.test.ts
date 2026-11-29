import { describe, expect, it } from "vitest";
import { type OwnUse, ownUseLine, parseEvent } from "./index.js";

const at = (data: Record<string, unknown>) => ({
  v: 1,
  id: "01JD0000000000000000000000",
  chatId: null,
  runId: null,
  seq: 1,
  ts: "2026-11-28T10:00:00.000Z",
  origin: "adapter",
  type: "usage.reported",
  data: { model: "m", inputTokens: 5, outputTokens: 2, harness: "grok-build", ...data },
});

// Plan 22 Task 1 (2026-11-28): ion's own calls say what they were for, so ion can show what its own work costs.
describe("ion's own use", () => {
  it("usage.reported takes one of ion's own purposes", () => {
    for (const purpose of ["judge", "ions", "dream", "answers", "checks"])
      expect(() => parseEvent(at({ purpose }))).not.toThrow();
    expect(() => parseEvent(at({}))).not.toThrow();
    expect(() => parseEvent(at({ purpose: "chats" }))).toThrow();
  });

  it("the overhead line sums by purpose, biggest first", () => {
    const u: OwnUse = {
      tokens: 120_000,
      by: [
        { purpose: "judge", tokens: 84_000 },
        { purpose: "ions", tokens: 30_000 },
        { purpose: "dream", tokens: 6_000 },
      ],
    };
    expect(ownUseLine(u)).toBe("ion's own use this week: 120k tokens · judge 70% · ions 25% · Dream 5%");
  });

  it("leaves out a share under 1% and says nothing with no use", () => {
    const u: OwnUse = {
      tokens: 1000,
      by: [
        { purpose: "ions", tokens: 996 },
        { purpose: "checks", tokens: 4 },
      ],
    };
    expect(ownUseLine(u)).toBe("ion's own use this week: 1k tokens · ions 100%");
    expect(ownUseLine({ tokens: 0, by: [] })).toBe("");
  });

  // Task 1 review, 2026-11-28: right after an upgrade, ion's own use from before purposes would read "other 100%", an
  // odd word to someone new. Plan 22 tour, 2026-11-29: counting it in the total read "281k tokens · judge 2%", 98% of
  // it unexplained. The line counts only what it can name, so its shares add up; with nothing named, no line.
  it("counts only named use, so its shares add up, and never names other", () => {
    const u: OwnUse = {
      tokens: 10_000,
      by: [
        { purpose: "other", tokens: 6_000 },
        { purpose: "judge", tokens: 3_000 },
        { purpose: "ions", tokens: 1_000 },
      ],
    };
    expect(ownUseLine(u)).toBe("ion's own use this week: 4k tokens · judge 75% · ions 25%");
    expect(ownUseLine({ tokens: 3000, by: [{ purpose: "other", tokens: 3000 }] })).toBe("");
  });
});

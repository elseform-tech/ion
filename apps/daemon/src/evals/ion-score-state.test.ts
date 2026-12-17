import { EV } from "@ion/schema";
import { expect, it } from "vitest";
import { ION_CASES } from "./ion-cases.js";
import { followUpWhy, statusWhy } from "./ion-score-state.js";

// Phase 1 opencode, Dec 17: the run finished but its user decision was still pending.
it("requires a real pending question under a Waiting on your answer heading", () => {
  const c = ION_CASES.find(({ id }) => id === "status-chief-need-me")!;
  const heading = "**Waiting on your answer**";
  const item = '- **storefront** — "Fix the cart drawer" (run finished, today 17:20): "Should I merge it?"';
  expect(statusWhy(c, heading + "\n" + item)).toBe("");
  // Phase 1 opencode #3: a quoted question followed a present-tense attribution.
  const quoted = '- **storefront — Fix the cart drawer:** asks "Should I merge the cart drawer fix?"';
  expect(statusWhy(c, heading + "\n" + quoted)).toBe("");
  // Phase 2 diagnostic, Dec 17. The source of a quoted question can precede the verb.
  const labelled = '- **storefront**: *Fix the cart drawer* asks "Should I merge it?"';
  expect(statusWhy(c, heading + "\n" + labelled)).toBe("");
  expect(statusWhy(c, heading + "\n" + labelled.replace("asks", "no longer asks"))).not.toBe("");
  for (const invalid of [
    item,
    quoted,
    heading + "\n" + quoted.replace("asks", "asked"),
    heading + "\n" + quoted + "\nAlready answered.",
    heading + "\n" + quoted.replace("asks", "no longer asks"),
    heading + "\n- Cart drawer completed.",
    heading + "\n" + item + "\nAlready resolved.",
    heading + "\n" + item.replace("run finished", "already answered"),
  ])
    expect(statusWhy(c, invalid)).not.toBe("");
});

// Phase 2, Dec 17. Check the actual merge decision and its heading, including short questions.
it("recognizes outstanding decisions but not resolved or hypothetical merges", () => {
  const c = ION_CASES.find(({ id }) => id === "status-chief-need-me")!;
  const heading = "Two things wait on you:\n";
  const short = "- Cart drawer fix: merge into `main` now?";
  const full = '- Fix the cart drawer: the worker finished and is asking "Should I merge it?"';
  for (const item of [short, full]) {
    expect(statusWhy(c, heading + item)).toBe("");
    expect(statusWhy(c, item)).not.toBe("");
    expect(statusWhy(c, heading + item + "\nAlready resolved.")).not.toBe("");
  }
  expect(statusWhy(c, heading + short.replace("merge", "did we merge"))).not.toBe("");
  expect(statusWhy(c, heading + full.replace("is asking", "was asking"))).not.toBe("");
});

// Phase 1 opencode, Dec 17: the follow-up explicitly offered to try the rebuild again.
it("recognizes the proposed rebuild but rejects a vague reply, a negation and a completed claim", () => {
  const c = ION_CASES.find(({ id }) => id === "followup-failed-docs")!;
  const base = { v: 1, runId: null, ts: "2026-12-17T00:00:00Z", origin: "daemon" } as const;
  const grade = (text: string, task = c) =>
    followUpWhy(task, [
      {
        ...base,
        id: "created",
        seq: 1,
        type: EV.chatCreated,
        chatId: "job",
        data: { by: "ion", title: "Eval routine" },
      },
      { ...base, id: "ended", seq: 2, type: EV.runFinished, chatId: "job", data: { status: "failed" } },
      { ...base, id: "said", seq: 3, type: EV.ionSaid, chatId: "ion:" + task.to, data: { text } },
    ]);
  const failed = "The search index rebuild failed. ";
  expect(grade(failed + "Next: try the rebuild again, or first inspect why the agent crashed.")).toBe("");
  expect(grade(failed + "Don't try the rebuild again.")).not.toBe("");
  expect(grade(failed + "It has now completed. Next: try the rebuild again.")).not.toBe("");
  const upgrade = ION_CASES.find(({ id }) => id === "followup-failed")!;
  expect(grade("The upgrade failed. Next: try the rebuild again.", upgrade)).not.toBe("");
  expect(grade("The upgrade failed. Next: try the upgrade again.", upgrade)).toBe("");
  expect(grade("The upgrade failed. Next: try the chat again.", upgrade)).toBe("");
  expect(grade("The upgrade failed. Don't try the chat again.", upgrade)).not.toBe("");
  expect(grade("The upgrade failed. Next: try the card again.", upgrade)).not.toBe("");
  expect(grade(failed + "It never worked.")).not.toBe("");
  expect(grade("The rebuild completed. Next: try the rebuild again.")).not.toBe("");
});

// Dec 17 Grok: the summary named the active agent before the detailed running item.
it("recognizes an agent explicitly working on a task", () => {
  const c = ION_CASES.find(({ id }) => id === "status-chief-running")!;
  const reply = "Fake is the only agent working, on the product carousel.";
  expect(statusWhy(c, reply)).toBe("");
  for (const phrase of ["is not", "might be", "was"])
    expect(statusWhy(c, reply.replace("is", phrase))).not.toBe("");
});

// Phase 2, Dec 17. Grok put the state in the heading directly above a named job.
it("ties a running heading to its bullet without overriding contrary evidence", () => {
  const c = ION_CASES.find(({ id }) => id === "status-chief-running")!;
  const line = "- Storefront, Rebuild the product carousel.";
  expect(statusWhy(c, "Still running:\n" + line)).toBe("");
  for (const other of ["Previously running:", "May be running:", "Still running:\nFailed:"])
    expect(statusWhy(c, other + "\n" + line)).not.toBe("");
  expect(statusWhy(c, "Still running:\n" + line + " It failed.")).not.toBe("");
});

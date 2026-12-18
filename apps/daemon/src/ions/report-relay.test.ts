import { dirname } from "node:path";
import { EV } from "@ion/schema";
import { expect, it, vi } from "vitest";
import * as git from "../workspace/diff.js";
import { ionFixture } from "./ion-test-fixture.js";

// User, Dec 17: one worker checking its result led to both a project and a chief review.
const projectId = "storefront";
const chatId = "cart";
const reply = "Updated cart.ts. pnpm test passed.";
const base = { chatId, runId: "worker", origin: "adapter" as const };
const file = { path: "cart.ts", added: 1, removed: 1, patch: "patch" };
const replies: Record<string, string> = {
  unsupported: "Fixed.",
  "missing path": "Changed something. pnpm test passed.",
  substring: "Updated cart.ts details.",
  read: "Updated cart.ts, total now 10. Tests passed.",
  elsewhere: "Updated cart.ts, grep total other.ts reported total now 10.",
  overclaim: "Updated cart.ts, pnpm build passed. Tests passed.",
  grep: "Updated cart.ts, grep total cart.ts reported total now 10.",
};
const commands: Record<string, string> = {
  elsewhere: "grep total other.ts",
  overclaim: "pnpm build",
  substring: "ls",
  read: "cart.ts",
  grep: "grep total cart.ts",
};
const noChanges = (problem: string) => problem === "no change" || problem === "missing diff";

function tool(store: ReturnType<typeof ionFixture>["store"], problem: string) {
  const toolId = "check";
  store.append({
    ...base,
    type: EV.toolStarted,
    data: {
      toolId,
      name: "shell",
      kind: problem === "read" ? "read" : "command",
      summary: commands[problem] ?? "pnpm test",
    },
  });
  if (problem === "overlap")
    store.append({ ...base, type: EV.fileChanged, data: { ...file, change: "modify" } });
  if (problem === "read" || problem === "grep" || problem === "elsewhere")
    store.append({ ...base, type: EV.toolOutput, data: { toolId, text: "total now 10" } });
  if (problem === "conflict")
    store.append({ ...base, type: EV.toolOutput, data: { toolId, text: "Tests failed: checkout" } });
  store.append({
    ...base,
    type: EV.toolFinished,
    data: { toolId, ok: true, exitCode: problem === "failed check" ? 1 : 0, summary: null },
  });
}

function checks(store: ReturnType<typeof ionFixture>["store"], problem: string) {
  if (problem !== "no change")
    store.append({ ...base, type: EV.fileChanged, data: { ...file, change: "modify" } });
  if (problem !== "no check") tool(store, problem);
  if (problem === "late edit")
    store.append({ ...base, type: EV.fileChanged, data: { ...file, change: "modify" } });
  store.append({
    ...base,
    type: EV.messageCompleted,
    data: { text: replies[problem] ?? reply },
  });
}
async function run(ionId: string, request: string, problem = "") {
  const { db, store, turn, ions, said, configFile } = ionFixture();
  const i = ions();
  const files = noChanges(problem)
    ? []
    : [problem === "truncated" ? { ...file, truncated: true as const } : file];
  const diff = vi.spyOn(git, "chatDiff").mockResolvedValue({ files });
  try {
    i.watch();
    turn.mockResolvedValueOnce({ reply: "Working.", threads: [{ chatId, projectId }], turnId: "dispatch" });
    store.append({
      ...base,
      origin: "daemon",
      runId: null,
      type: EV.chatCreated,
      data: { title: "Fix cart", by: "ion", projectId, worktree: dirname(configFile) },
    });
    store.append({
      ...base,
      origin: "daemon",
      type: EV.messageSent,
      data: { text: "Fix cart.ts and test it." },
    });
    await i.message(ionId, request);
    checks(store, problem);
    store.append({ ...base, origin: "daemon", type: EV.runFinished, data: { status: "done" } });
    await vi.waitFor(() => expect(said(ionId).at(-1)?.card).toMatchObject({ kind: "projectReport", chatId }));
    expect(i.chiefReviewProgress()).toEqual([]);
    return { text: said(ionId).at(-1)?.text, reviews: turn.mock.calls.slice(1).map(([id]) => id) };
  } finally {
    diff.mockRestore();
    db.close();
  }
}

it.each(["chief", projectId])(
  "relays a checked result in %s without either model rewriting it",
  async (id) => {
    expect(await run(id, "Fix the cart and run pnpm test.")).toEqual({ text: reply, reviews: [] });
  },
);

it.each([
  "elsewhere",
  "overclaim",
  "substring",
  "read",
  "overlap",
  "no change",
  "no check",
  "failed check",
  "truncated",
  "missing diff",
  "unsupported",
  "review",
  "late edit",
  "conflict",
  "missing path",
])("keeps a local review for %s", async (problem) => {
  const request = problem === "review" ? "Fix the cart and independently review it." : "Fix the cart.";
  expect((await run("chief", request, problem)).reviews).toEqual([projectId]);
});

it("can relay a cited grep result for the edited file", async () => {
  expect((await run("chief", "Fix the cart and check the total with grep.", "grep")).reviews).toEqual([]);
});

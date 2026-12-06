import { EV } from "@ion/schema";
import { describe, expect, it } from "vitest";
import type { BlockedAt } from "./sandbox-asks.js";
import { decideBlocked, type SandboxReport } from "./blocked-watch.js";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";

// Live, 2026-11-29: an agent's step is shown by its tool's name ("bash"); the judge and the note need what it ran.
describe("what the agent was running when its sandbox blocked it", () => {
  it("is the step's command, read from its input", async () => {
    const store = new EventStore(openDb(":memory:"), allViews);
    store.append({
      chatId: "c1",
      runId: null,
      origin: "daemon",
      type: EV.chatCreated,
      data: { title: "t", projectId: "app" },
    });
    const input = JSON.stringify({ command: "npm test", description: "run" }, null, 2);
    store.append({
      chatId: "c1",
      runId: "r1",
      origin: "adapter",
      type: EV.toolStarted,
      data: { toolId: "t", name: "bash", kind: "command", summary: "bash", input },
    });
    const seen: BlockedAt[] = [];
    const r = {
      denials: { watch: () => () => {} },
      asks: { decide: async (_t: unknown, _i: unknown, _r: unknown, at: BlockedAt) => void seen.push(at) },
      where: { home: "/h", ion: [], noWrite: [] },
      at: () => null,
      store,
    } as unknown as SandboxReport;
    const t = { key: "agent:opencode@app", hash: "opencode", name: "opencode", kind: "agent" as const };
    await decideBlocked(r, t, [{ tag: "x", process: "sh", op: "file-write-create", target: "/w" }], {
      chatId: "c1",
      runId: "r1",
    });
    expect(seen[0]?.call).toMatchObject({ toolName: "bash", summary: "npm test" });
  });
});

// PR #119: a batched sandbox denial reached the store after the daemon closed it.
it("drops a delayed denial after sandbox reporting stops", async () => {
  const db = openDb(":memory:");
  const store = new EventStore(db, allViews);
  const r = {
    shutdown: AbortSignal.abort(),
    where: { home: "/h", ion: [], noWrite: [] },
    at: () => null,
    store,
  } as unknown as SandboxReport;
  db.close();
  const t = { key: "agent:opencode@app", hash: "opencode", name: "opencode", kind: "agent" as const };
  await expect(
    Promise.resolve().then(() =>
      decideBlocked(r, t, [{ tag: "x", process: "sh", op: "file-write-create", target: "/w" }], {
        chatId: "c1",
        runId: "r1",
      }),
    ),
  ).resolves.toBeUndefined();
});

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EV } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { SandboxAsks } from "../needs/sandbox-asks.js";
import { NeedsService } from "../needs/service.js";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import type { Ctx } from "./commands.js";
import { sandboxHandlers } from "./tools-sandbox.js";

// The user, 2026-11-29: Settings lists what you let past ion's sandbox with Always, per thing, item by item, and takes
// back one item or all of it.

async function setup() {
  const db = openDb(":memory:");
  const store = new EventStore(db, allViews);
  store.append({
    chatId: "c1",
    runId: null,
    origin: "daemon",
    type: EV.chatCreated,
    data: { title: "t", projectId: "app" },
  });
  const needs = new NeedsService(store, db);
  const where = { home: "/Users/me", ion: [], noWrite: [] };
  const sign = async (t: string) => `m:${t}`;
  const asks = new SandboxAsks({
    store,
    db,
    needs,
    sign,
    where,
    file: join(mkdtempSync(join(tmpdir(), "ion-sbxapi-")), "sandbox.json"),
  });
  const at = { chatId: "c1", runId: "r1", projectId: "app", access: "auto" as const, request: "x" };
  const thing = { key: "agent:opencode@app", hash: "opencode", name: "opencode", kind: "agent" as const };
  const items = [
    { op: "write" as const, target: "/Users/me/notes.txt", risky: "r" },
    { op: "exec" as const, target: "/usr/local/bin/tf", risky: "r" },
  ];
  await asks.decide(thing, items, [], at);
  asks.answer(needs.open()[0]!.needId, "Always");
  await asks.settled();
  return { ctx: { asks } as unknown as Ctx, asks, thing };
}

describe("Settings → Tools → Sandbox", () => {
  it("lists each Always, item by item, with its project", async () => {
    const { ctx } = await setup();
    expect(await sandboxHandlers["tools.sandboxAllowed"]({}, ctx)).toEqual([
      {
        key: "agent:opencode@app",
        name: "opencode",
        kind: "agent",
        project: "app",
        items: [
          { op: "write", target: "/Users/me/notes.txt", text: "write to ~/notes.txt" },
          { op: "exec", target: "/usr/local/bin/tf", text: "start /usr/local/bin/tf" },
        ],
      },
    ]);
  });

  it("takes back one item, then all of it", async () => {
    const { ctx, asks, thing } = await setup();
    const keep = sandboxHandlers["tools.keepInSandbox"];
    await keep({ key: thing.key, item: { op: "write", target: "/Users/me/notes.txt" } }, ctx);
    expect(await asks.allowedItems(thing, "c2")).toEqual([{ op: "exec", target: "/usr/local/bin/tf" }]);
    await keep({ key: thing.key }, ctx);
    expect(await asks.allowedItems(thing, "c2")).toEqual([]);
    expect(await sandboxHandlers["tools.sandboxAllowed"]({}, ctx)).toEqual([]);
  });

  it("refuses what isn't a hook, server or agent, or an item that isn't one", async () => {
    const { ctx } = await setup();
    const keep = sandboxHandlers["tools.keepInSandbox"];
    await expect(keep({ key: "config.toml" }, ctx)).rejects.toThrow("Name the hook, server or agent");
    await expect(keep({ key: "agent:x@app", item: { op: "network", target: "443" } }, ctx)).rejects.toThrow(
      "Name what to take back",
    );
  });
});

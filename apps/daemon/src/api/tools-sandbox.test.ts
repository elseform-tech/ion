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

// The user, 2026-11-29: a chat's side panel lists what's allowed past ion's sandbox for it, one line each, and takes
// back one line.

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
  return { ctx: { asks, db } as unknown as Ctx, asks, thing, needs };
}

describe("a chat's allowed lines (its side panel)", () => {
  // The user, 2026-11-29: nothing about the sandbox in Settings; the chat's side panel lists what's allowed for it.
  it("lists the project's Always for a chat in it, one line each", async () => {
    const { ctx } = await setup();
    const line = (op: string, target: string, shown: string) => ({
      key: "agent:opencode@app",
      who: "opencode",
      kind: "agent",
      op,
      target,
      shown,
      scope: "project",
    });
    expect(await sandboxHandlers["chat.allowed"]({ chatId: "c1" }, ctx)).toEqual([
      line("write", "/Users/me/notes.txt", "~/notes.txt"),
      line("exec", "/usr/local/bin/tf", "/usr/local/bin/tf"),
    ]);
  });

  it("takes one line back; never another project's Always", async () => {
    const { ctx, asks, thing } = await setup();
    const back = sandboxHandlers["chat.takeBack"];
    await back(
      { chatId: "c1", key: thing.key, op: "write", target: "/Users/me/notes.txt", scope: "project" },
      ctx,
    );
    expect(await asks.allowedItems(thing, "c2")).toEqual([{ op: "exec", target: "/usr/local/bin/tf" }]);
    await expect(
      back({ chatId: "c1", key: "agent:opencode@other", op: "exec", target: "/x", scope: "project" }, ctx),
    ).rejects.toThrow("That isn't this chat's project");
    await expect(
      back({ chatId: "c1", key: "config.toml", op: "write", target: "/x", scope: "chat" }, ctx),
    ).rejects.toThrow("Name the hook, server or agent");
  });
});

// Commit review, 2026-11-29: every Always stays reachable for take back without a list in Settings: `ion sandbox`.
describe("every Always (ion sandbox)", () => {
  it("lists each item with its project", async () => {
    const { ctx } = await setup();
    const all = await sandboxHandlers["tools.sandboxAllowed"]({}, ctx);
    expect(all.map((l) => [l.who, l.op, l.shown, l.project])).toEqual([
      ["opencode", "write", "~/notes.txt", "app"],
      ["opencode", "exec", "/usr/local/bin/tf", "app"],
    ]);
  });
});

// Commit review, 2026-11-29: the project shown is the one kept with the Always, never read from a key's last "@" (a
// server's name can hold one).
describe("an Always's project", () => {
  it('is the one kept with it, not a name\'s "@"', async () => {
    const { ctx, asks, needs } = await setup();
    const at = { chatId: "c1", runId: "r1", projectId: "app", access: "auto" as const, request: "x" };
    const odd = { key: "server:pw@evil", hash: "h", name: "pw@evil", kind: "server" as const };
    await asks.decide(odd, [{ op: "write", target: "/y", risky: "r" }], [], at);
    asks.answer(needs.open().find((n) => n.summary.startsWith("**pw@evil**"))!.needId, "Always");
    await asks.settled();
    const all = await sandboxHandlers["tools.sandboxAllowed"]({}, ctx);
    // Kept in project "app", but its key doesn't say so: no project shown, never "evil".
    expect(all.filter((l) => l.who === "pw@evil").map((l) => l.project)).toEqual([null]);
  });
});

describe("a tool's Always, taken back", () => {
  it("takes back one item, then all of it", async () => {
    const { ctx, asks, thing } = await setup();
    const keep = sandboxHandlers["tools.keepInSandbox"];
    await keep({ key: thing.key, item: { op: "write", target: "/Users/me/notes.txt" } }, ctx);
    expect(await asks.allowedItems(thing, "c2")).toEqual([{ op: "exec", target: "/usr/local/bin/tf" }]);
    await keep({ key: thing.key }, ctx);
    expect(await asks.allowedItems(thing, "c2")).toEqual([]);
    expect(await sandboxHandlers["chat.allowed"]({ chatId: "c1" }, ctx)).toEqual([]);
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

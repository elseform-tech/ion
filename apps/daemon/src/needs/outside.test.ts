import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EV } from "@ion/schema";
import { beforeEach, describe, expect, it } from "vitest";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { Outside } from "./outside.js";
import { NeedsService } from "./service.js";

// The user, 2026-11-29: don't loosen ion's sandbox by default. When a hook's writes or a server's start are blocked by
// it, ion asks in Needs you: Allow once, Always (remembered, tied to what it runs), No (not asked again in that chat).

let db: Db;
let store: EventStore;
let needs: NeedsService;
let file: string;
const sign = async (t: string) => `m:${t}`;
const hook = { key: "hook:h1", hash: "a", name: "Log", kind: "hook" as const };
const at = { chatId: "c1", runId: "r1" };

const fresh = () => new Outside({ store, db, needs, sign, file });

beforeEach(() => {
  db = openDb(":memory:");
  store = new EventStore(db, allViews);
  for (const chatId of ["c1", "c2"])
    store.append({
      chatId,
      runId: null,
      origin: "daemon",
      type: EV.chatCreated,
      data: { title: "t", projectId: "app" },
    });
  needs = new NeedsService(store, db);
  file = join(mkdtempSync(join(tmpdir(), "ion-outside-")), "outside.json");
});

describe("ion's question when its sandbox blocked something", () => {
  it("asks once while the question is open, in plain words", async () => {
    const o = fresh();
    await o.blocked(hook, at);
    await o.blocked(hook, { chatId: "c2", runId: "r2" });
    const open = needs.open();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      summary: "Let **Log** write outside the chat's folder? ion's sandbox blocked it.",
      chatId: "c1",
    });
    expect(open[0]!.choices!.map((c) => c.label)).toEqual(["Allow once", "Always", "No"]);
    expect(o.owns(open[0]!.needId)).toBe(true);
  });

  it("its questions from before ion restarted are closed, never answered as an agent's", async () => {
    await fresh().blocked(hook, at);
    fresh().sweep();
    expect(needs.open()).toEqual([]);
  });

  // Security review, 2026-11-29: "Run it outside?" hid that it would run with no sandbox at all. First ion offers a
  // looser sandbox (its own files still out of reach); for no sandbox it says so plainly and shows what would run.
  it("a server's question: a looser sandbox first; no sandbox said plainly, with what it runs", async () => {
    const o = fresh();
    await o.blocked({ key: "server:pw", hash: "s", name: "playwright", kind: "server" }, at);
    expect(needs.open()[0]!.summary).toBe(
      "**playwright** couldn't start in ion's sandbox. Loosen it? ion's own files stay out of its reach.",
    );
    const line = "npx -y @playwright/mcp@0.0.86";
    await o.blocked(
      { key: "server:pw#none", hash: "s", name: "playwright", kind: "server", none: true, line },
      at,
    );
    const n = needs.open()[1]!;
    expect(n.summary).toBe("Run **playwright** with no sandbox? It could read ion's own files.");
    expect(n.detail).toBe(line);
  });

  it("Allow once lets the next run out, only that one", async () => {
    const o = fresh();
    await o.blocked(hook, at);
    o.answer(needs.open()[0]!.needId, 1);
    expect(needs.open()).toEqual([]);
    expect(await o.allowed(hook, "c1")).toBe(true);
    o.used(hook.key, "c1");
    expect(await o.allowed(hook, "c1")).toBe(false);
  });

  // Security review, 2026-11-29: Allow once was global: any chat's next run of it, whatever it ran then, used it. It is
  // for the chat that asked and what it ran then; only that chat's server is started again.
  it("Allow once is for the chat that asked and what it ran then", async () => {
    const o = fresh();
    const heard: string[] = [];
    o.onAllow((k, chatId) => heard.push(`${k} ${chatId}`));
    await o.blocked(hook, at);
    o.answer(needs.open()[0]!.needId, "Allow once");
    expect(heard).toEqual(["hook:h1 c1"]);
    expect(await o.allowed(hook, "c2")).toBe(false);
    expect(await o.allowed({ ...hook, hash: "b" }, "c1")).toBe(false);
    o.used(hook.key, "c2");
    expect(await o.allowed(hook, "c1")).toBe(true);
  });

  // Security review, 2026-11-29: an Always whose signing failed (the keychain didn't answer) rejected a promise
  // nothing caught, which could stop the daemon. It's caught: your yes holds once in that chat, the question is
  // asked again (Always wasn't kept), and the next Always is kept.
  it("an Always that can't be kept holds once, asks again, and the next one is kept", async () => {
    let fail = true;
    const flaky = async (t: string) => {
      if (fail) throw new Error("keychain locked");
      return `m:${t}`;
    };
    const o = new Outside({ store, db, needs, sign: flaky, file });
    await o.blocked(hook, at);
    o.answer(needs.open()[0]!.needId, "Always");
    await o.settled();
    expect(await o.allowed(hook, "c1")).toBe(true);
    expect(needs.open().map((n) => n.summary)).toEqual([
      "Let **Log** write outside the chat's folder? ion's sandbox blocked it.",
    ]);
    fail = false;
    o.answer(needs.open()[0]!.needId, "Always");
    await o.settled();
    o.used(hook.key, "c1");
    expect(await o.allowed(hook, "c2")).toBe(true);
  });

  it("Always is remembered (across a restart) until what it runs changes, then asks again", async () => {
    const o = fresh();
    const heard: string[] = [];
    o.onAllow((k) => heard.push(k));
    await o.blocked(hook, at);
    o.answer(needs.open()[0]!.needId, "Always");
    await o.settled();
    expect(heard).toEqual(["hook:h1"]);
    o.used(hook.key, "c1");
    expect(await fresh().allowed(hook, "c2")).toBe(true);
    expect(await fresh().always(hook.key, hook.hash)).toBe(true);
    const changed = { ...hook, hash: "b" };
    expect(await fresh().allowed(changed, "c1")).toBe(false);
    await fresh().blocked(changed, at);
    expect(needs.open()).toHaveLength(1);
  });

  // Security review, 2026-11-29: what runs code that can change under the same command line (a worktree script, an
  // unpinned npx or uvx package) is let out once at a time: no Always.
  it("offers no Always for what can change under the same command", async () => {
    const o = fresh();
    await o.blocked({ ...hook, onceOnly: true }, at);
    const n = needs.open()[0]!;
    expect(n.choices!.map((c) => c.label)).toEqual(["Allow once", "No"]);
    expect(() => o.answer(n.needId, "Always")).toThrow(/Pick Allow once or No/);
    o.answer(n.needId, 2);
    expect(await o.allowed(hook, "c1")).toBe(false);
  });

  it("takes back every project's Always for it, and says whether any holds", async () => {
    const o = fresh();
    for (const key of ["hook:h1@app", "hook:h1@other"]) {
      await o.blocked({ ...hook, key }, at);
      o.answer(needs.open()[0]!.needId, "Always");
      await o.settled();
    }
    expect(await o.alwaysAny("hook:h1", "a")).toBe(true);
    expect(await o.alwaysAny("hook:h1", "b")).toBe(false);
    expect(await o.alwaysAny("hook:h", "a")).toBe(false);
    o.forget("hook:h1");
    expect(await o.alwaysAny("hook:h1", "a")).toBe(false);
  });

  // Coordinator's review, 2026-11-29: an Always kept before Always was per project (a plugin part's, global) is never
  // taken, nor shown as one: it's asked again once.
  it("an old Always with no project isn't taken or shown", async () => {
    const o = fresh();
    await o.blocked({ ...hook, key: "plugin:kit:hook" }, at);
    o.answer(needs.open()[0]!.needId, "Always");
    await o.settled();
    expect(await o.alwaysAny("plugin:kit:hook", "a")).toBe(false);
    expect(await o.allowed({ ...hook, key: "plugin:kit:hook@app" }, "c2")).toBe(false);
  });

  it("an Always written by hand isn't taken", async () => {
    writeFileSync(file, JSON.stringify({ always: { "hook:h1": "made-up" } }));
    expect(await fresh().allowed(hook, "c1")).toBe(false);
  });

  it("No isn't asked again in that chat; another chat is asked", async () => {
    const o = fresh();
    await o.blocked(hook, at);
    o.answer(needs.open()[0]!.needId, "No");
    await o.blocked(hook, at);
    expect(needs.open()).toEqual([]);
    expect(await o.allowed(hook, "c1")).toBe(false);
    await o.blocked(hook, { chatId: "c2", runId: "r2" });
    expect(needs.open()).toHaveLength(1);
  });

  it("taking it back puts it in the sandbox again", async () => {
    const o = fresh();
    await o.blocked(hook, at);
    o.answer(needs.open()[0]!.needId, 2);
    await o.settled();
    expect(await o.allowed(hook, "c1")).toBe(true);
    o.forget(hook.key);
    expect(await o.allowed(hook, "c1")).toBe(false);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ always: {} });
  });
});

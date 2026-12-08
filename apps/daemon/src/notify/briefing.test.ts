import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, loadUserConfig, type RoutineEntry, saveUserConfig } from "@ion/config";
import { EV, type MemoryScope } from "@ion/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFiles } from "../memory/index.js";
import { ScopedMemory } from "../memory/scoped.js";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { Notifier } from "./index.js";

// The user, 2026-11-19: "also build the settings as well … notifications …"; the lab's Timing: a daily briefing
// from ion chief at 8:30. Facts come from views and the writer is stubbed for scheduler tests.

let db: Db;
let store: EventStore;
let configFile: string;
let stops: (() => void)[] = [];
let n = 0;

const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m);

const morning: RoutineEntry = {
  id: "morning",
  name: "Morning check",
  when: "daily 09:00",
  text: "Run the tests.",
  on: true,
};

function save(routines: RoutineEntry[] = []) {
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    notifications: {
      briefing: { on: true, at: "08:30" },
      quiet: { on: true, from: "22:00", to: "08:00" },
    },
    projects: [{ id: "storefront", name: "Storefront", path: "/p/storefront", starred: false, routines }],
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(at(19, 7));
  db = openDb(":memory:");
  store = new EventStore(db, allViews);
  configFile = join(mkdtempSync(join(tmpdir(), "ion-briefing-")), "config.toml");
  save();
});

afterEach(() => {
  for (const s of stops) s();
  stops = [];
  vi.useRealTimers();
});

function boot(
  memory?: MemoryFiles,
  writeBriefing: (facts: string) => Promise<{ text: string; turnId?: string }> = async (facts) => ({
    text: facts || "Nothing needs your attention today.",
  }),
): void {
  const x = new Notifier({ store, db, configFile, ...(memory ? { memory } : {}), writeBriefing });
  x.start();
  stops.push(() => x.stop());
}

function restart(): void {
  for (const s of stops) s();
  stops = [];
  boot();
}

function chat(chatId: string, title: string): void {
  const data = { title, projectId: "storefront" };
  store.append({ chatId, runId: null, origin: "daemon", type: EV.chatCreated, data });
}

function finished(chatId: string, changed = false): void {
  const runId = `r${++n}`;
  if (changed) {
    store.append({
      chatId,
      runId,
      origin: "adapter",
      type: EV.fileChanged,
      data: { path: "checkout.test.mjs", change: "add", added: 12, removed: 0 },
    });
  }
  store.append({
    chatId,
    runId,
    origin: "daemon",
    type: EV.runFinished,
    data: { status: "done" },
  });
}

function need(chatId: string, summary: string): void {
  const needId = `n${++n}`;
  store.append({
    chatId,
    runId: "r0",
    origin: "daemon",
    type: EV.needRaised,
    data: {
      needId,
      requestId: `ask_${needId}`,
      kind: "ask",
      summary,
      detail: null,
      dedupeKey: `ask:${needId}`,
    },
  });
}

const briefings = () =>
  store
    .read({ chatId: "ion:chief" })
    .filter((e) => e.type === EV.ionSaid)
    .map((e) => (e.data as { text: string }).text);

const posted = () =>
  store
    .read({})
    .filter((e) => e.type === EV.briefingPosted)
    .map((e) => (e.data as { day: string }).day);

const until = (t: Date) => vi.advanceTimersByTimeAsync(t.getTime() - Date.now());

describe("the daily briefing", () => {
  it("the briefing posts once a day at its time, with what needs you and today's routines", async () => {
    save([morning]);
    chat("c1", "Fix the cart");
    chat("c2", "Pick a database");
    finished("c1");
    need("c2", "Postgres or SQLite?");
    boot();
    await until(at(19, 8, 29));
    expect(briefings()).toEqual([]);
    await until(at(19, 8, 30));
    expect(briefings()).toHaveLength(1);
    const text = briefings()[0]!;
    expect(text).toContain("Storefront");
    expect(text).not.toContain("Fix the cart");
    expect(text).toContain("1 thing needs you");
    expect(text).toContain("Postgres or SQLite?");
    expect(text).toContain("Morning check at 9:00");
    expect(text).not.toMatch(/(^|\n)#/); // plain sentences, no headings
    expect(posted()).toEqual(["2026-11-19"]);
    await until(at(19, 23, 59));
    expect(briefings()).toHaveLength(1);
    await until(at(20, 8, 30));
    expect(briefings()).toHaveLength(2);
    expect(briefings()[1]).not.toContain("Fix the cart");
    expect(posted()).toEqual(["2026-11-19", "2026-11-20"]);
  });

  // December 5 feedback: when the briefing is enabled, a quiet day should still have a human answer.
  it("posts one conversational line on a quiet day, even across a restart", async () => {
    boot();
    await until(at(19, 12));
    restart();
    await until(at(19, 14));
    expect(briefings()).toEqual(["Nothing needs your attention today."]);
    expect(posted()).toEqual(["2026-11-19"]);
  });

  // The user, December 6: the quiet-day reply should come from chief as well.
  it("uses chief's words on a quiet day and sends new facts the next day", async () => {
    const write = vi.fn(async (facts: string) => ({
      text: facts || "There’s nothing you need to pick up today.",
      turnId: "chief-brief",
    }));
    boot(undefined, write);
    await until(at(19, 12));
    expect(briefings()).toEqual(["There’s nothing you need to pick up today."]);
    expect(write).toHaveBeenCalledWith("");
    chat("c1", "Preview");
    need("c1", "Approve the preview?");
    await until(at(20, 8, 31));
    expect(briefings()).toHaveLength(2);
    expect(briefings()[1]).toContain("Approve the preview?");
    expect(write).toHaveBeenCalledTimes(2);
  });

  // The user, December 5: give chief the records and show its considered follow-up, instead of their raw wording.
  // December 5 review of #116: the briefing writer must follow the same memory switches as chief's chat.
  it.each([
    { you: false, project: true },
    { you: true, project: false },
  ])("excludes disabled memory from model-bound facts ($you, $project)", async ({ you, project }) => {
    const { config } = loadUserConfig(configFile);
    saveUserConfig(configFile, {
      ...config,
      memory: { ...config.memory, on: you },
      projects: config.projects.map((p) => ({ ...p, memory: project })),
    });
    const memory = new MemoryFiles({
      root: join(mkdtempSync(join(tmpdir(), "ion-brief-mem-")), "m"),
      store,
      db,
    });
    const todo = (scope: MemoryScope, name: string) =>
      memory.write({
        scope,
        header: { name, description: name, type: "todo", status: "open" },
        text: name,
        by: "you",
      });
    todo("you", "Personal candidate");
    todo({ projectId: "storefront" }, "Storefront candidate");
    const ion = new ScopedMemory(memory, { kind: "ion", ionId: "chief", projects: ["storefront"] });
    ion.write({
      scope: "you",
      name: "Personal suggestion",
      description: "Personal suggestion",
      type: "preference",
      text: "Sample.",
    });
    ion.write({
      scope: "storefront",
      name: "Storefront suggestion",
      description: "Storefront suggestion",
      type: "preference",
      text: "Sample.",
    });
    store.append({
      chatId: null,
      runId: null,
      origin: "daemon",
      type: EV.memoryDreamed,
      data: {
        status: "done",
        merged: 1,
        updated: 0,
        forgot: 0,
        moved: 0,
        changed: [],
        forgotten: [],
        notes: ["Hidden dream note"],
      },
    });
    chat("c1", "Preview");
    need("c1", "Approve the preview?");
    const write = vi.fn(async (_facts: string) => ({ text: "Approve the preview before release." }));
    boot(memory, write);
    await until(at(19, 8, 31));
    const facts = write.mock.calls[0]?.[0];
    expect(facts).toContain("Approve the preview?");
    expect(facts?.includes("Personal candidate")).toBe(you);
    expect(facts?.includes("Storefront candidate")).toBe(project);
    expect(facts?.includes("Personal suggestion")).toBe(you);
    expect(facts?.includes("Storefront suggestion")).toBe(project);
    expect(facts).not.toMatch(/Tidied memory|Hidden dream note/);
  });

  it("drops a draft if memory access changes during the briefing turn", async () => {
    chat("c1", "Preview");
    need("c1", "Approve the preview?");
    let finish!: (value: { text: string }) => void;
    const draft = new Promise<{ text: string }>((resolve) => {
      finish = resolve;
    });
    const write = vi.fn(() => draft);
    boot(undefined, write);
    await until(at(19, 8, 31));
    expect(write).toHaveBeenCalledOnce();
    const { config } = loadUserConfig(configFile);
    saveUserConfig(configFile, { ...config, memory: { ...config.memory, on: false } });
    finish({ text: "Approve the preview before release." });
    await until(at(19, 8, 32));
    expect(briefings()).toEqual([]);
    expect(posted()).toEqual([]);
  });

  it("uses chief's synthesized recommendation as the briefing", async () => {
    chat("c1", "Verify the cart");
    need("c1", "Postgres or SQLite?");
    const write = vi.fn(async () => ({
      text: "Choose the database before QA retries the cart. SQLite fits the local preview.",
      turnId: "turn_briefing",
    }));
    boot(undefined, write);
    await until(at(19, 8, 31));
    expect(write).toHaveBeenCalledOnce();
    expect(write).toHaveBeenCalledWith(expect.stringContaining("Postgres or SQLite?"));
    expect(briefings()).toEqual([
      "Choose the database before QA retries the cart. SQLite fits the local preview.",
    ]);
    expect(store.read({ chatId: "ion:chief" })[0]?.runId).toBe("turn_briefing");
  });

  it("does not copy the source records when chief cannot write the briefing", async () => {
    chat("c1", "Verify the cart");
    need("c1", "Postgres or SQLite?");
    const write = vi.fn().mockRejectedValue(new Error("provider unavailable"));
    boot(undefined, write);
    await until(at(19, 9));
    expect(write).toHaveBeenCalledTimes(2);
    expect(briefings()).toEqual([]);
  });

  it("offers recent work with a change for inspection, without reproducing chat titles", async () => {
    chat("chat_changed", "Check the Android cart");
    finished("chat_changed", true);
    const write = vi.fn(async () => ({ text: "Verify checkout on Android before release." }));
    boot(undefined, write);
    await until(at(19, 8, 31));
    expect(write).toHaveBeenCalledWith(
      expect.stringContaining("Recent work in Storefront: chat chat_changed, run done."),
    );
    expect(write.mock.calls.flat().join(" ")).not.toContain("Check the Android cart");
    expect(briefings()).toEqual(["Verify checkout on Android before release."]);
  });

  // December 5 cold startup: the briefing's first turn can fail before the configured agent is ready.
  it("retries a transient writer failure once at the next look", async () => {
    chat("c1", "Preview");
    need("c1", "Approve the preview?");
    const write = vi
      .fn()
      .mockRejectedValueOnce(new Error("Agent unavailable"))
      .mockResolvedValue({ text: "Approve the preview before release." });
    boot(undefined, write);
    await until(at(19, 8, 30));
    expect(briefings()).toEqual([]);
    await until(at(19, 8, 35));
    expect(briefings()).toEqual(["Approve the preview before release."]);
    await until(at(19, 10));
    expect(write).toHaveBeenCalledTimes(2);
  });

  // Review Focus 2: a restart after the briefing went never posts it again that day.
  it("no second briefing after a restart", async () => {
    chat("c1", "Preview");
    need("c1", "Approve the preview?");
    boot();
    await until(at(19, 8, 31));
    expect(briefings()).toHaveLength(1);
    restart();
    await until(at(19, 9));
    restart();
    await until(at(19, 18));
    expect(briefings()).toHaveLength(1);
    expect(posted()).toEqual(["2026-11-19"]);
  });
});

describe("the briefing's ticks", () => {
  // Task review, 2026-11-20: every tick read the log for today's briefing; once it's posted, ticks read nothing.
  it("ticks don't look for the briefing again once today's is posted", async () => {
    chat("c1", "Preview");
    need("c1", "Approve the preview?");
    boot();
    await until(at(19, 8, 31));
    expect(briefings()).toHaveLength(1);
    const read = vi.spyOn(store, "read");
    await until(at(19, 18));
    expect(read).not.toHaveBeenCalled();
  });
});

// The user, December 5: routine reports and direct requests can summarize work. The briefing never lists finished chats.
it("keeps a quiet briefing clear of incidental worker titles", async () => {
  chat("c1", "Use the native Agent tool with the general-purpose subagent");
  chat("c2", "Use the native spawn_subagent tool with a reviewer");
  finished("c1");
  finished("c2");
  boot();
  await until(at(19, 8, 31));
  expect(briefings()).toEqual(["Nothing needs your attention today."]);
  expect(posted()).toEqual(["2026-11-19"]);
});

describe("the briefing's to-dos", () => {
  it("the briefing lists due and overdue first", async () => {
    const memory = new MemoryFiles({
      root: join(mkdtempSync(join(tmpdir(), "ion-brief-mem-")), "m"),
      store,
      db,
    });
    const todo = (scope: MemoryScope, name: string, more: { due?: string; status?: "done" } = {}) =>
      memory.write({
        scope,
        header: { name, description: name, type: "todo", status: "open", ...more },
        text: name,
        by: "you",
      });
    todo("you", "Update the README", { due: "2026-11-19" });
    todo("you", "Rotate the keys", { due: "2026-11-17" });
    todo("you", "Write the changelog");
    todo("you", "Old thing", { due: "2026-11-19", status: "done" });
    todo({ projectId: "storefront" }, "Fix the cart badge", { due: "2026-11-30" });
    chat("c1", "Fix the cart");
    finished("c1");
    boot(memory);
    await until(at(19, 8, 30));
    expect(briefings()).toHaveLength(1);
    const lines = briefings()[0]!.split("\n");
    expect(lines[0]).toBe("Due today: “Update the README”.");
    expect(lines[1]).toBe("Overdue: “Rotate the keys” (Tue 17 Nov).");
    expect(lines[2]).toBe("Still to do: “Fix the cart badge” (Mon 30 Nov) and “Write the changelog”.");
    expect(lines).toHaveLength(3);
    expect(briefings()[0]).not.toContain("Old thing");
  });

  it("open to-dos alone are worth a briefing", async () => {
    const memory = new MemoryFiles({
      root: join(mkdtempSync(join(tmpdir(), "ion-brief-mem-")), "m"),
      store,
      db,
    });
    memory.write({
      scope: "you",
      header: { name: "Call the bank", description: "Call the bank", type: "todo", status: "open" },
      text: "Call.",
      by: "you",
    });
    boot(memory);
    await until(at(19, 8, 30));
    expect(briefings()).toEqual(["Still to do: “Call the bank”."]);
  });
});

// Final review, 2026-11-22 (I1, the user: "Yes, like chats"): what an ion writes that chats would see waits for your
// Keep; the briefing names what waits, once.
describe("the briefing's suggestions", () => {
  it("names what an ion suggested since the last briefing", async () => {
    const memory = new MemoryFiles({
      root: join(mkdtempSync(join(tmpdir(), "ion-brief-mem-")), "m"),
      store,
      db,
    });
    vi.setSystemTime(at(19, 7));
    const ion = new ScopedMemory(memory, { kind: "ion", ionId: "storefront", projects: ["storefront"] });
    ion.write({ scope: "you", name: "Spaces", description: "Spaces", type: "preference", text: "Spaces." });
    ion.write({ scope: "you", name: "Quiet", description: "Quiet", type: "fact", text: "Ions only." });
    boot(memory);
    await until(at(19, 8, 30));
    expect(briefings()).toEqual(["Suggested by ion: “Spaces” — keep it in Memory."]);
    await until(at(20, 8, 30));
    expect(briefings().at(-1)).toBe("Nothing needs your attention today.");
  });
});

// The user, 2026-11-22: ion's dream tidies memory overnight ("Apply everything"); the next briefing says what it did
// in a line, and where to undo it.
describe("the briefing after a dream", () => {
  it("the briefing says what dream did", async () => {
    vi.setSystemTime(at(19, 3));
    store.append({
      chatId: null,
      runId: null,
      origin: "daemon",
      type: EV.memoryDreamed,
      data: {
        ...{ merged: 2, updated: 1, forgot: 1, moved: 0, status: "done" },
        forgotten: ["you/old-launch.md"],
        changed: ["you/deploy.md"],
        notes: ["“Sam” may be out of date: Sam moved to Porto in a chat."],
      },
    });
    boot();
    await until(at(19, 8, 30));
    expect(briefings()).toEqual(["Tidied memory: merged 2, updated 1, forgot 1 — undo in Memory."]);
    // Said once: the next day's briefing has nothing new to say.
    await until(at(20, 8, 30));
    expect(briefings().at(-1)).toBe("Nothing needs your attention today.");
  });
});

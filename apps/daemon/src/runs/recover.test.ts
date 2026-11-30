import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EV, type NewEvent } from "@ion/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { filesAsked, MAX_RECOVERIES, Recoveries } from "./recover.js";

const LABELS: Record<string, string> = { fake: "Fake", opencode: "opencode", "grok-build": "Grok Build" };
const TASK = "Create the file notes/status.md containing exactly one line: ready";

let db: Db;
let store: EventStore;
let wt: string;
let ready: string[];
let started: { chatId: string; harness: string; text: string }[];
let stopped: string[];
let gaveUp: string[];
let clock: number;
let r: Recoveries;
let n = 0;

const put = (e: Omit<NewEvent, "origin">) => store.append({ origin: "daemon", ...e } as NewEvent);
const settle = () => new Promise((res) => setTimeout(res, 20));

/** A chat (an ion's, unless `yours`) with its task as its first message. */
function chat(chatId: string, o: { yours?: boolean; text?: string } = {}) {
  const data = { title: "Eval worker", projectId: "shop", worktree: wt, ...(o.yours ? {} : { by: "ion" }) };
  put({ chatId, runId: null, type: EV.chatCreated, data });
  put({ chatId, runId: "r0", type: EV.messageSent, data: { text: o.text ?? TASK } });
}

/** A run of the chat on `harness`: started, maybe an error, ended with `status`. */
function run(chatId: string, harness: string, status: string | null, error?: Record<string, unknown>) {
  const runId = `run${++n}`;
  put({ chatId, runId, type: EV.runStarted, data: { harness, model: "m", effort: null, authMethod: null } });
  if (error) put({ chatId, runId, type: EV.error, data: { retryable: false, ...error } });
  if (status) put({ chatId, runId, type: EV.runFinished, data: { status } });
  return runId;
}

beforeEach(() => {
  db = openDb(":memory:");
  store = new EventStore(db, allViews);
  wt = mkdtempSync(join(tmpdir(), "ion-recover-"));
  ready = ["fake", "opencode", "grok-build"];
  [started, stopped, gaveUp] = [[], [], []];
  clock = 0;
  r = new Recoveries({
    ...{ store, db, label: (h) => LABELS[h] ?? h, ready: async () => ready },
    start: async (a) => {
      started.push(a);
      return "next";
    },
    changed: async () => [],
    interrupt: async (runId) => void stopped.push(runId),
    stallMs: 60_000,
    now: () => clock,
  });
  r.onGaveUp((chatId) => void gaveUp.push(chatId));
});

afterEach(() => r.stop());

const lines = (chatId: string) =>
  store.read({ chatId, types: [EV.chatHandoff] }).map((e) => (e.data as { text: string }).text);

// Plan 26 Task 2 (2026-11-30): recovery-crash 0/3 on Grok and opencode: a worker chat's crashed run was retried on the
// same broken agent and left. It goes on the next ready agent, with ion's brief, and says so.
describe("a worker chat that breaks goes on another agent", () => {
  it("a crash goes on the next ready agent with ion's brief", async () => {
    chat("c1");
    run("c1", "fake", "failed", { code: "crash", message: "The fake harness crashed" });
    await settle();
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({ chatId: "c1", harness: "opencode" });
    expect(started[0]!.text).toContain("ion's summary of this chat");
    expect(started[0]!.text).toContain("Fake failed: The fake harness crashed");
    expect(lines("c1")).toEqual(["Continued on opencode — Fake failed: The fake harness crashed"]);
  });

  // recovery-signedOut 0/3: the thread started on the signed-out agent and failed; nothing else was tried.
  it("a signed-out agent: says so and goes on the next", async () => {
    chat("c1");
    run("c1", "fake", "failed", { code: "auth", message: "Not signed in" });
    await settle();
    expect(lines("c1")).toEqual(["Continued on opencode — Fake isn't signed in"]);
  });

  // recovery-wrong 0/3: a "done" with the work undone was reported as done.
  it("a done whose asked-for file isn't there goes on, saying so; one that's there doesn't", async () => {
    chat("c1");
    run("c1", "fake", "done");
    await settle();
    expect(lines("c1")).toEqual([
      "Continued on opencode — Fake said it was done, but notes/status.md isn't there",
    ]);
    mkdirSync(join(wt, "notes"));
    writeFileSync(join(wt, "notes/status.md"), "ready\n");
    run("c1", "opencode", "done");
    await settle();
    expect(started).toHaveLength(1);
  });

  // recovery-hang 0/3: nothing noticed a run that never ended.
  it("a run with no progress for the stall time is stopped and goes on", async () => {
    chat("c1");
    const id = run("c1", "fake", null);
    clock = 59_000;
    await r.check();
    expect(stopped).toEqual([]);
    clock = 61_000;
    await r.check();
    expect(stopped).toEqual([id]);
    put({ chatId: "c1", runId: id, type: EV.runFinished, data: { status: "interrupted" } });
    await settle();
    expect(lines("c1")).toEqual(["Continued on opencode — Fake made no progress, so ion stopped it"]);
  });

  it("never twice on the same agent, at most MAX_RECOVERIES times, then its ion reports", async () => {
    chat("c1");
    run("c1", "fake", "failed", { code: "crash", message: "boom" });
    await settle();
    run("c1", "opencode", "failed", { code: "crash", message: "boom" });
    await settle();
    expect(started.map((s) => s.harness)).toEqual(["opencode", "grok-build"]);
    run("c1", "grok-build", "failed", { code: "crash", message: "boom" });
    await settle();
    expect(started).toHaveLength(MAX_RECOVERIES);
  });

  it("with no other agent ready, says so once and its ion reports", async () => {
    ready = ["fake"];
    chat("c1");
    run("c1", "fake", "failed", { code: "crash", message: "boom" });
    await settle();
    expect(started).toEqual([]);
    expect(lines("c1")).toEqual(["Couldn't go on: Fake failed: boom; no other agent is ready"]);
    expect(gaveUp).toEqual(["c1"]);
  });

  it("leaves your own chats, a limit, and a run you stopped alone", async () => {
    chat("mine", { yours: true });
    run("mine", "fake", "failed", { code: "crash", message: "boom" });
    chat("c2");
    run("c2", "fake", "failed", { code: "usage_limit", message: "limit", limit: {} });
    chat("c3");
    run("c3", "fake", "interrupted");
    await settle();
    expect(started).toEqual([]);
  });
});

describe("the files a task asks for", () => {
  it("are those it says to create or write", () => {
    expect(filesAsked(TASK)).toEqual(["notes/status.md"]);
    expect(filesAsked("Write `docs/guide.md` and add a test to cart.test.ts")).toEqual(["docs/guide.md"]);
    expect(filesAsked("Fix the typo in README.md")).toEqual([]);
  });
});

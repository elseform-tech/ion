import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StartOpts } from "@ion/adapter-kit";
import { addProject, DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { EV, type IonEvent } from "@ion/schema";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventRun, PluginEvents } from "../hooks/events.js";
import { NeedsService } from "../needs/index.js";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { RunManager } from "./manager.js";

// Plan 24 Task 4: plugins' hooks on your message (UserPromptSubmit), a new agent session (SessionStart, once per
// session, not per run or retry) and a turn's end (Stop: its block is one follow-up message, at most 3 in a row).

/** The instructions each fake agent was started with. */
const told = vi.hoisted(() => [] as (string | undefined)[]);
vi.mock("@ion/adapter-fake", async (real) => {
  const m = await real<typeof import("@ion/adapter-fake")>();
  return {
    ...m,
    createFakeAdapter: (...a: Parameters<typeof m.createFakeAdapter>) => {
      const adapter = m.createFakeAdapter(...a);
      const start = adapter.start.bind(adapter);
      adapter.start = (opts: StartOpts) => {
        // ion's instructions, then plugins' context outside them (Task 4 review, Minor 1).
        told.push([opts.instructions, opts.context].filter(Boolean).join("\n\n") || undefined);
        return start(opts);
      };
      return adapter;
    },
  };
});

process.env.ION_ALLOW_FAKE = "1";

let store: EventStore;
let dir: string;
let configFile: string;
let db: ReturnType<typeof openDb>;

/** Plugin events that say what `o` says, and keep what they were asked. */
function events(o: { block?: string; prompt?: string; session?: string; stop?: string } = {}) {
  const asked = { prompt: [] as string[], session: [] as string[], stop: [] as boolean[] };
  const ev: PluginEvents = {
    async prompt(_r, text) {
      asked.prompt.push(text);
      if (o.block) return { block: o.block };
      return o.prompt ? { context: o.prompt } : {};
    },
    async session(_r: EventRun, source) {
      asked.session.push(source);
      return o.session ? `${o.session}-${source}` : undefined;
    },
    async stop(_r, active) {
      asked.stop.push(active);
      return o.stop
        ? {
            text: `From the plugin notes (its Stop hook), not from the user: ${o.stop}`,
            shown: `notes: ${o.stop}`,
            plugin: "notes",
          }
        : undefined;
    },
  };
  return { ev, asked };
}

const manager = (pluginEvents: PluginEvents) =>
  new RunManager(
    store,
    { configFile, dataDir: join(dir, "data"), random: () => 0, pluginEvents },
    new NeedsService(store, db),
    db,
  );

beforeEach(() => {
  told.length = 0;
  dir = mkdtempSync(join(tmpdir(), "ion-run-plugins-"));
  const repo = join(dir, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const who = ["-c", "user.email=t@example.com", "-c", "user.name=T"];
  execFileSync("git", ["-C", repo, ...who, "commit", "-q", "--allow-empty", "-m", "init"]);
  configFile = join(dir, "config.toml");
  saveUserConfig(configFile, addProject(DEFAULT_CONFIG, repo));
  db = openDb(":memory:");
  store = new EventStore(db, allViews);
});

afterEach(() => {
  delete process.env.ION_FAKE_RESUME_FAIL;
});

async function until<T>(f: () => T | undefined, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 10));
  }
}
const finished = (runId: string): Promise<IonEvent[]> =>
  until(() => {
    const e = store.read({ runId });
    return e.some((x) => x.type === EV.runFinished) ? e : undefined;
  });
const ask = (runs: RunManager, text: string, chatId?: string) =>
  runs.ask({ text, projectId: "repo", harness: "fake", ...(chatId ? { chatId } : {}) });

describe("plugins' hooks on a message, a session's start and a turn's end", () => {
  it("UserPromptSubmit can block a message: the agent never starts, and the chat says why", async () => {
    const { ev, asked } = events({ block: "No secrets in messages" });
    const runs = manager(ev);
    const events_ = await finished((await ask(runs, "echo paste the secret")).runId);
    expect(asked.prompt).toEqual(["echo paste the secret"]);
    expect(events_.some((e) => e.type === EV.runStarted)).toBe(false);
    expect(events_.find((e) => e.type === EV.error)?.data).toMatchObject({
      code: "hook_blocked",
      message: "No secrets in messages",
    });
    expect(events_.at(-1)?.data).toEqual({ status: "failed" });
    expect(asked.session).toEqual([]);
  });

  it("UserPromptSubmit and SessionStart context go into that run's instructions", async () => {
    const { ev } = events({
      prompt: "<plugin-context>MARK-UPS</plugin-context>",
      session: "<plugin-context>MARK-SS</plugin-context>",
    });
    const runs = manager(ev);
    await finished((await ask(runs, "echo hi")).runId);
    expect(told.at(-1)).toContain("MARK-UPS");
    expect(told.at(-1)).toContain("MARK-SS");
  });

  // Scoped handoffs: plugin context must not echo the chief's request back to a worker.
  it("passes the worker message to prompt hooks and keeps the original request for approval", async () => {
    const { ev, asked } = events();
    const runs = manager(ev);
    const original = "Start one worker for the catalog and another for the refunds documentation.";
    const task = "Check the catalog.";
    const { chatId, runId } = await runs.ask(
      { text: task, projectId: "repo", harness: "fake" },
      { by: "ion", request: original },
    );
    await until(() => (asked.prompt.length ? asked.prompt : undefined));
    expect(runs.requestOf(runId)).toBe(original);
    await finished(runId);
    await until(() => (runs.requestOf(runId) === null ? true : undefined));
    const retry = "Continue the catalog check.";
    const resumed = await runs.ask(
      { text: retry, chatId, harness: "fake" },
      { request: original, handoff: true },
    );
    await finished(resumed.runId);
    expect(asked.prompt).toEqual([task, retry]);
  });

  it("SessionStart runs once per new agent session, not per run or a retry that resumes; its context goes in once", async () => {
    const { ev, asked } = events({ session: "MARK-SS" });
    const runs = manager(ev);
    const first = await ask(runs, "flaky");
    const tries = await finished(first.runId);
    expect(tries.filter((e) => e.type === EV.runStarted)).toHaveLength(3);
    expect(asked.session).toEqual(["startup"]);
    expect(told.filter((t) => t?.includes("MARK-SS-startup"))).toHaveLength(1);
    // The chat's next run resumes the session: SessionStart with source "resume", never startup's context again.
    told.length = 0;
    await finished((await ask(runs, "echo again", first.chatId)).runId);
    expect(asked.session).toEqual(["startup", "resume"]);
    expect(told.some((t) => t?.includes("MARK-SS-startup"))).toBe(false);
    expect(told.at(-1)).toContain("MARK-SS-resume");
    // A session that can't be resumed: a new one, so SessionStart runs again.
    process.env.ION_FAKE_RESUME_FAIL = "1";
    await finished((await ask(runs, "echo fresh", first.chatId)).runId);
    expect(asked.session.at(-1)).toBe("startup");
  });

  // Coordinator, 2026-11-28: a retry that starts a new agent session is a new session (SessionStart, and the
  // message's context); a retry that resumes already has both.
  it("a retry that starts a new session runs SessionStart and gets both contexts; one that resumes gets neither", async () => {
    const { ev, asked } = events({ session: "MARK-SS", prompt: "MARK-UPS" });
    const runs = manager(ev);
    await finished((await ask(runs, "flaky")).runId);
    // Three tries: the first new, two resuming it.
    expect(asked.session).toEqual(["startup"]);
    expect(told.filter((t) => t?.includes("MARK-UPS"))).toHaveLength(1);
    expect(told.filter((t) => t?.includes("MARK-SS"))).toHaveLength(1);
    told.length = 0;
    asked.session.length = 0;
    process.env.ION_FAKE_RESUME_FAIL = "1";
    await finished((await ask(runs, "flaky")).runId);
    // Each retry's resume is refused, so each try starts a new session.
    expect(asked.session).toEqual(["startup", "startup", "startup"]);
    const fresh = told.filter((t) => t?.includes("MARK-SS-startup"));
    expect(fresh).toHaveLength(3);
    expect(fresh.every((t) => t?.includes("MARK-UPS"))).toBe(true);
  });

  it("Stop's block becomes one follow-up message, at most 3 in a row", async () => {
    const { ev, asked } = events({ stop: "Run the tests" });
    const runs = manager(ev);
    const { chatId } = await ask(runs, "echo done");
    const sent = () => store.read({ chatId, types: [EV.messageSent] });
    await until(() => (sent().length === 4 ? true : undefined));
    await until(() =>
      store.read({ chatId, types: [EV.runFinished] }).length === 4 && !runs.busy(chatId) ? true : undefined,
    );
    await new Promise((r) => setTimeout(r, 200));
    expect(sent()).toHaveLength(4);
    expect(
      sent()
        .slice(1)
        .map((e) => (e.data as { shown?: string }).shown),
    ).toEqual(["notes: Run the tests", "notes: Run the tests", "notes: Run the tests"]);
    expect((sent()[1]?.data as { text: string }).text).toContain("not from the user");
    // Stored as the plugin's, never yours (Task 4 review, Important 1).
    expect((sent()[1]?.data as { plugin?: unknown }).plugin).toEqual({ name: "notes", hook: "Stop" });
    expect((sent()[0]?.data as { plugin?: unknown }).plugin).toBeUndefined();
    expect(asked.stop).toEqual([false, true, true]);
    // Follow-up runs don't fire UserPromptSubmit on your request again (Task 4 review, Minor 2).
    expect(asked.prompt).toEqual(["echo done"]);
    // A message of yours starts the count again.
    await finished((await ask(runs, "echo more", chatId)).runId);
    expect(asked.stop).toEqual([false, true, true, false]);
  });

  // Task 4 review, Minor 6: the chat looked busy while a Stop hook ran (up to 60 s): run.finished is written first.
  it("writes run.finished before its Stop hook runs", async () => {
    let release: () => void = () => {};
    const ev: PluginEvents = {
      prompt: async () => ({}),
      session: async () => undefined,
      stop: () => new Promise((r) => (release = () => r(undefined))),
    };
    const runs = manager(ev);
    const { runId } = await ask(runs, "echo done");
    const events_ = await finished(runId);
    expect(events_.at(-1)?.data).toEqual({ status: "done" });
    release();
  });
});

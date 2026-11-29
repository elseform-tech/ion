import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addProject, DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { EV } from "@ion/schema";
import type { StartOpts } from "@ion/adapter-kit";
import { beforeEach, expect, it, vi } from "vitest";
import { NeedsService } from "../needs/index.js";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { RunManager } from "./manager.js";

process.env.ION_ALLOW_FAKE = "1";

/** What each fake agent was started with. */
const started = vi.hoisted(() => [] as Partial<StartOpts>[]);
vi.mock("@ion/adapter-fake", async (real) => {
  const m = await real<typeof import("@ion/adapter-fake")>();
  return {
    ...m,
    createFakeAdapter: (...a: Parameters<typeof m.createFakeAdapter>) => {
      const adapter = m.createFakeAdapter(...a);
      const start = adapter.start.bind(adapter);
      adapter.start = (opts) => {
        started.push({ resume: opts.resume, costBefore: opts.costBefore });
        return start(opts);
      };
      return adapter;
    },
  };
});

let store: EventStore;
let runs: RunManager;

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "ion-run-followup-"));
  const repo = join(dir, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const who = ["-c", "user.email=t@example.com", "-c", "user.name=T"];
  execFileSync("git", ["-C", repo, ...who, "commit", "-q", "--allow-empty", "-m", "init"]);
  const configFile = join(dir, "config.toml");
  saveUserConfig(configFile, addProject(DEFAULT_CONFIG, repo));
  const db = openDb(":memory:");
  store = new EventStore(db, allViews);
  runs = new RunManager(store, { configFile, dataDir: join(dir, "data") }, new NeedsService(store, db), db);
});

type Ask = Parameters<RunManager["ask"]>[0];

/** Sends a message and waits for its run to end: the model, effort and access it ran with. */
async function send(a: Omit<Ask, "harness"> & { harness?: string }) {
  const r = await runs.ask({ projectId: "repo", harness: "fake", ...a });
  for (let i = 0; i < 300 && !store.read({ runId: r.runId }).some((e) => e.type === EV.runFinished); i++)
    await new Promise((ok) => setTimeout(ok, 10));
  const events = store.read({ runId: r.runId });
  const started = events.find((e) => e.type === EV.runStarted)?.data as { model: string; effort?: string };
  const queued = events.find((e) => e.type === EV.runQueued)?.data as { access: string };
  return { chatId: r.chatId, model: started.model, effort: started.effort ?? null, access: queued.access };
}

// Plan 24 live check, 2026-11-29: a chat started on opencode's deepseek-v4.1-flash in Full access went on opencode's
// default model (Big Pickle) in Auto after a follow-up that named neither (`ion ask --chat`, the app's Reply box).
it("a follow-up that names no model, effort or access keeps the chat's last ones", async () => {
  const first = await send({ text: "echo one", model: "fake-big", effort: "high", access: "full" });
  expect(first).toMatchObject({ model: "fake-big", effort: "high", access: "full" });
  const next = await send({ text: "echo two", chatId: first.chatId });
  expect(next).toMatchObject({ model: "fake-big", effort: "high", access: "full" });
  // And the one after it: what the follow-up kept is the chat's last now.
  const third = await send({ text: "echo three", chatId: first.chatId });
  expect(third).toMatchObject({ model: "fake-big", effort: "high", access: "full" });
});

it("what you pick on a follow-up wins, and is kept for the next", async () => {
  const first = await send({ text: "echo one", model: "fake-big", access: "full" });
  const picked = await send({ text: "echo two", chatId: first.chatId, model: "fake", access: "auto" });
  expect(picked).toMatchObject({ model: "fake", access: "auto" });
  const next = await send({ text: "echo three", chatId: first.chatId });
  expect(next).toMatchObject({ model: "fake", access: "auto" });
});

it("a follow-up on another agent doesn't take the old agent's model (its access stays)", async () => {
  const first = await send({ text: "echo one", model: "fake-big", access: "full" });
  // The same agent under another name isn't available in tests: a run handed to "fake" by a stored queued line of
  // another agent stands in (a limit handoff, say).
  store.append({
    chatId: first.chatId,
    runId: "run_other",
    origin: "daemon",
    type: EV.runQueued,
    data: { access: "full", harness: "opencode", model: "opencode-go/deepseek-v4.1-flash" },
  });
  store.append({
    chatId: first.chatId,
    runId: "run_other",
    origin: "daemon",
    type: EV.runFinished,
    data: { status: "done" },
  });
  const next = await send({ text: "echo two", chatId: first.chatId });
  expect(next).toMatchObject({ model: "fake", access: "full" });
});

// Plan 24 live check, 2026-11-29: opencode reports a session's running cost, so a follow-up's run counted every run
// before it again. A resumed session's agent is told what the session had cost so far, to report the run's own.
it("a resumed session is started with what it had cost so far", async () => {
  const first = await send({ text: "echo one" });
  const run = store.read({ chatId: first.chatId, types: [EV.runStarted] })[0]!;
  const usage = { model: "fake", inputTokens: 1, outputTokens: 1, costUsd: 0.0026, sessionCostUsd: 0.0026 };
  store.append({
    chatId: first.chatId,
    runId: run.runId,
    origin: "adapter",
    type: EV.usageReported,
    data: usage,
  });
  await send({ text: "echo two", chatId: first.chatId });
  const sessionId = (run.data as { sessionId: string }).sessionId;
  expect(started.at(-1)).toEqual({ resume: sessionId, costBefore: 0.0026 });
});

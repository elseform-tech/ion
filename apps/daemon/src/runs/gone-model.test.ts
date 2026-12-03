import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addProject, DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { EV, type HarnessInfo } from "@ion/schema";
import { beforeEach, expect, it, vi } from "vitest";
import { NeedsService } from "../needs/index.js";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { RunManager } from "./manager.js";
import { notOffered } from "./gone-model.js";

process.env.ION_ALLOW_FAKE = "1";

// The user, 2026-11-29: a model that disappears from the agent's live list. A chat that ran on it says so plainly once
// ("<model> isn't offered by <agent> any more") and goes on the agent's default: no silent switch, no failed message.

let store: EventStore;
let runs: RunManager;
let known: HarnessInfo;

const info = (models: string[]): HarnessInfo => ({
  id: "fake",
  label: "Fake",
  installed: true,
  signedIn: true,
  models: models.map((id) => ({ id, label: id })),
  defaultModel: "fake",
  modelsLive: true,
});

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "ion-gone-model-"));
  const repo = join(dir, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const who = ["-c", "user.email=t@example.com", "-c", "user.name=T"];
  execFileSync("git", ["-C", repo, ...who, "commit", "-q", "--allow-empty", "-m", "init"]);
  const configFile = join(dir, "config.toml");
  saveUserConfig(configFile, addProject(DEFAULT_CONFIG, repo));
  const db = openDb(":memory:");
  store = new EventStore(db, allViews);
  known = info(["fake", "fake-big"]);
  const agents = { known: async (id: string) => (id === "fake" ? known : undefined), recheck: vi.fn() };
  runs = new RunManager(
    store,
    { configFile, dataDir: join(dir, "data"), agents },
    new NeedsService(store, db),
    db,
  );
});

async function ended(runId: string) {
  for (let i = 0; i < 500 && !store.read({ runId }).some((e) => e.type === EV.runFinished); i++)
    await new Promise((ok) => setTimeout(ok, 10));
}

const lines = (chatId: string) =>
  store
    .read({ chatId, types: [EV.chatHandoff] })
    .filter((e) => e.data.kind === "model")
    .map((e) => e.data.text);

// A refreshed catalog may lose a model between automatic routing and launch.
it("refuses a routed model removed before enqueueing instead of starting the default", async () => {
  known = info(["fake"]);
  const ask = { text: "hi", projectId: "repo", harness: "fake", model: "fake-big", effort: "high" as const };
  await expect(runs.ask(ask, { by: "ion", routed: "On Fake" })).rejects.toThrow("Unknown model");
  expect(store.read({ types: [EV.runQueued] })).toHaveLength(0);
});

it("a chat whose model the agent no longer offers says so once and runs on the agent's default", async () => {
  const first = await runs.ask({ text: "hi", projectId: "repo", harness: "fake", model: "fake-big" });
  await ended(first.runId);
  known = info(["fake"]);
  const next = await runs.ask({ text: "again", chatId: first.chatId, harness: "fake" });
  await ended(next.runId);
  expect(lines(first.chatId)).toEqual(["fake-big isn't offered by Fake any more"]);
  // The run names the model it runs on: the agent's default (commit review, 2026-11-29).
  const queued = store.read({ runId: next.runId, types: [EV.runQueued] })[0]?.data;
  expect(queued?.model).toBe("fake");
  expect(store.read({ runId: next.runId }).at(-1)?.data).toEqual({ status: "done" });
  // Your composer still naming it: the same default, nothing said again.
  const third = await runs.ask({ text: "more", chatId: first.chatId, harness: "fake", model: "fake-big" });
  await ended(third.runId);
  expect(lines(first.chatId)).toHaveLength(1);
});

// Commit security review, 2026-11-29: a long model name made a line over the chat's 200-character limit, which the
// store refused, failing the ask. The name and the line are clamped, and a refused line never fails the ask.
it("clamps a long model name, and a line the chat refuses never fails the ask", async () => {
  const long = `fake-${"x".repeat(300)}`;
  known = info(["fake", long]);
  const first = await runs.ask({ text: "hi", projectId: "repo", harness: "fake", model: long });
  await ended(first.runId);
  known = info(["fake"]);
  const next = await runs.ask({ text: "again", chatId: first.chatId, harness: "fake" });
  await ended(next.runId);
  const [line] = lines(first.chatId) as string[];
  expect(line!.length).toBeLessThanOrEqual(200);
  expect(line).toMatch(/^fake-x+… isn't offered by Fake any more$/);
});

it("a line the chat refuses is logged and never fails the ask", async () => {
  const first = await runs.ask({ text: "hi", projectId: "repo", harness: "fake", model: "fake-big" });
  await ended(first.runId);
  known = info(["fake"]);
  const append = store.append.bind(store);
  vi.spyOn(store, "append").mockImplementation((e) => {
    if (e.type === EV.chatHandoff) throw new Error("refused");
    return append(e);
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const next = await runs.ask({ text: "again", chatId: first.chatId, harness: "fake" });
  await ended(next.runId);
  expect(store.read({ runId: next.runId }).at(-1)?.data).toEqual({ status: "done" });
  // Commit review, 2026-11-29: the switch still shows, in the run's own model (the agent's default).
  expect(store.read({ runId: next.runId, types: [EV.runQueued] })[0]?.data.model).toBe("fake");
  expect(warn.mock.calls.some((c) => String(c[0]).includes("refused"))).toBe(true);
  vi.restoreAllMocks();
});

it("a refused line falls back to one plain line without the name", async () => {
  const first = await runs.ask({ text: "hi", projectId: "repo", harness: "fake", model: "fake-big" });
  await ended(first.runId);
  known = info(["fake"]);
  const append = store.append.bind(store);
  let refused = false;
  vi.spyOn(store, "append").mockImplementation((e) => {
    if (e.type === EV.chatHandoff && !refused) {
      refused = true;
      throw new Error("refused");
    }
    return append(e);
  });
  const next = await runs.ask({ text: "again", chatId: first.chatId, harness: "fake" });
  await ended(next.runId);
  expect(lines(first.chatId)).toEqual(["Its model isn't offered any more: on its default"]);
  vi.restoreAllMocks();
});

it("a name the agent never listed is still refused as unknown (a typo)", async () => {
  await expect(runs.ask({ text: "hi", projectId: "repo", harness: "fake", model: "fkae" })).rejects.toThrow(
    "Unknown model for Fake: fkae",
  );
});

it("tells only by a live list", () => {
  expect(notOffered(info(["a"]), "b")).toBe(true);
  expect(notOffered(info(["a"]), "a")).toBe(false);
  expect(notOffered({ ...info(["a"]), modelsLive: false }, "b")).toBe(false);
  expect(notOffered(info([]), "b")).toBe(false);
});

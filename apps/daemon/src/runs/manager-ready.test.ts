import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addProject, DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { EV, type HarnessInfo } from "@ion/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NeedsService } from "../needs/index.js";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { RunManager } from "./manager.js";

process.env.ION_ALLOW_FAKE = "1";

/** What ion knew of the fake agent at its last check: installed and signed in. */
const ready: HarnessInfo = {
  id: "fake",
  label: "Fake",
  installed: true,
  signedIn: true,
  models: [{ id: "fake", label: "Fake" }],
  defaultModel: "fake",
};

let store: EventStore;
let runs: RunManager;
let recheck: ReturnType<typeof vi.fn>;

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), "ion-run-ready-"));
  const repo = join(dir, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const who = ["-c", "user.email=t@example.com", "-c", "user.name=T"];
  execFileSync("git", ["-C", repo, ...who, "commit", "-q", "--allow-empty", "-m", "init"]);
  const configFile = join(dir, "config.toml");
  saveUserConfig(configFile, addProject(DEFAULT_CONFIG, repo));
  const db = openDb(":memory:");
  store = new EventStore(db, allViews);
  recheck = vi.fn();
  const agents = { known: async (id: string) => (id === "fake" ? ready : undefined), recheck };
  runs = new RunManager(
    store,
    { configFile, dataDir: join(dir, "data"), agents },
    new NeedsService(store, db),
    db,
  );
});

afterEach(() => {
  for (const k of ["SIGNED_OUT", "DETECT_FAIL", "START_FAIL", "MODEL_GONE", "TOOL_401"])
    delete process.env[`ION_FAKE_${k}`];
});

const errorsOf = (events: { type: string; data: unknown }[]) =>
  events.filter((e) => e.type === EV.error).map((e) => (e.data as { message: string }).message);

/** Sends a message on the fake agent and waits for its run to end (5 s at most): its events. */
async function run(text: string) {
  const r = await runs.ask({ text, projectId: "repo", harness: "fake", model: "fake" });
  for (let i = 0; i < 500 && !store.read({ runId: r.runId }).some((e) => e.type === EV.runFinished); i++)
    await new Promise((ok) => setTimeout(ok, 10));
  return store.read({ runId: r.runId });
}

// Plan 22 Task 2 (lighter ion, 2026-11-28): each message waited while the agent's CLI was asked whether it's installed
// and signed in (seconds for opencode), though ion already knew. What ion knows is enough to start.
it("starts a message on what ion knows of its agent, without asking its CLI", async () => {
  process.env.ION_FAKE_DETECT_FAIL = "1"; // asking the CLI would fail the ask
  const events = await run("hello");
  expect(events.at(-1)?.data).toEqual({ status: "done" });
});

// Plan 22 Review Focus 1: an agent signed out since ion's last check.
it("a stale ready answer fails with a clear sign-in reason, not a hang", async () => {
  process.env.ION_FAKE_SIGNED_OUT = "1";
  const events = await run("hello");
  const errors = events
    .filter((e) => e.type === EV.error)
    .map((e) => (e.data as { message: string }).message);
  expect(errors).toEqual(["Fake isn't signed in. Run: ion fake login"]);
  expect(events.some((e) => e.type === EV.runRetrying)).toBe(false);
  expect(events.at(-1)?.data).toEqual({ status: "failed" });
});

it("a sign-in failure refreshes that agent's answer", async () => {
  process.env.ION_FAKE_SIGNED_OUT = "1";
  await run("hello");
  expect(recheck).toHaveBeenCalledWith("fake");
});

it("a run that works doesn't read its agent again", async () => {
  await run("hello");
  expect(recheck).not.toHaveBeenCalled();
});

// Task 2 review (I1, 2026-11-28): with the CLI check skipped on what ion knew, an agent uninstalled since showed
// "spawn … ENOENT", and a model it dropped showed the agent's own text. ion says it in its words, and reads it again.
it("an agent gone since ion last read it says it isn't installed, and is read again", async () => {
  process.env.ION_FAKE_START_FAIL = "enoent";
  const events = await run("hello");
  expect(errorsOf(events)).toEqual(["Fake isn't installed"]);
  expect(events.at(-1)?.data).toEqual({ status: "failed" });
  expect(recheck).toHaveBeenCalledWith("fake");
});

it("a model the agent dropped says to pick another, without an effort retry, and is read again", async () => {
  process.env.ION_FAKE_MODEL_GONE = "1";
  const events = await run("hello");
  expect(errorsOf(events)).toEqual(["fake isn't available on Fake — pick another"]);
  expect(events.some((e) => e.type === EV.runRetrying)).toBe(false);
  expect(recheck).toHaveBeenCalledWith("fake");
});

// Task 2 review (I2, 2026-11-28): any "401 Unauthorized" in a run's error was taken for the agent's own sign-in,
// hiding the real cause and its effort retry. A tool's 401 keeps its words.
it("a tool's 401 in a run's error keeps its own words and its retry", async () => {
  process.env.ION_FAKE_TOOL_401 = "1";
  const events = await run("hello");
  expect(errorsOf(events)[0]).toBe("github: 401 Unauthorized");
  expect(events.some((e) => e.type === EV.runRetrying)).toBe(true);
  expect(recheck).not.toHaveBeenCalled();
});

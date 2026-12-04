import { EV, type HarnessInfo } from "@ion/schema";
import { expect, it, vi } from "vitest";
import type { HarnessEntry } from "../adapters/registry.js";
import { HarnessInfos } from "../api/harness-infos.js";
import { Readiness } from "./ready.js";
import { runWords, startFailed } from "./run-words.js";
import { resumable } from "./session-memory.js";

const grok = {
  label: "Grok Build",
  loginHint: "grok login",
  adapter: { id: "grok-build" },
} as HarnessEntry;
const launch = { h: grok, args: {} };

// Plan 22 Review Focus 1: an agent signed out since ion last read it fails with a sign-in code ("auth", Claude Code's
// "authentication_failed"), or at its start in its adapter's words (Grok Build, seen live 2026-11-28 with an empty
// GROK_HOME: "Grok Build isn't signed in. Run: grok login"). Only those are claimed as its sign-in (Task 2 review I2).
it("says a missing sign-in in ion's words, only when it's the agent's own", async () => {
  const signedOut = "Grok Build isn't signed in. Run: grok login";
  const read = async (code: string, message: string) => {
    const e = { type: EV.error, data: { code, retryable: false, message } };
    for await (const x of runWords(
      (async function* () {
        yield e;
      })(),
      launch,
    ))
      return x.data;
  };
  expect(await read("authentication_failed", "authentication failed")).toEqual({
    code: "auth",
    retryable: false,
    message: signedOut,
  });
  expect((await read("agent", "401 Unauthorized"))?.message).toBe("401 Unauthorized");
  expect((await read("agent", "Authentication required"))?.message).toBe("Authentication required");
  expect(startFailed(new Error(signedOut), launch)).toMatchObject({
    code: "auth",
    message: signedOut,
  });
  expect(startFailed(new Error("Unauthorized"), launch)).toMatchObject({
    code: "start",
    message: "Unauthorized",
  });
});

// Task 2 re-review (2026-11-28): the 15 s limit turned a slow but fine agent (Claude's model list under load) into
// "didn't answer". Past 15 s the message goes ahead: if the agent can't take it, its run's start says why.
it("a slow but fine agent still gets the message", async () => {
  vi.useFakeTimers();
  try {
    let detects = 0;
    const slow = {
      ...grok,
      adapter: {
        id: "grok-build",
        detect: () => {
          detects++;
          return new Promise((r) => setTimeout(() => r({ installed: true }), 20_000));
        },
        auth: { status: async () => ({ signedIn: true }) },
      },
    } as unknown as HarnessEntry;
    const recheck = vi.fn();
    const ready = new Readiness();
    const agents = { known: async () => undefined, recheck };
    const checked = ready.check(slow, undefined, agents).then(() => "went ahead");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await checked).toBe("went ahead");
    expect(recheck).toHaveBeenCalledWith("grok-build");
    // A second message meanwhile joins the check still going, never starts another.
    const again = ready.check(slow, undefined, agents).then(() => "went ahead");
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await again).toBe("went ahead");
    expect(detects).toBe(1);
  } finally {
    vi.useRealTimers();
  }
});

// Task 2 re-review (2026-11-28): any ENOENT read as the agent missing; a worktree or config file that's gone isn't.
it("says an agent isn't installed only when its own binary won't spawn", () => {
  const spawn = Object.assign(new Error("spawn grok ENOENT"), { code: "ENOENT", syscall: "spawn grok" });
  expect(startFailed(spawn, launch)).toMatchObject({
    code: "not_installed",
    message: "Grok Build isn't installed",
  });
  const open = "ENOENT: no such file or directory, open '/tmp/wt/.grok/config.toml'";
  const file = Object.assign(new Error(open), { code: "ENOENT", syscall: "open" });
  expect(startFailed(file, launch)).toMatchObject({ code: "start", message: open });
});

it("keeps the adapter's model rejection when a session never starts", () => {
  const error = Object.assign(new Error("Model unavailable"), { code: "model_not_found" });
  expect(startFailed(error, launch)).toMatchObject({ code: "model_not_found", retryable: false });
});

it("opens a new session when a handoff names a replacement model on the same agent", () => {
  const last = { harness: "grok-build", sessionId: "old", memory: "all" };
  const worker = { h: grok, handoff: true as const, args: { model: "replacement" } };
  expect(resumable(last, worker)).toBeNull();
});

// Plan 22 Task 2 review (coordinator, 2026-11-28): a message sent while opencode's first read was still going (it can
// take 6–15 s after start) asked opencode's CLI a second time, 4 s more. It waits on that same read instead.
it("a message during an agent's first read waits on that read, never starts a second", async () => {
  let now = 0;
  let detects = 0;
  const load = vi.fn(async (id: string): Promise<HarnessInfo> => {
    await new Promise((r) => setTimeout(r, 300));
    return {
      id,
      label: "Grok Build",
      installed: true,
      signedIn: true,
      models: [],
      defaultModel: null,
    };
  });
  const infos = new HarnessInfos(["grok-build"], load, {
    maxAgeMs: 300_000,
    now: () => now,
  });
  infos.warm();
  now = 60_000; // well past the first few seconds after start
  const h = {
    label: "Grok Build",
    loginHint: "grok login",
    adapter: {
      id: "grok-build",
      detect: async () => {
        detects++;
        return { installed: true };
      },
      auth: { status: async () => ({ signedIn: true }) },
    },
  } as unknown as HarnessEntry;
  await new Readiness().check(h, undefined, {
    known: (id) => infos.one(id),
    recheck: (id) => void infos.refresh(id),
  });
  expect(detects).toBe(0);
  expect(load).toHaveBeenCalledTimes(1);
});

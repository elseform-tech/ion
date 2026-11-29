import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StartOpts } from "@ion/adapter-kit";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { EV } from "@ion/schema";
import { describe, expect, it, vi } from "vitest";

const started: StartOpts[] = [];
const seen: { dirExists: boolean }[] = [];

/** A run that fails without a message, saying why (an agent out of its quota). */
const failing = {
  label: "F",
  loginHint: "f login",
  adapter: {
    start: async () => ({
      id: "s",
      nativeId: null,
      send: async () => {},
      async *events() {
        yield { type: EV.error, data: { code: "agent", retryable: false, message: "F is out of quota" } };
        yield { type: EV.runFinished, data: { status: "failed" } };
      },
      interrupt: async () => {},
      close: async () => {},
    }),
  },
};

/** An agent signed out since ion read it: its start says so ("s"), or its turn fails on its own sign-in ("a"). */
const signedOut = {
  label: "S",
  loginHint: "s login",
  adapter: {
    start: async () => {
      throw new Error("S isn't signed in. Run: s login");
    },
  },
};
const authFails = {
  ...failing,
  adapter: {
    start: async () => ({
      ...(await failing.adapter.start()),
      async *events() {
        yield { type: EV.error, data: { code: "auth", retryable: false, message: "Not logged in" } };
        yield { type: EV.runFinished, data: { status: "failed" } };
      },
    }),
  },
};

vi.mock("../adapters/registry.js", () => ({
  getHarness: (id: string) =>
    (id === "s" ? signedOut : null) ??
    (id === "a" ? authFails : null) ??
    (id === "f" ? failing : null) ??
    (id === "x"
      ? {
          label: "X",
          loginHint: "x login",
          adapter: {
            start: async (o: StartOpts) => {
              started.push(o);
              seen.push({ dirExists: existsSync(o.cwd) });
              return {
                id: "s",
                nativeId: null,
                send: async () => {},
                async *events() {
                  yield { type: EV.messageCompleted, data: { text: "ok" } };
                },
                interrupt: async () => {},
                close: async () => {},
              };
            },
          },
        }
      : null),
}));

const { clearScratch, harnessRunner, sweepTmp } = await import("./runner.js");

function setup() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ion-runner-")));
  const configFile = join(home, "config", "config.toml");
  saveUserConfig(configFile, { ...DEFAULT_CONFIG, access: { ...DEFAULT_CONFIG.access, judge: "x" } });
  return { configFile, dataDir: join(home, "data") };
}

describe("harnessRunner's sandbox and folder", () => {
  // Final review, 2026-11-22: the judge (and ion's quick model) started agents outside the OS sandbox, in $TMPDIR;
  // on Grok and opencode those processes keep their tools and load their plugins. Each now starts in a run's sandbox
  // (ion's folders denied, agents' configs read-only), in a folder of ion's data folder that's removed after.
  // PR #25 review, 2026-11-22: the judge and the quick model shared one folder per agent, kept between verdicts, and
  // Grok's profile was written inside it. Each session now gets a fresh folder (removed when it ends) under its kind's
  // own folder (judge and quick model apart: their processes too), and the agent's own files (Grok's profile) go in a
  // daemon-only folder outside it.
  it("gives every session its own folder, judge and quick model apart, removed when it ends", async () => {
    const o = setup();
    saveUserConfig(o.configFile, {
      ...DEFAULT_CONFIG,
      ion: { ...DEFAULT_CONFIG.ion, quick: "x" },
      access: { ...DEFAULT_CONFIG.access, judge: "x" },
    });
    started.length = 0;
    seen.length = 0;
    expect(await harnessRunner({ ...o, sandbox: "seatbelt" })("hi", new AbortController().signal)).toBe("ok");
    await harnessRunner({ ...o, sandbox: "seatbelt" })("hi", new AbortController().signal);
    await harnessRunner({ ...o, sandbox: "seatbelt" }, "brain")("hi", new AbortController().signal);
    const [a, b, q] = started as [StartOpts, StartOpts, StartOpts];
    const judgeBase = join(o.dataDir, "scratch", "ion-judge-x");
    const quickBase = join(o.dataDir, "scratch", "ion-brain-x");
    expect(a.cwd.startsWith(`${judgeBase}/`)).toBe(true);
    expect(b.cwd.startsWith(`${judgeBase}/`)).toBe(true);
    expect(a.cwd).not.toBe(b.cwd);
    expect(q.cwd.startsWith(`${quickBase}/`)).toBe(true);
    expect(seen.every((x) => x.dirExists)).toBe(true);
    for (const s of started) expect(existsSync(s.cwd)).toBe(false);
    expect(a.sandbox?.paths.write).toEqual([judgeBase]);
    expect(q.sandbox?.paths.write).toEqual([quickBase]);
    expect(a.bareHome?.startsWith(join(o.dataDir, "scratch"))).toBe(true);
    expect(a.bareHome?.startsWith(`${judgeBase}/`)).toBe(false);
    expect(q.bareHome).not.toBe(a.bareHome);
    expect(a.sandbox?.kind).toBe("seatbelt");
    expect(a.sandbox?.paths.deny).toContain(o.dataDir);
    expect(a.bare).toBe(true);
  });

  it("empties ion's scratch folder at the daemon's start", async () => {
    const o = setup();
    await harnessRunner({ ...o, sandbox: "seatbelt" })("hi", new AbortController().signal);
    expect(existsSync(join(o.dataDir, "scratch"))).toBe(true);
    clearScratch(o.dataDir);
    expect(existsSync(join(o.dataDir, "scratch"))).toBe(false);
  });

  it("starts it with no sandbox only where the computer has none", async () => {
    const o = setup();
    started.length = 0;
    await harnessRunner({ ...o, sandbox: "none" })("hi", new AbortController().signal);
    expect(started[0]?.sandbox).toBeUndefined();
  });
});

describe("harnessRunner's answer", () => {
  // Judge eval, 2026-11-22: a judge run that failed (opencode out of its free quota) came back as an empty answer, so
  // the judge said only "ion couldn't decide" and never asked another agent. A failed run with no message is an error,
  // with the agent's reason.
  it("throws the agent's reason when its run fails without a message", async () => {
    const o = setup();
    saveUserConfig(o.configFile, { ...DEFAULT_CONFIG, access: { ...DEFAULT_CONFIG.access, judge: "f" } });
    await expect(
      harnessRunner({ ...o, sandbox: "none" })("hi", new AbortController().signal),
    ).rejects.toThrow("F is out of quota");
  });
});

// Plan 22 final review (I1), 2026-11-28: a judge, check or quick-model call on an agent signed out since ion read it
// failed, but only a chat's run had it read again, so ion went on picking it for minutes. Its own calls do too.
describe("harnessRunner on a signed-out agent", () => {
  it("has the agent read again when its start or its turn says it isn't signed in, and not otherwise", async () => {
    const o = setup();
    const recheck = vi.fn();
    const run = (judge: string) => {
      saveUserConfig(o.configFile, { ...DEFAULT_CONFIG, access: { ...DEFAULT_CONFIG.access, judge } });
      return harnessRunner({ ...o, sandbox: "none", recheck })("hi", new AbortController().signal).catch(
        () => "",
      );
    };
    await run("s");
    expect(recheck).toHaveBeenCalledWith("s");
    await run("a");
    expect(recheck).toHaveBeenCalledWith("a");
    recheck.mockClear();
    await run("f");
    await run("x");
    expect(recheck).not.toHaveBeenCalled();
  });
});

describe("sweepTmp", () => {
  // Final review, 2026-11-22: probes and judges left ion-probe-* and ion-judge-* folders in $TMPDIR. They go at the
  // daemon's start; nothing else there is touched (the tour's /tmp/ion-tour folders least of all).
  // Plan 21 Task 5 review, 2026-11-28: the nightly check's ion-check-* folders too (a crash can leave one).
  it("removes only ion-probe-*, ion-judge-* and ion-check-* folders (not files)", () => {
    const tmp = mkdtempSync(join(tmpdir(), "sweep-"));
    const old = new Date(Date.now() - 2 * 3600_000);
    for (const d of [
      "ion-probe-a",
      "ion-judge-b",
      "ion-check-d",
      "ion-tour",
      "ion-tour2",
      "ion-setup-c",
      "other",
    ]) {
      mkdirSync(join(tmp, d));
      utimesSync(join(tmp, d), old, old);
    }
    writeFileSync(join(tmp, "ion-probe-file"), "x");
    sweepTmp(tmp);
    expect(readdirSync(tmp).sort()).toEqual([
      "ion-probe-file",
      "ion-setup-c",
      "ion-tour",
      "ion-tour2",
      "other",
    ]);
  });

  // pnpm check, 2026-11-22: a daemon another test started swept a test's live ion-judge-* home out from under it (the
  // judge then read no config). Only folders untouched for an hour go: none in use.
  it("leaves a folder that's been touched in the last hour", () => {
    const tmp = mkdtempSync(join(tmpdir(), "sweep-"));
    mkdirSync(join(tmp, "ion-judge-live"));
    sweepTmp(tmp);
    expect(readdirSync(tmp)).toEqual(["ion-judge-live"]);
  });
});

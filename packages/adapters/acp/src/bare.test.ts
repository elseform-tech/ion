import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AdapterEvent, StartOpts } from "@ion/adapter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { closeWarm } from "./bare.js";
import { type AcpHarness, createAcpAdapter } from "./index.js";

const AGENT = fileURLToPath(new URL("../test/fake-agent.mjs", import.meta.url));
const judge: AcpHarness = {
  id: "fake-bare",
  label: "Fake ACP",
  bin: process.execPath,
  args: [AGENT],
  versionArgs: ["--version"],
  loginArgs: [],
  loginHint: "fake login",
  logoutArgs: [],
  logoutHint: "fake logout",
  defaultModel: null,
  bare: { model: "fake-2", effort: "low", args: (home) => [AGENT, "--bare-profile", home] },
  forgetArgs: (id) => [AGENT, "--forget", id],
};

type Row = {
  cwd?: string;
  pid?: number;
  args?: string[];
  gate?: string | null;
  closed?: string;
  forgot?: string;
  home?: string;
};
const rows = (log: string): Row[] =>
  readFileSync(log, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as Row);

const verdict = (h: AcpHarness, cwd: string, extra: Partial<StartOpts> = {}) =>
  verdictOf(h, cwd, "hello", extra);

async function verdictOf(
  h: AcpHarness,
  cwd: string,
  text: string,
  extra: Partial<StartOpts> = {},
): Promise<AdapterEvent[]> {
  const s = await createAcpAdapter(h, { which: () => process.execPath }).start({
    cwd,
    model: null,
    effort: null,
    bare: true,
    signal: new AbortController().signal,
    decide: async () => "deny",
    ...extra,
  });
  await s.send({ text });
  const out: AdapterEvent[] = [];
  for await (const e of s.events()) out.push(e);
  await s.close();
  return out;
}

const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 20));
};

afterEach(async () => {
  await closeWarm();
  delete process.env.FAKE_ACP_RECORD;
});

// Final review, 2026-11-22 (live: Grok's judge timed out in every live chat, up to 44 s): each verdict spawned the
// agent and started its server, with its tools on. A bare start now keeps one warm agent per harness (and folder),
// opens a fresh session per verdict and closes it (and has the agent forget it, so judge sessions don't pile up in
// your history), runs with no tools (the harness's bare arguments; ion's gate pointed at an address that refuses
// every call), and picks the harness's fast model and low effort.
describe("a bare start (ion's judge) on an ACP agent", () => {
  it("reuses one warm agent, a fresh session per verdict, closed and forgotten after", async () => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "ion-bare-")));
    const log = join(cwd, "log");
    process.env.FAKE_ACP_RECORD = log;
    await verdict(judge, cwd);
    await verdict(judge, cwd);
    await until(() => rows(log).filter((r) => r.forgot).length === 2);
    const opened = rows(log).filter((r) => r.cwd);
    expect(opened).toHaveLength(2);
    expect(opened[0]!.pid).toBe(opened[1]!.pid);
    expect(
      rows(log)
        .filter((r) => r.closed)
        .map((r) => r.closed)
        .sort(),
    ).toEqual(["s1", "s2"]);
    expect(
      rows(log)
        .filter((r) => r.forgot)
        .map((r) => r.forgot)
        .sort(),
    ).toEqual(["s1", "s2"]);
  });

  // Task 3 review, 2026-11-28 (I1): the judge runs in a home of its own (Grok's GROK_HOME), but its sessions were
  // deleted in your home, where they aren't: they piled up in the judge's. They're deleted where they are.
  it("forgets each session in the judge's own home", async () => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "ion-bare-")));
    const log = join(cwd, "log");
    process.env.FAKE_ACP_RECORD = log;
    const own = {
      ...judge,
      id: "fake-bare-home",
      bare: { ...judge.bare, env: (d: string) => ({ FAKE_AGENT_HOME: d }) },
    };
    await verdict(own, cwd, { bareHome: join(cwd, "home") });
    await until(() => rows(log).some((r) => r.forgot));
    expect(rows(log).find((r) => r.forgot)?.home).toBe(join(cwd, "home"));
  });

  // PR #25 review, 2026-11-22: every verdict gets its own folder (the warm agent opens each session there), and the
  // agent's own files go in the daemon's folder for them (bareHome), not the session's.
  it("opens each verdict's session in its own folder on the same warm agent; its files in bareHome", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "ion-bare-")));
    const log = join(base, "log");
    process.env.FAKE_ACP_RECORD = log;
    const sandbox = {
      kind: "none" as const,
      paths: { deny: [], read: [], write: [base], noWrite: [] },
      dataDir: base,
    };
    const home = join(base, "home");
    const one = mkdtempSync(join(base, "s-"));
    const two = mkdtempSync(join(base, "s-"));
    await verdict(judge, one, { sandbox, bareHome: home });
    await verdict(judge, two, { sandbox, bareHome: home });
    const opened = rows(log).filter((r) => r.cwd);
    expect(opened.map((r) => r.cwd)).toEqual([one, two]);
    expect(opened[0]!.pid).toBe(opened[1]!.pid);
    expect(opened[0]!.args).toEqual(["--bare-profile", home]);
  });

  // The user, 2026-11-29: ion's Grok judge (`grok … --agent-profile …/ion-judge.md`) outlived the daemon that started
  // it, so the evals said "left 1 process". A daemon's close stops its own warm agents (by its data folder), never
  // another daemon's.
  it("stops the warm agents of one data folder only", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "ion-bare-")));
    const log = join(base, "log");
    process.env.FAKE_ACP_RECORD = log;
    const box = (dataDir: string) => ({
      kind: "none" as const,
      paths: { deny: [], read: [], write: [base], noWrite: [] },
      dataDir,
    });
    await verdict(judge, mkdtempSync(join(base, "s-")), { sandbox: box(join(base, "one")) });
    await verdict(judge, mkdtempSync(join(base, "s-")), { sandbox: box(join(base, "two")) });
    const [one, two] = rows(log)
      .filter((r) => r.cwd)
      .map((r) => r.pid!);
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive(one!) && alive(two!)).toBe(true);
    // Waited for: the test run's own check found Grok's judge still there a moment after the daemon's close.
    await closeWarm(join(base, "one"));
    expect(alive(one!)).toBe(false);
    expect(alive(two!)).toBe(true);
  });

  // Sandbox eval on Grok, 2026-11-29: after the fix above, a judge asked for while the daemon was closing still
  // started, and outlived it ("left 1 process"). A closed data folder starts none, until a daemon opens it again.
  it("starts no warm agent for a data folder whose daemon closed, until it opens again", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "ion-bare-")));
    process.env.FAKE_ACP_RECORD = join(base, "log");
    const sandbox = {
      kind: "none" as const,
      paths: { deny: [], read: [], write: [base], noWrite: [] },
      dataDir: join(base, "data"),
    };
    await closeWarm(join(base, "data"));
    await expect(verdict(judge, mkdtempSync(join(base, "s-")), { sandbox })).rejects.toThrow(
      "ion is stopping",
    );
    await closeWarm(join(base, "data"), true);
    await expect(verdict(judge, mkdtempSync(join(base, "s-")), { sandbox })).resolves.toBeTruthy();
  });

  it("starts with the harness's bare arguments, every tool refused, on its fast model", async () => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "ion-bare-")));
    const log = join(cwd, "log");
    process.env.FAKE_ACP_RECORD = log;
    const events = await verdict(judge, cwd);
    const [r] = rows(log);
    expect(r?.args?.[0]).toBe("--bare-profile");
    expect(r?.gate).toMatch(/^http:\/\/127\.0\.0\.1:0\//);
    const started = events.find((e) => e.type === "run.started")?.data as { model: string; effort: string };
    expect(started.model).toBe("fake-2");
    expect(started.effort).toBe("low");
  });

  it("a chat's run still gets its own agent process", async () => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "ion-bare-")));
    const log = join(cwd, "log");
    process.env.FAKE_ACP_RECORD = log;
    await verdict(judge, cwd, { bare: false });
    await verdict(judge, cwd, { bare: false });
    const opened = rows(log).filter((r) => r.cwd);
    expect(opened[0]!.pid).not.toBe(opened[1]!.pid);
    expect(opened[0]!.args).toEqual([]);
  });

  // Judge eval, 2026-11-22: on opencode out of its free quota every verdict waited the judge's whole 30 s; the warm
  // agent's log said why at once, but only the silence check (60 s) ended the turn. A verdict now fails as soon as the
  // log says the agent can't go on, with its reason, and the next verdict's session hears its own log line too.
  it("fails a verdict at once when the warm agent's log says it can't go on", {
    timeout: 30_000,
  }, async () => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), "ion-bare-")));
    const h: AcpHarness = {
      ...judge,
      silenceMs: 60_000,
      logFailure: (line) => (line.includes("Free usage") ? "Fake ACP is out of quota" : null),
      logGiveUp: (line) => (line.includes("Free usage") ? { why: "Fake ACP is out of quota" } : null),
    };
    for (let i = 0; i < 2; i++) {
      const t0 = Date.now();
      const out = await verdictOf(h, cwd, "quota");
      expect(Date.now() - t0).toBeLessThan(10_000);
      expect(out.at(-2)).toMatchObject({ type: "error", data: { message: "Fake ACP is out of quota" } });
      expect(out.at(-1)).toEqual({ type: "run.finished", data: { status: "failed" } });
    }
  });
});

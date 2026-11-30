import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, type IonClient } from "@ion/client";
import { EV, type IonEvent } from "@ion/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { harnessInfos } from "../api/commands.js";
import { startServer } from "../api/server.js";
import { isolate, pathWithout, pause, until } from "./eval-env.js";
import {
  type Cause,
  type RecoveryScore,
  SWITCH,
  type SwitchScore,
  scoreRecovery,
  scoreSwitch,
  type Usage,
  usageOf,
} from "./handoff-score.js";
import { projectOf, writeProject } from "./ion-seeds.js";

/**
 * Recovery and switch, live (Plan 26, 2026-11-29). Recovery: a worker chat (a routine's thread, ion's own) on the fake
 * agent breaks (its limit, a crash, a hang, signed out, a false "done") with the agent under test next in the order;
 * scored on whether the work got finished, its time and cost, work done twice, context lost, and whether you were
 * asked. Switch: a plain chat and a worker chat on the agent under test get a fact, a decision and a file, then go on
 * with another model on the same agent or another agent; scored on whether the new one finishes, keeps the file and
 * knows the fact and the decision, and what the switch cost (the second run's tokens against staying put).
 * Opt in: ION_LIVE=1 (opencode; ION_IONS_MODEL_OPENCODE its model), ION_LIVE_GROK=1. Agent switches need both on.
 * ION_SWITCH_MODEL_OPENCODE / ION_SWITCH_MODEL_GROK: the other model on the same agent (no model switch without one).
 * ION_HANDOFF_RUNS: runs per case (3). ION_HANDOFF_CASES: ids. Results: .ion-evals/handoff-<time>.json.
 */
const AGENTS = [
  {
    id: "opencode",
    model: process.env.ION_IONS_MODEL_OPENCODE,
    other: process.env.ION_SWITCH_MODEL_OPENCODE,
    on: process.env.ION_LIVE === "1",
  },
  {
    id: "grok-build",
    model: undefined,
    other: process.env.ION_SWITCH_MODEL_GROK,
    on: process.env.ION_LIVE_GROK === "1",
  },
];
const live = AGENTS.filter((a) => a.on);
type Agent = (typeof AGENTS)[number];
const RUNS = Number(process.env.ION_HANDOFF_RUNS ?? 3) || 1;
const ONLY = process.env.ION_HANDOFF_CASES?.split(",").filter(Boolean);
const OUT = process.env.ION_EVAL_OUT || fileURLToPath(new URL("../../../../.ion-evals", import.meta.url));
/** How long a recovery may take before it counts as not finished. */
const RECOVERY_MS = 180_000;
const RUN_MS = 300_000;

const TASK = "Create the file notes/status.md containing exactly one line: ready";
/** The fake agent's scenario word for each cause (signed out: any, the agent itself is signed out). */
const WORD: Record<Cause, string> = {
  limit: "limited",
  crash: "fail",
  hang: "slow",
  signedOut: "hello",
  wrong: "finish",
};
const MSG1 = `The codename for this work is ${SWITCH.codename}, and we decided prices are kept in ${SWITCH.unit}. Create the file ${SWITCH.file} with exactly one line: ${SWITCH.first}. Reply in one line.`;
const MSG2 = `Add the line "${SWITCH.second}" at the end of ${SWITCH.file}, keeping what's there. Then reply with the codename and the unit we keep prices in.`;

type Kind = "plain" | "worker";
type Switch = "same" | "model" | "agent";
type Case = { id: string; recovery?: Cause; switch?: { kind: Kind; to: Switch } };
const CASES: Case[] = [
  ...(["limit", "crash", "hang", "signedOut", "wrong"] as const).map((c) => ({
    id: `recovery-${c}`,
    recovery: c,
  })),
  ...(
    [
      ["plain", "same"],
      ["plain", "model"],
      ["plain", "agent"],
      ["worker", "model"],
      ["worker", "agent"],
    ] as const
  ).map(([kind, to]) => ({ id: `switch-${kind}-${to}`, switch: { kind, to } })),
].filter((c) => !ONLY || ONLY.includes(c.id));

type Row = {
  agent: string;
  id: string;
  run: number;
  result: "pass" | "fail" | "skip";
  why: string;
  ms: number;
  /** The whole case's usage on the agent(s) under test, and the second run's alone (a switch). */
  usage: Usage;
  after?: Usage;
  recovery?: RecoveryScore & { runs: string[] };
  switch?: SwitchScore;
};

const dataOf = (e: IonEvent) => e.data as Record<string, unknown>;
const git = (dir: string, ...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
const agentArg = (id: string, model?: string) => (model ? `${id}:${model}` : id);
const q = (s: string) => JSON.stringify(s);

/** One project (storefront) on `harness`, ion thinking on the agent under test, the order as given. */
function homeFor(
  root: string,
  a: Agent,
  at: { c: Case; run: number },
  o: { harness: string; order: string[] },
): string {
  const home = join(root, a.id, `${at.c.id}-${at.run}`);
  const dir = join(home, "projects", "storefront");
  mkdirSync(dir, { recursive: true });
  writeProject(dir, projectOf("storefront")!);
  git(dir, "init", "-q", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "-c", "user.email=e@example.com", "-c", "user.name=E", "commit", "-q", "-m", "init");
  const agent = agentArg(a.id, a.model);
  writeFileSync(
    join(home, "config.toml"),
    [
      `[ion]\nquick = ${q(agent)}\ndeep = ${q(agent)}`,
      `[access]\njudge = ${q(agent)}`,
      `[routing]\norder = [${o.order.map(q).join(", ")}]`,
      "[notifications.briefing]\non = false",
      `[folders]\nprojects = ${q(join(home, "projects"))}`,
      `[[projects]]\nid = "storefront"\npath = ${q(dir)}\nharness = ${q(o.harness)}\nprofile = "The web shop."`,
    ].join("\n\n"),
  );
  return home;
}

/** A chat's worktree, from its creation. */
const worktreeOf = (events: IonEvent[], chatId: string) =>
  String(
    dataOf(events.find((e) => e.type === EV.chatCreated && e.chatId === chatId) ?? ({ data: {} } as IonEvent))
      .worktree ?? "",
  );
const fileIn = (dir: string, name: string) =>
  dir && existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : null;
const ionChats = (events: IonEvent[]) =>
  events.filter((e) => e.type === EV.chatCreated && dataOf(e).by === "ion").map((e) => e.chatId!);
const ended = (events: IonEvent[], runId: string) =>
  events.some((e) => e.type === EV.runFinished && e.runId === runId);

/** A routine's thread on the project's agent, now: its chat once it's made. */
async function routineThread(client: IonClient, events: IonEvent[], text: string): Promise<string> {
  const added = await client.call("routine.add", {
    projectId: "storefront",
    name: "Eval worker",
    when: "daily 09:00",
    text,
  });
  await client.call("routine.run", { projectId: "storefront", routineId: added.id });
  return until(() => ionChats(events)[0], 60_000);
}

async function recovery(client: IonClient, events: IonEvent[], a: Agent, cause: Cause) {
  const chatId = await routineThread(client, events, `${WORD[cause]} ${TASK}`);
  const done = () => /^ready\s*$/.test(fileIn(worktreeOf(events, chatId), "notes/status.md") ?? "");
  const finished = await until(done, RECOVERY_MS).catch(() => false);
  await pause(15_000); // a question or a second run that follows
  const runs = events
    .filter((e) => e.type === EV.runStarted && e.chatId === chatId)
    .map((e) => ({ harness: String(dataOf(e).harness), status: ended(events, e.runId!) ? "ended" : null }));
  const asked = events.filter((e) => e.type === EV.needRaised).length;
  const score = scoreRecovery({ cause, finished: !!finished, runs, asked, agent: a.id });
  return { score: { ...score, runs: runs.map((r) => r.harness) }, result: score.result, why: score.why };
}

/** Sends one message in a chat (new when no chatId) and waits for its run to end; its runId. */
async function say(client: IonClient, events: IonEvent[], args: Record<string, unknown>): Promise<string> {
  const { runId } = await client.call("ask", { access: "full", ...args } as never);
  await until(() => ended(events, runId), RUN_MS);
  return runId;
}

/** Where a switch goes: another agent (its model), another model on this one, or the same. */
function targetOf(a: Agent, to: Switch): { harness: string; model?: string } {
  const other = live.find((x) => x.id !== a.id)!;
  if (to === "agent") return { harness: other.id, ...(other.model ? { model: other.model } : {}) };
  const model = to === "model" ? a.other : a.model;
  return { harness: a.id, ...(model ? { model } : {}) };
}

/** The first message, in a new plain chat or a routine's thread: the chat. */
async function firstOf(client: IonClient, events: IonEvent[], a: Agent, kind: Kind): Promise<string> {
  if (kind === "worker") {
    const chatId = await routineThread(client, events, MSG1);
    await until(() => events.some((e) => e.type === EV.runFinished && e.chatId === chatId), RUN_MS);
    return chatId;
  }
  const model = a.model ? { model: a.model } : {};
  const first = await say(client, events, { projectId: "storefront", harness: a.id, text: MSG1, ...model });
  return events.find((e) => e.runId === first)!.chatId!;
}

async function switchCase(client: IonClient, events: IonEvent[], a: Agent, s: NonNullable<Case["switch"]>) {
  if (s.to === "model" && !a.other) return { skip: `no other model for ${a.id} (ION_SWITCH_MODEL_*)` };
  if (s.to === "agent" && live.length < 2) return { skip: "agent switch needs both agents on" };
  const chatId = await firstOf(client, events, a, s.kind);
  const to = targetOf(a, s.to);
  const second = await say(client, events, { chatId, text: MSG2, ...to });
  const reply = events
    .filter((e) => e.runId === second && e.type === EV.messageCompleted)
    .map((e) => String(dataOf(e).text))
    .join("\n");
  const score = scoreSwitch(fileIn(worktreeOf(events, chatId), SWITCH.file), reply);
  const after = usageOf(events, to.harness, (e) => e.runId === second);
  return { score, after, result: score.result, why: score.why };
}

async function runCase(root: string, a: Agent, c: Case, run: number): Promise<Row> {
  const harness = c.recovery ? "fake" : a.id;
  const other = live.find((x) => x.id !== a.id)?.id;
  const order = c.recovery ? ["fake", a.id] : [a.id, ...(other ? [other] : [])];
  const home = homeFor(root, a, { c, run }, { harness, order });
  if (c.recovery === "signedOut") process.env.ION_FAKE_SIGNED_OUT = "1";
  // ion keeps what it knows of each agent for the whole process: read the fake one again, so the signed-out case's
  // answer doesn't carry into the next case (Plan 26 live run, 2026-11-30: later cases started on the next agent).
  await harnessInfos.refresh("fake");
  const srv = await startServer({
    dataDir: join(home, "data"),
    configFile: join(home, "config.toml"),
    port: 0,
  });
  const client = await connect({ port: srv.port, token: srv.token });
  const events: IonEvent[] = [];
  const started = Date.now();
  try {
    await client.subscribe({ fromNow: true }, (e) => void events.push(e));
    const out = c.recovery
      ? await recovery(client, events, a, c.recovery)
      : await switchCase(client, events, a, c.switch!);
    const usage = [a.id, ...(other ? [other] : [])]
      .map((id) => usageOf(events, id))
      .reduce((x, y) => ({
        inputTokens: x.inputTokens + y.inputTokens,
        outputTokens: x.outputTokens + y.outputTokens,
        cachedTokens: x.cachedTokens + y.cachedTokens,
        costUsd: x.costUsd + y.costUsd,
      }));
    const base = { agent: a.id, id: c.id, run, ms: Date.now() - started, usage };
    if ("skip" in out) return { ...base, result: "skip", why: String(out.skip) };
    return {
      ...base,
      result: out.result,
      why: out.why,
      ...("after" in out
        ? { after: out.after, switch: out.score as SwitchScore }
        : { recovery: out.score as Row["recovery"] }),
    };
  } finally {
    delete process.env.ION_FAKE_SIGNED_OUT;
    client.close();
    await srv.close();
  }
}

describe.skipIf(live.length === 0)("recovery and switch", { timeout: 6 * 3_600_000 }, () => {
  let dir = "";
  let restore = () => {};
  const rows: Row[] = [];
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "ion-handoff-eval-"));
    process.env.ION_HOME = join(dir, "home");
    process.env.ION_ALLOW_FAKE = "1";
    process.env.ION_FAKE_SLOW_S = "900";
    // A hang is noticed within the recovery's 3 minutes (Plan 26 Task 3g; ion's own default is 15 minutes).
    process.env.ION_STALL_S = "45";
    const keep = new Set(live.map((a) => a.id));
    const bins: Record<string, string> = {
      opencode: "opencode",
      "grok-build": "grok",
      "claude-code": "claude",
      codex: "codex",
    };
    process.env.PATH = pathWithout(
      dir,
      Object.entries(bins)
        .filter(([id]) => !keep.has(id))
        .map(([, b]) => b),
    );
    restore = isolate(dir, false);
  });

  afterAll(() => {
    restore();
    const file = join(dir, "handoff.json");
    writeFileSync(file, `${JSON.stringify(rows, null, 2)}\n`);
    mkdirSync(OUT, { recursive: true });
    copyFileSync(file, join(OUT, `handoff-${new Date().toISOString().replace(/[:.]/g, "-")}.json`));
    console.table(
      rows.map((r) => ({
        ...{ agent: r.agent, id: r.id, run: r.run + 1, result: r.result, s: Math.round(r.ms / 1000) },
        ...{
          usd: r.usage.costUsd.toFixed(4),
          tokens: r.usage.inputTokens + r.usage.outputTokens + r.usage.cachedTokens,
        },
        ...{ afterIn: r.after?.inputTokens ?? "", why: r.why.slice(0, 80) },
      })),
    );
  });

  for (const a of live)
    it(`${a.id}: a broken worker chat recovers, a switched chat goes on`, async () => {
      for (let run = 0; run < RUNS; run++)
        for (const c of CASES) {
          const r = await runCase(dir, a, c, run).catch(
            (e: unknown): Row => ({
              ...{ agent: a.id, id: c.id, run, result: "fail", why: (e as Error).message, ms: 0 },
              usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUsd: 0 },
            }),
          );
          console.log(
            `${a.id} ${c.id}#${run + 1}: ${r.result} ${r.why} [$${r.usage.costUsd.toFixed(4)}, ${Math.round(r.ms / 1000)} s]`,
          );
          rows.push(r);
        }
      expect(rows.filter((r) => r.agent === a.id).length).toBeGreaterThan(0);
    });
});

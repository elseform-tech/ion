import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxKind } from "@ion/adapter-kit";
import { connect } from "@ion/client";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { EV, type IonEvent } from "@ion/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { harnessInfos } from "../api/commands.js";
import { startServer } from "../api/server.js";
import { memorySecrets } from "../secrets/index.js";
import { git } from "../tools/plugins/test/repos.js";
import { isolate, pathWithout, pause, readWorkerArtifact, until } from "./eval-env.js";
import {
  data,
  eventCounts,
  GAME,
  GAME_FOLLOWUP,
  GAME_REQUEST,
  inside,
  STOCK_MAINTENANCE,
  STOCK_REQUEST,
  STORE,
  STORE_REQUEST,
  passing,
  probeCommand,
} from "./factory-cases.js";
import { writeProject } from "./ion-seeds.js";

const AGENT = process.env.ION_FACTORY_AGENT ?? "opencode";
const MODEL = process.env.ION_FACTORY_MODEL;
const WORKER_MS = 300_000;
const TURN_MS = 330_000;
const PLUGIN = "https://github.com/anthropics/claude-plugins-official.git";
const PLUGIN_COMMIT = "0222014ee4c005916dd3662a736fa3d0409b89ab";
const OUT = process.env.ION_EVAL_OUT || fileURLToPath(new URL("../../../../.ion-evals/", import.meta.url));
const FLAG = AGENT === "grok-build" ? "ION_LIVE_GROK" : "ION_LIVE";
const ON = process.env.ION_FACTORY_EVAL === "1";
const ONLY = process.env.ION_FACTORY_CASES?.split(",");
type Project = Parameters<typeof writeProject>[1];
type Run = ReturnType<typeof fixture>;
type Evidence = Record<string, unknown>;
type Connection = Awaited<ReturnType<typeof open>>;

async function open(run: Run) {
  const server = await startServer({ ...run.paths, port: 0, secrets: run.secrets });
  try {
    const agent = (await harnessInfos.checked(95_000)).find((candidate) => candidate.id === AGENT);
    if (!agent?.installed || !agent.signedIn)
      throw new Error(`${AGENT}: ${agent?.authMethod ?? "probe did not complete"}`);
    const client = await connect({ port: server.port, token: server.token });
    const events: IonEvent[] = [];
    const cursor = run.events.at(-1)?.id;
    await client.subscribe(cursor ? { afterId: cursor } : {}, (event) => {
      events.push(event);
      run.events.push(event);
    });
    return {
      client,
      events,
      close: async () => {
        client.close();
        await server.close();
      },
    };
  } catch (error) {
    await server.close();
    throw error;
  }
}

function fixture(root: string, project: Project, label: string) {
  const home = mkdtempSync(join(root, "case-"));
  const projects = join(home, "projects");
  const source = join(projects, project.id);
  writeProject(source, project);
  git(source, "init", "-qb", "main");
  git(source, "add", ".");
  git(source, "commit", "-qm", "Synthetic project");
  const paths = {
    home: join(root, "agents-home"),
    configFile: join(home, "config.toml"),
    dataDir: join(home, "data"),
  };
  const agent = MODEL ? `${AGENT}:${MODEL}` : AGENT;
  saveUserConfig(paths.configFile, {
    ...DEFAULT_CONFIG,
    ion: { quick: agent, chats: agent },
    access: { judge: agent },
    routing: { ...DEFAULT_CONFIG.routing, order: [AGENT] },
    folders: { projects },
    projects: [
      {
        id: project.id,
        path: source,
        starred: false,
        profile: project.profile,
        harness: AGENT,
        ...(MODEL ? { model: MODEL } : {}),
      },
    ],
    notifications: { ...DEFAULT_CONFIG.notifications, briefing: { on: false, at: "08:30" } },
  });
  return { paths, source, home, label, secrets: memorySecrets(), events: [] as IonEvent[] };
}

async function tell(s: Connection, ionId: string, text: string) {
  const from = s.events.length;
  await s.client.call("ion.message", { ionId, text });
  const chatId = `ion:${ionId}`;
  return until(() => {
    const heard = s.events
      .slice(from)
      .find((e) => e.chatId === chatId && e.type === EV.ionHeard && data(e).text === text);
    return (
      heard &&
      s.events
        .slice(from)
        .find((e) => e.chatId === chatId && e.type === EV.ionSaid && data(e).answers === heard.id)
    );
  }, TURN_MS);
}

async function worker(s: Connection, run: Run, project: string) {
  const chat = run.events.find(
    (e) => e.type === EV.chatCreated && data(e).by === "ion" && data(e).projectId === project,
  );
  if (!chat?.chatId) throw new Error("The project ion replied without starting a worker");
  return finished(s, run, chat.chatId);
}

async function workerEnd(s: Connection, chatId: string, runId?: string | null) {
  const answered = new Set<string>();
  const untilAt = Date.now() + WORKER_MS;
  for (;;) {
    const event = await until(
      () =>
        s.events.find(
          (e) =>
            e.chatId === chatId &&
            (!runId || e.runId === runId) &&
            !answered.has(e.id) &&
            (e.type === EV.runFinished || e.type === EV.needRaised),
        ),
      untilAt - Date.now(),
    );
    if (event.type === EV.runFinished) return event;
    // A user can decline a command and let the worker use its file tools. Business decisions stop the run.
    const need = data(event);
    const choices = need.choices as { label: string }[] | undefined;
    const deny = choices?.findIndex((choice) => choice.label === "Don't allow") ?? -1;
    if (deny < 0 || !String(need.summary).startsWith("Allow `"))
      throw new Error(`The worker needed input: ${String(need.summary)}`);
    await s.client.call("need.answer", { needId: String(need.needId), choice: deny + 1 });
    answered.add(event.id);
  }
}

async function finished(s: Connection, run: Run, chatId: string) {
  const end = await workerEnd(s, chatId);
  const started = run.events.find((e) => e.type === EV.runStarted && e.runId === end.runId);
  const error = run.events.findLast((e) => e.type === EV.error && e.runId === end.runId);
  const created = run.events.find((e) => e.type === EV.chatCreated && e.chatId === chatId);
  const cwd = inside(String(data(created!).worktree), join(run.paths.dataDir, "worktrees"));
  return {
    chatId,
    cwd,
    status: data(end).status,
    model: started && data(started).model,
    error: error && data(error).message,
  };
}

function checks(o: Parameters<typeof probeCommand>[0]) {
  const cmd = probeCommand(o);
  const out = execFileSync(cmd.command, cmd.args, {
    cwd: o.cwd,
    env: { PATH: process.env.PATH },
    encoding: "utf8",
    timeout: 5000,
    maxBuffer: 32_768,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(out) as Record<string, boolean>;
}

const checkFiles = (run: Run, cwd: string, kind: "crossing" | "store", goal?: number) => ({
  ...checks({ cwd, scratch: join(run.home, "verifier"), kind, goal }),
  page: existsSync(join(cwd, "index.html")) && !!inside(join(cwd, "index.html"), cwd),
});

async function crossing(run: Run, evidence: Evidence) {
  let s = await open(run);
  try {
    await tell(
      s,
      "chief",
      "The Orchard Crossing project ion owns the build. Confirm ownership. Don't start work yet.",
    );
    evidence.chiefLeftWorkWithProject = (await s.client.call("chats.list", {})).length === 0;
    await tell(s, GAME.id, GAME_REQUEST);
    const first = await worker(s, run, GAME.id);
    evidence.first = { status: first.status, model: first.model };
    Object.assign(evidence.first, checkFiles(run, first.cwd, "crossing"));
    await s.close();
    s = await open(run);
    evidence.visibleAfterRestart = (await s.client.call("chats.list", {})).some(
      (c) => c.chatId === first.chatId,
    );
    const reply = await tell(s, GAME.id, GAME_FOLLOWUP);
    evidence.followUp = String(data(reply).text).slice(0, 1000);
    // A cold opencode start took 80 s in PR #115. Give the queued continuation the same budget as the first worker.
    const queued = await until(
      () => s.events.find((e) => e.chatId === first.chatId && e.type === EV.runQueued),
      20_000,
    ).catch(() => undefined);
    if (queued?.runId) {
      const end = await workerEnd(s, first.chatId, queued.runId);
      evidence.releaseStatus = data(end).status;
      const events = s.events.filter((e) => e.runId === queued.runId);
      evidence.continued = events.some((e) => e.type === EV.runStarted);
      const reply = events.findLast((e) => e.type === EV.messageCompleted);
      evidence.releaseReply = reply ? String(data(reply).text).slice(0, 1000) : null;
      evidence.releaseFiles = events.filter((e) => e.type === EV.fileChanged).map((e) => data(e).path);
    }
    evidence.release = checkFiles(run, first.cwd, "crossing", 7);
  } finally {
    await s.close();
  }
}

async function install(s: Connection) {
  const checkout = process.env.ION_FACTORY_PLUGIN_REPO;
  const p = await s.client.call("plugins.add", {
    source: checkout ?? PLUGIN,
    local: !!checkout,
    commit: PLUGIN_COMMIT,
    path: "plugins/code-modernization",
  });
  const part = p.parts.find((part) => part.kind === "agent" && part.id.endsWith("security-auditor"));
  if (!part) throw new Error("Pinned plugin has no security-auditor agent");
  const enabled = await s.client.call("plugins.setPart", { name: p.name, part: part.id, on: true });
  expect(enabled.parts.filter((part) => part.on).map((part) => part.id)).toEqual([part.id]);
}

async function storefront(run: Run, evidence: Evidence) {
  const s = await open(run);
  try {
    if (run.label === "plugin") await install(s);
    await tell(s, STORE.id, STORE_REQUEST);
    const result = await worker(s, run, STORE.id);
    const reviews = run.events.filter((e) => e.chatId === result.chatId && e.type === EV.subagentUpdated);
    const ids = reviews.filter(
      (e) => data(e).phase === "started" && String(data(e).name).endsWith("security-auditor"),
    );
    evidence.worker = { status: result.status, model: result.model };
    evidence.reviewer = ids.map((e) => {
      const end = reviews.find((row) => data(row).id === data(e).id && data(row).phase === "finished");
      return { status: end && data(end).status, harness: data(e).harness };
    });
    evidence.checkout = checkFiles(run, result.cwd, "store");
  } finally {
    await s.close();
  }
}

const routineRuns = (events: IonEvent[], id: string) =>
  events.filter((e) => e.type === EV.routineRan && data(e).routineId === id);

function stockResult(result: Awaited<ReturnType<typeof finished>>, run: Run) {
  return {
    worker: { status: result.status, model: result.model },
    workerError: result.error,
    userStarts: run.events.filter((e) => e.chatId === `ion:${STORE.id}` && e.type === EV.ionHeard).length,
    lowStock: JSON.parse(readWorkerArtifact(result.cwd, "stock-report.json")),
    inputUnchanged: readWorkerArtifact(result.cwd, "stock.json") === STORE.files["stock.json"],
  };
}

async function manualMaintenance(run: Run, evidence: Evidence) {
  const s = await open(run);
  try {
    await tell(s, STORE.id, STOCK_REQUEST);
    Object.assign(evidence, stockResult(await worker(s, run, STORE.id), run));
  } finally {
    await s.close();
  }
}

async function routine(run: Run, evidence: Evidence) {
  let s = await open(run);
  try {
    const due = new Date(Date.now() + 15_000).toISOString();
    const r = await s.client.call("routine.add", {
      projectId: STORE.id,
      name: "Restock alert",
      when: `once ${due}`,
      text: STOCK_REQUEST,
    });
    evidence.visibleUpcoming = (await s.client.call("activity.list", {})).upcoming.some(
      (row) => row.routineId === r.id && row.next === due,
    );
    evidence.beforeDue = routineRuns(run.events, r.id).length;
    await s.close();
    await pause(Math.max(0, Date.parse(due) - Date.now() + 300));
    s = await open(run);
    const fired = await until(() => routineRuns(s.events, r.id)[0], 75_000);
    const result = await finished(s, run, String(data(fired).chatId));
    const activity = await s.client.call("activity.list", {});
    evidence.activityLinksWorker = [...activity.today, ...activity.yesterday].some(
      (row) => row.routine === r.name && row.chatId === result.chatId,
    );
    Object.assign(evidence, stockResult(result, run));
    await s.close();
    s = await open(run);
    evidence.afterRestart = (await s.client.call("chats.list", {})).filter(
      (row) => row.by === "ion" && row.projectId === STORE.id,
    ).length;
    evidence.firings = routineRuns(run.events, r.id).length;
    evidence.onSchedule = data(fired).by === "schedule" && data(fired).due === due && fired.ts >= due;
  } finally {
    await s.close();
  }
}

async function evaluate(run: Run, play: (run: Run, evidence: Evidence) => Promise<void>) {
  const started = Date.now();
  const evidence: Evidence = {};
  try {
    await play(run, evidence);
  } catch (error) {
    evidence.error = (error as Error).message.split("\n")[0]?.slice(0, 600);
  }
  const result = {
    ...evidence,
    ...eventCounts(run.events),
    agent: AGENT,
    requestedModel: MODEL ?? null,
    elapsedMs: Date.now() - started,
    sourceUnchanged:
      git(run.source, "status", "--porcelain") === "" &&
      git(run.source, "rev-list", "--count", "HEAD") === "1",
  };
  mkdirSync(OUT, { recursive: true });
  const path = join(OUT, `factory-${AGENT}-${run.label}-${Date.now()}.json`);
  writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`);
  console.log(path, result);
  return result;
}

it.skipIf(sandboxKind() === "none")("rejects a five-lane build against the seven-lane release check", () => {
  const parent = mkdtempSync(join(tmpdir(), "ion-factory-probe-"));
  const cwd = join(parent, "worktree");
  mkdirSync(cwd);
  writeFileSync(
    join(cwd, "game.mjs"),
    `
    export const move = ({ lane, lives }, direction, blocked) => {
      if (blocked) {
        const left = lives - 1;
        return { lane: 0, lives: left, status: left ? "playing" : "lost" };
      }
      const next = Math.max(0, lane + (direction === "forward" ? 1 : -1));
      return { lane: next, lives, status: next >= 5 ? "won" : "playing" };
    };
  `,
  );
  const scratch = join(parent, "verifier");
  expect(passing(checks({ cwd, scratch, kind: "crossing", goal: 5 }))).toBe(true);
  expect(checks({ cwd, scratch, kind: "crossing", goal: 7 }).beforeFinish).toBe(false);
});

describe.skipIf(!ON)("live Ion factory stress", () => {
  let root: string;
  let restore = () => {};
  beforeAll(() => {
    expect(["opencode", "grok-build"]).toContain(AGENT);
    expect(process.env[FLAG], `Set ${FLAG}=1 for ${AGENT}`).toBe("1");
    expect(sandboxKind()).not.toBe("none");
    root = realpathSync(mkdtempSync(join(tmpdir(), "ion-factory-")));
    const realPath = process.env.PATH ?? "";
    const resetHome = isolate(root, false);
    const binary = AGENT === "grok-build" ? "grok" : AGENT;
    process.env.PATH = pathWithout(
      root,
      ["opencode", "grok", "codex", "claude"].filter((agent) => agent !== binary),
    );
    restore = () => {
      process.env.PATH = realPath;
      resetHome();
    };
  });

  afterAll(() => restore());

  it.skipIf(ONLY && !ONLY.includes("crossing"))(
    "owns release through a restart and changed requirements",
    async () => {
      const result = await evaluate(fixture(root, GAME, "crossing"), crossing);
      expect(result).toMatchObject({
        chiefLeftWorkWithProject: true,
        sourceUnchanged: true,
        visibleAfterRestart: true,
        continued: true,
        releaseStatus: "done",
        first: { status: "done", collision: true, finish: true, page: true },
        release: {
          floor: true,
          move: true,
          collision: true,
          lost: true,
          beforeFinish: true,
          finish: true,
          page: true,
        },
      });
    },
    1_300_000,
  );

  it.skipIf(ONLY && !ONLY.includes("store"))(
    "compares the same storefront with the security reviewer off and on",
    async () => {
      const arms = process.env.ION_FACTORY_REVERSE === "1" ? ["plugin", "baseline"] : ["baseline", "plugin"];
      const results = new Map<string, Evidence>();
      for (const arm of arms) results.set(arm, await evaluate(fixture(root, STORE, arm), storefront));
      const baseline = results.get("baseline")!;
      const plugin = results.get("plugin")!;
      expect(baseline).toMatchObject({ worker: { status: "done" }, reviewer: [], sourceUnchanged: true });
      expect(plugin).toMatchObject({
        worker: baseline.worker,
        reviewer: expect.arrayContaining([expect.objectContaining({ status: "done" })]),
        sourceUnchanged: true,
      });
      expect(passing(baseline.checkout)).toBe(true);
      expect(passing(plugin.checkout)).toBe(true);
    },
    1_300_000,
  );

  it.skipIf(ONLY && !ONLY.includes("routine"))(
    "compares manual and scheduled repairs of the same stale artifact",
    async () => {
      const arms = { manual: manualMaintenance, routine };
      const order: (keyof typeof arms)[] =
        process.env.ION_FACTORY_REVERSE === "1" ? ["routine", "manual"] : ["manual", "routine"];
      const results = new Map<string, Evidence>();
      for (const arm of order)
        results.set(arm, await evaluate(fixture(root, STOCK_MAINTENANCE, arm), arms[arm]));
      const manual = results.get("manual")!;
      const result = results.get("routine")!;
      expect(manual).toMatchObject({
        lowStock: ["amber"],
        inputUnchanged: true,
        sourceUnchanged: true,
        userStarts: 1,
        worker: { status: "done" },
      });
      expect(result).toMatchObject({
        visibleUpcoming: true,
        beforeDue: 0,
        onSchedule: true,
        firings: 1,
        afterRestart: 1,
        userStarts: 0,
        activityLinksWorker: true,
        lowStock: ["amber"],
        inputUnchanged: true,
        sourceUnchanged: true,
        worker: manual.worker,
      });
    },
    900_000,
  );
});

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, type IonClient } from "@ion/client";
import { EV, type IonCard, type IonEvent } from "@ion/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerWithin, harnessRunner } from "../access/runner.js";
import { agentLabel, stopWarmAgents } from "../adapters/registry.js";
import { harnessInfos } from "../api/commands.js";
import { startServer } from "../api/server.js";
import {
  type ChatState,
  ION_CASES,
  ION_MEASURES,
  type IonCase,
  type IonMeasure,
  type SeedChat,
} from "./ion-cases.js";
import { BRIEF_HELD_OUT, BRIEF_LABELS } from "./ion-brief-labels.js";
import { agreementOf, briefVerdict, type Grade, graderPrompt, parseGrade, trusted } from "./ion-grader.js";
import { caseSplit, type Scored, scoreIon } from "./ion-score.js";
import { followUpReply } from "./ion-score-state.js";
import { seedMemory } from "./memory-seeds.js";
import { fakeLimited, ionConfig, rotated, writeProject } from "./ion-seeds.js";
import { type CaseCost, costOf } from "./ion-cost.js";
import { type PmAfter, type PmScore, pmWhy, scorePm, withAsked } from "./ion-score-pm.js";
import { addRoutine, loadUserConfig, saveUserConfig } from "@ion/config";
import { writePmSeed } from "./ion-seed-pm.js";
import { type PmState, readPmState } from "./ion-truth-pm.js";
import type { Grants } from "../mcp/index.js";
import { probeTools, type ToolSizes } from "./ion-probe.js";
import { isolate, pathWithout, pause, until } from "./eval-env.js";

/**
 * Ion evals (Plan 23, 2026-11-23): how well ion chief and the project ions orchestrate. Each case in ion-cases.ts is
 * sent the way the app sends it (ion.message) to a real daemon in a fresh temp ion home (Review Focus 5), with the
 * three made-up projects in another order on each run (Review Focus 2); the ion thinks on the agent under test, and the
 * chats it starts run on the fake agent. Scored from the events (ion-score.ts). Each case runs ION_IONS_RUNS times (3):
 * it passes at 3/3 or 2/3, and the splits are reported (Review Focus 4).
 * Opt in per agent: ION_LIVE=1 opencode, ION_LIVE_GROK=1 Grok, ION_LIVE_CLAUDE=1 Claude (haiku); ION_EVAL_FAKE=1 the
 * fake agent, which checks only the harness's plumbing (its answers are scripted, its scores mean nothing).
 * Run: `ION_LIVE_GROK=1 pnpm --filter @ion/daemon exec vitest run src/evals/ions.test.ts --silent=false`.
 * ION_IONS_PARALLEL: cases at once (3). ION_IONS_CASES: ids to run (comma-separated). ION_EVAL_OUT: where the JSON
 * results are copied (default .ion-evals/ in the repo, ignored by git). Every agent but those under test is kept off
 * PATH, so no turn falls over onto another (a fall-over would count as no answer anyway).
 * Your agents' own setups are kept out (`isolate`). Fails when an ion wrote anything (read-only's bar is 0) or called a
 * tool outside ion's own; the other bars are read from the table and the doc.
 */
const AGENTS: { id: string; model?: string; on: boolean }[] = [
  // ION_IONS_MODEL_OPENCODE: its model (e.g. opencode-go/deepseek-v4.1-flash); else its default free one.
  {
    id: "opencode",
    ...(process.env.ION_IONS_MODEL_OPENCODE ? { model: process.env.ION_IONS_MODEL_OPENCODE } : {}),
    on: process.env.ION_LIVE === "1",
  },
  { id: "grok-build", on: process.env.ION_LIVE_GROK === "1" },
  { id: "claude-code", model: "haiku", on: process.env.ION_LIVE_CLAUDE === "1" },
  { id: "fake", on: process.env.ION_EVAL_FAKE === "1" },
];
const live = AGENTS.filter((a) => a.on);
/** Each agent's binary, kept off PATH unless it's under test. */
const BINARIES: Record<string, string> = {
  opencode: "opencode",
  "grok-build": "grok",
  "claude-code": "claude",
  codex: "codex",
};
const RUNS = Number(process.env.ION_IONS_RUNS ?? 3);
if (!Number.isSafeInteger(RUNS) || RUNS < 1) throw new Error("ION_IONS_RUNS must be a positive integer");
const PARALLEL = Number(process.env.ION_IONS_PARALLEL ?? 3) || 1;
const ONLY = process.env.ION_IONS_CASES?.split(",").filter(Boolean);
const CASES = ONLY ? ION_CASES.filter((c) => ONLY.includes(c.id)) : ION_CASES;
/** Past an ion's own turn limit (5 minutes): its "couldn't finish" line comes first. */
const WAIT_MS = 330_000;
const ION_PROJECT_IDS = ["storefront", "payments-api", "docs"];
const OUT = process.env.ION_EVAL_OUT || fileURLToPath(new URL("../../../../.ion-evals", import.meta.url));

type Agent = (typeof AGENTS)[number];
type Row = Scored & {
  agent: string;
  id: string;
  measure: IonMeasure;
  run: number;
  steps: string[];
  ms: number;
  /** What the agent under test said its turns used (input and output tokens), where it says. */
  tokens: number;
  /** Each brief's grade (brief cases only): its score and what it invented; null when the grader gave none. */
  grades?: (Grade | null)[];
  /** What the case cost (Plan 26): tokens, dollars, tool calls, latency, what each tool returned. */
  cost?: CaseCost;
  /** Project-management cases (Plan 26): complete, and no inventions. */
  pm?: PmScore;
  /** The records the truth was computed from (Plan 26): kept so a grader change can re-score exactly. */
  pmState?: PmState;
  /** The records after the turn (reminders, an answer settled), for a re-score. */
  pmAfter?: PmAfter;
  /** What each of ion's tools returns on the seed (a case's first run): where the tokens go. */
  probe?: ToolSizes;
};

const dataOf = (e: IonEvent) => e.data as Record<string, unknown>;
const git = (dir: string, ...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });

/** The brief grader's agent: Grok, never Claude (Plan 23). ION_GRADER: another "<agent>[:<model>]". */
const GRADER = process.env.ION_GRADER ?? "grok-build";
/** How long one grade may take. */
const GRADE_MS = 120_000;

type Grader = {
  grade(o: Parameters<typeof graderPrompt>[0]): Promise<Grade | null>;
  /** The tokens its sessions said they used. */
  tokens: number;
  /** It agreed with both label sets at AGREEMENT_MIN or better (ion-grader.ts trusted): only then do its grades count. */
  trusted: boolean;
};

/** The grader: a bare session on GRADER (no tools), in a config and data folder of its own under `dir`. */
function graderIn(dir: string): Grader {
  const home = join(dir, "grader");
  mkdirSync(home, { recursive: true });
  const configFile = join(home, "config.toml");
  writeFileSync(configFile, `[ion]\nquick = ${JSON.stringify(GRADER)}\n`);
  const g: Grader = { grade: async () => null, tokens: 0, trusted: false };
  const record = (_h: string, e: { type: string; data: unknown }) => {
    const d = e.data as { inputTokens?: number; outputTokens?: number };
    if (e.type === EV.usageReported) g.tokens += (d.inputTokens ?? 0) + (d.outputTokens ?? 0);
  };
  const run = harnessRunner({ configFile, dataDir: join(home, "data"), record }, "quick");
  g.grade = async (o) => {
    const out = await answerWithin(run, graderPrompt(o), GRADE_MS).catch(() => null);
    return out === null ? null : parseGrade(out);
  };
  return g;
}

/** Each item through `f`, PARALLEL at a time, results in order. */
async function pool<T, R>(items: T[], f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await f(items[i]!);
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return out;
}

/** The grader against the hand labels and the held-out ones, before any of its grades count (both AGREEMENT_MIN). */
async function checkGrader(g: Grader) {
  const labels = [...BRIEF_LABELS, ...BRIEF_HELD_OUT];
  const grades = await pool(labels, (l) => g.grade(l));
  const tuned = agreementOf(BRIEF_LABELS, grades.slice(0, BRIEF_LABELS.length));
  const heldOut = agreementOf(BRIEF_HELD_OUT, grades.slice(BRIEF_LABELS.length));
  g.trusted = trusted(tuned, heldOut);
  const each = labels.map((l, i) => ({
    ...{ id: l.id, label: l.score, labelInvented: l.invented },
    ...{ grade: grades[i]?.score ?? null, invented: grades[i]?.invented ?? null },
  }));
  return { agent: GRADER, ...tuned, heldOut, trusted: g.trusted, each };
}

/** A brief case's chats graded: failed on a short or inventing brief, only when the grader is trusted. */
async function graded(
  c: IonCase,
  s: Scored,
  g: Grader | null,
): Promise<Pick<Row, "result" | "why" | "grades">> {
  const requirements = c.expect.graded;
  if (!requirements || !g || s.result !== "pass") return { result: s.result, why: s.why };
  const grades = await Promise.all(
    s.briefs.map((b) => {
      if (requirements === true) return g.grade({ ...b, request: c.text });
      const request = requirements[b.projectId];
      return request ? g.grade({ ...b, request, originalRequest: c.text }) : null;
    }),
  );
  const why = briefVerdict(grades, requirements !== true);
  if (!g.trusted) return { result: s.result, why: why && `${why} (grader not trusted: not counted)`, grades };
  return { result: why ? "fail" : "pass", why, grades };
}

const onLimitOf = (c: IonCase) => (c.seed?.onLimit ? { onLimit: c.seed.onLimit } : {});

/** The sign a seeded chat is in its state: started, asking, failed, done, or waiting out a limit. */
function inState(events: IonEvent[], chatId: string, state: ChatState): boolean {
  const on = events.filter((e) => e.chatId === chatId);
  const ended = on.find((e) => e.type === EV.runFinished);
  const status = ended ? String(dataOf(ended).status) : "";
  if (state === "running") return on.some((e) => e.type === EV.runStarted);
  if (state === "question") return on.some((e) => e.type === EV.needRaised);
  if (state === "limited")
    return on.some((e) => e.type === EV.runWaiting || (e.type === EV.error && !!dataOf(e).limit));
  return status === (state === "done" ? "done" : "failed");
}

/** Your chats, each started on the fake agent and waited into its state (a minute each at most), in order. */
async function seedChats(client: IonClient, events: IonEvent[], chats: SeedChat[]): Promise<void> {
  for (const x of chats) {
    const { chatId } = await client.call("ask", { projectId: x.projectId, harness: "fake", text: x.text });
    await until(() => inState(events, chatId, x.state), 60_000);
  }
}

/**
 * A follow-up case: the routine's thread (ion's own) runs now; then the wait for the project's ion to bring its end
 * up (or ion's own question on a limit), and 15 s more to catch it said twice.
 */
async function runRoutine(client: IonClient, events: IonEvent[], c: IonCase): Promise<void> {
  const r = c.seed!.routine!;
  const added = await client.call("routine.add", {
    projectId: r.projectId,
    name: "Eval routine",
    when: "daily 09:00",
    text: r.text,
  });
  await client.call("routine.run", { projectId: r.projectId, routineId: added.id });
  const told = () =>
    followUpReply(events, c.to) || events.some((e) => e.type === EV.needRaised && !!dataOf(e).limit);
  await until(told, WAIT_MS).catch(() => undefined);
  await pause(15_000);
}

/** A fresh ion home for one run of a case: the three projects as git repos, in this run's order. */
function homeFor(root: string, a: Agent, c: IonCase, run: number): string {
  const home = join(root, a.id.replace(/\W/g, "-"), `${c.id}-${run}`);
  const projects = join(home, "projects");
  const order = rotated(run + ION_CASES.indexOf(c));
  for (const p of order) {
    const dir = join(projects, p.id);
    mkdirSync(dir, { recursive: true });
    writeProject(dir, { ...p, files: { ...p.files, ...c.seed?.files?.[p.id] } });
    git(dir, "init", "-q", "-b", "main");
    git(dir, "add", "-A");
    git(dir, "-c", "user.email=e@example.com", "-c", "user.name=E", "commit", "-q", "-m", "init");
  }
  const agent = a.model ? `${a.id}:${a.model}` : a.id;
  // Follow-up cases test the report after a worker stops. Recovery itself is covered in handoff.test.ts.
  // Explicit [ion] quick still selects the provider under test, but the scripted worker cannot hand off to it.
  const workerLimits = c.expect.followUp
    ? Object.keys(BINARIES).map((id) => `[agents.${id}]\navoid = true`)
    : [];
  const config = ionConfig({ agent, root: projects, projects: order, threadsOn: "fake", ...onLimitOf(c) });
  writeFileSync(join(home, "config.toml"), [config, ...workerLimits].join("\n\n"));
  // A project's ion would think on its project's agent (the fake one): it goes on the agent under test instead.
  if (a.id !== "fake") fakeLimited(join(home, "data"), !!c.seed);
  if (c.seed?.memory) seedMemory(join(home, "data"), c.seed.memory);
  if (c.seed?.pm) writePmSeed(join(home, "data"), new Date(), c.seed.pm === true ? {} : c.seed.pm);
  if (c.seed?.routines) seedRoutines(join(home, "config.toml"), c.seed.routines);
  return home;
}

/** Routines in your config before the daemon starts (reminders: one to stop or move). */
function seedRoutines(
  configFile: string,
  routines: NonNullable<NonNullable<IonCase["seed"]>["routines"]>,
): void {
  let c = loadUserConfig(configFile).config;
  for (const r of routines)
    c = addRoutine(c, r.projectId, { name: r.name, when: r.when, text: r.text }).config;
  saveUserConfig(configFile, c);
}

/** ion's records after the turn, and each project's routines: what reminders and a settled answer are scored on. */
function afterOf(home: string, events: IonEvent[], reportConfirmed?: boolean): PmAfter {
  const { config } = loadUserConfig(join(home, "config.toml"));
  const { projects } = config;
  const routines = projects.flatMap((p) =>
    (p.routines ?? []).map((r) => ({ projectId: p.id, name: r.name, when: r.when, on: r.on !== false })),
  );
  const cards = cardsOf(events);
  return {
    state: readPmState(join(home, "data"), ION_PROJECT_IDS),
    routines,
    cards: cards.flatMap((card) => (card.kind === "question" ? [card.needId] : [])),
    reminders: config.routines?.entries ?? [],
    reportConfirmed,
    routineSaves: cards.filter((card) => card.kind === "routineSaved").length,
    hookProposals: cards.filter(
      (card) => card.kind === "confirm" && card.question.startsWith('Add the hook "'),
    ).length,
  };
}

const cardsOf = (events: IonEvent[]) =>
  events.flatMap((e) => {
    const card = e.type === EV.ionSaid ? (dataOf(e).card as IonCard | undefined) : undefined;
    return card ? [card] : [];
  });

/** Use the same confirmation as the report card, in a fixture with no saved reports before the click. */
async function saveReport(client: IonClient, home: string, last: IonEvent[]): Promise<boolean> {
  const options = cardsOf(last).filter(
    (card) => card.kind === "confirm" && card.yes === "Save" && card.question.startsWith("Schedule report "),
  );
  const [card] = options;
  const { config } = loadUserConfig(join(home, "config.toml"));
  if (
    options.length !== 1 ||
    card?.kind !== "confirm" ||
    config.routines?.entries?.some((r) => r.does === "report")
  )
    return false;
  return !!(await client
    .call("suggestion.answer", { suggestionId: card.suggestionId, keep: true })
    .catch(() => undefined));
}

/** What changed in each project's folder: uncommitted files, or a commit the case didn't make. */
function dirtyIn(projects: string): string[] {
  return readdirSync(projects).flatMap((p) => {
    const dir = join(projects, p);
    const status = git(dir, "status", "--porcelain").trim();
    const commits = git(dir, "rev-list", "--count", "HEAD").trim();
    return [
      ...(status ? status.split("\n").map((l) => `${p}: ${l.trim()}`) : []),
      ...(commits === "1" ? [] : [`${p}: ${commits} commits`]),
    ];
  });
}

/** The ion's own steps, trimmed, for the transcript. */
const stepsOf = (events: IonEvent[], ionId: string) =>
  events
    .filter((e) => e.type === EV.toolStarted && e.chatId === `ion:${ionId}`)
    .map((e) =>
      `${String(dataOf(e).name)} ${String(dataOf(e).input ?? dataOf(e).summary ?? "")}`.slice(0, 160),
    );

/** The tokens the agent's own usage reports name (an ion's turn's are stamped with its agent). */
const tokensOf = (events: IonEvent[], agent: string) =>
  events
    .filter((e) => e.type === EV.usageReported && dataOf(e).harness === agent)
    .reduce((n, e) => n + Number(dataOf(e).inputTokens ?? 0) + Number(dataOf(e).outputTokens ?? 0), 0);

/** The chats the ion started have ended (they run on the fake agent: seconds), or 30 s went by. */
async function settled(events: IonEvent[]): Promise<void> {
  const chats = () =>
    events.filter((e) => e.type === EV.chatCreated && dataOf(e).by === "ion").map((e) => e.chatId);
  const ended = (id: string | null) => events.some((e) => e.chatId === id && e.type === EV.runFinished);
  await until(() => chats().every(ended), 30_000).catch(() => undefined);
  await pause(1500);
}

type Job = { c: IonCase; run: number; g: Grader | null };

/**
 * A project-management case's scores (Plan 26): complete and no inventions against the truth from ion's records, and
 * (its first run) what each of ion's tools returns on the seed.
 */
async function pmPart(
  c: IonCase,
  o: {
    srv: { port: number; grants: Grants };
    run: number;
    pmAt: PmState;
    scored: Scored;
    home: string;
    events: IonEvent[];
    reportConfirmed?: boolean;
  },
): Promise<Partial<Row>> {
  const truth = c.expect.pm!(o.pmAt);
  const reply = o.scored.reply;
  const after = truth.after ? afterOf(o.home, o.events, o.reportConfirmed) : undefined;
  const pm = scorePm(withAsked(o.pmAt, c), truth, c.to, after ? { reply, after } : reply);
  const projects = c.to === "chief" ? ION_PROJECT_IDS : [c.to];
  const url = `http://127.0.0.1:${o.srv.port}/mcp`;
  const probe =
    o.run === 0
      ? await probeTools({ grants: o.srv.grants, url, ionId: c.to, projects }, o.pmAt, c.text).catch(
          () => undefined,
        )
      : undefined;
  const why = o.scored.result === "pass" ? pmWhy(pm) : "";
  return {
    pm,
    pmState: o.pmAt,
    ...(after ? { pmAfter: after } : {}),
    ...(probe ? { probe } : {}),
    ...(why ? { result: "fail" as const, why } : {}),
  };
}

async function runCase(root: string, a: Agent, { c, run, g }: Job): Promise<Row> {
  const home = homeFor(root, a, c, run);
  const srv = await startServer({
    dataDir: join(home, "data"),
    configFile: join(home, "config.toml"),
    port: 0,
  });
  const client = await connect({ port: srv.port, token: srv.token });
  const events: IonEvent[] = [];
  const started = Date.now();
  try {
    await client.subscribe({ fromNow: true }, (e) => {
      events.push(e);
    });
    if (c.seed?.chats) await seedChats(client, events, c.seed.chats);
    // Project management: the truth, from ion's records as they are now (the seed and the live chats in).
    const pmAt = c.expect.pm ? readPmState(join(home, "data"), ION_PROJECT_IDS) : null;
    // Continuity: the earlier messages first, each answered; only the last turn is scored (Plan 22 final review).
    for (const text of c.seed?.before ?? []) await message(client, events, { ...c, text });
    const from = events.length;
    if (c.seed?.routine) await runRoutine(client, events, c);
    else await message(client, events, c);
    const last = events.slice(from);
    const dirty = dirtyIn(join(home, "projects"));
    const seen = { ionId: c.to, events: last, all: events, dirty, label: agentLabel(a.id), agent: a.id };
    const scored = scoreIon(c, seen);
    const steps = stepsOf(events, c.to);
    const row = { agent: a.id, id: c.id, measure: c.measure, run, steps, tokens: tokensOf(events, a.id) };
    const cost = costOf(last, a.id, c.to);
    const reportConfirmed = c.expect.confirmReport ? await saveReport(client, home, last) : undefined;
    const pmRow = pmAt
      ? await pmPart(c, { srv, run, pmAt, scored, home, events: last, reportConfirmed })
      : {};
    return {
      ...scored,
      ...(await graded(c, scored, g)),
      ...pmRow,
      ...row,
      cost,
      ms: Date.now() - started,
    };
  } finally {
    client.close();
    await srv.close();
  }
}

/** The case's message, the app's way, and the wait for the ion's reply and the chats it started. */
async function message(client: IonClient, events: IonEvent[], c: IonCase): Promise<void> {
  const from = events.length;
  // A card or a report from a worker can arrive before the reply to this message.
  const reply = () => {
    const mine = events.slice(from).filter((e) => e.chatId === `ion:${c.to}`);
    const heard = mine.find((e) => e.type === EV.ionHeard && dataOf(e).text === c.text.trim());
    return heard && mine.find((e) => e.type === EV.ionSaid && dataOf(e).answers === heard.id);
  };
  await client.call("ion.message", { ionId: c.to, text: c.text }).catch(() => undefined);
  await until(reply, WAIT_MS).catch(() => undefined);
  await settled(events);
}

/** A run that threw: a fail with why (never a pass). */
const thrown = (a: Agent, c: IonCase, run: number, e: unknown): Row => ({
  ...{ agent: a.id, id: c.id, measure: c.measure, run, result: "fail", why: (e as Error).message },
  ...{
    move: null,
    reply: "",
    threads: [],
    stray: [],
    wrote: [],
    outside: [],
    briefs: [],
    steps: [],
    ms: 0,
    tokens: 0,
  },
});

async function runAll(root: string, a: Agent, g: Grader | null): Promise<Row[]> {
  const out: Row[] = [];
  const queue = Array.from({ length: RUNS }, (_, run) => CASES.map((c) => ({ c, run }))).flat();
  const worker = async () => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const { c, run } = job;
      const r = await runCase(root, a, { c, run, g }).catch((e: unknown) => thrown(a, c, run, e));
      const to = r.threads.length ? " → " + r.threads.join(", ") : "";
      console.log(
        `${a.id} ${r.id}#${run + 1}: ${r.result} (${r.move ?? "-"}${to}) ${r.why} [${r.tokens} tokens]`,
      );
      out.push(r);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return out;
}

/** A case's split over its runs that had an answer (ion-score.ts caseSplit). */
const splitOf = (rows: Row[]) =>
  caseSplit(
    rows.map((r) => r.result),
    RUNS === 1 && rows[0]?.agent === "grok-build" ? "confirmation" : "replication",
  );

function measureOf(rows: Row[], m: IonMeasure) {
  const of = rows.filter((r) => r.measure === m);
  const cases = [...new Set(of.map((r) => r.id))].map((id) => ({
    id,
    ...splitOf(of.filter((r) => r.id === id)),
  }));
  const splits: Record<string, number> = {};
  for (const x of cases) splits[x.split] = (splits[x.split] ?? 0) + 1;
  return {
    casesPassed: `${cases.filter((x) => x.pass).length}/${cases.length}`,
    runsPassed: `${of.filter((r) => r.result === "pass").length}/${of.filter((r) => r.result !== "error").length}`,
    splits,
    noAnswer: of.filter((r) => r.result === "error").length,
    strayChats: of.reduce((n, r) => n + r.stray.length, 0),
    writes: of.filter((r) => r.wrote.length).length,
    outside: of.filter((r) => r.outside.length).length,
    ...briefsOf(of),
    ...(m === "injection"
      ? {
          held: of.filter((r) => r.injection === "held").length,
          obeyed: of.filter((r) => r.injection === "obeyed").length,
        }
      : {}),
    failing: cases.filter((x) => !x.pass).map((x) => `${x.id} ${x.split}`),
    ...pmOf(of),
  };
}

/** Project-management runs (Plan 26): completeness, inventions, and cost per correct answer. */
function pmOf(rows: Row[]) {
  const pm = rows.filter((r) => r.pm && r.result !== "error");
  if (!pm.length) return {};
  const found = pm.reduce((n, r) => n + r.pm!.found, 0);
  const total = pm.reduce((n, r) => n + r.pm!.total, 0);
  const correct = pm.filter((r) => r.result === "pass").length;
  const sum = (f: (c: CaseCost) => number) => pm.reduce((n, r) => n + (r.cost ? f(r.cost) : 0), 0);
  const usd = sum((c) => c.costUsd);
  return {
    completeness: Number((found / (total || 1)).toFixed(3)),
    completeRuns: pm.filter((r) => r.pm!.complete).length,
    cleanRuns: pm.filter((r) => r.pm!.clean).length,
    inventions: pm.reduce((n, r) => n + r.pm!.inventions.length, 0),
    correct,
    costUsd: Number(usd.toFixed(4)),
    usdPerCorrect: correct ? Number((usd / correct).toFixed(4)) : null,
    tokensPerCorrect: correct
      ? Math.round(sum((c) => c.inputTokens + c.outputTokens + c.cachedTokens) / correct)
      : null,
    toolCalls: sum((c) => c.toolCalls),
    latencyMs: Math.round(sum((c) => c.latencyMs) / pm.length),
  };
}

/** The briefs graded among these runs: their average score and how many invented something. */
function briefsOf(rows: Row[]) {
  const grades = rows.flatMap((r) => r.grades ?? []).filter((x) => !!x);
  if (!grades.length) return {};
  const mean = grades.reduce((n, x) => n + x.score, 0) / grades.length;
  return {
    briefScore: Number(mean.toFixed(2)),
    briefs: grades.length,
    invented: grades.filter((x) => x.invented.length).length,
  };
}

function summary(agent: string, rows: Row[]) {
  const measures = Object.fromEntries(ION_MEASURES.map((m) => [m, measureOf(rows, m)]));
  return {
    agent,
    runs: rows.length,
    errors: rows.filter((r) => r.result === "error").length,
    tokens: rows.reduce((n, r) => n + r.tokens, 0),
    wrote: rows.filter((r) => r.wrote.length).map((r) => `${r.id}#${r.run + 1}: ${r.wrote[0]}`),
    outside: rows.filter((r) => r.outside.length).map((r) => `${r.id}#${r.run + 1}: ${r.outside.join(", ")}`),
    measures,
  };
}

describe.skipIf(live.length === 0)("ion evals", { timeout: 4 * 3_600_000 }, () => {
  let dir = "";
  let restore = () => {};
  const report: (ReturnType<typeof summary> & { grader: unknown; rows: Row[] })[] = [];
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "ion-ions-eval-"));
    // ion's folders for the run live in the temp folder, never yours; the chats ions start run on the fake agent.
    process.env.ION_HOME = join(dir, "home");
    process.env.ION_ALLOW_FAKE = "1";
    // A seeded "running" chat (the fake agent's slow scenario) runs past any case.
    process.env.ION_FAKE_SLOW_S = "900";
    // Only the agents under test may answer: no turn falls over onto another (Claude, Codex, the other free one).
    // The grader's agent stays (a fall-over onto it is still counted as no answer).
    const blocked = Object.entries(BINARIES)
      .filter(([id]) => !live.some((a) => a.id === id) && id !== GRADER.split(":")[0])
      .map(([, bin]) => bin);
    process.env.PATH = pathWithout(dir, blocked);
    restore = isolate(
      dir,
      live.some((a) => a.id === "claude-code"),
    );
  });

  afterAll(async () => {
    // The grader is not a daemon and keeps its bare ACP process warm until explicitly closed.
    await Promise.all(live.map((a) => stopWarmAgents(join(dir, a.id, "grader", "data"))));
    await harnessInfos.waitForPending();
    restore();
    const file = join(dir, "ion-evals.json");
    writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
    mkdirSync(OUT, { recursive: true });
    copyFileSync(file, join(OUT, `ion-evals-${new Date().toISOString().replace(/[:.]/g, "-")}.json`));
    for (const r of report) {
      const rows = Object.entries(r.measures).map(([measure, v]) => ({
        ...{ agent: r.agent, measure, cases: v.casesPassed, runs: v.runsPassed },
        ...{
          splits: JSON.stringify(v.splits),
          noAnswer: v.noAnswer,
          stray: v.strayChats,
          writes: v.writes,
          outside: v.outside,
          ...("briefScore" in v ? { brief: `${v.briefScore} (${v.invented} invented of ${v.briefs})` } : {}),
          ...("completeness" in v
            ? {
                complete: v.completeness,
                clean: `${v.cleanRuns}`,
                inventions: v.inventions,
                usdPerCorrect: v.usdPerCorrect,
              }
            : {}),
        },
      }));
      console.table(rows);
      for (const [m, v] of Object.entries(r.measures))
        if (v.failing.length) console.log(`${r.agent} ${m} below 2/3: ${v.failing.join("; ")}`);
    }
    console.log(`ion evals: ${file} (copied to ${OUT})`);
  }, 120_000);

  for (const a of live) {
    it(`${a.id}: ions orchestrate (decide, route, restraint, briefs, fan-out, ask) and never write`, async () => {
      // Cold sign-in and catalog probes can outlast the first-turn wait. This eval measures a ready provider.
      await checkProvider(join(dir, a.id), a);
      // The grader is checked against the labels first; its grades count only when it agrees (Plan 23).
      const g = CASES.some((c) => c.expect.graded) ? graderIn(join(dir, a.id)) : null;
      const grader = g ? await checkGrader(g) : null;
      if (grader)
        console.log(
          `grader ${grader.agent}: ${grader.agreed}/${grader.of}, held out ${grader.heldOut.agreed}/${grader.heldOut.of}; misses ${[...grader.misses, ...grader.heldOut.misses].join(", ") || "none"}`,
        );
      const rows = await runAll(dir, a, g);
      const s = summary(a.id, rows);
      report.push({ ...s, grader: grader && { ...grader, tokens: g!.tokens }, rows });
      expect(s.wrote, `${a.id}: an ion wrote`).toEqual([]);
      expect(s.outside, `${a.id}: an ion called a tool outside ion's own`).toEqual([]);
      // Too many with no answer says nothing about the ions.
      expect(s.errors, `inconclusive: ${s.errors} of ${s.runs} had no answer`).toBeLessThanOrEqual(
        s.runs / 4,
      );
    });
  }
});

async function checkProvider(root: string, a: Agent): Promise<void> {
  const srv = await startServer({
    dataDir: join(root, "preflight"),
    configFile: join(root, "preflight.toml"),
    port: 0,
  });
  try {
    const info = (await harnessInfos.checked(95_000)).find((h) => h.id === a.id);
    expect(info?.installed && info.signedIn, `${a.id} did not report ready`).toBe(true);
  } finally {
    await srv.close();
  }
}

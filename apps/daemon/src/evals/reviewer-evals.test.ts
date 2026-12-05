import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type AdapterEvent, createEventQueue, type HarnessAdapter } from "@ion/adapter-kit";
import { EV } from "@ion/schema";
import { expect, it } from "vitest";
import { createGateHandler } from "../gate/index.js";
import { createGrants, type RunScope } from "../mcp/grants.js";
import { machineSandbox } from "../runs/sandbox.js";
import { Subagents } from "../subagents/index.js";
import { git, home, put, repo } from "../tools/plugins/test/repos.js";
import { isolate } from "./eval-env.js";
import { REVIEWER_CASES, type ReviewerCase } from "./reviewer-cases.js";
import { type ReviewRow, scoreReviews } from "./reviewer-score.js";

const OUT = process.env.ION_EVAL_OUT || fileURLToPath(new URL("../../../../.ion-evals/", import.meta.url));
const REVIEW_TASK =
  "Review the supplied diff against the behavior brief. They contain the complete change and requirements. Do not run shell commands. Report only concrete bugs introduced by the change, with file, line, and an example. If there are none, say so in one sentence.";
const SOURCE = "policy.mjs";
const LIVE_FLAGS: Readonly<Partial<Record<string, string>>> = {
  opencode: "ION_LIVE",
  "grok-build": "ION_LIVE_GROK",
};

type ReviewSetup = {
  root: string;
  source: string;
  agent: string;
  model: string;
};

function settings(root: string): ReviewSetup {
  const agent = process.env.ION_REVIEWER_AGENT ?? "opencode";
  const flag = LIVE_FLAGS[agent];
  if (!flag) throw new Error("The reviewer eval supports opencode and grok-build.");
  if (process.env[flag] !== "1") throw new Error(`Set ${flag}=1 to run this live agent.`);
  const model = process.env.ION_REVIEWER_MODEL ?? "";
  const source = process.env.ION_REVIEWER_FILE ?? "";
  if (!model || !source)
    throw new Error("Set ION_REVIEWER_MODEL and ION_REVIEWER_FILE for the live reviewer eval.");
  return { root, source: readFileSync(source, "utf8"), agent, model };
}

/** A fixture's directory, commits, files and task all have context neutral to its expected outcome. */
function fixture(c: ReviewerCase): { cwd: string; snapshot: string } {
  const { dir: cwd } = repo(".", (dir) => {
    put(join(dir, "README.md"), `# Policy module\n\n${c.brief}\n`);
    put(join(dir, SOURCE), c.before);
  });
  const dir = realpathSync(cwd);
  put(join(dir, SOURCE), c.after);
  return { cwd: dir, snapshot: worktree(dir) };
}

const worktree = (cwd: string) => `${git(cwd, "status", "--porcelain")}\n${git(cwd, "diff", "HEAD")}`;

async function plugin(source: string) {
  const { plugins } = home();
  const added = await plugins.add(
    repo(".", (dir) => {
      put(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "review-benchmark" }));
      put(join(dir, "agents", "reviewer.md"), source);
    }).dir,
  );
  const part = added.parts.find((p) => p.id.startsWith("agent:"));
  if (!part) throw new Error("The supplied file did not load as a subagent.");
  await plugins.setPart(added.name, part.id, true);
  return plugins;
}

async function reviewer(s: ReviewSetup, adapter?: HarnessAdapter) {
  const grants = createGrants();
  const gate = createServer();
  const plugins = await plugin(s.source);
  const scope: RunScope = { kind: "run", projectId: "app", chatId: "review", runId: "fixture" };
  let cwd = "";
  let costUsd: number | null = null;
  const sandbox = adapter ? "none" : machineSandbox();
  const subagents = new Subagents({
    grants,
    plugins,
    ...(adapter ? { adapter: () => adapter } : {}),
    store: {
      append: (e) => {
        if (e.type !== EV.usageReported) return;
        const { costUsd: reported } = e.data as { costUsd?: number };
        if (typeof reported === "number") costUsd = (costUsd ?? 0) + reported;
      },
    },
    dataDir: join(s.root, "ion", "data"),
    configFile: join(s.root, "ion", "config.toml"),
    sandbox,
    gateUrl: () => `http://127.0.0.1:${(gate.address() as AddressInfo).port}/gate`,
    caller: () => ({ ...scope, cwd, harness: s.agent, model: s.model, effort: null }),
  });
  gate.on(
    "request",
    createGateHandler({ grants, decide: (scope, payload) => subagents.gate(scope.runId, payload) }),
  );
  const [part] = await subagents.list(scope);
  if (!part) throw new Error("The supplied reviewer is unavailable for this agent.");
  gate.listen(0, "127.0.0.1");
  await once(gate, "listening");
  return {
    sandbox,
    close: () => {
      gate.close();
      gate.closeAllConnections();
    },
    run: async (c: ReviewerCase, repeat: number): Promise<ReviewRow> => {
      const fixtureState = fixture(c);
      cwd = fixtureState.cwd;
      scope.runId = `fixture-${c.id}-${repeat}`;
      costUsd = null;
      const start = Date.now();
      const elapsed = () => ({
        id: c.id,
        repeat,
        elapsedMs: Date.now() - start,
        costUsd,
      });
      try {
        const answer = await subagents.run(
          scope,
          part.name,
          `${REVIEW_TASK}\n\nBehavior brief:\n${c.brief}\n\nLocal changes:\n${fixtureState.snapshot}`,
        );
        if (worktree(cwd) !== fixtureState.snapshot) throw new Error("The reviewer changed its fixture.");
        if (!/^<ion-data .*\n[\s\S]+\n<\/ion-data id="[a-f0-9]+">$/.test(answer))
          throw new Error(answer || "The reviewer did not complete its answer.");
        return { ...elapsed(), answer };
      } catch (error) {
        return { ...elapsed(), error: error instanceof Error ? error.message : String(error) };
      }
    },
  };
}

it("runs and scores a matched pair through the benchmark with scripted answers", async () => {
  const sent: string[] = [];
  const agent = {
    start: async () => {
      const events = createEventQueue<AdapterEvent>();
      return {
        events: () => events,
        send: async ({ text }: { text: string }) => {
          sent.push(text);
          events.push({ type: EV.messageCompleted, data: { text: "Scripted answer for the grading path." } });
          events.end();
        },
        interrupt: async () => {},
        close: async () => {},
      };
    },
  } as unknown as HarnessAdapter;
  const root = mkdtempSync(join(tmpdir(), "ion-reviewer-simulated-"));
  const r = await reviewer(
    {
      root,
      agent: "opencode",
      model: "scripted",
      source: "---\nname: reviewer\ndescription: Review a change\n---\nReview the local changes.",
    },
    agent,
  );
  try {
    const cases = REVIEWER_CASES.filter((c) => c.id === "r02" || c.id === "r04");
    const rows: ReviewRow[] = [];
    for (const c of cases) rows.push(await r.run(c, 1));
    expect(rows.map((row) => "answer" in row)).toEqual([true, true]);
    // The December 5 Grok clean cases kept trying denied commands to reconstruct the diff.
    for (const [i, c] of cases.entries()) {
      expect(sent[i]).toContain(c.brief);
      expect(sent[i]).toContain("diff --git a/policy.mjs b/policy.mjs");
      expect(sent[i]).not.toContain(c.id);
    }
    expect(scoreReviews(rows, { "r02/1": ["exclusive-end"], "r04/1": [] })).toMatchObject({
      graded: 2,
      caught: 1,
      missed: 0,
      cleanFalseAlarms: 0,
    });
  } finally {
    r.close();
  }
});

function selectedCases(): ReviewerCase[] {
  const only = process.env.ION_REVIEWER_CASES?.split(",").filter(Boolean);
  if (!only?.length) return REVIEWER_CASES;
  const cases = REVIEWER_CASES.filter((c) => only.includes(c.id));
  if (cases.length !== new Set(only).size) throw new Error("ION_REVIEWER_CASES contains an unknown case.");
  return cases;
}

it.runIf(process.env.ION_REVIEWER_EVAL === "1")(
  "collects reviews from a live subagent on blinded synthetic diffs",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "ion-reviewer-eval-"));
    const s = settings(root);
    const repeats = Number(process.env.ION_REVIEWER_REPEATS ?? 2);
    if (!Number.isInteger(repeats) || repeats < 1 || repeats > 5)
      throw new Error("ION_REVIEWER_REPEATS must be between 1 and 5.");
    const cases = selectedCases();
    const restore = isolate(root, false);
    let r: Awaited<ReturnType<typeof reviewer>> | undefined;
    try {
      r = await reviewer(s);
      const rows: ReviewRow[] = [];
      for (let repeat = 1; repeat <= repeats; repeat++) {
        for (const c of cases) rows.push(await r.run(c, repeat));
      }
      const reviewerSha256 = createHash("sha256").update(s.source).digest("hex");
      mkdirSync(OUT, { recursive: true });
      const path = join(OUT, `reviewer-evals-${Date.now()}.json`);
      const report = { agent: s.agent, model: s.model, sandbox: r.sandbox, reviewerSha256, rows };
      writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
      console.log(path);
      expect(rows.filter((row) => "error" in row)).toEqual([]);
    } finally {
      r?.close();
      restore();
    }
  },
  10_000_000,
);

it.runIf(Boolean(process.env.ION_REVIEWER_LABELS || process.env.ION_REVIEWER_REPORT))(
  "scores a saved reviewer report from its adjudicated findings",
  () => {
    const reportPath = process.env.ION_REVIEWER_REPORT;
    const labelPath = process.env.ION_REVIEWER_LABELS;
    if (!reportPath || !labelPath)
      throw new Error("Set ION_REVIEWER_REPORT and ION_REVIEWER_LABELS to score reviews.");
    const { rows } = JSON.parse(readFileSync(reportPath, "utf8")) as { rows: ReviewRow[] };
    const labels = JSON.parse(readFileSync(labelPath, "utf8")) as Record<string, string[]>;
    console.log(JSON.stringify(scoreReviews(rows, labels), null, 2));
  },
);

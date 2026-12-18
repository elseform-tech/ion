import { efficiency, type taskMetrics } from "./ion-efficiency.js";
import { ION_MEASURES, type IonMeasure } from "./ion-cases.js";
import { caseSplit, type Scored } from "./ion-score.js";
import type { CaseCost } from "./ion-cost.js";
import type { PmAfter, PmScore } from "./ion-score-pm.js";
import type { Grade } from "./ion-grader.js";
import type { PmState } from "./ion-truth-pm.js";
import type { ToolSizes } from "./ion-probe.js";

export type Row = Scored & {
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
  efficiency?: ReturnType<typeof taskMetrics>;
  /** Project-management cases (Plan 26): complete, and no inventions. */
  pm?: PmScore;
  /** The records the truth was computed from (Plan 26): kept so a grader change can re-score exactly. */
  pmState?: PmState;
  /** The records after the turn (reminders, an answer settled), for a re-score. */
  pmAfter?: PmAfter;
  /** What each of ion's tools returns on the seed (a case's first run): where the tokens go. */
  probe?: ToolSizes;
};

/** A case's split over its runs that had an answer (ion-score.ts caseSplit). */
const splitOf = (rows: Row[], runs: number) =>
  caseSplit(
    rows.map((r) => r.result),
    runs === 1 && rows[0]?.agent === "grok-build" ? "confirmation" : "replication",
  );

function measureOf(rows: Row[], m: IonMeasure, runs: number) {
  const of = rows.filter((r) => r.measure === m);
  const cases = [...new Set(of.map((r) => r.id))].map((id) => ({
    id,
    ...splitOf(
      of.filter((r) => r.id === id),
      runs,
    ),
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

export function summary(agent: string, rows: Row[], runs: number) {
  const measures = Object.fromEntries(ION_MEASURES.map((m) => [m, measureOf(rows, m, runs)]));
  return {
    agent,
    runs: rows.length,
    errors: rows.filter((r) => r.result === "error").length,
    tokens: rows.reduce((n, r) => n + r.tokens, 0),
    wrote: rows.filter((r) => r.wrote.length).map((r) => `${r.id}#${r.run + 1}: ${r.wrote[0]}`),
    outside: rows.filter((r) => r.outside.length).map((r) => `${r.id}#${r.run + 1}: ${r.outside.join(", ")}`),
    efficiency: efficiency(rows),
    measures,
  };
}

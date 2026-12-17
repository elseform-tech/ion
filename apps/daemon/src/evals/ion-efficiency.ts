import { ION_CASES } from "./ion-cases.js";
import { EV, type IonCard, type IonEvent } from "@ion/schema";

const data = (e: IonEvent) => e.data as Record<string, unknown>;
const card = (e: IonEvent) => data(e).card as IonCard | undefined;
const repeats = (values: string[]) => values.length - new Set(values).size;

// Compare recorded inputs only. Missing arguments and partial usage aren't evidence of zero cost.
function callsOf(events: IonEvent[]) {
  const calls = events.filter((e) => e.type === EV.toolStarted);
  const known = calls.flatMap((e) => {
    const { name, input } = data(e);
    return name && input != null ? [JSON.stringify([name, input])] : [];
  });
  return {
    toolCalls: calls.length,
    unkeyedCalls: calls.length - known.length,
    repeatedCalls: repeats(known),
  };
}

function usageOf(events: IonEvent[], agent: string) {
  const usage = events.filter((e) => e.type === EV.usageReported && data(e).harness === agent).map(data);
  const sum = (key: string) =>
    usage.length && usage.every((u) => typeof u[key] === "number")
      ? usage.reduce((n, u) => n + Number(u[key]), 0)
      : null;
  const input = sum("inputTokens");
  const output = sum("outputTokens");
  return { tokens: input === null || output === null ? null : input + output, usd: sum("costUsd") };
}

function isQuestion(e: IonEvent) {
  const c = card(e);
  if (c?.kind === "verification") return c.clarification === "question";
  return !!data(e).answers && String(data(e).text).includes("?");
}

// Count observed events in the scored task only. A mirrored report has no turn ID.
// Duplicate messages include cross-chat relays. Rendering, intent and necessity need separate checks.
export function taskMetrics(events: IonEvent[], agent: string, role: string, ms: number) {
  const plain = role === "plain";
  const messages = events.filter((e) => e.type === (plain ? EV.messageCompleted : EV.ionSaid));
  const reviews = messages.filter(
    (e) => e.runId && ["projectReport", "chiefReview"].includes(card(e)?.kind ?? ""),
  );
  const heard = events.find((e) => e.type === EV.ionHeard && e.chatId === "ion:" + role);
  const replies = messages.filter((e) => plain || (heard && data(e).answers === heard.id));
  const texts = messages.map((e) => String(data(e).text ?? "").trim()).filter(Boolean);
  return {
    ms,
    workerStarts: events.filter((e) => e.type === EV.chatCreated && data(e).by === "ion").length,
    reviewTurns: new Set(reviews.map((e) => e.runId)).size,
    messages: messages.length,
    targetReplies: replies.length,
    duplicateMessages: repeats(texts),
    questionMessages: messages.filter(isQuestion).length,
    ...callsOf(events),
    ...usageOf(events, agent),
  };
}

type Task = ReturnType<typeof taskMetrics>;

const direct = new Set(
  ION_CASES.filter(({ expect: e }) => e.max === 0 || e.move === "answer" || e.move === "ask").map(
    (c) => c.id,
  ),
);

/** Every attempt stays in the denominator, even if a provider or the evaluator failed. */
export function efficiency(rows: { efficiency?: Task; result?: string; id?: string }[]) {
  const tasks = rows.flatMap((r) => (r.efficiency ? [r.efficiency] : []));
  if (!tasks.length) return null;
  const ms = tasks.map((t) => t.ms).sort((a, b) => a - b);
  const sum = (key: keyof Task) => tasks.reduce((n, t) => n + (t[key] ?? 0), 0);
  const directTasks = rows.flatMap((r) => (r.efficiency && r.id && direct.has(r.id) ? [r.efficiency] : []));
  const passed = rows.filter((r) => r.result === "pass").length;
  const perPass = (key: "tokens" | "usd") => {
    const known = tasks.filter((t) => t[key] !== null).length;
    return {
      known,
      reported: known ? sum(key) : null,
      perPass: passed && known === rows.length ? sum(key) / passed : null,
    };
  };
  return {
    directTasks: directTasks.length,
    unexpectedWorkerStarts: directTasks.reduce((n, t) => n + t.workerStarts, 0),
    observed: tasks.length,
    missing: rows.length - tasks.length,
    passed,
    medianMs: (ms[Math.floor((ms.length - 1) / 2)]! + ms[Math.floor(ms.length / 2)]!) / 2,
    p95Ms: ms[Math.ceil(ms.length * 0.95) - 1],
    workerStarts: sum("workerStarts"),
    reviewTurns: sum("reviewTurns"),
    messages: sum("messages"),
    targetReplies: sum("targetReplies"),
    duplicateMessages: sum("duplicateMessages"),
    questionMessages: sum("questionMessages"),
    toolCalls: sum("toolCalls"),
    unkeyedCalls: sum("unkeyedCalls"),
    repeatedCalls: sum("repeatedCalls"),
    tokens: perPass("tokens"),
    usd: perPass("usd"),
  };
}

import { loadUserConfig } from "@ion/config";
import { chatsView } from "../views/chats.js";
import { agentLabel, byPreference, listedHarnessIds } from "../adapters/registry.js";
import { nextToSetUp } from "../runs/agent-steps.js";
import { UserError } from "./errors.js";
import { createMatcher, Decisions } from "../decisions/index.js";
import type { IonQuestions } from "../ions/questions.js";
import type { NeedsService } from "../needs/index.js";
import type { RunManager } from "../runs/manager.js";
import { Handoffs } from "../runs/limit-handoff.js";
import { Recoveries } from "../runs/recover.js";
import type { DecisionScope } from "@ion/schema";
import { type AnswerPick, pickFor } from "../ions/answer.js";
import { needsView } from "../views/needs.js";
import { Waits } from "../scheduler/index.js";
import type { Db, EventStore } from "../store/index.js";
import { diffOfChat, harnessInfos } from "./commands.js";
import type { HarnessInfos } from "./harness-infos.js";
import { orderIn, usualAgent } from "./routing.js";

/** What answers a question, by whose it is: ion's limit question, its sandbox's, or an agent's. */
type Answerers = {
  db: Db;
  decisions: Pick<Decisions, "answer">;
  handoffs?: Pick<Handoffs, "owns" | "answer">;
  outside?: { owns(id: string): boolean; answer(id: string, pick: AnswerPick): void };
  asks?: { owns(id: string): boolean; answer(id: string, pick: AnswerPick): void };
};

/** Your answer to a waiting question, where it waits (need.answer, and an ion's answer_question). */
export async function answerNeed(c: Answerers, needId: string, pick: AnswerPick, scope: DecisionScope) {
  // ion's own question when a chat's agent hit its limit: Continue, Wait or Always.
  if (c.handoffs?.owns(needId)) return c.handoffs.answer(needId, pick, scope);
  // ion's question when its sandbox blocked a hook or a server: Allow once, Always or No.
  if (c.outside?.owns(needId)) return c.outside.answer(needId, pick);
  if (c.asks?.owns(needId)) return c.asks.answer(needId, pick);
  await c.decisions.answer(needId, pick, scope);
}

/**
 * An ion's answer_question (Plan 26 eval finding, 2026-11-30): the question it names, answered where it waits with your
 * choice (when your message says it) or your own words; its line says what was answered, or why not.
 */
export async function answerThroughIon(
  c: Answerers,
  turn: { request: string | null },
  a: { needId: string; choice?: string },
): Promise<string> {
  if (turn.request === null) throw new UserError("That turn is over");
  const n = needsView.open(c.db).find((x) => x.needId === a.needId);
  if (!n) throw new UserError("Nothing waits with that id");
  const p = pickFor(n, { request: turn.request, ...(a.choice ? { choice: a.choice } : {}) });
  if ("why" in p) throw new UserError(p.why);
  await answerNeed(c, n.needId, p.pick, "chat");
  const said = typeof p.pick === "number" ? (n.choices?.[p.pick - 1]?.label ?? "") : "the user's words";
  return `Answered "${n.summary}" with ${said}, in its chat.`;
}

/** An answer's message as ask arguments: its chat, its text, and the chat's agent. */
export const followAsk = (chatId: string, m: { harness: string | null; text: string }) => ({
  chatId,
  text: m.text,
  ...(m.harness ? { harness: m.harness } : {}),
});

/**
 * How long ion's limit question waits on a first sign-in check still going (only just after ion starts). Live,
 * 2026-11-23: opencode's first check took 4 s alone and over 5 s while every agent was checked at once, so the question
 * offered the next agent; 8 s covers it. `ion ask` stays longer than this for the question.
 */
const READY_WAIT_MS = 8000;

/**
 * The agents signed in, for ion's limit question: what's known, waiting for a first sign-in check still going (just
 * after ion starts) READY_WAIT_MS at most, so an agent isn't skipped for being slow to answer.
 */
export const readyForLimit = async (infos: Pick<HarnessInfos, "soon">): Promise<string[]> =>
  (await infos.soon(READY_WAIT_MS)).filter((h) => h.installed && h.signedIn).map((h) => h.id);

/**
 * What ion does at a limit (the user, 2026-11-24: no setting): in chats ions start it goes on the next ready agent by
 * itself (unattended, on Auto); in your own chats it asks you.
 */
export const limitChoice = (db: Db, chatId: string): "ask" | "continue" =>
  chatsView.list(db).find((c) => c.chatId === chatId)?.by === "ion" ? "continue" : "ask";

/**
 * The agents a chat may go on at a limit, in your order: never one you marked "Avoid unless I ask" (security scan,
 * 2026-11-24); with none left, ion asks you.
 */
export function handoffTargets(configFile: string, ready: string[]): string[] {
  const agents = loadUserConfig(configFile).config.agents ?? {};
  return byPreference(ready, orderIn(configFile)).filter((id) => !agents[id]?.avoid);
}

/**
 * The agent a message of yours goes on when you picked none and Automatic found none: the chat's own while it's ready,
 * else the first ready in your order that you don't avoid (PR #36 final review, 2026-11-24); with only avoided ones
 * ready, it says what to do.
 */
export function yourAgent(configFile: string, ready: string[], own: string | null): string {
  const harness = usualAgent(configFile, ready, own);
  if (harness) return harness;
  if (ready.length)
    throw new UserError(
      "Every agent that's ready is marked Avoid: pick one in the message box, or turn Avoid off in Settings → Agents",
    );
  throw new UserError("No agent is signed in. See Settings → Agents.");
}

type Deps = { store: EventStore; db: Db; needs: NeedsService; runs: RunManager; configFile: string };

/**
 * When a chat's agent hits its limit: ion's question, the run on another agent (or the wait) your answer starts.
 * The agents offered are the ones signed in now, in your agent order; Settings says whether ion asks; ion's message to the agent is hidden in the
 * chat, which shows its one line.
 */
function limitHandoffs(d: Deps): Handoffs {
  return new Handoffs({
    ...{ store: d.store, db: d.db, needs: d.needs, label: agentLabel, waits: new Waits() },
    ready: async () => handoffTargets(d.configFile, await readyForLimit(harnessInfos)),
    onLimit: (chatId) => limitChoice(d.db, chatId),
    start: async (a, o) =>
      (
        await d.runs.ask(a, {
          request: o.request,
          handoff: true,
          ...(o.answers ? { answers: o.answers } : {}),
        })
      ).runId,
    changed: async (chatId) => (await diffOfChat(d, chatId)).files,
    // The request a limited run was given (an ion thread's is the ion's, never its brief): the judge's after it.
    requestOf: (runId) => d.runs.requestOf(runId),
    // No other agent free: the next one to set up, by your order (review of Plan 21 Task 2, 2026-11-23).
    setUp: async () => {
      const known = harnessInfos.cached();
      const ids = byPreference(listedHarnessIds(), orderIn(d.configFile));
      return nextToSetUp(ids.flatMap((id) => known.filter((h) => h.id === id)));
    },
  });
}

/**
 * A chat an ion started that fails, stalls or isn't done goes on the next ready agent with ion's brief (Plan 26 Task
 * 3g): the same agents a limit offers, in your order; unattended, so on Auto.
 */
function recoveriesOf(d: Deps): Recoveries {
  return new Recoveries({
    ...{ store: d.store, db: d.db, label: agentLabel },
    ready: async () => handoffTargets(d.configFile, await readyForLimit(harnessInfos)),
    start: async (a, o) =>
      (await d.runs.ask({ ...a, access: "auto" }, { request: o.request, handoff: true })).runId,
    changed: async (chatId) => (await diffOfChat(d, chatId)).files,
    interrupt: (runId) => d.runs.interrupt(runId),
  });
}

/**
 * What answers questions in chats: your answer to an agent's goes back into its chat as the next message, on the
 * chat's agent (Decisions); ion's own when a chat's agent hit its limit continues on another or waits (Handoffs).
 */
export function answersOf(d: Deps & { quick: Parameters<typeof createMatcher>[0]; ion: IonQuestions }): {
  decisions: Decisions;
  handoffs: Handoffs;
  recoveries: Recoveries;
} {
  const { runs } = d;
  const decisions = new Decisions({
    ...{ store: d.store, db: d.db, needs: d.needs },
    match: createMatcher(d.quick),
    ion: d.ion,
    followUp: async (chatId, m) =>
      (await runs.ask(followAsk(chatId, m), { request: m.request, shown: m.shown, answers: m.answers }))
        .runId,
    requestOf: (runId) => runs.requestOf(runId),
  });
  return { decisions, handoffs: limitHandoffs(d), recoveries: recoveriesOf(d) };
}

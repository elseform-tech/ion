import type { HarnessEntry } from "../adapters/registry.js";
import { loadUserConfig } from "@ion/config";
import { EV, type HarnessInfo } from "@ion/schema";
import { UserError } from "../api/errors.js";
import { signedOutLine } from "./run-words.js";
import type { Db, EventStore } from "../store/index.js";
import { runMemory } from "../memory/switch.js";
import { chatsView } from "../views/chats.js";
import { notOffered, withoutGone } from "./gone-model.js";

const TITLE_MAX = 60;

/** A chat's title: its first message's first line; a long one is cut at a word and marked "…". */
export function titleOf(text: string): string {
  const line = text.trim().split("\n")[0]!;
  if (line.length <= TITLE_MAX) return line;
  const cut = line.slice(0, TITLE_MAX - 1);
  const word = cut.lastIndexOf(" ");
  return `${(word > TITLE_MAX / 2 ? cut.slice(0, word) : cut).trimEnd()}…`;
}

/** A run's chat: an existing one (refused when unknown or archived), or the one a new ask makes. */
export type Chat = { chatId: string | null; projectId: string | null; title: string };

/** `title`: a new chat's own title (a routine's name), instead of one from the text. */
export function chatFor(
  db: Db,
  args: { chatId?: string; projectId?: string; text: string },
  title?: string,
): Chat {
  if (!args.chatId)
    return { chatId: null, projectId: args.projectId ?? null, title: title ?? titleOf(args.text) };
  const chat = chatsView.list(db).find((c) => c.chatId === args.chatId);
  if (!chat) throw new UserError(`Unknown chat: ${args.chatId}`);
  if (chat.archived) throw new UserError("That chat is archived");
  return { chatId: chat.chatId, projectId: chat.projectId, title: chat.title };
}

/** A new name for a chat, trimmed; at most 120 characters. */
export function renameChat(store: EventStore, db: Db, chatId: string, title: string): void {
  if (!chatsView.list(db).some((c) => c.chatId === chatId)) throw new UserError(`Unknown chat: ${chatId}`);
  const name = title.trim().slice(0, 120);
  if (!name) throw new UserError("Give the chat a name");
  store.append({ chatId, runId: null, origin: "daemon", type: EV.chatRenamed, data: { title: name } });
}

/**
 * Don't remember (off) or Remember (on) a chat (the user, 2026-11-23): said once in the chat, and kept for it; the
 * same again says nothing.
 */
export function chatMemory(store: EventStore, db: Db, chatId: string, on: boolean): void {
  const chat = chatsView.list(db).find((c) => c.chatId === chatId);
  if (!chat) throw new UserError(`Unknown chat: ${chatId}`);
  const remembered = !chat.notRemembered;
  if (remembered === on) return;
  store.append({ chatId, runId: null, origin: "daemon", type: EV.chatMemory, data: { on } });
}

/** `ion ask --no-memory` (`off`): the chat isn't remembered, from this message on. */
export function notRemembered(store: EventStore, db: Db, chatId: string, off?: boolean): void {
  if (off) chatMemory(store, db, chatId, false);
}

/** A run's memory, read at its start from your switches and the chat's own. */
export function memoryOfRun(configFile: string, db: Db, l: { projectId: string; chatId: string }) {
  const off = chatsView.list(db).find((c) => c.chatId === l.chatId)?.notRemembered === true;
  return runMemory(loadUserConfig(configFile).config, l.projectId, off);
}

/** How long an agent that was ready counts as ready without asking again. A failed check is asked again. */
const READY_FOR_MS = 2 * 60_000;

/** Bumped when an agent signs in or out through ion: every check that passed before is asked again. */
let signIns = 0;

/** An agent signed in or out (Settings → Agents, `ion harnesses`): no earlier check holds (the user, 2026-11-23). */
export function signInChanged(): void {
  signIns++;
}

/** Agents ion is signing out now: no ask starts on one meanwhile (review of #35, 2026-11-23). */
const signingOut = new Set<string>();

/** Runs a sign-out with no ask starting on the agent until it's done. */
export async function whileSigningOut<T>(id: string, f: () => Promise<T>): Promise<T> {
  signingOut.add(id);
  try {
    return await f();
  } finally {
    signingOut.delete(id);
  }
}

/** Asks in progress on each agent before their run is queued: a sign-out counts them as work. */
const asks = new Map<string, number>();
export const agentAsks = {
  begin: (id: string): void => void asks.set(id, (asks.get(id) ?? 0) + 1),
  end: (id: string): void => void asks.set(id, Math.max(0, (asks.get(id) ?? 0) - 1)),
  count: (id: string): number => asks.get(id) ?? 0,
};

/** What ion knows of each agent without asking its CLI (HarnessInfos), and a re-read of one in the background. */
export type KnownAgents = {
  known: (id: string) => Promise<HarnessInfo | undefined>;
  recheck: (id: string) => void;
};

/**
 * Whether an agent can take a message: installed, signed in, and (when one is named) the model is one it lists.
 * What ion knows already is enough (Plan 22 Task 2: each message waited seconds on the agent's CLI otherwise); else
 * its CLI is asked, and a check that passed holds for a while.
 */
export class Readiness {
  private readonly until = new Map<string, number>();
  /** CLI checks still going, by agent and model: a message meanwhile joins one, never starts another. */
  private readonly asking = new Map<string, Promise<void>>();

  async check(h: HarnessEntry, model?: string, agents?: KnownAgents): Promise<void> {
    if (signingOut.has(h.adapter.id)) throw new UserError(`${h.label} is signing out`);
    if (await knownReady(agents, h.adapter.id, model)) return;
    const key = `${signIns}\u0000${h.label}\u0000${model ?? ""}`;
    if ((this.until.get(key) ?? 0) > Date.now()) return;
    const answer = await within(this.ask(key, h, model), ASK_MS);
    // Ready, though what ion knew said otherwise (or slow to say): it's read again.
    agents?.recheck(h.adapter.id);
    // Slow but maybe fine (Claude's model list under load): the message goes ahead, and if the agent can't take it,
    // its run's start says why in ion's words (Task 2 re-review).
    if (answer === "late") return;
    this.until.set(key, Date.now() + READY_FOR_MS);
  }

  /**
   * `check` for an ask: its args without a model the agent no longer offers that the chat ran on, or a chat an ion
   * starts names (gone-model.ts: the run goes on the agent's default, said once), once the agent can take it.
   */
  async checkAsk<A extends { model?: string }>(
    h: HarnessEntry,
    args: A,
    c: {
      store: EventStore;
      db: Db;
      agents?: KnownAgents;
      chatId: string | null;
      by?: "ion";
      routed?: boolean;
    },
  ): Promise<A> {
    const on = { chatId: c.chatId, harness: h.adapter.id, byIon: c.by === "ion" || byIon(c.db, c.chatId) };
    if (c.routed && args.model) {
      const info = await c.agents?.known(on.harness).catch(() => undefined);
      if (notOffered(info, args.model)) throw new UserError(`Unknown model for ${h.label}: ${args.model}`);
    }
    const next = c.routed ? args : await withoutGone(c, on, args);
    await this.check(h, next.model, c.agents);
    return next;
  }

  private ask(key: string, h: HarnessEntry, model?: string): Promise<void> {
    let going = this.asking.get(key);
    if (!going) {
      going = ask(h, model).finally(() => this.asking.delete(key));
      this.asking.set(key, going);
    }
    return going;
  }
}

/**
 * How long a message waits on a CLI check before going ahead without it (Task 2 review: 32 s under load). The check
 * isn't stopped (the agents' checks take no signal): it ends by its own limits, and a message meanwhile joins it.
 */
const ASK_MS = 15_000;

/** `p`'s outcome, or "late" once `ms` have gone by (`p` may still fail later: that's ignored then). */
async function within(p: Promise<void>, ms: number): Promise<void | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => {
    timer = setTimeout(() => r("late"), ms);
  });
  p.catch(() => {});
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Whether what ion knows says the agent is ready for this model (installed, signed in, the model listed). */
async function knownReady(agents: KnownAgents | undefined, id: string, model?: string): Promise<boolean> {
  const info = await agents?.known(id).catch(() => undefined);
  if (!info?.installed || !info.signedIn) return false;
  return !model || info.models.some((m) => m.id === model);
}

async function ask(h: HarnessEntry, model?: string): Promise<void> {
  if (!(await h.adapter.detect()).installed) throw new UserError(`${h.label} isn't installed`);
  if (!(await h.adapter.auth.status()).signedIn) throw new UserError(signedOutLine(h));
  // A live model list is the harness's own: a name it doesn't list won't run.
  if (!model) return;
  const caps = await h.adapter.capabilities();
  if (caps.modelsLive && !caps.models.some((x) => x.id === model))
    throw new UserError(`Unknown model for ${h.label}: ${model}`);
}

/** A new chat: its title, project and worktree; `by`: "ion" for a thread ion started (Plan 09). */
export function chatCreated(
  store: EventStore,
  c: { chatId: string; chat: Chat; wt: { path: string; branch: string }; by?: "ion" },
): void {
  store.append({
    chatId: c.chatId,
    runId: null,
    origin: "daemon",
    type: EV.chatCreated,
    data: {
      ...{ title: c.chat.title, projectId: c.chat.projectId, worktree: c.wt.path, branch: c.wt.branch },
      ...(c.by ? { by: c.by } : {}),
    },
  });
}

/** Whether this chat is one an ion started (its handoffs are ion's work too; it runs in Auto every time). */
export const byIon = (db: Db, chatId: string | null): boolean =>
  !!chatId && chatsView.list(db).some((c) => c.chatId === chatId && c.by === "ion");

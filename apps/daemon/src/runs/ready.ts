import type { AdapterEvent } from "@ion/adapter-kit";
import type { HarnessEntry } from "../adapters/registry.js";
import { loadUserConfig } from "@ion/config";
import { EV, type HarnessInfo } from "@ion/schema";
import { UserError } from "../api/errors.js";
import type { Db, EventStore } from "../store/index.js";
import { runMemory } from "../memory/switch.js";
import { chatsView } from "../views/chats.js";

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

  async check(h: HarnessEntry, model?: string, agents?: KnownAgents): Promise<void> {
    if (signingOut.has(h.adapter.id)) throw new UserError(`${h.label} is signing out`);
    if (await knownReady(agents, h.adapter.id, model)) return;
    const key = `${signIns}\u0000${h.label}\u0000${model ?? ""}`;
    if ((this.until.get(key) ?? 0) > Date.now()) return;
    await ask(h, model);
    this.until.set(key, Date.now() + READY_FOR_MS);
    // Ready, though what ion knew said otherwise: it's read again.
    agents?.recheck(h.adapter.id);
  }
}

/** Whether what ion knows says the agent is ready for this model (installed, signed in, the model listed). */
async function knownReady(agents: KnownAgents | undefined, id: string, model?: string): Promise<boolean> {
  const info = await agents?.known(id).catch(() => undefined);
  if (!info?.installed || !info.signedIn) return false;
  return !model || info.models.some((m) => m.id === model);
}

/** What a run says when its agent isn't signed in: the same words as before a message, with its sign-in. */
const signedOutLine = (h: HarnessEntry) => `${h.label} isn't signed in. Run: ${h.loginHint}`;

/** Error codes agents give for a sign-in that's missing or expired (Codex, Claude Code, ion's fake agent). */
const SIGN_IN_CODES = new Set(["auth", "authentication_failed"]);
/** How agents word it without a code of their own (an ACP agent's error, a session that couldn't start). */
const SIGN_IN_WORDS =
  /authentication (is )?required|not (signed|logged) in|unauthori[sz]ed|please (sign|log) ?in|invalid api key/i;

/** Whether a run's error is its agent's sign-in (missing or expired). */
const signInError = (e: { code: string; message: string }): boolean =>
  SIGN_IN_CODES.has(e.code) || SIGN_IN_WORDS.test(e.message);

async function ask(h: HarnessEntry, model?: string): Promise<void> {
  if (!(await h.adapter.detect()).installed) throw new UserError(`${h.label} isn't installed`);
  if (!(await h.adapter.auth.status()).signedIn) throw new UserError(signedOutLine(h));
  // A live model list is the harness's own: a name it doesn't list won't run.
  if (!model) return;
  const caps = await h.adapter.capabilities();
  if (caps.modelsLive && !caps.models.some((x) => x.id === model))
    throw new UserError(`Unknown model for ${h.label}: ${model}`);
}

/**
 * A session's events, with an error that's its agent's sign-in (missing or expired) said in ion's words, and the agent
 * read again, so ion doesn't go on showing it ready (Plan 22 Review Focus 1).
 */
export async function* signInReads(
  events: AsyncIterable<AdapterEvent>,
  h: HarnessEntry,
  agents?: KnownAgents,
): AsyncIterable<AdapterEvent> {
  for await (const e of events) {
    const data = e.data as { code: string; message: string };
    const said = e.type === EV.error ? inRunWords(data, h) : data;
    if (said !== data) agents?.recheck(h.adapter.id);
    yield said === data ? e : { ...e, data: { ...data, ...said } };
  }
}

/** A session that wouldn't start: its agent may be gone or signed out since ion read it, so it's read again. */
export function startFailed(e: Error, h: HarnessEntry, agents?: KnownAgents) {
  agents?.recheck(h.adapter.id);
  return inRunWords({ code: "start", retryable: false, message: e.message }, h);
}

/**
 * A run's error, as the chat shows it: a sign-in that's missing or expired says so in ion's words, with its agent's
 * sign-in (Plan 22 Review Focus 1: an agent signed out since ion last read it).
 */
export function inRunWords<E extends { code: string; message: string }>(e: E, h: HarnessEntry): E {
  return signInError(e) ? { ...e, code: "auth", message: signedOutLine(h) } : e;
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

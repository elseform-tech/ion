import { createHash } from "node:crypto";
import type { SandboxAllow } from "@ion/adapter-kit";
import { EV } from "@ion/schema";
import type { EventStore } from "../store/index.js";
import type { Denial, DenialSource } from "../workspace/denials.js";
import { type ItemsWhere, itemsOf } from "./blocked.js";
import type { BlockedAt, BlockedThing, SandboxAsks } from "./sandbox-asks.js";

/** A run as ion's sandbox decisions see it: its chat, project, access and your request (null once it ended). */
export type RunAt = Omit<BlockedAt, "call">;

/**
 * What ion needs to learn and decide what its sandbox blocked (macOS; the user, 2026-11-29): the OS's denials, the
 * decisions, where things are (ion's folders, the agents' config), and each run's chat, access and request.
 */
export type SandboxReport = {
  denials: DenialSource;
  asks: SandboxAsks;
  where: ItemsWhere;
  at: (runId: string) => RunAt | null;
  store?: EventStore;
  shutdown?: AbortSignal;
};

/** A tag for one thing's sandbox in one chat or run: letters and digits, the same each time (one rules file). */
const tagOf = (...parts: string[]): string =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 16);

/** How long after a process ends its last denials are still awaited (they arrive within a millisecond, measured). */
const SETTLE_MS = 150;

/**
 * Hears a tag's denials, and gives them on in batches: after `quietMs` without a new one, and when it ends (after the
 * last ones have had time to arrive).
 */
export function watchTag(src: DenialSource, tag: string, flush: (d: Denial[]) => void, quietMs = 300) {
  let got: Denial[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const go = () => {
    const ds = got;
    got = [];
    if (ds.length) flush(ds);
  };
  const off = src.watch(tag, (d) => {
    got.push(d);
    clearTimeout(timer);
    timer = setTimeout(go, quietMs);
  });
  return {
    end: async () => {
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      off();
      clearTimeout(timer);
      go();
    },
  };
}

/** The denials as items, decided for that thing in that run (none when the run is unknown: nothing to decide on). */
export function decideBlocked(
  r: SandboxReport,
  t: BlockedThing,
  ds: Denial[],
  at: { chatId: string; runId: string; projectId?: string; call?: BlockedAt["call"] },
): Promise<void> {
  if (r.shutdown?.aborted) return Promise.resolve();
  const { offer, refused } = itemsOf(ds, r.where, t.kind === "agent" ? t.hash : undefined, at.runId);
  const run = r.at(at.runId);
  const base = run ?? {
    chatId: at.chatId,
    runId: at.runId,
    projectId: at.projectId ?? "",
    access: "auto",
    request: "",
  };
  const call = at.call ?? (r.store ? lastCall(r.store, at.runId) : undefined);
  return r.asks.decide(t, offer, refused, { ...base, ...(call ? { call } : {}) }).catch(() => {});
}

/** The run's latest step (what the agent ran when its sandbox blocked it). */
function lastCall(store: EventStore, runId: string): BlockedAt["call"] | undefined {
  const [e] = store.read({ runId, types: [EV.toolStarted], newest: true, limit: 1 });
  const d = e?.data as { name?: string; kind?: string; summary?: string; input?: string } | undefined;
  if (!d?.name) return undefined;
  const input = inputOf(d.input ?? "");
  const command = typeof input.command === "string" ? input.command : undefined;
  return { toolName: d.name, kind: d.kind ?? "other", summary: command ?? d.summary ?? "", input };
}

/** A step's input as an object: its JSON, else its text. */
function inputOf(text: string): Record<string, unknown> {
  try {
    const v = JSON.parse(text) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : { input: text };
  } catch {
    return { input: text };
  }
}

/** Its sandbox's tag and what's allowed it in this chat now. */
export async function reportPaths(
  r: SandboxReport,
  t: Pick<BlockedThing, "key" | "hash">,
  chatId: string,
  scope: string,
): Promise<{ tag: string; allow: SandboxAllow[] }> {
  return { tag: tagOf(t.key, scope), allow: await r.asks.allowedItems(t, chatId) };
}

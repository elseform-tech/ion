import { createHash } from "node:crypto";
import type { HookEntry } from "@ion/config";
import type { SandboxAllow } from "@ion/adapter-kit";
import {
  decideBlocked,
  type RunAt,
  reportPaths,
  type SandboxReport,
  watchTag,
} from "../needs/blocked-watch.js";
import type { Outside, OutsideThing } from "../needs/outside.js";
import type { BlockedAt } from "../needs/sandbox-asks.js";
import type { HookResult } from "../workspace/hooks.js";
import type { HookPart } from "./compat.js";

/**
 * A hook blocked by ion's sandbox, and letting it out (the user, 2026-11-29: ask when blocked, don't loosen it by
 * default): what ion asks about, by its key and what it runs.
 */
export type OutsideGate = Pick<Outside, "allowed" | "used" | "blocked">;

/** A write the sandbox refused, as the hook's shell or program says it. */
const BLOCKED = /Operation not permitted|Read-only file system/;

export const wasBlocked = (r: HookResult): boolean => BLOCKED.test(`${r.stderr}\n${r.tail}`);

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 32);

/** Tools that run code or read config from the folder they're in (a hook runs in the chat's worktree). */
const RUNNERS = new Set(
  (
    "npm npx pnpm pnpx yarn bun bunx deno make just task uv uvx poetry pipenv cargo go gradle gradlew mvn rake " +
    "bundle tox nox pytest jest vitest git source . node python python3 ruby perl php bash sh zsh fish"
  ).split(" "),
);
const SCRIPT = /\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|php)$/;
const outsideWorktree = (w: string) => w.startsWith("/") || w.startsWith("~") || w.startsWith("$HOME/");

/**
 * Whether a hook's command runs code from the chat's worktree, where it runs (security review, 2026-11-29): a
 * relative path or script, or a tool that runs the folder's own code or config. Conservative: when unsure, yes.
 */
export function runsWorktreeCode(run: string): boolean {
  const words = run.split(/[\s;&|()<>`'"=]+/).filter(Boolean);
  return words.some(
    (w) =>
      RUNNERS.has(w.split("/").pop() ?? w) || (!outsideWorktree(w) && (w.includes("/") || SCRIPT.test(w))),
  );
}

/**
 * Your hook: by its id in this project (an Always is for one project), tied to what it runs; one that runs worktree
 * code is let out once at a time (security review, 2026-11-29).
 */
export const ownThing = (
  h: Pick<HookEntry, "id" | "name" | "run">,
  projectId: string | null,
): OutsideThing => ({
  key: `hook:${h.id}@${projectId ?? "-"}`,
  hash: hashOf(h.run),
  name: h.name,
  kind: "hook",
  runs: h.run,
  ...(runsWorktreeCode(h.run) ? { onceOnly: true as const } : {}),
});

/** A plugin's part as ion's own maps know it in one run (never what an Always is kept under). */
export const partKey = (p: Pick<HookPart, "plugin" | "id">) => `plugin:${p.plugin}:${p.id}`;

/**
 * A plugin's hook: by its part in this project (coordinator's review, 2026-11-29: nothing is global; an Always is for
 * one project, as the question says), tied to its files' hash.
 */
export const partThing = (
  p: Pick<HookPart, "plugin" | "id" | "event" | "command" | "hash">,
  projectId: string | null,
): OutsideThing => ({
  key: `${partKey(p)}@${projectId ?? "-"}`,
  hash: p.hash ?? hashOf(p.command),
  name: `${p.plugin}'s ${p.event} hook`,
  kind: "hook",
  runs: p.command,
});

/** Where a hook runs, for ion's sandbox decisions: its chat and run, its project, and the call it's on. */
export type HookAt = {
  chatId: string | null;
  runId?: string;
  projectId: string | null;
  call?: BlockedAt["call"];
  /** The hook's folder (its command's relative paths). */
  cwd?: string;
};

/**
 * One hook run's sandbox, as ion decides it (the user, 2026-11-29): `full`, its run is in Full access, so it writes as
 * the agent does (no write question); where the OS reports denials (macOS), its tag, what's allowed it in this chat,
 * and `start`, which hears what was blocked while it runs and decides it.
 */
export type HookPlan = {
  full: boolean;
  extra?: { tag: string; allow: SandboxAllow[] };
  start?: () => { end(): Promise<void> };
};

export async function hookPlan(
  o: { report?: SandboxReport; runAt?: (runId: string) => RunAt | null },
  t: OutsideThing,
  w: HookAt,
): Promise<HookPlan> {
  const run = w.runId ? (o.runAt?.(w.runId) ?? null) : null;
  const full = run?.access === "full";
  const rep = o.report;
  if (!rep || !w.chatId || !w.runId) return { full };
  const thing = {
    key: t.key,
    hash: t.hash,
    name: t.name,
    kind: "hook" as const,
    ...(t.onceOnly ? { onceOnly: t.onceOnly } : {}),
    ...(t.runs ? { runs: t.runs } : {}),
    ...(w.cwd ? { cwd: w.cwd } : {}),
  };
  const extra = await reportPaths(rep, t, w.chatId, w.chatId);
  const at = {
    chatId: w.chatId,
    runId: w.runId,
    projectId: w.projectId ?? "",
    ...(w.call ? { call: w.call } : {}),
  };
  const start = () => watchTag(rep.denials, extra.tag, (ds) => void decideBlocked(rep, thing, ds, at));
  return { full, extra, start };
}

/** The call a "Before a tool runs" hook is on, from its payload (ion's words for it). */
export function callOfPayload(payload: object): BlockedAt["call"] | undefined {
  const d = (payload as { type?: unknown; data?: Record<string, unknown> }).data;
  if ((payload as { type?: unknown }).type !== "tool.before" || !d) return undefined;
  const input = d.input && typeof d.input === "object" ? (d.input as Record<string, unknown>) : {};
  return {
    toolName: String(d.tool ?? ""),
    kind: String(d.kind ?? ""),
    summary: String(d.summary ?? ""),
    input,
  };
}

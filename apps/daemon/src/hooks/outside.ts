import { createHash } from "node:crypto";
import type { HookEntry } from "@ion/config";
import type { Outside, OutsideThing } from "../needs/outside.js";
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
  ...(runsWorktreeCode(h.run) ? { onceOnly: true as const } : {}),
});

/** A plugin's hook: by its part, tied to its files' hash. */
export const partThing = (
  p: Pick<HookPart, "plugin" | "id" | "event" | "command" | "hash">,
): OutsideThing => ({
  key: `plugin:${p.plugin}:${p.id}`,
  hash: p.hash ?? hashOf(p.command),
  name: `${p.plugin}'s ${p.event} hook`,
  kind: "hook",
});

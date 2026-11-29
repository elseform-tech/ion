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

/** Your hook: by its id, tied to what it runs. */
export const ownThing = (h: Pick<HookEntry, "id" | "name" | "run">): OutsideThing => ({
  key: `hook:${h.id}`,
  hash: hashOf(h.run),
  name: h.name,
  kind: "hook",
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

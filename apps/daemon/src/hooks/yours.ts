import { existsSync, mkdirSync, statSync } from "node:fs";
import { loadUserConfig } from "@ion/config";
import type { HookEvent } from "@ion/schema";
import type { Sign } from "../secrets/consent-key.js";
import type { HookPart } from "./compat.js";
import { activeHooks } from "./parts.js";

/**
 * Your own hooks on a chat's events (Plan 24 Task 6; the user, 2026-11-28: "add your own hooks for every event"): after
 * a tool, before a message, a session's start and a turn's end. They run in ion's hook runner with Claude's payload,
 * as plugins' hooks do, in the chat's worktree sandbox; with the network, as your other hooks have it. Only those you
 * turned on in the app (their consent record verifies), for their project or every project.
 */

/** Your event, as Claude names it (the payload's `hook_event_name`). */
const CHAT_EVENTS: Partial<Record<HookEvent, string>> = {
  "tool.after": "PostToolUse",
  "message.before": "UserPromptSubmit",
  "session.started": "SessionStart",
  "turn.ended": "Stop",
};

export type YourHooks = {
  /** Whether any is on (its record, not checked: `parts` checks it). */
  any(): boolean;
  /** What a run's hook parts come from here: the config file as it is on disk. */
  stamp(): string;
  /** The hooks that run in this project's chats, checked now. */
  parts(projectId: string | null): Promise<HookPart[]>;
};

const recorded = (hooksOn: string[]) => new Set(hooksOn.map((e) => e.slice(0, e.lastIndexOf("@"))));

/** `folder`: an empty folder, a hook's `CLAUDE_PLUGIN_ROOT` (yours have no plugin). */
export function yourHooks(o: { configFile: string; sign: Sign; folder: string }): YourHooks {
  const config = () => loadUserConfig(o.configFile).config;
  return {
    any() {
      const c = config();
      const on = recorded(c.tools.hooksOn);
      return c.tools.hooks.some((h) => h.on && on.has(h.id) && CHAT_EVENTS[h.event as HookEvent]);
    },
    stamp() {
      const st = existsSync(o.configFile) ? statSync(o.configFile) : null;
      return st ? `${st.size}:${st.mtimeMs}:${st.ctimeMs}` : "";
    },
    async parts(projectId) {
      const c = config();
      const events = Object.keys(CHAT_EVENTS) as HookEvent[];
      const each = await Promise.all(events.map((event) => activeHooks(c, o.sign, { event, projectId })));
      const list = each.flatMap((x) => x.list);
      if (list.length) mkdirSync(o.folder, { recursive: true, mode: 0o700 });
      return list.map((h) => ({
        plugin: "your hook",
        id: h.name,
        folder: o.folder,
        uses: ["network"],
        event: CHAT_EVENTS[h.event as HookEvent]!,
        command: h.run,
      }));
    },
  };
}

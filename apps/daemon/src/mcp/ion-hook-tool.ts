import { EV, HOOK_EVENTS, type HookEvent, type NewHook } from "@ion/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { UserError } from "../api/errors.js";
import { hookChange } from "../api/tools-hooks.js";
import type { Sign } from "../secrets/consent-key.js";
import type { Confirm } from "../ions/confirms.js";
import { literalKey } from "../tools/literal.js";
import type { IonScope } from "./grants.js";
import { guard, ok } from "./result.js";

/**
 * propose_hook (the user, 2026-11-28: "ask ion to add a hook; ion proposes, you confirm with one click"): an ion is
 * read-only, so it never writes your config. It raises a confirm in its thread naming the hook, when it runs and what it
 * runs; only your click adds it (on: your click is the consent). Never in a report.
 */

/** When it runs, in the Hooks tab's words. */
const WHEN: Record<HookEvent, string> = {
  "tool.before": "before a tool runs",
  "tool.after": "after a tool runs",
  "message.before": "before a message is sent",
  "session.started": "when a session starts",
  "turn.ended": "when a turn ends",
  [EV.runStarted]: "when a chat starts",
  [EV.runFinished]: "when a chat finishes",
  "run.failed": "when a chat fails",
  [EV.needRaised]: "when something needs you",
  [EV.needResolved]: "when you answer",
  [EV.routineRan]: "when a routine runs",
  [EV.chatArchived]: "when a chat is archived",
  [EV.briefingPosted]: "when the briefing is posted",
};

type Args = { name: string; event: HookEvent; run: string };
export type HookToolOpts = {
  scope: IonScope;
  confirm?: (ionId: string, c: Confirm) => void;
  /** Adds it as you'd add it in Settings (on); the line saying so. */
  addHook?: (h: NewHook) => Promise<void>;
};

/** Adds a hook as Settings does (on: adding it in the app is your consent), with ion's key. */
export const addHookWith = (configFile: string, sign: Sign) => (h: NewHook) =>
  hookChange({ configFile, sign }, { op: "add", args: h });

/** Checks what was proposed and raises the confirm; the line the ion is told. */
export function proposeHook(o: HookToolOpts, a: Args): string {
  if (o.scope.report) throw new UserError("Not in a report");
  const request = o.scope.request ?? "";
  // ponytail: require a direct hook request in the user's own words before showing an executable hook card.
  const asksForHook =
    /^(?:(?:please|(?:could|can|would|will) you(?: please)?) )?(?:add|create|set up|install) (?:a|an|the|my|new) (?:new )?hook\b/i;
  const introduction = /^i (?:want|need|would like) you to /i;
  const cancelsHook = /\b(?:don['’]t|do not|never) (?:add|create|set up|install) (?:one|(?:[\w-]+ )?hook)\b/i;
  if (
    !request.split(/[.!?;\n]/).some((line) => asksForHook.test(line.trim().replace(introduction, ""))) ||
    cancelsHook.test(request)
  )
    throw new UserError("Hooks need a separate request.");
  if (!HOOK_EVENTS.includes(a.event)) throw new UserError(`Pick one of: ${HOOK_EVENTS.join(", ")}`);
  const name = a.name.trim();
  const run = a.run.trim();
  if (!name || !run) throw new UserError("Name it and say what it runs");
  if (literalKey({ run })) throw new UserError("Put keys in Settings, not in the command");
  if (!o.confirm || !o.addHook) throw new UserError("Can't ask the user here");
  const add = o.addHook;
  const question = `Add the hook "${name}", ${WHEN[a.event]}: \`${run}\`?`;
  o.confirm(o.scope.ionId, {
    question,
    yes: "Add",
    act: async () => {
      await add({ name, event: a.event, run });
      return `Added the hook "${name}". It's in Settings → Tools → Hooks.`;
    },
  });
  return `Asked the user: ${question}`;
}

export function registerHookTool(server: McpServer, o: HookToolOpts): void {
  server.registerTool(
    "propose_hook",
    {
      description: `When the user asks for a hook (a command ion runs on an event): propose it. The user adds it with one click; say so. You never add it yourself. tool.after, message.before, session.started and turn.ended are a chat's own events: the hook gets Claude Code's hook payload on stdin. Events: ${HOOK_EVENTS.join(", ")}.`,
      inputSchema: {
        name: z.string().min(1).max(80),
        event: z.enum(HOOK_EVENTS),
        run: z.string().min(1).max(4000),
      },
    },
    guard((a: Args) => ok(proposeHook(o, a))),
  );
}

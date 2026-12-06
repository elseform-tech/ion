import type { EffortLevel } from "@ion/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { UserError } from "../api/errors.js";
import { PER_TURN } from "../ions/turn.js";
import type { Grants, IonScope } from "./grants.js";
import { brainArgs } from "./ion-chats-tool.js";
import { guard, ok } from "./result.js";

/** Skills and servers a thread starts with, by name (the user, 2026-11-21: "/" and "@" for ions too). */
/**
 * What an ion passes with a thread: the skills and connections to use, and (only when you asked for this chat) the
 * agent, model and effort it runs on (the user, 2026-11-24).
 */
export type ThreadPicks = {
  chatId?: string;
  skills?: string[];
  mentions?: string[];
  routineProject?: string;
  harness?: string;
  model?: string;
  effort?: EffortLevel;
};

/** Starts a thread in a project for an ion's turn: its chat, or why it couldn't. */
export type StartThread = (
  projectId: string,
  brief: string,
  turnId: string,
  picks?: ThreadPicks,
) => Promise<{ chatId: string; reason?: string } | { why: string } | { asked: string }>;

const workerBrief = z
  .string()
  .min(1)
  .max(4000)
  .describe(
    "Copy the approved work. Quote thresholds, comparisons, and limits verbatim. State one observable outcome the worker should verify. Let the worker find the files, commands, and tests unless the user already specified them.",
  );

const userTask = z
  .string()
  .min(1)
  .max(3900)
  .optional()
  .describe(
    "Copy the complete lines of the user's current message for a single task in this project, including its limits. When present, userTask is the worker's request.",
  );

type Task = { brief?: string; userTask?: string };

// Match full lines so an excerpt cannot remove directions or negation from the same line.
const boundedLines = (text: string) => `\n${text.replaceAll("\r\n", "\n")}\n`;

const MULTIPLE_CHATS =
  /^(?:please[ ,]+)?(?:(?:start|open|create) )?(?:(?:two|three|four|five|[2-9]) (?:separate )?|multiple |separate )chats\b/im;

function workerText(request: string | undefined, a: Task): string {
  if (a.brief && !a.userTask) return a.brief;
  if (!a.userTask) throw new UserError("Pass userTask for direct work or brief for work that needs context");
  // A verified task is authoritative even when the agent also wrote its own version.
  const task = a.userTask;
  if (!task.trim() || !request || !boundedLines(request).includes(boundedLines(task)))
    throw new UserError("Copy the full lines for this project from the user's current message");
  if (MULTIPLE_CHATS.test(task.trim()))
    throw new UserError("Use one brief per requested chat. Include only that chat's task and its limits.");
  return `${task}\n\nVerify the requested outcome and any limits in that request. Report what you checked.`;
}

const description = [
  "Start work in a project. A project ion can continue its worker with chatId on an explicit follow-up.",
  "Use userTask for a single self-contained task. For several chats on one line, use one distinct brief per chat, including within one project. Use brief for tasks that need earlier context.",
  "Start each project authorized to begin now, using one call per project for work spanning projects. Respect the user's order and holds. Name any dependency the worker must verify.",
  "Workers can see installed reviewer subagents you cannot see. Pass the user's review request to the worker and let it check what is available.",
  "For a new chat, pass skills and mentions when needed. Pass harness, model or effort only when the user named them. Include the returned choice and reason in your reply.",
  `At most ${PER_TURN} per turn.`,
].join(" ");

export function registerStartThread(
  server: McpServer,
  d: { scope: IonScope; grants: Grants; need: (projectId: string) => unknown; startThread?: StartThread },
): void {
  const { scope } = d;
  server.registerTool(
    "start_thread",
    {
      description,
      inputSchema: {
        projectId: z.string().min(1),
        userTask,
        brief: workerBrief.optional(),
        chatId: z.string().min(1).max(200).optional(),
        skills: z.array(z.string().min(1).max(100)).max(10).optional(),
        mentions: z.array(z.string().min(1).max(100)).max(10).optional(),
        ...brainArgs(),
      },
    },
    guard(async (a: { projectId: string } & Task & ThreadPicks) => {
      const { projectId } = a;
      const picks = picksOf(a);
      if (picks.chatId && Object.keys(picks).length > 1)
        throw new UserError("To change the agent or tools, open the worker chat");

      if (!d.startThread) throw new UserError("Not available here");
      if (scope.report) throw new UserError("Not in a report");
      d.need(projectId);
      const brief = workerText(scope.request, a);
      // A slot is taken before starting (two calls at once can't both take the 5th) and given back unless it started.
      if (d.grants.noteThread(scope.turnId) > PER_TURN) {
        d.grants.noteThread(scope.turnId, -1);
        throw new UserError("That's enough chats for one turn");
      }
      const r = await d.startThread(projectId, brief, scope.turnId, picks).catch((e: unknown) => {
        d.grants.noteThread(scope.turnId, -1);
        throw e;
      });
      if (!("chatId" in r)) d.grants.noteThread(scope.turnId, -1);
      if ("why" in r) throw new UserError(r.why);
      // An agent you avoid: it starts only when you click Run (security scan, 2026-11-24).
      if ("asked" in r) return ok(`Asked the user: ${r.asked}`);
      return ok(
        [`${picks.chatId ? "Continued" : "Started"} ${r.chatId}`, r.reason].filter(Boolean).join("\n"),
      );
    }),
  );
}

/** The skills, mentions and asked-for agent, model and effort given, only the ones there are. */
const picksOf = (a: ThreadPicks): ThreadPicks => ({
  ...(a.chatId ? { chatId: a.chatId } : {}),
  ...(a.skills?.length ? { skills: a.skills } : {}),
  ...(a.mentions?.length ? { mentions: a.mentions } : {}),
  ...(a.harness ? { harness: a.harness } : {}),
  ...(a.model ? { model: a.model } : {}),
  ...(a.effort ? { effort: a.effort } : {}),
});

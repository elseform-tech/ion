import type { EffortLevel } from "@ion/schema";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { UserError } from "../api/errors.js";
import { acceptsOffer, tracesTo, WORKER_CHECK, WORKER_DEPENDENCY } from "../ions/trace.js";
import { PER_TURN } from "../ions/turn.js";
import type { Grants, IonScope } from "./grants.js";
import { brainArgs } from "./ion-chats-tool.js";
import { isReadOnlyContext, projectTasks, sharedContext } from "./ion-worker-context.js";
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
  /** The daemon's excerpt of the user's task, without worker guidance or surrounding context. */
  selectedTask?: string;
};

/** Starts a thread in a project for an ion's turn: its chat, or why it couldn't. */
export type StartThread = (
  projectId: string,
  brief: string,
  turnId: string,
  picks?: ThreadPicks,
) => Promise<{ chatId: string; reason?: string } | { why: string } | { asked: string }>;

const MAX_BRIEF = 4000;
const workerBrief = z
  .string()
  .min(1)
  .max(MAX_BRIEF)
  .optional()
  .describe(
    "For earlier approved work or when the exact task cannot be selected. Use requestPart for tasks on one line and requestLines for complete lines. Quote thresholds, comparisons, and limits verbatim. Give one observable check and leave test and file discovery to the worker. Keep the brief to the assigned task, known constraints, and prerequisites. Leave API design and unspecified checks to the worker.",
  );

const requestLines = z
  .string()
  .max(20)
  .regex(/^(?:all|[1-9]\d*(?:-[1-9]\d*)?)$/)
  .optional()
  .describe(
    'For direct work, use "all" to copy the current request or select whole lines ("2" or "2-4"). Start counting at 1.',
  );

const requestPart = z
  .string()
  .regex(/^[1-9]$/)
  .optional()
  .describe(
    "For a single-line request with multiple tasks, select this worker's exact task by number, starting at 1.",
  );

const workerContext = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(400)
      .regex(/^[^\r\n]+$/),
  )
  .max(4)
  .optional()
  .describe(
    "With requestLines or requestPart, quote only facts, constraints or prerequisites this worker needs from the user's current message. Use short exact excerpts, never the full request, another worker's assignment, or coordination instructions. Explicit shared constraints are copied automatically.",
  );

type Task = { brief?: string; requestLines?: string; requestPart?: string; context?: string[] };

const MULTIPLE_CHATS =
  /^(?:please[ ,]+)?(?:(?:start|open|create) )?(?:(two|three|four|five|[2-9]) (?:separate )?|multiple |separate )chats\b/im;
const DELEGATION = "(?:(?:also|and)[ ,]+)?(?:ask|get|have|tell) (\\S+) to\\b";
const QUESTION_THEN_DELEGATION = new RegExp(`\\?\\s+${DELEGATION}`, "i");
const DELEGATION_START = new RegExp(`^${DELEGATION}`, "i");
const APPROVAL = /^(?:approved|yes|okay|go ahead)(?=$|[.,!:])/i;
const approval = (request: string) => acceptsOffer(request) || APPROVAL.test(request);
// ponytail: recognize common joined commands. If more forms are missed, use explicit spans of the user’s request.
const TASK_JOIN = /\band\s+|;\s*/gi;
const TASK_BOUNDARY = /,\s+and\s+|;\s*/gi;
const TASK_START =
  /^(?:also\s+)?(?:add|build|change|create|document|fix|implement|remove|update|write)\s+(?:an?|the|it|its|this|that)\b/i;
const hasJoinedTasks = (request: string, separator = TASK_JOIN) =>
  request
    .split(separator)
    .slice(1)
    .some((part) => TASK_START.test(part));
function taskParts(request: string): string[] {
  const text = request.trim();
  if (text.includes("\n") || !TASK_START.test(text.replace(/^please[ ,]+/i, ""))) return [];
  const parts: string[] = [];
  let from = 0;
  for (const join of text.matchAll(TASK_BOUNDARY)) {
    const next = join.index + join[0].length;
    if (!TASK_START.test(text.slice(next))) continue;
    parts.push(text.slice(from, join.index).trim().replace(/,$/, ""));
    from = next;
  }
  parts.push(text.slice(from));
  return parts;
}

const APPROVAL_PREFIX = /^(?:yes|okay|go ahead)(?:,)? and /i;
const PRIOR_TASK =
  /^(?:do|start|run|delegate) (?:only )?(?:item|step) (?:#?\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
const refersToStep = (text: string) => PRIOR_TASK.test(text.replace(APPROVAL_PREFIX, ""));
const EARLIER_TASK =
  /\b(?:as (?:we )?(?:discussed|agreed|planned)|(?:we|you) (?:discussed|agreed|planned)|same as (?:above|before|last time))\b/i;
const RESUMING = /\b(?:continue|resume) (?:that|the earlier|the previous)\b/i;
const PROJECT_OVERVIEW = /^what(?:['’]s| is) in (?:the )?([^?\n]+?)(?: project)?\?/i;
const DIRECT_QUESTION =
  /^(?:(?:what|which|where|when|who|why|how)(?:['’]s)? |(?:can|could|would) you (?:tell me|explain|show me) )[^?!\n]+\?$/i;
const LOCAL_SUMMARY =
  /^(?:please[ ,]+)?summari[sz]e [^?!:;,\n]+\b(?:page|file|document|readme(?:\.md)?)[.!?]?$/i;
const SUMMARY_WORK =
  /\b(?:into|(?:and|then|also|to) (?:edit|publish|post|save|send|update|write)|by (?:editing|publishing|posting|saving|sending|updating|writing))\b/i;
const EXPLAIN_ONLY = /^(?:just|only) (?:explain|answer)(?:[,.!]\s*|$)/i;
const WORKER_CHAT =
  /\b(?:in|using|with) (?:a|another|the) (?:(?:separate|new) )?(?:worker chat|worker|chat)\b/i;

function selectedLines(request: string, selection: string): string {
  if (selection === "all") return request;
  const lines = request.split("\n");
  const [from, to = from] = selection.split("-").map(Number);
  if (!from || !to || to < from || to > lines.length)
    throw new UserError('Select whole lines of the current request, or use "all" for a single task');
  return lines.slice(from - 1, to).join("\n");
}

function namedProjects(request: string, projects: string[]): number {
  const words = new Set(request.toLowerCase().match(/[\p{L}\p{N}-]+/gu));
  return projects.filter((project) => words.has(project.toLowerCase())).length;
}

function sameProjectActions(request: string, projects: string[]): boolean {
  const targets = taskParts(request).map((part) =>
    /\b(?:in|for) ([\p{L}\p{N}-]+)\s*[.!?]?$/iu.exec(part)?.[1]?.toLowerCase(),
  );
  const first = targets[0];
  return !!first && projects.includes(first) && targets.every((target) => target === first);
}

/** A project ion, or one explicitly scoped project, can send joined actions to one worker. */
function mayNeedSplit(request: string, projects: string[]): boolean {
  // Keep quoted, grouped, or colon-introduced examples intact.
  if (/["`“”‘’()\[\]{}:]|(?:^|\s)'/u.test(request)) return false;
  if (projects.length < 2 || !hasJoinedTasks(request, TASK_BOUNDARY)) return false;
  if (sameProjectActions(request, projects)) return false;
  const local = /^in ([\p{L}\p{N}-]+),/iu.exec(request.trim())?.[1]?.toLowerCase();
  return !projects.some((project) => project.toLowerCase() === local) || namedProjects(request, projects) > 1;
}

/** Interpretive briefs are for referenced work or for choosing one part of a request. */
function needsBrief(request: string, projects: string[]): boolean {
  if (request.length + WORKER_CHECK.length > MAX_BRIEF) return true;
  const clean = request.trim();
  if (MULTIPLE_CHATS.test(clean) || QUESTION_THEN_DELEGATION.test(clean) || hasJoinedTasks(clean))
    return true;
  if (approval(clean) || refersToStep(clean) || EARLIER_TASK.test(clean) || RESUMING.test(clean)) return true;
  return namedProjects(clean, projects) > 1;
}

function copiesMultiTaskRequest(scope: IonScope, brief: string): boolean {
  const request = scope.request?.trim();
  if (!request || !brief.includes(request)) return false;
  return (
    MULTIPLE_CHATS.test(request) || hasJoinedTasks(request) || namedProjects(request, scope.projects) > 1
  );
}

function directWorkerText(task: string, projects: string[]): string {
  const clean = task.trim();
  if (!clean || task.length + WORKER_CHECK.length > MAX_BRIEF)
    throw new UserError("Select the complete lines for one task");
  if (MULTIPLE_CHATS.test(clean) || mayNeedSplit(clean, projects))
    throw new UserError("Use one brief per requested chat. Include only that chat's task and its limits.");
  if (approval(clean) || refersToStep(clean))
    throw new UserError("Pass a brief with the agreed task and its limits from the earlier conversation.");
  if (QUESTION_THEN_DELEGATION.test(clean))
    throw new UserError("Answer the question yourself. Pass a brief that includes only the worker's task.");
  return `${task}${WORKER_CHECK}`;
}

function workerText(scope: IonScope, a: Task): string {
  const { request } = scope;
  const joined = !!request && mayNeedSplit(request, scope.projects);
  if (a.brief && !a.requestLines && (!request || joined || needsBrief(request, scope.projects))) {
    if (request && copiesMultiTaskRequest(scope, a.brief))
      throw new UserError("Pass only this worker's task and the context it needs.");
    return joined ? `${a.brief}${WORKER_DEPENDENCY}` : a.brief;
  }
  if (!request || (!a.requestLines && !a.brief))
    throw new UserError("Select requestLines for direct work or pass a brief for work that needs context");
  return directWorkerText(request, scope.projects);
}

const PART_CHECK =
  "\n\nOnly perform the assigned task above. REQUIRED: Check that your assigned change works and report the details the next worker needs. For any interface you change, report its verified contract and evidence. You MUST NOT invent upstream details. Ask ion once if unclear.";

function scopedAssignment(scope: IonScope, selectedTask: string, context: string[] = []) {
  const request = scope.request ?? "";
  const siblings = taskParts(request).concat(projectTasks(request, scope.projects).map(({ task }) => task));
  for (const quote of context) {
    if (
      !request.includes(quote) ||
      quote === request.trim() ||
      MULTIPLE_CHATS.test(quote) ||
      siblings.some((task) => task && !selectedTask.includes(task) && quote.includes(task))
    )
      throw new UserError("Quote only relevant context from the current request, without other assignments.");
  }
  const dependent = /^\w+\s+(?:it|them)\b/i.test(selectedTask);
  const subject =
    dependent &&
    context.find(
      (q) => q.trim().length > 2 && !selectedTask.includes(q) && siblings.some((t) => t.includes(q)),
    );
  if (dependent && !subject)
    throw new UserError(
      "Name the subject of this task in context. Quote its noun phrase from the other task, without its action.",
    );
  const source = subject
    ? `\n\nSubject from another task: ${subject}. You MUST verify its actual output against the upstream worker's evidence.`
    : "";
  const limits = [...new Set([...sharedContext(request), ...context])];
  const rest = limits.filter((line) => line !== subject && !selectedTask.includes(line));
  const supplied = rest.length ? `\n\nRelevant context from the user:\n${rest.join("\n")}` : "";
  const brief = `${selectedTask}${source}${PART_CHECK}${supplied}${WORKER_DEPENDENCY}`;
  if (brief.length > MAX_BRIEF) throw new UserError("Pass a scoped brief with the task and its limits");
  return { selectedTask, brief };
}

function workerAssignment(scope: IonScope, a: Task): { brief: string; selectedTask?: string } {
  const request = scope.request ?? "";
  if (request && a.requestLines && a.requestLines !== "all" && !a.requestPart) {
    const task = selectedLines(request, a.requestLines);
    const brief = directWorkerText(task, scope.projects);
    return task === request ? { brief } : scopedAssignment(scope, task, a.context);
  }
  const parts = mayNeedSplit(request, scope.projects) ? taskParts(request) : [];
  const overhead = PART_CHECK.length + WORKER_DEPENDENCY.length;
  if (parts.length < 2 || parts.some((part) => part.length + overhead > MAX_BRIEF)) {
    if (a.requestPart)
      throw new UserError("Use whole lines or a scoped brief when the tasks cannot be copied separately");
    return { brief: workerText(scope, a) };
  }
  const selectedTask = a.requestPart && parts[Number(a.requestPart) - 1];
  if (!selectedTask || a.requestLines)
    throw new UserError("Pick this worker's task with requestPart, counting the tasks from 1");
  return scopedAssignment(scope, selectedTask, a.context);
}

function overviewOnly(scope: IonScope, projectId: string): boolean {
  const request = scope.request?.trim() ?? "";
  const question = PROJECT_OVERVIEW.exec(request);
  if (!question || question[1]?.toLowerCase() !== projectId.toLowerCase()) return false;
  const rest = request.slice(question[0].length).trim();
  if (!rest) return true;
  const delegated = DELEGATION_START.exec(rest)?.[1]?.toLowerCase();
  // An overview and one explicit task in another project can use two different answers.
  return (
    !!delegated &&
    scope.projects.some((project) => project.toLowerCase() === delegated) &&
    !tracesTo(projectId, [rest]) &&
    !/[;?\n]|[.!]\s+\S/.test(rest)
  );
}

function checkOverview(scope: IonScope, projectId: string, profile?: string): void {
  if (scope.ionId === "chief" && profile?.trim() && overviewOnly(scope, projectId))
    throw new UserError("Answer this overview from the saved project profile.");
}

function checkProjectQuestion(scope: IonScope, projectId: string, selectedTask?: string): void {
  const task = (selectedTask ?? scope.request ?? "").trim();
  const end = task.indexOf("?") + 1;
  const context = task
    .slice(end)
    .trim()
    .replace(EXPLAIN_ONLY, "")
    .replace(/^please\s+/i, "");
  const question = DIRECT_QUESTION.test(task.slice(0, end)) && (!context || isReadOnlyContext(context));
  const summary = LOCAL_SUMMARY.test(task) && !SUMMARY_WORK.test(task) && !hasJoinedTasks(task);
  if (scope.ionId === projectId && (question || summary) && !WORKER_CHAT.test(task))
    throw new UserError("List or read the project files and answer here. Start a worker only if asked.");
}

function checkProjectAssignment(
  scope: IonScope,
  projectId: string,
  { brief, selectedTask }: ReturnType<typeof workerAssignment>,
): void {
  if (projectTasks(brief, scope.projects).some(({ project }) => project !== projectId.toLowerCase()))
    throw new UserError("Pass only the task assigned to this project.");
  checkProjectQuestion(scope, projectId, selectedTask);
}

const description = [
  "Start work in a project. A project ion can continue its worker with chatId on an explicit follow-up.",
  "For a single direct task, use requestLines 'all' and omit brief. For multiple tasks use whole line ranges or requestPart. For a pronoun like “document it”, context MUST quote the subject from the other task without its action. Use a scoped brief when work depends on earlier conversation or cannot be selected exactly.",
  "Start each project authorized to begin now, using one call per project for work spanning projects. Respect the user's order and holds. Leave implementation details workers can resolve to them. Tell dependent workers to verify the actual result before acting and report the blocker if they cannot. Never use a guessed result, even as an assumption. If the user allows a dependent project to start now, start its worker for preparation and verification.",
  "Workers can see installed reviewer subagents you cannot see. Pass the user's review request to the worker and let it check what is available.",
  "For a new chat, pass skills and mentions when needed. Pass harness, model or effort only when the user named them. Include the returned choice and reason in your reply.",
  `At most ${PER_TURN} per turn.`,
].join(" ");

type StartThreadTools = {
  scope: IonScope;
  grants: Grants;
  need: (projectId: string) => { profile?: string } | undefined;
  startThread?: StartThread;
};

const choiceName = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Use the user's explicit reviewer slots as identities, so changed tool arguments can't add another slot. */
function reviewerSlot(request: string, picks: ThreadPicks): string | null {
  if (!MULTIPLE_CHATS.test(request.trim())) return null;
  // ponytail: recognize repeated “one on” choices. Explicit selection fields can cover other forms if needed.
  const slots = request.split(/\bone (?:on|with|using)\s+/i).slice(1);
  if (slots.length < 2) return null;
  const choices = slots.map((slot) => choiceName(slot.split(/[,;\n]/, 1)[0]!).replace(/ and$/, ""));
  const harness = choiceName(picks.harness ?? "");
  const model = choiceName(picks.model ?? "");
  const names = model ? [model, `${harness} ${model}`.trim()] : [harness, harness.split(" ", 1)[0]];
  const slot = choices.find((choice) => choice && names.includes(choice));
  if (!slot) throw new UserError("Pick one of the agents or models the user requested for these chats");
  return slot;
}

function workerKeys(
  projectId: string,
  assignment: { brief: string; selectedTask?: string },
  picks: ThreadPicks,
  request = "",
): string[] {
  const slot = reviewerSlot(request, picks);
  // A selected clause is one assignment, regardless of which worker receives it.
  if (assignment.selectedTask && !slot) return [JSON.stringify(["selected", assignment.selectedTask])];
  const count = MULTIPLE_CHATS.exec(request.trim())?.[1]?.toLowerCase();
  if (
    !slot &&
    !picks.chatId &&
    !assignment.selectedTask &&
    count &&
    /\bto (?:independently review|review [^.!?\n]+ independently)\b/i.test(request)
  ) {
    const named = ["two", "three", "four", "five"].indexOf(count);
    const limit = Math.min(PER_TURN, named < 0 ? Number(count) : named + 2);
    return Array.from({ length: limit }, (_, index) => JSON.stringify(["independent review", index]));
  }
  return [
    JSON.stringify([
      projectId,
      picks.chatId ?? null,
      assignment.selectedTask ?? assignment.brief.trim(),
      slot,
    ]),
  ];
}

function reserveWorker(d: StartThreadTools, keys: string[]): () => void {
  const { turnId } = d.scope;
  for (const key of keys) {
    const release = d.grants.reserveThreadTask(turnId, key);
    if (!release) continue;
    if (d.grants.noteThread(turnId) <= PER_TURN) return release;
    release();
    d.grants.noteThread(turnId, -1);
    throw new UserError("That's enough chats for one turn");
  }
  throw new UserError("This task is already underway in that project or chat.");
}

export function registerStartThread(server: McpServer, d: StartThreadTools): void {
  const { scope } = d;
  server.registerTool(
    "start_thread",
    {
      description,
      inputSchema: {
        projectId: z.string().min(1),
        requestLines,
        requestPart,
        context: workerContext,
        brief: workerBrief,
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
      checkOverview(scope, projectId, d.need(projectId)?.profile);
      const assignment = workerAssignment(scope, a);
      const { brief, selectedTask } = assignment;
      checkProjectAssignment(scope, projectId, assignment);
      // Reserve before starting so overlapping calls cannot start or confirm the same task twice.
      const keys = workerKeys(projectId, assignment, picks, scope.request);
      const release = reserveWorker(d, keys);
      const r = await d
        .startThread(projectId, brief, scope.turnId, { ...picks, ...(selectedTask ? { selectedTask } : {}) })
        .catch((e: unknown) => {
          release();
          d.grants.noteThread(scope.turnId, -1);
          throw e;
        });
      if (!("chatId" in r)) d.grants.noteThread(scope.turnId, -1);
      if ("why" in r) {
        release();
        throw new UserError(r.why);
      }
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

import { existsSync } from "node:fs";
import { loadUserConfig } from "@ion/config";
import { EV, type IonCard, type IonEvent } from "@ion/schema";
import { UserError } from "../api/errors.js";
import type { Db, EventStore } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { chatDiff } from "../workspace/diff.js";

type ToolEnd = { toolId: string; ok: boolean; exitCode?: number; background?: true; summary?: string | null };
type ToolStart = { toolId: string; name: string; kind: string; summary: string };
type ToolOutput = { toolId: string; text: string };

function toolOutcome(finish: ToolEnd): string {
  if (finish.background) return "still running";
  if (finish.exitCode !== undefined) return `exit ${finish.exitCode}`;
  return finish.ok ? "tool completed" : "tool failed";
}

// Adapter names and results are untrusted observations inside reportPrompt's recorded-checks data block.
// Never forward a skill body, arguments, URLs, or general app responses.
function appObservation(name: string, finish: ToolEnd, output: string) {
  if (
    !/^(?:skill|(?:mcp__)?ion__?connected_app|(?:mcp__)?playwright__?browser_(?:navigate|snapshot))$/.test(
      name,
    )
  )
    return;
  const outcome = toolOutcome(finish);
  if (!finish.ok || finish.background || finish.exitCode) return JSON.stringify({ tool: name, outcome });
  const skill =
    name === "skill" ? /^<skill_content name="([-a-zA-Z0-9_:]{1,120})">/.exec(output)?.[1] : undefined;
  const pageTitle = name.includes("playwright")
    ? /^- Page Title: ([^\r\n]{1,160})$/m.exec(output)?.[1]
    : undefined;
  return JSON.stringify({ tool: name, outcome, skill, pageTitle });
}

function recordedCheck(start: ToolStart | undefined, finish: ToolEnd, result?: string) {
  if (!start) return;
  const observation = appObservation(start.name, finish, result ?? "");

  if (observation || !["command", "read", "search"].includes(start.kind)) return observation;
  const summary = (finish.summary ?? start.summary).slice(0, 240);

  return [`${summary} (${toolOutcome(finish)})`, result].filter(Boolean).join("\n");
}

const testCommand = /^(?:(?:npm|pnpm|yarn|bun|cargo|go) (?:run )?test|pytest|vitest|jest)(?:\s|$)/;
const doubt = /[?]|\b(?:failed|unverified|blocked|incomplete|skipped|untested|without|didn't|did not)\b/i;

// A successful call alone proves no acceptance check. Require the worker to cite the recorded check.
function citedCheck(tool: RecordedTool, reply: string, changed: string[]) {
  const command = (tool.finish.summary || tool.start?.summary || "").trim();
  if (!command || /[|;&`>\n]/.test(command) || !reply.includes(command)) return false;
  if (testCommand.test(command))
    return tool.finish.exitCode === 0 || /\b(?:passed|success)\b/i.test(tool.result);
  if (!/^(?:grep|rg)\s/.test(command) || /\btests?\b/i.test(reply)) return false;
  const output = tool.result.trim();
  return !!output && reply.includes(output) && changed.every((path) => command.split(/\s+/).includes(path));
}

function failedCheck(finish: ToolEnd, output: string) {
  return (
    !finish.ok || !!finish.background || !!finish.exitCode || /\b(?:failed|failure|error)\b/i.test(output)
  );
}

type RecordedTool = { start?: ToolStart & { id: string }; finish: ToolEnd; result: string; id: string };

function recordedChecks(events: IonEvent[]) {
  const starts = new Map<string, ToolStart & { id: string }>();
  const output = new Map<string, string>();
  const tools: RecordedTool[] = [];
  for (const event of events) {
    if (event.type === EV.toolStarted) {
      const start = event.data as ToolStart;
      starts.set(start.toolId, { ...start, id: event.id });
    }
    if (event.type === EV.toolOutput) {
      const part = event.data as ToolOutput;
      output.set(part.toolId, ((output.get(part.toolId) ?? "") + part.text).slice(-600));
    }
    if (event.type !== EV.toolFinished) continue;
    const finish = event.data as ToolEnd;
    const start = starts.get(finish.toolId);
    starts.delete(finish.toolId);
    tools.push({ start, finish, result: output.get(finish.toolId) ?? "", id: event.id });
  }
  const lines = tools
    .map(({ start, finish, result }) => recordedCheck(start, finish, result))
    .filter(Boolean);
  return { checks: lines.slice(-6).join("\n\n"), tools: starts.size ? [] : tools };
}

function verified(
  tools: RecordedTool[],
  reply: string,
  changed: string[],
  ids: { edit: string; final: string },
) {
  if (tools.some((t) => !t.start || t.id > ids.final || failedCheck(t.finish, t.result))) return false;
  return tools.some(
    (tool) => tool.start?.kind === "command" && tool.start.id > ids.edit && citedCheck(tool, reply, changed),
  );
}

function supportedChange(reply: string, changed: string[]) {
  return (
    !doubt.test(reply) &&
    !/\b(?:build|lint)\s+(?:passed|succeeded)\b/i.test(reply) &&
    changed.every((path) => reply.includes(path))
  );
}

/** Worker claims and independent records from the specific run under review. */
export function workerReportEvidence(store: EventStore, chatId: string, runId: string | null) {
  const run =
    runId === null
      ? []
      : store.read({
          chatId,
          runId,
          limit: -1,
          types: [
            EV.messageCompleted,
            EV.runFinished,
            EV.fileChanged,
            EV.toolStarted,
            EV.toolOutput,
            EV.toolFinished,
          ],
        });
  const completed = run.findLast((event) => event.type === EV.messageCompleted && event.origin === "adapter");
  const boundary = run.findLast((event) => event.type === EV.runFinished) ?? completed;
  // The brief may predate the run or have no run ID. Read only chat messages across runs.
  const messages = boundary ? store.read({ chatId, limit: -1, types: [EV.messageSent] }) : [];
  const brief = messages.findLast((event) => {
    if (!boundary || event.id >= boundary.id) return false;
    const data = event.data as { handoff?: boolean; plugin?: unknown; answers?: string };
    return !data.handoff && !data.plugin && !data.answers;
  });
  const reply = (completed?.data as { text: string } | undefined)?.text ?? "";
  return {
    reply,
    brief: (brief?.data as { text: string } | undefined)?.text ?? "",
    ...workerChecks(run, reply, messages.length === 1 && brief?.runId === runId ? completed : undefined),
  };
}

function workerChecks(run: IonEvent[], reply: string, final?: IonEvent) {
  const edits = run.filter((event) => event.type === EV.fileChanged);
  const changed = [...new Set(edits.map((e) => (e.data as { path: string }).path))];
  const { checks, tools } = recordedChecks(run);
  const edit = edits.at(-1);
  const checked =
    !!final &&
    !!edit &&
    supportedChange(reply, changed) &&
    verified(tools, reply, changed, { edit: edit.id, final: final.id });
  return { changed, checks, checked };
}

/** Verify reported file changes against the worker's own Git worktree. Only paths and counts are sent to the model. */
export async function workerDiffEvidence(
  d: { db: Db; configFile: string },
  projectId: string,
  chatId: string,
  changed: string[],
) {
  const worktree = chatsView.worktree(d.db, chatId);
  const project = loadUserConfig(d.configFile).config.projects.find(({ id }) => id === projectId);
  if (!project || !worktree || !existsSync(worktree))
    return { text: "No Git worktree is available.", agrees: false };
  const diff = await chatDiff(project.path, worktree).catch(() => null);
  if (!diff || !existsSync(worktree))
    return { text: "The worker worktree diff could not be read.", agrees: false };
  const files = diff.files.slice(0, 20).map(({ path, added, removed }) => `${path}: +${added}/-${removed}`);
  const omitted = (diff.omitted ?? 0) + diff.files.length - files.length;
  const text =
    [...files, ...(omitted ? [`${omitted} more files`] : [])].join("\n") ||
    "No changes in the worktree diff.";
  const agrees =
    !omitted &&
    changed.length === diff.files.length &&
    diff.files.every((f) => !f.truncated && !!f.patch && changed.includes(f.path));
  return { text, agrees };
}

type ChiefLine = { text: string; card?: IonCard; answers?: string };
type Report = Extract<IonCard, { kind: "projectReport" }>;

export function delegationFor(store: EventStore, chatId: string, ionId: string) {
  const lines = store.read({ chatId: "ion:" + ionId, types: [EV.ionSaid], limit: -1 });
  for (const { id, data } of lines.reverse()) {
    const { card, answers } = data as ChiefLine;
    if (card?.kind === "threads" && card.threads.some((thread) => thread.chatId === chatId))
      return { id, answers, ionId, single: card.threads.length === 1 };
  }
}

export function singleRequest(store: EventStore, delegation: ReturnType<typeof delegationFor>) {
  if (!delegation?.single || !delegation.answers) return false;
  const source = store.get(delegation.answers);
  if (source?.type !== EV.ionHeard || source.chatId !== "ion:" + delegation.ionId) return false;
  const request = (source.data as { text: string }).text;
  return (
    !!request && !/\b(?:review|audit|independent(?:ly)?|double[- ]check|second opinion)\b/i.test(request)
  );
}

/** Read the persisted reports for one chief delegation, even if they arrived in different sessions. */
export function chiefReviewEvidence(store: EventStore, answerId: string, shared: ReadonlySet<string>) {
  const answer = store.get(answerId);
  const delegation = answer?.data as ChiefLine | undefined;
  if (delegation?.card?.kind !== "threads") return null;
  const lines = store
    .read({ chatId: "ion:chief", types: [EV.ionSaid], limit: -1 })
    .map((event) => event.data as ChiefLine);
  if (lines.some(({ card }) => card?.kind === "chiefReview" && card.answerId === answerId)) return null;

  const reports = new Map<string, { card: Report; text: string }>();
  for (const { card, text } of lines) {
    if (card?.kind === "projectReport" && card.answerId === answerId)
      reports.set(card.chatId, { card, text });
  }
  const sources = delegation.card.threads.flatMap(({ chatId, projectId }) => {
    const report = reports.get(chatId);
    if (!shared.has(projectId) || report?.card.projectId !== projectId) return [];
    return [{ projectId, text: report.text }];
  });
  if (sources.length !== delegation.card.threads.length) return null;
  const request = delegation.answers ? store.get(delegation.answers) : null;
  return {
    request: (request?.data as { text?: string } | undefined)?.text ?? delegation.text,
    reports: sources,
  };
}

/** Only the original question in chief can receive an answer, and it can receive one once. */
export function pendingClarification(store: EventStore, id: string) {
  const event = store.get(id);
  if (event?.chatId !== "ion:chief" || event.type !== EV.ionSaid || event.origin !== "daemon")
    throw new UserError("This question is no longer available");
  const question = event.data as { card?: IonCard; text?: string };
  const card = question.card;
  if (card?.kind !== "verification" || card.clarification !== "question" || !question.text)
    throw new UserError("This question is no longer available");

  const limit = 512;
  let afterId = id;
  // ponytail: scan only replies after this question in bounded pages. Index request IDs if long histories make this slow.
  while (true) {
    const page = store.read({ chatId: "ion:chief", types: [EV.ionSaid], afterId, limit });
    const answered = page.some(({ data }) => {
      const reply = (data as { card?: IonCard }).card;
      return reply?.kind === "verification" && reply.clarification === "answer" && reply.requestId === id;
    });
    if (answered) throw new UserError("This question was already answered");
    if (page.length < limit) break;
    afterId = page.at(-1)!.id;
  }
  return { card, question: question.text };
}

/** A draft can finish without a visible reply, including when a briefing is discarded. */
export function completeBriefing(
  store: EventStore | null,
  draft: { text: string; turnId: string | undefined; unavailable: boolean },
) {
  if (draft.turnId && store)
    store.append({
      chatId: "ion:chief",
      runId: draft.turnId,
      origin: "daemon",
      type: EV.ionTurnEnded,
      data: {},
    });
  if (draft.unavailable) throw new Error("Chief did not receive a reply");
  return draft;
}

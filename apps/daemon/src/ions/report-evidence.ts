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

function recordedChecks(events: IonEvent[]): string {
  const starts = new Map<string, ToolStart>();
  const output = new Map<string, string>();
  const checks: string[] = [];
  for (const event of events) {
    if (event.type === EV.toolStarted) {
      const start = event.data as ToolStart;
      starts.set(start.toolId, start);
    }
    if (event.type === EV.toolOutput) {
      const part = event.data as ToolOutput;
      output.set(part.toolId, ((output.get(part.toolId) ?? "") + part.text).slice(-600));
    }
    if (event.type !== EV.toolFinished) continue;
    const finish = event.data as ToolEnd;
    const start = starts.get(finish.toolId);
    const check = recordedCheck(start, finish, output.get(finish.toolId));
    if (check) checks.push(check);
  }
  return checks.slice(-6).join("\n\n");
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
  return {
    reply: (completed?.data as { text: string } | undefined)?.text ?? "",
    brief: (brief?.data as { text: string } | undefined)?.text ?? "",
    changed: [
      ...new Set(
        run
          .filter((event) => event.type === EV.fileChanged)
          .map((event) => (event.data as { path: string }).path),
      ),
    ],
    checks: recordedChecks(run),
  };
}

/** Verify reported file changes against the worker's own Git worktree. Only paths and counts are sent to the model. */
export async function workerDiffEvidence(
  d: { db: Db; configFile: string },
  projectId: string,
  chatId: string,
) {
  const worktree = chatsView.worktree(d.db, chatId);
  const project = loadUserConfig(d.configFile).config.projects.find(({ id }) => id === projectId);
  if (!project || !worktree || !existsSync(worktree)) return "No Git worktree is available.";
  const diff = await chatDiff(project.path, worktree).catch(() => null);
  if (!diff || !existsSync(worktree)) return "The worker worktree diff could not be read.";
  const files = diff.files.slice(0, 20).map(({ path, added, removed }) => `${path}: +${added}/-${removed}`);
  const omitted = (diff.omitted ?? 0) + diff.files.length - files.length;
  return (
    [...files, ...(omitted ? [`${omitted} more files`] : [])].join("\n") || "No changes in the worktree diff."
  );
}

type ChiefLine = { text: string; card?: IonCard; answers?: string };
type Report = Extract<IonCard, { kind: "projectReport" }>;

export function chiefDelegation(store: EventStore, chatId: string) {
  return store.read({ chatId: "ion:chief", types: [EV.ionSaid], limit: -1 }).findLast((event) => {
    const { card } = event.data as ChiefLine;
    return card?.kind === "threads" && card.threads.some((thread) => thread.chatId === chatId);
  });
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

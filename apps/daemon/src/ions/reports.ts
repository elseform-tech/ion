import { DEFAULT_PROJECT } from "@ion/config";
import { EV, type IonCard, type ProjectInfo } from "@ion/schema";
import { UserError } from "../api/errors.js";
import { chatsView } from "../views/chats.js";
import { queueView } from "../views/queue.js";
import type { At, IonsDeps, Thread } from "./service.js";
import { goesOn } from "../runs/recover.js";
import {
  chiefDelegation,
  chiefReviewEvidence,
  completeBriefing,
  workerDiffEvidence,
  workerReportEvidence,
} from "./report-evidence.js";
import {
  briefingPrompt,
  capReport,
  chiefReviewPrompt,
  plainReport,
  reportReply,
  reportPrompt,
  reportTitle,
  scheduledReportPrompt,
  verificationPrompt,
} from "./report-text.js";

type ReportIO = {
  say: (ionId: string, text: string, card?: IonCard, at?: At) => string | null;
  heard: (ionId: string, text: string) => string;
  ended: (ionId: string) => void;
  stopped: () => boolean;
  chiefAnswering: () => Promise<void>;
  projects: () => ProjectInfo[];
};

export class IonReports {
  /** Threads ion chief started while ion runs (its card is said only when its turn ends, maybe after the thread). */
  private readonly fromChief = new Set<string>();
  /** Outcomes already reported ("<chat>:<run>"): each is reported once. */
  private readonly reported = new Set<string>();
  private readonly reviewing = new Map<string, "ready" | "reviewing">();
  private readonly waitingForReports = new Map<string, Thread[]>();

  constructor(
    private readonly d: Pick<IonsDeps, "db" | "store" | "configFile" | "turns">,
    private readonly io: ReportIO,
  ) {}

  wait(answerId: string, threads: Thread[]): void {
    this.waitingForReports.set(answerId, threads);
  }

  started(chatId: string): void {
    this.fromChief.add(chatId);
  }

  /** Report collection stays visible while workers or project verification are still running. */
  chiefReviewProgress() {
    if (!this.waitingForReports.size) return [];
    const progress: { answerId: string; phase: "waiting" | "ready" | "reviewing" }[] = [];
    const shared = this.sharedProjects();
    const available = new Set(
      chatsView
        .list(this.d.db)
        .filter((chat) => !chat.archived && !chat.notRemembered)
        .map((chat) => chat.chatId),
    );
    for (const [answerId, threads] of this.waitingForReports) {
      if (threads.some(({ chatId, projectId }) => !shared.has(projectId) || !available.has(chatId))) {
        this.waitingForReports.delete(answerId);
      } else {
        progress.push({ answerId, phase: this.reviewing.get(answerId) ?? "waiting" });
      }
    }
    return progress;
  }

  /** When one of an ion's threads ends, its ion tells you what came of it, in its own words. */
  watch(): void {
    this.d.store.onAppend((e) => {
      if (e.type !== EV.runFinished || !e.chatId) return;
      const chat = chatsView.list(this.d.db).find((c) => c.chatId === e.chatId);
      if (chat?.by !== "ion" || !chat.projectId || chat.notRemembered) return;
      const status = (e.data as { status: string }).status;
      // On its agent's limit (final review, 2026-11-23) or broken (Plan 26 Task 3g), it goes on: the run after reports.
      if (goesOn(this.d, { chatId: e.chatId, runId: e.runId ?? "", status })) return;
      // Once per outcome, and not while a follow-up waits for the chat (PR #36 final review, 2026-11-24: cost).
      const outcome = `${e.chatId}:${e.runId ?? ""}`;
      if (this.reported.has(outcome) || queueView.waiting(this.d.db, { chatId: e.chatId }).length) return;
      this.reported.add(outcome);
      // All listeners see the worker's terminal event before its ion starts reviewing.
      const projectId = chat.projectId;
      queueMicrotask(() => void this.report(projectId, chat, { status, runId: e.runId }).catch(() => {}));
    });
  }

  /** A thread no other agent could take on (Plan 26 Task 3g): its ion says how it ended. */
  reportEnd(chatId: string, status: string): void {
    const chat = chatsView.list(this.d.db).find((c) => c.chatId === chatId);
    if (!chat?.projectId || chat.notRemembered) return;
    const runId = this.d.store.read({ chatId, types: [EV.runFinished] }).at(-1)?.runId ?? null;
    const outcome = `${chatId}:${runId ?? ""}`;
    if (this.reported.has(outcome)) return;
    this.reported.add(outcome);
    void this.report(chat.projectId, chat, { status, runId }).catch(() => {});
  }

  /** A user-scheduled summary uses the same read-only turn as an ion's report on a finished chat. */
  async scheduledReport(ionId: string, topic: string): Promise<{ why?: string }> {
    const { text, turnId } = await this.draftReport(ionId, scheduledReportPrompt(topic));
    const why = text ? undefined : "Couldn't write the scheduled report";
    this.io.say(ionId, why ? `${why}: ${topic}` : capReport(text), undefined, { turnId, notice: !!why });
    this.io.ended(ionId);
    return why ? { why } : {};
  }

  async writeBriefing(facts: string): Promise<{ text: string; turnId?: string }> {
    try {
      const result = await this.draftReport("chief", briefingPrompt(facts));
      return completeBriefing(this.io.stopped() ? null : this.d.store, {
        ...result,
        text: capReport(result.text),
      });
    } finally {
      this.io.ended("chief");
    }
  }

  private async draftReport(ionId: string, prompt: string, onStart?: () => void) {
    const opts = { noThreads: true, ...(onStart ? { onStart } : {}) } as const;
    const r = await this.d.turns.turn(ionId, prompt, opts).catch(() => null);
    return {
      text: r?.reply.trim() && !r.ionLine ? reportReply(r).trim() : "",
      turnId: r?.turnId,
      unavailable: !r || r.ionLine === "no-agent" || r.ionLine === "late",
    };
  }

  /** A project ion reviews each terminal worker result in a read-only turn. */
  private async report(
    projectId: string,
    chat: { chatId: string; title: string },
    outcome: { status: string; runId: string | null },
  ) {
    const { status, runId } = outcome;
    const evidence = workerReportEvidence(this.d.store, chat.chatId, runId);
    const latestRun = () =>
      this.d.store.read({ chatId: chat.chatId, types: [EV.runQueued, EV.runStarted, EV.runFinished] }).at(-1)
        ?.runId;
    const snapshot = latestRun() === runId ? await workerDiffEvidence(this.d, projectId, chat.chatId) : "";
    const diff = latestRun() === runId ? snapshot : "A newer run may have changed the worktree.";
    if (chatsView.list(this.d.db).some((item) => item.chatId === chat.chatId && item.notRemembered)) return;
    const { text, turnId } = await this.draftReport(
      projectId,
      reportPrompt(chat, { status, ...evidence, diff }),
    );
    const workerReply = plainReport(reportTitle(chat.title), status, evidence.reply);
    const result = text || `Project review unavailable. Unverified worker result: ${workerReply}`;
    const card = { kind: "projectReport", projectId, chatId: chat.chatId } as const;
    this.io.say(projectId, result, card, { turnId });
    this.io.ended(projectId);
    await this.reportToChief(card, result);
  }

  /** Chief relays a user's question to the owning ion, whose review tools can see only that project. */
  async verify({
    projectId,
    upstreamId,
    question,
  }: {
    projectId: string;
    upstreamId: string;
    question: string;
  }) {
    const canShare = () => this.sharedProjects().has(projectId) && this.sharedProjects().has(upstreamId);
    if (projectId === upstreamId || [projectId, upstreamId].includes(DEFAULT_PROJECT) || !canShare())
      throw new UserError("Choose two projects shared with ion chief");
    question = question.trim();
    if (!question || question.length > 4000)
      throw new UserError("Enter a verification question up to 4,000 characters");
    const name = (id: string) => this.io.projects().find((project) => project.id === id)?.name ?? id;
    const message = `Verify with ${name(upstreamId)} for ${name(projectId)}.\n\n${question}`;
    const source = this.io.heard(projectId, message);
    const chief = this.io.heard("chief", message);
    const upstream = this.io.heard(
      upstreamId,
      `Verification requested through ion chief for ${name(projectId)}.\n\n${question}`,
    );
    const { text, turnId } = await this.draftReport(upstreamId, verificationPrompt(question));
    const reply = text || "Verification was unavailable. The answer remains unverified.";
    this.io.say(upstreamId, reply, undefined, { turnId, answers: upstream });
    this.io.ended(upstreamId);
    const card = { kind: "verification", projectId, upstreamId } as const;
    const forwarded = canShare()
      ? reply
      : "The projects are no longer shared with ion chief. Verification was stopped.";
    this.io.say("chief", forwarded, card, { turnId: undefined, answers: chief });
    if (canShare()) this.io.say(projectId, forwarded, card, { turnId: undefined, answers: source });
  }

  private sharedProjects(): Set<string> {
    return new Set(
      this.io
        .projects()
        .filter((project) => project.shareWithIon !== false)
        .map((project) => project.id),
    );
  }

  private async reportToChief(card: Extract<IonCard, { kind: "projectReport" }>, text: string) {
    const delegation = () => chiefDelegation(this.d.store, card.chatId)?.id;
    let answerId = delegation();
    if (!answerId) {
      // A quick worker can finish while its delegation is still being written.
      await this.io.chiefAnswering();
      answerId = delegation();
    }
    if (this.io.stopped() || !this.sharedProjects().has(card.projectId)) return;
    if (chatsView.list(this.d.db).some((chat) => chat.chatId === card.chatId && chat.notRemembered)) return;
    if (!answerId && !this.fromChief.has(card.chatId)) return;
    this.io.say("chief", text, answerId ? { ...card, answerId } : card);
    if (answerId) await this.reviewForChief(answerId);
  }

  private async reviewForChief(answerId: string): Promise<void> {
    if (this.reviewing.has(answerId)) return;
    const evidence = chiefReviewEvidence(this.d.store, answerId, this.sharedProjects());
    if (!evidence) return;
    this.reviewing.set(answerId, "ready");
    try {
      const { text, turnId } = await this.draftReport("chief", chiefReviewPrompt(evidence), () => {
        this.reviewing.set(answerId, "reviewing");
        this.d.store.append({
          chatId: "ion:chief",
          runId: null,
          type: EV.ionReviewStarted,
          origin: "daemon",
          data: { answerId },
        });
      });
      if (!chiefReviewEvidence(this.d.store, answerId, this.sharedProjects())) return;
      this.io.say(
        "chief",
        text || "I couldn't review these project reports together.",
        { kind: "chiefReview", answerId },
        {
          turnId,
        },
      );
    } finally {
      this.reviewing.delete(answerId);
      this.waitingForReports.delete(answerId);
      this.io.ended("chief");
    }
  }
}

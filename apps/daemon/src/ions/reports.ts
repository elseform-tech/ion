import { NO_AGENT } from "./fallback.js";
import { createHash } from "node:crypto";

import type { VerifyRequest } from "../mcp/ion-verification.js";
import type { TurnOpts } from "./turn.js";
import { EV, type IonCard, type ProjectInfo } from "@ion/schema";
import { UserError } from "../api/errors.js";
import { chatsView } from "../views/chats.js";
import { queueView } from "../views/queue.js";
import type { At, IonsDeps, Thread } from "./service.js";
import { goesOn } from "../runs/recover.js";
import {
  delegationFor,
  singleRequest,
  chiefReviewEvidence,
  completeBriefing,
  pendingClarification,
  workerDiffEvidence,
  workerReportEvidence,
} from "./report-evidence.js";
import {
  briefingPrompt,
  capReport,
  chiefReviewPrompt,
  clarificationPrompt,
  clarifiedReportPrompt,
  plainReport,
  reportReply,
  reportPrompt,
  reportTitle,
  scheduledReportPrompt,
  verificationPrompt,
} from "./report-text.js";

const pathHash = (path: string) => createHash("sha256").update(path).digest("hex");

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
  private readonly verificationTargets = new Map<string, string>();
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
    const runId =
      this.d.store.read({ chatId, types: [EV.runFinished], newest: true, limit: 1 }).at(-1)?.runId ?? null;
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

  private async draftReport(
    ionId: string,
    prompt: string,
    opts: Pick<TurnOpts, "onStart" | "verification"> = {},
  ) {
    const r = await this.d.turns.turn(ionId, prompt, { noThreads: true, ...opts }).catch(() => null);
    return {
      text: r?.reply.trim() && !r.ionLine ? reportReply(r).trim() : "",
      turnId: r?.turnId,
      unavailable: !r || r.ionLine === "no-agent" || r.ionLine === "late",
    };
  }

  /** Relay a single supported worker result. Keep project review for missing or conflicting evidence. */
  private async report(
    projectId: string,
    chat: { chatId: string; title: string },
    outcome: { status: string; runId: string | null },
  ) {
    const { status, runId } = outcome;
    const evidence = workerReportEvidence(this.d.store, chat.chatId, runId);
    const types = [EV.runQueued, EV.runStarted, EV.runFinished];
    const latestRun = () =>
      this.d.store.read({ chatId: chat.chatId, types, newest: true, limit: 1 })[0]?.runId;
    const snapshot = await workerDiffEvidence(this.d, projectId, chat.chatId, evidence.changed);
    let chief = delegationFor(this.d.store, chat.chatId, "chief");
    if (this.fromChief.has(chat.chatId) && !chief) {
      // A quick worker can finish while its delegation is still being written.
      await this.io.chiefAnswering();
      if (this.io.stopped()) return;
      chief = delegationFor(this.d.store, chat.chatId, "chief");
    }
    if (
      this.io.stopped() ||
      chatsView.list(this.d.db).some((item) => item.chatId === chat.chatId && item.notRemembered)
    )
      return;
    const current = latestRun() === runId;
    const diff = current ? snapshot.text : "A newer run may have changed the worktree.";
    const direct =
      status === "done" &&
      current &&
      snapshot.agrees &&
      evidence.checked &&
      singleRequest(this.d.store, chief ?? delegationFor(this.d.store, chat.chatId, projectId));
    const { text, turnId } = direct
      ? { text: evidence.reply, turnId: undefined }
      : await this.draftReport(projectId, reportPrompt(chat, { status, ...evidence, diff }), {
          verification: true,
        });
    const workerReply = plainReport(reportTitle(chat.title), status, evidence.reply);
    const result = text || `Project review unavailable. Unverified worker result: ${workerReply}`;
    const card = { kind: "projectReport", projectId, chatId: chat.chatId } as const;
    this.io.say(projectId, result, card, { turnId, notice: !text });
    this.io.ended(projectId);
    await this.reportToChief(card, result, chief, !text);
  }

  /** Send a check to its owning project through chief and return the evidence to the caller. */
  async verify(request: VerifyRequest, initiated = false): Promise<string> {
    const { projectId, upstreamId } = request;
    const question = request.question.trim();
    const toChief = initiated && upstreamId === "chief";
    const participants = this.io.projects().filter((project) => [projectId, upstreamId].includes(project.id));
    const source = participants.find((project) => project.id === projectId);
    const canShare = () => this.projectsStillShared(participants);
    if (this.io.stopped() || !source || participants.length !== (toChief ? 1 : 2) || !canShare())
      throw new UserError("Choose two projects shared with ion chief");
    if (!question || question.length > 4000)
      throw new UserError("Enter a verification question up to 4,000 characters");
    if (!initiated) return this.relay({ projectId, upstreamId, question }, false, canShare);

    // Every ion processes one turn at a time. Never queue a check behind a turn waiting on this one.
    if (this.verificationTargets.has(projectId))
      throw new UserError("This project is already waiting for verification");
    for (let peer: string | undefined = upstreamId; peer; peer = this.verificationTargets.get(peer)) {
      if (peer === projectId) throw new UserError("That project is already waiting for this verification");
    }
    this.verificationTargets.set(projectId, upstreamId);
    try {
      const current = { projectId, upstreamId, question };
      return toChief
        ? await this.clarify(current, source.path, canShare)
        : await this.relay(current, true, canShare);
    } finally {
      this.verificationTargets.delete(projectId);
    }
  }

  private async clarify(
    request: VerifyRequest,
    sourcePath: string,
    canShare: () => boolean,
  ): Promise<string> {
    const { projectId, upstreamId, question } = request;
    const ids = this.recordVerificationRequest(request, true);
    const card = { kind: "verification", projectId, upstreamId } as const;
    const stopped = "The project changed. Clarification was stopped.";
    const { text, turnId } = await this.draftReport("chief", clarificationPrompt(projectId, question), {
      onStart: () => {
        if (!canShare()) throw new UserError(stopped);
      },
    });
    try {
      if (!canShare()) {
        this.io.say("chief", stopped, undefined, { turnId, answers: ids.chief, notice: true });
        return stopped;
      }
      const split = text.search(/[:\n]/);
      const disposition = split < 0 ? "" : text.slice(0, split).trim().toUpperCase();
      const reply = split < 0 ? "" : text.slice(split + 1).trim();
      if (disposition === "ANSWER" && reply) {
        this.io.say("chief", reply, card, { turnId, answers: ids.chief });
        this.io.say(projectId, reply, card, { turnId: undefined, answers: ids.source });
        return reply;
      }
      const prompt = disposition === "ASK_USER" && reply ? reply : question;
      this.io.say(
        "chief",
        prompt,
        { ...card, clarification: "question", projectPathHash: pathHash(sourcePath) },
        { turnId, answers: ids.chief },
      );
      return "Ion chief is waiting for the user. Do not repeat the question or start work.";
    } finally {
      this.io.ended("chief");
    }
  }

  async answerClarification(id: string, text: string): Promise<void> {
    const answer = text.trim();
    if (this.io.stopped() || !answer || answer.length > 4000)
      throw new UserError("Enter an answer up to 4,000 characters");
    const { card, question } = pendingClarification(this.d.store, id);
    const source = this.io.projects().find((project) => project.id === card.projectId);
    if (!source || source.shareWithIon === false || card.projectPathHash !== pathHash(source.path))
      throw new UserError("This project changed. Ask for clarification again.");
    const heard = this.io.heard("chief", answer);
    const answered = {
      kind: "verification",
      projectId: source.id,
      upstreamId: "chief",
      clarification: "answer",
      requestId: id,
    } as const;
    this.io.say("chief", "", answered, {
      turnId: undefined,
      answers: heard,
    });
    this.io.say(card.projectId, answer, answered);
    await this.followClarification(source, question, answer);
  }

  private async followClarification(project: ProjectInfo, question: string, answer: string) {
    const { id } = project;
    const { text, turnId } = await this.draftReport(id, clarifiedReportPrompt(question, answer), {
      onStart: () => {
        if (!this.projectsStillShared([project])) throw new UserError("This project changed");
      },
    });
    const reply = this.projectsStillShared([project]) ? text : "";
    this.io.say(id, reply || NO_AGENT, undefined, { turnId, notice: !reply });
    this.io.ended(id);
  }

  private async relay(request: VerifyRequest, initiated: boolean, canShare: () => boolean): Promise<string> {
    const { projectId, upstreamId, question } = request;
    const ids = this.recordVerificationRequest(request, initiated);
    const stopped = "A project changed. Verification was stopped.";
    const { text, turnId } = await this.draftReport(upstreamId, verificationPrompt(question), {
      onStart: () => {
        if (!canShare()) throw new UserError(stopped);
      },
    });
    const shared = canShare();
    const reply = shared ? text || NO_AGENT : stopped;
    const notice = !shared || !text;
    this.io.say(upstreamId, reply, undefined, { turnId, answers: ids.upstream, notice });
    this.io.ended(upstreamId);
    const card = { kind: "verification", projectId, upstreamId } as const;
    this.io.say("chief", reply, card, { turnId: undefined, answers: ids.chief, notice });
    if (shared) this.io.say(projectId, reply, card, { turnId: undefined, answers: ids.source, notice });
    return reply;
  }

  private recordVerificationRequest({ projectId, upstreamId, question }: VerifyRequest, initiated: boolean) {
    if (initiated) {
      const card = { kind: "verification", projectId, upstreamId, request: true } as const;
      const ask = (id: string) => this.io.say(id, question, card) ?? undefined;
      const chief = ask("chief");
      return { source: ask(projectId), chief, upstream: upstreamId === "chief" ? chief : ask(upstreamId) };
    }
    const name = (id: string) => this.io.projects().find((project) => project.id === id)?.name ?? id;
    const message = `Verify with ${name(upstreamId)} for ${name(projectId)}.\n\n${question}`;
    return {
      source: this.io.heard(projectId, message),
      chief: this.io.heard("chief", message),
      upstream: this.io.heard(
        upstreamId,
        `Verification requested through ion chief for ${name(projectId)}.\n\n${question}`,
      ),
    };
  }

  private projectsStillShared(projects: readonly ProjectInfo[]): boolean {
    const current = this.io.projects();
    return projects.every((project) =>
      current.some((now) => now.id === project.id && now.path === project.path && now.shareWithIon !== false),
    );
  }

  private sharedProjects(): Set<string> {
    return new Set(
      this.io
        .projects()
        .filter((project) => project.shareWithIon !== false)
        .map((project) => project.id),
    );
  }

  private async reportToChief(
    card: Extract<IonCard, { kind: "projectReport" }>,
    text: string,
    chief: ReturnType<typeof delegationFor>,
    notice: boolean,
  ) {
    const answerId = chief?.id;
    if (!answerId && !this.fromChief.has(card.chatId)) return;
    if (this.io.stopped() || !this.sharedProjects().has(card.projectId)) return;
    if (chatsView.list(this.d.db).some((chat) => chat.chatId === card.chatId && chat.notRemembered)) return;
    if (chief?.single) this.waitingForReports.delete(chief.id);
    this.io.say("chief", text, answerId ? { ...card, answerId } : card, { turnId: undefined, notice });
    if (chief && !chief.single) await this.reviewForChief(chief.id);
  }

  private async reviewForChief(answerId: string): Promise<void> {
    if (this.reviewing.has(answerId)) return;
    const evidence = chiefReviewEvidence(this.d.store, answerId, this.sharedProjects());
    if (!evidence) return;
    this.reviewing.set(answerId, "ready");
    try {
      const { text, turnId } = await this.draftReport("chief", chiefReviewPrompt(evidence), {
        onStart: () => {
          this.reviewing.set(answerId, "reviewing");
          this.d.store.append({
            chatId: "ion:chief",
            runId: null,
            type: EV.ionReviewStarted,
            origin: "daemon",
            data: { answerId },
          });
        },
      });
      if (!chiefReviewEvidence(this.d.store, answerId, this.sharedProjects())) return;
      this.io.say(
        "chief",
        text || NO_AGENT,
        { kind: "chiefReview", answerId },
        {
          turnId,
          notice: !text,
        },
      );
    } finally {
      this.reviewing.delete(answerId);
      this.waitingForReports.delete(answerId);
      this.io.ended("chief");
    }
  }
}

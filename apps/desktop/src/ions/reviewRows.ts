import type { IonCard, IonInfo } from "@ion/schema";
import type { IonItem } from "./ionTimeline.js";

type Delegation = { received: Set<string>; last: number; finished: boolean };

function recordReport(
  delegations: Map<string, Delegation>,
  card: Extract<IonCard, { kind: "projectReport" | "chiefReview" }>,
  index: number,
) {
  const delegation = card.answerId ? delegations.get(card.answerId) : undefined;
  if (!delegation) return;
  if (card.kind === "chiefReview") {
    delegation.finished = true;
  } else {
    delegation.received.add(card.chatId);
    delegation.last = index;
  }
}

function visibleReports(lines: IonItem[]) {
  const delegations = new Map<string, Delegation>();
  for (const [index, line] of lines.entries()) {
    if (line.kind !== "ion") continue;
    const card = line.card;
    if (!card) continue;
    if (card.kind === "threads")
      delegations.set(line.id, { received: new Set(), last: index, finished: false });
    if (card.kind === "projectReport" || card.kind === "chiefReview") recordReport(delegations, card, index);
  }
  return delegations;
}

function statusLabel(received: number, total: number, reviewing: boolean) {
  if (reviewing) return "Reviewing project reports";
  const count = `${received} of ${total} reports received`;
  return received === total ? count : `Waiting for project reports · ${count}`;
}

/** Keep progress beside its own reports and count only reports already visible in the conversation. */
export function reviewRows(lines: IonItem[], progress: IonInfo["reviewProgress"]) {
  const rows = new Map<number, { label: string; moving: boolean }>();
  const reports = visibleReports(lines);
  const active = new Map(progress?.map(({ answerId, phase }) => [answerId, phase]));
  for (const [answerId, phase] of active) {
    const report = reports.get(answerId);
    if (!report || report.finished) continue;
    const answer = lines.find((line) => line.kind === "ion" && line.id === answerId);
    if (answer?.kind !== "ion" || answer.card?.kind !== "threads") continue;
    const total = answer.card.threads.length;
    const count = report.received.size;
    const moving = phase === "reviewing" && count === total;
    rows.set(report.last, { label: statusLabel(count, total, moving), moving });
  }
  return { rows, reports, active };
}

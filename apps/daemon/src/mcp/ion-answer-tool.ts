import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { UserError } from "../api/errors.js";
import { matchingQuestions } from "../ions/answer.js";
import type { Db } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { needsView } from "../views/needs.js";
import type { IonScope } from "./grants.js";
import { guard, ok } from "./result.js";

/** Shows a waiting question's own card in an ion's thread. */
export type ShowQuestion = (ionId: string, needId: string, turnId: string) => void;

const WORK_OVERVIEW =
  /^what(?:['’]s| is| work is| (?:tasks|chats) are) (?:still )?(?:open|stuck|blocked)(?: (?:here|now|right now))?(?:,? and why)?[?!.]*$/i;

const words = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function namedChats(db: Db, projects: Set<string>, request: string): string[] {
  const phrase = ` ${words(request)} `;
  const markers = [...phrase.matchAll(/\bchat\b/g)];
  if (!markers.length) return [];
  const chats = chatsView
    .list(db)
    .filter((chat) => !chat.notRemembered && projects.has(chat.projectId ?? ""))
    .map((chat) => ({ id: chat.chatId, title: words(chat.title) }))
    .sort((a, b) => b.title.length - a.title.length);
  const named = new Set<string>();
  for (const { index } of markers) {
    const left = phrase.slice(0, index);
    const right = phrase.slice(index + "chat".length);
    const matches = chats.filter(
      ({ title }) => title && (left.endsWith(` ${title} `) || right.startsWith(` ${title} `)),
    );
    for (const match of matches.filter((chat) => chat.title.length === matches[0]?.title.length))
      named.add(match.id);
  }
  return [...named];
}

function questionToShow(
  open: ReturnType<typeof needsView.open>,
  request: string,
  needId: string,
  chats: string[],
): string {
  const ambiguous = "Use the question the user named, or ask which one they mean.";
  if (chats.length > 1) throw new UserError(ambiguous);
  const candidates = chats.length ? open.filter((n) => n.chatId === chats[0]) : open;
  const matching = matchingQuestions(candidates, request);
  if (matching.length === 1) return matching[0]!.needId;
  const eligible = matching.length ? matching : candidates;
  if (eligible.length === 1) return eligible[0]!.needId;
  if (!eligible.some((n) => n.needId === needId)) throw new UserError(ambiguous);
  return needId;
}

/**
 * show_question (Plan 26 eval finding, 2026-11-30: told "Yes, allow the npm publish", ion chief started a new chat to
 * publish instead of the approval waiting in payments-api). An ion shows you the question's own card (its choices, its
 * id) in its thread; only your click answers it, where it waits. The ion never answers it (commit review, 2026-11-30:
 * "don't allow that" read as an answer would have approved). Only in a project it may see; never in a report.
 */
export function registerQuestionTool(
  server: McpServer,
  o: { scope: IonScope; db: Db; projects: () => string[]; show?: ShowQuestion },
): void {
  server.registerTool(
    "show_question",
    {
      description:
        "Show the card for a waiting question or approval the user asks to see or answer, by needId from open_needs. Their click answers it. For status or blocker overviews, summarize instead.",
      inputSchema: { needId: z.string().min(1).max(100) },
    },
    guard(({ needId }: { needId: string }) => {
      if (o.scope.report) throw new UserError("Not in a report");
      if (!o.show) throw new UserError("Not available here");
      const projects = new Set(o.projects());
      const open = needsView.open(o.db).filter((n) => projects.has(n.projectId ?? ""));
      if (!open.some((n) => n.needId === needId)) throw new UserError("Not allowed");
      const request = o.scope.request ?? "";
      if (WORK_OVERVIEW.test(request.trim()))
        throw new UserError(
          "Give the full overview in your reply. Include the pending question alongside the other work.",
        );
      const selected = questionToShow(open, request, needId, namedChats(o.db, projects, request));
      o.show(o.scope.ionId, selected, o.scope.turnId);
      return ok("Shown: the user's click answers it.");
    }),
  );
}

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { UserError } from "../api/errors.js";
import { matchingQuestions } from "../ions/answer.js";
import type { Db } from "../store/index.js";
import { needsView } from "../views/needs.js";
import type { IonScope } from "./grants.js";
import { guard, ok } from "./result.js";

/** Shows a waiting question's own card in an ion's thread. */
export type ShowQuestion = (ionId: string, needId: string) => void;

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
        "When the user asks about or answers a question or approval waiting on them (open_needs), show its card in your thread by its needId: their click answers it where it waits. You never answer it yourself.",
      inputSchema: { needId: z.string().min(1).max(100) },
    },
    guard(({ needId }: { needId: string }) => {
      if (o.scope.report) throw new UserError("Not in a report");
      if (!o.show) throw new UserError("Not available here");
      const projects = new Set(o.projects());
      const open = needsView.open(o.db).filter((n) => projects.has(n.projectId ?? ""));
      if (!open.some((n) => n.needId === needId)) throw new UserError("Not allowed");
      const matching = matchingQuestions(open, o.scope.request ?? "");
      if (matching.length > 1 && !matching.some((n) => n.needId === needId))
        throw new UserError("Use the question the user named, or ask which one they mean.");
      o.show(o.scope.ionId, matching.length === 1 ? matching[0]!.needId : needId);
      return ok("Shown: the user's click answers it.");
    }),
  );
}

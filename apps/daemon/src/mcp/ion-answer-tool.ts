import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { UserError } from "../api/errors.js";
import type { Db } from "../store/index.js";
import { needsView } from "../views/needs.js";
import type { IonScope } from "./grants.js";
import { guard, ok } from "./result.js";

/** Answers a waiting question for an ion's turn: its line, or a refusal (UserError). */
export type AnswerQuestion = (a: { needId: string; choice?: string }, turnId: string) => Promise<string>;

/**
 * answer_question (Plan 26 eval finding, 2026-11-30: told "Yes, allow the npm publish", ion chief started a new chat
 * to publish instead of settling the approval waiting in payments-api). An ion settles a question or approval waiting
 * on you, where it waits, with your choice or your own words, only in a project it may see; never in a report.
 */
export function registerAnswerTool(
  server: McpServer,
  o: { scope: IonScope; db: Db; need: (projectId: string) => unknown; answer?: AnswerQuestion },
): void {
  server.registerTool(
    "answer_question",
    {
      description:
        "When the user gives their answer to a question or approval waiting on them (open_needs), settle it where it waits: its needId and the choice they named; with no choice, their own words are the answer.",
      inputSchema: { needId: z.string().min(1).max(100), choice: z.string().min(1).max(200).optional() },
    },
    guard(async (a: { needId: string; choice?: string }) => {
      if (o.scope.report) throw new UserError("Not in a report");
      if (!o.answer) throw new UserError("Not available here");
      const n = needsView.open(o.db).find((x) => x.needId === a.needId);
      o.need(n?.projectId ?? "");
      return ok(await o.answer(a, o.scope.turnId));
    }),
  );
}

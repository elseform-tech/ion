import { needsView } from "../views/needs.js";
import { UserError } from "./errors.js";
import type { Handlers } from "./commands.js";

/** Previews never grant authority. Only the desktop can retrieve live decisions for review. */
export const questionHandlers: Pick<Handlers, "needs.list" | "needs.question" | "confirmations.list"> = {
  "needs.list": (a, ctx) => needsView.open(ctx.db, a.chatId),
  "needs.question": (a, ctx) => {
    if (ctx.caller) throw new UserError("A chat's agent can't do that");
    const id = needsView.questionId(ctx.db, String(a.needId ?? ""));
    const event = id && ctx.store.get(id);
    if (!event) throw new UserError("Question unavailable");
    return event;
  },
  "confirmations.list": (_a, ctx) => {
    if (ctx.caller) throw new UserError("A chat's agent can't do that");
    return ctx.ions.confirms.list();
  },
};

import type { Handlers } from "./commands.js";
import { UserError } from "./errors.js";

export const ionHandlers: Pick<Handlers, "ion.message" | "ion.verify"> = {
  "ion.message": async (a, ctx) => {
    if (ctx.caller) throw new UserError("Open the ion to send a message");
    const text = String(a.text ?? "").trim();
    if (!text) throw new UserError("Say something");
    const ionId = String(a.ionId ?? "");
    if (typeof a.clarificationId === "string") {
      if (ionId !== "chief") throw new UserError("Answer in ion chief");
      await ctx.ions.answerClarification(a.clarificationId, text);
      return { ok: true as const };
    }
    // You sent a message: what you queued for the ion (held after a stop) goes on after it.
    ctx.queue.goOn({ ionId });
    await ctx.ions.message(ionId, text, {
      ...(a.skills ? { skills: a.skills } : {}),
      ...(a.mentions ? { mentions: a.mentions } : {}),
      ...(typeof a.routineProject === "string" ? { routineProject: a.routineProject } : {}),
    });
    return { ok: true as const };
  },
  "ion.verify": async (a, ctx) => {
    if (ctx.caller) throw new UserError("Open the project ion to ask for verification");
    await ctx.ions.verify({
      projectId: String(a.projectId ?? ""),
      upstreamId: String(a.upstreamId ?? ""),
      question: String(a.question ?? ""),
    });
    return { ok: true as const };
  },
};

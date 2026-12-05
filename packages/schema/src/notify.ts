import { z } from "zod";
import type { NotifyLevel } from "./api.js";

/** Notifications as they start (your config's defaults; the app shows Notifications once you change them). */
export const NOTIFY_DEFAULTS = {
  briefing: { on: false, at: "08:30" },
  quiet: { on: true, from: "22:00", to: "08:00" },
  level: "needs" as NotifyLevel,
} as const;

/** How loud a notification is: Urgent and Needs you as they come, Updates by the project's level, Summary after quiet hours. */
export const NOTIFY_KINDS = ["urgent", "needs", "update", "summary"] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

export const notifyEventSchemas = {
  /**
   * A system notification (on the "notify" stream): the project's name (or "ion"), what it's about in a line, and
   * the chat it opens. Held through quiet hours; then one "summary" for what was held.
   */
  notify: z.object({
    title: z.string().min(1).max(200),
    body: z.string().min(1).max(400),
    chatId: z.string().min(1).optional(),
    kind: z.enum(NOTIFY_KINDS),
  }),
  /** ion chief's daily briefing went out for this local day (YYYY-MM-DD): never twice, also across a restart. */
  "briefing.posted": z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
  /** A to-do's one reminder on its due morning (in ion chief's briefing or its own line): never twice. */
  "todo.reminded": z.strictObject({
    path: z.string().min(1).max(200),
    due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
};

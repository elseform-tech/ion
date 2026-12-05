import { z } from "zod";

export const routineEventSchemas = {
  /**
   * A routine's time or event came, or you ran it now. Records the chat it started, why it couldn't start,
   * or that you skipped a time slot. If several slots were missed, the latest slot runs once.
   */
  "routine.ran": z.object({
    does: z.enum(["remind", "report"]).optional(),
    projectId: z.string(),
    routineId: z.string(),
    name: z.string(),
    due: z.iso.datetime().nullable(),
    by: z.enum(["schedule", "you"]),
    chatId: z.string().optional(),
    why: z.string().optional(),
    skipped: z.literal(true).optional(),
    sourceEventId: z.string().optional(),
  }),
  /** The latest event seen by an event-triggered routine, and when it last claimed work. */
  "routine.cursor": z.object({
    projectId: z.string(),
    routineId: z.string(),
    when: z.string(),
    afterId: z.string().nullable(),
    attemptedAt: z.iso.datetime().nullable(),
  }),
  "routine.undoRequested": z.object({
    undoId: z.uuid(),
    does: z.enum(["remind", "work"]),
    owner: z.string().min(1),
    routineId: z.string().min(1),
  }),
  "routine.undone": z.object({ undoId: z.uuid(), changed: z.literal(true).optional() }),
};

import { z } from "zod";

/** Hooks' events: your hooks' runs, and what a plugin's hook noted in a chat. */
export const hookEventSchemas = {
  /**
   * One of your hooks ran (on the "hooks" stream): exit code (null: stopped, at its time limit or because it
   * couldn't start), how long, and the end of its output (keys masked).
   */
  "hook.ran": z.strictObject({
    hookId: z.string().min(1).max(64),
    ok: z.boolean(),
    code: z.number().int().nullable(),
    ms: z.number().int().min(0),
    tail: z.string().max(2000),
  }),
  /**
   * A plugin's hook on a chat's message, session start or turn end said something, or didn't finish (cut, failed): one
   * line in the chat (Plan 24).
   */
  "hook.noted": z.strictObject({ text: z.string().min(1).max(1000) }),
};

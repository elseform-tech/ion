import { z } from "zod";

export const SUBAGENT_TASK_MAX = 20_000;
export const SUBAGENT_FINDINGS_MAX = 20_000;
export const SUBAGENT_REASON_MAX = 2_000;
export const SUBAGENT_TRANSCRIPT_MAX = 100;

const id = z.string().min(1);
const toolId = z.string().min(1).max(512);
const summary = z.string().min(1).max(512);

export const subagentUpdate = z.discriminatedUnion("phase", [
  z.strictObject({
    id,
    phase: z.literal("started"),
    name: z.string().min(1),
    task: z.string().min(1).max(SUBAGENT_TASK_MAX),
    harness: z.string().min(1),
    requestedModel: z.string().min(1).max(200).optional(),
    toolId: toolId.optional(),
  }),
  z.strictObject({ id, phase: z.literal("model"), model: z.string().min(1) }),
  z.strictObject({
    id,
    phase: z.literal("tool"),
    name: z.string().min(1).max(120),
    toolId: toolId.optional(),
    toolKind: z.string().min(1).max(20).optional(),
    summary: summary.optional(),
  }),
  z.strictObject({
    id,
    phase: z.literal("toolFinished"),
    toolId,
    ok: z.boolean(),
    summary: summary.optional(),
  }),
  z.strictObject({ id, phase: z.literal("reply"), text: z.string().min(1).max(SUBAGENT_FINDINGS_MAX) }),
  z.strictObject({ id, phase: z.literal("transcriptCapped") }),
  z.strictObject({ id, phase: z.literal("activity"), activity: z.enum(["thinking", "working", "replying"]) }),
  z.strictObject({
    id,
    phase: z.literal("finished"),
    status: z.enum(["done", "failed", "interrupted", "unknown"]),
    findings: z.string().max(SUBAGENT_FINDINGS_MAX).optional(),
    reason: z.string().max(SUBAGENT_REASON_MAX).optional(),
    responseId: z
      .string()
      .regex(/^[0-9a-f]{16}$/)
      .optional(),
  }),
]);

export type SubagentUpdate = z.infer<typeof subagentUpdate>;

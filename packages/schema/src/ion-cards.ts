import { z } from "zod";

/** What you picked with "/" (skills and commands) and "@" (servers), by name: shown as chips. */
export const PICKED = { skills: z.array(z.string()).optional(), mentions: z.array(z.string()).optional() };

/** The same schedule check as `parseWhen` (a routine's `when`). */
const WHEN_TEXT =
  /^(?:(?:daily|weekdays|sun|mon|tue|wed|thu|fri|sat) (?:[01]\d|2[0-3]):[0-5]\d|every (?:[1-9]|1\d|2[0-3])h)$/;

/**
 * What an ion's message can carry: threads it started, a suggestion, or a decision that keeps failing. ion chief's
 * own suggestions (Plan 11): a routine for something you keep asking for, or a chat of yours that stalled; and an
 * ion's "Mark done?" for a to-do a chat's finished work matches (Plan 19).
 */
const IonCardSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("threads"),
    threads: z.array(z.object({ chatId: z.string(), projectId: z.string() })),
  }),
  z.object({
    kind: z.literal("projectReport"),
    projectId: z.string(),
    chatId: z.string(),
    /** The delegation in chief's chat, when this report belongs to one. */
    answerId: z.string().optional(),
  }),
  z.object({
    kind: z.literal("verification"),
    projectId: z.string(),
    upstreamId: z.string(),
    request: z.literal(true).optional(),
    clarification: z.enum(["question", "answer"]).optional(),
    /** Binds a clarification question to its original project without storing its path in the card. */
    projectPathHash: z.string().length(64).optional(),
    requestId: z.string().optional(),
  }),
  z.object({
    kind: z.literal("chiefReview"),
    answerId: z.string(),
  }),
  z.object({
    kind: z.literal("suggest"),
    suggestionId: z.string(),
    question: z.string(),
    choice: z.string(),
  }),
  z.object({
    kind: z.literal("flag"),
    decisionId: z.string(),
    question: z.string(),
    choice: z.string(),
    failed: z.number().int().min(1),
  }),
  z.object({
    kind: z.literal("routine"),
    suggestionId: z.string(),
    projectId: z.string(),
    /** What makes it the same thing (your words, normalised): never suggested twice. */
    key: z.string().min(1),
    name: z.string().min(1),
    text: z.string().min(1),
    when: z.string().regex(WHEN_TEXT),
    /** When you asked (ISO), newest first, one per day. */
    dates: z.array(z.iso.datetime()).min(1),
  }),
  z.object({
    kind: z.literal("routineSaved"),
    undoId: z.uuid(),
    title: z.string().min(1),
    when: z.string().min(1),
  }),
  z.object({
    kind: z.literal("stalled"),
    suggestionId: z.string(),
    chatId: z.string(),
    projectId: z.string(),
    title: z.string(),
    /** The chat's last activity: it stalled from then. */
    since: z.iso.datetime(),
    /** Files changed in its worktree. */
    files: z.number().int().min(1),
  }),
  // Security scan, 2026-11-24: what an ion's model can't do alone (save where chats run, run one on an agent you
  // avoid) waits for your one click: `yes` (Save, Run) or Not now.
  z.object({
    kind: z.literal("confirm"),
    suggestionId: z.string(),
    question: z.string().min(1),
    detail: z.string().optional(),
    yes: z.string().min(1),
  }),
  // Plan 26 eval finding, 2026-11-30: a question waiting on you, shown in an ion's thread when you ask about it, with
  // its own choices; your click answers it where it waits (need.answer), never the ion.
  z.object({
    kind: z.literal("question"),
    needId: z.string(),
    chatId: z.string(),
    projectId: z.string(),
    question: z.string().min(1),
    // The question box redesign (the user, 2026-11-30): each choice with its one line and Recommended, as the chat
    // shows it; a card from before has the labels alone.
    choices: z
      .array(
        z.union([
          z.string().min(1),
          z.object({
            label: z.string().min(1),
            consequence: z.string().optional(),
            recommended: z.boolean().optional(),
          }),
        ]),
      )
      .max(4),
    /** It takes your own words (an agent's question; never ion's sandbox or a call it stopped). */
    typed: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("todo"),
    suggestionId: z.string(),
    /** The chat whose finished work matches the to-do, and its project. */
    chatId: z.string(),
    projectId: z.string(),
    /** The to-do's memory file, and its name. */
    path: z.string(),
    name: z.string().min(1),
  }),
]);
const ionSaid = z.object({
  text: z.string(),
  card: IonCardSchema.optional(),
  answers: z.string().optional(),
  notice: z.literal(true).optional(),
  questionTurn: z.string().optional(),
});

export type IonCard = z.infer<typeof IonCardSchema>;

export const ionConversationSchemas = {
  /** Your message to an ion, with what you picked with "/" and "@" (shown as chips). */
  "ion.heard": z.object({ text: z.string(), ...PICKED }),
  /** What an ion says in its chat, with a card when it has one; `answers`: your message (its id) it replies to. */
  "ion.said": ionSaid,
  "ion.reviewStarted": z.object({ answerId: z.string() }),
};

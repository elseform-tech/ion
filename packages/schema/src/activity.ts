import { z } from "zod";
import type { EffortLevel } from "./capabilities.js";

/** Something a project's ion does on a schedule (`when`: see parseWhen): a thread titled `name`, briefed `text`. */
export type RoutineInfo = {
  id: string;
  name: string;
  when: string;
  text: string;
  on: boolean;
  effort?: EffortLevel;
  /** The due time (ISO) of the one run you skipped. */
  skip?: string;
};

export type IonRoutineInfo = {
  /** Work routines use `owner/routineId`. Reminders and reports use their stored ID. */
  id: string;
  owner: string;
  text: string;
} & (
  | { does: "remind" | "report"; nextAt: string; repeat?: string }
  | { does: "work"; name: string; repeat: string; on: boolean }
);

/** A routine's next run, for Activity. `next` is null while it, or every routine, is paused. */
export type UpcomingRun = {
  does?: "remind" | "report";
  projectId: string;
  routineId: string;
  name: string;
  when: string;
  /** Its ion's name. */
  ion: string;
  next: string | null;
  /** The effort it runs at: its own, else its project's; null: the agent's default. */
  effort: EffortLevel | null;
  on: boolean;
  /** You skipped its next run (`next` is the one after). */
  skipped: boolean;
};

/** One run of an ion's thread: its title, ion, how it went, what it cost and when it started. */
export type RecentRun = {
  runId: string;
  chatId: string;
  title: string;
  projectId: string;
  ion: string;
  /** The routine that started it, if one did. */
  routine: string | null;
  status: string;
  costUsd: number | null;
  at: string;
};

/** Activity: pause all, what's next (soonest first), and ion threads' runs today and yesterday (newest first). */
export type ActivityInfo = {
  paused: boolean;
  upcoming: UpcomingRun[];
  /** Scheduled occurrences, counted separately from retries and follow-up attempts. */
  routineExecutions?: { today: number; yesterday: number };
  today: RecentRun[];
  yesterday: RecentRun[];
};

export const runQueued = z.object({
  access: z.enum(["auto", "full"]).optional(),
  waiting: z.string().min(1).max(200).optional(),
  reason: z.string().min(1).max(200).optional(),
  /** The agent the run will use (the chat shows it while the run waits). */
  harness: z.string().min(1).optional(),
  /** The model and effort the run was asked with, when named: a follow-up that names none keeps them. */
  model: z.string().min(1).optional(),
  effort: z.string().min(1).optional(),
});

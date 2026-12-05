import { DEFAULT_PROJECT, loadUserConfig, type ProjectEntry, type IonRoutineEntry } from "@ion/config";
import {
  type ActivityInfo,
  EV,
  type IonEvent,
  oneTimeOf,
  type RecentRun,
  type UpcomingRun,
} from "@ion/schema";
import type { Db, EventStore } from "../store/index.js";
import { chatsView } from "../views/chats.js";
import { routinesView } from "../views/routines.js";
import { runsView } from "../views/runs.js";
import type { Routines } from "./routines.js";

type Deps = { db: Db; store: EventStore; configFile: string; routines: Pick<Routines, "next" | "paused"> };

const ionName = (p: ProjectEntry) => p.name ?? p.id;

/** Every routine's next run, soonest first; the paused ones after, in your config's order. */
function upcoming(d: Deps, projects: ProjectEntry[], now: Date): UpcomingRun[] {
  const rows = projects.flatMap((p) =>
    (p.routines ?? []).flatMap((r): UpcomingRun[] => {
      const once = oneTimeOf(r.when);
      if (once && routinesView.lastDue(d.db, p.id, r.id) === once.toISOString()) return [];
      const next = d.routines.next(r);
      return [
        {
          projectId: p.id,
          routineId: r.id,
          name: r.name,
          when: r.when,
          ion: ionName(p),
          next: next?.toISOString() ?? null,
          effort: r.effort ?? p.effort ?? null,
          on: r.on,
          // A skip still ahead (one in the past was spent).
          skipped: r.skip !== undefined && Date.parse(r.skip) > now.getTime(),
        },
      ];
    }),
  );
  return rows;
}

const nextAt = (u: UpcomingRun) => (u.next ? Date.parse(u.next) : Number.POSITIVE_INFINITY);
const nameOf = (names: Map<string, string>, owner: string) => names.get(owner) ?? owner;

function upcomingReminders(
  entries: IonRoutineEntry[],
  names: Map<string, string>,
  paused: boolean,
): UpcomingRun[] {
  return entries
    .filter((r) => names.has(r.owner))
    .map((r) => ({
      does: r.does,
      projectId: r.owner,
      routineId: r.id,
      name: r.text,
      when: r.repeat ?? "Once",
      ion: nameOf(names, r.owner),
      next: paused ? null : r.nextAt,
      effort: null,
      on: true,
      skipped: false,
    }));
}

function delivered(events: IonEvent[], names: Map<string, string>): RecentRun[] {
  return events.flatMap((e) => {
    const { does, projectId, name, why } = e.data as {
      does?: "remind" | "report";
      projectId: string;
      name: string;
      why?: string;
    };
    if (!does || !names.has(projectId)) return [];
    const reportOutcome = why ? "failed" : "done";
    return [
      {
        runId: e.id,
        chatId: `ion:${projectId}`,
        title: name,
        projectId,
        ion: nameOf(names, projectId),
        routine: null,
        status: does === "remind" ? "reminded" : reportOutcome,
        costUsd: null,
        at: e.ts,
      },
    ];
  });
}

/** Ion threads' runs since `since`, newest first, each with its title, ion and the routine that started it. */
function recent(d: Deps, projects: ProjectEntry[], since: Date): RecentRun[] {
  const threads = chatsView.list(d.db).filter((c) => c.by === "ion" && c.projectId);
  const chats = new Map(threads.map((c) => [c.chatId, c]));
  const byRoutine = routinesView.threads(d.db);
  const names = new Map(projects.map((p) => [p.id, ionName(p)]));
  return runsView.since(d.db, [...chats.keys()], since.toISOString(), true).map((r) => {
    const chat = chats.get(r.chatId)!;
    const projectId = chat.projectId ?? "";
    return {
      runId: r.runId,
      chatId: r.chatId,
      title: chat.title,
      projectId,
      ion: names.get(projectId) ?? projectId,
      routine: byRoutine.get(r.chatId) ?? null,
      status: r.status,
      costUsd: r.cost,
      at: r.startedAt,
    };
  });
}

function executionCounts(events: IonEvent[], names: Map<string, string>, today: string) {
  const count = { today: 0, yesterday: 0 };
  for (const e of events) {
    const { projectId, skipped } = e.data as { projectId: string; skipped?: boolean };
    if (!skipped && names.has(projectId)) count[e.ts >= today ? "today" : "yesterday"]++;
  }
  return count;
}

/** Activity, in the machine's local days: pause all, what's next, and ion threads' runs today and yesterday. */
export function activityOf(d: Deps, now: Date): ActivityInfo {
  const { config } = loadUserConfig(d.configFile);
  const projects = config.projects.filter((p) => p.id !== DEFAULT_PROJECT);
  const paused = config.routines?.paused === true;
  const names = new Map(projects.map((p) => [p.id, ionName(p)]));
  names.set("chief", "ion chief");
  const upcomingRuns = [
    ...upcoming(d, projects, now),
    ...upcomingReminders(config.routines?.entries ?? [], names, paused),
  ];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const events = d.store.read({ types: [EV.routineRan], since: yesterday.toISOString() });
  const runs = [...recent(d, projects, yesterday), ...delivered(events, names)].sort((a, b) =>
    b.at.localeCompare(a.at),
  );
  return {
    paused,
    upcoming: upcomingRuns.sort((a, b) => nextAt(a) - nextAt(b)),
    routineExecutions: executionCounts(events, names, today.toISOString()),
    today: runs.filter((r) => Date.parse(r.at) >= today.getTime()),
    yesterday: runs.filter((r) => Date.parse(r.at) < today.getTime()),
  };
}

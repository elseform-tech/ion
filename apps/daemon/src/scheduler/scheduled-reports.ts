import { DEFAULT_PROJECT, type IonRoutineEntry, loadUserConfig, saveUserConfig } from "@ion/config";
import { EV, nextRun } from "@ion/schema";
import { quietNow } from "../notify/clock.js";
import type { EventStore } from "../store/index.js";
import { withIonRoutines } from "./requested-reminders.js";

type Report = (owner: string, text: string) => Promise<{ why?: string }>;
type Reports = { configFile: string; store: EventStore; report: Report };

function isDue(r: IonRoutineEntry, now: Date): boolean {
  return r.does === "report" && Date.parse(r.nextAt) <= now.getTime();
}

/** Save the next slot before starting a turn, so a restart never replays a partially run report. */
function takeReport(configFile: string, id: string, now: Date): IonRoutineEntry | null {
  const { config, error } = loadUserConfig(configFile);
  if (error || config.routines?.paused || quietNow(config.notifications.quiet, now)) return null;
  const entries = config.routines?.entries ?? [];
  const r = entries.find((entry) => entry.id === id && isDue(entry, now));
  if (!r) return null;
  if (r.owner !== "chief" && !config.projects.some((p) => p.id !== DEFAULT_PROJECT && p.id === r.owner))
    return null;
  const next = r.repeat ? [{ ...r, nextAt: nextRun(r.repeat, now).toISOString() }] : [];
  saveUserConfig(
    configFile,
    withIonRoutines(
      config,
      entries.flatMap((entry) => (entry.id === id ? next : [entry])),
    ),
  );
  return r;
}

export async function deliverReports(d: Reports, active: () => boolean): Promise<void> {
  const { config } = loadUserConfig(d.configFile);
  for (const entry of config.routines?.entries ?? []) {
    if (!active()) return;
    if (entry.does !== "report") continue;
    const r = takeReport(d.configFile, entry.id, new Date());
    if (!r) continue;
    const result = await d.report(r.owner, r.text).catch(() => ({ why: "Couldn't write the report" }));
    if (!active()) return;
    d.store.append({
      chatId: null,
      runId: null,
      origin: "daemon",
      type: EV.routineRan,
      data: {
        does: "report",
        projectId: r.owner,
        routineId: r.id,
        name: r.text,
        due: r.nextAt,
        by: "schedule",
        ...result,
      },
    });
  }
}

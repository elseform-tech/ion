import {
  addRoutine,
  loadUserConfig,
  type NewRoutine,
  removeRoutine,
  type RoutineEntry,
  type RoutinePatch,
  updateRoutine,
} from "@ion/config";
import {
  type EffortLevel,
  nextRun,
  oneTimeOf,
  type RoutinePatch as PatchArgs,
  routineTriggerOf,
} from "@ion/schema";
import { activityOf } from "../scheduler/activity.js";
import { listIonRoutines, saveIonRoutine, stopIonRoutine } from "../scheduler/ion-routines.js";
import { undoRoutine } from "../scheduler/routine-undo.js";
import { Routines } from "../scheduler/routines.js";
import { z } from "zod";
import type { Ctx, Handlers } from "./commands.js";
import { UserError } from "./errors.js";
import { changeConfig } from "./settings.js";

const EFFORTS: readonly string[] = ["low", "medium", "high", "max"];

function checkEffort(e: unknown): EffortLevel | undefined {
  if (e === undefined || e === null) return undefined;
  if (!EFFORTS.includes(String(e))) throw new UserError("Pick low, medium, high or max");
  return e as EffortLevel;
}

const PATCHABLE = ["name", "when", "text", "on", "effort"] as const;
const ionId = z.string().min(1);
const routineId = z.string().min(1).max(64);
const saveArgs = z.object({
  ionId,
  routineId: routineId.optional(),
  text: z.string().max(300).optional(),
  when: z.string().min(1).max(32),
});
const stopArgs = z.object({ ionId, routineId });
const undoArgs = z.object({ ionId, undoId: z.uuid() });

export function routinesOf({ ions, ...deps }: Pick<Ctx, "store" | "db" | "configFile" | "ions">): Routines {
  return new Routines({ ...deps, start: ions.routine.bind(ions), report: ions.scheduledReport.bind(ions) });
}

/** Your patch as config fields: skip becomes the time of the next run (the one skipped), or none. */
function fieldsOf(a: PatchArgs, configFile: string): RoutinePatch {
  const { projectId, routineId, skip } = a;
  checkEffort(a.effort);
  // Only these: anything else sent (an id, a path) is never written.
  const fields: Record<string, unknown> = {};
  for (const k of PATCHABLE) if (k in a) fields[k] = a[k];
  if (skip === false) fields.skip = null;
  if (skip === true) {
    const r = loadUserConfig(configFile)
      .config.projects.find((p) => p.id === projectId)
      ?.routines?.find((x) => x.id === routineId);
    if (!r) throw new UserError(`Unknown routine: ${routineId}`);
    if (routineTriggerOf(a.when ?? r.when)) throw new UserError("Pause this routine to hold its events");
    fields.skip = (oneTimeOf(r.when) ?? nextRun(r.when, new Date())).toISOString();
  }
  return fields as RoutinePatch;
}

/** Adds a routine to a project's ion, in your config; it waits for its first time from now on. */
export function addRoutineTo(
  ctx: { configFile: string; routines: { hold(projectId: string, routineId: string): void } },
  projectId: string,
  r: NewRoutine,
): RoutineEntry {
  let added: RoutineEntry | undefined;
  changeConfig(ctx.configFile, (c) => {
    const x = addRoutine(c, projectId, r);
    added = x.routine;
    return x.config;
  });
  ctx.routines.hold(projectId, added!.id);
  return added!;
}

/** Routines (kept in your config, per project) and Activity. */
export const routineHandlers: Pick<
  Handlers,
  | "routine.add"
  | "routine.update"
  | "routine.remove"
  | "routine.list"
  | "routine.save"
  | "routine.stop"
  | "routine.undo"
  | "routine.run"
  | "routines.pause"
  | "activity.list"
> = {
  "routine.add": (a, ctx) => {
    const effort = checkEffort(a.effort);
    const input = { name: String(a.name ?? ""), when: String(a.when ?? ""), text: String(a.text ?? "") };
    return addRoutineTo(ctx, String(a.projectId ?? ""), effort ? { ...input, effort } : input);
  },
  "routine.update": (a, ctx) => {
    const fields = fieldsOf(a, ctx.configFile);
    if (a.on === true) ctx.routines.hold(a.projectId, a.routineId);
    changeConfig(ctx.configFile, (c) => updateRoutine(c, a.projectId, a.routineId, fields));
    // Turned on, or given a new time: no catching up on the slots before now.
    if (a.on !== undefined || a.when !== undefined) ctx.routines.hold(a.projectId, a.routineId);
    return { ok: true as const };
  },
  "routine.remove": (a, ctx) => {
    changeConfig(ctx.configFile, (c) =>
      removeRoutine(c, String(a.projectId ?? ""), String(a.routineId ?? "")),
    );
    return { ok: true as const };
  },
  "routine.list": (a, ctx) => listIonRoutines({ configFile: ctx.configFile, owner: ionId.parse(a.ionId) }),
  "routine.save": (a, ctx) => {
    const data = saveArgs.parse(a);
    return saveIonRoutine({ configFile: ctx.configFile, owner: data.ionId }, data);
  },
  "routine.stop": (a, ctx) => {
    const data = stopArgs.parse(a);
    stopIonRoutine({ configFile: ctx.configFile, owner: data.ionId }, data.routineId);
    return { ok: true };
  },
  "routine.undo": (a, ctx) => {
    const { ionId, undoId } = undoArgs.parse(a);
    undoRoutine(ctx, ionId, undoId);
    return { ok: true };
  },
  "routine.run": (a, ctx) => ctx.routines.run(String(a.projectId ?? ""), String(a.routineId ?? "")),
  "routines.pause": (a, ctx) => {
    const paused = a.paused === true;
    // Resumed: each routine waits for its next time.
    if (!paused) ctx.routines.hold();
    changeConfig(ctx.configFile, (c) => ({ ...c, routines: { ...c.routines, paused } }));
    return { ok: true as const };
  },
  "activity.list": (_a, ctx) => activityOf(ctx, new Date()),
};

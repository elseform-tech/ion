import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { whenLabel } from "@ion/schema";
import { z } from "zod";
import { wrapData } from "../context/index.js";
import {
  addWorkRoutine,
  changeWorkRoutine,
  listIonRoutines,
  localTime,
  reminderLabel,
  requireReportAuthority,
  ROUTINE_WHEN,
  type RoutineAccess,
  saveIonRoutine,
  stopIonRoutine,
} from "../scheduler/ion-routines.js";
import { guard, ok } from "./result.js";

const when = z.string().min(1).max(32);
const id = z.string().min(1).max(192);

function registerList(server: McpServer, access: RoutineAccess) {
  server.registerTool(
    "routine_list",
    {
      description:
        "List visible routines and the current local time. Find a routine's ID before moving or stopping it.",
    },
    guard(() => {
      const { paused, routines } = listIonRoutines(access);
      const lines = routines.map((r) => {
        const at = r.does === "work" ? whenLabel(r.repeat) : reminderLabel(r);
        return `${r.id} · ${r.owner} · ${r.does} · ${at} · ${r.text}`;
      });
      return ok(
        wrapData(
          "scheduled routines",
          [
            ...(access.routineProject ? [`Selected project: ${access.routineProject}`] : []),
            `Local time: ${localTime(new Date())}`,
            ...(paused ? ["Routines paused."] : []),
            ...(lines.length ? lines : ["None."]),
          ].join("\n"),
        ),
      );
    }),
  );
}

function registerAdd(server: McpServer, access: RoutineAccess) {
  const selected = access.routineProject ? `Selected project: ${access.routineProject}. ` : "";
  const inputSchema = {
    does: z.enum(["remind", "work", "report"]),
    text: z.string().min(1).max(4000),
    name: z.string().min(1).max(80).optional(),
    projectId: z.string().min(1).max(100).optional(),
    when,
  };
  server.registerTool(
    "routine_add",
    {
      description: `Schedule a reminder, project work or a read-only report. A report summarizes records in this ion's chat. Confirm its topic and schedule when they aren't clear from the user's request. For work supply a short name and a complete worker brief. Use only a project named by the user, their selected project, or this project ion's own project. A profile match is not a selection. Ask if unclear. Work starts in a worker's worktree when due. ${selected}${ROUTINE_WHEN}`,
      inputSchema,
    },
    guard((input: z.infer<z.ZodObject<typeof inputSchema>>) => {
      if (input.does === "work") {
        return ok(
          wrapData("saved work routine", addWorkRoutine(access, { ...input, name: input.name ?? "" })),
        );
      }
      if (input.does === "report")
        requireReportAuthority(access, { owner: input.projectId ?? access.owner, ...input });
      const r = saveIonRoutine(access, input, input.does);
      return ok(
        wrapData(r.does === "report" ? "saved report" : "saved reminder", `${reminderLabel(r)}: ${r.text}`),
      );
    }),
  );
}

export function registerIonRoutines(server: McpServer, access: RoutineAccess): void {
  registerList(server, access);
  registerAdd(server, access);
  server.registerTool(
    "routine_change",
    {
      description: `Reschedule one existing routine by its ID from routine_list. Keep its recurrence unless the user asks to change it. ${ROUTINE_WHEN}`,
      inputSchema: { id, when },
    },
    guard(({ id, when }: { id: string; when: string }) => {
      if (id.includes("/")) return ok(wrapData("moved work routine", changeWorkRoutine(access, id, when)));
      const r = saveIonRoutine(access, { routineId: id, when });
      return ok(
        wrapData(r.does === "report" ? "moved report" : "moved reminder", `${reminderLabel(r)}: ${r.text}`),
      );
    }),
  );
  server.registerTool(
    "routine_stop",
    { description: "Stop one existing routine by its ID from routine_list.", inputSchema: { id } },
    guard(({ id }: { id: string }) =>
      id.includes("/")
        ? ok(wrapData("stopped work routine", changeWorkRoutine(access, id)))
        : stopped(access, id),
    ),
  );
}

function stopped(access: RoutineAccess, id: string) {
  const r = stopIonRoutine(access, id);
  return ok(wrapData(r.does === "report" ? "stopped report" : "stopped reminder", r.text));
}

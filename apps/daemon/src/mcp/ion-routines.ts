import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { whenLabel } from "@ion/schema";
import { z } from "zod";
import { wrapData } from "../context/index.js";
import {
  listIonRoutines,
  localTime,
  reminderLabel,
  ROUTINE_WHEN,
  type RoutineAccess,
  saveIonRoutine,
  stopIonRoutine,
} from "../scheduler/ion-routines.js";
import { guard, ok } from "./result.js";

const when = z.string().min(1).max(32);
const id = z.string().min(1).max(64);

function registerList(server: McpServer, access: RoutineAccess) {
  server.registerTool(
    "routine_list",
    {
      description:
        "List visible routines and the current local time. Find a reminder's ID before moving or stopping it.",
    },
    guard(() => {
      const { paused, routines } = listIonRoutines(access);
      const lines = routines.map((r) => {
        const at = r.does === "remind" ? reminderLabel(r) : whenLabel(r.repeat);
        return `${r.id} · ${r.owner} · ${r.does} · ${at} · ${r.text}`;
      });
      return ok(
        wrapData(
          "scheduled routines",
          [
            `Local time: ${localTime(new Date())}`,
            ...(paused ? ["Routines paused."] : []),
            ...(lines.length ? lines : ["None."]),
          ].join("\n"),
        ),
      );
    }),
  );
}

export function registerIonRoutines(server: McpServer, access: RoutineAccess): void {
  registerList(server, access);
  server.registerTool(
    "routine_add",
    {
      description: `Schedule a reminder routine for the user, owned by this ion. ${ROUTINE_WHEN}`,
      inputSchema: { does: z.literal("remind"), text: z.string().min(1).max(300), when },
    },
    guard(({ text, when }: { text: string; when: string }) => {
      const r = saveIonRoutine(access, { text, when });
      return ok(wrapData("saved reminder", `${reminderLabel(r)}: ${r.text}`));
    }),
  );
  server.registerTool(
    "routine_change",
    {
      description: `Reschedule one existing reminder by its ID from routine_list. Keep its recurrence unless the user asks to change it. ${ROUTINE_WHEN}`,
      inputSchema: { id, when },
    },
    guard(({ id, when }: { id: string; when: string }) => {
      const r = saveIonRoutine(access, { routineId: id, when });
      return ok(wrapData("moved reminder", `${reminderLabel(r)}: ${r.text}`));
    }),
  );
  server.registerTool(
    "routine_stop",
    { description: "Stop one existing reminder by its ID from routine_list.", inputSchema: { id } },
    guard(({ id }: { id: string }) => ok(wrapData("stopped reminder", stopIonRoutine(access, id).text))),
  );
}

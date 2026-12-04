import { DEFAULT_PROJECT, loadUserConfig } from "@ion/config";
import { DREAM_ION } from "../memory/dream-rules.js";
import { ionMemory } from "../memory/switch.js";
import type { IonScope } from "../mcp/index.js";
import type { DreamTurn } from "./turn.js";

/**
 * The projects an ion's tools may see (sorted): ion chief those shared with it, a project's ion its own. A report
 * turn's key says so: its tools write nothing.
 */
export function scopeOfTurn(
  configFile: string,
  t: {
    ionId: string;
    turnId: string;
    report: boolean;
    dream?: DreamTurn;
    routineProject?: string;
    request?: string | null;
  },
): IonScope {
  const config = loadUserConfig(configFile).config;
  const all = config.projects.filter((p) => p.id !== DEFAULT_PROJECT);
  const projects =
    t.ionId === "chief" || t.ionId === DREAM_ION
      ? all
          .filter((p) => p.shareWithIon !== false)
          .map((p) => p.id)
          .sort()
      : [t.ionId];
  const dream = t.dream ? { dream: { ...t.dream.pass, max: t.dream.max } } : {};
  // What of its memory is off (the user, 2026-11-23): no tools, index or word of it for that.
  const memory = ionMemory(config, projects, t.ionId !== "chief" && t.ionId !== DREAM_ION);
  return {
    kind: "ion",
    ionId: t.ionId,
    projects,
    ...(t.request ? { request: t.request } : {}),
    ...(t.routineProject && projects.includes(t.routineProject) ? { routineProject: t.routineProject } : {}),
    turnId: t.turnId,
    ...(t.report ? { report: true } : {}),
    ...dream,
    ...(memory ? { memory } : {}),
  };
}

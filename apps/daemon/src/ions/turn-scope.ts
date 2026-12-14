import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_PROJECT, loadUserConfig } from "@ion/config";
import { UserError } from "../api/errors.js";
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
    verification?: true;
  },
): IonScope {
  const config = loadUserConfig(configFile).config;
  const shared = config.projects.filter((p) => p.id !== DEFAULT_PROJECT && p.shareWithIon !== false);
  const wide = t.ionId === "chief" || t.ionId === DREAM_ION;
  const projects = wide ? shared.map((p) => p.id).sort() : [t.ionId];
  const dream = t.dream ? { dream: { ...t.dream.pass, max: t.dream.max } } : {};
  // What of its memory is off (the user, 2026-11-23): no tools, index or word of it for that.
  const memory = ionMemory(config, projects, !wide);
  const verificationPeers =
    (!t.report || t.verification) && shared.some((p) => p.id === t.ionId)
      ? [
          { id: "chief", name: "ion chief" },
          ...shared.filter((p) => p.id !== t.ionId).map((p) => ({ id: p.id, name: p.name ?? p.id })),
        ]
      : [];
  return {
    kind: "ion",
    ionId: t.ionId,
    projects,
    ...(t.request ? { request: t.request } : {}),
    ...(t.routineProject && projects.includes(t.routineProject) ? { routineProject: t.routineProject } : {}),
    turnId: t.turnId,
    ...(t.report ? { report: true } : {}),
    ...(verificationPeers.length ? { verificationPeers } : {}),
    ...dream,
    ...(memory ? { memory } : {}),
  };
}

/** ion chief (and its dream): an empty folder of its own (made now); a project's ion: its project's folder. */
export function folderOfIon(d: { configFile: string; dataDir: string }, ionId: string): string {
  if (ionId !== "chief" && ionId !== DREAM_ION) {
    const p = loadUserConfig(d.configFile).config.projects.find((x) => x.id === ionId);
    if (!p || ionId === DEFAULT_PROJECT) throw new UserError(`Unknown ion: ${ionId}`);
    return p.path;
  }
  const dir = join(d.dataDir, "ions", ionId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

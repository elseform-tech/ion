import { availableParallelism } from "node:os";
import { ionToolsOn, loadUserConfig } from "@ion/config";
import { maxRuns } from "../scheduler/index.js";

/** How many chats may work at once, as your config says now. */
export const limitIn = (file: string) =>
  maxRuns(loadUserConfig(file).config.resources.max_runs, availableParallelism());

/**
 * What a run is given of Settings → Tools beyond its servers: its agent's own skill folders left out (ion's of the same
 * name win), and whether "Use ion's tools" was off at its start (the user, 2026-11-29: none of Settings → Tools, plugins'
 * hooks included).
 */
export type RunTools = { leaveOut: { skills: string[] }; noIonTools: true };

/** "Use ion's tools", read once at a run's start. */
export const ionToolsOff = (configFile: string): Partial<RunTools> =>
  ionToolsOn(loadUserConfig(configFile).config) ? {} : { noIonTools: true };

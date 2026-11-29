import { dirname, join } from "node:path";

/** Where plugins live: beside your skills in ion's home. */
export const pluginsDirOf = (configFile: string): string => join(dirname(configFile), "plugins");

/**
 * Where a plugin's source is fetched before it's copied (Task 1 review, Minor 6): inside ion's plugins folder, which
 * runs are denied and only ion's git may write, never $TMPDIR, where a run could change it between fetch and copy.
 */
export const scratchOf = (plugins: string): string => join(plugins, ".fetch");

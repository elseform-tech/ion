import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadUserConfig } from "@ion/config";
import { dayOf, type Quiet, quietNight } from "../notify/clock.js";
import type { EventStore } from "../store/index.js";
import type { Plugins } from "../tools/plugins/index.js";

/**
 * ion looks for plugin updates on a quiet night (the user, 2026-11-28; the nightly agent checks' clock, `quietNight`):
 * once a night, in quiet hours, with nothing happening in ion. It only finds them: what each would change is shown in
 * Settings, and nothing moves until you click Update.
 */

const LOOK_EVERY_MS = 30 * 60_000;

type PluginUpdatesDeps = {
  check: () => Promise<unknown>;
  quiet: () => Quiet;
  lastEvent: () => Date | null;
  /** Whether any plugin is installed (nothing to look for otherwise). */
  any: () => boolean;
  now?: () => Date;
};

/** One look: on a quiet night not yet looked at, the check runs (its failure only logged). True when it ran. */
export function lookOnce(d: PluginUpdatesDeps, state: { night?: string }): boolean {
  const now = d.now?.() ?? new Date();
  const w = quietNight(d.quiet(), now, d.lastEvent());
  if (!w || !d.any() || state.night === dayOf(w.start)) return false;
  state.night = dayOf(w.start);
  d.check().catch((e: Error) => console.warn(`plugins: the nightly update check failed: ${e.message}`));
  return true;
}

/** Looks every half hour while ion runs, for ion's plugins, by your quiet hours and the last thing in ion. */
export function startPluginUpdates(plugins: Plugins, store: EventStore, configFile: string): void {
  const d: PluginUpdatesDeps = {
    check: () => plugins.checkUpdates(),
    quiet: () => loadUserConfig(configFile).config.notifications.quiet,
    lastEvent: () => {
      const e = store.read({ newest: true, limit: 20 }).findLast((x) => x.chatId !== "notify");
      return e ? new Date(e.ts) : null;
    },
    any: () => existsSync(join(plugins.dir, "plugins.json")),
  };
  const state: { night?: string } = {};
  const timer = setInterval(() => {
    try {
      lookOnce(d, state);
    } catch {
      // ion's store closed (its server stopped, the process goes on: tests, the evals): nothing more to look at.
      clearInterval(timer);
    }
  }, LOOK_EVERY_MS).unref();
}

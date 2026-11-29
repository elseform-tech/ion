import type { IonClient } from "@ion/client/browser";
import type { InstalledPlugin, PluginPart, PluginUse, SavedCatalog, SuggestedCatalog } from "@ion/schema";
import { useCallback, useEffect, useState } from "react";

/**
 * Settings → Tools → Plugins (Plan 24 Task 6): what the daemon has installed and the catalogs you added, read when
 * Tools opens and when the window gets focus; each change answers the plugin, which replaces its row.
 */

export type PluginsData = {
  list: InstalledPlugin[] | null;
  /** Shows a plugin as a change answered it (a new one is added). */
  put: (p: InstalledPlugin) => void;
  drop: (name: string) => void;
  reload: () => void;
};

export function usePlugins(client: IonClient): PluginsData {
  const [list, setList] = useState<InstalledPlugin[] | null>(null);
  const reload = useCallback(() => {
    void client.call("plugins.list", {}).then(
      (l) => setList(Array.isArray(l) ? l : []),
      () => {},
    );
  }, [client]);
  useEffect(() => {
    reload();
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [reload]);
  // Only a plugin as the daemon answers one (an answer of another shape is never a row).
  const put = (p: InstalledPlugin) =>
    Array.isArray(p?.parts) &&
    setList((l) =>
      l?.some((x) => x.name === p.name) ? l.map((x) => (x.name === p.name ? p : x)) : [...(l ?? []), p],
    );
  const drop = (name: string) => setList((l) => l?.filter((x) => x.name !== name) ?? null);
  return { list, put, drop, reload };
}

export type CatalogsData = {
  added: SavedCatalog[];
  suggested: SuggestedCatalog[];
  set: (c: { added: SavedCatalog[]; suggested: SuggestedCatalog[] }) => void;
  reload: () => void;
};

/** The catalogs you added and the ones ion suggests, read when Discover opens. */
export function useCatalogs(client: IonClient): CatalogsData {
  const [c, set] = useState<{ added: SavedCatalog[]; suggested: SuggestedCatalog[] }>({
    added: [],
    suggested: [],
  });
  const reload = useCallback(() => {
    void client.call("plugins.catalogs", {}).then(
      (r) => set(r && Array.isArray(r.added) ? r : { added: [], suggested: [] }),
      () => {},
    );
  }, [client]);
  useEffect(reload, [reload]);
  return { ...c, set, reload };
}

/** A part's name as it's called: a skill's or subagent's, "/command", a server's; a hook's event in plain words. */
export function partName(p: Pick<PluginPart, "id" | "kind" | "event">): string {
  const rest = p.id.slice(p.id.indexOf(":") + 1);
  if (p.kind === "hook") return EVENT_NAMES[p.event ?? rest.replace(/-\d+$/, "")] ?? rest;
  return p.kind === "command" ? `/${rest}` : rest;
}

/** Claude's hook events in the Hooks tab's words. */
const EVENT_NAMES: Record<string, string> = {
  PreToolUse: "Before a tool runs",
  PostToolUse: "After a tool runs",
  UserPromptSubmit: "Before a message is sent",
  SessionStart: "A session starts",
  Stop: "A turn ends",
};

/** Where a hook ion runs runs, in the lab's words. */
export const ION_WHERE: Record<string, string> = {
  PreToolUse: "ion, before each tool call",
  PostToolUse: "ion, after each tool call",
  UserPromptSubmit: "ion, before each message",
  SessionStart: "ion, when a session starts",
  Stop: "ion, when a turn ends",
};

/** The Hooks tab's event for each of Claude's. */
export const HOOK_EVENT_OF: Record<string, string> = {
  PreToolUse: "tool.before",
  PostToolUse: "tool.after",
  UserPromptSubmit: "message.before",
  SessionStart: "session.started",
  Stop: "turn.ended",
};

export const USE_NAMES: Record<PluginUse, string> = {
  python: "runs Python",
  node: "runs Node",
  network: "network",
  "claude-account": "uses your Claude account",
  shell: "runs a shell",
};

/** "1.8k tokens", "60 tokens". */
export const tokensText = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/**
 * A plugin's parts as rows: its commands together (the user, 2026-11-28: one row, one switch), every other part on
 * its own.
 */
export type PartRowData = { key: string; parts: PluginPart[] };
export function rowsOf(parts: PluginPart[]): PartRowData[] {
  // The shortest first ("/hookify and /hookify:list"), as the lab names the row.
  const commands = parts
    .filter((p) => p.kind === "command")
    .sort((a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id));
  const rows: PartRowData[] = [];
  for (const p of parts) {
    if (p.kind !== "command") rows.push({ key: p.id, parts: [p] });
    else if (p.kind === "command" && !rows.some((r) => r.key === "commands"))
      rows.push({ key: "commands", parts: commands });
  }
  return rows;
}

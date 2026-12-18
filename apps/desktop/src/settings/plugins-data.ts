import type { IonClient } from "@ion/client/browser";
import type { InstalledPlugin, PluginPart, PluginUse } from "@ion/schema";
import { useCallback, useEffect, useState } from "react";

/**
 * Settings → Tools → Plugins (Plan 24 Task 6): what the daemon has installed and the catalogs you added, read when
 * Tools opens and when the window gets focus; each change answers the plugin, which replaces its row.
 */

export type PluginsData = {
  failed: boolean;
  list: InstalledPlugin[] | null;
  /** Shows a plugin as a change answered it (a new one is added). */
  put: (p: InstalledPlugin) => void;
  drop: (name: string) => void;
  reload: () => void;
};

export function usePlugins(client: IonClient, checked: boolean): PluginsData {
  const [failed, setFailed] = useState(false);
  const [list, setList] = useState<InstalledPlugin[] | null>(null);
  const reload = useCallback(() => {
    void client.call("plugins.list", {}).then(
      (l) => {
        setFailed(false);
        setList(Array.isArray(l) ? l : []);
      },
      () => setFailed(true),
    );
  }, [client]);
  useEffect(() => {
    if (checked) reload();
  }, [checked, reload]);
  // Only a plugin as the daemon answers one (an answer of another shape is never a row).
  const put = (p: InstalledPlugin) =>
    Array.isArray(p?.parts) &&
    setList((l) =>
      l?.some((x) => x.name === p.name) ? l.map((x) => (x.name === p.name ? p : x)) : [...(l ?? []), p],
    );
  const drop = (name: string) => setList((l) => l?.filter((x) => x.name !== name) ?? null);
  return { failed, list, put, drop, reload };
}

export function partName(p: { id: string; kind: string; event?: string | undefined }): string {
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

const partGroups = {
  skill: "Skills",
  mcp: "MCP",

  agent: "Subagents",
  "output-style": "Output styles",
  other: "Other",
};
export function groupedParts<T>(items: T[], kind: (item: T) => string) {
  return Object.entries(partGroups).flatMap(([key, label]) =>
    items.filter((item) => kind(item) === key).map((item, i) => ({ item, heading: i === 0 ? label : "" })),
  );
}

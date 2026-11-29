import type { InstalledPlugin, PluginCatalog, PluginPart } from "@ion/schema";
import type { Command } from "commander";
import { withClient } from "../connect.js";
import { fail, type Out, print, table } from "../output.js";
import { clean } from "../sanitize.js";
import type { IonClient } from "@ion/client";
import { asked, withYes } from "./harnesses.js";

const AGENTS: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "grok-build": "Grok Build",
  opencode: "opencode",
};
const EVERY = Object.keys(AGENTS);

/** Where a part runs: ion, every agent, the agents named, or nowhere. */
function runsInLine(p: PluginPart): string {
  if (p.runsIn === "ion") return "ion";
  if (!p.runsIn.length) return "nowhere";
  if (EVERY.every((a) => p.runsIn.includes(a))) return "every agent";
  return p.runsIn.map((a) => AGENTS[a] ?? a).join(", ");
}

/** Lined-up rows, without the spaces an empty last cell leaves. */
const rows = (r: string[][], indent = "") =>
  table(r)
    .split("\n")
    .map((l) => `${indent}${l}`.trimEnd())
    .join("\n");

/** Its size in an agent's prompt (the most any agent loads), Plan 22 Task 5: shown, nothing turned off. */
const sizeOf = (p: PluginPart) => {
  const n = Math.max(0, ...Object.values(p.tokens ?? {}));
  return n ? `${n} tokens` : "";
};

const partRow = (p: PluginPart) =>
  [
    p.id,
    p.on ? "on" : "off",
    runsInLine(p),
    p.uses.join(", "),
    sizeOf(p),
    [p.stale ? "not used lately" : "", p.why ?? ""].filter(Boolean).join("; "),
  ].map(clean);

/** A plugin: its name, commit and source, then a line per part, then what ion left out. */
export function pluginLines(p: InstalledPlugin): string {
  const where = p.path ? `${p.source} ${p.path}` : p.source;
  const update = p.update ? [`update: ${p.update.commit.slice(0, 7)}`] : [];
  const head = [p.name, p.commit.slice(0, 7), where, ...(p.local ? ["local, not pinned"] : []), ...update]
    .map(clean)
    .join("  ");
  const notes = (p.notes ?? []).map((n) => `  ${clean(n)}`);
  return [head, rows(p.parts.map(partRow), "  "), ...notes].join("\n");
}

/** A marketplace: a line per plugin, with where `ion plugins add` takes it from. */
export function catalogLines(c: PluginCatalog): string {
  const notes = (c.notes ?? []).map((n) => `  ${clean(n)}`);
  if (!c.plugins.length) return [`${clean(c.name)}: no plugins`, ...notes].join("\n");
  const entries = c.plugins.map((p) => [
    p.name,
    p.commit ? `${p.source}@${p.commit}` : p.source,
    p.path ? `--path ${p.path}` : "",
    p.description ?? "",
  ]);
  return [
    `${clean(c.name)} at ${c.commit.slice(0, 7)}`,
    rows(entries.map((r) => r.map(clean))),
    ...notes,
  ].join("\n");
}

/**
 * Turning on a part whose files changed: what changed is said and asked about here, and only the files listed then
 * are turned on (the hash it was listed with). Null: you said no.
 */
async function changedHash(
  c: IonClient,
  name: string,
  id: string,
  yes: boolean,
): Promise<string | null | undefined> {
  const p = (await c.call("plugins.list", {})).find((x) => x.name === name)?.parts.find((x) => x.id === id);
  if (!p?.changed) return undefined;
  const q = `${clean(id)}: ${clean(p.why ?? "its files changed")}. Turn it on as it is now?`;
  return yes || (await asked(q)) ? p.hash : null;
}

/** `ion plugins part <plugin> <part> on|off`. */
function partCommand(p: Command, out: () => Out): void {
  p.command("part <plugin> <part> <state>")
    .description("Turn one part on or off")
    .option("--yes", "Go ahead without asking")
    .action(async (name: string, part: string, state: string, o: { yes?: boolean }) => {
      if (state !== "on" && state !== "off") return fail("Say on or off");
      const on = state === "on";
      const r = await withClient(async (c) => {
        const hash = on ? await changedHash(c, name, part, o.yes === true) : undefined;
        if (hash === null) return null;
        return withYes(o.yes === true, (confirm) =>
          c.call("plugins.setPart", {
            name,
            part,
            on,
            ...(confirm ? { confirm } : {}),
            ...(hash ? { hash } : {}),
          }),
        );
      });
      if (r) print(out(), pluginLines(r), r);
    });
}

/** `ion plugins …`: plugins in ion's home, each part with its own switch (all start off). */
export function pluginsCommands(program: Command, out: () => Out) {
  const p = program.command("plugins").description("Plugins ion gives every agent, split into parts");
  p.command("ls", { isDefault: true })
    .description("List them and their parts")
    .action(async () => {
      const all = await withClient((c) => c.call("plugins.list", {}));
      print(out(), all.length ? all.map(pluginLines).join("\n\n") : "No plugins", all);
    });
  p.command("add <git-url>")
    .description("Install one at a commit (<git-url>@<sha>), every part off")
    .option("--path <folder>", "Its folder in the repo")
    .option("--local", "From a folder on this computer (not pinned)")
    .action(async (source: string, o: { path?: string; local?: boolean }) => {
      const r = await withClient((c) =>
        c.call("plugins.add", {
          source,
          ...(o.path ? { path: o.path } : {}),
          ...(o.local ? { local: true } : {}),
        }),
      );
      print(out(), pluginLines(r), r);
    });
  p.command("catalog <git-url>")
    .description("List a marketplace's plugins, installing none")
    .option("--local", "From a folder on this computer")
    .action(async (source: string, o: { local?: boolean }) => {
      const r = await withClient((c) =>
        c.call("plugins.catalog", { source, ...(o.local ? { local: true } : {}) }),
      );
      print(out(), catalogLines(r), r);
    });
  partCommand(p, out);
  p.command("update [plugin]")
    .description("Look for newer commits, or move one plugin to its newer commit")
    .action(async (name?: string) => {
      if (name) {
        const r = await withClient((c) => c.call("plugins.update", { name }));
        return print(out(), pluginLines(r), r);
      }
      const all = await withClient((c) => c.call("plugins.checkUpdates", {}));
      const found = all.filter((x) => x.update);
      print(out(), found.length ? found.map(pluginLines).join("\n\n") : "No updates", all);
    });
  p.command("remove <plugin>")
    .description("Remove it from ion")
    .action(async (name: string) => {
      await withClient((c) => c.call("plugins.remove", { name }));
      print(out(), `Removed ${clean(name)}`, { ok: true });
    });
}

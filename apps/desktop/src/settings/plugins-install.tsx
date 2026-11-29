import type { IonClient } from "@ion/client/browser";
import type { HarnessInfo, InstalledPlugin, PluginPart, PluginPartKind } from "@ion/schema";
import { useState } from "react";
import { type Run, useCallError } from "../callError.js";
import { type PluginsData, rowsOf } from "./plugins-data.js";
import { type PartActs, PartRow } from "./plugins-part.js";
import { ErrorLine } from "./marks.js";

/** A part that follows a moving version: its row says so, and turning it on is your yes (`confirm`). */
const moving = (p: PluginPart) => /newest version|version ion can't tell/.test(p.why ?? "");

/** Turns parts on or off in turn (a plugin's commands are one switch), each answer shown. */
async function turnAll(client: IonClient, name: string, parts: PluginPart[], on: boolean) {
  let last: InstalledPlugin | null = null;
  for (const x of parts)
    last = await client.call("plugins.setPart", {
      name,
      part: x.id,
      on,
      ...(on && moving(x) ? { confirm: true } : {}),
    });
  return last!;
}

/** What an installed plugin's part switches do: the daemon's answer replaces the plugin's row. */
export function partActs(
  client: IonClient,
  name: string,
  data: Pick<PluginsData, "put" | "reload">,
  run: Run,
): PartActs {
  return {
    turn: (parts, on) => run(turnAll(client, name, parts, on), data.put),
    refuse: (p, on) => run(client.call("plugins.setFailClosed", { name, part: p.id, on }), data.put),
    keepIn: (p) => run(client.call("tools.keepInSandbox", { key: `plugin:${name}:${p.id}` }), data.reload),
    // A key kept or a sign-in done: the plugin is read again (a sign-in finishes in your browser; focus reads it too).
    access: { client, saved: data.reload },
  };
}

/**
 * Installing asks part by part (Plan 24 Task 6): the plugin is fetched and pinned with every part off; you pick the
 * parts here, and only Install turns them on. Cancel removes it again.
 */
export function InstallAsk(p: {
  client: IonClient;
  plugin: InstalledPlugin;
  agents: HarnessInfo[];
  data: PluginsData;
  done: () => void;
}) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, run, clear] = useCallError();
  const k = p.plugin;
  const rows = rowsOf(k.parts);
  const acts: PartActs = { turn: (parts, on) => setPicked((s) => toggled(s, parts, on)) };
  const on = rows.filter((r) => r.parts.some((x) => picked.has(x.id))).length;
  const install = () =>
    run(turnOnPicked(p.client, k, picked), (next) => {
      p.data.put(next);
      p.done();
    });
  const cancel = () => run(p.client.call("plugins.remove", { name: k.name }), () => p.done());
  return (
    <>
      {rows.map((r) => (
        <PartRow
          key={r.key}
          row={{ ...r, parts: r.parts.map((x) => ({ ...x, on: picked.has(x.id) })) }}
          agents={p.agents}
          acts={acts}
        />
      ))}
      <ErrorLine error={error} onClear={clear} />
      <InstallBar commit={k.commit} on={on} all={rows.length} cancel={cancel} install={install} />
    </>
  );
}

/** The ids picked, with these parts in or out. */
function toggled(s: Set<string>, parts: PluginPart[], on: boolean): Set<string> {
  const next = new Set(s);
  for (const x of parts) {
    if (on) next.add(x.id);
    else next.delete(x.id);
  }
  return next;
}

/** Turns on the parts you picked (a moving one: your pick is the yes), one by one; the last answer. */
async function turnOnPicked(client: IonClient, k: InstalledPlugin, picked: Set<string>) {
  let last = k;
  for (const x of k.parts.filter((y) => picked.has(y.id)))
    last = await client.call("plugins.setPart", { name: k.name, part: x.id, on: true, confirm: true });
  return last;
}

/** The commit it's pinned to, how many parts you picked, Cancel and Install. */
function InstallBar(p: { commit: string; on: number; all: number; cancel: () => void; install: () => void }) {
  return (
    <div className="srow inst">
      <span className="g">
        <span className="mono" title="Pinned commit">
          {p.commit.slice(0, 7)}
        </span>
        {" · "}
        <span>
          {p.on} of {p.all} on
        </span>
      </span>
      <button className="btn" type="button" onClick={p.cancel}>
        Cancel
      </button>
      <button className="btn pri" type="button" onClick={p.install}>
        Install
      </button>
    </div>
  );
}

/** One plugin part on another tab, as the lab's plugElse: which plugin (the puzzle), and the same switch. */
function ElseRow(p: {
  client: IonClient;
  k: InstalledPlugin;
  x: PluginPart;
  agents: HarnessInfo[];
  data: PluginsData;
}) {
  const [error, run, clear] = useCallError();
  return (
    <>
      <PartRow
        row={{ key: p.x.id, parts: [p.x] }}
        agents={p.agents}
        acts={partActs(p.client, p.k.name, p.data, run)}
        plugin={p.k.name}
        flat
      />
      <ErrorLine error={error} onClear={clear} />
    </>
  );
}

/**
 * Plugins' parts of one kind for the Connections or Skills tab (Plan 24 Task 6, the lab's plugElse): their servers under
 * Connections, their skills under Skills, each saying which plugin.
 */
export function pluginRowsOf(
  kind: PluginPartKind,
  o: { client: IonClient; agents: HarnessInfo[]; data: PluginsData },
) {
  return (o.data.list ?? []).flatMap((k) =>
    k.parts
      .filter((x) => x.kind === kind)
      .map((x) => (
        <ElseRow key={`${k.name}:${x.id}`} client={o.client} k={k} x={x} agents={o.agents} data={o.data} />
      )),
  );
}

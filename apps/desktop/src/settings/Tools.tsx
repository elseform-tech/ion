import type { IonClient } from "@ion/client/browser";
import { Blocks, BookOpen, FileCog, type LucideIcon, PlugZap, Puzzle, Webhook } from "@ion/design-system";
import { type ReactNode, useState } from "react";
import type { ToolsAt } from "../goto.js";
import type { ToolsInfo } from "@ion/schema";
import { type Run, useCallError } from "../callError.js";
import { CANT_OPEN } from "../opener.js";
import { IconTabs } from "./IconTabs.js";
import { OpenPath } from "./OpenPath.js";
import type { SettingsData } from "./data.js";
import { usePlugins } from "./plugins-data.js";
import { pluginRowsOf } from "./plugins-install.js";
import { PluginsBar, PluginsTab, type PlugView } from "./plugins-tab.js";
import { IonTools, type Whose, WhoseChips } from "./tools-own.js";
import { type ImportData, useImports, useTools } from "./tools-data.js";
import { Connections } from "./ToolsConnections.js";
import { ImportAll, ImportLines } from "./ToolsImport.js";
import { ErrorLine, HeadMark } from "./marks.js";
import { Hooks } from "./ToolsHooks.js";
import { Skills } from "./ToolsSkills.js";
import { Switch } from "./Switch.js";

type Tab = "mcp" | "skills" | "plugins" | "hooks";
/**
 * By kind (the user, 2026-11-21): Connections, Skills, Plugins, then Hooks (ion's own). What's allowed past ion's
 * sandbox is in each chat's side panel, never here (the user, 2026-11-29).
 */
const TABS: [Tab, string, LucideIcon][] = [
  ["mcp", "Connections", PlugZap],
  ["skills", "Skills", BookOpen],
  ["plugins", "Plugins", Puzzle],
  ["hooks", "Hooks", Webhook],
];

/** Connections: what Import would bring in, a call that failed, then the servers. */
function McpTab(p: {
  client: IonClient;
  data: SettingsData;
  info: ToolsInfo | null;
  set: (t: ToolsInfo) => void;
  at: string | null;
  imports: ImportData;
  run: Run;
  error: string | null;
  clear: () => void;
  whose: Whose;
  extra: ReactNode[];
}) {
  return (
    <>
      <ErrorLine error={p.error} onClear={p.clear} />
      <ImportLines data={p.imports} run={p.run} />
      {p.info && (
        <Connections
          client={p.client}
          agents={p.data.harnesses}
          info={p.info}
          set={p.set}
          at={p.at}
          whose={p.whose}
          extra={p.extra}
        />
      )}
    </>
  );
}

/** The Plugins tab's state: ion's plugins (Hooks, Skills and Connections show their parts too), Installed or Discover, Add. */
function usePluginsUi(client: IonClient) {
  const plugins = usePlugins(client);
  const [view, setView] = useState<PlugView>("installed");
  const [adding, setAdding] = useState(false);
  return { plugins, view, setView, adding, setAdding };
}
type PluginsUi = ReturnType<typeof usePluginsUi>;

/** What Hooks shows of the plugins: their hooks, and the agents a hook can't fully run on by name. */
const hooksOf = (ui: PluginsUi, data: SettingsData) => ({ plugins: ui.plugins, agents: data.harnesses });

/** Hooks, Skills or Plugins, once the list is read. */
function OtherTabs(p: {
  tab: Tab;
  client: IonClient;
  info: ToolsInfo;
  set: (t: ToolsInfo) => void;
  at: ToolsAt | null;
  data: SettingsData;
  whose: Whose;
  ui: PluginsUi;
}) {
  const { client, info, set, data, ui } = p;
  const atName = (kind: ToolsAt["kind"]) => (p.at?.kind === kind ? p.at.name : null);
  if (p.tab === "hooks")
    return <Hooks {...{ client, info, set }} {...hooksOf(ui, data)} at={atName("hook")} />;
  if (p.tab === "skills") {
    const extra = pluginRowsOf("skill", { client, agents: data.harnesses, data: ui.plugins });
    return (
      <Skills
        client={client}
        info={info}
        set={set}
        at={atName("skill")}
        data={data}
        whose={p.whose}
        extra={extra}
      />
    );
  }
  if (p.tab !== "plugins") return null;
  return (
    <PluginsTab
      {...{ client, info, agents: data.harnesses, whose: p.whose, data: ui.plugins }}
      {...{ view: ui.view, adding: ui.adding, setAdding: ui.setAdding }}
    />
  );
}

/** Hooks are ion's; Discover lists catalogs, not anyone's tools: no Whose chips there (the lab). */
const chipsOn = (tab: Tab, view: PlugView) => tab !== "hooks" && !(tab === "plugins" && view === "discover");

/**
 * What Connections can't read (mcp.json, the keychain, an agent's config): one marker by the tab's buttons, each line
 * on hover, never lines left above the list (the user, 2026-11-29).
 */
const connectionProblems = (info: ToolsInfo, imports: ImportData): string[] => [
  ...(info.mcpProblem ? [info.mcpProblem] : []),
  ...(info.keychainProblem ? [info.keychainProblem] : []),
  ...(imports.imports?.problems ?? []),
];

/**
 * "Use ion's tools" (the user, 2026-11-29): one switch for every agent's chats, on by default, by the tabs. Off, the
 * lists dim: none of them reaches a chat (ion's own tools, its gate and sandbox stay).
 */
function useIonTools(client: IonClient, data: SettingsData) {
  const [error, run, clear] = useCallError();
  const [on, setOn] = useState<boolean | null>(null);
  const shown = on ?? data.settings?.ionTools ?? true;
  const toggle = (
    <span className="swl" title="Use ion's tools">
      <Blocks />
      <Switch
        label="Use ion's tools"
        on={shown}
        onPick={(v) => {
          setOn(v);
          run(client.call("settings.set", { patch: { ionTools: v } }), () => data.reload());
        }}
      />
    </span>
  );
  return { on: shown, toggle, error: <ErrorLine error={error} onClear={clear} /> };
}

const TAB_OF: Record<ToolsAt["kind"], Tab> = { mcp: "mcp", hook: "hooks", skill: "skills" };

/**
 * Settings → Tools, as the lab's renderTools: Connections, Skills, Plugins and Hooks; under them (Hooks are ion's) chips
 * for whose. `at`: the
 * row a chat's link opened (its tab first).
 */
export function Tools({ client, data, at }: { client: IonClient; data: SettingsData; at?: ToolsAt | null }) {
  const { info, set } = useTools(client);
  const imports = useImports(client, set);
  const [importError, runImport, clearImport] = useCallError();
  const [tab, setTab] = useState<Tab>(at ? TAB_OF[at.kind] : "mcp");
  const atName = (kind: ToolsAt["kind"]) => (at?.kind === kind ? at.name : null);
  const [cantOpen, setCantOpen] = useState(false);
  const [whose, setWhose] = useState<Whose>("all");
  const ui = usePluginsUi(client);
  const { plugins } = ui;
  const chips = chipsOn(tab, ui.view);
  const ion = useIonTools(client, data);
  return (
    <IonTools.Provider value={ion.on}>
      <div className={ion.on ? undefined : "ionoff"}>
        <div className="tabs2">
          <IconTabs label="Tools" tabs={TABS} tab={tab} onPick={setTab} />
          {tab === "plugins" && (
            <PluginsBar view={ui.view} setView={ui.setView} adding={ui.adding} setAdding={ui.setAdding} />
          )}
          {tab === "mcp" && info && (
            <>
              <HeadMark lines={connectionProblems(info, imports)} />
              <ImportAll data={imports} />
              <OpenPath path={info.mcpFile} name="Open config file" icon={FileCog} onFail={setCantOpen} />
            </>
          )}
          {ion.toggle}
        </div>
        {ion.error}
        {chips && <WhoseChips whose={whose} agents={data.harnesses} onPick={setWhose} />}
        {tab === "mcp" && (
          <McpTab
            {...{ client, data, info, set }}
            at={atName("mcp")}
            imports={imports}
            run={runImport}
            {...{ whose, error: cantOpen ? CANT_OPEN : importError }}
            clear={() => {
              setCantOpen(false);
              clearImport();
            }}
            extra={pluginRowsOf("mcp", { client, agents: data.harnesses, data: plugins })}
          />
        )}
        {info && <OtherTabs {...{ tab, client, info, set, data, whose, ui }} at={at ?? null} />}
      </div>
    </IonTools.Provider>
  );
}

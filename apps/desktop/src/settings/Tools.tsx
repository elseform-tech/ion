import { AppActions } from "./AppActions.js";
import { AppHooks } from "./AppHooks.js";
import { Setup } from "./plugins-install.js";
import { usePlugins } from "./plugins-data.js";
import { Installed, OpenParts } from "./ToolsPlugins.js";
import type { InstalledPlugin, PluginPart, ToolsInfo } from "@ion/schema";
import { AppCatalog, useSwitchFocus, pendingPreset, presets } from "./AppCatalog.js";
import type { IonClient } from "@ion/client/browser";
import { Spinner, Blocks, FileCog, Plus } from "@ion/design-system";
import { useState, useEffect } from "react";
import type { ToolsAt } from "../goto.js";

import { useCallError, why } from "../callError.js";
import { CANT_OPEN } from "../opener.js";
import { OpenPath } from "./OpenPath.js";
import type { SettingsData } from "./data.js";
import { IonTools } from "./tools-own.js";
import { useTools } from "./tools-data.js";
import { AccessFields, Needs, useAccess } from "./server-access.js";
import { Connections } from "./ToolsConnections.js";
import { ErrorLine, HeadMark } from "./marks.js";
import { Switch } from "./Switch.js";

function useIonTools(client: IonClient, data: SettingsData) {
  const [error, run, clear] = useCallError();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = on ?? data.settings?.ionTools ?? true;
  const toggle = (
    <span className="swl" title="Use connected apps">
      <Blocks />
      <Switch
        label="Use connected apps"
        on={shown}
        disabled={busy}
        onPick={(v) => {
          setBusy(true);
          run(
            client.call("settings.set", { patch: { ionTools: v } }).finally(() => setBusy(false)),
            () => {
              setOn(v);
              data.reload();
            },
          );
        }}
      />
    </span>
  );
  return { on: shown, toggle, error: <ErrorLine error={error} onClear={clear} /> };
}

const markCategory = (mark?: string) => presets.find(([, id]) => id === mark)?.[2] ?? "Other";
const categoryOf = (k: Pick<InstalledPlugin, "source">) =>
  presets.find(([, id]) => k.source === "builtin:" + id)?.[2] ??
  (k.source.startsWith("chat:") ? k.source.slice(5) : "Other");

type Props = {
  client: IonClient;
  data: SettingsData;
  at?: ToolsAt | null;
  create?: () => void;
};
type Match = ReturnType<typeof useFilter>["matches"];
type RowsProps = Props & {
  info: ToolsInfo;
  matches: Match;
  plugins: ReturnType<typeof usePlugins>;
  set: (t: ToolsInfo) => void;
  focus?: string | undefined;
};

function Details({ client, data, info, matches, plugins, set, focus }: RowsProps) {
  return (
    <>
      <Installed
        focus={focus}
        client={client}
        info={{
          ...info,
          own: { ...info.own, plugins: info.own.plugins.filter((x) => matches(x.name, "Other")) },
        }}
        agents={data.harnesses}
        whose="all"
        data={{ ...plugins, list: plugins.list?.filter((k) => matches(k.name, categoryOf(k))) ?? null }}
      />
      <Connections
        client={client}
        agents={data.harnesses}
        info={{
          ...info,
          mcp: info.mcp.filter((s) => matches(s.id, markCategory(s.mark))),
        }}
        set={set}
        whose="ion"
        at={focus ?? null}
      />
    </>
  );
}

type ManageProps = {
  client: IonClient;
  data: SettingsData;
  name: string;
  connection: boolean;
  refresh: () => void;
};
function ManageConnection({ client, name, refresh }: ManageProps) {
  const [info, set] = useState<ToolsInfo | null>(null);
  const [error, fail] = useState<string | null>(null);
  useEffect(() => {
    void client.call("tools.list", {}).then(set, (e) => fail(why(e)));
  }, [client]);
  const access = useAccess<ToolsInfo>(client, name, (v) => {
    set(v);
    refresh();
  });
  if (error) return <p>{error}</p>;
  if (!info) return <Spinner label="Checking access" />;
  const server = info.mcp.find((s) => s.id === name);
  if (!server) return null;
  return (
    <>
      <h5>MCP</h5>
      <div className="app-line">
        {server.on ? <AppActions client={client} label={name} name={name} /> : <span>{name}</span>}
        <span className="sp" />
        <Needs
          needs={server.needs}
          onSignIn={() => void access.signIn()}
          onKey={() => access.setOpen(access.open === "key" ? null : "key")}
        />
      </div>
      <AccessFields
        open={access.open}
        missing={server.missing ?? []}
        saveKeys={access.saveKeys}
        signIn={access.signIn}
      />
      <ErrorLine error={access.error} onClear={access.clear} />
    </>
  );
}
function Manage(props: ManageProps) {
  if (props.connection) return <ManageConnection {...props} />;
  return <ManagePlugin {...props} />;
}
function ManagePlugin({ client, name, data, refresh }: ManageProps) {
  const plugins = usePlugins(client, true);
  const [reviewing, setReviewing] = useState<PluginPart | null>(null);
  const [problem, run, clear] = useCallError();
  const plugin = plugins.list?.find((k) => k.name === name);
  if (plugins.failed || (!plugin && plugins.list))
    return (
      <button type="button" className="btn sm" onClick={plugins.reload}>
        Retry access
      </button>
    );
  if (!plugin) return <Spinner label="Checking access" />;
  return (
    <>
      <OpenParts
        compact
        plugin={plugin}
        agents={data.harnesses}
        client={client}
        data={{
          ...plugins,
          put: (k) => {
            plugins.put(k);
            refresh();
          },
        }}
        {...{ run, reviewing, setReviewing }}
      />
      <ErrorLine error={problem} onClear={clear} />
    </>
  );
}

function useAppState({ client, data, at, create }: Props) {
  const { info, set } = useTools(client);
  const plugins = usePlugins(client, !!info && !info.previewApps);
  const ion = useIonTools(client, data);
  const [error, setError] = useState<string | null>(null);
  const [focus, select] = useState(at?.name);
  const [choice, tab] = useState<boolean>();
  const discover =
    choice ??
    ((!at?.name && !!info?.previewApps?.some(pendingPreset)) ||
      (info?.previewApps?.length === 0 && !info.mcp.length));
  const [setup, stage] = useState<{ name: string; switching?: boolean } | null>(null);
  const { busy, add } = useInstall(
    client,
    setError,
    (k) => {
      const pending = !k.parts.some((x) => x.id === "mcp:" + k.name && x.on && !x.needs && !x.setup);
      if (info?.previewApps)
        set({
          ...info,
          previewApps: [
            ...info.previewApps.filter((p) => p.name !== k.name),
            { name: k.name, source: k.source, setup: pending, parts: k.parts },
          ],
        });
      else plugins.put(k);
      tab(true);
      stage(pending ? { name: k.name } : null);
    },
    set,
  );
  const { matches, toolbar } = useFilter(create, ion.on);
  const done = () => {
    stage(null);
    void client.call("tools.list", { browse: true }).then(set, (e) => setError(why(e)));
  };
  const change = (v: boolean) => {
    stage(null);
    select(undefined);
    tab(v);
  };
  return {
    data: { info, set, plugins, ion, error, setError, focus },
    actions: { discover, setup, stage, busy, add, matches, toolbar, done, change },
  };
}
function presetHash(info: ToolsInfo | null, name: string) {
  return info?.previewApps
    ?.find((k) => k.source === "builtin:" + name)
    ?.parts?.find((p) => p.id === "mcp:" + name)?.hash;
}
function useApps(props: Props) {
  const { client, data } = props;
  const state = useAppState(props);
  const { info, set, plugins, ion, error, setError, focus } = state.data;
  const { discover, setup, stage, busy, add, matches, toolbar, done, change } = state.actions;
  useSwitchFocus(setup);
  const body = () => {
    if (setup)
      return (
        <Setup
          registered={!!info?.githubOAuth}
          hash={presetHash(info, setup.name)}
          switching={!!setup.switching}
          client={client}
          name={setup.name}
          done={done}
        />
      );
    if (!info) return <progress aria-label="Loading apps" />;
    if (info.previewApps || discover)
      return (
        <AppCatalog
          key={String(discover)}
          {...{ client, info, matches, discover, busy, add }}
          setup={(name, switching = false) => {
            setError(null);
            stage({ name, switching });
          }}
          refresh={done}
          initial={focus}
          manage={(a) => (
            <Manage client={client} data={data} name={a.name} connection={!!a.connection} refresh={done} />
          )}
        />
      );
    return <Details {...{ client, data, info, set, plugins, matches, focus }} />;
  };
  return {
    body,
    info,
    error,
    setError,
    ion,
    discover,
    toolbar: setup ? null : toolbar,
    change,
    installing: !!setup || !!busy,
  };
}

export function Tools(props: Props) {
  const { body, info, error, setError, ion, discover, toolbar, change, installing } = useApps(props);
  const [hooks, showHooks] = useState(false);
  const appsTab = discover ? "Discover" : "Installed";
  const current = hooks ? "Hooks" : appsTab;
  return (
    <IonTools.Provider value={ion.on}>
      <div className={ion.on ? undefined : "ionoff"}>
        <div className="tabs2">
          <div className="app-tabs">
            {["Discover", "Installed", "Hooks"].map((label) => (
              <button
                type="button"
                key={label}
                className={current === label ? "on" : ""}
                aria-pressed={current === label}
                disabled={installing}
                onClick={() => {
                  showHooks(label === "Hooks");
                  change(label === "Discover");
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="sp" />
          <Config info={info} setError={setError} />
          {ion.toggle}
        </div>
        {!hooks && toolbar && <div className="tabs2">{toolbar}</div>}
        {ion.error}
        <ErrorLine error={error} onClear={() => setError(null)} />
        {hooks ? <AppHooks client={props.client} apps={info?.previewApps ?? []} /> : body()}
      </div>
    </IonTools.Provider>
  );
}
function useFilter(create?: () => void, enabled = true) {
  const [query, search] = useState("");
  const [category, filter] = useState("All");
  const matches = (name: string, group: string) =>
    name.toLowerCase().includes(query.trim().toLowerCase()) && (category === "All" || category === group);
  return {
    matches,
    toolbar: (
      <>
        <input
          className="fin"
          type="search"
          aria-label="Search apps"
          placeholder="Search apps"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <select aria-label="Category" value={category} onChange={(e) => filter(e.target.value)}>
          {["All", "Development", "Browser", "Productivity", "Other"].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <button
          className="ib"
          type="button"
          aria-label="Add app"
          title={enabled ? "Add app" : "Turn on Connected Apps first"}
          disabled={!enabled}
          onClick={create}
        >
          <Plus />
        </button>
      </>
    ),
  };
}
function useInstall(
  client: IonClient,
  setError: (s: string | null) => void,
  installed: (k: InstalledPlugin) => void,
  refresh: (info: ToolsInfo) => void,
) {
  const [busy, wait] = useState<string | null>(null);
  const add = async (id: string) => {
    if (busy) return;
    wait(id);
    setError(null);
    try {
      const k = await client.call("plugins.add", { source: "builtin:" + id });
      if (k?.parts) installed(k);
    } catch (e) {
      setError(why(e));
      // A refused saved credential can leave an inactive package behind.
      await client.call("tools.list", { browse: true }).then(refresh, () => {});
    } finally {
      wait(null);
    }
  };
  return { busy, add };
}

function Config({
  info,
  setError,
}: {
  info: ReturnType<typeof useTools>["info"];
  setError: (s: string) => void;
}) {
  return (
    <>
      {" "}
      {info && (
        <>
          <HeadMark lines={[info.mcpProblem, info.keychainProblem].filter((x): x is string => !!x)} />
          <OpenPath
            path={info.mcpFile}
            name="Open config file"
            icon={FileCog}
            onFail={() => setError(CANT_OPEN)}
          />
        </>
      )}
    </>
  );
}

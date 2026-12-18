import { usePlugins } from "./plugins-data.js";
import { Installed } from "./ToolsPlugins.js";
import type { InstalledPlugin } from "@ion/schema";
import { AppMark } from "./tools-parts.js";
import type { IonClient } from "@ion/client/browser";
import { Blocks, FileCog, Plus } from "@ion/design-system";
import { useState } from "react";
import type { ToolsAt } from "../goto.js";

import { useCallError, why } from "../callError.js";
import { CANT_OPEN } from "../opener.js";
import { OpenPath } from "./OpenPath.js";
import type { SettingsData } from "./data.js";
import { IonTools } from "./tools-own.js";
import { useTools } from "./tools-data.js";
import { Connections } from "./ToolsConnections.js";
import { ErrorLine, HeadMark } from "./marks.js";
import { Switch } from "./Switch.js";

function useIonTools(client: IonClient, data: SettingsData) {
  const [error, run, clear] = useCallError();
  const [on, setOn] = useState<boolean | null>(null);
  const shown = on ?? data.settings?.ionTools ?? true;
  const toggle = (
    <span className="swl" title="Use connected apps">
      <Blocks />
      <Switch
        label="Use connected apps"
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

const presets = [
  ["GitHub", "github", "Development"],
  ["Playwright", "playwright", "Browser"],
] as const;
const markCategory = (mark?: string) => presets.find(([, id]) => id === mark)?.[2] ?? "Other";
const categoryOf = (k: InstalledPlugin) =>
  presets.find(([, id]) => k.source === "builtin:" + id)?.[2] ??
  (k.source.startsWith("chat:") ? k.source.slice(5) : "Other");

type Props = {
  client: IonClient;
  data: SettingsData;
  at?: ToolsAt | null;
  create?: () => void;
};
export function Tools({ client, data, at, create }: Props) {
  const { info, set } = useTools(client);
  const plugins = usePlugins(client);
  const ion = useIonTools(client, data);
  const [error, setError] = useState<string | null>(null);
  const { busy, add, asking, setAsking } = useInstall(client, plugins, setError);
  const { matches, toolbar } = useFilter(create);
  return (
    <IonTools.Provider value={ion.on}>
      <div className={ion.on ? undefined : "ionoff"}>
        <div className="tabs2">
          {toolbar}
          <Config info={info} setError={setError} />
          {ion.toggle}
        </div>
        {ion.error}
        <ErrorLine error={error} onClear={() => setError(null)} />
        {info && (
          <>
            <Presets {...{ info, plugins, matches, busy, add }} />
            <Installed
              {...{ asking, setAsking }}
              focus={at?.name}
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
              at={at?.kind === "mcp" ? at.name : null}
            />
          </>
        )}
      </div>
    </IonTools.Provider>
  );
}
function useFilter(create?: () => void) {
  const [query, search] = useState("");
  const [category, filter] = useState("All");
  const matches = (name: string, group: string, installed = true) =>
    name.toLowerCase().includes(query.trim().toLowerCase()) &&
    (category === "All" || category === group || (category === "Installed" && installed));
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
          {["All", "Installed", "Development", "Browser", "Productivity", "Other"].map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <button className="ib" type="button" aria-label="Add app" title="Add app" onClick={create}>
          <Plus />
        </button>
      </>
    ),
  };
}
function Presets({
  info,
  plugins,
  matches,
  busy,
  add,
}: {
  info: import("@ion/schema").ToolsInfo;
  plugins: ReturnType<typeof usePlugins>;
  matches: ReturnType<typeof useFilter>["matches"];
  busy: boolean;
  add: (id: string) => Promise<void>;
}) {
  return (
    <>
      {presets
        .filter(
          ([label, id, group]) =>
            matches(label, group, false) &&
            !info.mcp.some((s) => s.id.toLowerCase() === id) &&
            !plugins.list?.some((k) => k.name.toLowerCase() === id),
        )
        .map(([label, id]) => (
          <div key={id} className="trow">
            <span className="ti">
              <AppMark name={id} />
            </span>
            <span className="tname">{label}</span>
            <button
              type="button"
              className="ib"
              title={"Add " + label}
              aria-label={"Add " + label}
              disabled={busy}
              onClick={() => void add(id)}
            >
              <Plus />
            </button>
          </div>
        ))}
    </>
  );
}

function useInstall(
  client: IonClient,
  plugins: ReturnType<typeof usePlugins>,
  setError: (s: string | null) => void,
) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<InstalledPlugin | null>(null);

  const add = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const k = await client.call("plugins.add", { source: "builtin:" + id });
      if (k?.parts) {
        plugins.put(k);
        setAsking(k);
      }
    } catch (e) {
      setError(why(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, add, asking, setAsking };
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

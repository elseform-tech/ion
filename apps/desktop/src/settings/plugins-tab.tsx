import type { IonClient } from "@ion/client/browser";
import { Compass, PackageCheck, Plus, Spinner, X } from "@ion/design-system";
import type { HarnessInfo, InstalledPlugin, ToolsInfo } from "@ion/schema";
import { useState } from "react";
import { useCallError, useFetching } from "../callError.js";
import { IconTabs } from "./IconTabs.js";
import { Discover, isLocal } from "./plugins-discover.js";
import { type PluginsData, useCatalogs } from "./plugins-data.js";
import type { Whose } from "./tools-own.js";
import { Installed } from "./ToolsPlugins.js";
import { ErrorLine } from "./marks.js";

/** Installed or Discover, beside the kind tabs (the lab's Plugins seg). */
export type PlugView = "installed" | "discover";

/** In the tabs row: Installed or Discover, then Add from URL (a plugin) or Add catalog. */
export function PluginsBar(p: {
  view: PlugView;
  setView: (v: PlugView) => void;
  adding: boolean;
  setAdding: (a: boolean) => void;
}) {
  const add = p.view === "discover" ? "Add catalog" : "Add from URL";
  return (
    <>
      <IconTabs
        label="Plugins"
        tabs={[
          ["installed", "Installed", PackageCheck],
          ["discover", "Discover", Compass],
        ]}
        tab={p.view}
        onPick={(v) => {
          p.setView(v);
          p.setAdding(false);
        }}
      />
      <button
        className="ib"
        type="button"
        title={add}
        aria-label={add}
        onClick={() => p.setAdding(!p.adding)}
      >
        <Plus />
      </button>
    </>
  );
}

/** A plugin's or a catalog's URL, added on Enter or Add. */
function AddUrl(p: {
  what: "Plugin URL" | "Catalog URL";
  add: (url: string) => void;
  close: () => void;
  error: string | null;
  clear: () => void;
  fetching: boolean;
}) {
  const [url, setUrl] = useState("");
  return (
    <div className="group">
      <div className="srow">
        <input
          className="fin mono"
          placeholder={p.what}
          aria-label="URL"
          spellCheck={false}
          autoFocus
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && url.trim() && !p.fetching) p.add(url.trim());
            if (e.key === "Escape") p.close();
          }}
        />
        {p.fetching ? (
          <Spinner label="Fetching" />
        ) : (
          <button className="btn" type="button" disabled={!url.trim()} onClick={() => p.add(url.trim())}>
            Add
          </button>
        )}
        <button className="ib" type="button" title="Close" aria-label="Close" onClick={p.close}>
          <X />
        </button>
      </div>
      <ErrorLine error={p.error} onClear={p.clear} />
    </div>
  );
}

/** Settings → Tools → Plugins (Plan 24 Task 6): Installed or Discover, and what Add opened. */
export function PluginsTab(p: {
  client: IonClient;
  info: ToolsInfo;
  agents: HarnessInfo[];
  whose: Whose;
  data: PluginsData;
  view: PlugView;
  adding: boolean;
  setAdding: (a: boolean) => void;
}) {
  const cats = useCatalogs(p.client);
  const [asking, setAsking] = useState<InstalledPlugin | null>(null);
  const [error, run0, clear] = useCallError();
  const [fetching, fetch] = useFetching(run0);
  const run = <T,>(call: Promise<T>, then: (r: T) => void) => fetch("url", call, then);
  const addPlugin = (source: string) =>
    run(p.client.call("plugins.add", { source, ...(isLocal(source) ? { local: true } : {}) }), (k) => {
      setAsking(k);
      p.setAdding(false);
    });
  const addCatalog = (source: string) =>
    run(p.client.call("plugins.addCatalog", { source, ...(isLocal(source) ? { local: true } : {}) }), () => {
      cats.reload();
      p.setAdding(false);
    });
  return (
    <>
      {p.adding && (
        <AddUrl
          what={p.view === "discover" ? "Catalog URL" : "Plugin URL"}
          add={p.view === "discover" ? addCatalog : addPlugin}
          close={() => p.setAdding(false)}
          error={error}
          clear={clear}
          fetching={!!fetching}
        />
      )}
      {p.view === "installed" ? (
        <Installed
          {...{ client: p.client, info: p.info, agents: p.agents, whose: p.whose, data: p.data }}
          {...{ asking, setAsking }}
        />
      ) : (
        <Discover client={p.client} agents={p.agents} plugins={p.data} cats={cats} />
      )}
    </>
  );
}

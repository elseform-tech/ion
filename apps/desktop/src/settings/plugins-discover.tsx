import type { IonClient } from "@ion/client/browser";
import { ChevronRight, Library, Puzzle, RefreshCw, Spinner, X } from "@ion/design-system";
import type { CatalogEntry, HarnessInfo, InstalledPlugin, PluginPartKind, SavedCatalog } from "@ion/schema";
import { type ReactNode, useEffect, useState } from "react";
import { type Run, useCallError, useFetching } from "../callError.js";
import type { CatalogsData, PluginsData } from "./plugins-data.js";
import { InstallAsk } from "./plugins-install.js";
import { ToolRow } from "./tools-parts.js";
import { Counts, shortSource } from "./ToolsPlugins.js";
import { ErrorLine, Mark } from "./marks.js";

/**
 * Settings → Tools → Plugins → Discover, as the lab's plugDiscover (Plan 24 Task 6): a search box and a category filter
 * (the user, 2026-11-28), a few well-known catalogs ion suggests (added only on your click, never vetted), then each
 * catalog you added, read at a commit. Install fetches a plugin pinned, every part off, and asks part by part.
 */

type Find = { q: string; cat: string };

/** A folder or a file:// URL: what you typed or added from this computer (`--local`). */
export const isLocal = (s: string) => s.startsWith("/") || s.startsWith("file://");

const matches = (e: CatalogEntry, f: Find) => {
  if (f.cat && e.category !== f.cat) return false;
  const q = f.q.trim().toLowerCase();
  return !q || [e.name, e.description ?? "", ...(e.keywords ?? [])].join(" ").toLowerCase().includes(q);
};

/** Its counts as parts, for the kinds column. */
const asParts = (c: CatalogEntry["counts"]) =>
  Object.entries(c ?? {}).flatMap(([kind, n]) =>
    Array.from({ length: n }, () => ({ kind: kind as PluginPartKind })),
  );

/** "lint-everything left out: why": the catalog's entries ion left out. */
const leftOut = (c: SavedCatalog) =>
  (c.notes ?? []).flatMap((n) => {
    const m = /^(.+?) left out: (.+)$/.exec(n);
    return m ? [{ name: m[1]!, why: m[2]! }] : [];
  });

function FindRow(p: { find: Find; set: (f: Find) => void; cats: string[] }) {
  return (
    <div className="group">
      <div className="srow find">
        <input
          className="fin"
          type="search"
          placeholder="Search"
          aria-label="Search plugins"
          value={p.find.q}
          onChange={(e) => p.set({ ...p.find, q: e.target.value })}
        />
        <select
          className="fin"
          aria-label="Category"
          value={p.find.cat}
          onChange={(e) => p.set({ ...p.find, cat: e.target.value })}
        >
          <option value="">All</option>
          {p.cats.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

function Suggested(p: { cats: CatalogsData; client: IonClient; run: Run }) {
  const [reading, fetch] = useFetching(p.run);
  if (!p.cats.suggested.length) return null;
  const add = (source: string) =>
    fetch(source, p.client.call("plugins.addCatalog", { source }), p.cats.reload);
  return (
    <div className="group">
      <div className="srow ev">
        <div className="g">Suggested</div>
      </div>
      {p.cats.suggested.map((c) => (
        <ToolRow
          key={c.source}
          icon={Library}
          name={c.name}
          line={
            <>
              <span className="part">{shortSource(c.source)}</span>
              <span className="part">{c.description}</span>
            </>
          }
          end={
            reading === c.source ? (
              <Spinner label="Fetching" />
            ) : (
              <button className="btn" type="button" onClick={() => add(c.source)}>
                Add
              </button>
            )
          }
        />
      ))}
    </div>
  );
}

type CatalogProps = {
  c: SavedCatalog;
  find: Find;
  client: IonClient;
  agents: HarnessInfo[];
  plugins: PluginsData;
  cats: CatalogsData;
  run: Run;
};

/**
 * A catalog's header: its name, where it's from, the commit it was read at, how many plugins (or how many a search
 * found); it opens and closes the catalog; read again, remove.
 */
function CatalogHead(p: CatalogProps & { open: boolean; toggle: () => void; found: number | null }) {
  const all = p.c.plugins.length;
  return (
    <div className={`srow ev cat${p.open ? " open" : ""}`}>
      <button className="g" type="button" aria-expanded={p.open} onClick={p.toggle}>
        <ChevronRight className="chev" />
        <Library />
        {p.c.name}
        <span className="s">{shortSource(p.c.source)}</span>
        <span className="s mono" title="Read at this commit">
          {p.c.commit.slice(0, 7)}
        </span>
        <span className="s n">{p.found === null ? `${all} plugins` : `${p.found} of ${all}`}</span>
      </button>
      <button
        className="ib"
        type="button"
        title="Check for a newer commit"
        aria-label="Check for a newer commit"
        onClick={() =>
          p.run(
            p.client.call("plugins.addCatalog", {
              source: p.c.source,
              ...(isLocal(p.c.source) ? { local: true } : {}),
            }),
            p.cats.reload,
          )
        }
      >
        <RefreshCw />
      </button>
      <button
        className="ib"
        type="button"
        title="Remove catalog"
        aria-label="Remove catalog"
        onClick={() => p.run(p.client.call("plugins.removeCatalog", { source: p.c.source }), p.cats.reload)}
      >
        <X />
      </button>
    </div>
  );
}

/** What Install asks for: its source, pin and folder; a folder of a catalog on this computer you added is as local. */
const addArgs = (e: CatalogEntry, catalog: string) => ({
  source: e.source,
  ...(e.commit ? { commit: e.commit } : {}),
  ...(e.path ? { path: e.path } : {}),
  // Tour, 2026-11-29: installing from a catalog you added from a folder said "needs --local".
  ...(e.source === catalog && isLocal(e.source) ? { local: true } : {}),
});

/** One of a catalog's plugins: what it is, its kinds, Installed or Install; installing asks part by part under it. */
function Entry(
  p: CatalogProps & {
    e: CatalogEntry;
    asking: InstalledPlugin | null;
    setAsking: (k: InstalledPlugin | null) => void;
  },
) {
  const { e } = p;
  const mine = p.asking?.name === e.name;
  const [fetching, fetch] = useFetching(p.run);
  const install = () => fetch(e.name, p.client.call("plugins.add", addArgs(e, p.c.source)), p.setAsking);
  let end: ReactNode = null;
  if ((p.plugins.list ?? []).some((k) => k.name === e.name)) end = <span className="s">Installed</span>;
  else if (fetching) end = <Spinner label="Fetching" />;
  else if (!mine)
    end = (
      <button className="btn" type="button" onClick={install}>
        Install
      </button>
    );
  return (
    <>
      <ToolRow
        icon={Puzzle}
        name={e.name}
        line={
          // Two lines at most, the rest on hover (tour, 2026-11-29: the official catalog's ran to six).
          e.description && (
            <span className="clamp" title={e.description}>
              {e.description}
            </span>
          )
        }
        mid={<Counts parts={asParts(e.counts)} />}
        end={end}
      />
      {mine && (
        <InstallAsk
          client={p.client}
          plugin={p.asking!}
          agents={p.agents}
          data={p.plugins}
          done={() => p.setAsking(null)}
        />
      )}
    </>
  );
}

/** A catalog: closed at first (the user, 2026-11-29: many catalogs stay short); a search opens it where it finds some. */
function Catalog(p: CatalogProps) {
  const [asking, setAsking] = useState<InstalledPlugin | null>(null);
  // Your click wins until the search changes; then a search opens it where it finds some.
  const [opened, setOpened] = useState<boolean | null>(null);
  useEffect(() => setOpened(null), [p.find.q, p.find.cat]);
  const filtered = !!(p.find.q || p.find.cat);
  const shown = p.c.plugins.filter((e) => matches(e, p.find));
  const open = asking !== null || (opened ?? (filtered && shown.length > 0));
  return (
    <div className="group">
      <CatalogHead
        {...p}
        open={open}
        toggle={() => setOpened(!open)}
        found={filtered ? shown.length : null}
      />
      {open && shown.map((e) => <Entry key={e.name} {...p} e={e} asking={asking} setAsking={setAsking} />)}
      {open &&
        !filtered &&
        leftOut(p.c).map((x) => (
          <ToolRow
            key={x.name}
            icon={Puzzle}
            name={x.name}
            dim
            marks={<Mark kind="cantRun" text={`Left out: ${x.why}`} />}
          />
        ))}
    </div>
  );
}

export function Discover(p: {
  client: IonClient;
  agents: HarnessInfo[];
  plugins: PluginsData;
  cats: CatalogsData;
}) {
  const [find, setFind] = useState<Find>({ q: "", cat: "" });
  const [error, run, clear] = useCallError();
  const cats = [
    ...new Set(p.cats.added.flatMap((c) => c.plugins.flatMap((e) => (e.category ? [e.category] : [])))),
  ].sort();
  return (
    <>
      <FindRow find={find} set={setFind} cats={cats} />
      <ErrorLine error={error} onClear={clear} />
      <Suggested cats={p.cats} client={p.client} run={run} />
      {p.cats.added.map((c) => (
        <Catalog
          key={c.source}
          c={c}
          find={find}
          client={p.client}
          agents={p.agents}
          plugins={p.plugins}
          cats={p.cats}
          run={run}
        />
      ))}
    </>
  );
}

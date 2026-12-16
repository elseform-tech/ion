import type { IonClient } from "@ion/client/browser";
import { ChevronRight, Ellipsis, Puzzle, RefreshCw, Trash2 } from "@ion/design-system";
import type {
  HarnessInfo,
  InstalledPlugin,
  OwnPluginInfo,
  PluginPart,
  PluginPartKind,
  ToolsInfo,
} from "@ion/schema";
import { Fragment, useRef, useState } from "react";
import { type Run, useCallError } from "../callError.js";
import { useDismiss } from "../chats/dismiss.js";
import { type PluginsData, partName, rowsOf } from "./plugins-data.js";
import { InstallAsk, partActs } from "./plugins-install.js";
import { KIND, PartRow, ReviewPanel, Tokens, Uses, Where } from "./plugins-part.js";
import { bundled, Faces, type Merged, merge, STATE, type Whose, whoseRows } from "./tools-own.js";
import { AppMark, ToolRow } from "./tools-parts.js";
import { ErrorLine, Mark } from "./marks.js";
import { toast } from "../toast.js";

/**
 * Settings → Tools → Plugins → Installed, as the lab's plugInstalled (Plan 24 Task 6): ion's plugins, each opening to
 * its parts with their switches, an update shown part by part before you take it; then the plugins your agents have
 * themselves, read-only, with "Use in all agents".
 */

const PLURAL: Record<PluginPartKind, string> = {
  skill: "skills",
  mcp: "MCP servers",
  hook: "hooks",
  command: "commands",
  agent: "subagents",
  "output-style": "output styles",
  other: "others",
};

/** Its parts by kind, each an icon and a count, named on hover. */
function Counts({ parts }: { parts: { kind: PluginPartKind }[] }) {
  const counts = new Map<PluginPartKind, number>();
  for (const x of parts) counts.set(x.kind, (counts.get(x.kind) ?? 0) + 1);
  return [...counts].map(([kind, n]) => {
    const [Icon, one] = KIND[kind];
    return (
      <span key={kind} className="kc" title={`${n} ${n === 1 ? one.toLowerCase() : PLURAL[kind]}`}>
        <Icon />
        {n}
      </span>
    );
  });
}

/** A plugin's menu: check for a newer commit now, Remove. */
function PluginMenu(p: { name: string; onCheck: () => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useDismiss(open, wrap, () => setOpen(false));
  const item = (label: string, Icon: typeof Trash2, act: () => void) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        setOpen(false);
        act();
      }}
    >
      <Icon />
      {label}
    </button>
  );
  return (
    <div className="tmore" ref={wrap} onClick={(e) => e.stopPropagation()}>
      <button
        className="ib"
        type="button"
        title="More"
        aria-label={`More for ${p.name}`}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis />
      </button>
      {open && (
        <div className="pmenu" role="menu">
          {item("Check for updates", RefreshCw, p.onCheck)}
          {item("Remove", Trash2, p.onRemove)}
        </div>
      )}
    </div>
  );
}

/** An update's changes, part by part (changed, new, removed), then Cancel or Update. */
function UpdateRows(p: {
  plugin: InstalledPlugin;
  agents: HarnessInfo[];
  cancel: () => void;
  update: () => void;
}) {
  const u = p.plugin.update!;
  const CHANGE = { changed: "Changed", new: "New", removed: "Removed" } as const;
  return (
    <>
      {u.parts.map((c) => {
        // A hook's event is in its id ("hook:Stop-2"): where it runs says when (tour, 2026-11-29: it said only "ion").
        const x = c.kind === "hook" ? { ...c, event: c.id.slice(5).replace(/-\d+$/, "") } : c;
        const [Icon, kind] = KIND[x.kind];
        return (
          <div key={x.id} className="trow sub">
            <span className="ti" title={kind}>
              <Icon />
            </span>
            <div>
              <span className="tname">{partName(x)}</span>
              <span className="chip">{CHANGE[x.change]}</span>
              <div className="s">
                {x.line && <span className="part">{x.line}</span>}
                <Uses uses={x.newUses ?? []} fresh />
                {x.change !== "removed" && <Tokens tokens={x.tokens} agents={p.agents} />}
              </div>
            </div>
            <span className="hsup">{x.change !== "removed" && <Where p={x} agents={p.agents} />}</span>
            <div className="acts2">{x.change !== "removed" && <span className="s">Starts off</span>}</div>
          </div>
        );
      })}
      <div className="srow inst">
        <span className="g mono">
          {p.plugin.commit.slice(0, 7)} → {u.commit.slice(0, 7)}
        </span>
        <button className="btn" type="button" onClick={p.cancel}>
          Cancel
        </button>
        <button className="btn pri" type="button" onClick={p.update}>
          Update
        </button>
      </div>
    </>
  );
}

/** Where it's from, short: "anthropics/claude-plugins-official" for a GitHub URL. */
const shortSource = (s: string) => s.replace(/^https:\/\/github\.com\//, "").replace(/\.git$/, "");

type RowProps = {
  plugin: InstalledPlugin;
  agents: HarnessInfo[];
  client: IonClient;
  data: PluginsData;
  run: Run;
};

const NEEDS_KEY = { kind: "key", text: "Needs a key" } as const;
const NEEDS_SIGN_IN = { kind: "signIn", text: "Needs sign-in" } as const;

/** The plugin's own row: name and chips, source and commit, kinds, Update, "n of m on", its menu, the chevron. */
function PluginHead(
  p: RowProps & { open: boolean; toggle: () => void; showUpdate: () => void; updating: boolean },
) {
  const k = p.plugin;
  const rows = rowsOf(k.parts);
  const on = rows.filter((r) => r.parts.some((x) => x.on)).length;
  const need = k.parts.find((x) => x.needs)?.needs;
  return (
    <div className={`trow plug${p.open ? " open" : ""}`} aria-expanded={p.open} onClick={p.toggle}>
      <span className="ti">
        {k.source === "builtin:github" || k.source === "builtin:playwright" ? (
          <AppMark name={k.name} />
        ) : (
          <Puzzle />
        )}
      </span>
      <div>
        <span className="tname" title={k.local ? k.source : undefined}>
          {k.name}
        </span>
        {k.parts.some((x) => x.changed) && <Mark kind="changed" text="Changed: open it to review" />}
        {k.update && <Mark kind="update" text="Update available" />}
        {need && <Mark {...(need === "key" ? NEEDS_KEY : NEEDS_SIGN_IN)} />}
        <div className="s">
          {/* A folder on this computer is a path: on the name's hover, not on the row (the user, 2026-11-30). */}
          {!k.local && <span className="part">{shortSource(k.source)}</span>}
          <span
            className="part mono"
            title={k.local ? "A folder on this computer: not pinned" : "Pinned commit"}
          >
            {k.commit.slice(0, 7)}
          </span>
        </div>
      </div>
      <SetupAction k={k} open={p.open} toggle={p.toggle} />
      <HeadActs {...p} on={on} all={rows.length} />
    </div>
  );
}

/** A plugin row's end: Update when one was found, "n of m on", its menu, the chevron. */
function HeadActs(p: RowProps & { showUpdate: () => void; on: number; all: number; updating: boolean }) {
  const k = p.plugin;
  return (
    <div className="acts2">
      {k.update && !p.updating && (
        <button
          className="btn"
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            p.showUpdate();
          }}
        >
          Update
        </button>
      )}
      <span className="s">
        {p.on} of {p.all} on
      </span>
      <PluginMenu
        name={k.name}
        onCheck={() => p.run(p.client.call("plugins.checkUpdates", {}), (all) => all.forEach(p.data.put))}
        onRemove={() =>
          p.run(p.client.call("plugins.remove", { name: k.name }), () => {
            p.data.drop(k.name);
            toast("Removed");
          })
        }
      />
      <ChevronRight className="chev" />
    </div>
  );
}

/** An open plugin's parts, a changed one's review under it; "Turn on as it is now" takes the hash it showed. */
function OpenParts(
  p: RowProps & { reviewing: PluginPart | null; setReviewing: (x: PluginPart | null) => void },
) {
  const k = p.plugin;
  const acts = { ...partActs(p.client, k.name, p.data, p.run), review: p.setReviewing };
  const turnOn = (id: string, hash: string) =>
    p.run(p.client.call("plugins.setPart", { name: k.name, part: id, on: true, hash }), p.data.put);
  return rowsOf(k.parts).map((r) => (
    <Fragment key={r.key}>
      <PartRow row={r} agents={p.agents} acts={acts} />
      {p.reviewing?.id === r.parts[0]!.id && (
        <ReviewPanel
          client={p.client}
          plugin={k.name}
          part={p.reviewing}
          commit={k.commit}
          done={(turn, review) => {
            p.setReviewing(null);
            if (turn && review) turnOn(r.parts[0]!.id, review.hash);
          }}
        />
      )}
    </Fragment>
  ));
}

/** A plugin: its row, then its parts when open (a changed one's review under it), or the update's changes. */
function PluginRow(p: RowProps & { initial?: boolean }) {
  const [open, setOpen] = useState(!!p.initial);
  const [upd, setUpd] = useState(false);
  const [reviewing, setReviewing] = useState<PluginPart | null>(null);
  const k = p.plugin;
  return (
    <>
      <PluginHead
        {...p}
        updating={upd}
        open={open && !upd}
        toggle={() => setOpen(!open)}
        showUpdate={() => setUpd(true)}
      />
      {upd && k.update && (
        <UpdateRows
          plugin={k}
          agents={p.agents}
          cancel={() => setUpd(false)}
          update={() =>
            p.run(p.client.call("plugins.update", { name: k.name }), (next) => {
              setUpd(false);
              p.data.put(next);
              toast("Updated");
            })
          }
        />
      )}
      {open && !upd && <OpenParts {...p} reviewing={reviewing} setReviewing={setReviewing} />}
    </>
  );
}

type OwnProps = {
  info: ToolsInfo;
  agents: HarnessInfo[];
  whose: Whose;
  mine: string[];
  use: Run;
  client: IonClient;
  put: (k: InstalledPlugin) => void;
};

/** A row's chip: "Also in ion" when ion has it too, else "Differs" when its agents have it set up differently. */
const chipOf = (twice: boolean, differs?: string) => {
  if (twice) return "Also in ion";
  return differs ? "Differs" : null;
};

/**
 * One of your agents' plugins: what it bundles. None of them loads in ion's chats (the user, 2026-11-29: a worker chat
 * gets what ion's Plugins page has on, nothing more): "Also in ion" when ion has it too (ion's copy is what runs), else
 * dimmed, with Use in all agents where ion can tell where it came from, or "Off in ion".
 */
function OwnPluginRow(p: OwnProps & { r: Merged<OwnPluginInfo> }) {
  const { r } = p;
  const first = p.info.own.plugins.find((y) => y.name === r.name && r.agents.includes(y.agent));
  const what = first ? bundled(first.bundles) : "";
  const line = what ? <span className="part">{what}</span> : null;
  const twice = p.mine.includes(r.name);
  // ion can find where a plugin came from only for Claude Code (its catalog list): the others offer nothing.
  const from = r.agents.includes("claude-code") ? "claude-code" : null;
  const use = () => p.use(p.client.call("plugins.useInAll", { agent: from!, name: r.name }), p.put);
  const end = from ? (
    <button className="btn" type="button" onClick={use}>
      Use in all agents
    </button>
  ) : (
    <span className="s">{STATE.off}</span>
  );
  return (
    <ToolRow
      icon={Puzzle}
      name={r.name}
      chip={chipOf(twice, r.differs)}
      line={line}
      dim={!twice}
      mid={<Faces who={r.agents} agents={p.agents} />}
      end={twice ? null : end}
    />
  );
}

/** The plugins your agents installed themselves: read-only; one ion has too says so, the rest offer ion's copy. */
function InYourAgents(p: OwnProps) {
  const items = p.info.own.plugins.map((x) => ({
    agent: x.agent,
    name: x.name,
    key: x.version ?? x.hash ?? "",
    item: x,
  }));
  const rows = whoseRows(merge(items, "Another version"), p.whose);
  if (!rows.length) return null;
  return (
    <div className="group">
      <div className="srow ev">
        <div className="g">In your agents</div>
      </div>
      {rows.map((r, i) => (
        <OwnPluginRow key={`${r.name}:${i}`} {...p} r={r} />
      ))}
    </div>
  );
}

/** Installed: ion's plugins (for All and ion), a plugin being added by URL, then your agents' own. */
type InstalledProps = {
  focus?: string;
  client: IonClient;
  info: ToolsInfo;
  agents: HarnessInfo[];
  whose: Whose;
  data: PluginsData;
  asking: InstalledPlugin | null;
  setAsking: (k: InstalledPlugin | null) => void;
};
export function Installed(p: InstalledProps) {
  const [error, run, clear] = useCallError();
  const list = (p.data.list ?? []).filter((k) => k.name !== p.asking?.name);
  const mine = p.whose === "all" || p.whose === "ion";
  return (
    <>
      <ErrorLine error={error} onClear={clear} />
      {p.asking && (
        <div className="group">
          <InstallAsk
            client={p.client}
            plugin={p.asking}
            agents={p.agents}
            data={p.data}
            done={() => p.setAsking(null)}
          />
        </div>
      )}
      {mine && list.length > 0 && (
        <div className="group">
          {list.map((k) => (
            <PluginRow
              initial={p.focus === k.name}
              key={k.name}
              plugin={k}
              agents={p.agents}
              client={p.client}
              data={p.data}
              run={run}
            />
          ))}
        </div>
      )}
      <InYourAgents
        info={p.info}
        agents={p.agents}
        whose={p.whose}
        mine={(p.data.list ?? []).map((k) => k.name)}
        use={run}
        client={p.client}
        put={p.data.put}
      />
    </>
  );
}

function SetupAction({ k, open, toggle }: { k: InstalledPlugin; open: boolean; toggle: () => void }) {
  return (
    <span className="hsup">
      {(k.parts.some((x) => x.needs) || k.parts.some((x) => x.setup)) && !open ? (
        <button
          type="button"
          className="btn"
          aria-label={"Finish setup for " + k.name}
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
        >
          Finish setup
        </button>
      ) : (
        <Counts parts={k.parts} />
      )}
    </span>
  );
}

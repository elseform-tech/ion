import { Ellipsis, Plus, Puzzle, ShieldCheck, Trash2, Webhook } from "@ion/design-system";
import type { HarnessInfo, HookGroup, HookInfo, HookLast, InstalledPlugin, PluginPart } from "@ion/schema";
import { useRef, useState } from "react";
import { useCallError } from "../callError.js";
import { useDismiss } from "../chats/dismiss.js";
import { relTime } from "../chats/live.js";
import { HOOK_EVENT_OF, type PluginsData } from "./plugins-data.js";
import { partActs } from "./plugins-install.js";
import { CantFully, Uses } from "./plugins-part.js";
import { Switch } from "./Switch.js";
import {
  OutsideMark,
  type Part,
  partOf,
  reread,
  short,
  stateOf,
  type TabProps,
  ToolRow,
} from "./tools-parts.js";
import { ErrorLine, Mark } from "./marks.js";
import { toast } from "../toast.js";

/** A hook's last run, in a few words: "Ran 2m ago", "Failed: exit 1", "Took too long". */
function lastOf(last: HookLast, now = new Date()): string {
  if (!last.ok) return last.code === null ? "Took too long" : `Failed: exit ${last.code}`;
  const when = relTime(last.at, now);
  if (when === "now") return "Ran just now";
  return /^\d/.test(when) && /[mh]$/.test(when) ? `Ran ${when} ago` : `Ran ${when}`;
}

/** A hook's menu: Remove. */
function HookMenu({ name, onRemove }: { name: string; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useDismiss(open, wrap, () => setOpen(false));
  return (
    <div className="tmore" ref={wrap}>
      <button
        className="ib"
        type="button"
        title="More"
        aria-label={`More for ${name}`}
        onClick={() => setOpen(!open)}
      >
        <Ellipsis />
      </button>
      {open && (
        <div className="pmenu" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onRemove();
            }}
          >
            <Trash2 />
            Remove
          </button>
        </div>
      )}
    </div>
  );
}

function HookRow({ h, part }: { h: HookInfo; part: Part }) {
  const [error, run, clear] = useCallError();
  const { client, set } = part;
  return (
    <>
      <ToolRow
        icon={Webhook}
        name={h.name}
        chip={stateOf(h, part.locked)}
        line={<code title={h.run}>{short(h.run)}</code>}
        {...(h.origin ? { origin: h.origin } : {})}
        at={part.at === h.name}
        end={
          <>
            {/* A last run that failed is a state that needs you: a mark (the user, 2026-11-29); one that worked, a quiet word. */}
            {h.last &&
              (h.last.ok ? (
                <span className="s">{lastOf(h.last)}</span>
              ) : (
                <Mark kind="alert" text={lastOf(h.last)} />
              ))}
            {h.outside && (
              <OutsideMark
                name={h.name}
                k={`hook:${h.id}`}
                level={h.outside}
                client={client}
                done={reread(part)}
              />
            )}
            <Switch
              label={h.name}
              on={h.on}
              onPick={(on) => run(client.call("tools.setOn", { kind: "hook", id: h.id, on }), set)}
            />
            <HookMenu
              name={h.name}
              onRemove={() =>
                run(client.call("tools.removeHook", { id: h.id }), (t) => {
                  set(t);
                  toast("Removed");
                })
              }
            />
          </>
        }
      />
      <ErrorLine error={error} onClear={clear} />
    </>
  );
}

/** A new hook on this event: its name and command, added on Enter. */
function AddHook({ g, part, onDone }: { g: HookGroup; part: Part; onDone: () => void }) {
  const [error, run, clear] = useCallError();
  const [name, setName] = useState("");
  const [cmd, setCmd] = useState("");
  const add = () =>
    run(part.client.call("tools.addHook", { name: name.trim(), event: g.event, run: cmd.trim() }), (t) => {
      part.set(t);
      onDone();
      toast("Added");
    });
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") add();
    if (e.key === "Escape") onDone();
  };
  return (
    <>
      <div className="srow">
        <input
          className="fin"
          aria-label="Name"
          placeholder="Name"
          value={name}
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={keys}
        />
        <input
          className="fin mono"
          aria-label="Command"
          placeholder="Command"
          spellCheck={false}
          value={cmd}
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={keys}
        />
      </div>
      <ErrorLine error={error} onClear={clear} />
    </>
  );
}

/**
 * A plugin's hook ion runs on this event (Plan 24 Task 6; the lab's plugHooks): by its plugin, its matcher and what it
 * uses, with the same switch as on the Plugins tab.
 */
type PluginHookProps = {
  k: InstalledPlugin;
  x: PluginPart;
  part: Part;
  plugins: PluginsData;
  agents: HarnessInfo[];
};
function PluginHook(p: PluginHookProps) {
  const [error, run, clear] = useCallError();
  const acts = partActs(p.part.client, p.k.name, p.plugins, run);
  const { x } = p;
  return (
    <>
      <ToolRow
        icon={Puzzle}
        name={p.k.name}
        chip={x.changed ? "Changed" : null}
        line={
          <>
            {x.matcher && <span className="part mono">{x.matcher}</span>}
            <Uses uses={x.uses} />
            <CantFully p={x} agents={p.agents} />
          </>
        }
        end={
          <>
            {x.outside && (
              <OutsideMark
                name={p.k.name}
                k={`plugin:${p.k.name}:${x.id}`}
                level={x.outside}
                client={p.part.client}
                done={p.plugins.reload}
              />
            )}
            <Switch label={p.k.name} on={x.on} disabled={!!x.changed} onPick={(on) => acts.turn([x], on)} />
          </>
        }
      />
      <ErrorLine error={error} onClear={clear} />
    </>
  );
}

/** The plugins' hooks ion runs on this event. */
const pluginHooksOn = (event: string, plugins?: PluginsData) =>
  (plugins?.list ?? []).flatMap((k) =>
    k.parts
      .filter((x) => x.kind === "hook" && x.runsIn === "ion" && HOOK_EVENT_OF[x.event ?? ""] === event)
      .map((x) => ({ k, x })),
  );

/** One event: its plain name and Add, ion's own hook on it (Auto-approval: built in, nothing to change), yours. */
function Event({
  g,
  part,
  plugins,
  agents,
}: {
  g: HookGroup;
  part: Part;
  plugins?: PluginsData;
  agents: HarnessInfo[];
}) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="srow ev">
        <div className="g">{g.name}</div>
        <button
          className="ib"
          type="button"
          title="Add"
          aria-label={`Add to ${g.name}`}
          onClick={() => setAdding(!adding)}
        >
          <Plus />
        </button>
      </div>
      {g.builtIn && <ToolRow icon={ShieldCheck} name={g.builtIn.name} chip="Built in" />}
      {pluginHooksOn(g.event, plugins).map(({ k, x }) => (
        <PluginHook key={`${k.name}:${x.id}`} {...{ k, x, part, agents }} plugins={plugins!} />
      ))}
      {g.hooks.map((h) => (
        <HookRow key={h.id} h={h} part={part} />
      ))}
      {adding && <AddHook g={g} part={part} onDone={() => setAdding(false)} />}
    </>
  );
}

/**
 * Settings → Tools → Hooks: every event, a chat's own (after a tool, before a message, a session's start, a turn's
 * end) and ion's, with or without hooks; plugins' hooks under theirs. `at`: the hook a chat's link opened.
 */
export function Hooks(p: TabProps & { plugins?: PluginsData; agents?: HarnessInfo[] }) {
  const part = partOf(p);
  return (
    <div className="group">
      {p.info.hooks.map((g) => (
        <Event
          key={g.event}
          g={g}
          part={part}
          agents={p.agents ?? []}
          {...(p.plugins ? { plugins: p.plugins } : {})}
        />
      ))}
    </div>
  );
}

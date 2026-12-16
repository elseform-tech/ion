import { Switch } from "./Switch.js";
import type { IonClient } from "@ion/client/browser";
import { Blocks, ChevronDown, ChevronRight, LogIn, ShieldCheck, Spinner, Trash2 } from "@ion/design-system";
import { type ToolsInfo } from "@ion/schema";
import { Instructions } from "./Instructions.js";
import { useState } from "react";
import { AppMark } from "./tools-parts.js";
import { why } from "../callError.js";
import { ErrorLine } from "./marks.js";

export const presets = [
  ["GitHub", "github", "Development"],
  ["Playwright", "playwright", "Browser"],
] as const;
type Package = NonNullable<ToolsInfo["previewApps"]>[number];
type App = {
  name: string;
  label: string;
  group: string;
  mark?: string | undefined;
  pkg?: Package;
  connection?: ToolsInfo["mcp"][number];
  available?: boolean;
  conflict?: boolean;
};
type CatalogProps = {
  client: IonClient;
  info: ToolsInfo;
  discover: boolean;
  matches: (name: string, group: string) => boolean;
  busy: string | null;
  add: (id: string) => Promise<void>;
  setup: (id: string) => void;
  refresh: () => void;
  manage: (app: App) => React.ReactNode;
  initial?: string | undefined;
};
function catalog(info: ToolsInfo, discover: boolean) {
  const apps: App[] = (info.previewApps ?? []).map((pkg) => {
    const preset = presets.find(([, id]) => pkg.source === "builtin:" + id);
    return {
      name: pkg.name,
      label: preset?.[0] ?? pkg.name,
      group: preset?.[2] ?? (pkg.source.startsWith("chat:") ? pkg.source.slice(5) : "Other"),
      mark: preset?.[1],
      pkg,
    };
  });
  for (const connection of info.mcp) {
    const preset = presets.find(([, id]) => id === connection.mark);
    apps.push({
      name: connection.id,
      label: connection.id,
      group: preset?.[2] ?? "Other",
      mark: connection.mark,
      connection,
    });
  }
  if (discover)
    for (const [label, name, group] of presets) {
      if (!apps.some((a) => a.mark === name))
        apps.push({
          name,
          label,
          mark: name,
          group,
          available: true,
          conflict: apps.some((a) => a.pkg && a.name.toLowerCase() === name),
        });
    }
  return apps;
}
function keyOf(a: App) {
  if (a.available) return "preset:" + a.name;
  return (a.connection ? "server:" : "app:") + a.name;
}
const logo = (a: App) => <span className="app-logo">{a.mark ? <AppMark name={a.mark} /> : <Blocks />}</span>;
function Action({ app: a, p }: { app: App; p: CatalogProps }) {
  if (a.conflict) return <span title="Rename or remove the custom app first">Name in use</span>;
  if (a.available)
    return (
      <button
        type="button"
        className="btn sm"
        aria-label={"Install " + a.label}
        disabled={!!p.busy}
        aria-busy={p.busy === a.name}
        onClick={() => void p.add(a.name)}
      >
        {p.busy === a.name ? (
          <>
            <Spinner label="Installing" />
            Installing…
          </>
        ) : (
          "Install"
        )}
      </button>
    );
  if (p.discover) return <span>{a.pkg?.disabled ? "Installed · Disabled" : "Installed"}</span>;
  if (a.pkg?.disabled || !a.pkg?.setup || !a.mark) return null;
  const github = a.mark === "github";
  const label = github ? "Sign in with GitHub" : "Allow Playwright";
  return (
    <button type="button" className="ib" title={label} aria-label={label} onClick={() => p.setup(a.name)}>
      {github ? <LogIn /> : <ShieldCheck />}
    </button>
  );
}
type ControlProps = { a: App; p: CatalogProps; back: () => void };
function useChange({ a, p, back }: ControlProps) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState<string | null>(null);
  const name = a.name;
  const enabled = a.connection ? a.connection.on : !a.pkg?.disabled;
  const change = async (remove: boolean) => {
    wait(true);
    try {
      if (!remove && a.connection)
        await p.client.call("tools.setOn", { kind: "mcp", id: a.connection.id, on: !a.connection.on });
      else if (!remove) await p.client.call("plugins.setEnabled", { name, enabled: !!a.pkg?.disabled });
      else if (a.connection) await p.client.call("tools.remove", { kind: "mcp", name });
      else await p.client.call("plugins.remove", { name });
      p.refresh();
      if (remove) back();
    } catch (e) {
      fail(why(e));
    } finally {
      wait(false);
    }
  };

  return { enabled, error, busy, change, fail };
}
function Uninstall(props: ControlProps) {
  const { a } = props;
  const [confirm, ask] = useState(false);
  const { error, busy, change, fail } = useChange(props);
  return (
    <div className="app-line">
      <span className="sp" />
      {confirm && (
        <>
          <span>Uninstall {a.label}?</span>
          <button
            type="button"
            className="btn sm"
            disabled={busy}
            onClick={() => {
              ask(false);
            }}
          >
            Cancel
          </button>
        </>
      )}

      <button
        type="button"
        className={confirm ? "btn sm" : "ib"}
        title="Uninstall"
        aria-label={"Uninstall " + a.label}
        disabled={busy}
        onClick={() => (confirm ? void change(true) : ask(true))}
      >
        {confirm ? "Uninstall" : <Trash2 />}
      </button>
      <ErrorLine error={error} onClear={() => fail(null)} />
    </div>
  );
}
function AppToggle(props: ControlProps) {
  const { enabled, error, busy, change, fail } = useChange(props);
  return (
    <>
      <Switch
        label={"Enable " + props.a.label}
        title={enabled ? "Disable" : "Enable"}
        on={enabled}
        disabled={busy}
        onPick={() => void change(false)}
      />
      <ErrorLine error={error} onClear={() => fail(null)} />
    </>
  );
}
function RowAction(props: ControlProps) {
  const { a, p } = props;
  return p.discover || (a.pkg?.setup && !a.pkg.disabled) ? (
    <Action app={a} p={p} />
  ) : (
    <AppToggle {...props} />
  );
}
function AppRow({ a, p, open, toggle }: { a: App; p: CatalogProps; open: boolean; toggle: () => void }) {
  const blocked = a.pkg?.setup && !a.pkg.disabled;
  const controls = { a, p, back: toggle };
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <>
      <div className="app-line">
        <span className="app-open">
          {logo(a)}
          {a.label}
        </span>
        {blocked && !p.discover && !a.mark ? (
          <button
            type="button"
            className="ib"
            title="Review access"
            aria-label={"Review " + a.label + " access"}
            onClick={toggle}
          >
            <ShieldCheck />
          </button>
        ) : (
          <RowAction {...controls} />
        )}
        {!p.discover && (
          <button
            type="button"
            className="ib"
            title={open ? "Collapse" : "Show components"}
            aria-expanded={open}
            aria-label={a.label + " components"}
            onClick={toggle}
          >
            <Arrow />
          </button>
        )}
      </div>
      {open && !p.discover && (
        <div className="app-parts">
          <Bundle a={a} p={p} />
          <Uninstall {...controls} />
        </div>
      )}
    </>
  );
}
export function AppCatalog(p: CatalogProps) {
  const [selected, select] = useState(p.initial ? "app:" + p.initial : "");
  const all = catalog(p.info, p.discover);
  const visible = all.filter((a) => p.matches(a.label, a.group));
  if (!visible.length) return <p>{p.discover ? "No matching apps" : "No installed apps found"}</p>;
  return [...new Set(visible.map((a) => a.group))].sort().map((group) => (
    <section className="app-category" key={group}>
      <h4>{group}</h4>
      {visible
        .filter((a) => a.group === group)
        .map((a) => (
          <AppRow
            key={keyOf(a)}
            a={a}
            p={p}
            open={selected === keyOf(a)}
            toggle={() => select(selected === keyOf(a) ? "" : keyOf(a))}
          />
        ))}
    </section>
  ));
}

function BuiltinServer({ a, p }: { a: App; p: CatalogProps }) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState<string | null>(null);
  const toggle = async (on: boolean) => {
    if (on) {
      p.setup(a.name);
      return;
    }
    wait(true);
    try {
      await p.client.call("plugins.setPart", { name: a.name, part: "mcp:" + a.name, on: false });
      p.refresh();
    } catch (e) {
      fail(why(e));
    } finally {
      wait(false);
    }
  };
  return (
    <div className="app-line">
      <span>MCP · {a.label}</span>
      <span className="sp" />
      <Switch
        label={a.label + " MCP"}
        disabled={busy || !!a.pkg?.disabled}
        on={!a.pkg?.setup && !a.pkg?.mcpOff && !a.pkg?.disabled}
        onPick={(on) => void toggle(on)}
      />
      <ErrorLine error={error} onClear={() => fail(null)} />
    </div>
  );
}
const labels: Record<string, string> = { skill: "Skill", mcp: "MCP", hook: "Hook", agent: "Subagent" };
function Bundle({ a, p }: { a: App; p: CatalogProps }) {
  if (a.pkg && a.mark) return <BuiltinServer a={a} p={p} />;
  if (!a.pkg?.disabled) return p.manage(a);
  return a.pkg.parts?.map((part) => {
    const title = (labels[part.kind] ?? part.kind) + " · " + part.id.slice(part.id.indexOf(":") + 1);
    return (
      <div key={part.id} className="app-line">
        {part.kind === "skill" ? (
          <Instructions client={p.client} name={a.name} part={part.id} title={title} />
        ) : (
          <span>{title}</span>
        )}
        <span className="sp" />
        <Switch label={title} on={false} disabled onPick={() => {}} />
      </div>
    );
  });
}

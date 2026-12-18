import { useGithubIdentity } from "./plugins-install.js";
import { AppActions } from "./AppActions.js";
import { groupedParts, partName } from "./plugins-data.js";
import { Switch } from "./Switch.js";
import type { IonClient } from "@ion/client/browser";
import {
  ArrowLeftRight,
  LogOut,
  Blocks,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Spinner,
  Trash2,
} from "@ion/design-system";
import { type ToolsInfo } from "@ion/schema";
import { Instructions } from "./Instructions.js";
import { useState, useEffect, useRef } from "react";
import { AppMark } from "./tools-parts.js";
import { why } from "../callError.js";
import { ErrorLine } from "./marks.js";

export const presets = [
  ["GitHub", "github", "Development"],
  ["Playwright", "playwright", "Browser"],
] as const;
type Package = NonNullable<ToolsInfo["previewApps"]>[number];
// An off preset with outstanding setup is staged. Explicitly paused apps stay installed.
export const pendingPreset = (pkg: Package) =>
  pkg.setup &&
  !pkg.disabled &&
  !pkg.parts?.some((p) => p.kind === "mcp" && p.on) &&
  presets.some(([, id]) => pkg.source === "builtin:" + id);
type App = {
  name: string;
  label: string;
  group: string;
  builtin?: string | undefined;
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
  setup: (id: string, switching?: boolean) => void;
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
      builtin: preset?.[1],
      pkg,
    };
  });
  for (const connection of info.mcp) {
    const preset = presets.find(([, id]) => id === connection.mark);
    apps.push({
      name: connection.id,
      label: connection.id,
      group: preset?.[2] ?? "Other",
      connection,
    });
  }
  if (discover)
    for (const [label, name, group] of presets) {
      if (!apps.some((a) => a.builtin === name))
        apps.push({
          name,
          label,
          builtin: name,
          group,
          available: true,
          conflict: apps.some((a) => a.name.toLowerCase() === name),
        });
    }
  return discover ? apps : apps.filter((a) => !a.pkg || !pendingPreset(a.pkg));
}
function keyOf(a: App) {
  if (a.available) return "preset:" + a.name;
  return (a.connection ? "server:" : "app:") + a.name;
}
function logo(a: App) {
  // A manual connection can share a logo without owning the built-in account.
  const mark = a.builtin ?? a.connection?.mark;
  return <span className="app-logo">{mark ? <AppMark name={mark} /> : <Blocks />}</span>;
}
function Action({ app: a, p }: { app: App; p: CatalogProps }) {
  if (a.conflict) return <span title="Rename or remove the custom app first">Name in use</span>;
  const resume = a.pkg && pendingPreset(a.pkg);
  if (a.available || resume)
    return (
      <button
        type="button"
        className="btn sm"
        aria-label={"Install " + a.label}
        disabled={!!p.busy}
        aria-busy={p.busy === a.name}
        onClick={() => (resume ? p.setup(a.name) : void p.add(a.name))}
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
  return <span>Installed</span>;
}
function Blocker({ a, p, toggle, open }: RowProps) {
  if (open && !(a.pkg && a.builtin)) return null;
  if (a.pkg?.disabled || (!a.pkg?.setup && !a.connection?.needs && !a.connection?.changed)) return null;
  let label = "Review " + a.label + " access";
  if (a.pkg && a.builtin) label = a.builtin === "github" ? "Sign in with GitHub" : "Allow Playwright";
  return (
    <button
      type="button"
      className="ib app-warning"
      title={label}
      aria-label={label}
      onClick={() => {
        if (a.pkg && a.builtin) p.setup(a.name);
        else toggle();
      }}
    >
      <CircleAlert />
    </button>
  );
}
const onlyPart = (a: App) => (a.pkg?.parts?.length === 1 ? a.pkg.parts[0] : undefined);
function requested(a: App) {
  if (a.connection) return a.connection.on;
  if (a.pkg?.disabled) return false;
  if (a.builtin) return !a.pkg?.setup && !a.pkg?.mcpOff;
  return onlyPart(a)?.on ?? true;
}
async function toggleApp({ a, p }: ControlProps) {
  const { name, pkg, connection } = a;
  if (connection) return p.client.call("tools.setOn", { kind: "mcp", id: name, on: !connection.on });
  const part = onlyPart(a);
  if (requested(a) || !part || pkg?.disabled)
    return p.client.call("plugins.setEnabled", { name, enabled: !!pkg?.disabled });
  if (a.builtin === "github") {
    p.setup(name);
    return "signing-in";
  }
  await p.client.call("plugins.setPart", {
    name,
    part: part.id,
    on: true,
    ...(part.hash ? { hash: part.hash } : {}),
    ...(a.builtin === "playwright" ? { confirm: true } : {}),
  });
}
type ControlProps = { a: App; p: CatalogProps; back: () => void };
function useChange({ a, p, back }: ControlProps) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState<string | null>(null);
  const change = async (remove: boolean | "signOut") => {
    wait(true);
    try {
      if (remove === "signOut") await p.client.call("tools.signOut", { id: "plugin:github:github" });
      else if (!remove) {
        if ((await toggleApp({ a, p, back })) === "signing-in") return;
      } else if (a.connection) await p.client.call("tools.remove", { kind: "mcp", name: a.name });
      else await p.client.call("plugins.remove", { name: a.name });
      p.refresh();
      if (remove) back();
    } catch (e) {
      fail(why(e));
    } finally {
      wait(false);
    }
  };

  return { enabled: requested(a), error, busy, change, fail };
}
function Uninstall(props: ControlProps) {
  const { a } = props;
  const [confirm, ask] = useState(false);
  const { error, busy, change, fail } = useChange(props);
  return (
    <div className="app-line">
      <span className="sp" />
      {!confirm && a.builtin === "github" && !a.pkg?.setup && (
        <button
          type="button"
          className="ib"
          title="Sign out of GitHub"
          aria-label="Sign out of GitHub"
          disabled={busy}
          onClick={() => void change("signOut")}
        >
          <LogOut />
        </button>
      )}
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
type RowProps = { a: App; p: CatalogProps; open: boolean; toggle: () => void };
function githubLogin(a: App) {
  return a.builtin === "github" && !a.pkg?.setup ? a.pkg?.githubLogin : undefined;
}
function Identity({ a, p }: Pick<RowProps, "a" | "p">) {
  return (
    <>
      {logo(a)}
      <span>
        {a.label}
        {!p.discover && githubLogin(a) && (
          <small id="github-login" className="app-scope">
            @{githubLogin(a)}
          </small>
        )}
        {!p.discover && a.builtin === "playwright" && !requested(a) && (
          <small className="app-scope">Runs locally and opens an isolated browser.</small>
        )}
      </span>
    </>
  );
}
function SwitchAccount({ a, p }: Pick<RowProps, "a" | "p">) {
  const active = a.builtin === "github" && !!p.info.githubOAuth && requested(a) && !a.pkg?.setup;
  useGithubIdentity(p.client, active && !githubLogin(a), p.refresh);
  if (!active) return null;
  return (
    <button
      type="button"
      className="ib"
      title="Switch GitHub account"
      id="switch-github"
      aria-label="Switch GitHub account"
      aria-describedby={githubLogin(a) ? "github-login" : undefined}
      onClick={() => p.setup(a.name, true)}
    >
      <ArrowLeftRight />
    </button>
  );
}
function AppRow(props: RowProps) {
  const { a, p, open, toggle } = props;
  const identity = <Identity a={a} p={p} />;
  if (p.discover)
    return (
      <div className="app-line">
        <span className="app-open">{identity}</span>
        <Action app={a} p={p} />
      </div>
    );
  const controls = { a, p, back: toggle };
  const account = githubLogin(a) ? "github-login" : undefined;
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <>
      <div className="app-line app-installed">
        <button
          type="button"
          className="app-open"
          id={a.builtin === "github" ? "github-components" : undefined}
          title={open ? "Collapse" : "Show components"}
          aria-expanded={open}
          aria-label={a.label + " components"}
          aria-describedby={account}
          onClick={toggle}
        >
          {identity}
          <Arrow className="app-chevron" />
        </button>
        <Blocker {...props} />
        <SwitchAccount a={a} p={p} />
        {onlyPart(a)?.kind !== "hook" || a.pkg?.disabled ? <AppToggle {...controls} /> : null}
      </div>
      {open && (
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
  const visible = catalog(p.info, p.discover).filter((a) => p.matches(a.label, a.group));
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

const labels: Record<string, string> = { skill: "Skill", mcp: "MCP", hook: "Hook", agent: "Subagent" };
function Bundle({ a, p }: { a: App; p: CatalogProps }) {
  if (a.pkg && a.builtin)
    return (
      <>
        <h5>MCP</h5>
        {requested(a) ? (
          <AppActions
            login={githubLogin(a)}
            client={p.client}
            label={a.label}
            name={a.name}
            part={"mcp:" + a.name}
            builtin={a.builtin === "github"}
          />
        ) : (
          <div className="app-line">{a.label}</div>
        )}
      </>
    );
  if (!a.pkg?.disabled) return p.manage(a);
  return groupedParts(a.pkg.parts ?? [], (part) => part.kind).map(({ item: part, heading }) => {
    const title = (labels[part.kind] ?? part.kind) + " · " + partName(part);
    return (
      <div key={part.id}>
        {heading && <h5>{heading}</h5>}
        <div className="app-line">
          {part.kind === "skill" ? (
            <Instructions label={partName(part)} client={p.client} name={a.name} part={part.id} />
          ) : (
            <span>{partName(part)}</span>
          )}
          <span className="sp" />
          {!onlyPart(a) && <Switch label={title} on={false} disabled onPick={() => {}} />}
        </div>
      </div>
    );
  });
}

export function useSwitchFocus(setup: { switching?: boolean } | null) {
  const switching = useRef(false);
  useEffect(() => {
    if (!setup && switching.current)
      (document.getElementById("switch-github") ?? document.getElementById("github-components"))?.focus();
    switching.current = !!setup?.switching;
  }, [setup]);
}

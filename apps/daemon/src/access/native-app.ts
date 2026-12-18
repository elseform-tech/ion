import type { GateCall } from "@ion/adapter-kit";
import { loadUserConfig, ownToolsOn } from "@ion/config";
import type { Plugins } from "../tools/plugins/index.js";

// Codex exposes multiple hosted apps through one server. Never infer an app from a local command.
export function hostedApp(call: GateCall) {
  if (call.kind !== "mcp" || call.mcpServer !== "codex_apps") return;
  const match = /^mcp__codex_apps__([a-z0-9]+(?:_[a-z0-9]+)*)(?:__|\.)([a-z0-9_]+)$/.exec(call.toolName);
  return match && { name: match[1]!, action: match[2]! };
}

export type NativeBlock = (name: string) => string | undefined;
const key = (name: string) => name.toLowerCase().replace(/[-_. ]/g, "");

// A disabled or unauthenticated app still owns its name. Checking only live servers would switch accounts.
export function nativePolicy(
  file: string,
  plugins: Pick<Plugins, "preview">,
  servers: () => string[],
): NativeBlock {
  return (name) => {
    const { config, error } = loadUserConfig(file);
    if (error || !ownToolsOn(config, "codex")) return "Codex apps are off.";
    const same = (s: string) => key(s) === key(name);
    const app = plugins
      .preview()
      .find((p) => same(p.name) || p.parts?.some((x) => x.kind === "mcp" && same(x.id.slice(4))));
    if (!app && !servers().some(same)) return;
    const label = name === "github" ? "GitHub" : name;
    if (app?.disabled || app?.mcpOff) return `Enable ${label} in Connected Apps.`;
    if (app?.setup) return `Reconnect ${label} in Connected Apps.`;
    return `Ion’s ${label} connection takes precedence over Codex’s native app to prevent using a different account.`;
  };
}

// Hooks can refuse an app before the adapter reports a step. Keep the action, never arguments or account IDs.
export function appSummary(call: GateCall) {
  const native = hostedApp(call);
  if (!native) return "App access";
  const label = native.name === "github" ? "GitHub" : native.name;
  return (label + " via Codex · " + native.action.replaceAll("_", " ")).slice(0, 120);
}

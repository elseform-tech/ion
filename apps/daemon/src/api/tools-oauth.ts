import type { McpServer } from "../tools/index.js";
import { keysNeeded } from "../tools/index.js";
import { pluginLookup, pluginServer } from "../tools/plugin-servers.js";
import type { Ctx } from "./commands.js";
import { UserError } from "./errors.js";

type Where = Pick<Ctx, "tools" | "plugins" | "dataDir">;

/** A connection by id: a server in mcp.json, or a plugin's (`plugin:<plugin>:<server>`, on or off). */
export async function connectionOf(ctx: Where, id: string): Promise<McpServer | null> {
  if (id.startsWith("plugin:")) return pluginServer(ctx.plugins, ctx.dataDir ?? "", id);
  return ctx.tools.read().servers.find((x) => x.name === id) ?? null;
}

/** The connection to sign in to: a remote server in mcp.json (or a plugin's) whose own keys are all there. */
export async function remoteToSignIn(ctx: Where, id: unknown): Promise<string> {
  const name = String(id ?? "");
  const s = await connectionOf(ctx, name);
  if (!s) throw new UserError(`Unknown connection: ${name}`);
  if (s.transport !== "http") throw new UserError("Only remote connections sign in");
  const lookup = name.startsWith("plugin:") ? pluginLookup(ctx.tools.secrets) : ctx.tools.lookup;
  if ((await keysNeeded(s, lookup).catch(() => ({ missing: [] }))).missing.length)
    throw new UserError("Add its key first");
  return name;
}

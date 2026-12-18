import type { InstalledPlugin, PluginPart } from "@ion/schema";
import { keysNeeded } from "../tools/index.js";
import type { McpServer } from "../tools/index.js";
import {
  missingCommand,
  pluginLookup,
  pluginServerId,
  pluginServerOf,
  shownName,
} from "../tools/plugin-servers.js";
import type { McpPart } from "../tools/plugins/index.js";
import type { Ctx } from "./commands.js";
import { serverLevel } from "../needs/outside.js";

type NeedsCtx = Pick<Ctx, "tools" | "oauth" | "plugins" | "dataDir" | "outside">;

/**
 * What a plugin's server needs before a chat can use it, as your own connections show it (Settings → Tools): its keys
 * not given yet, else its sign-in (only one that's on is asked whether it needs one, as yours).
 */
async function needsOf(ctx: NeedsCtx, s: McpServer, on: boolean): Promise<Partial<PluginPart>> {
  const k = await keysNeeded(s, pluginLookup(ctx.tools.secrets));
  if (k.missing.length) return { needs: "key", missing: k.missing };
  if (k.unread.length) return { setup: "Unlock your keychain and retry." };
  const setup = missingCommand(s);
  if (setup) return { setup };
  if (s.transport !== "http" || Object.keys(s.headers).length) return {};
  const st = await ctx.oauth.status(s.name, { probe: on });
  if (st === "can't reach") return { setup: "Check your connection and retry sign-in." };
  return st === "sign in" || st === "sign in again" ? { needs: st } : {};
}

async function partWith(ctx: NeedsCtx, p: PluginPart, found: McpPart | undefined): Promise<PluginPart> {
  if (p.kind !== "mcp" || !found) return p;
  const s = pluginServerOf(found, ctx.dataDir ?? "");
  if (typeof s === "string") return { ...p, setup: "Invalid server settings. Review the package in chat." };
  const connection = pluginServerId(found.plugin, shownName(found));
  return {
    ...p,
    connection,
    ...(await needsOf(ctx, s, p.on).catch(() => ({ setup: "Check access and connectivity, then retry." }))),
  };
}

/** Each part you let out of ion's sandbox (Always, as its files are now; the user, 2026-11-29) says so. */
async function withOutside(ctx: NeedsCtx, list: InstalledPlugin[]): Promise<InstalledPlugin[]> {
  const out = ctx.outside;
  if (!out) return list;
  const one = async (k: InstalledPlugin, p: PluginPart): Promise<PluginPart> => {
    const key = `plugin:${k.name}:${p.id}`;
    if (p.kind === "hook") return (await out.alwaysAny(key, p.hash)) ? { ...p, outside: "write" } : p;
    const level = p.kind === "mcp" ? await serverLevel(out, key, p.hash) : null;
    return level ? { ...p, outside: level } : p;
  };
  return Promise.all(
    list.map(async (k) => ({ ...k, parts: await Promise.all(k.parts.map((p) => one(k, p))) })),
  );
}

/** Each plugin with its servers' keys and sign-in, and what you let out of the sandbox, as `plugins.*` answer it. */
export async function withNeeds(ctx: NeedsCtx, given: InstalledPlugin[]): Promise<InstalledPlugin[]> {
  const list = await withOutside(ctx, given);
  if (!list.some((k) => k.parts.some((p) => p.kind === "mcp"))) return list;
  const servers = await ctx.plugins.servers().catch(() => []);
  const of = (k: InstalledPlugin, p: PluginPart) => servers.find((x) => x.plugin === k.name && x.id === p.id);
  return Promise.all(
    list.map(async (k) => ({
      ...k,
      parts: await Promise.all(k.parts.map((p) => partWith(ctx, p, of(k, p)))),
    })),
  );
}

/** One plugin with its servers' keys and sign-in. */
export const oneWithNeeds = async (ctx: NeedsCtx, k: InstalledPlugin): Promise<InstalledPlugin> =>
  (await withNeeds(ctx, [k]))[0]!;

import { refreshGithub } from "../secrets/github.js";
import { pluginServersFor, shownName } from "../tools/plugin-servers.js";
import { ServerAsks } from "../tools/server-asks.js";
import { githubReady, githubSignIn, cancelGithub } from "./github.js";
import { ionToolsOn, loadUserConfig } from "@ion/config";
import { agentsHomeOf, ownSwitches } from "../tools/own-run.js";
import { readPlugins } from "../tools/plugins.js";
import { parseSource } from "../tools/plugins/install.js";
import { SUGGESTED } from "../tools/plugins/catalogs.js";
import { withLabels } from "../tools/plugins/native.js";
import { oneWithNeeds, withNeeds } from "./plugins-needs.js";
import { ownCatalogOf } from "../tools/plugins/use-in-all.js";
import type { Ctx, Handlers } from "./commands.js";
import { UserError } from "./errors.js";
import { projectDirs } from "./tools-entries.js";

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const named = (v: unknown, what: string): string => {
  const t = text(v);
  if (!t) throw new UserError(`Name the ${what}`);
  return t;
};

/** `ion plugins …`: only you (a chat's agent is refused before it gets here: run-calls.ts). */
export const pluginHandlers: Pick<Handlers, `plugins.${string}` & keyof Handlers> = {
  // Each with what agents and your projects' repos already have beside it (installed twice, the repo's own).
  "plugins.list": async (_a, ctx) =>
    withLabels(await withNeeds(ctx, await ctx.plugins.list()), async () => {
      const { config } = loadUserConfig(ctx.configFile);
      const projects = projectDirs(config);
      return {
        skills: await ctx.skills.list(config.tools.skills.on, projects, ownSwitches(config)),
        plugins: readPlugins({ ...agentsHomeOf(ctx.skills), projects }),
      };
    }),
  // `<git-url>@<sha>` pins it there; a commit given on its own wins.
  "plugins.add": async (a, ctx) => {
    const { url, commit } = parseSource(named(a.source, "source"));
    const path = text(a.path);
    const k = await ctx.plugins.add(url, text(a.commit) ?? commit, {
      ...(path ? { path } : {}),
      local: a.local === true,
    });
    if (k.source === "builtin:github") {
      if (await githubReady(ctx)) return ctx.plugins.setPart("github", "mcp:github", true);
      return k;
    }
    return oneWithNeeds(ctx, k);
  },
  "plugins.catalog": (a, ctx) => {
    const { url, commit } = parseSource(named(a.source, "source"));
    return ctx.plugins.catalog(url, text(a.commit) ?? commit, { local: a.local === true });
  },
  "plugins.setPart": async (a, ctx) => {
    if (typeof a.on !== "boolean") throw new UserError("Pick on or off");
    if (a.name === "github" && a.part === "mcp:github" && !a.on) cancelGithub(ctx.tools.secrets);
    const hash = text(a.hash);
    const k = await ctx.plugins.setPart(named(a.name, "plugin"), named(a.part, "part"), a.on, {
      confirm: a.confirm === true,
      ...(hash ? { hash } : {}),
    });
    return oneWithNeeds(ctx, k);
  },
  "plugins.guide": (a, ctx) => ctx.plugins.guide(named(a.name, "plugin")),
  // Only list this approved part. Never put plugin servers in an ion's own tool set.
  "plugins.actions": async ({ name, part }, ctx) => {
    if (!ionToolsOn(loadUserConfig(ctx.configFile).config)) throw new UserError("Connected Apps are off");
    const result =
      part === undefined ? await ctx.ionServers?.listTools(name) : await packageActions(ctx, name, part);
    if (!Array.isArray(result)) throw new UserError("Couldn’t load tools");
    const safe = (n: string) => /^[\w.-]{1,128}$/.test(n);
    return [...new Set(result.map((t) => t.name).filter(safe))].sort();
  },
  "plugins.github": (a, ctx) => githubSignIn(ctx, a),
  "plugins.setEnabled": async (a, ctx) => {
    if (typeof a.enabled !== "boolean") throw new UserError("Pick on or off");
    if (a.name === "github" && !a.enabled) cancelGithub(ctx.tools.secrets);
    ctx.plugins.setEnabled(named(a.name, "plugin"), a.enabled);
    return { ok: true as const };
  },
  "plugins.remove": async (a, ctx) => {
    if (a.name === "github") cancelGithub(ctx.tools.secrets);
    await ctx.plugins.remove(named(a.name, "plugin"));
    return { ok: true as const };
  },
  // Only stricter, never what you approved; still yours alone (Task 6: no agent writes ion's config).
  "plugins.setFailClosed": async (a, ctx) => {
    if (typeof a.on !== "boolean") throw new UserError("Pick on or off");
    return oneWithNeeds(
      ctx,
      await ctx.plugins.setFailClosed(named(a.name, "plugin"), named(a.part, "part"), a.on),
    );
  },
  "plugins.review": (a, ctx) => ctx.plugins.review(named(a.name, "plugin"), named(a.part, "part")),
  "plugins.checkUpdates": async (_a, ctx) => withNeeds(ctx, await ctx.plugins.checkUpdates()),
  "plugins.update": async (a, ctx) => oneWithNeeds(ctx, await ctx.plugins.update(named(a.name, "plugin"))),
  "plugins.catalogs": (_a, ctx) => {
    const added = ctx.plugins.catalogs.list();
    const suggested = SUGGESTED.filter((x) => !added.some((c) => c.name === x.name));
    return { added, suggested };
  },
  "plugins.addCatalog": (a, ctx) => {
    const { url } = parseSource(named(a.source, "catalog"));
    return ctx.plugins.catalogs.add(url, { local: a.local === true });
  },
  "plugins.removeCatalog": (a, ctx) => {
    ctx.plugins.catalogs.remove(named(a.source, "catalog"));
    return { ok: true as const };
  },
  // From the catalog the agent got it from: ion's copy, all parts off; the agent's own is left as it is.
  "plugins.useInAll": async (a, ctx) => {
    const name = named(a.name, "plugin");
    const home = agentsHomeOf(ctx.skills).home;
    const market = ownCatalogOf(home, named(a.agent, "agent"), name);
    if (!market) throw new UserError(`ion can't tell where ${name} comes from: add it by URL`);
    const entry = (await ctx.plugins.catalog(market)).plugins.find((p) => p.name === name);
    if (!entry) throw new UserError(`${name} isn't in its catalog any more`);
    return oneWithNeeds(
      ctx,
      await ctx.plugins.add(entry.source, entry.commit, entry.path ? { path: entry.path } : {}),
    );
  },
};

async function packageActions(ctx: Ctx, name: string, part: string) {
  const dataDir = ctx.dataDir;
  const find = async () =>
    (await ctx.plugins.servers()).find((p) => p.on && p.plugin === name && p.id === part);
  const target = await find();
  if (!target || !dataDir) throw new UserError("Server disabled");
  const serve = pluginServersFor({
    renew: (rejected) =>
      refreshGithub({ keys: ctx.tools.secrets, plugins: ctx.plugins, net: ctx.net }, rejected),
    dataDir,
    plugins: {
      servers: async () => [target],
      preview: ctx.plugins.preview,
      githubExpiry: ctx.plugins.githubExpiry,
    },
    secrets: ctx.tools.secrets,
    oauth: ctx.oauth,
  });
  const asks = new ServerAsks({
    configFile: ctx.configFile,
    dataDir,
    servers: async (agent) => {
      const ready = await serve(agent, []);
      const current = await find();
      if (!current || current.hash !== target.hash || !ionToolsOn(loadUserConfig(ctx.configFile).config))
        throw new UserError("Server disabled");
      return ready;
    },
  });
  return asks.tools(shownName(target));
}

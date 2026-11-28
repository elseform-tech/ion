import { loadUserConfig } from "@ion/config";
import { agentsHomeOf, ownSwitches } from "../tools/own-run.js";
import { readPlugins } from "../tools/plugins.js";
import { parseSource } from "../tools/plugins/install.js";
import { SUGGESTED } from "../tools/plugins/catalogs.js";
import { withLabels } from "../tools/plugins/native.js";
import { ownCatalogOf } from "../tools/plugins/use-in-all.js";
import type { Handlers } from "./commands.js";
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
    withLabels(await ctx.plugins.list(), async () => {
      const { config } = loadUserConfig(ctx.configFile);
      const projects = projectDirs(config);
      return {
        skills: await ctx.skills.list(config.tools.skills.on, projects, ownSwitches(config)),
        plugins: readPlugins({ ...agentsHomeOf(ctx.skills), projects }),
      };
    }),
  // `<git-url>@<sha>` pins it there; a commit given on its own wins.
  "plugins.add": (a, ctx) => {
    const { url, commit } = parseSource(named(a.source, "source"));
    const path = text(a.path);
    return ctx.plugins.add(url, text(a.commit) ?? commit, {
      ...(path ? { path } : {}),
      local: a.local === true,
    });
  },
  "plugins.catalog": (a, ctx) => {
    const { url, commit } = parseSource(named(a.source, "source"));
    return ctx.plugins.catalog(url, text(a.commit) ?? commit, { local: a.local === true });
  },
  "plugins.setPart": (a, ctx) => {
    if (typeof a.on !== "boolean") throw new UserError("Pick on or off");
    const hash = text(a.hash);
    return ctx.plugins.setPart(named(a.name, "plugin"), named(a.part, "part"), a.on, {
      confirm: a.confirm === true,
      ...(hash ? { hash } : {}),
    });
  },
  "plugins.remove": async (a, ctx) => {
    await ctx.plugins.remove(named(a.name, "plugin"));
    return { ok: true as const };
  },
  // Only stricter, never what you approved; still yours alone (Task 6: no agent writes ion's config).
  "plugins.setFailClosed": (a, ctx) => {
    if (typeof a.on !== "boolean") throw new UserError("Pick on or off");
    return ctx.plugins.setFailClosed(named(a.name, "plugin"), named(a.part, "part"), a.on);
  },
  "plugins.review": (a, ctx) => ctx.plugins.review(named(a.name, "plugin"), named(a.part, "part")),
  "plugins.checkUpdates": (_a, ctx) => ctx.plugins.checkUpdates(),
  "plugins.update": (a, ctx) => ctx.plugins.update(named(a.name, "plugin")),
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
    return ctx.plugins.add(entry.source, entry.commit, entry.path ? { path: entry.path } : {});
  },
};

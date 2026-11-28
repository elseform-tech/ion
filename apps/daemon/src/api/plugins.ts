import { loadUserConfig } from "@ion/config";
import { agentsHomeOf, ownSwitches } from "../tools/own-run.js";
import { readPlugins } from "../tools/plugins.js";
import { parseSource } from "../tools/plugins/install.js";
import { withLabels } from "../tools/plugins/native.js";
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
export const pluginHandlers: Pick<
  Handlers,
  "plugins.list" | "plugins.add" | "plugins.catalog" | "plugins.setPart" | "plugins.remove"
> = {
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
};

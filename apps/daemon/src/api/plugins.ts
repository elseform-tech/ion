import { parseSource } from "../tools/plugins/install.js";
import type { Handlers } from "./commands.js";
import { UserError } from "./errors.js";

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
  "plugins.list": (_a, ctx) => ctx.plugins.list(),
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

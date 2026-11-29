import type { SandboxAllowed } from "@ion/schema";
import type { Ctx, Handlers } from "./commands.js";
import { UserError } from "./errors.js";

const OPS = new Set(["write", "read", "mach", "exec"]);

/** The project an Always is for (`…@<project>`); a plugin's part holds in all of them. */
const projectOf = (key: string) => /@([^@]+)$/.exec(key)?.[1] ?? null;

/** Settings → Tools → Sandbox: what you let past ion's sandbox with Always, item by item (the user, 2026-11-29). */
async function allowed(ctx: Ctx): Promise<SandboxAllowed[]> {
  const list = (await ctx.asks?.list()) ?? [];
  return list.map((x) => ({
    key: x.key,
    name: x.name,
    kind: x.kind as SandboxAllowed["kind"],
    project: projectOf(x.key),
    items: x.items.map((i) => ({ op: i.op, target: i.target, text: i.text })),
  }));
}

/** The item to take back, if one is named: its operation and what it was on. */
function itemOf(a: {
  item?: unknown;
}): { op: "write" | "read" | "mach" | "exec"; target: string } | undefined {
  const i = a.item as { op?: unknown; target?: unknown } | undefined;
  if (i === undefined) return undefined;
  if (typeof i?.op !== "string" || !OPS.has(i.op) || typeof i.target !== "string")
    throw new UserError("Name what to take back");
  return { op: i.op as "write", target: i.target };
}

export const sandboxHandlers: Pick<Handlers, "tools.keepInSandbox" | "tools.sandboxAllowed"> = {
  "tools.sandboxAllowed": (_a, ctx) => allowed(ctx),
  // Taken back (yours alone: a chat's agent can't call it, run-calls.ts): in the sandbox again; asked again if blocked.
  "tools.keepInSandbox": async (a, ctx) => {
    const key = typeof a.key === "string" ? a.key : "";
    if (!/^(hook|server|plugin|agent):/.test(key)) throw new UserError("Name the hook, server or agent");
    const item = itemOf(a);
    if (!item) ctx.outside?.forget(key);
    await ctx.asks?.takeBack(key, item);
    return { ok: true as const };
  },
};

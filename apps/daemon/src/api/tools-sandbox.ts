import type { AllowedLine } from "@ion/schema";
import { chatsView } from "../views/chats.js";
import type { Ctx, Handlers } from "./commands.js";
import { UserError } from "./errors.js";

const OPS = new Set(["write", "read", "mach", "exec"]);

/** The project a chat is in (null: none, or no such chat). */
const projectOf = (ctx: Ctx, chatId: string) =>
  chatsView.list(ctx.db).find((c) => c.chatId === chatId)?.projectId ?? null;

/**
 * What's allowed past ion's sandbox for a chat, one line each (the user, 2026-11-29: in the chat's side panel, never
 * Settings): its Allow once items and its project's Always items.
 */
async function allowed(ctx: Ctx, chatId: string): Promise<AllowedLine[]> {
  return (await ctx.asks?.forChat(chatId, projectOf(ctx, chatId))) ?? [];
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

const KEY = /^(hook|server|plugin|agent):/;

/** Every Always, one line each with its project (`ion sandbox`). */
async function everyAlways(ctx: Ctx) {
  const list = (await ctx.asks?.list()) ?? [];
  return list.flatMap((x) =>
    x.items.map((i) => ({
      key: x.key,
      who: x.name,
      kind: x.kind as AllowedLine["kind"],
      op: i.op,
      target: i.target,
      shown: i.shown,
      scope: "project" as const,
      project: /@([^@]+)$/.exec(x.key)?.[1] ?? null,
    })),
  );
}

export const sandboxHandlers: Pick<
  Handlers,
  "tools.keepInSandbox" | "tools.sandboxAllowed" | "chat.allowed" | "chat.takeBack"
> = {
  "tools.sandboxAllowed": (_a, ctx) => everyAlways(ctx),
  "chat.allowed": (a, ctx) => allowed(ctx, String(a.chatId ?? "")),
  // Yours alone (a chat's agent can't call it, run-calls.ts): one line taken back, asked again if it's blocked.
  "chat.takeBack": async (a, ctx) => {
    const key = typeof a.key === "string" ? a.key : "";
    if (!KEY.test(key)) throw new UserError("Name the hook, server or agent");
    const item = itemOf({ item: { op: a.op, target: a.target } })!;
    const scope = a.scope === "project" ? "project" : "chat";
    // A project's Always only from a chat in that project (never another project's, by a made-up key).
    if (scope === "project" && !key.endsWith(`@${projectOf(ctx, String(a.chatId ?? "")) ?? "-"}`))
      throw new UserError("That isn't this chat's project");
    await ctx.asks?.takeBackIn(String(a.chatId ?? ""), key, item, scope);
    return { ok: true as const };
  },
  // Taken back (yours alone: a chat's agent can't call it, run-calls.ts): in the sandbox again; asked again if blocked.
  "tools.keepInSandbox": async (a, ctx) => {
    const key = typeof a.key === "string" ? a.key : "";
    if (!KEY.test(key)) throw new UserError("Name the hook, server or agent");
    const item = itemOf(a);
    if (!item) ctx.outside?.forget(key);
    await ctx.asks?.takeBack(key, item);
    return { ok: true as const };
  },
};

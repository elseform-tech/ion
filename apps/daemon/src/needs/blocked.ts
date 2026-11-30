import { basename, dirname } from "node:path";
import { ALLOWED_SERVICES, type SandboxAllow } from "@ion/adapter-kit";
import { bold, code } from "@ion/schema";
import type { Denial } from "../workspace/denials.js";

/**
 * One thing ion's sandbox blocked, as ion offers it (exactly what's added to the profile when allowed). `risky`: only
 * your click allows it, never the judge or Full (commit security review, 2026-11-29), with the plain line why.
 */
export type Item = SandboxAllow & { risky?: string; benign?: string };

/**
 * Why LaunchServices' lookup is benign: alone it starts nothing (lsd and Apple Events stay refused; security review on
 * #62), and a browser needs it to start. Allowed for the chat in both modes, no judge, no question (live, 2026-11-29).
 */
const BROWSERS = "a browser needs it to start; starting apps stays refused";

/** Where the denials happened: your home (shown as ~), ion's folders, the agents' config, and the agent's own. */
export type ItemsWhere = {
  home: string;
  ion: string[];
  noWrite: string[];
  own?: string[];
  quiet?: Quiet[];
  silent?: Silent[];
};

/** At most this many items in one question (a program that refuses hundreds of paths asks about the first ones). */
const MAX = 50;

const ION_FILES = "tried to reach ion's files: not allowed";
const APPS = "tried to start an app outside the sandbox: not allowed";
const NETWORK = "tried to use the network: not allowed here";
const service = (name: string) => `tried to use macOS service ${name}: not allowed`;
/**
 * One agent's own housekeeping write it runs fine without (`runs/sandbox.ts` QUIET): its folder, exact name, line;
 * `process`: only when that program (as the OS names it) writes it. Refused either way; this only keeps it from asking.
 */
export type Quiet = { agent: string; dir: string; name: RegExp; text: string; process?: RegExp };

/**
 * An expected refusal in ion's own folders (`runs/sandbox.ts` ionHousekeeping): that operation on a path matching
 * exactly, from that program (`process`) or that agent's run (`agent`) only; a path with a `run` group, only in that
 * run's own folder. Still refused; said nowhere (no log line, no event).
 */
export type Silent = { op: Item["op"]; path: RegExp; process?: RegExp; agent?: string };

/** Who a denial came from: the program (as the OS names it), the run's agent and the run. */
type From = { process: string; agent?: string; runId?: string };

const silentOf = (i: Item, w: ItemsWhere, f: From) =>
  w.silent?.some((s) => {
    const m = s.op === i.op ? s.path.exec(i.target) : null;
    if (!m || (s.process && !s.process.test(f.process)) || (s.agent && s.agent !== f.agent)) return false;
    return m.groups?.run === undefined || m.groups.run === f.runId?.replace(/[^\w-]/g, "_");
  });

/** That agent's own housekeeping (exact name, directly in its folder): refused quietly, never asked. */
const quietOf = (i: Item, w: ItemsWhere, agent: string | undefined, process: string) =>
  i.op === "write" && agent
    ? w.quiet?.find(
        (q) =>
          q.agent === agent &&
          dirname(i.target) === q.dir &&
          q.name.test(basename(i.target)) &&
          (!q.process || q.process.test(process)),
      )
    : undefined;

/** Whose settings a path in an agent's config is (its words for the risky line). */
function agentOf(p: string): string {
  if (/\/\.claude(\.json)?(\/|$)/.test(p)) return "Claude Code";
  if (/\/\.codex(\/|$)/.test(p)) return "Codex";
  if (/\/\.grok(\/|$)/.test(p)) return "Grok";
  if (/opencode(\/|$)/.test(p)) return "opencode";
  return "an agent";
}

const inside = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith("/") ? dir : `${dir}/`);

/**
 * What the sandbox blocked, as items (the user, 2026-11-29): a write or read of a path, LaunchServices' lookup, a
 * program started. Never offered, each said once as refused: ion's folders (or a folder above them), starting apps
 * (lsd, the quarantine resolver, Apple Events), any other macOS service, and the network (Seatbelt can't name a host).
 */
export function itemsOf(
  denials: Denial[],
  w: ItemsWhere,
  agent?: string,
  runId?: string,
): { offer: Item[]; refused: { text: string }[] } {
  const offer = new Map<string, Item>();
  const refused = new Set<string>();
  for (const d of denials) {
    const item = itemOf(d);
    if (
      item === null ||
      (typeof item !== "string" && silentOf(item, w, { process: d.process, agent, runId }))
    )
      continue;
    if (typeof item === "string") refused.add(item);
    else if (isIons(item, w)) refused.add(ION_FILES);
    else if (quietOf(item, w, agent, d.process)) refused.add(quietOf(item, w, agent, d.process)!.text);
    else if (offer.size < MAX) offer.set(`${item.op} ${item.target}`, withRisk(item, w));
  }
  return { offer: [...offer.values()], refused: [...refused].map((text) => ({ text })) };
}

/** A path item in, holding or above one of ion's folders. */
const isIons = (i: Item, w: ItemsWhere) =>
  i.op !== "mach" &&
  i.target.startsWith("/") &&
  w.ion.some((d) => inside(i.target, d) || inside(d, i.target));

/**
 * A write into an agent's config is code that runs every time it starts (commit security review, 2026-11-29): only
 * your click allows it.
 */
function withRisk(i: Item, w: ItemsWhere): Item {
  if (i.op !== "write" || !w.noWrite.some((n) => inside(i.target, n))) return i;
  return { ...i, risky: `changes ${agentOf(i.target)}'s settings, which run every time` };
}

/** One denial as an item, or the refused line it is (never offered), or null (not one ion's sandbox makes). */
function itemOf(d: Denial): Item | string | null {
  if (d.op === "appleevent-send") return APPS;
  if (d.op === "mach-lookup") return serviceOf(d.target);
  if (d.op.startsWith("network")) return NETWORK;
  const op = d.target.startsWith("/") ? PATH_OPS.find(([prefix]) => d.op.startsWith(prefix))?.[1] : undefined;
  return op ? { op, target: d.target } : null;
}

const PATH_OPS: [string, Item["op"]][] = [
  ["file-write", "write"],
  ["file-read", "read"],
  ["process-exec", "exec"],
];

/** LaunchServices' lookup, the one service ever offered; app starts and any other service, refused lines. */
function serviceOf(name: string): Item | string {
  if (ALLOWED_SERVICES.includes(name)) return { op: "mach", target: name, benign: BROWSERS };
  return /^com\.apple\.(lsd\.|coreservices\.quarantine-resolver$)/.test(name) ? APPS : service(name);
}

const shown = (p: string, home: string) => (inside(p, home) && home !== "/" ? `~${p.slice(home.length)}` : p);

/** One item in plain words. */
export function itemText(i: Item, w: ItemsWhere): string {
  const p = shown(i.target, w.home);
  if (i.op === "mach") return `use macOS service ${i.target}`;
  if (i.op === "exec") return `start ${p}`;
  if (i.op === "read") return `read ${p}`;
  if (w.own?.some((o) => inside(i.target, o))) return `write to the agent's own settings (${p})`;
  if (w.noWrite.some((n) => inside(i.target, n))) return `write to an agent's settings (${p})`;
  return `write to ${p}`;
}

/** An item's target as shown: a path with `~` for your home, a service's name. */
export const shownTarget = (i: Item, w: ItemsWhere): string =>
  i.op === "mach" ? i.target : shown(i.target, w.home);

const VERBS: Record<Item["op"], string> = { write: "write", read: "read", exec: "start", mach: "use" };

/**
 * What ion's sandbox question is about (the user, 2026-11-29): "<who> wants to <verb> <target>", every item exact
 * (commit security review, 2026-11-29: "and N more" hid what Always approves), a risky one marked.
 */
export function wantsOf(
  who: { name: string; kind: "hook" | "server" | "agent" },
  items: Item[],
  w: ItemsWhere,
) {
  const each = items.map((i) => ({
    op: i.op,
    target: shownTarget(i, w),
    ...(i.risky ? { risky: true as const } : {}),
  }));
  return {
    line: `${bold(who.name)} wants to ${byVerb(each)}`,
    wants: { who: who.name, kind: who.kind, items: each },
  };
}

/** "a, b and c": a list in plain words. */
const listed = (xs: string[]) =>
  xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`;

/**
 * The items as one sentence, each target in a pill, grouped by verb (the question box redesign, the user,
 * 2026-11-30): "write `~/a` and `~/b`, and start `/bin/tf`". Every item, none hidden (commit security review,
 * 2026-11-29).
 */
function byVerb(items: { op: Item["op"]; target: string }[]): string {
  const verbs = [...new Set(items.map((i) => VERBS[i.op]))];
  const groups = verbs.map(
    (v) => `${v} ${listed(items.filter((i) => VERBS[i.op] === v).map((i) => code(i.target)))}`,
  );
  return groups.length < 2 ? (groups[0] ?? "") : `${groups.slice(0, -1).join(", ")}, and ${groups.at(-1)}`;
}

/** The items in plain words, the first `max` of them and how many more. */
export function itemsText(items: Item[], w: ItemsWhere, max = 8): string {
  const words = items.slice(0, max).map((i) => itemText(i, w));
  const more = items.length - words.length;
  return more > 0 ? `${words.join(", ")}, and ${more} more` : words.join(", ");
}

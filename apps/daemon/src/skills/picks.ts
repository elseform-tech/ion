import { type PickedSkill, type Picks as RunPicks, type PickStyle, withPicks } from "@ion/adapter-kit";

export type { RunPicks };
import type { PickInfo, Picks, SkillInfo } from "@ion/schema";
import { pickStyle, takesResources } from "../adapters/registry.js";
import type { OwnCommand } from "./commands.js";

/**
 * What "/" and "@" list and what a pick hands the agent (the user, 2026-11-29: one rule on every agent, ion's wins:
 * ion's first, then the agent's own; of a name both have, ion's). `skills`: every skill found (Settings' list); `bodyOf`: a skill's text by name; `commands`: the
 * agent's own; `servers`: your mcp.json servers and whether each is on; `own`: the agent's own servers.
 */
export type PickSource = {
  skills: SkillInfo[];
  /** A listed skill's text: only that exact skill, while it's on or an agent's own. */
  bodyOf: (s: SkillInfo) => string | null;
  commands: OwnCommand[];
  servers: { name: string; on: boolean }[];
  own: { name: string }[];
  /** The resources of servers ion runs, by server (task review, 2026-11-21: "@" lists them). */
  resources?: Record<string, { name: string; uri: string }[]>;
};

/**
 * What "/" and "@" are made from with "Use ion's tools" off (the user, 2026-11-29): only the agent's own; none of
 * ion's skills or servers.
 */
export const withoutIon = <T extends Omit<PickSource, "bodyOf">>(at: T): T => ({
  ...at,
  skills: at.skills.map((s) => (s.own ? s : { ...s, on: false })),
  servers: [],
  resources: {},
});

/** Whether "@" lists servers' resources for this agent: only one that reads them (live, 2026-11-21: Grok can't). */
export const readsResources = (agent: string): boolean => takesResources(agent);

/** How a skill reaches an agent: it loads it itself ("own"), ion passes it ("ion"), or ion gives its text ("text"). */
function reach(s: SkillInfo, agent: string): "own" | "ion" | "text" | null {
  if (s.readers?.includes(agent)) return "own";
  if (!s.on || s.own) return null;
  return s.support[agent] === "ion" ? "ion" : "text";
}

const row = (
  name: string,
  description: string,
  kind: PickInfo["kind"],
  from: PickInfo["from"],
): PickInfo => ({
  name,
  description,
  kind,
  from,
});

/**
 * A name more than one different skill has (a repo's named like yours; security review, 2026-11-21): picked by name, it
 * could hand over the wrong one, so it's neither listed nor picked. The same skill in two folders is one.
 */
function ambiguous(skills: SkillInfo[], name: string): boolean {
  return new Set(skills.filter((s) => s.name === name).map((s) => s.hash)).size > 1;
}

/**
 * The skill a name means in a chat on this agent (the user, 2026-11-29: ion's wins): ion's that reaches it, else its
 * own. None when two different skills on that side share it, or a repo's skill named like it differs (security
 * review, 2026-11-21: picked by name, it could hand over the wrong one).
 */
function winner(
  skills: SkillInfo[],
  name: string,
  agent: string,
): { s: SkillInfo; from: "own" | "ion" } | null {
  const all = skills.flatMap((s) => {
    const r = s.name === name ? reach(s, agent) : null;
    return r ? [{ s, ion: r !== "own" }] : [];
  });
  const ion = all.filter((x) => x.ion);
  const side = ion.length ? ion : all;
  const hash = side[0]?.s.hash;
  if (!side.length || side.some((x) => x.s.hash !== hash)) return null;
  if (all.some((x) => x.s.project && x.s.hash !== hash)) return null;
  return { s: side[0]!.s, from: ion.length ? "ion" : "own" };
}

/** A chat's "/" and "@": ion's skills that are on, then its agent's own commands and skills; its servers. */
export function chatPicks(agent: string, at: Omit<PickSource, "bodyOf">): Picks {
  const names = [...new Set(at.skills.map((s) => s.name))];
  const won = names.flatMap((n) => winner(at.skills, n, agent) ?? []);
  const rows = (from: "own" | "ion") =>
    won.filter((x) => x.from === from).map(({ s }) => row(s.name, s.description, "skill", from));
  const served = servedRows(at);
  const ionNames = new Set(served.filter((r) => r.kind === "server").map((r) => r.name));
  return {
    skills: [
      ...rows("ion"),
      ...at.commands.map((c) => row(c.name, c.description, "command", "own")),
      ...rows("own"),
    ],
    servers: [
      ...served,
      ...at.own.filter((s) => !ionNames.has(s.name)).map((s) => row(s.name, "", "server", "own")),
    ],
  };
}

/** Your servers that are on, each followed by its resources (ion runs them, so it can list them). */
function servedRows(at: Pick<PickSource, "servers" | "resources">): PickInfo[] {
  return at.servers
    .filter((s) => s.on)
    .flatMap((s) => [
      row(s.name, "", "server", "ion"),
      ...(at.resources?.[s.name] ?? []).map((r) => ({
        ...row(r.name, r.uri, "resource", "ion"),
        ...{ server: s.name, uri: r.uri },
      })),
    ]);
}

/** A mention as the agent gets it: a server's name, or "<server> resource <uri>". */
const mentionOf = (p: PickInfo) => (p.kind === "resource" ? `${p.server} resource ${p.uri}` : p.name);

/** An ion's chat: every skill that's on (it reads them, or names them for a thread), and the servers that are on. */
export function ionPicks(at: Pick<PickSource, "skills" | "servers" | "resources">): Picks {
  const on = at.skills.filter((s) => s.on && !ambiguous(at.skills, s.name));
  return {
    skills: on
      .filter((s, i) => on.findIndex((x) => x.name === s.name) === i)
      .map((s) => row(s.name, s.description, "skill", s.own ? "own" : "ion")),
    servers: servedRows(at),
  };
}

/**
 * What you picked, as the run's agent takes it: its own commands by name (their text for one that can't run them),
 * skills it loads by name, ion's it can't load with their text; servers it has. Anything else is dropped.
 */
export function resolvePicks(
  agent: string,
  at: PickSource,
  names: { skills?: string[]; mentions?: string[] },
): { skills: PickedSkill[]; mentions: string[] } {
  const slash = pickStyle(agent) === "slash";
  const picked = Array.isArray(names.skills) ? names.skills.filter((n) => typeof n === "string") : [];
  const skills = picked.flatMap((n): PickedSkill[] => {
    const c = at.commands.find((x) => x.name === n);
    if (c)
      return [slash && c.runs ? { name: n, kind: "command" } : { name: n, kind: "command", body: c.body }];
    const s = winner(at.skills, n, agent)?.s;
    if (!s) return [];
    const body = reach(s, agent) === "text" ? at.bodyOf(s) : null;
    return [body ? { name: n, kind: "skill", body } : { name: n, kind: "skill" }];
  });
  const servers = chatPicks(agent, { ...at, commands: [] }).servers.map(mentionOf);
  const mentions = Array.isArray(names.mentions) ? names.mentions.filter((m) => typeof m === "string") : [];
  return { skills, mentions: mentions.filter((m) => servers.includes(m)) };
}

/**
 * What a message picked with "/" and "@", as this agent takes them (only what it can use); none when nothing was
 * picked or ion can't read them.
 */
export async function picksOfRun(
  source: ((agent: string, projectId: string) => Promise<PickSource>) | undefined,
  agent: string,
  names: { skills?: string[]; mentions?: string[] },
  projectId?: string | null,
): Promise<RunPicks | undefined> {
  const any = (v: unknown) => Array.isArray(v) && v.length > 0;
  if (!any(names.skills) && !any(names.mentions)) return undefined;
  const at = await source?.(agent, projectId ?? "").catch(() => undefined);
  return at ? resolvePicks(agent, at, names) : undefined;
}

/** What the chat shows as picked: the names that reached the agent. */
export const shownPicks = (p?: RunPicks) => ({
  ...(p?.skills?.length ? { skills: p.skills.map((x) => x.name) } : {}),
  ...(p?.mentions?.length ? { mentions: p.mentions } : {}),
});

/** Your words with what you picked, the way this agent takes them. */
export const agentText = (text: string, style: PickStyle | undefined, p?: RunPicks): string =>
  p ? withPicks(text, style ?? "tell", p) : text;

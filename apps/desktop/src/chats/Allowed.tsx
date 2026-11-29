import type { IonClient } from "@ion/client/browser";
import {
  Avatar,
  Eye,
  type LucideIcon,
  Pencil,
  Play,
  PlugZap,
  Settings as Cog,
  Webhook,
  X,
} from "@ion/design-system";
import { type AllowedLine, stripControl } from "@ion/schema";
import { useCallback, useEffect, useState } from "react";

/** Each kind of thing allowed, by its icon: a file written or read, a program started, a macOS service. */
export const KIND: Record<AllowedLine["op"], LucideIcon> = {
  write: Pencil,
  read: Eye,
  exec: Play,
  mach: Cog,
};
export const VERB: Record<AllowedLine["op"], string> = {
  write: "write",
  read: "read",
  exec: "start",
  mach: "use",
};
const SCOPE: Record<AllowedLine["scope"], string> = { chat: "this chat", project: "project" };

/** A target's start and its end: the end (a path's last part, else its last 16 characters) always shows. */
export function ends(text: string): [string, string] {
  const cut = text.lastIndexOf("/") + 1;
  const tail = cut > 0 && text.length - cut <= 24 ? text.slice(cut) : text.slice(-16);
  return [text.slice(0, text.length - tail.length), tail];
}

/**
 * A target in mono, cut in the middle as space runs out (tour, 2026-11-29: cut at the right edge, two files in one
 * folder looked the same): its start gives way, its end always shows; the whole of it on hover.
 */
export function Target({ text }: { text: string }) {
  const [head, tail] = ends(text);
  return (
    <span className="tg" title={text}>
      <span className="h">{head}</span>
      <span className="t">{tail}</span>
    </span>
  );
}

/** Who it's allowed to: an agent by its avatar, a hook or a server by its icon; its name beside. */
function Who({ l }: { l: AllowedLine }) {
  const agent = l.kind === "agent" ? /^agent:([^@]+)@/.exec(l.key)?.[1] : undefined;
  const Icon = l.kind === "hook" ? Webhook : PlugZap;
  return (
    <span className="who">
      {agent ? <Avatar harness={agent} /> : <Icon />}
      {l.who}
    </span>
  );
}

/** A chat's allowed lines, read again whenever the chat does something (`version`), and how to take one back. */
export type AllowedLines = { lines: AllowedLine[]; back: (l: AllowedLine) => void };

export function useAllowed(
  client: IonClient,
  chatId: string,
  version: number | string | undefined,
): AllowedLines {
  const [lines, setLines] = useState<AllowedLine[]>([]);
  useEffect(() => setLines([]), [chatId]);
  const read = useCallback(() => {
    // A hook's or a server's name and a path: stripped and clamped like an agent's words (commit review, 2026-11-29).
    const clean = (l: AllowedLine): AllowedLine => ({
      ...l,
      who: stripControl(l.who).slice(0, 60),
      shown: stripControl(l.shown).slice(0, 500),
    });
    void client.call("chat.allowed", { chatId }).then(
      (ls) => setLines(ls.map(clean)),
      () => {},
    );
  }, [client, chatId]);
  useEffect(read, [read, version]);
  const back = (l: AllowedLine) =>
    void client
      .call("chat.takeBack", { chatId, key: l.key, op: l.op, target: l.target, scope: l.scope })
      .then(read, read);
  return { lines, back };
}

/**
 * What's allowed past ion's sandbox for this chat (the user, 2026-11-29: here, near its changed files, never in
 * Settings): its Allow once items and its project's Always items, one line each, ✕ to take one back. Nothing when
 * there's none.
 */
export function Allowed({ allowed, shown = true }: { allowed: AllowedLines | undefined; shown?: boolean }) {
  if (!allowed?.lines.length || !shown) return null;
  return (
    <div className="allowed">
      <div className="lh2">Allowed</div>
      {allowed.lines.map((l) => (
        <Line key={`${l.scope} ${l.key} ${l.op} ${l.target}`} l={l} back={() => allowed.back(l)} />
      ))}
    </div>
  );
}

/**
 * A chat with no worktree (new, or archived) still shows its project's Always here, so each one can be taken back
 * from any chat in that project (commit review, 2026-11-29).
 */
export function AllowedPanel({ allowed }: { allowed: AllowedLines }) {
  return (
    <aside className="tools" aria-label="Allowed">
      <div className="panel">
        <Allowed allowed={allowed} />
      </div>
    </aside>
  );
}

/** One thing allowed: its kind, who, the target in mono (cut in the middle), its scope, ✕ to take it back. */
function Line({ l, back }: { l: AllowedLine; back: () => void }) {
  const Icon = KIND[l.op];
  const full = `${l.who} may ${VERB[l.op]} ${l.shown} (${SCOPE[l.scope]})`;
  return (
    <div className="alw" title={full}>
      <Icon />
      <Who l={l} />
      <Target text={l.shown} />
      <span className="sc">{SCOPE[l.scope]}</span>
      <button
        className="ib"
        type="button"
        title="Take back (in effect from its next step)"
        aria-label={`Take back: ${full}`}
        onClick={back}
      >
        <X />
      </button>
    </div>
  );
}

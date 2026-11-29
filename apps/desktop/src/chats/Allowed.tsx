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
import type { AllowedLine } from "@ion/schema";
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

/** A long target cut in the middle, both ends kept (the full one on hover). */
export function middle(text: string, max = 34): string {
  if (text.length <= max) return text;
  const head = Math.ceil((max - 1) / 2);
  return `${text.slice(0, head)}…${text.slice(text.length - (max - 1 - head))}`;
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

/**
 * What's allowed past ion's sandbox for this chat (the user, 2026-11-29: here, near its changed files, never in
 * Settings): its Allow once items and its project's Always items, one line each, ✕ to take one back. Nothing when
 * there's none. Read again whenever the chat does something (`version`).
 */
export function Allowed({
  client,
  chatId,
  version,
  shown = true,
}: {
  /** None: a panel with no chat (nothing to list). */
  client: IonClient | undefined;
  chatId: string | undefined;
  version: number | undefined;
  /** Its tab (Files) is the one shown. */
  shown?: boolean;
}) {
  const [lines, setLines] = useState<AllowedLine[]>([]);
  useEffect(() => setLines([]), [chatId]);
  const read = useCallback(() => {
    if (client && chatId) void client.call("chat.allowed", { chatId }).then(setLines, () => {});
  }, [client, chatId]);
  useEffect(read, [read, version]);
  if (!lines.length || !shown || !client || !chatId) return null;
  const back = (l: AllowedLine) =>
    void client
      .call("chat.takeBack", { chatId, key: l.key, op: l.op, target: l.target, scope: l.scope })
      .then(read, read);
  return (
    <div className="allowed">
      <div className="lh2">Allowed</div>
      {lines.map((l) => (
        <Line key={`${l.scope} ${l.key} ${l.op} ${l.target}`} l={l} back={() => back(l)} />
      ))}
    </div>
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
      <span className="tg" title={l.shown}>
        {middle(l.shown)}
      </span>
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

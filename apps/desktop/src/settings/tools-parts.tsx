import { Link, type LucideIcon, MessageSquare, ShieldOff } from "@ion/design-system";
import type { IonClient } from "@ion/client/browser";
import type { OutsideLevel, ToolOrigin, ToolsInfo } from "@ion/schema";
import { type ReactNode, useEffect, useRef } from "react";
import { openLink } from "../opener.js";
import { Mark, type MarkKind } from "./marks.js";

/** What each Tools tab is given: the list, how to show a change, and the row a chat's link opened. */
export type TabProps = {
  client: IonClient;
  info: ToolsInfo;
  set: (t: ToolsInfo) => void;
  at?: string | null;
};
/** What a tab's rows share: the calls, whether the keychain is locked, and the row a chat's link opened. */
export type Part = { client: IonClient; set: (t: ToolsInfo) => void; locked: boolean; at: string | null };
export const partOf = (p: TabProps): Part => ({
  client: p.client,
  set: p.set,
  locked: !!p.info.keychainProblem,
  at: p.at ?? null,
});

/** What a connection, hook or skill shows beside its name when it's off for a reason. */
export type State = "New" | "Changed" | "Can't check" | "Can't reach";

/**
 * New (never turned on), Changed (it runs something else since you turned it on). With the keychain locked ion can't
 * check what you turned on, so what isn't on and isn't new reads Can't check, never Changed.
 */
export function stateOf(x: { on: boolean; new?: true; changed?: true }, locked: boolean): State | null {
  if (x.new) return "New";
  if (locked && !x.on) return "Can't check";
  return x.changed ? "Changed" : null;
}

/** Long commands end in "…". */
export const short = (s: string, most = 60) => (s.length > most ? `${s.slice(0, most - 1)}…` : s);

/** Where a source opens: the link ion found for it (a registry id's repo), or the https link given. */
const linkOf = (o: ToolOrigin) => o.link ?? (o.source?.startsWith("https://") ? o.source : undefined);

/** Its source: a link icon that opens it, the source as written when there's nothing to open, or "Unknown source". */
function Source({ o }: { o: ToolOrigin }) {
  const link = linkOf(o);
  if (link)
    return (
      <button
        className="ib"
        type="button"
        title={o.source ?? link}
        aria-label="Source"
        onClick={() => void openLink(link).catch(() => {})}
      >
        <Link />
      </button>
    );
  return <span title={o.source}>{o.source ? short(o.source, 40) : "Unknown source"}</span>;
}

/**
 * Where a row came from: its source and, for one a chat's agent added, that chat. One you added yourself with no
 * source says nothing.
 */
function Origin({ o }: { o: ToolOrigin }) {
  if (o.by === "you" && !o.source) return null;
  return (
    <span className="org">
      <Source o={o} />
      {o.by === "agent" && (
        <span title="Added by a chat">
          <MessageSquare />
          <span className="ct">{o.chatTitle ?? "A chat"}</span>
        </span>
      )}
    </span>
  );
}

/** A row's state that needs you, as an icon with its words on hover (the user, 2026-11-29), by the chip it was. */
const MARK_OF: Record<string, [MarkKind, string]> = {
  Changed: ["changed", "Changed since you turned it on"],
  "Can't check": ["unchecked", "Can't check: the keychain is locked"],
  "Can't reach": ["unreachable", "Can't reach"],
  Differs: ["differs", "Differs"],
};

/** A label (New, Built in, From Claude Code) as a chip; a state (Changed, Can't reach, Differs) as its mark. */
function ChipOrMark({ chip, title }: { chip: string | null | undefined; title: string | undefined }) {
  if (!chip) return null;
  const mark = MARK_OF[chip];
  if (mark) return <Mark kind={mark[0]} text={title ? `${mark[1]}: ${title}` : mark[1]} />;
  return (
    <span className="chip" {...(title ? { title } : {})}>
      {chip}
    </span>
  );
}

/**
 * The lab's .trow: an icon, the name (and a chip, and where it came from), one line under it, then what it works
 * with, then its controls. `at`: the row a chat's link opened (shown, and scrolled to).
 */
export function ToolRow(p: {
  icon: LucideIcon;
  name: string;
  chip?: string | null;
  line?: ReactNode;
  /** Words on hover of the name (a skill's description: rows show no more than their name and state). */
  nameTitle?: string;
  mid?: ReactNode;
  end?: ReactNode;
  origin?: ToolOrigin;
  at?: boolean;
  /** What the chip means, on hover. */
  chipTitle?: string;
  /** States that need you, as marks after the name. */
  marks?: ReactNode;
  /** "New" before the chip (an agent's own server that appeared since ion last listed them). */
  fresh?: boolean;
  /** Not in use in ion (an agent's own, with its own tools off). */
  dim?: boolean;
  /** An agent's own (it stays in use with "Use ion's tools" off). */
  own?: boolean;
}) {
  const Icon = p.icon;
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (p.at) ref.current?.scrollIntoView?.({ block: "center" });
  }, [p.at]);
  return (
    <div
      className={["trow", p.at && "at", p.dim && "dim", p.own && "own"].filter(Boolean).join(" ")}
      ref={ref}
    >
      <span className="ti">
        <Icon />
      </span>
      <div>
        <span className="tname" title={p.nameTitle}>
          {p.name}
        </span>
        {p.fresh && <span className="chip">New</span>}
        <ChipOrMark chip={p.chip} title={p.chipTitle} />
        {p.marks}
        {p.origin && <Origin o={p.origin} />}
        {p.line && <div className="s">{p.line}</div>}
      </div>
      <span className="hsup">{p.mid}</span>
      <div className="acts2">{p.end}</div>
    </div>
  );
}

/** What each level reaches, plainly, on hover (security review, 2026-11-29). */
/** Each level in a short word, shown beside its icon (security review, 2026-11-29: never an icon alone). */
export const OUTSIDE_LABEL: Record<OutsideLevel, string> = {
  write: "Writes outside",
  loose: "Looser sandbox",
  none: "No sandbox",
};

export const OUTSIDE_TITLE: Record<OutsideLevel, string> = {
  write: "Writes outside the chat's folder: click to keep it in",
  loose: "Looser sandbox: click to put it back",
  none: "No sandbox: it could read ion's own files. Click to put it back",
};

/**
 * Let out of ion's sandbox (Always, asked when the sandbox blocked it; the user, 2026-11-29): an icon, "Outside the
 * sandbox" on hover; a click keeps it in again (`tools.keepInSandbox` with its key), then `done`.
 */
export function OutsideMark(p: {
  name: string;
  k: string;
  level: OutsideLevel;
  client: IonClient;
  done: () => void;
}) {
  return (
    <button
      className="ib out"
      type="button"
      title={OUTSIDE_TITLE[p.level]}
      aria-label={`Keep ${p.name} in the sandbox`}
      onClick={() => void p.client.call("tools.keepInSandbox", { key: p.k }).then(p.done, p.done)}
    >
      <ShieldOff />
      <span aria-hidden="true">{OUTSIDE_LABEL[p.level]}</span>
    </button>
  );
}

/** Your tools read again (after a change that answers nothing of them). */
export const reread = (part: { client: IonClient; set: (t: ToolsInfo) => void }) => () =>
  void part.client.call("tools.list", {}).then(part.set, () => {});

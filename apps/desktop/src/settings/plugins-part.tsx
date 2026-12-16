import { AppActions } from "./AppActions.js";
import { Instructions } from "./Instructions.js";
import type { IonClient } from "@ion/client/browser";
import {
  AppWindow,
  Avatar,
  BookOpen,
  Bot,
  Check,
  FileCode,
  Globe,
  KeyRound,
  type LucideIcon,
  PlugZap,
  Puzzle,
  ShieldOff,
  ShieldX,
  SquareTerminal,
  Webhook,
} from "@ion/design-system";
import type { HarnessInfo, PartReview, PluginPart, PluginPartKind, PluginUse } from "@ion/schema";
import { Fragment, type ReactNode, useEffect, useState } from "react";
import { useCallError } from "../callError.js";
import { ION_WHERE, partName, type PartRowData, tokensText, USE_NAMES } from "./plugins-data.js";
import { AccessFields, NeedMark, Needs, useAccess } from "./server-access.js";
import { OUTSIDE_LABEL, OUTSIDE_TITLE } from "./tools-parts.js";
import { Switch } from "./Switch.js";
import { ErrorLine, Mark } from "./marks.js";

/**
 * One part of a plugin, as the lab's prow draws it (Plan 24 Task 6): its kind, its name (a hook by its event), a chip
 * (Changed, Can't run here, Not used lately), its line (matcher, what it runs, what it uses, its size, what it needs),
 * where it runs (faces), then Review, Refuse if it fails, and its switch.
 */

export const KIND: Record<PluginPartKind, [LucideIcon, string]> = {
  skill: [BookOpen, "Skill"],
  mcp: [PlugZap, "MCP server"],
  hook: [Webhook, "Hook"],
  command: [SquareTerminal, "Command"],
  agent: [Bot, "Subagent"],
  "output-style": [Puzzle, "Output style"],
  other: [Puzzle, "Other"],
};

const USE_ICON: Record<PluginUse, LucideIcon> = {
  python: FileCode,
  node: FileCode,
  network: Globe,
  "claude-account": KeyRound,
  shell: AppWindow,
};

const labelOf = (agents: HarnessInfo[], id: string) => agents.find((h) => h.id === id)?.label ?? id;
const ALL = ["claude-code", "codex", "grok-build", "opencode"];

/** Where it runs, in words: a hook in ion (when), every agent, or the agents that read it themselves. */
function whereText(p: Pick<PluginPart, "runsIn" | "event" | "kind">, agents: HarnessInfo[]): string {
  if (p.runsIn === "ion") return p.kind === "hook" ? (ION_WHERE[p.event ?? ""] ?? "ion") : "Every agent";
  if (ALL.every((a) => p.runsIn.includes(a))) return "Every agent";
  const names = p.runsIn.map((a) => labelOf(agents, a)).join(", ");
  return p.runsIn.length === 1 ? `${names} only` : names;
}

/** The faces column: ion's face for a hook ion runs, a check for every agent, else each agent's face. */
export function Where({
  p,
  agents,
}: {
  p: Pick<PluginPart, "runsIn" | "event" | "kind">;
  agents: HarnessInfo[];
}) {
  const text = whereText(p, agents);
  let faces: ReactNode;
  if (p.runsIn === "ion" && p.kind === "hook") faces = <Avatar ion="chief" />;
  else if (text === "Every agent") faces = <Check />;
  else faces = (p.runsIn as string[]).map((a) => <Avatar key={a} harness={a} />);
  return (
    <span className="all" title={text}>
      {faces}
      <span className="wt">{text}</span>
    </span>
  );
}

/** Its size in each agent's prompt: the most any loads, each agent's on hover. Nothing is turned off for it. */
export function Tokens({ tokens, agents }: { tokens?: Record<string, number>; agents: HarnessInfo[] }) {
  const all = Object.entries(tokens ?? {});
  if (!all.length) return null;
  const most = Math.max(...all.map(([, n]) => n));
  const title = all.map(([a, n]) => `${labelOf(agents, a)} ${tokensText(n)}`).join(" · ");
  return (
    <span className="part" title={title}>
      {tokensText(most)} tokens
    </span>
  );
}

export const Uses = ({ uses, fresh }: { uses: PluginUse[]; fresh?: boolean }) =>
  uses.map((u) => {
    const Icon = USE_ICON[u];
    return (
      <span key={u} className={`part use${fresh ? " warn" : ""}`}>
        <Icon style={{ marginInlineEnd: 4 }} />
        {fresh ? `New: ${USE_NAMES[u]}` : USE_NAMES[u]}
      </span>
    );
  });

/** Why it can't run here at all: it runs nowhere, or only in Claude Code for a reason ion can't serve. */
const cantRun = (p: PluginPart) =>
  Array.isArray(p.runsIn) && !p.runsIn.length ? (p.why ?? "Can't run here") : null;

/**
 * What a part's state needs of you, as icons by its name (the user, 2026-11-29: icons with words on hover, not lines):
 * it can't run here, it changed (Review), not used lately, the key or sign-in its server needs.
 */
function PartMarks({ p }: { p: PluginPart }) {
  const cant = cantRun(p);
  return (
    <>
      {cant && <Mark kind="cantRun" text={cant} />}
      {!cant && p.changed && <Mark kind="changed" text="Changed: review it to turn it on" />}
      {!cant && !p.changed && p.stale && <Mark kind="stale" text="Not used lately" />}
      <NeedMark needs={p.needs} missing={p.missing} />
    </>
  );
}

/**
 * "Can't fully run on Codex, …": the agents a part can't fully run on, and why on hover (a warning); a hook whose
 * rules on the conversation fire on Claude Code only, a muted note (the user, 2026-11-29); nothing when neither.
 */
function CantFully({ p, agents }: { p: PluginPart; agents: HarnessInfo[] }) {
  return (
    <>
      {p.conversation && (
        <span className="part" title="Its other rules run on every agent">
          Rules on the conversation: Claude Code only
        </span>
      )}
      {p.partial?.length ? (
        <Mark
          kind="alert"
          text={[`Can't fully run on ${p.partial.map((a) => labelOf(agents, a)).join(", ")}`, p.why]
            .filter(Boolean)
            .join(": ")}
        />
      ) : null}
    </>
  );
}

/**
 * The part's line: what it uses, its size, the agents it can't fully run on, what it needs; never a command, a matcher
 * or a path (the user, 2026-11-30: those stay in its files).
 */
function Line({ row, agents, flat }: { row: PartRowData; agents: HarnessInfo[]; flat: boolean }) {
  const p = row.parts[0]!;
  const more = row.parts.slice(1).map(partName);
  const given = (p.keys ?? []).filter((k) => !p.missing?.includes(k));
  return (
    <>
      {more.length > 0 && <span className="part">and {more.join(", ")}</span>}
      <Uses uses={p.uses} />
      {/* On another tab its row reads as that tab's own rows: no size (the question box tour, 2026-11-30). */}
      {!flat && <Tokens tokens={p.tokens} agents={agents} />}
      <CantFully p={p} agents={agents} />
      {/* Every ${NAME} it uses is on its row once: the ones given here, the rest on its "Needs a key" mark. */}
      {given.length ? (
        <span className="part" title="Keys it uses">
          <KeyRound />
          <span className="mono">{given.join(", ")}</span>
        </span>
      ) : null}
    </>
  );
}

/**
 * What a part's controls do: turn its parts on or off, set refuse-if-it-fails, open its review; `access`: a server's
 * keys and sign-in, as your own connections have them (`saved`: once a key is kept).
 */
export type PartActs = {
  turn: (parts: PluginPart[], on: boolean) => void;
  refuse?: (p: PluginPart, on: boolean) => void;
  /** A part let out of ion's sandbox (Always), kept in again (the user, 2026-11-29). */
  keepIn?: (p: PluginPart) => void;
  review?: (p: PluginPart) => void;
  access?: { client: IonClient; saved: () => void };
};

type RowProps = {
  app?: string | undefined;
  single?: boolean;
  row: PartRowData;
  agents: HarnessInfo[];
  acts: PartActs;
  plugin?: string;
  /** On another tab: a plain row, not indented under its plugin. */
  flat?: boolean;
};

/** A part's row (`.trow.sub`), indented under its plugin; a server's with its Add key or Sign in. */
export function PartRow(p: RowProps) {
  const first = p.row.parts[0]!;
  const access = p.acts.access;
  if (first.setup)
    return (
      <>
        <RowLine {...p} />
        <div className="srow" role="status">
          {first.setup}
          {access && (
            <button type="button" className="btn" onClick={access.saved}>
              Retry
            </button>
          )}
        </div>
      </>
    );
  if (first.kind === "mcp" && first.connection && access)
    return <ServerPartRow {...p} access={access} id={first.connection} />;
  return <RowLine {...p} />;
}

/** A plugin's server: what it needs (a key, a sign-in) and its boxes under the row, as your own connections. */
function ServerPartRow(p: RowProps & { access: NonNullable<PartActs["access"]>; id: string }) {
  const first = p.row.parts[0]!;
  const a = useAccess(p.access.client, p.id, p.access.saved);
  const need = (
    <Needs
      needs={first.needs}
      onSignIn={() => void a.signIn()}
      onKey={() => a.setOpen(a.open === "key" ? null : "key")}
    />
  );
  return (
    <>
      <RowLine {...p} need={need} />
      <AccessFields open={a.open} missing={first.missing ?? []} saveKeys={a.saveKeys} signIn={a.signIn} />
      <ErrorLine error={a.error} onClear={a.clear} />
    </>
  );
}

function RowLine(p: RowProps & { need?: ReactNode }) {
  const first = p.row.parts[0]!;
  const [Icon, kind] = KIND[first.kind];
  const name = partName(first);
  if (p.app) {
    let label = <span>{name}</span>;
    if (first.kind === "skill" && p.acts.access)
      label = <Instructions label={name} name={p.app} client={p.acts.access.client} part={first.id} />;
    if (first.kind === "mcp" && first.on && p.acts.access)
      label = <AppActions client={p.acts.access.client} label={name} name={p.app} part={first.id} />;
    const title = (first.kind === "mcp" ? "MCP" : kind) + " · " + name;
    return (
      <div className="app-line">
        {label}
        <PartMarks p={first} />
        <Uses uses={first.uses} />
        <span className="sp" />
        <PartEnd single={!!p.single} row={p.row} acts={p.acts} name={title} need={p.need} />
      </div>
    );
  }
  return (
    <div className={p.flat ? "trow" : "trow sub"}>
      <span className="ti" title={kind}>
        <Icon />
      </span>
      <div>
        <span className="tname">{name}</span>
        <PartMarks p={first} />
        {p.plugin && (
          <span className="org">
            <span title="From a plugin">
              <Puzzle />
              {p.plugin}
            </span>
          </span>
        )}
        <div className="s">
          <Line row={p.row} agents={p.agents} flat={Boolean(p.flat)} />
        </div>
      </div>
      <span className="hsup">{!cantRun(first) && <Where p={first} agents={p.agents} />}</span>
      <PartEnd row={p.row} acts={p.acts} name={name} need={p.need} />
    </div>
  );
}

/**
 * A part's controls: what a server needs, Review when changed, Refuse if it fails for a hook ion runs, its switch (none
 * if it can't run).
 */
function PartEnd(p: { single?: boolean; row: PartRowData; acts: PartActs; name: string; need?: ReactNode }) {
  const first = p.row.parts[0]!;
  // Only where a failure can refuse: a call (before a tool) or a message (before it's sent); the daemon's rule.
  const ionHook =
    first.kind === "hook" &&
    first.runsIn === "ion" &&
    ["PreToolUse", "UserPromptSubmit"].includes(first.event ?? "");
  return (
    <div className="acts2">
      {p.need}
      {first.changed && p.acts.review && (
        <button className="btn" type="button" onClick={() => p.acts.review?.(first)}>
          Review
        </button>
      )}
      {first.outside && p.acts.keepIn && (
        <button
          className="ib out"
          type="button"
          title={OUTSIDE_TITLE[first.outside]}
          aria-label={`Keep ${p.name} in the sandbox`}
          onClick={() => p.acts.keepIn?.(first)}
        >
          <ShieldOff />
          <span aria-hidden="true">{OUTSIDE_LABEL[first.outside]}</span>
        </button>
      )}
      {ionHook && p.acts.refuse && (
        <span className="swl" title="Refuse the call if this hook fails">
          <ShieldX />
          <Switch
            label="Refuse if it fails"
            on={!!first.failClosed}
            onPick={(v) => p.acts.refuse?.(first, v)}
          />
        </span>
      )}
      {!p.single && !cantRun(first) && (
        <Switch
          label={p.name}
          on={p.row.parts.some((x) => x.on)}
          disabled={!!first.changed || (!!first.setup && !first.on)}
          onPick={(v) => p.acts.turn(p.row.parts, v)}
        />
      )}
    </div>
  );
}

/** "+import os" green, "-old" red, the rest as it is. */
const DiffText = ({ text }: { text: string }) => (
  <pre>
    {text.split("\n").map((l, i) => (
      <Fragment key={i}>
        {i > 0 && "\n"}
        {l.startsWith("+") || l.startsWith("-") ? (
          <span className={l[0] === "+" ? "add" : "del"}>{l}</span>
        ) : (
          l
        )}
      </Fragment>
    ))}
  </pre>
);

/** Cancel, and Turn on as it is now; with nothing to compare, a plain Turn on anyway (Plan 24 Task 6 review, 2026-11-29). */
function ReviewActs(p: {
  review: PartReview | null;
  unseen: boolean;
  done: (turned: boolean, r?: PartReview) => void;
}) {
  return (
    <div className="acts">
      <button className="btn" type="button" onClick={() => p.done(false)}>
        Cancel
      </button>
      <button
        className={p.unseen ? "btn" : "btn pri"}
        type="button"
        disabled={!p.review}
        onClick={() => p.done(true, p.review!)}
      >
        {p.unseen ? "Turn on anyway" : "Turn on as it is now"}
      </button>
    </div>
  );
}

/**
 * Review of a changed part (the user, 2026-11-28): its changed files against the commit installed and what it newly
 * uses, then Turn on as it is now (the hash shown here: files changed again since are refused).
 */
export function ReviewPanel(p: {
  client: IonClient;
  plugin: string;
  part: PluginPart;
  commit: string;
  done: (turned: boolean, r?: PartReview) => void;
}) {
  const [review, setReview] = useState<PartReview | null>(null);
  const [error, run, clear] = useCallError();
  const { client, plugin } = p;
  const id = p.part.id;
  useEffect(
    () => run(client.call("plugins.review", { name: plugin, part: id }), setReview),
    [client, plugin, id, run],
  );
  const unseen = !!review?.unseen;
  return (
    <div className="pdiff">
      <ErrorLine error={error} onClear={clear} />
      {review && unseen && <div className="perr">{review.note}</div>}
      {review && (
        <>
          <div>
            <Uses uses={review.newUses} fresh /> {review.newUses.length > 0 && "· "}against{" "}
            <span className="mono">{p.commit.slice(0, 7)}</span>
            {review.note && !unseen && <span className="warn"> · {review.note}</span>}
          </div>
          {review.files.map((f) => (
            <Fragment key={f.path}>
              <div className="pf">{f.path}</div>
              <DiffText text={f.diff} />
            </Fragment>
          ))}
        </>
      )}
      <ReviewActs review={review} unseen={unseen} done={p.done} />
    </div>
  );
}

import type { IonClient } from "@ion/client/browser";
import { PlugZap, Wrench } from "@ion/design-system";
import type { HarnessInfo, McpToolInfo, OwnServerInfo, ToolsInfo } from "@ion/schema";
import { type ReactNode, useState } from "react";
import { useCallError } from "../callError.js";
import { AccessFields, NeedMark, Needs, useAccess } from "./server-access.js";
import { Switch } from "./Switch.js";
import { ServerToolsList } from "./ToolsServerTools.js";
import { OutsideMark, reread, short, stateOf, ToolRow } from "./tools-parts.js";
import {
  Faces,
  fromOf,
  type Merged,
  merge,
  OwnRow,
  offIn,
  ShadowMark,
  type Whose,
  whoseRows,
} from "./tools-own.js";
import { projectsFile } from "../projectName.js";
import { ErrorLine } from "./marks.js";

type Part = {
  client: IonClient;
  agents: HarnessInfo[];
  set: (t: ToolsInfo) => void;
  locked: boolean;
  /** The connection a chat's link opened. */
  at?: string | null;
};

/** What a server runs, or where it connects (no query): the same setup reads the same, whoever has it. */
function launchOf(s: McpToolInfo): string {
  if (s.transport === "stdio") return [s.command, ...s.args].join(" ");
  try {
    const u = new URL(s.url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return s.url;
  }
}

/** An agent's own server's line: what it runs, or its host. */
function ownLine(launch: string) {
  if (!/^https?:\/\//.test(launch)) return <code title={launch}>{short(launch)}</code>;
  return new URL(launch).host;
}

/** Where it connects (the host, never the path or a value) or what it runs (one line; all of it on hover). */
function whereOf(s: McpToolInfo) {
  if (s.transport === "stdio") {
    const run = [s.command, ...s.args].join(" ");
    return <code title={run}>{short(run)}</code>;
  }
  try {
    return new URL(s.url).host;
  } catch {
    return short(s.url);
  }
}

/** Opens a server's tools under its row (only one that's on). */
function ToolsButton(p: { s: McpToolInfo; open: boolean; onClick: () => void }) {
  if (!p.s.on) return null;
  return (
    <button
      className={`ib${p.open ? " on" : ""}`}
      type="button"
      title="Tools"
      aria-label={`Tools of ${p.s.name}`}
      aria-expanded={p.open}
      onClick={p.onClick}
    >
      <Wrench />
    </button>
  );
}

/** What a server of yours needs, and whether ion's wins over an agent's own of its name. */
function ServerMarks(p: {
  s: McpToolInfo;
  r: Merged<McpToolInfo>;
  all: Merged<McpToolInfo>[];
  agents: HarnessInfo[];
}) {
  return (
    <>
      <NeedMark needs={p.s.needs} missing={p.s.missing ?? []} />
      <ShadowMark all={p.all} r={p.r} agents={p.agents} />
    </>
  );
}

function ServerRow(p: { s: McpToolInfo; part: Part; r: Merged<McpToolInfo>; all: Merged<McpToolInfo>[] }) {
  const { s, part, r } = p;
  const { error, clear, run, open, setOpen, signIn, saveKeys } = useAccess(part.client, s.id, part.set);
  const [tools, setTools] = useState(false);
  const state = s.needs === "can't reach" ? "Can't reach" : stateOf(s, part.locked);
  const chip = state ?? (r.differs ? "Differs" : null);
  const missing = s.missing ?? [];
  return (
    <>
      <ToolRow
        icon={PlugZap}
        name={s.name}
        chip={chip}
        {...(chip === "Differs" && r.differs ? { chipTitle: r.differs } : {})}
        marks={<ServerMarks s={s} r={r} all={p.all} agents={part.agents} />}
        line={whereOf(s)}
        {...(s.origin ? { origin: s.origin } : {})}
        at={part.at === s.name}
        mid={<Faces who={r.agents} agents={part.agents} />}
        end={
          <>
            <Needs
              needs={s.needs}
              onSignIn={() => void signIn()}
              onKey={() => setOpen(open === "key" ? null : "key")}
            />
            <ToolsButton s={s} open={tools} onClick={() => setTools(!tools)} />
            {s.outside && (
              <OutsideMark
                name={s.name}
                k={`server:${s.id}`}
                level={s.outside}
                client={part.client}
                done={reread(part)}
              />
            )}
            <Switch
              label={s.name}
              on={s.on}
              onPick={(on) => run(part.client.call("tools.setOn", { kind: "mcp", id: s.id, on }), part.set)}
            />
          </>
        }
      />
      {tools && <ServerToolsList client={part.client} id={s.id} />}
      <AccessFields open={open} missing={missing} saveKeys={saveKeys} signIn={signIn} />
      <ErrorLine error={error} onClear={clear} />
    </>
  );
}

/** Your mcp.json's servers (ion's) and each agent's own, one row per setup. */
function rowsOf(info: ToolsInfo): Merged<McpToolInfo>[] {
  // Matched by what makes a setup the same (task review, 2026-11-21: env, header and query names too): ion's hash.
  const ion = info.mcp.map((s) => ({ agent: "ion", name: s.name, key: s.match ?? launchOf(s), item: s }));
  const own = info.own.servers
    .filter((s) => !s.repo)
    .map((s) => ({ agent: s.agent, name: s.name, key: s.match, ...(s.new ? { fresh: s.new } : {}) }));
  return merge<McpToolInfo>([...ion, ...own], "Runs something else");
}

/**
 * A server in a project's own file (security review, 2026-11-21: the repo wrote it, not you): its switch, off until you
 * turn it on, which is consent to exactly what it runs; one that runs code from the repo has none: ion asks in each chat.
 */
function RepoRow({ s, part }: { s: OwnServerInfo; part: Part }) {
  const [error, run, clear] = useCallError();
  const repo = s.repo!;
  return (
    <>
      <ToolRow
        icon={PlugZap}
        name={s.name}
        chip={repo.asks ? null : stateOf(repo, part.locked)}
        origin={fromOf(`From ${projectsFile(repo.project, repo.file)}`)}
        line={
          <>
            {/* As the repo wrote it, whole (a URL's query too): it's yours to judge. */}
            <code title={s.launch}>{short(s.launch)}</code>
            {repo.headers && <span className="part">Headers: {repo.headers.join(", ")}</span>}
            {repo.env && <span className="part">Env: {repo.env.join(", ")}</span>}
          </>
        }
        mid={<Faces who={[s.agent]} agents={part.agents} />}
        own
        end={
          repo.asks ? (
            <span className="s">Asks in each chat</span>
          ) : (
            <Switch
              label={s.name}
              on={repo.on}
              onPick={(on) =>
                run(part.client.call("tools.setOn", { kind: "repo", id: repo.id, on }), part.set)
              }
            />
          )
        }
      />
      <ErrorLine error={error} onClear={clear} />
    </>
  );
}

/**
 * Settings → Tools → Connections: each server in your mcp.json (what it needs, and on or off), and each agent's own
 * (read-only: they're the agent's), filtered by whose.
 */
export function Connections(p: {
  client: IonClient;
  agents: HarnessInfo[];
  info: ToolsInfo;
  set: (t: ToolsInfo) => void;
  at?: string | null;
  whose: Whose;
  /** Plugins' servers (Plan 24 Task 6), after ion's own. */
  extra?: ReactNode[];
}) {
  const { info } = p;
  const extra = p.whose === "all" || p.whose === "ion" ? (p.extra ?? []) : [];
  const part: Part = { ...p, locked: !!info.keychainProblem, at: p.at ?? null };
  const all = rowsOf(info);
  const rows = whoseRows(all, p.whose);
  const launch = new Map(info.own.servers.map((s) => [`${s.agent}:${s.name}`, s.launch]));
  const leftOut = p.whose === "all" || p.whose === "ion" ? info.leftOut : [];
  const repos = info.own.servers.filter((s) => s.repo && (p.whose === "all" || p.whose === s.agent));
  return (
    <>
      {(rows.length > 0 || leftOut.length > 0 || repos.length > 0 || extra.length > 0) && (
        <div className="group">
          {rows.map((r, i) =>
            r.ion ? (
              <ServerRow key={`ion:${r.ion.id}`} s={r.ion} part={part} r={r} all={all} />
            ) : (
              <OwnRow
                key={`${r.name}:${i}`}
                icon={PlugZap}
                r={r}
                agents={p.agents}
                off={offIn(r, info.own, "servers", p.agents)}
                marks={<ShadowMark all={all} r={r} agents={p.agents} />}
                line={ownLine(launch.get(`${r.agents[0]}:${r.name}`) ?? "")}
              />
            ),
          )}
          {extra}
          {repos.map((s) => (
            <RepoRow key={s.repo?.id} s={s} part={part} />
          ))}
          {leftOut.map((l) => (
            <ToolRow key={l.name} icon={PlugZap} name={l.name} line={l.why} />
          ))}
        </div>
      )}
    </>
  );
}

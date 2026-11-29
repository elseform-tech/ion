import { BookOpen } from "@ion/design-system";
import { type HarnessInfo, promptTokens, type SkillInfo } from "@ion/schema";
import { tokensText } from "./plugins-data.js";
import { useCallError } from "../callError.js";
import type { SettingsData } from "./data.js";
import { Switch } from "./Switch.js";
import { type Part, partOf, stateOf, type TabProps, ToolRow } from "./tools-parts.js";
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
import { projectName } from "../projectName.js";
import type { ReactNode } from "react";
import { ErrorLine } from "./marks.js";

/**
 * Its description, and its size in an agent's prompt (Plan 22 Task 5, in Plan 24 Task 6: its name and description are
 * what every agent loads). Shown only; nothing is turned off for it.
 */
const about = (s: SkillInfo) => (
  <>
    <span className="clamp" title={s.description}>
      {s.description}
    </span>
    <span className="part">{tokensText(promptTokens(`${s.name}: ${s.description}`))} tokens</span>
  </>
);

/** One of ion's skills (ion passes it to Claude Code when on): who has it, by face, and its switch. */
function SkillRow(p: { s: SkillInfo; r: Merged<SkillInfo>; part: Part; agents: HarnessInfo[] }) {
  const { s, part } = p;
  const [error, run, clear] = useCallError();
  const ion = Object.values(s.support).includes("ion");
  const state = ion ? stateOf(s, part.locked) : null;
  const chip = state ?? (p.r.differs ? "Differs" : null);
  return (
    <>
      <ToolRow
        icon={BookOpen}
        name={s.name}
        chip={chip}
        {...(chip === "Differs" && p.r.differs ? { chipTitle: p.r.differs } : {})}
        {...(s.origin ? { origin: s.origin } : {})}
        {...(s.project ? { origin: fromOf(`${projectName(s.project)}'s skills`) } : {})}
        at={part.at === s.name}
        mid={<Faces who={p.r.agents} agents={p.agents} />}
        line={about(s)}
        end={
          ion ? (
            <Switch
              label={s.name}
              on={s.on}
              onPick={(on) => run(part.client.call("tools.setOn", { kind: "skill", id: s.id, on }), part.set)}
            />
          ) : null
        }
      />
      <ErrorLine error={error} onClear={clear} />
    </>
  );
}

/**
 * Settings → Tools → Skills: ion's (on or off) and each agent's own (read-only), one row per skill several have with
 * the same files. `at`: the skill a chat's link opened.
 */
export function Skills(p: TabProps & { data: SettingsData; whose: Whose; extra?: ReactNode[] }) {
  const part = partOf(p);
  const agents = p.data.harnesses;
  // Who has it: ion when it passes it (its switch), and each agent that loads it itself (task review, 2026-11-21).
  const items = p.info.skills.flatMap((s) => {
    const ion = !s.own && Object.values(s.support).includes("ion") ? ["ion"] : [];
    const who = [...ion, ...(s.readers ?? (s.own ? [s.own] : []))];
    return [...new Set(who)].map((agent) => ({ agent, name: s.name, key: s.hash, item: s }));
  });
  const all = merge(items, "Different files");
  const rows = whoseRows(all, p.whose);
  const extra = p.whose === "all" || p.whose === "ion" ? (p.extra ?? []) : [];
  if (!rows.length && !extra.length) return null;
  const first = (r: Merged<SkillInfo>) => p.info.skills.find((s) => s.name === r.name);
  return (
    <div className="group">
      {rows.map((r, i) => {
        const s = first(r);
        if (r.ion) return <SkillRow key={r.ion.id} s={r.ion} r={r} part={part} agents={agents} />;
        return (
          <OwnRow
            key={`${r.name}:${i}`}
            icon={BookOpen}
            r={r}
            agents={agents}
            off={offIn(r, p.info.own, "skills", agents)}
            // Its own files, named like one of ion's that's on: ion's is used (the same files are one row).
            marks={<ShadowMark all={all} r={r} agents={agents} />}
            line={s ? about(s) : null}
          />
        );
      })}
      {extra}
    </div>
  );
}

import { Avatar, CircleAlert, List, type LucideIcon } from "@ion/design-system";
import { ready, type SettingsData } from "./data.js";
import type { HarnessInfo } from "@ion/schema";
import { Mark } from "./marks.js";

/** One menu of an agent's models; "Default" (the empty value) is the agent's own. A long list stays one line. */
export function ModelMenu(p: {
  models: HarnessInfo["models"];
  value: string;
  onChange: (model: string) => void;
  /** Its name for screen readers (default "Model"). */
  label?: string;
  disabled?: boolean;
}) {
  return (
    <select
      className="val"
      aria-label={p.label ?? "Model"}
      disabled={p.disabled}
      value={p.value}
      onChange={(e) => p.onChange(e.target.value)}
    >
      <option value="">Default</option>
      {p.models.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ))}
    </select>
  );
}

/** An agent's button: picked ("on"), the one "Your order" runs on now ("now"), or neither. */
function classOf(id: string, value: string | null | undefined, now: string | null | undefined): string {
  if (id === value) return "on";
  return id === now ? "now" : "";
}

function agentProblem(h: HarnessInfo): string | undefined {
  if (ready(h)) return undefined;
  if (!h.installed) return "Not installed";
  return h.signInUnknown ? "Couldn't check sign-in" : "Not signed in";
}

/** Agent avatars, in the ion's colour when given. An unavailable agent says why and cannot be picked. */
export function AgentPicker(p: {
  agents: HarnessInfo[];
  value: string | null | undefined;
  color?: string | null;
  onPick: (id: string) => void;
  /** Its name for screen readers (default "Agent"). */
  label?: string;
  /**
   * What none picked follows first ("Your order", or "Strongest"; on: none is set; `now`: the agent it's on, marked),
   * and picking it goes back to it.
   */
  follow?: { label: string; icon: LucideIcon; on: boolean; now: string | null; onPick: () => void };
}) {
  const f = p.follow;
  return (
    <div className="hpick" role="radiogroup" aria-label={p.label ?? "Agent"}>
      {f && (
        <button
          type="button"
          role="radio"
          aria-checked={f.on}
          aria-label={f.label}
          title={f.label}
          className={f.on ? "on" : ""}
          onClick={f.onPick}
        >
          <f.icon />
        </button>
      )}
      {p.agents.map((h) => {
        const problem = agentProblem(h);
        const label = problem ? `${h.label}: ${problem}` : h.label;
        const avatar = p.color === undefined ? { harness: h.id } : { ion: { harness: h.id, color: p.color } };
        return (
          <button
            key={h.id}
            type="button"
            role="radio"
            aria-checked={h.id === p.value}
            aria-disabled={problem ? true : undefined}
            aria-label={label}
            title={label}
            className={classOf(h.id, p.value, f?.now)}
            onClick={() => !problem && p.onPick(h.id)}
          >
            <Avatar {...avatar} />
            {problem && <CircleAlert className="agent-warning" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

/**
 * What Settings says of a model its agent no longer lists (the user, 2026-11-29), or null: only by the agent's own live
 * list; its default is what runs.
 */
function goneFrom(h: HarnessInfo | undefined, model: string): string | null {
  if (!model || !h?.modelsLive || !h.models.length || h.models.some((m) => m.id === model)) return null;
  return `${model} isn't offered by ${h.label} any more`;
}

/** A model setting's name, a gone model's mark (the user, 2026-11-29: an icon with its words on hover), or its note. */
function ModelLabel(p: {
  icon: LucideIcon;
  label: string;
  gone: string | null;
  note: string | false | undefined;
}) {
  const Icon = p.icon;
  return (
    <div className="g">
      <span className="slot">
        <Icon />
        {p.label}
        {p.gone && <Mark kind="alert" text={p.gone} />}
      </span>
      {!p.gone && p.note && <div className="s">{p.note}</div>}
    </div>
  );
}

/**
 * One of ion's own models: "Your order" (none set: it follows your agent order, the agent it's on now marked), or an
 * agent (its shape), then one of its models from a menu ("Default": the agent's own).
 */
export function ModelRow(p: {
  data: SettingsData;
  icon: LucideIcon;
  label: string;
  /** Yours ("" when none is set), and whom it runs on now (the daemon says). */
  spec: string;
  now: string | null;
  onPick: (spec: string | null) => void;
  /** A quiet line under it (the judge on a model ion's evals didn't check; the strongest model you have). */
  note?: string | false;
  /** What "none picked" is called and drawn as: your agent order (the default), or the strongest model you have. */
  follow?: { label: string; icon: LucideIcon };
}) {
  const [agent, model = ""] = (p.spec || p.now || "").split(/:(.*)/);
  const h = p.data.harnesses.find((x) => x.id === agent && ready(x));
  const models = h?.models ?? [];
  const gone = goneFrom(h, p.spec ? model : "");
  const Icon = p.icon;
  return (
    <div className="srow">
      <ModelLabel icon={Icon} label={p.label} gone={gone} note={p.note} />
      <AgentPicker
        agents={p.data.harnesses}
        value={p.spec ? agent : null}
        onPick={p.onPick}
        label={p.label}
        follow={{
          ...(p.follow ?? { label: "Your order", icon: List }),
          on: !p.spec,
          now: p.spec ? null : (agent ?? null),
          onPick: () => p.onPick(null),
        }}
      />
      <ModelMenu
        label={`${p.label} model`}
        disabled={!h}
        models={models}
        value={p.spec && !gone ? model : ""}
        onChange={(m) => p.onPick(m ? `${agent}:${m}` : String(agent))}
      />
    </div>
  );
}

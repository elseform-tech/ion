import { projectName } from "../projectName.js";
import { Avatar, Bot, type BotState, SquareTerminal } from "@ion/design-system";
import type { IonInfo } from "@ion/schema";

/** An ion's avatar: ion chief's orbit bot, or its project's colour on its agent's shape. */
export const IonAvatar = ({ ion, state = "idle" }: { ion: IonInfo; state?: BotState }) => (
  <Avatar ion={ion.ionId === "chief" ? "chief" : { harness: ion.harness, color: ion.color }} state={state} />
);

/** ion chief's name is the wordmark. */
export const IonName = ({ ion, className }: { ion: IonInfo; className: string }) =>
  ion.ionId === "chief" ? (
    <span className={`brand ${className}`} aria-label="ion">
      i<i>o</i>n
    </span>
  ) : (
    <span className={className}>{ion.name}</span>
  );

// null is a worker. A project may no longer be present when replaying an older handoff.
type Endpoint = IonInfo | string | null;

function label(end: Endpoint) {
  if (end === null) return "worker";
  const id = typeof end === "string" ? end : end.ionId;
  if (id === "chief") return "ion chief";
  return projectName(id, typeof end === "string" ? undefined : end.name);
}

function face(end: Endpoint) {
  if (end === null) return <SquareTerminal aria-hidden="true" />;
  if (end === "chief") return <Avatar ion="chief" />;
  return typeof end === "string" ? <Bot aria-hidden="true" /> : <IonAvatar ion={end} />;
}

export function IonRoute({ from, to }: { from: Endpoint; to: Endpoint }) {
  const name = label(from) + " to " + label(to);
  return (
    <span className="ion-route" role="img" aria-label={name} title={name}>
      {face(from)}
      <span aria-hidden="true">→</span>
      {face(to)}
    </span>
  );
}

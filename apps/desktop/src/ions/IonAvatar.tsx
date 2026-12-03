import { Avatar, type BotState } from "@ion/design-system";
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

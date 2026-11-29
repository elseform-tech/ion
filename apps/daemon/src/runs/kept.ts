import { EV, type EffortLevel } from "@ion/schema";
import type { EventStore } from "../store/index.js";

type Brain = { harness?: string; model?: string; effort?: EffortLevel; access?: "auto" | "full" };

/**
 * A follow-up keeps the chat's last brain (Plan 24 live check, 2026-11-29): the access, model and effort of its last
 * run, unless the message names its own. The model and effort only on the same agent (another agent's model means
 * nothing to it).
 */
export function withKept<A extends Brain>(
  store: EventStore,
  chatId: string | null,
  harness: string,
  args: A,
): A {
  if (!chatId) return args;
  const last = store.read({ chatId, types: [EV.runQueued], newest: true, limit: 1 })[0]?.data as
    | Brain
    | undefined;
  if (!last) return args;
  const same = last.harness === harness;
  const access = args.access ?? last.access;
  const model = args.model || (same ? last.model : undefined);
  const effort = args.effort || (same ? last.effort : undefined);
  return {
    ...args,
    ...(access ? { access } : {}),
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
  };
}

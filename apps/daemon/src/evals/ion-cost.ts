import { EV, type IonEvent } from "@ion/schema";

/**
 * What one ion eval case cost (Plan 26, 2026-11-29; the user: "also measure costs as well … for optimization"): the
 * ion's turns' tokens (in, out, and cached where the agent gives its total), dollars where the agent reports them,
 * its tool calls, how long it took to answer, and what each tool returned (characters), for "where the cost goes".
 */
export type CaseCost = {
  inputTokens: number;
  outputTokens: number;
  /** The rest of the agent's total (the context it read from or wrote to its cache); 0 when it gives no total. */
  cachedTokens: number;
  costUsd: number;
  toolCalls: number;
  /** From your message to the ion's reply. */
  latencyMs: number;
  /** Characters each tool returned, by tool name. */
  toolChars: Record<string, number>;
};

const dataOf = (e: IonEvent) => e.data as Record<string, unknown>;

/** The case's cost, from its events: the agent under test's usage, and the ion's own steps on its chat. */
export function costOf(events: IonEvent[], agent: string, ionId: string): CaseCost {
  const usage = events.filter((e) => e.type === EV.usageReported && dataOf(e).harness === agent).map(dataOf);
  const n = (k: string) => usage.reduce((t, d) => t + Number(d[k] ?? 0), 0);
  const total = usage.reduce((t, d) => t + Number(d.totalTokens ?? 0), 0);
  const chat = `ion:${ionId}`;
  const mine = events.filter((e) => e.chatId === chat);
  const names = new Map(
    mine
      .filter((e) => e.type === EV.toolStarted)
      .map((e) => [String(dataOf(e).toolId), String(dataOf(e).name)]),
  );
  const toolChars: Record<string, number> = {};
  for (const e of mine.filter((x) => x.type === EV.toolOutput)) {
    const name = names.get(String(dataOf(e).toolId)) ?? "?";
    toolChars[name] = (toolChars[name] ?? 0) + String(dataOf(e).text ?? "").length;
  }
  const heard = mine.findLast((e) => e.type === EV.ionHeard);
  const said = heard && mine.find((e) => e.type === EV.ionSaid && e.ts >= heard.ts);
  return {
    ...{ inputTokens: n("inputTokens"), outputTokens: n("outputTokens") },
    cachedTokens: total ? Math.max(0, total - n("inputTokens") - n("outputTokens")) : 0,
    costUsd: Number(n("costUsd").toFixed(6)),
    toolCalls: names.size,
    latencyMs: heard && said ? Date.parse(said.ts) - Date.parse(heard.ts) : 0,
    toolChars,
  };
}

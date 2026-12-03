import { EV } from "@ion/schema";
import { getHarness } from "../adapters/registry.js";
import { LiveUsage } from "../scheduler/live-usage.js";
import { readOpencodeUsage } from "../secrets/opencode-usage.js";
import { runsView } from "../views/runs.js";
import { type Ctx, harnessInfos } from "./commands.js";

/** Wire account reads to daemon events, independently of requests for Settings and status. */
export function liveUsageOf(ctx: Ctx, home: string, connected: () => boolean): () => void {
  const usage = new LiveUsage({
    agents: () =>
      harnessInfos
        .cached()
        .filter((h) => h.installed && h.signedIn)
        .map((h) => h.id)
        .filter((id) => id === "opencode" || !!getHarness(id)?.adapter.readUsage),
    busy: (id) =>
      runsView
        .rows(ctx.db)
        .some((r) => r.harness === id && (r.status === "running" || r.status === "queued")),
    connected,
    read: (id, signal) =>
      id === "opencode"
        ? readOpencodeUsage(home, signal)
        : (getHarness(id)?.adapter.readUsage?.(signal) ?? Promise.resolve(null)),
    keep: (harness, reading) =>
      ctx.store.append({
        chatId: null,
        runId: null,
        origin: "daemon",
        type: EV.usageRead,
        data: { harness, ...reading },
      }),
  });
  const unlisten = ctx.store.onAppend((e) => {
    if (e.type === EV.runQueued || e.type === EV.runStarted)
      usage.cancel((e.data as { harness: string }).harness);
    else if (e.type === EV.ionHeard) usage.refresh(undefined, 5);
    else if (e.type === EV.runFinished) {
      const row = runsView.rows(ctx.db).find((r) => r.runId === e.runId);
      if (row?.harness) usage.refresh(row.harness);
    }
  });
  const stop = usage.start();
  return () => {
    unlisten();
    stop();
  };
}

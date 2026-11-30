import type { ChatInfo, NeedInfo } from "@ion/schema";
import { whenOf } from "../mcp/when.js";

/** The finished chats a project's line names, newest first. */
const FINISHED = 3;

/**
 * What an ion reads of each project (its `projects` tool), from the daemon's views: per project, what needs you,
 * what runs, what failed and what finished.
 */
export function contextOf(
  projects: string[],
  chats: ChatInfo[],
  needs: NeedInfo[],
  now = new Date(),
): string {
  // Each chat with when it was last active (Plan 26 Task 3c: "what happened yesterday" had no date to go by).
  const one = (c: ChatInfo) =>
    JSON.stringify(c.title) + (c.lastActivityAt ? " at " + whenOf(c.lastActivityAt, now) : "");
  const named = (cs: ChatInfo[]) => `[${cs.map(one).join(", ")}]`;
  const lines = projects.map((p) => {
    const mine = chats.filter((c) => c.projectId === p && !c.archived);
    // How many questions wait, never their text: an agent wrote it, and it must not steer ion chief.
    const asks = needs.filter((n) => n.projectId === p).length;
    const running = mine.filter((c) => ["queued", "running"].includes(c.lastRunStatus ?? ""));
    const failed = mine.filter((c) => c.lastRunStatus === "failed");
    // What finished well, newest first (Plan 23's evals: ion chief had nothing to name it by, so it left it out).
    const finished = mine
      .filter((c) => c.lastRunStatus === "done")
      .sort((a, b) => (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? ""))
      .slice(0, FINISHED);
    const waiting = `${asks} question${asks === 1 ? "" : "s"} waiting`;
    const state = `${waiting}; running ${named(running)}; last run failed ${named(failed)}`;
    return `${p}: ${state}; finished ${named(finished)}`;
  });
  return lines.join("\n");
}

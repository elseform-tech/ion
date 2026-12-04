import { describe, expect, it, vi } from "vitest";
import { TaskProcesses } from "./task-processes.js";
import type { TaskSnapshot } from "./tasks.js";

describe("Tasks process history", () => {
  it("keeps a discovered process when it exits, without recording an exit on a failed scan or a move", async () => {
    const task = { pid: 12, command: "pnpm dev", elapsed: "00:07", ports: [5173], where: "" };
    const seen = new Map([[12, "first"]]);
    const other = { ...task, command: "pnpm test totals", ports: [] };
    const read = vi
      .fn<() => Promise<TaskSnapshot>>()
      .mockResolvedValueOnce({ tasks: [task], live: seen })
      .mockResolvedValueOnce({ tasks: [], live: null })
      .mockResolvedValueOnce({ tasks: [], live: seen })
      .mockResolvedValueOnce({ tasks: [other], live: new Map([[12, "second"]]) })
      .mockResolvedValueOnce({ tasks: [], live: new Map([[12, "second"]]) });
    const tasks = new TaskProcesses(read);
    expect(await tasks.list("worktree1", "chat1")).toEqual([task]);
    expect(await tasks.list("worktree1", "chat1")).toEqual([]);
    expect(await tasks.list("worktree1", "chat1")).toEqual([]);
    expect(await tasks.list("worktree1", "chat1")).toEqual([
      other,
      { id: "process:first", status: "exited", command: task.command, elapsed: task.elapsed },
    ]);
    expect(await tasks.list("worktree1", "chat2")).toEqual([]);
  });
});

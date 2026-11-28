import { EV } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { EventStore, openDb } from "../store/index.js";
import { allViews } from "./index.js";
import { toolUseView } from "./tool-use.js";

// Plan 24 Task 6 (Plan 22 Task 5 folded in): "Not used lately" reads when a chat last used a skill, a server's tools,
// a subagent or a command; an ion's own turn doesn't count.

describe("when a chat last used a name", () => {
  it("finds a skill call, a server's tools, a subagent and a command; not an ion's turn", () => {
    const db = openDb(":memory:");
    const store = new EventStore(db, allViews);
    const step = (chatId: string, name: string, input: object) =>
      store.append({
        ...{ chatId, runId: "r1", origin: "adapter" as const, type: EV.toolStarted },
        data: { toolId: "t", name, kind: "other", summary: "", input: JSON.stringify(input) },
      });
    step("c1", "Skill", { skill: "Rules" });
    step("c1", "mcp__context7__resolve-library-id", { libraryName: "x" });
    step("c1", "Task", { subagent_type: "analyzer" });
    step("ion:chief", "Skill", { skill: "secret" });
    store.append({
      ...{ chatId: "c1", runId: "r1", origin: "daemon" as const, type: EV.messageSent },
      data: { text: "/hookify:list now" },
    });
    for (const n of ["rules", "context7", "analyzer", "hookify"])
      expect(toolUseView.lastUsed(db, n)).not.toBeNull();
    expect(toolUseView.lastUsed(db, "secret")).toBeNull();
    expect(toolUseView.lastUsed(db, "never")).toBeNull();
  });
});

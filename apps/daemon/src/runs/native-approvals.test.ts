import { expect, it } from "vitest";
import { createAccess } from "../access/index.js";
import type { EventStore } from "../store/index.js";
import { Approvals } from "./approvals.js";

const wt = "/project";
const own = { home: "/home/test", ionDirs: ["/data"] };
const access = createAccess(own);

// Dec 18, user: a native GitHub alias could bypass the installed account outside Codex.
it.each(["opencode", "grok-build", "claude-code", "codex"])(
  "reserves GitHub in %s even in Full",
  async (harness) => {
    const events: unknown[] = [];
    const log = { append: (e: unknown) => events.push(e) } as unknown as EventStore;
    const names: string[] = [];
    const a = new Approvals(log, access, () => true, { own, reservedNames: () => names });
    const req = {
      summary: "private",
      input: {},
      kind: "mcp" as const,
      mcpServer: "personal-github",
      toolName: "search_repositories",
    };
    const full = {
      chatId: "c",
      runId: "r",
      projectId: "p",
      request: "count",
      access: "full" as const,
      harness,
      viaIon: ["github"],
    };
    expect((await a.gate(full, req, [wt])).decision).toBe("allow");
    names.push("github");
    for (const mode of ["full", "auto"] as const) {
      expect((await a.gate({ ...full, access: mode }, req, [wt])).decision).toBe("deny");
    }
    expect(JSON.stringify(events)).not.toContain("private");
    expect(events).toHaveLength(2);
    expect((await a.gate(full, { ...req, mcpServer: "github" }, [wt])).decision).toBe("allow");
    expect((await a.gate(full, { ...req, mcpServer: "calendar" }, [wt])).decision).toBe("allow");
    expect(
      (
        await a.gate(
          { ...full, viaIon: [] },
          { ...req, mcpServer: undefined, kind: "other", toolName: "github_search_repositories" },
          [wt],
        )
      ).decision,
    ).toBe("deny");
  },
);

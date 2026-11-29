import { describe, expect, it } from "vitest";
import { sandboxLines } from "./sandbox.js";

// Commit review, 2026-11-29: Settings has no list of what's allowed past ion's sandbox (the user), so every Always stays
// reachable from the CLI: `ion sandbox` lists them numbered with their project, `ion sandbox rm <n>` takes one back.
describe("ion sandbox", () => {
  it("lists every Always, numbered, with its project, who and the exact target", () => {
    const line = (o: object) => ({
      key: "agent:opencode@shop",
      who: "opencode",
      kind: "agent" as const,
      op: "write" as const,
      target: "/Users/me/x",
      shown: "~/x",
      scope: "project" as const,
      project: "shop",
      ...o,
    });
    expect(
      sandboxLines([
        line({}),
        line({ who: "Log‮", kind: "hook", op: "exec", shown: "/bin/tf", project: null }),
      ]),
    ).toBe("1  shop  opencode  write ~/x\n2  -  Log  start /bin/tf");
    expect(sandboxLines([])).toBe("Nothing allowed");
    // Commit review, 2026-11-29: the project column is cleaned too, and an unknown operation is shown, cleaned.
    expect(sandboxLines([line({ project: "sh\u202eop", op: "net\u0007" as "write" })])).toBe(
      "1  shop  opencode  net ~/x",
    );
  });
});

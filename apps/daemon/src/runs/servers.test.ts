import { describe, expect, it } from "vitest";
import { inProject } from "./servers.js";

// Coordinator's review, 2026-11-29: a plugin's server's Always was global while the question said "This project".
describe("what a server's Always is kept under", () => {
  it("one project, yours or a plugin's", () => {
    expect(inProject({ key: "server:pw" }, { projectId: "a" }).key).toBe("server:pw@a");
    expect(inProject({ key: "plugin:kit:mcp:pw" }, { projectId: "a" }).key).toBe("plugin:kit:mcp:pw@a");
    expect(inProject({ key: "plugin:kit:mcp:pw#none" }, { projectId: "b" }).key).toBe(
      "plugin:kit:mcp:pw#none@b",
    );
  });
});

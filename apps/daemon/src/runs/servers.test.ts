import { describe, expect, it } from "vitest";
import { inProject, withLookup } from "./servers.js";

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

// Sandbox eval on Grok, 2026-11-29 (Playwright 0/4): a server's first start looked LaunchServices up, ion allowed it for
// the chat at once and restarted the server, and Grok, which meets a chat's servers only at its start, lost the
// handshake. It's allowed from a server's first start now (it was always allowed at its first lookup).
describe("a run's local server's first start", () => {
  it("has LaunchServices' lookup allowed already, once", () => {
    const look = { op: "mach" as const, target: "com.apple.coreservices.launchservicesd" };
    expect(withLookup({ tag: "t", allow: [] }).allow).toEqual([look]);
    const kept = { op: "write" as const, target: "/x" };
    expect(withLookup({ tag: "t", allow: [kept, look] }).allow).toEqual([kept, look]);
  });
});

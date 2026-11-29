import { describe, expect, it } from "vitest";
import { unpinned } from "./unpinned.js";

// Security review, 2026-11-29: an Always for a server bound to its command line let an unpinned `npx pkg` or `uvx pkg`
// fetch other code under the same line. Those are let out once at a time; a pinned version may be Always.
describe("a server run by a package runner", () => {
  it("is unpinned without an exact version", () => {
    expect(unpinned("npx", ["-y", "@playwright/mcp@latest"])).toBe(true);
    expect(unpinned("npx", ["-y", "some-mcp"])).toBe(true);
    expect(unpinned("/usr/local/bin/uvx", ["mcp-server-fetch"])).toBe(true);
    expect(unpinned("pnpm", ["dlx", "x-mcp@^1.2.0"])).toBe(true);
    expect(unpinned("npm", ["exec", "x-mcp"])).toBe(true);
  });

  it("is pinned at an exact version, and anything else isn't a runner", () => {
    expect(unpinned("npx", ["-y", "@playwright/mcp@0.0.86"])).toBe(false);
    expect(unpinned("uvx", ["mcp-server-fetch==2025.1.17"])).toBe(false);
    expect(unpinned("uvx", ["--from", "pkg==1.0.0", "pkg-mcp"])).toBe(false);
    expect(unpinned("node", ["/opt/x/server.mjs"])).toBe(false);
    expect(unpinned("docker", ["run", "-i", "img"])).toBe(false);
  });
});

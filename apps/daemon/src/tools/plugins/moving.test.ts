import { describe, expect, it } from "vitest";
import { movingOf, pinned } from "./moving.js";

// Automated scan, 2026-11-28: moving.ts failed open. A runner spec it couldn't read (or one with --from, --package,
// -p) counted as pinned. Now only an exact x.y.z counts as pinned; anything else is moving, and ion pins it only
// when it read the package's name, else it asks.
const server = (command: string, ...args: string[]) => ({ command, args });

describe("a server at a moving version", () => {
  it.each([
    [server("npx", "@playwright/mcp@latest"), { kind: "npm", name: "@playwright/mcp", at: 0 }],
    [server("npx", "-y", "some-mcp"), { kind: "npm", name: "some-mcp", at: 1 }],
    [server("npx", "some-mcp@^1.2"), { kind: "npm", name: "some-mcp", at: 0 }],
    [server("npx", "some-mcp@1.2.3-beta.1"), { kind: "npm", name: "some-mcp", at: 0 }],
    [server("/usr/local/bin/bunx", "some-mcp"), { kind: "npm", name: "some-mcp", at: 0 }],
    [server("pnpm", "dlx", "some-mcp"), { kind: "npm", name: "some-mcp", at: 1 }],
    [server("yarn", "dlx", "some-mcp@next"), { kind: "npm", name: "some-mcp", at: 1 }],
    [server("npm", "exec", "some-mcp"), { kind: "npm", name: "some-mcp", at: 1 }],
    [server("uvx", "mcp-server-git"), { kind: "pypi", name: "mcp-server-git", at: 0 }],
    [server("pipx", "run", "mcp-server-git"), { kind: "pypi", name: "mcp-server-git", at: 1 }],
    [server("npx", "--package=some-mcp", "serve"), { kind: "npm" }],
    [server("npx", "-p", "some-mcp@1.0.0", "serve"), { kind: "npm" }],
    [server("uvx", "--from", "git+https://x.dev/r", "tool"), { kind: "pypi" }],
    [server("npx", "./local-thing"), { kind: "npm" }],
    [server("npx"), { kind: "npm" }],
  ])("%o is moving: %o", (s, want) => {
    expect(movingOf(s)).toEqual(want);
  });

  it.each([
    server("npx", "-y", "some-mcp@1.2.3"),
    server("pnpm", "dlx", "@scope/x@0.0.86"),
    server("uvx", "mcp-server-git==2.1.0"),
    server("pipx", "run", "mcp-server-git==2.1.0"),
    server("node", "server.js"),
    { type: "http", url: "https://x.dev/mcp" },
  ])("%o is pinned", (s) => {
    expect(movingOf(s)).toBeNull();
  });

  it("pins only a package it read", () => {
    const s = server("pnpm", "dlx", "some-mcp");
    expect(pinned(s, movingOf(s)!, "1.0.0")).toEqual(server("pnpm", "dlx", "some-mcp@1.0.0"));
    const p = server("pipx", "run", "tool");
    expect(pinned(p, movingOf(p)!, "2.0.0")).toEqual(server("pipx", "run", "tool==2.0.0"));
    const f = server("npx", "-p", "x", "serve");
    expect(pinned(f, movingOf(f)!, "1.0.0")).toBeNull();
  });

  // Task 1 re-review, 2026-11-28 (Minor 8): docker images at :latest or untagged, `uv run --with`, `uv tool run`, and
  // uvx without ==version passed as fixed.
  it.each([
    [
      server("docker", "run", "-i", "--rm", "-e", "TOKEN", "ghcr.io/github/github-mcp-server"),
      { kind: "docker", name: "ghcr.io/github/github-mcp-server" },
    ],
    [server("docker", "run", "-i", "mcp/fetch:latest"), { kind: "docker", name: "mcp/fetch" }],
    [server("docker", "run", "-i", "--name=x", "mcp/fetch:main"), { kind: "docker", name: "mcp/fetch" }],
    [server("docker", "run", "-i"), { kind: "docker" }],
    [server("uv", "tool", "run", "mcp-server-git"), { kind: "pypi", name: "mcp-server-git", at: 2 }],
    [server("uv", "run", "--with", "mcp", "server.py"), { kind: "pypi", name: "mcp", at: 2 }],
    [server("uv", "run", "--with=mcp>=1.0", "server.py"), { kind: "pypi" }],
    [server("uvx", "mcp-server-git@2.1.0"), { kind: "pypi", name: "mcp-server-git", at: 0 }],
  ])("%o is moving too: %o", (s, want) => {
    expect(movingOf(s)).toEqual(want);
  });

  it.each([
    server("docker", "run", "-i", "mcp/fetch:1.2.3"),
    server("docker", "run", "-i", "-v", "/a:/b", `mcp/fetch@sha256:${"a".repeat(64)}`),
    server("uv", "tool", "run", "mcp-server-git==2.1.0"),
    server("uv", "run", "--with", "mcp==1.2.0", "server.py"),
    server("uv", "run", "server.py"),
  ])("%o is pinned too", (s) => {
    expect(movingOf(s)).toBeNull();
  });
});

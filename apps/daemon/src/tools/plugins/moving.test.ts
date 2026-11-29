import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    expect(movingOf(s, plugin())).toEqual(want);
  });

  it.each([
    server("npx", "-y", "some-mcp@1.2.3"),
    server("pnpm", "dlx", "@scope/x@0.0.86"),
    server("uvx", "mcp-server-git==2.1.0"),
    server("pipx", "run", "mcp-server-git==2.1.0"),
    server("node", "server.js"),
    { type: "http", url: "https://x.dev/mcp" },
  ])("%o is pinned", (s) => {
    expect(movingOf(s, plugin())).toBeNull();
  });

  it("pins only a package it read", () => {
    const s = server("pnpm", "dlx", "some-mcp");
    expect(pinned(s, movingOf(s, plugin())!, "1.0.0")).toEqual(server("pnpm", "dlx", "some-mcp@1.0.0"));
    const p = server("pipx", "run", "tool");
    expect(pinned(p, movingOf(p, plugin())!, "2.0.0")).toEqual(server("pipx", "run", "tool==2.0.0"));
    const f = server("npx", "-p", "x", "serve");
    expect(pinned(f, movingOf(f, plugin())!, "1.0.0")).toBeNull();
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
    expect(movingOf(s, plugin())).toEqual(want);
  });

  it.each([
    server("docker", "run", "-i", "-v", "/a:/b", `mcp/fetch@sha256:${"a".repeat(64)}`),
    server("uv", "tool", "run", "mcp-server-git==2.1.0"),
  ])("%o is pinned too", (s) => {
    expect(movingOf(s, plugin())).toBeNull();
  });

  // Automated scan, 2026-11-28 (2 High, 3 Medium): global flags before a subcommand, `docker container run`, a docker
  // flag ion didn't know, an exact docker tag (tags move), and `uv run <script>` all passed as fixed. A known runner
  // is moving unless ion can see an exact pin.
  const digest = `mcp/fetch@sha256:${"a".repeat(64)}`;
  it.each([
    [
      "global flags, then a moving package",
      server("pnpm", "--silent", "dlx", "some-mcp"),
      { kind: "npm", name: "some-mcp", at: 2 },
    ],
    ["a global flag ion doesn't know", server("docker", "--weird", "run", "-i", digest), { kind: "docker" }],
    [
      "container run, no digest",
      server("docker", "container", "run", "-i", "mcp/fetch"),
      { kind: "docker", name: "mcp/fetch" },
    ],
    ["a docker flag ion doesn't know", server("docker", "run", "--privileged", digest), { kind: "docker" }],
    [
      "an exact docker tag",
      server("docker", "run", "-i", "mcp/fetch:1.2.3"),
      { kind: "docker", name: "mcp/fetch" },
    ],
    ["uv run of a script", server("uv", "run", "server.py"), { kind: "pypi" }],
    ["uv run --frozen with no lockfile", server("uv", "run", "--frozen", "server.py"), { kind: "pypi" }],
    ["uv run of a script whose deps move", server("uv", "run", "loose.py"), { kind: "pypi" }],
    [
      "uv run --with an exact package, no lockfile",
      server("uv", "run", "--with", "mcp==1.2.0", "server.py"),
      { kind: "pypi" },
    ],
    // Scan, 2026-11-28: inline script metadata can be read wrong (tool.uv sources, arrays over lines): never trusted.
    [
      "uv run of a script whose inline deps are all ==",
      server("uv", "run", "${CLAUDE_PLUGIN_ROOT}/pinned.py"),
      { kind: "pypi" },
    ],
    [
      "uv run --locked with a lockfile linked from outside",
      server("uv", "run", "--locked", "--project", "linked", "server.py"),
      { kind: "pypi" },
    ],
    [
      "uv run --locked in a project folder linked from outside",
      server("uv", "run", "--locked", "--project", "away", "server.py"),
      { kind: "pypi" },
    ],
    ["an npm script", server("npm", "run", "start"), { kind: "npm" }],
    ["a subcommand ion doesn't know", server("pnpm", "exec", "x"), { kind: "npm" }],
  ])("%s is moving", (_what, s, want) => {
    expect(movingOf(s, plugin())).toEqual(want);
  });

  it.each([
    ["docker global flags, then a digest", server("docker", "--context", "x", "run", "-i", "--rm", digest)],
    ["container run with a digest", server("docker", "container", "run", "-i", "-e", "TOKEN", digest)],
    ["uv global flags, then an exact tool", server("uv", "--quiet", "tool", "run", "mcp-server-git==2.1.0")],
    ["pnpm global flags, then an exact package", server("pnpm", "--silent", "dlx", "some-mcp@1.2.3")],
    [
      "uv run --frozen with its lockfile",
      server("uv", "run", "--frozen", "--directory", "${CLAUDE_PLUGIN_ROOT}/locked", "server.py"),
    ],
    [
      "uv run --locked with its lockfile",
      server("uv", "run", "--locked", "--project", "locked", "server.py"),
    ],
  ])("%s is pinned", (_what, s) => {
    expect(movingOf(s, plugin())).toBeNull();
  });
});

/** A plugin folder: a uv project with its lockfile, and two scripts with inline metadata. */
function plugin(): string {
  const root = mkdtempSync(join(tmpdir(), "ion-moving-"));
  mkdirSync(join(root, "locked"));
  writeFileSync(join(root, "locked", "pyproject.toml"), "[project]\nname = 'x'\n");
  writeFileSync(join(root, "locked", "uv.lock"), "version = 1\n");
  const meta = (deps: string) => `# /// script\n# dependencies = [${deps}]\n# ///\nprint(1)\n`;
  writeFileSync(join(root, "pinned.py"), meta(`"mcp==1.2.0", "httpx==0.27.0"`));
  writeFileSync(join(root, "loose.py"), meta(`"mcp==1.2.0", "httpx>=0.27"`));
  const outside = mkdtempSync(join(tmpdir(), "ion-moving-out-"));
  writeFileSync(join(outside, "uv.lock"), "version = 1\n");
  mkdirSync(join(root, "linked"));
  symlinkSync(join(outside, "uv.lock"), join(root, "linked", "uv.lock"));
  symlinkSync(outside, join(root, "away"));
  return root;
}

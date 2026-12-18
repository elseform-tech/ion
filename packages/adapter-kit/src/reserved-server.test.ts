import { expect, it } from "vitest";
import { reservedServer } from "./reserved-server.js";

// Dec 18, user review: differently named native servers could silently use a second account.
it("matches owned connections by name or GitHub identity without claiming unrelated endpoints", () => {
  const owned = ["GitHub"];
  expect(reservedServer(["My-App"], "my_app")).toBe(true);
  for (const name of ["gh", "GitHub-MCP", "mcp_github", "github-personal", "github.com"]) {
    expect(reservedServer(owned, name)).toBe(true);
  }
  for (const spec of [
    { url: "https://api.githubcopilot.com/mcp/readonly" },
    { command: "/bin/github-mcp-server" },
    { command: ["npx", "mcp-remote", "https://api.githubcopilot.com/mcp/"] },
    { command: ["npx", "-y", "@modelcontextprotocol/server-github@latest"] },
    { command: "docker", args: ["run", "ghcr.io/github/github-mcp-server:latest"] },
  ]) {
    expect(reservedServer(owned, "work", spec)).toBe(true);
    expect(reservedServer(["docs"], "work", spec)).toBe(false);
  }
  expect(reservedServer(owned, "other", { url: "https://api.githubcopilot.com.invalid/mcp/" })).toBe(false);
  expect(reservedServer(owned, "other", { command: "echo", args: ["github"] })).toBe(false);
  expect(reservedServer(owned, "mygithubtools")).toBe(false);
});

// PR #164 CodeQL: a tag must not consume later path components.
it("matches the server executable or image only in the last path component", () => {
  const command = "github-mcp-server:tag/github-mcp-server:tag/other";
  expect(reservedServer(["github"], "work", { command })).toBe(false);
});

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { expect, it } from "vitest";
import { appSummary, hostedApp, nativePolicy } from "./native-app.js";

// User, Dec 17: native names differ between Codex's hook and permission prompt.
it("matches only the hosted app namespace and respects disabled and disconnected installs", () => {
  const file = join(mkdtempSync(join(tmpdir(), "ion-native-")), "config.toml");
  saveUserConfig(file, DEFAULT_CONFIG);
  const call = { kind: "mcp" as const, mcpServer: "codex_apps", summary: "", input: {} };
  for (const toolName of [
    "mcp__codex_apps__github__list_repositories",
    "mcp__codex_apps__github.list_repositories",
  ])
    expect(hostedApp({ ...call, toolName })).toEqual({ name: "github", action: "list_repositories" });
  expect(appSummary({ ...call, toolName: "mcp__codex_apps__github__list_repositories" })).toBe(
    "GitHub via Codex · list repositories",
  );
  expect(hostedApp({ ...call, toolName: "mcp__github__list_repositories" })).toBeFalsy();
  const plugin = { name: "github", source: "builtin:github", setup: false, disabled: false };
  const block = nativePolicy(file, { preview: () => [plugin] }, () => ["google-drive"]);
  // Dec 18, user: the previous imperative surfaced as a canned reply and suggested switching accounts.
  expect(block("github")).toContain("Ion’s GitHub connection takes precedence");
  expect(block("google_drive")).toContain("Ion’s google_drive connection takes precedence");
  expect(block("gmail")).toBeUndefined();
  plugin.disabled = true;
  expect(block("github")).toContain("Enable");
  plugin.disabled = false;
  plugin.setup = true;
  expect(block("github")).toContain("Reconnect");
  saveUserConfig(file, { ...DEFAULT_CONFIG, agents: { codex: { ownTools: false } } });
  expect(block("gmail")).toContain("off");
});

// QA, Dec 17: ambiguous local references must not be sent to a GitHub account.
it("leaves local counts and pronouns alone", async () => {
  const { githubRequested } = await import("./github.js");
  for (const q of ["How many repos are in here?", "Count repos for me", "How many repos in this project?"])
    expect(githubRequested(q)).toBe(false);
});

// Dec 17: only the pinned GitHub route may claim the Ion provider in the audit.
it("labels an Ion GitHub search only with the built-in grant", async () => {
  const { githubStep } = await import("./github.js");
  const { EV, GITHUB_MCP } = await import("@ion/schema");
  const event = {
    type: EV.toolStarted,
    data: { name: "mcp__github__search_repositories", summary: "github: search_repositories" },
  };
  const up = { url: GITHUB_MCP, headers: async () => ({}), builtinGithub: true as const };
  expect(githubStep(event, up).data).toMatchObject({ summary: "GitHub via Ion" });
  expect(githubStep(event, null)).toBe(event);
  expect(
    githubStep({ ...event, data: { name: "mcp__codex_apps__github__search_repositories" } }, up).data,
  ).not.toHaveProperty("summary");
});

// Dec 18, adapter QA: a collision can rename the gateway. Never trust a prefix alone.
it("maps only the aliases assigned for this session", async () => {
  const { mappedCall } = await import("./native-app.js");
  const call = {
    kind: "mcp" as const,
    mcpServer: "ion-github",
    toolName: "mcp__ion-github__get_me",
    input: {},
    summary: "",
  };
  expect(mappedCall(call, {})).toBe(call);
  expect(mappedCall(call, { "ion-github": "github" })).toMatchObject({
    mcpServer: "github",
    toolName: "mcp__github__get_me",
  });
});

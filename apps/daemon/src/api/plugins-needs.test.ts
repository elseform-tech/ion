import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { home, put, repo } from "../tools/plugins/test/repos.js";
import type { Ctx } from "./commands.js";
import { withNeeds } from "./plugins-needs.js";
import { connectionOf, remoteToSignIn } from "./tools-oauth.js";

// Plan 24 Task 6 builder found plugin MCP parts never reached runs, 2026-11-29: a plugin's server needs the same key and
// sign-in your own connections have, under its own id, shown on its row.

function servers(root: string): void {
  put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "hub" }));
  put(
    join(root, ".mcp.json"),
    JSON.stringify({
      keyed: {
        type: "http",
        url: "https://api.example.com/mcp",
        headers: { Authorization: "Bearer ${HUB_TOKEN}" },
      },
      hosted: { type: "http", url: "https://mcp.example.com/mcp" },
      local: { command: "node", args: ["s.mjs"] },
    }),
  );
}

function ctxOf(keys: Record<string, string> = {}) {
  const { plugins } = home();
  const probed: [string, boolean][] = [];
  const ctx = {
    plugins,
    dataDir: mkdtempSync(join(tmpdir(), "ion-data-")),
    tools: {
      read: () => ({ servers: [], leftOut: [] }),
      // Your keychain (a plugin server's keys are read only from here), and ion's lookup, which also reads ion's
      // environment: a plugin server never uses it (security review, 2026-11-29).
      secrets: { get: async (account: string) => keys[account] ?? null },
      lookup: async () => "from-ion-env-123456",
    },
    oauth: {
      status: async (id: string, o?: { probe?: boolean }) => {
        probed.push([id, !!o?.probe]);
        return o?.probe ? ("sign in" as const) : null;
      },
    },
  } as unknown as Pick<Ctx, "tools" | "oauth" | "plugins" | "dataDir">;
  return { ctx, plugins, probed };
}

describe("a plugin's server's keys and sign-in", () => {
  it("its row says what it needs, and the id to add a key or sign in with", async () => {
    const { ctx, plugins, probed } = ctxOf();
    await plugins.add(repo(".", servers).dir);
    await plugins.setPart("hub", "mcp:hosted", true);
    const [k] = await withNeeds(ctx, await plugins.list());
    const of = (id: string) => k!.parts.find((p) => p.id === id);
    expect(of("mcp:keyed")).toMatchObject({
      connection: "plugin:hub:keyed",
      needs: "key",
      missing: ["HUB_TOKEN"],
    });
    expect(of("mcp:hosted")).toMatchObject({ connection: "plugin:hub:hosted", needs: "sign in" });
    expect(of("mcp:local")).toMatchObject({ connection: "plugin:hub:local" });
    expect(of("mcp:local")?.needs).toBeUndefined();
    // Only one that's on is asked whether it needs a sign-in, as your own.
    expect(probed).toEqual([["plugin:hub:hosted", true]]);
  });

  it("a key given under its id is found; sign-in is only for a remote one with its keys", async () => {
    const { ctx, plugins } = ctxOf({ "key:plugin:hub:keyed:HUB_TOKEN": "t-1234567890" });
    await plugins.add(repo(".", servers).dir);
    const [k] = await withNeeds(ctx, await plugins.list());
    expect(k!.parts.find((p) => p.id === "mcp:keyed")?.needs).toBeUndefined();
    expect(await connectionOf(ctx, "plugin:hub:keyed")).toMatchObject({ name: "plugin:hub:keyed" });
    expect(await remoteToSignIn(ctx, "plugin:hub:hosted")).toBe("plugin:hub:hosted");
    await expect(remoteToSignIn(ctx, "plugin:hub:local")).rejects.toThrow("Only remote connections sign in");
    await expect(remoteToSignIn(ctx, "plugin:hub:nope")).rejects.toThrow("Unknown connection");
  });
});

// Dec 16: setup failures were invisible in Connected Apps.
it("surfaces missing dependencies and unreachable sign-in without executing a package", async () => {
  const { ctx, plugins } = ctxOf();
  await plugins.draft({
    name: "missing",
    category: "Other",
    server: { command: "ion-fixture-missing-binary", args: [] },
  });
  await plugins.draft({ name: "remote", category: "Other", server: { url: "https://example.test/mcp" } });
  ctx.oauth.status = async () => "can't reach";
  const list = await withNeeds(ctx, await plugins.list());
  expect(list[0]?.parts[0]?.setup).toBe(
    "Install the missing command or grant execute permission, then retry.",
  );
  expect(list[1]?.parts[0]?.setup).toBe("Check your connection and retry sign-in.");
  expect(list.every((k) => k.parts.every((p) => !p.on))).toBe(true);
});

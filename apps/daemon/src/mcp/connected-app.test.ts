import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it, vi } from "vitest";
import { home } from "../tools/plugins/test/repos.js";
import { registerApps } from "./connected-app.js";

// Dec 16: chat must not activate a package or put command content in the setup link.
it("stages all parts off and links to setup by name only", async () => {
  const { plugins } = home();
  const link = vi.fn();
  const s = new McpServer({ name: "ion", version: "0" });
  registerApps(s, plugins, link);
  const c = new Client({ name: "test", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([c.connect(a), s.connect(b)]);
  const call = (app: unknown) => c.callTool({ name: "connected_app", arguments: { app } });
  try {
    expect(
      (await call({ name: "docs", category: "Other", server: { url: "https://example.test/?token=hidden" } }))
        .isError,
    ).toBe(true);
    expect(await plugins.list()).toEqual([]);
    const r = await call({
      name: "docs",
      category: "Other",
      server: { url: "https://example.test/mcp" },
      bearerKey: true,
      skill: "Read docs",
      agent: "Find docs",
      hook: "echo demo",
    });
    expect(r.isError).toBeFalsy();
    expect(link).toHaveBeenCalledExactlyOnceWith("docs");
    const [k] = await plugins.list();
    expect(k?.parts.map((p) => p.kind)).toEqual(["mcp", "skill", "hook", "agent"]);
    expect(k?.parts.every((p) => !p.on)).toBe(true);
  } finally {
    await c.close();
  }
});

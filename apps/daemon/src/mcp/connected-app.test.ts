import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it, vi } from "vitest";
import { KeychainError } from "../secrets/index.js";
import { createPlugins } from "../tools/plugins/index.js";
import { home } from "../tools/plugins/test/repos.js";
import { registerApps } from "./connected-app.js";

// Dec 16: chat must not activate a package or put command content in the setup link.
it.each(["saved", "temporary"])(
  "stages all parts off and requires explicit %s skill access",
  async (mode) => {
    const h = home();
    const plugins =
      mode === "saved"
        ? h.plugins
        : createPlugins({
            dir: h.dir,
            sign: async () => {
              throw new KeychainError("blocked");
            },
          });

    const link = vi.fn();
    const s = new McpServer({ name: "ion", version: "0" });
    registerApps(s, plugins, link, "codex");
    const c = new Client({ name: "test", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([c.connect(a), s.connect(b)]);
    const call = (app: unknown) => c.callTool({ name: "connected_app", arguments: { app } });
    try {
      expect(
        (
          await call({
            name: "docs",
            category: "Other",
            server: { url: "https://example.test/?token=hidden" },
          })
        ).isError,
      ).toBe(true);
      expect(await plugins.list()).toEqual([]);
      const builder = await c.callTool({ name: "connected_app", arguments: { skill: "app-builder" } });
      expect(JSON.stringify(builder)).toContain("Stage the package");
      const r = await call({
        name: "docs",
        category: "Other",
        server: { url: "https://example.test/mcp" },
        bearerKey: true,
        skill: "---\nname: read\ndescription: Check docs\n---\nRead the hidden stamp.",
        agent: "Find docs",
        hook: "echo demo",
      });
      expect(r.isError).toBeFalsy();
      expect(link).toHaveBeenCalledExactlyOnceWith("docs");
      const [k] = await plugins.list();
      expect(k?.parts.map((p) => p.kind)).toEqual(["mcp", "skill", "hook", "agent"]);
      expect(k?.parts.every((p) => !p.on)).toBe(true);
      // QA Dec 16: staged presets appeared as usable before authorization.
      await plugins.add("builtin:github");
      const catalog = await c.callTool({ name: "connected_app", arguments: {} });
      expect(JSON.parse((catalog.content as { text: string }[])[0]!.text).installed).not.toContain("github");
      // Dec 16: Codex could see the package but could not invoke its skill.
      const use = () => c.callTool({ name: "connected_app", arguments: { skill: "docs-read" } });
      expect((await use()).isError).toBe(true);
      await plugins.setPart("docs", "skill:docs", true);
      expect(JSON.stringify(await c.callTool({ name: "connected_app", arguments: {} }))).toContain(
        "docs-read",
      );
      expect(JSON.stringify(await use())).toContain("Read the hidden stamp.");
      await plugins.setPart("docs", "skill:docs", false);
      expect((await use()).isError).toBe(true);
    } finally {
      await c.close();
    }
  },
);

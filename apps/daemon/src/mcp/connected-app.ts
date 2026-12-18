import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Plugins } from "../tools/plugins/index.js";
import { urlHoldsKey } from "../tools/secretish.js";
import { looksLikeToken } from "../tools/shown.js";
import { UserError } from "../api/errors.js";
import { guard, ok } from "./result.js";

const content = z.string().trim().min(1).max(16384);
const draft = z
  .object({
    name: z.string().regex(/^[a-z][a-z0-9_-]{0,62}$/),
    category: z.enum(["Development", "Browser", "Productivity", "Other"]),
    server: z
      .union([
        z.object({ url: z.string().url().max(2048) }).strict(),
        z
          .object({
            command: z.string().regex(/^[\w./-]{1,256}$/),
            args: z.array(z.string().max(1024)).max(64),
          })
          .strict(),
      ])
      .optional(),
    bearerKey: z.boolean().optional().describe("For an API token supplied later in Connected Apps"),
    skill: content.optional(),
    agent: content.optional(),
    hook: content.optional(),
  })
  .strict();

export function registerApps(server: McpServer, plugins: Plugins, link: (name: string) => void) {
  server.registerTool(
    "connected_app",
    {
      description:
        "Only on user request. Call empty to check packages first. Stage a disabled app with an MCP URL or command and argv, optional SKILL.md, agent Markdown and PreToolUse hook. Never include secrets. User reviews and enables parts in Connected Apps.",
      inputSchema: { app: draft.optional() },
    },
    guard(async ({ app }) => {
      const packages = await plugins.list();
      if (!app)
        return ok(
          JSON.stringify({ builtins: ["github", "playwright"], installed: packages.map((p) => p.name) }),
        );
      if (packages.some((p) => p.name === app.name)) throw new UserError("App already installed");
      const server = app.server;
      validateUrl(server);
      if (
        JSON.stringify(app)
          .split(/[^\w.+/=-]+/)
          .some(looksLikeToken)
      )
        throw new UserError("Keep credentials out of chat");
      if (["github", "playwright"].includes(app.name))
        throw new UserError("Use the built-in app in Connected Apps");
      if (app.bearerKey && (!server || !("url" in server)))
        throw new UserError("A bearer key requires an HTTPS app");
      const result = await plugins.draft({
        ...app,
        ...(app.bearerKey && server && "url" in server
          ? { server: { url: server.url, headers: { Authorization: "Bearer ${API_KEY}" } } }
          : {}),
      });
      link(result.name);
      return ok(
        JSON.stringify({
          name: result.name,
          parts: result.parts.map((p) => p.id),
          status: "Off. Review in Connected Apps.",
        }),
      );
    }),
  );
}

function validateUrl(server: z.infer<typeof draft>["server"]) {
  if (server && "url" in server) {
    const url = new URL(server.url);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      urlHoldsKey(server.url)
    )
      throw new UserError("Use an HTTPS address without credentials or query parameters");
  }
}

import { wrapData } from "../context/index.js";
import { appSkills } from "../skills/run.js";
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

async function loadSkill(plugins: Plugins, skill: string, skillAgent?: string) {
  const matches = (await appSkills(plugins, skillAgent)).filter((s) => s.name === skill);
  if (matches.length !== 1) throw new UserError("Skill unavailable");
  return ok(wrapData("Connected App skill", matches[0]!.body));
}

export function registerApps(
  server: McpServer,
  plugins: Plugins,
  link: (name: string) => void,
  skillAgent?: string,
) {
  server.registerTool(
    "connected_app",
    {
      description:
        "For @App Builder load skill app-builder. Call empty to list packages and enabled skills. For a requested skill pass skill with its exact listed name to load its instructions. Only stage an app on user request. Stage a disabled app with an MCP URL or command and argv, optional SKILL.md, agent Markdown and PreToolUse hook. Never include secrets. User reviews and enables parts in Connected Apps.",
      inputSchema: { app: draft.optional(), skill: z.string().min(1).max(256).optional() },
    },
    guard(async ({ app, skill }) => {
      if (skill) {
        if (app) throw new UserError("Choose a skill or an app");
        return loadSkill(plugins, skill, skillAgent);
      }
      const packages = plugins.preview();
      if (!app)
        return ok(
          JSON.stringify({
            builtins: ["github", "playwright"],
            installed: packages
              .filter((p) => !p.disabled && !(p.setup && p.source === "builtin:" + p.name))
              .map((p) => p.name),
            skills: (await appSkills(plugins, skillAgent)).map((s) => s.name),
          }),
        );
      if (packages.some((p) => p.name === app.name)) throw new UserError("App already installed");
      const server = app.server;
      validateDraft(app);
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

function validateDraft(app: z.infer<typeof draft>) {
  const server = app.server;
  validateUrl(server);
  if (
    JSON.stringify(app)
      .split(/[^\w.+/=-]+/)
      .some(looksLikeToken)
  )
    throw new UserError("Keep credentials out of chat");
  if (["github", "playwright", "app-builder"].includes(app.name))
    throw new UserError("Use the built-in app in Connected Apps");
  if (app.bearerKey && (!server || !("url" in server)))
    throw new UserError("A bearer key requires an HTTPS app");
}

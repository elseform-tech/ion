import { mkdirSync, writeFileSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { GITHUB_MCP, PLAYWRIGHT_ARGS } from "@ion/schema";
import { UserError } from "../../api/errors.js";
import { enter, type AddOpts } from "./add.js";
import type { Shelf } from "./shelf.js";
import { hashTree } from "./tree.js";

export type Draft = {
  name: string;
  category: string;
  server?: { url: string; headers?: Record<string, string> } | { command: string; args: string[] };
  skill?: string;
  agent?: string;
  hook?: string;
};

export function preset(source: string): Draft | undefined {
  if (source === "builtin:github")
    return {
      name: "github",
      category: "Development",
      server: { url: GITHUB_MCP, headers: { Authorization: "Bearer ${GITHUB_TOKEN}" } },
    };
  if (source === "builtin:playwright")
    return {
      name: "playwright",
      category: "Browser",
      server: { command: "npx", args: [...PLAYWRIGHT_ARGS] },
    };
  return undefined;
}

/** Fixed filenames only. A draft can never supply an install path, executable bit or activation. */
export async function stageApp(s: Shelf, o: AddOpts, d: Draft, source: string) {
  const { name } = d;
  if (!/^[a-z][a-z0-9_-]{0,62}$/.test(name) || ["plugins", "constructor", "prototype"].includes(name))
    throw new UserError("Invalid app name");
  if (!d.server && !d.skill && !d.agent && !d.hook) throw new UserError("Choose at least one part");
  mkdirSync(o.dir, { recursive: true, mode: 0o700 });
  if (readdirSync(o.dir).some((n) => n.toLowerCase() === name)) throw new UserError("App already installed");
  const folder = s.folderOf(name);
  mkdirSync(folder, { mode: 0o700 });
  try {
    writeParts(folder, d);
    const commit = hashTree(folder);
    return await enter(s, o, { name, notes: [], src: { source, local: true }, commit });
  } catch (e) {
    rmSync(folder, { recursive: true, force: true });
    throw e;
  }
}

function writeParts(folder: string, d: Draft) {
  const { name, category } = d;
  for (const side of ["source", "copy"]) {
    const put = (dir: string, file: string, text: string) => {
      const root = join(folder, side, dir);
      mkdirSync(root, { recursive: true, mode: 0o700 });
      writeFileSync(join(root, file), text, { mode: 0o600, flag: "wx" });
    };
    put(".claude-plugin", "plugin.json", JSON.stringify({ name, category }));
    if (d.skill) put("skills/" + name, "SKILL.md", d.skill);
    if (d.agent) put("agents", name + ".md", d.agent);
    if (side === "source") writeActive(put, d);
  }
}
function writeActive(put: (dir: string, file: string, text: string) => void, d: Draft) {
  const { name } = d;
  if (d.server) put("", ".mcp.json", JSON.stringify({ mcpServers: { [name]: d.server } }));
  if (d.hook)
    put(
      "hooks",
      "hooks.json",
      JSON.stringify({
        hooks: { PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: d.hook }] }] },
      }),
    );
}

// Shipped read-only with Ion. No executable parts, credentials or user-installable dependencies.
export const appBuilder = {
  name: "App Builder",
  source: "internal:app-builder",
  parts: [
    {
      kind: "skill",
      name: "app-builder",
      body: "Check installed apps with connected_app first. Clarify missing requirements. Never collect credentials in chat. Stage the package with connected_app only on explicit request, with the narrowest necessary capabilities. Verify the returned parts and direct the user to Installed for review. Never activate it or run an unapproved command.",
    },
  ],
} as const;

export function saveGithubExpiry(
  s: Shelf,
  expires: number | undefined,
  rejected?: () => void,
  login?: string,
) {
  const apps = s.read();
  const github = apps.find((k) => k.source === "builtin:github");
  if (!github || (github.githubExpires === expires && (login === undefined || login === github.githubLogin)))
    return;
  s.write(
    apps.map((k) =>
      k === github
        ? {
            ...k,
            ...(expires === undefined ? {} : { githubExpires: expires }),
            ...(login !== undefined ? { githubLogin: login || undefined } : {}),
          }
        : k,
    ),
  );
  if (expires === -1) rejected?.();
}

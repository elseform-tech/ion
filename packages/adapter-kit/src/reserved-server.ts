import { GITHUB_MCP } from "@ion/schema";

const key = (name: string) => name.toLowerCase().replace(/[-_. ]/g, "");
const githubHost = new URL(GITHUB_MCP).hostname;

function githubConfig(config: unknown) {
  if (!config || typeof config !== "object") return false;
  const { url, command, args } = config as Record<string, unknown>;
  if (typeof url === "string" && URL.parse(url)?.hostname === githubHost) return true;
  const argv = Array.isArray(command) ? command : [command, ...(Array.isArray(args) ? args : [])];
  return argv.some(
    (part) =>
      typeof part === "string" &&
      (URL.parse(part)?.hostname === githubHost ||
        /(?:^|[/\\])github-mcp-server(?:\.exe|[:@][^/\\]*)?$/i.test(part) ||
        /^@modelcontextprotocol\/server-github(?:@.*)?$/i.test(part)),
  );
}

/** Names are reserved even when disabled. A differently named official GitHub server can use a different account. */
export function reservedServer(names: string[], name: string, config?: unknown): boolean {
  const match = key(name);
  if (names.some((n) => key(n) === match)) return true;
  if (!names.some((n) => key(n) === "github")) return false;
  return /(?:^|[-_. ])github(?:$|[-_. ])|^gh$/i.test(name) || githubConfig(config);
}

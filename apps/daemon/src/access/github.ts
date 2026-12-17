import type { GateCall } from "@ion/adapter-kit";
import { GITHUB_MCP } from "@ion/schema";
import type { Upstream, LocalUpstream } from "../gateway/index.js";

// Only complete, affirmative requests. Any further instructions or ambiguity go to the judge.
const count =
  /^(?:how many github (?:repos|repositories) do i (?:own|have)|(?:count|give me the number of) my (?:own )?github (?:repos|repositories))$/;
const identity =
  /^(?:(?:what is|what's|show me) my github (?:login|username|account)|which github account am i (?:using|signed in (?:to|with))|who am i on github)$/;

function accountQuestion(text: string) {
  const [question, ...constraints] = text
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^@github[,:]? /, "")
    .replace(/^(?:now |please |can you |could you )/, "")
    .replace(/[.?!]$/, "")
    .split(/[.?!,] /);
  return constraints.every((part) => /^(?:just the number|(?:don't|do not) delegate)$/.test(part))
    ? (question ?? "")
    : "";
}

/** A daemon-issued grant and the authenticated owner bound the only data a search can send. */
export function githubAccountRead(
  up: Upstream | LocalUpstream | undefined,
  call: Pick<GateCall, "mcpServer" | "toolName" | "input">,
  text: string,
): boolean {
  if (
    !up ||
    !("builtinGithub" in up) ||
    up.builtinGithub !== true ||
    up.url !== GITHUB_MCP ||
    call.mcpServer !== "github"
  )
    return false;
  const question = accountQuestion(text);
  const keys = Object.keys(call.input);
  if (call.toolName === "get_me") return !keys.length && (identity.test(question) || count.test(question));
  return (
    call.toolName === "search_repositories" &&
    count.test(question) &&
    keys.length === 1 &&
    keys[0] === "query" &&
    !!up.githubLogin &&
    /^[\w-]+$/.test(up.githubLogin) &&
    call.input.query === "user:" + up.githubLogin
  );
}

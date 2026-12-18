import type { AdapterEvent, GateCall } from "@ion/adapter-kit";
import { EV, GITHUB_MCP } from "@ion/schema";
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

// Bind a named count to the exact owner typed in this turn, even when the signed-in user differs.
function namedOwner(question: string) {
  const owner =
    /^how many (?:github )?(?:repos|repositories) does ([a-z0-9][a-z0-9-]{0,38}) (?:have|own)$/.exec(
      question,
    )?.[1] ??
    /^(?:how many|count)(?: the)? (?:github )?(?:repos|repositories) (?:are )?(?:in|under|for|on) (?:the )?(?:github )?([a-z0-9][a-z0-9-]{0,38})(?: github account)?$/.exec(
      question,
    )?.[1];
  if (
    !owner ||
    /^(here|there|me|us|you|it|this|that|them|total|all|local|ion|github|i|he|she|we)$/.test(owner)
  )
    return;
  return owner;
}

export const githubRequested = (text: string) =>
  /\bgithub\b/i.test(text) || !!namedOwner(accountQuestion(text));

// These options only reduce the response. Never forward arbitrary filters or paging data.
function countFields(input: GateCall["input"]) {
  return Object.keys(input).every(
    (k) =>
      k === "query" || (k === "perPage" && input[k] === 1) || (k === "minimal_output" && input[k] === true),
  );
}

type GithubCall = Pick<GateCall, "mcpServer" | "toolName" | "input">;
type Server = Upstream | LocalUpstream | undefined;

function builtin(up: Server, call: GithubCall): up is Upstream & { builtinGithub: true } {
  return (
    !!up &&
    "builtinGithub" in up &&
    up.builtinGithub === true &&
    up.url === GITHUB_MCP &&
    call.mcpServer === "github"
  );
}

// A flattened opencode call can reach the gateway for review. Only the gateway decides
// whether the complete request, including all trailing constraints, permits the read.
export function githubCountForReview(up: Server, call: GithubCall, text: string): boolean {
  if (!builtin(up, call) || call.toolName !== "search_repositories" || !countFields(call.input)) return false;
  if (!githubRequested(text)) return false;
  const [lead] = text.split(/[.?!,]\s|\susing\s/i, 1);
  const owner = namedOwner(accountQuestion(lead ?? ""));
  return !!owner && (call.input.query === "user:" + owner || call.input.query === "org:" + owner);
}

/** Only an authenticated or explicitly requested owner on the built-in endpoint. */
export function githubAccountRead(up: Server, call: GithubCall, text: string): boolean {
  if (!builtin(up, call)) return false;
  const question = accountQuestion(text);
  const keys = Object.keys(call.input);
  if (call.toolName === "get_me") return !keys.length && (identity.test(question) || count.test(question));
  const owner = count.test(question) ? up.githubLogin : namedOwner(question);
  return (
    call.toolName === "search_repositories" &&
    countFields(call.input) &&
    !!owner &&
    /^[\w-]+$/.test(owner) &&
    call.input.query === "user:" + owner
  );
}

// Keep the raw action for evidence. Only annotate the unambiguous gateway connection.
export function githubStep(e: AdapterEvent, up: Upstream | LocalUpstream | null | undefined): AdapterEvent {
  if (
    e.type !== EV.toolStarted ||
    !up ||
    !("builtinGithub" in up) ||
    !up.builtinGithub ||
    up.url !== GITHUB_MCP
  )
    return e;
  if (!/^(?:mcp__github__|github__?)(?:search_repositories|get_me)$/.test(String(e.data.name))) return e;
  return { ...e, data: { ...e.data, summary: "GitHub via Ion" } };
}

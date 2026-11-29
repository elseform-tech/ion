import type { AuthStatus } from "@ion/adapter-kit";
import type { Billing, Capabilities } from "@ion/schema";

/**
 * When Claude Code never listed its models here: its aliases, which always point at the current ones (the user,
 * 2026-11-29: the built-in list had no Fable; `supportedModels()` that day listed `fable` among opus, sonnet and haiku,
 * after an earlier `claude-fable-5[1m]` it no longer lists).
 */
export const FALLBACK_MODELS = [
  { id: "opus", label: "Opus" },
  { id: "fable", label: "Fable" },
  { id: "sonnet", label: "Sonnet" },
  { id: "haiku", label: "Haiku" },
];

/** Everything but the model list, which comes from Claude Code itself (see index.ts). */
export const CAPABILITIES: Omit<Capabilities, "models" | "defaultModel" | "modelsLive"> = {
  effort: { levels: ["low", "medium", "high", "max"], nativeName: "effort", canDisableThinking: true },
  thinking: "summary",
  approvals: "interactive",
  resume: true,
  interrupt: true,
  images: true,
  mcp: true,
  skills: true,
  usage: "cost",
};

const METHOD_LABELS: Record<string, string> = {
  "claude.ai": "Claude subscription",
  oauth_token: "Long-lived token",
  api_key: "API key",
  api_key_helper: "API key",
  third_party: "Cloud provider",
};

/** How each sign-in bills: Claude's own login is its plan; a key or a cloud provider is paid per token. */
const BILLING: Record<string, Billing> = {
  "claude.ai": "subscription",
  oauth_token: "subscription",
  api_key: "api",
  api_key_helper: "api",
  third_party: "api",
};

/** Only Claude's own login counts; an API key or cloud provider doesn't (ion uses the user's Claude account). */
const LOGIN_METHODS = new Set(["claude.ai", "oauth_token"]);

/** Reads `claude auth status --json`, keeping only whether you're signed in and how. Never account details. */
export function parseAuthStatus(code: number, stdout: string): AuthStatus {
  let parsed: { loggedIn?: unknown; authMethod?: unknown };
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return { signedIn: false, method: "Not signed in" };
  }
  const method = typeof parsed.authMethod === "string" ? parsed.authMethod : "none";
  const signedIn = code === 0 && parsed.loggedIn === true && LOGIN_METHODS.has(method);
  const billing = BILLING[method];
  return { signedIn, method: METHOD_LABELS[method] ?? "Not signed in", ...(billing ? { billing } : {}) };
}

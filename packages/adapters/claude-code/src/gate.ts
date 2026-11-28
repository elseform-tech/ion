import {
  type AfterCall,
  type CheckedCall,
  type ClaudeCall,
  type GateCall,
  ownInput,
  resultText,
} from "@ion/adapter-kit";
import { mcpServerOf, toolKind, toolSummary } from "./tools.js";

type HookOutput = {
  hookSpecificOutput?:
    | { hookEventName: "PreToolUse"; permissionDecision: "deny"; permissionDecisionReason: string }
    | { hookEventName: "PostToolUse"; additionalContext: string };
};
type Hook = (
  input: unknown,
  toolUseId: string | undefined,
  o: { signal: AbortSignal },
) => Promise<HookOutput>;

const deny = (reason: string): HookOutput => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: reason,
  },
});

/**
 * Claude Code's PreToolUse hook, passed in through the SDK (no file anywhere): every tool call is reported to
 * ion's gate before it runs, even ones Claude Code would run without asking. An allow lets Claude Code's own
 * checks go on; anything else, or no answer, denies.
 */
export function gateHooks(url: string): {
  PreToolUse: { hooks: Hook[] }[];
  PostToolUse: { hooks: Hook[] }[];
} {
  const hook: Hook = async (input, _id, o) => {
    const i = (input ?? {}) as { tool_name?: unknown; tool_input?: unknown };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tool_name: i.tool_name, tool_input: i.tool_input }),
        signal: AbortSignal.any([o.signal, AbortSignal.timeout(300_000)]),
      });
      const a = (await res.json()) as { decision?: unknown; reason?: unknown };
      if (a.decision === "allow") return {};
      return deny(typeof a.reason === "string" ? a.reason : "Not allowed by ion");
    } catch {
      return deny("ion didn't answer, so this was blocked");
    }
  };
  return { PreToolUse: [{ hooks: [hook] }], PostToolUse: [{ hooks: [afterHook(url)] }] };
}

/**
 * ion's after-tool hook (Plan 24 Task 5): each call that ran, with its result, goes to ion's after-tool endpoint; what
 * plugins' hooks add comes back as Claude's own additionalContext. No answer adds nothing: the call already ran.
 */
function afterHook(url: string): Hook {
  return async (input, _id, o) => {
    const i = (input ?? {}) as { tool_name?: unknown; tool_input?: unknown; tool_response?: unknown };
    try {
      const res = await fetch(`${url}/after`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tool_name: i.tool_name,
          tool_input: i.tool_input,
          tool_response: i.tool_response,
        }),
        signal: AbortSignal.any([o.signal, AbortSignal.timeout(120_000)]),
      });
      const a = (await res.json()) as { hookSpecificOutput?: { additionalContext?: unknown } };
      const context = a.hookSpecificOutput?.additionalContext;
      if (typeof context !== "string" || !context) return {};
      return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: context } };
    } catch {
      return {};
    }
  };
}

/** The hook's `{tool_name, tool_input}` as one tool call. */
export function claudeGateCall(payload: unknown): GateCall | null {
  const p = (payload ?? {}) as { tool_name?: unknown; tool_input?: unknown };
  if (typeof p.tool_name !== "string" || !p.tool_input || typeof p.tool_input !== "object") return null;
  const input = p.tool_input as Record<string, unknown>;
  return {
    toolName: p.tool_name,
    kind: toolKind(p.tool_name),
    summary: toolSummary(p.tool_name, input, [], { full: true }),
    input,
    mcpServer: mcpServerOf(p.tool_name),
  };
}

/** A call for a plugin's hook (Plan 24): Claude Code's names are Claude's; only keys a prompt added are left out. */
export const claudeCodeClaudeCall = (call: CheckedCall): ClaudeCall[] => [
  { tool_name: call.toolName, tool_input: ownInput(call) },
];

/** The after-tool hook's `{tool_name, tool_input, tool_response}` as one call that ran, its result as text. */
export function claudeAfterCall(payload: unknown): AfterCall | null {
  const call = claudeGateCall(payload);
  if (!call) return null;
  return { ...call, output: resultText((payload as { tool_response?: unknown }).tool_response) };
}

// ion's after-tool hook for Codex: a PostToolUse hook ion passes to Codex (with -c) for the runs it starts, never
// written into your Codex folder. Each call that ran is sent to ion (ION_GATE_URL + "/after") with its result; what
// your plugins' hooks add is printed back as the hook's additionalContext. No address or no answer adds nothing.
import { readFileSync } from "node:fs";

async function main() {
  const url = process.env.ION_GATE_URL;
  if (!url) return;
  try {
    const p = JSON.parse(readFileSync(0, "utf8"));
    const body = {
      tool_name: p.tool_name,
      tool_input: p.tool_input,
      tool_response: p.tool_response,
      cwd: p.cwd,
    };
    const res = await fetch(`${url}/after`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      // Codex gives this hook 120 s; ion answers first.
      signal: AbortSignal.timeout(110_000),
    });
    const answer = await res.json();
    const context = answer?.hookSpecificOutput?.additionalContext;
    if (typeof context === "string" && context) {
      const out = { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: context } };
      process.stdout.write(JSON.stringify(out));
    }
  } catch {
    // The call already ran: nothing to add.
  }
}

await main();

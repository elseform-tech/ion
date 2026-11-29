import { homedir } from "node:os";

// ion's gate for opencode: every tool call is reported to ion before it runs, and runs only if ion allows it.
// Loaded by ion through OPENCODE_CONFIG_CONTENT; it does nothing outside a run ion started (no ION_GATE_URL).
// Fail closed: if ion doesn't answer, the call is blocked.
/** An opening or closing tag of ion's blocks, ASCII or look-alike ("<", fullwidth, small; spaced; a Unicode hyphen). */
const LOOKALIKE = /[<＜﹤](?=[\s/]*(?:plugin.context|ion-instructions))/gi;

export const IonGate = async () => ({
  "tool.execute.before": async (input, output) => {
    const url = process.env.ION_GATE_URL;
    if (!url) return;
    let answer;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tool: input.tool, args: output.args }),
        signal: AbortSignal.timeout(300_000),
      });
      answer = await res.json();
    } catch {
      throw new Error("ion didn't answer, so this was blocked");
    }
    if (answer?.decision !== "allow") throw new Error(answer?.reason ?? "Not allowed by ion");
  },
  // After each tool (Plan 24 Task 5): the call and its output to ion; what your plugins' hooks add is appended to the
  // tool's output, which the model reads. No answer adds nothing: the call already ran.
  "tool.execute.after": async (input, output) => {
    const url = process.env.ION_GATE_URL;
    if (!url) return;
    // The tool's own output can't carry a block that passes for a plugin's or ion's (opencode has no other channel
    // for context: it shares the tool's output).
    if (typeof output.output === "string") output.output = output.output.replace(LOOKALIKE, "‹");
    try {
      const res = await fetch(`${url}/after`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tool: input.tool, args: input.args, output: output.output }),
        signal: AbortSignal.timeout(120_000),
      });
      const context = (await res.json())?.hookSpecificOutput?.additionalContext;
      if (typeof context === "string" && context) output.output = `${output.output ?? ""}\n\n${context}`;
    } catch {
      // Nothing to add.
    }
  },
  // ion runs opencode with its own config folder (none of your servers or plugins); the commands opencode runs get
  // yours back (git, gh…), and never the gate's address (its key) or ion's inline config.
  "shell.env": async (_input, output) => {
    const yours = process.env.ION_XDG_CONFIG_HOME;
    if (yours) output.env.XDG_CONFIG_HOME = yours;
    // And opencode's own home (moved so ~/.opencode doesn't load in ion's chats; the user, 2026-11-29).
    output.env.OPENCODE_TEST_HOME = homedir();
    output.env.ION_GATE_URL = "";
    output.env.OPENCODE_CONFIG_CONTENT = "";
  },
});

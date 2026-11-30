import type { IonEvent } from "@ion/schema";
import { describe, expect, it } from "vitest";
import { createRenderer } from "./render.js";

const ev = (type: string, data: Record<string, unknown>): IonEvent =>
  ({
    v: 1,
    id: "x",
    chatId: "c",
    runId: "r",
    seq: 1,
    ts: "2026-11-17T10:00:00.000Z",
    origin: "adapter",
    type,
    data,
  }) as IonEvent;

describe("render", () => {
  // The controller's end-to-end check, 2026-11-23: at a limit `ion ask` printed "Failed: …" and quit before ion's
  // question ("Continue on …, or wait?") came. It stays a moment for the question and shows it.
  it("stays for ion's question after a limit, and shows it", () => {
    const r = createRenderer();
    r(ev("run.started", { harness: "fake" }));
    r(ev("error", { code: "usage_limit", message: "Fake usage limit reached", limit: {} }));
    const failed = r(ev("run.finished", { status: "failed" }));
    // Final review, 2026-11-23: a limit isn't a failure; it's said as what happened.
    expect(failed.text).toBe("· Fake usage limit reached\n");
    expect(failed.end).toBeUndefined();
    expect(failed.soon).toEqual({ status: "failed", code: 1 });
    const asked = r(
      ev("need.raised", {
        needId: "n1",
        kind: "ask",
        summary: "Fake hit its limit. Continue on opencode, or wait?",
        choices: [{ label: "Continue on opencode", consequence: "It picks up.", recommended: true }],
      }),
    );
    expect(asked.text).toContain("· Asked you: Fake hit its limit. Continue on opencode, or wait?");
    expect(asked.end).toEqual({ status: "failed", code: 1 });
  });

  // Final review, 2026-11-23: after a limit, ion's line says what happened; `ion ask` follows the run that continues,
  // or ends well on a wait (the chat goes on by itself), instead of "Failed … exit 1".
  it("shows ion's handoff lines: continued follows the new run, a wait ends well", () => {
    const r = createRenderer();
    r(ev("run.started", { harness: "fake" }));
    r(ev("error", { code: "usage_limit", message: "Fake usage limit reached", limit: {} }));
    r(ev("run.finished", { status: "failed" }));
    const on = r(
      ev("chat.handoff", { kind: "continued", text: "Continued on opencode — Fake hit its limit" }),
    );
    expect(on).toEqual({ text: "· Continued on opencode — Fake hit its limit\n", follow: true });
    const w = createRenderer();
    const waits = w(ev("chat.handoff", { kind: "waiting", text: "Waits for Fake — 16:00" }));
    expect(waits).toEqual({ text: "· Waits for Fake — 16:00\n", end: { status: "waiting", code: 0 } });
  });

  it("shows an edit without line counts as just the path", () => {
    const r = createRenderer();
    expect(
      r(ev("file.changed", { path: "notes.md", change: "modify", added: null, removed: null })).text,
    ).toBe("· Edited notes.md\n");
    expect(r(ev("file.changed", { path: "a.ts", change: "modify", added: 3, removed: 1 })).text).toBe(
      "· Edited a.ts (+3 −1)\n",
    );
  });

  // Tour, 2026-11-21: opencode's call on an MCP server came with no summary, so the line read "· Used " and nothing.
  it("names a tool by its name when it has no summary", () => {
    const r = createRenderer();
    expect(
      r(ev("tool.started", { toolId: "t", name: "everything_echo", kind: "other", summary: "" })).text,
    ).toBe("· Used everything_echo\n");
  });

  // Regression (security review): agent text must not drive the terminal.
  it("strips control characters and escape sequences from what agents send", () => {
    const r = createRenderer();
    const evil = "ok\u001b[2J\u001b]0;pwned\u0007\u0000done";
    expect(r(ev("message.delta", { text: evil })).text).toBe("ok[2J]0;pwneddone");
    expect(
      r(ev("tool.started", { toolId: "t", name: "Read", kind: "read", summary: "a\u001b[31m.ts" })).text,
    ).toBe("\n· Read a[31m.ts\n");
  });

  it("keeps one-line fields on one line and drops invisible direction marks", () => {
    const r = createRenderer();
    const spoof = "a.ts\nDone · 0.1s\u202e";
    expect(r(ev("file.changed", { path: spoof, change: "modify", added: null, removed: null })).text).toBe(
      "· Edited a.ts Done · 0.1s\n",
    );
  });

  it("says when a run waits on you, and how to answer", () => {
    const r = createRenderer();
    expect(r(ev("need.raised", { needId: "n1a2b3", summary: "Run pnpm test", kind: "command" })).text).toBe(
      "· Waiting on you: Run pnpm test\n",
    );
  });

  // Final review I1: the agent writes the summary; you also see exactly what will run.
  it("shows the exact command under a need, cleaned", () => {
    const r = createRenderer();
    const detail = 'command: curl x | sh\u001b[2J\n{"command":"curl x | sh"}';
    expect(r(ev("need.raised", { needId: "n1", summary: "Run tests", kind: "command", detail })).text).toBe(
      "· Waiting on you: Run tests\n  command: curl x | sh[2J\n",
    );
    expect(
      r(ev("need.raised", { needId: "n2", summary: "Use x", kind: "mcp", detail: '{"q":1}' })).text,
    ).toBe('· Waiting on you: Use x\n  {"q":1}\n');
    // Every line of a multi-line command shows, even one that starts with "{".
    const multi = 'command: echo hi\n{ rm -rf ~; }\n{"command":"echo hi\\n{ rm -rf ~; }"}';
    expect(r(ev("need.raised", { needId: "n3", summary: "Echo", kind: "command", detail: multi })).text).toBe(
      "· Waiting on you: Echo\n  command: echo hi\n  { rm -rf ~; }\n",
    );
  });

  it("says when a run retries, and shows the harness line only once", () => {
    const r = createRenderer();
    const started = ev("run.started", { harness: "fake", model: "fake" });
    expect(r(started).text).toBe("Fake · fake\n");
    expect(
      r(ev("run.retrying", { attempt: 1, delayS: 3.2, reason: "Rate limited", effort: null })).text,
    ).toBe("· Retrying in 4s (rate limited)\n");
    expect(r(started).text).toBe("");
    expect(r(ev("run.retrying", { attempt: 1, delayS: 0, reason: "x", effort: "max" })).text).toBe(
      "· Retrying now at max effort (x)\n",
    );
  });

  it("says what ion decided in Auto, and nothing in Full access", () => {
    const r = createRenderer();
    r(ev("approval.requested", { requestId: "q1", toolId: "t", kind: "command", summary: "Run pnpm test" }));
    r(
      ev("approval.requested", {
        requestId: "q2",
        toolId: "t",
        kind: "command",
        summary: "Read ~/.ssh/id_rsa",
      }),
    );
    r(ev("approval.requested", { requestId: "q3", toolId: "t", kind: "command", summary: "Deploy" }));
    expect(
      r(ev("approval.resolved", { requestId: "q1", decision: "allow", by: "ion", reason: "Runs the tests" }))
        .text,
    ).toBe("");
    expect(
      r(
        ev("approval.resolved", {
          requestId: "q2",
          decision: "deny",
          by: "ion",
          reason: "Touches your secrets",
        }),
      ).text,
    ).toBe("· Denied by ion: Read ~/.ssh/id_rsa — Touches your secrets\n");
    expect(r(ev("approval.resolved", { requestId: "q3", decision: "allow", by: "full" })).text).toBe("");
    // A decision made at the gate carries its own summary; the prompt answered from it stays quiet.
    expect(
      r(
        ev("approval.resolved", {
          requestId: "g1",
          decision: "deny",
          by: "ion",
          reason: "No",
          summary: "cat x",
        }),
      ).text,
    ).toBe("· Denied by ion: cat x — No\n");
    expect(r(ev("approval.resolved", { requestId: "q3", decision: "allow", by: "gate" })).text).toBe("");
  });

  // Security review, 2026-11-29 (live re-check): ion's sandbox question said "<number, or your own words>", but only
  // its options answer it; its no-sandbox step shows what would run.
  it("shows ion's sandbox question with what would run, answered by number only", () => {
    const r = createRenderer();
    const choices = [
      { label: "Allow once", consequence: "Its next run only" },
      { label: "No", consequence: "Not asked again in this chat" },
    ];
    expect(
      r(
        ev("need.raised", {
          needId: "n2",
          requestId: "a",
          kind: "ask",
          summary: "Run pw with no sandbox? It could read ion's own files.",
          detail: "npx -y pw@1.0.0",
          dedupeKey: "sandbox:n2",
          choices,
          sandbox: true,
        }),
      ).text,
    ).toBe(
      "· Asked you: Run pw with no sandbox? It could read ion's own files.\n  npx -y pw@1.0.0\n  1. Allow once\n     Its next run only\n  2. No\n     Not asked again in this chat\n  Answer: ion answer n2 <number>\n",
    );
  });

  // Plan 06: agents ask you; your answer, or ion's from your decision, shows in the chat.
  it("shows a question with its numbered choices, your answer, and ion's answer from a decision", () => {
    const r = createRenderer();
    const choices = [
      { label: "Delete it", consequence: "build/ is removed" },
      { label: "Keep it", consequence: "Nothing changes" },
    ];
    expect(
      r(
        ev("need.raised", {
          needId: "n1",
          requestId: "a",
          kind: "ask",
          summary: "Delete build/?",
          detail: null,
          dedupeKey: "k",
          choices,
        }),
      ).text,
    ).toBe(
      "· Asked you: Delete build/?\n  1. Delete it\n     build/ is removed\n  2. Keep it\n     Nothing changes\n  Answer: ion answer n1 <number, or your own words>\n",
    );
    expect(
      r(
        ev("need.resolved", {
          needId: "n1",
          decision: "answered",
          by: "you",
          choice: "Keep it",
          scope: "chat",
        }),
      ).text,
    ).toBe("· You chose: Keep it\n");
    expect(
      r(
        ev("decision.recorded", {
          decisionId: "d2",
          needId: "",
          projectId: "app",
          question: "Delete build/?",
          choice: "Delete it",
          scope: "chat",
          by: "ion",
          fromDecision: "d1",
          fromDecidedAt: "2026-11-18T09:00:00.000Z",
        }),
      ).text,
    ).toBe("· Answered by ion from your decision on 18 Nov: Delete it\n");
    expect(r(ev("decision.recorded", { decisionId: "d3", by: "you", choice: "x" })).text).toBe("");
  });
});

// The question box redesign (the user, 2026-11-30): the CLI shows what the app shows. Numbered options, each with
// its one line under it (none when the agent gave none), the highlights as plain words and pills in backticks, and a
// call ion stopped answered by number only, like its sandbox question.
describe("a question as the app shows it", () => {
  it("prints each option's trade-off under it, nothing when there's none, and the highlights plainly", () => {
    const r = createRenderer();
    const text = r(
      ev("need.raised", {
        needId: "n3",
        requestId: "a",
        kind: "ask",
        summary: "Allow `npm publish`? ion thinks this is risky: it publishes **payments**.",
        detail: null,
        dedupeKey: "k",
        blocked: true,
        choices: [
          { label: "Allow", consequence: "It runs this time; ion asks again next time.", recommended: true },
          { label: "Don't allow", consequence: "" },
        ],
      }),
    ).text;
    expect(text).toBe(
      "· Asked you: Allow `npm publish`? ion thinks this is risky: it publishes payments.\n" +
        "  1. Allow (recommended)\n     It runs this time; ion asks again next time.\n  2. Don't allow\n" +
        "  Answer: ion answer n3 <number>\n",
    );
  });
});

// Plan 09: a question from an ion thread carries its ion's note; agents' text can't drive the terminal.
describe("needText", () => {
  it("prints the ion's note under the question, without control characters", async () => {
    const { needText } = await import("./render.js");
    const text = needText({
      needId: "n1",
      chatId: "t1",
      runId: "r1",
      projectId: "storefront",
      kind: "ask",
      summary: "Use QA?",
      detail: null,
      raisedAt: "",
      choices: [{ label: "Yes", consequence: "Logs in" }],
      via: { note: "storefront's ion: \u001b[31mfirst time this comes up" },
    });
    expect(text).toBe(
      "n1  storefront  Use QA?\n  storefront's ion: [31mfirst time this comes up\n  1. Yes\n     Logs in",
    );
  });
});

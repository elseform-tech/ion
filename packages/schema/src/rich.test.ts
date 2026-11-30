import { describe, expect, it } from "vitest";
import { bold, code, plainText, richParts } from "./rich.js";

// The question box redesign (the user, 2026-11-30): who/what in bold, paths and commands in a mono pill, the same
// words in the app and the CLI.
describe("rich text", () => {
  it("splits bold and code from plain text", () => {
    expect(richParts(`${bold("opencode")} wants to write ${code("~/.cache/a.txt")}.`)).toEqual([
      { kind: "bold", text: "opencode" },
      { kind: "text", text: " wants to write " },
      { kind: "code", text: "~/.cache/a.txt" },
      { kind: "text", text: "." },
    ]);
  });

  it("keeps a command with backticks and stars whole in its pill", () => {
    const cmd = "echo `date` **x** ``y``";
    const parts = richParts(`Allow ${code(cmd)}?`);
    expect(parts[1]).toEqual({ kind: "code", text: cmd });
    expect(plainText(`Allow ${code(cmd)}?`)).toBe(`Allow ${cmd}?`);
  });

  it("keeps a pill whose text starts or ends with a backtick", () => {
    expect(richParts(code("`a`"))).toEqual([{ kind: "code", text: "`a`" }]);
  });

  it("reads an agent's markdown the same way, and leaves an unclosed mark as text", () => {
    expect(richParts("Use `theme.css` or **tokens.ts**?")).toEqual([
      { kind: "text", text: "Use " },
      { kind: "code", text: "theme.css" },
      { kind: "text", text: " or " },
      { kind: "bold", text: "tokens.ts" },
      { kind: "text", text: "?" },
    ]);
    expect(richParts("2 ** 3 and a ` tick")).toEqual([{ kind: "text", text: "2 ** 3 and a ` tick" }]);
  });

  it("plain text drops the marks", () => {
    expect(plainText(`${bold("Log")} wants ${code("x")}`)).toBe("Log wants x");
  });
});

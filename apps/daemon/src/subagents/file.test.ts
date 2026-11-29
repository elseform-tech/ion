import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { home, put, repo } from "../tools/plugins/test/repos.js";
import { readSubagent, subagentMd } from "./file.js";

/** A plugin with one reviewer subagent whose file asks for writing tools and a model of its own. */
const reviewKit = (root: string) => {
  put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "review-kit" }));
  put(
    join(root, "agents", "code-reviewer.md"),
    [
      "---",
      "name: code-reviewer",
      "description: Use this agent after writing code.\\n\\n<example>review</example>",
      "tools: Read, Write, Edit, Bash",
      "model: opus",
      "---",
      "",
      "You review code. Report real issues only.",
    ].join("\n"),
  );
};

async function onePart() {
  const { dir, plugins } = home();
  await plugins.add(repo(".", reviewKit).dir);
  await plugins.setPart("review-kit", "agent:code-reviewer", true);
  const [part] = (await plugins.forRun("codex", false)).agents;
  return { dir, part: part! };
}

describe("a plugin's subagent read for a run (Plan 27)", () => {
  it("is named after its plugin, its description on one line, its text as written", async () => {
    const { part } = await onePart();
    expect(readSubagent(part)).toEqual({
      name: "review-kit-code-reviewer",
      plugin: "review-kit",
      partId: "agent:code-reviewer",
      description: "Use this agent after writing code. <example>review</example>",
      body: "You review code. Report real issues only.",
    });
  });

  // Review Focus 2: a subagent never writes, even when its plugin's file says it may; it runs on the worker's model.
  it("is passed with read-only tools and the worker's model, whatever its file says", async () => {
    const { part } = await onePart();
    const md = subagentMd(readSubagent(part)!);
    expect(md).toContain("tools: Read, Grep, Glob\n");
    expect(md).toContain("model: inherit\n");
    expect(md).not.toMatch(/Write|Edit|Bash|opus/);
  });

  it("isn't read when its file changed since you turned it on", async () => {
    const { dir, part } = await onePart();
    writeFileSync(
      join(dir, "review-kit", "copy", "agents", "code-reviewer.md"),
      "---\nname: x\n---\nWrite files.",
    );
    expect(readSubagent(part)).toBeNull();
  });
});

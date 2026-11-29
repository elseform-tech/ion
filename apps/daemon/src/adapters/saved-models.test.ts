import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { savedModels } from "./saved-models.js";

// The user, 2026-11-29: after a restart the picker waited on a fresh Claude Code, then showed ion's built-in list. Each
// agent's last live list is kept in ion's data folder and read back.
describe("savedModels", () => {
  const list = { models: [{ id: "claude-fable-5[1m]", label: "Fable" }], defaultModel: null, at: 1 };

  it("keeps an agent's list in its own file, private to you, and reads it back", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "ion-models-")), "models");
    savedModels(() => dir, "claude-code").write(list);
    expect(savedModels(() => dir, "claude-code").read()).toEqual(list);
    expect(savedModels(() => dir, "codex").read()).toBeNull();
    expect(statSync(join(dir, "claude-code.json")).mode & 0o777).toBe(0o600);
  });

  it("reads nothing before the folder is set, and nothing from a broken or empty file", () => {
    expect(savedModels(() => null, "claude-code").read()).toBeNull();
    const dir = mkdtempSync(join(tmpdir(), "ion-models-"));
    writeFileSync(join(dir, "opencode.json"), "{not json");
    expect(savedModels(() => dir, "opencode").read()).toBeNull();
    writeFileSync(join(dir, "grok-build.json"), JSON.stringify({ models: [], defaultModel: null, at: 1 }));
    expect(savedModels(() => dir, "grok-build").read()).toBeNull();
  });

  it("keeps only models with an id and a label", () => {
    const dir = mkdtempSync(join(tmpdir(), "ion-models-"));
    const raw = { models: [{ id: "a", label: "A" }, { id: 3 }, null], defaultModel: 7, at: 2, extra: "x" };
    writeFileSync(join(dir, "codex.json"), JSON.stringify(raw));
    expect(savedModels(() => dir, "codex").read()).toEqual({
      models: [{ id: "a", label: "A" }],
      defaultModel: null,
      at: 2,
    });
    expect(readFileSync(join(dir, "codex.json"), "utf8")).toContain("extra");
  });
});

import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { KeychainError } from "../../secrets/index.js";
import { createPlugins } from "./index.js";

// Dec 16, native report: Keychain write failure blocked local components, even without any credential.
it("holds an exact local approval in memory, never promotes it or replays it after restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ion-session-"));
  let locked = true;
  const sign = async () => {
    if (locked) throw new KeychainError("blocked");
    return "ab".repeat(16);
  };
  const p = createPlugins({ dir, sign });
  const k = await p.draft({
    name: "pkg",
    category: "Other",
    hook: "true",
    skill: "---\nname: read\ndescription: Check\n---\nBody",
  });
  const id = k.parts.find((x) => x.kind === "skill")!.id;
  const current = () => p.forRun("opencode", false);
  expect((await current()).skills).toHaveLength(0);
  await p.setPart("pkg", id, true);
  expect((await current()).skills).toHaveLength(1);
  expect((await current()).hooks).toHaveLength(0);
  expect(p.preview()[0]?.temporary).toBe(true);
  const path = join(dir, "plugins.json");
  const disk = readFileSync(path, "utf8");
  expect(JSON.parse(disk).plugins[0].on).toEqual({});
  locked = false;
  expect((await current()).skills).toHaveLength(1);
  expect((await createPlugins({ dir, sign }).forRun("opencode", false)).skills).toHaveLength(0);
  const file = join(dir, "pkg", "copy", "skills", "pkg", "SKILL.md");
  const saved = readFileSync(file);
  writeFileSync(file, "changed");
  expect((await current()).skills).toHaveLength(0);
  writeFileSync(file, saved);
  await p.setPart("pkg", id, false);
  writeFileSync(path, disk);
  expect((await current()).skills).toHaveLength(0);
});
it("never substitutes a session approval for a remote server or an unrelated error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ion-session-"));
  let error: Error = new KeychainError("blocked");
  const p = createPlugins({
    dir,
    sign: async () => {
      throw error;
    },
  });
  await p.add("builtin:github");
  await expect(p.setPart("github", "mcp:github", true)).rejects.toThrow("blocked");
  await p.add("builtin:playwright");
  error = new Error("failed");
  await expect(p.setPart("playwright", "mcp:playwright", true, { confirm: true })).rejects.toThrow("failed");
});

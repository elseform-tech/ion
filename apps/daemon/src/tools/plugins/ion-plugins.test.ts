import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { repo } from "./test/repos.js";

// Scan, 2026-11-28 (Medium): a plugin fetch with no sandbox given ran git unsandboxed. ion's plugins always make
// each fetch its own sandbox; nothing has to pass one in.
const made: { at: { dataDir: string; configFile: string }; dir: string }[] = [];
vi.mock("../../runs/sandbox.js", () => ({
  fetchSandbox: (at: { dataDir: string; configFile: string }, dir: string) => {
    made.push({ at, dir });
    return undefined;
  },
}));

const { ionPlugins } = await import("./index.js");

describe("ion's plugins", () => {
  it("fetch in a sandbox of their own, with none passed in", async () => {
    const home = mkdtempSync(join(tmpdir(), "ion-home-"));
    const at = { configFile: join(home, "config.toml"), dataDir: join(home, "data") };
    const plugins = ionPlugins({
      ...at,
      sign: async () => "m",
      net: { send: async () => ({ status: 500, text: "" }) } as never,
    });
    await expect(plugins.catalog(repo().dir, undefined, { local: true })).rejects.toThrow(/marketplace/);
    expect(made).toHaveLength(1);
    expect(made[0]?.at).toMatchObject(at);
    expect(made[0]?.dir.startsWith(join(home, "plugins", ".fetch") + sep)).toBe(true);
  });
});

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxKind } from "@ion/adapter-kit";
import { describe, expect, it } from "vitest";
import { fetchSandbox } from "../runs/sandbox.js";
import { fetchAt } from "./fetch.js";
import { git } from "./git.js";

// Task 1 re-review, 2026-11-28: the per-fetch sandbox had never run under real Seatbelt. This runs a real fetch inside
// the profile ion builds, and checks what that profile lets git write: the fetch's own folder only. It runs wherever
// sandbox-exec works (macOS, GitHub's macos-latest); it's skipped only where it doesn't (another OS, a nested sandbox).
const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();

describe.skipIf(sandboxKind() !== "seatbelt")("a plugin fetch under Seatbelt", () => {
  it("writes its own folder, and nothing else of ion's", async () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "ion-fetch-sb-")));
    const o = { configFile: join(home, "config.toml"), dataDir: join(home, "data") };
    const plugins = join(home, "plugins");
    mkdirSync(join(plugins, "kit", "source"), { recursive: true });
    mkdirSync(o.dataDir, { recursive: true });
    writeFileSync(join(plugins, "plugins.json"), "{}");
    const mine = join(plugins, ".fetch", "f-mine");
    const other = join(plugins, ".fetch", "f-other");
    mkdirSync(mine, { recursive: true });
    mkdirSync(other, { recursive: true });
    const src = realpathSync(mkdtempSync(join(tmpdir(), "ion-fetch-sb-src-")));
    run(src, "init", "-q");
    writeFileSync(join(src, "a.txt"), "a");
    run(src, "add", "a.txt");
    run(src, "commit", "-qm", "one");

    const box = fetchSandbox(o, mine, "seatbelt");
    expect(box?.kind).toBe("seatbelt");
    expect(await fetchAt(src, undefined, mine, { local: true, sandbox: box! })).toBe(
      run(src, "rev-parse", "HEAD"),
    );
    expect(existsSync(join(mine, "a.txt"))).toBe(true);

    // The same profile, asked to write anywhere else of ion's: refused.
    for (const at of [
      join(plugins, "kit", "source", "x"),
      join(plugins, "y"),
      join(other, "z"),
      join(o.dataDir, "w"),
    ]) {
      const r = await git(["init", "-q", at], mine, { box: box! });
      expect(r.code, at).not.toBe(0);
      expect(existsSync(at), at).toBe(false);
    }
  });
});

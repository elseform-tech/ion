import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fetchAt } from "./fetch.js";

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
  }).trim();

/** A repo with two commits: its folder, and the first commit's SHA. */
function twoCommits(): { dir: string; first: string } {
  const dir = mkdtempSync(join(tmpdir(), "ion-fetch-src-"));
  run(dir, "init", "-q");
  writeFileSync(join(dir, "a"), "a");
  run(dir, "add", "a");
  run(dir, "commit", "-qm", "one");
  const first = run(dir, "rev-parse", "HEAD");
  writeFileSync(join(dir, "b"), "b");
  run(dir, "add", "b");
  run(dir, "commit", "-qm", "two");
  return { dir, first };
}

const scratch = () => mkdtempSync(join(tmpdir(), "ion-fetch-to-"));

describe("fetching a plugin's source at a commit", () => {
  it("checks out the commit asked for, in full", async () => {
    const src = twoCommits();
    expect(await fetchAt(src.dir, src.first.slice(0, 8), scratch())).toBe(src.first);
  });

  // A branch named like a short SHA never answers for it (the branches are fetched under their own namespace).
  it("refuses a short SHA that only a branch's name matches", async () => {
    const src = twoCommits();
    run(src.dir, "branch", "deadbeef");
    await expect(fetchAt(src.dir, "deadbeef", scratch())).rejects.toThrow(/deadbeef/);
  });

  // Task 1 review, 2026-11-28: the plugins test refused ext:: before git ever saw it. This one gives it to git itself,
  // which must not run it (protocol.ext.allow=never; git's own default says the same, so this can't fail without it).
  it("never runs an ext:: source, even past ion's own check", async () => {
    const marker = join(scratch(), "ran");
    await expect(fetchAt(`ext::sh -c touch% ${marker}`, undefined, scratch())).rejects.toThrow();
    expect(existsSync(marker)).toBe(false);
  });

  // Task 1 review, 2026-11-28 (Minor 5): only the 60 s timeout bounded a fetch; the size caps applied after it.
  it("refuses a fetch over its size", async () => {
    const src = twoCommits();
    await expect(fetchAt(src.dir, undefined, scratch(), { maxKiB: 0 })).rejects.toThrow(/too big/);
  });
});

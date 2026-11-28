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
  it("checks out the commit asked for", async () => {
    const src = twoCommits();
    expect(await fetchAt(src.dir, src.first, scratch(), { local: true })).toBe(src.first);
  });

  // Automated scan #3, 2026-11-28: a short pin was matched by its prefix; only the full SHA pins a plugin.
  it("refuses a short SHA", async () => {
    const src = twoCommits();
    await expect(fetchAt(src.dir, src.first.slice(0, 8), scratch(), { local: true })).rejects.toThrow(/40/);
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
    await expect(fetchAt(src.dir, undefined, scratch(), { maxKiB: 0, local: true })).rejects.toThrow(
      /too big/,
    );
  });

  // Task 1 review, 2026-11-28 (Minor 9): a local repo was fetched like any other; git ran in it unasked. Only with
  // --local now: git's file transport is off otherwise (https and ssh only).
  it("fetches a folder only when asked to", async () => {
    const src = twoCommits();
    await expect(fetchAt(src.dir, undefined, scratch())).rejects.toThrow(/fetch/);
    expect(await fetchAt(`file://${src.dir}`, undefined, scratch(), { local: true })).toMatch(
      /^[0-9a-f]{40}$/,
    );
  });

  // Task 1 re-review, 2026-11-28 (Minor 5): a small pack can unpack huge; the files' own sizes are checked before
  // anything is written.
  it("refuses files that unpack over its size, before checking them out", async () => {
    const src = twoCommits();
    writeFileSync(join(src.dir, "zeros"), Buffer.alloc(3 * 1024 * 1024));
    run(src.dir, "add", "zeros");
    run(src.dir, "commit", "-qm", "zeros");
    const to = scratch();
    await expect(fetchAt(src.dir, undefined, to, { maxKiB: 1024, local: true })).rejects.toThrow(/too big/);
    expect(existsSync(join(to, "zeros"))).toBe(false);
  });
});

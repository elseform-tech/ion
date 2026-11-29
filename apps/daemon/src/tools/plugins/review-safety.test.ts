import { mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { git, home, kit, part, put, repo } from "./test/repos.js";

// Plan 24 Task 6 review, 2026-11-29: (1) a file over 256 KB or with a NUL byte was compared as "(N bytes, not text)",
// so a same-length change dropped out of the review and was approved unseen; (2) a catalog's counts walked folders
// outside its repo (an object source's `..` path, a linked folder), with no cap. Made-up local repos, no network.

const BIG = 300 * 1024;

describe("a review of a file that isn't text", () => {
  it("a same-length change to a big file is shown, with both hashes", async () => {
    const src = repo(".", (root) => {
      kit(root);
      put(join(root, "skills", "rules", "data.bin"), "a".repeat(BIG));
    });
    const { plugins, dir } = home();
    await plugins.add(src.dir);
    await plugins.setPart("kit", "skill:rules", true);
    for (const side of ["source", "copy"])
      put(join(dir, "kit", side, "skills", "rules", "data.bin"), "b".repeat(BIG));
    const r = await plugins.review("kit", "skill:rules");
    expect(r.files).toHaveLength(1);
    expect(r.files[0]!.path).toBe("skills/rules/data.bin");
    expect(r.files[0]!.diff).toMatch(/^not text, changed: 300 KB · sha [0-9a-f]{7} → [0-9a-f]{7}$/);
  });

  it("a same-length change to a small file with a NUL byte is shown", async () => {
    const src = repo(".", (root) => {
      kit(root);
      put(join(root, "skills", "rules", "x.dat"), "ab\0cd");
    });
    const { plugins, dir } = home();
    await plugins.add(src.dir);
    await plugins.setPart("kit", "skill:rules", true);
    for (const side of ["source", "copy"]) put(join(dir, "kit", side, "skills", "rules", "x.dat"), "ab\0ce");
    const r = await plugins.review("kit", "skill:rules");
    expect(r.files.map((f) => f.path)).toEqual(["skills/rules/x.dat"]);
    expect(r.files[0]!.diff).toMatch(/^not text, changed: 5 bytes · sha/);
  });

  it("when the commit can't be fetched again, the review says it shows nothing", async () => {
    const src = repo();
    const { plugins, dir } = home();
    await plugins.add(src.dir);
    await plugins.setPart("kit", "skill:rules", true);
    put(join(dir, "kit", "source", "skills", "rules", "SKILL.md"), "changed");
    put(join(dir, "kit", "copy", "skills", "rules", "SKILL.md"), "changed");
    const { rmSync } = await import("node:fs");
    rmSync(src.dir, { recursive: true, force: true });
    const r = await plugins.review("kit", "skill:rules");
    expect(r).toMatchObject({ files: [], unseen: true });
    expect(r.note).toMatch(/couldn't fetch/);
    expect(r.hash).toBe(part((await plugins.list())[0]!, "skill:rules").hash);
  });
});

/** A marketplace with one entry, its folder made by `make`. */
function shop(entry: object, make: (root: string) => void = () => {}) {
  return repo(".", (root) => {
    put(join(root, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "shop", plugins: [entry] }));
    make(root);
  });
}

describe("a catalog's counts", () => {
  it("an object source's path outside the repo gets none", async () => {
    const outside = mkdtempSync(join(tmpdir(), "ion-outside-"));
    kit(join(outside, "kit"));
    const src = shop({ name: "kit", source: "./x" });
    // The entry names this repo by its URL, with a path that climbs out of wherever it's fetched to, to a real plugin.
    const path = `${"../".repeat(40)}${join(outside, "kit").slice(1)}`;
    put(
      join(src.dir, ".claude-plugin", "marketplace.json"),
      JSON.stringify({
        name: "shop",
        plugins: [{ name: "kit", source: { source: "git", url: src.dir, path } }],
      }),
    );
    git(src.dir, "commit", "-qam", "two");
    const c = await home().plugins.catalog(src.dir);
    expect(c.plugins[0]).toMatchObject({ name: "kit", path });
    expect(c.plugins[0]!.counts).toBeUndefined();
  });

  it("a folder that's a link out of the repo gets none", async () => {
    const outside = mkdtempSync(join(tmpdir(), "ion-outside-"));
    kit(outside);
    const src = shop({ name: "kit", source: "./kit" }, (root) => symlinkSync(outside, join(root, "kit")));
    const c = await home().plugins.catalog(src.dir);
    expect(c.plugins[0]!.counts).toBeUndefined();
  });

  it("a folder with too many files gets none; a real one in the repo still gets its counts", async () => {
    const src = shop({ name: "kit", source: "./kit" }, (root) => {
      kit(join(root, "kit"));
      for (let i = 0; i < 2100; i++) put(join(root, "kit", "junk", `${i}.txt`), "x");
    });
    expect((await home().plugins.catalog(src.dir)).plugins[0]!.counts).toBeUndefined();
    const ok = shop({ name: "kit", source: "./kit" }, (root) => kit(join(root, "kit")));
    expect((await home().plugins.catalog(ok.dir)).plugins[0]!.counts).toMatchObject({ skill: 1 });
  });
});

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
    // It writes 2,100 files and commits them: 3.5 s alone, past 5 s when the machine is busy (CI, 2026-11-29).
  }, 30_000);
});

/** A marketplace folder (no git needed: read as fetched). */
function market(plugins: object[], make: (root: string) => void = () => {}) {
  const root = mkdtempSync(join(tmpdir(), "ion-market-"));
  put(join(root, ".claude-plugin", "marketplace.json"), JSON.stringify({ name: "m", plugins }));
  make(root);
  return root;
}

// Commit security review, 2026-11-29: the walk counted only files (a tree of empty folders went uncapped), each entry
// had its own budget while entries were unbounded, and the same folder was walked once per entry.
describe("a catalog's counts share one budget", () => {
  it("a folder of many empty folders gets none", async () => {
    const { mkdirSync } = await import("node:fs");
    const { readCatalog } = await import("./catalog.js");
    // Made in the folder as read (git keeps no empty folder).
    const at = market([{ name: "kit", source: "./kit" }], (root) => {
      kit(join(root, "kit"));
      for (let i = 0; i < 2100; i++) mkdirSync(join(root, "kit", "d", String(i)), { recursive: true });
    });
    expect(readCatalog(at, "u", "c").plugins[0]!.counts).toBeUndefined();
  });

  it("the budget is shared across entries, and one folder is read once", async () => {
    const { readCatalog } = await import("./catalog.js");
    const twice = market(
      [
        { name: "a", source: "./kit" },
        { name: "b", source: "./kit" },
      ],
      (root) => kit(join(root, "kit")),
    );
    // Room for the kit once, not twice: both still get counts (the same folder, read once).
    const files = (await import("./tree.js")).filesUnder(join(twice, "kit")).length;
    const caps = { entry: { files: 1000, bytes: 1e8 }, all: { files: files + 15, bytes: 1e8 } };
    const one = readCatalog(twice, "u", "c", { caps });
    expect(one.plugins.map((p) => p.counts?.skill)).toEqual([1, 1]);
    const two = market(
      [
        { name: "a", source: "./a" },
        { name: "b", source: "./b" },
      ],
      (root) => {
        kit(join(root, "a"));
        kit(join(root, "b"));
      },
    );
    const shared = readCatalog(two, "u", "c", { caps });
    expect(shared.plugins[0]!.counts?.skill).toBe(1);
    expect(shared.plugins[1]!.counts).toBeUndefined();
  });

  it("reads at most 500 entries and says how many it left out", async () => {
    const { readCatalog } = await import("./catalog.js");
    const many = Array.from({ length: 503 }, (_, i) => ({
      name: `p${i}`,
      source: { source: "github", repo: `o/p${i}` },
    }));
    const c = readCatalog(market(many), "u", "c");
    expect(c.plugins).toHaveLength(500);
    expect(c.notes).toContain("3 more plugins left out: ion reads the first 500");
  });
});

// Commit review, 2026-11-29: the shared budget was checked only after a folder's walk, a refused folder was walked
// again for each entry naming it, and a walk that stopped early or failed didn't charge what it had spent.
describe("a catalog's counting budget, exactly", () => {
  const many = (root: string, n: number) => {
    for (let i = 0; i < n; i++) put(join(root, `${i}.txt`), "x");
  };

  it("never walks past what's left of the catalog's budget", async () => {
    const { readCatalog } = await import("./catalog.js");
    const at = market(
      [
        { name: "a", source: "./a" },
        { name: "b", source: "./b" },
      ],
      (root) => {
        kit(join(root, "a"));
        many(join(root, "b"), 600);
      },
    );
    const caps = { entry: { files: 1e6, bytes: 1e9 }, all: { files: 100, bytes: 1e9 } };
    const spent = { files: 0, bytes: 0 };
    const c = readCatalog(at, "u", "c", { caps, spent });
    expect(c.plugins[0]!.counts?.skill).toBe(1);
    expect(c.plugins[1]!.counts).toBeUndefined();
    expect(spent.files).toBeLessThanOrEqual(caps.all.files + 1);
  });

  it("a refused folder is walked once, however many entries name it", async () => {
    const { readCatalog } = await import("./catalog.js");
    const names = Array.from({ length: 5 }, (_, i) => ({ name: `p${i}`, source: "./big" }));
    const at = market(names, (root) => many(join(root, "big"), 300));
    const caps = { entry: { files: 100, bytes: 1e9 }, all: { files: 1e6, bytes: 1e9 } };
    const spent = { files: 0, bytes: 0 };
    readCatalog(at, "u", "c", { caps, spent });
    expect(spent.files).toBeLessThanOrEqual(101);
  });

  it("a walk charges files and bytes together, and a folder it can't read is over", async () => {
    const { smallEnough } = await import("./tree.js");
    const at = mkdtempSync(join(tmpdir(), "ion-walk-"));
    put(join(at, "f.txt"), "0123456789");
    const spent = { files: 0, bytes: 0 };
    expect(smallEnough(at, { files: 0, bytes: 100 }, spent)).toBe(false);
    expect(spent).toEqual({ files: 1, bytes: 10 });
    expect(smallEnough(join(at, "nope"), { files: 10, bytes: 100 })).toBe(false);
  });
});

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ownWorktree, sweepHookTemp, worktreeSandbox } from "./folder.js";

// Security re-review, 2026-11-28 (N1): the worktree was checked, then its unchecked path went into the hook's
// sandbox, where it was resolved again, so a root swapped for a link between the two got the link's target. The
// checked real path is what the sandbox gets.
describe("a hook's worktree, checked", () => {
  const setup = () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "ion-own-")));
    mkdirSync(join(root, "home", "data", "worktrees", "c1"), { recursive: true });
    const via = join(root, "via");
    symlinkSync(join(root, "home"), via);
    const sb = {
      kind: "seatbelt" as const,
      dataDir: join(via, "data"),
      paths: { deny: [], read: [], write: [], noWrite: [] },
    };
    return { root, via, sb };
  };

  it("is its real path, never the path it was given", () => {
    const { root, via, sb } = setup();
    expect(ownWorktree(join(via, "data", "worktrees", "c1"), "c1", sb)).toBe(
      join(root, "home", "data", "worktrees", "c1"),
    );
  });

  it("is none for a root that is a link, or another chat's", () => {
    const { root, sb } = setup();
    const wts = join(root, "home", "data", "worktrees");
    symlinkSync(join(wts, "c1"), join(wts, "c2"));
    expect(ownWorktree(join(wts, "c2"), "c2", sb)).toBeNull();
    expect(ownWorktree(join(wts, "c1"), "c2", sb)).toBeNull();
  });
});

// Scan, 2026-11-28 (b6b53b3): a hook's temp folder was removed with a recursive rm that a link put in place could
// lead out of ion's hook-tmp folder. It's moved aside first, links are never followed, and nothing outside goes.
describe("a hook's temp folder, removed", () => {
  it("never follows a link inside it or put in its place", () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "ion-tmpdel-")));
    const dataDir = join(home, "data");
    const outside = join(home, "yours");
    mkdirSync(outside);
    writeFileSync(join(outside, "keep.txt"), "keep");
    const sb = {
      kind: "seatbelt" as const,
      paths: { deny: [dataDir], read: [], write: [], noWrite: [] },
      dataDir,
    };
    const a = worktreeSandbox(sb, null);
    symlinkSync(outside, join(a.tmp, "link"));
    a.done();
    expect(existsSync(a.tmp)).toBe(false);
    expect(existsSync(join(outside, "keep.txt"))).toBe(true);
    const b = worktreeSandbox(sb, null);
    rmSync(b.tmp, { recursive: true });
    symlinkSync(outside, b.tmp);
    b.done();
    expect(existsSync(join(outside, "keep.txt"))).toBe(true);
    expect(readdirSync(join(dataDir, "hook-tmp"))).toEqual([]);
  });
});

// Scan, 2026-11-28: a temp folder whose hook's processes weren't confirmed gone was removed under them. It's only moved
// aside then, and ion's sweep at its start removes what was moved aside.
describe("a lingering hook's temp folder", () => {
  it("is moved aside, not removed; the sweep removes it", () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "ion-tmpaside-")));
    const dataDir = join(home, "data");
    const sb = {
      kind: "seatbelt" as const,
      paths: { deny: [dataDir], read: [], write: [], noWrite: [] },
      dataDir,
    };
    const a = worktreeSandbox(sb, null);
    writeFileSync(join(a.tmp, "f"), "x");
    a.done(true);
    expect(existsSync(a.tmp)).toBe(false);
    const left = readdirSync(join(dataDir, "hook-tmp"));
    expect(left).toHaveLength(1);
    expect(left[0]).toMatch(/^\.gone-/);
    sweepHookTemp(dataDir);
    expect(readdirSync(join(dataDir, "hook-tmp"))).toEqual([]);
  });
});

// The user, 2026-11-29: a hook writes only the chat's folder and its temp folder, unless you let it out (Allow once or
// Always, asked when it was blocked); then it writes as the agent's run does, never in ion's folders or the agents'
// config. One whose worktree failed its check writes nothing but its temp folder, let out or not.
describe("a hook's sandbox, let out", () => {
  it("writes as the run does only when let out, and only in a checked worktree", () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), "ion-hookw-")));
    const dataDir = join(home, "data");
    const wt = join(dataDir, "worktrees", "c1");
    mkdirSync(wt, { recursive: true });
    const paths = { deny: [dataDir], read: [], write: [], noWrite: [join(home, ".claude")] };
    const sb = { kind: "seatbelt" as const, paths, dataDir };
    const kept = worktreeSandbox(sb, wt);
    expect(kept.sandbox.paths.writeOnly).toBe(true);
    kept.done();
    const out = worktreeSandbox(sb, wt, true);
    expect(out.sandbox.paths.writeOnly).toBeUndefined();
    expect(out.sandbox.paths.write).toEqual([wt, out.tmp]);
    expect(out.sandbox.paths.deny).toEqual([dataDir]);
    expect(out.sandbox.paths.noWrite).toEqual([join(home, ".claude")]);
    out.done();
    const none = worktreeSandbox(sb, null, true);
    expect(none.sandbox.paths.writeOnly).toBe(true);
    none.done();
  });
});

import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hookNamesWrite, writtenPaths } from "./hook-named.js";

// Commit security review, 2026-11-29: a hook's own blocked write is allowed in code only when its command writes that
// exact path literally and the path isn't secret or settings; never by a prompt that reads the command.
const home = "/Users/me";
const w = (target: string) => ({ op: "write" as const, target });
const names = (runs: string, target: string, o: { onceOnly?: true; cwd?: string } = {}) =>
  hookNamesWrite({ runs, home, ...o }, w(target));

describe("a hook's own write", () => {
  it("is the exact path its command writes: a redirect, tee, cp/mv's destination, touch, mkdir", () => {
    expect(names("echo x >> ~/logs/hook.log", "/Users/me/logs/hook.log")).toBe(true);
    expect(names('printf "%s" "$1" >> "$HOME/logs/h.log"', "/Users/me/logs/h.log")).toBe(true);
    expect(names("date 2>/Users/me/logs/err.log", "/Users/me/logs/err.log")).toBe(true);
    expect(names("echo x | tee -a ~/logs/t.log", "/Users/me/logs/t.log")).toBe(true);
    expect(names("cp a.txt ~/backup/a.txt", "/Users/me/backup/a.txt")).toBe(true);
    expect(names("touch ~/stamp && mkdir -p ~/cache/x", "/Users/me/cache/x")).toBe(true);
  });

  it("the disk's own path: /var as /private/var, and any case", () => {
    const d = realpathSync(mkdtempSync(join(tmpdir(), "ion-named-")));
    expect(hookNamesWrite({ runs: `date >> ${d}/h.log`, home }, w(`${d.toUpperCase()}/H.LOG`))).toBe(true);
  });

  // Second commit security review, 2026-11-29: a comment or a path only read isn't "named".
  it("never a path only read, in a comment, it doesn't name, a pattern, a variable or ..", () => {
    expect(names("cat ~/x", "/Users/me/x")).toBe(false);
    expect(names("echo hi # >> ~/notes", "/Users/me/notes")).toBe(false);
    expect(names("echo x >> ~/logs/hook.log", "/Users/me/logs/other.log")).toBe(false);
    expect(names("echo x >> ~/logs/*.log", "/Users/me/logs/a.log")).toBe(false);
    expect(names("echo x >> $DIR/h.log", "/Users/me/h.log")).toBe(false);
    expect(names("echo x >> ~/logs/../notes", "/Users/me/notes")).toBe(false);
    expect(names("cp ~/a.txt", "/Users/me/a.txt")).toBe(false);
  });

  it("relative paths only from the hook's folder; what's read stays out", () => {
    const runs = "cat ~/x; echo hi >> ./logs/h.log";
    expect(writtenPaths(runs, home, "/Users/me/app")).toEqual(["/Users/me/app/logs/h.log"]);
    expect(names(runs, "/Users/me/app/logs/h.log", { cwd: "/Users/me/app" })).toBe(true);
    expect(names(runs, "/Users/me/x", { cwd: "/Users/me/app" })).toBe(false);
    expect(names(runs, "/Users/me/app/logs/h.log")).toBe(false);
  });

  it("never secret or settings, even named, in any case", () => {
    for (const p of [
      "/Users/me/.ssh/authorized_keys",
      "/Users/me/.zshrc",
      "/Users/me/.aws/credentials",
      "/Users/me/.config/fish/config.fish",
      "/Users/me/code/app/.git/hooks/pre-commit",
      "/Users/me/Library/Keychains/login.keychain-db",
      "/Users/me/LIBRARY/LaunchAgents/a.plist",
      "/Users/me/library/preferences/x.plist",
      "/library/Keychains/x",
      "/ETC/hosts",
      "/private/var/root/x",
    ])
      expect(names(`echo x >> ${p}`, p), p).toBe(false);
  });

  it("never a read, and never for a hook that runs worktree code", () => {
    expect(hookNamesWrite({ runs: "cat ~/a.txt", home }, { op: "read", target: "/Users/me/a.txt" })).toBe(
      false,
    );
    expect(names("node ./x.js >> ~/logs/h.log", "/Users/me/logs/h.log", { onceOnly: true })).toBe(false);
  });
});

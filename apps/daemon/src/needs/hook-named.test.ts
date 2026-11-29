import { describe, expect, it } from "vitest";
import { hookNamesWrite, namedPaths } from "./hook-named.js";

// Commit security review, 2026-11-29: a hook's own blocked write is allowed in code only when its command names that
// exact path literally and the path isn't secret or settings; never by a prompt that reads the command.
const home = "/Users/me";
const w = (target: string) => ({ op: "write" as const, target });
const names = (runs: string, target: string, onceOnly?: true) =>
  hookNamesWrite({ runs, home, ...(onceOnly ? { onceOnly } : {}) }, w(target));

describe("a hook's own write", () => {
  it("is the exact path its command names: absolute, ~/ or $HOME/ (and /var as /private/var)", () => {
    expect(names("echo x >> ~/logs/hook.log", "/Users/me/logs/hook.log")).toBe(true);
    expect(names('printf "%s" "$1" >> "$HOME/logs/h.log"', "/Users/me/logs/h.log")).toBe(true);
    expect(names("date >>/var/folders/x/h.log", "/private/var/folders/x/h.log")).toBe(true);
  });

  it("never a path it doesn't name, a relative one, a pattern, a variable or ..", () => {
    expect(names("echo x >> ~/logs/hook.log", "/Users/me/logs/other.log")).toBe(false);
    expect(names("echo x >> logs/hook.log", "/Users/me/logs/hook.log")).toBe(false);
    expect(names("echo x >> ~/logs/*.log", "/Users/me/logs/a.log")).toBe(false);
    expect(names("echo x >> $DIR/h.log", "/Users/me/h.log")).toBe(false);
    expect(names("echo x >> ~/logs/../.zshrc", "/Users/me/.zshrc")).toBe(false);
    expect(namedPaths("echo x >> ~/a/../b", home)).toEqual([]);
  });

  it("never secret or settings, even named", () => {
    for (const p of [
      "/Users/me/.ssh/authorized_keys",
      "/Users/me/.zshrc",
      "/Users/me/.aws/credentials",
      "/Users/me/.config/fish/config.fish",
      "/Users/me/code/app/.git/hooks/pre-commit",
      "/Users/me/Library/Keychains/login.keychain-db",
      "/Users/me/Library/LaunchAgents/a.plist",
      "/etc/hosts",
    ])
      expect(names(`echo x >> ${p}`, p), p).toBe(false);
  });

  it("never a read, and never for a hook that runs worktree code", () => {
    expect(hookNamesWrite({ runs: "cat ~/a.txt", home }, { op: "read", target: "/Users/me/a.txt" })).toBe(
      false,
    );
    expect(names("node ./x.js >> ~/logs/h.log", "/Users/me/logs/h.log", true)).toBe(false);
  });
});

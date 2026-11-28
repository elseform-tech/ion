import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GROK_BUILD } from "./harnesses.js";

// Plan 22 Task 3 (2026-11-28, measured on Grok 1.0.92 with `grok -p`): a judge call cost ~16k tokens, almost all of
// it Grok's own context: your ~/.grok skills, plugins and the skills and plugins it reads from Claude Code (138
// skills, 25 plugins here), none of which the judge can use. In a home of its own, with only its sign-in file from
// yours, the same call took ~4k tokens and 3–4 s instead of ~18k and ~12 s.
describe("Grok's judge in a home of its own", () => {
  it("starts in a home with nothing of yours but the sign-in file", () => {
    const dir = mkdtempSync(join(tmpdir(), "ion-bare-grok-"));
    const env = GROK_BUILD.bare?.env?.(dir) ?? {};
    const home = join(dir, "home");
    expect(env.GROK_HOME).toBe(home);
    // Claude Code's and others' folders are looked for under HOME: none there.
    expect(env.HOME).toBe(home);
    expect(env.GROK_AUTH_PATH).toBe(
      join(process.env.GROK_HOME ?? join(process.env.HOME!, ".grok"), "auth.json"),
    );
    for (const k of ["CLAUDE", "CURSOR", "CODEX"])
      for (const t of ["SKILLS", "RULES", "AGENTS", "MCPS", "HOOKS"])
        expect(env[`GROK_${k}_${t}_ENABLED`], `${k} ${t}`).toBe("false");
    expect(env.GROK_SUBAGENTS).toBe("0");
    expect(env.GROK_OFFICIAL_MARKETPLACE_AUTO_REGISTER).toBe("false");
    // Its bundled skills are left out by its own config there.
    const config = readFileSync(join(home, "config.toml"), "utf8");
    expect(config).toContain(`ignore = [${JSON.stringify(join(home, "bundled"))}]`);
    expect(config).toMatch(/\[subagents\]\nenabled = false/);
    expect(statSync(join(home, "config.toml")).mode & 0o777).toBe(0o600);
    // Its home is writable in its sandbox (sessions, logs); its config there isn't.
    expect(GROK_BUILD.bare?.paths?.(dir)).toEqual({ write: [home], noWrite: [join(home, "config.toml")] });
  });

  it("keeps a sign-in file you named yourself", () => {
    const dir = mkdtempSync(join(tmpdir(), "ion-bare-grok-"));
    const before = process.env.GROK_AUTH_PATH;
    process.env.GROK_AUTH_PATH = "/somewhere/auth.json";
    try {
      expect(GROK_BUILD.bare?.env?.(dir).GROK_AUTH_PATH).toBe("/somewhere/auth.json");
    } finally {
      if (before === undefined) delete process.env.GROK_AUTH_PATH;
      else process.env.GROK_AUTH_PATH = before;
    }
  });

  it("writes its config fresh, never through a link left in its place", () => {
    const dir = mkdtempSync(join(tmpdir(), "ion-bare-grok-"));
    GROK_BUILD.bare?.env?.(dir);
    const target = join(dir, "elsewhere.toml");
    writeFileSync(target, "keep");
    const file = join(dir, "home", "config.toml");
    // A link where the config goes.
    rmSync(file);
    symlinkSync(target, file);
    GROK_BUILD.bare?.env?.(dir);
    expect(readFileSync(target, "utf8")).toBe("keep");
    expect(readFileSync(file, "utf8")).toContain("[skills]");
  });
});

// Plan 22 Task 4 (the user, 2026-11-28, "Start lean"): ion's own turns on Grok start like the judge, in a home of their
// own with only your sign-in file and ion's gate, made for one turn; the turn may write only its sessions and logs.
describe("Grok's ion turns in a home of their own", () => {
  it("start with nothing of yours but the sign-in file, and ion's gate", () => {
    const dir = mkdtempSync(join(tmpdir(), "ion-lean-grok-"));
    if (!GROK_BUILD.lean) throw new Error("Grok has no lean start");
    const lean = GROK_BUILD.lean(dir, { url: "http://127.0.0.1:1/gate/k" });
    const home = join(dir, "home");
    expect(lean.env.GROK_HOME).toBe(home);
    expect(lean.env.HOME).toBe(home);
    expect(lean.env.GROK_AUTH_PATH).toBe(
      join(process.env.GROK_HOME ?? join(process.env.HOME!, ".grok"), "auth.json"),
    );
    for (const k of ["CLAUDE", "CURSOR", "CODEX"])
      for (const t of ["SKILLS", "RULES", "AGENTS", "MCPS", "HOOKS"])
        expect(lean.env[`GROK_${k}_${t}_ENABLED`], `${k} ${t}`).toBe("false");
    // Hardened like the judge's (security scan, 2026-11-28): no bundled skills, no subagents.
    expect(lean.env.GROK_SUBAGENTS).toBe("0");
    expect(readFileSync(join(home, "config.toml"), "utf8")).toMatch(/\[subagents\]\nenabled = false/);
    // ion's gate, in the home Grok reads.
    const hook = JSON.parse(readFileSync(join(home, "hooks", "ion-gate.json"), "utf8"));
    expect(JSON.stringify(hook)).toContain("PreToolUse");
    // Allowlist (security scan, 2026-11-28): the turn may write only what Grok must; nothing it loads.
    const write = lean.paths.write ?? [];
    for (const f of ["sessions", "logs", "models_cache.json"]) expect(write).toContain(join(home, f));
    for (const f of [
      "config.toml",
      "hooks",
      "skills",
      "agents",
      "plugins",
      "AGENTS.md",
      ".gitconfig",
      ".bashrc",
    ])
      expect(
        write.some((w) => join(home, f).startsWith(w)),
        f,
      ).toBe(false);
    expect(lean.paths.noWrite).toBeUndefined();
    expect(lean.paths.read).toEqual([home]);
  });

  it("refuses a folder that isn't new: a home is made for one turn, never reused", () => {
    const dir = mkdtempSync(join(tmpdir(), "ion-lean-grok-"));
    GROK_BUILD.lean?.(dir);
    expect(() => GROK_BUILD.lean?.(dir)).toThrow();
  });
});

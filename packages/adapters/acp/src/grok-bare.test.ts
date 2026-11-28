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

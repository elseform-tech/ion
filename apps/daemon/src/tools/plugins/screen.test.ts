import { createHash } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createPlugins } from "./index.js";
import { git, home, kit, part, put, repo } from "./test/repos.js";

// Plan 24 Task 6: what Settings → Tools → Plugins needs of the daemon (made-up local repos, no network, no model):
// each part's facts, the fail-closed switch, review of a changed part, updates part by part, catalogs you add.

const DAY = 86_400_000;

/** The kit with descriptions on its skill and command, and a key on a server. */
function described(root: string) {
  kit(root);
  put(
    join(root, "skills", "rules", "SKILL.md"),
    "---\nname: rules\ndescription: Write rules for risky commands\n---\nBody.",
  );
  put(join(root, "commands", "kit.md"), "---\ndescription: Run the kit\n---\nDo it.");
  put(
    join(root, ".mcp.json"),
    JSON.stringify({
      docs: {
        type: "http",
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: "Bearer ${DOCS_KEY}" },
      },
    }),
  );
}

describe("a part's row", () => {
  it("says where it runs, what it uses, its size per agent, a hook's event and a server's keys", async () => {
    const { plugins } = home();
    const p = await plugins.add(repo(".", described).dir);
    expect(part(p, "hook:PreToolUse")).toMatchObject({
      event: "PreToolUse",
      runsIn: "ion",
      uses: ["python"],
    });
    expect(part(p, "mcp:docs")).toMatchObject({
      line: "mcp.example.com",
      keys: ["DOCS_KEY"],
      uses: ["network"],
    });
    const skill = part(p, "skill:rules");
    expect(Object.keys(skill.tokens!)).toEqual(["claude-code", "codex", "grok-build", "opencode"]);
    expect(skill.tokens!.codex).toBeGreaterThan(5);
    // A command loads only in the agents that read it.
    expect(Object.keys(part(p, "command:kit").tokens!)).toEqual(["claude-code", "grok-build"]);
    // Nothing is turned off for its size.
    expect(p.parts.every((x) => !x.on)).toBe(true);
  });

  // Plan 24 Task 7 live check, 2026-11-29: superpowers' and hookify's skills wrap their descriptions over several lines
  // (YAML folds them); only the first line was counted, so "brainstorming" showed 20 tokens for a 60-word description.
  it("counts a skill's whole description, over several lines or as a block", async () => {
    const { plugins } = home();
    const words = "word ".repeat(60).trim();
    const src = repo(".", (root) => {
      put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "long" }));
      const folded = `---\nname: folded\ndescription: Use this\n  ${words}\n  ${words}\n---\nBody.`;
      const block = `---\nname: block\ndescription: >\n  ${words}\n  ${words}\nlicense: MIT\n---\nBody.`;
      put(join(root, "skills", "folded", "SKILL.md"), folded);
      put(join(root, "skills", "block", "SKILL.md"), block);
    });
    const p = await plugins.add(src.dir);
    expect(part(p, "skill:folded").tokens!.codex).toBeGreaterThan(100);
    expect(part(p, "skill:block").tokens!.codex).toBeGreaterThan(100);
    expect(part(p, "skill:block").tokens!.codex).toBeLessThan(200);
  });

  // Plan 24 Task 7 live check, 2026-11-29: security-guidance has three Bash hooks told apart only by their `if`
  // (git commit, git push, gt); their rows all read "After a tool runs · Bash".
  it("a hook's `if` shows in place of its matcher", async () => {
    const { plugins } = home();
    const src = repo(".", (root) => {
      put(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "sg" }));
      const hook = (when: string) => ({ type: "command", command: "true", if: when, asyncRewake: true });
      const hooks = [{ matcher: "Bash", hooks: [hook("Bash(git*commit*)"), hook("Bash(git*push*)")] }];
      put(join(root, "hooks", "hooks.json"), JSON.stringify({ hooks: { PostToolUse: hooks } }));
    });
    const p = await plugins.add(src.dir);
    expect(part(p, "hook:PostToolUse").matcher).toBe("Bash(git*commit*)");
    expect(part(p, "hook:PostToolUse-2").matcher).toBe("Bash(git*push*)");
  });

  it("a hook's refuse-if-it-fails setting shows on its part, and only a hook takes it", async () => {
    const { plugins } = home();
    await plugins.add(repo().dir);
    const p = await plugins.setFailClosed("kit", "hook:PreToolUse", true);
    expect(part(p, "hook:PreToolUse").failClosed).toBe(true);
    await expect(plugins.setFailClosed("kit", "skill:rules", true)).rejects.toThrow(/isn't a hook/);
  });

  it("Not used lately: on, installed over 30 days ago, unused for 30 days; never turned off", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "ion-plugins-")), "plugins");
    const sign = async (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 32);
    const used: Record<string, string> = { rules: new Date(Date.now() - 40 * DAY).toISOString() };
    const plugins = createPlugins({
      dir,
      sign,
      place: () => ({ sandbox: "seatbelt", afterless: [] }),
      lastUsed: (n) => used[n] ?? null,
    });
    await plugins.add(repo().dir, undefined, { local: true });
    await plugins.setPart("kit", "skill:rules", true);
    await plugins.setPart("kit", "agent:analyzer", true);
    // Installed today: not yet.
    expect(part((await plugins.list())[0]!, "skill:rules").stale).toBeUndefined();
    const file = join(dir, "plugins.json");
    const { readFileSync } = await import("node:fs");
    const kept = JSON.parse(readFileSync(file, "utf8")) as { plugins: { at: string }[] };
    kept.plugins[0]!.at = new Date(Date.now() - 60 * DAY).toISOString();
    writeFileSync(file, JSON.stringify(kept));
    const p = (await plugins.list())[0]!;
    expect(part(p, "skill:rules")).toMatchObject({ stale: true, on: true });
    expect(part(p, "agent:analyzer")).toMatchObject({ stale: true, on: true });
    used.analyzer = new Date().toISOString();
    expect(part((await plugins.list())[0]!, "agent:analyzer").stale).toBeUndefined();
  });
});

describe("Changed: review", () => {
  it("shows the part's changed files against the commit installed and what it newly uses", async () => {
    const { plugins, dir } = home();
    await plugins.add(repo().dir);
    await plugins.setPart("kit", "skill:rules", true);
    put(join(dir, "kit", "source", "skills", "rules", "fetch.py"), "import urllib\n");
    put(join(dir, "kit", "copy", "skills", "rules", "fetch.py"), "import urllib\n");
    const listed = part((await plugins.list())[0]!, "skill:rules");
    expect(listed).toMatchObject({ on: false, changed: true });
    const r = await plugins.review("kit", "skill:rules");
    expect(r.files).toEqual([{ path: "skills/rules/fetch.py", diff: "+import urllib\n+" }]);
    expect(r.newUses).toEqual(["python"]);
    expect(r.hash).toBe(listed.hash);
    // "Turn on as it is now": the hash shown.
    const on = await plugins.setPart("kit", "skill:rules", true, { hash: r.hash });
    expect(part(on, "skill:rules").on).toBe(true);
  });
});

describe("updates", () => {
  it("a newer commit says what changes per part; Update keeps unchanged parts on, changed and new start off", async () => {
    const src = repo();
    const { plugins } = home();
    await plugins.add(src.dir);
    await plugins.setPart("kit", "skill:rules", true);
    await plugins.setPart("kit", "agent:analyzer", true);
    expect((await plugins.checkUpdates())[0]!.update).toBeUndefined();
    put(join(src.dir, "agents", "analyzer.md"), "---\nname: analyzer\n---\nLook harder.");
    put(join(src.dir, "skills", "fresh", "SKILL.md"), "---\nname: fresh\n---\nNew.");
    git(src.dir, "rm", "-q", "commands/kit.md");
    git(src.dir, "add", "-A");
    git(src.dir, "commit", "-qm", "two");
    const sha = git(src.dir, "rev-parse", "HEAD");
    const found = (await plugins.checkUpdates())[0]!;
    expect(found.update?.commit).toBe(sha);
    const change = (id: string) => found.update!.parts.find((x) => x.id === id)?.change;
    expect(change("agent:analyzer")).toBe("changed");
    expect(change("skill:fresh")).toBe("new");
    expect(change("command:kit")).toBe("removed");
    expect(change("skill:rules")).toBeUndefined();
    // Nothing moved until you update.
    expect(found.commit).not.toBe(sha);
    const p = await plugins.update("kit");
    expect(p.commit).toBe(sha);
    expect(p.update).toBeUndefined();
    // Tour, 2026-11-29: a folder you added stays local (not pinned) after an update.
    expect(p.local).toBe(true);
    expect(part(p, "skill:rules").on).toBe(true);
    expect(part(p, "agent:analyzer").on).toBe(false);
    expect(part(p, "skill:fresh").on).toBe(false);
    expect(p.parts.some((x) => x.id === "command:kit")).toBe(false);
  });
});

describe("catalogs you add", () => {
  it("are kept with their categories and counts, and removed by URL", async () => {
    const src = repo(".", (root) => {
      put(
        join(root, ".claude-plugin", "marketplace.json"),
        JSON.stringify({
          name: "shelf",
          plugins: [{ name: "kit", source: "./kit", category: "Security", keywords: ["Hooks"] }],
        }),
      );
      kit(join(root, "kit"));
    });
    const { bare } = home();
    const c = await bare.catalogs.add(src.dir, { local: true });
    expect(c.plugins[0]).toMatchObject({ name: "kit", category: "security", keywords: ["hooks"] });
    expect(c.plugins[0]!.counts).toMatchObject({ skill: 1, hook: 3, mcp: 2, command: 1, agent: 1 });
    expect(bare.catalogs.list().map((x) => x.name)).toEqual(["shelf"]);
    bare.catalogs.remove(src.dir);
    expect(bare.catalogs.list()).toEqual([]);
  });
});

describe("a review's diff", () => {
  // Tour, 2026-11-29: a changed line showed its new text above the old; a line gone comes first.
  it("shows the old line before its replacement", async () => {
    const { lineDiff } = await import("./diff.js");
    expect(lineDiff("a\nold\nb", "a\nnew\nb")).toBe(" a\n-old\n+new\n b");
  });
});

// QA, Dec 16: approving an old snapshot after a pause could restore access.
it.each(["update", "run"])(
  "respects revocation during pending %s verification",
  async (op) => {
    let pause = false;
    let signal!: () => void, release!: () => void;
    const ready = new Promise<void>((resolve) => {
      signal = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    const plugins = createPlugins({
      dir: mkdtempSync(join(tmpdir(), "ion-revoke-")),
      sign: async (text) => {
        if (pause) {
          signal();
          await resume;
        }
        return createHash("sha256").update(text).digest("hex").slice(0, 32);
      },
    });
    const src = repo();
    await plugins.add(src.dir, undefined, { local: true });
    await plugins.setPart("kit", "skill:rules", true);
    put(join(src.dir, "skills/fresh/SKILL.md"), "---\nname: fresh\n---\nNew.");
    git(src.dir, "add", "-A");
    git(src.dir, "commit", "-qm", "next");
    await plugins.checkUpdates();
    // A concurrent change must never remove an unrelated fail-closed hook.
    const guard = await plugins.draft({ name: "guard", category: "Other", hook: "exit 2" });
    const hook = guard.parts[0]!;
    await plugins.setPart("guard", hook.id, true, { hash: hook.hash });
    await plugins.setFailClosed("guard", hook.id, true);
    pause = true;
    const pending = op === "run" ? plugins.forRun("codex", false) : plugins.update("kit");
    await ready;
    plugins.setEnabled("kit", false);
    release();
    if (op === "run")
      await expect(pending).resolves.toMatchObject({ skills: [], hooks: [{ failClosed: true }] });
    else await expect(pending).rejects.toThrow(/changed/i);
    expect(plugins.preview()[0]?.disabled).toBe(true);
  },
  30000,
);

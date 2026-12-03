import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const checker = fileURLToPath(new URL("./check-walkthrough.py", import.meta.url));
const screen = "apps/desktop/src/ions/ThreadLine.tsx";
const lab = "docs/design/ion-design-lab.html";
const folder = "docs/design/evidence/worker-preview";
const note = `${folder}/walkthrough.md`;
const screenshot = `${folder}/preview.jpg`;
const entry = (link = "preview.jpg", design = "") =>
  `# Worker preview\n\n## Verification\n\nNative build. Opened both sizes with the simulated worker.\n\n## Evidence\n\n[Preview after the worker replied](${link})\n${design}`;

function fixture(t, changes, existing = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "walkthrough-check-"));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=Tour Test", "-c", "user.email=tour@example.com", ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const write = (files) => {
    for (const [path, content] of Object.entries(files)) {
      const file = join(cwd, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, content);
    }
    git("add", ".");
    git("commit", "-qm", "Tour fixture");
  };
  git("init", "-q");
  write({ [screen]: "old screen", [lab]: "old lab", ...existing });
  const base = git("rev-parse", "HEAD");
  write(changes);
  const result = spawnSync("python3", [checker, base, git("rev-parse", "HEAD")], {
    cwd,
    encoding: "utf8",
  });
  assert.ifError(result.error);
  return result;
}

test("ignores backend and test-only changes", (t) => {
  const result = fixture(t, {
    "apps/daemon/src/ions/turn.ts": "backend",
    "apps/desktop/src/ions/ThreadLine.test.tsx": "test fixture",
  });
  assert.equal(result.status, 0, result.stderr);
});

test("rejects a desktop change without a walkthrough entry", (t) => {
  const result = fixture(t, { [screen]: "new worker preview" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /walkthrough\.md/);
});

test("accepts a Design Lab update and fresh linked evidence", (t) => {
  const result = fixture(t, {
    [screen]: "new worker preview",
    [lab]: "updated worker preview",
    [note]: entry(),
    [screenshot]: "new screenshot",
  });
  assert.equal(result.status, 0, result.stderr);
});

test("accepts an explanation when the Design Lab still matches", (t) => {
  const result = fixture(t, {
    [screen]: "worker preview scroll behavior",
    [note]: entry("preview.jpg", "\n## Design Lab\n\nThe mockup already shows the intended layout."),
    [screenshot]: "new screenshot",
  });
  assert.equal(result.status, 0, result.stderr);
});

test("rejects missing Design Lab coverage", (t) => {
  const result = fixture(t, { [screen]: "new layout", [note]: entry(), [screenshot]: "new screenshot" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Design Lab/);
});

test("rejects a walkthrough that links to unchanged evidence", (t) => {
  const result = fixture(
    t,
    { [screen]: "new worker preview", [lab]: "updated worker preview", [note]: entry() },
    { [screenshot]: "old screenshot" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /added or changed by this PR/i);
});

test("rejects a missing screenshot or a link outside the evidence directory", (t) => {
  const result = fixture(t, {
    [screen]: "new worker preview",
    [lab]: "updated worker preview",
    [note]: entry("missing.jpg") + "\n[Outside](../../../../not-tour.jpg)\n",
    "not-tour.jpg": "unrelated screenshot",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing\.jpg/);
  assert.match(result.stderr, /not-tour\.jpg/);
});

test("accepts command output for a CLI change", (t) => {
  const result = fixture(t, {
    "apps/cli/src/commands/status.ts": "new output",
    [note]: entry("status.txt", "\n## Design Lab\n\nThe CLI change leaves the lab examples current."),
    [`${folder}/status.txt`]: "ion status: ready",
  });
  assert.equal(result.status, 0, result.stderr);
});

test("requires visual evidence for desktop changes even when a log is present", (t) => {
  const result = fixture(t, {
    [screen]: "new worker preview",
    [lab]: "updated worker preview",
    [note]: entry("status.txt"),
    [`${folder}/status.txt`]: "tests passed",
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /screenshot or recording/i);
});

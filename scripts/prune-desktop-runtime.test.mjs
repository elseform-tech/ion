import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

const put = (root, path, manifest) => {
  const dir = join(root, path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
};

test("packaging keeps transitive production dependencies but drops build-only and provider executables", () => {
  const dir = mkdtempSync(join(tmpdir(), "ion-packaging-fixture-"));
  try {
    writeFileSync(join(dir, ".ion-runtime-stage"), "ion desktop runtime\n");
    put(dir, ".", { dependencies: { "@ion/core": "1" } });
    put(dir, "node_modules/@ion/core", {
      dependencies: { database: "1" },
      optionalDependencies: { "@anthropic-ai/claude-agent-sdk-darwin-arm64": "1" },
    });
    put(dir, "node_modules/database", {});
    put(dir, "node_modules/vitest", {});
    put(dir, "node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64", {});
    for (const file of ["main.js", "main.js.map", "main.d.ts", "tsconfig.tsbuildinfo", "LICENSE"])
      writeFileSync(join(dir, "node_modules/database", file), "test");
    const run = spawnSync(process.execPath, ["scripts/prune-desktop-runtime.mjs", dir], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(existsSync(join(dir, "node_modules/database/package.json")));
    for (const file of ["main.js.map", "main.d.ts", "tsconfig.tsbuildinfo"])
      assert.ok(!existsSync(join(dir, "node_modules/database", file)));
    for (const file of ["main.js", "LICENSE"])
      assert.ok(existsSync(join(dir, "node_modules/database", file)));
    assert.ok(!existsSync(join(dir, "node_modules/vitest")));
    assert.ok(!existsSync(join(dir, "node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64")));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

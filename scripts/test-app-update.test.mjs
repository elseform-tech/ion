import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";

const run = (...args) => spawnSync("bash", ["scripts/test-app-update.sh", ...args], { encoding: "utf8" });

test("the installer explains the isolated upgrade test without building anything", () => {
  const result = run("--help");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /0\.1\.0.*0\.1\.1/);
  assert.match(result.stdout, /automatically.*Restart/);
  assert.match(result.stdout, /Linux AppImage/);
  assert.match(result.stdout, /normal ion install/i);
});

test("unknown arguments do not start a build or change an installation", () => {
  const result = run("--replace-my-app");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown argument/);
});

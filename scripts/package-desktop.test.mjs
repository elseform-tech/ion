import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// The published macOS 0.2.1 update failed to unpack when tar included AppleDouble records.
test("the macOS updater archive contains only the app bundle", {
  skip: process.platform !== "darwin",
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "ion-macos-archive-test-"));
  try {
    const app = join(dir, "target/release/bundle/macos/ion.app");
    const runtime = join(dir, "runtime");
    const bin = join(dir, "bin");
    const out = join(dir, "out");
    for (const folder of [
      join(app, "Contents"),
      join(runtime, "cli/dist"),
      join(runtime, "daemon/dist"),
      bin,
    ]) {
      mkdirSync(folder, { recursive: true });
    }
    writeFileSync(join(app, "Contents/Info.plist"), "<plist/>");
    execFileSync("/usr/bin/xattr", ["-w", "com.ion.archive-test", "metadata", app]);
    writeFileSync(join(runtime, "node"), "", { mode: 0o755 });
    writeFileSync(join(runtime, "cli/dist/index.js"), "");
    writeFileSync(join(runtime, "daemon/dist/main.js"), "");
    // Tauri's build output is the fixture. The real packaging script creates the updater tarball.
    writeFileSync(join(bin, "pnpm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const env = {
      ...process.env,
      PATH: `${bin}:${process.env.PATH}`,
      ION_STAGED_RUNTIME: runtime,
      ION_DESKTOP_BUILD_TARGET: join(dir, "target"),
      ION_DESKTOP_APP_ONLY: "1",
      ION_UPDATER_PUBLIC_KEY: "fixture",
      TAURI_SIGNING_PRIVATE_KEY: "",
    };
    delete env.COPYFILE_DISABLE;
    execFileSync("bash", ["scripts/package-desktop.sh", "0.2.1", out, "--updates"], { env });
    const entries = execFileSync(
      "python3",
      [
        "-c",
        "import sys, tarfile; print(*tarfile.open(sys.argv[1]).getnames(), sep='\\n')",
        join(out, "ion.app.tar.gz"),
      ],
      { encoding: "utf8" },
    );
    assert.deepEqual(entries.trim().split("\n").sort(), [
      "ion.app",
      "ion.app/Contents",
      "ion.app/Contents/Info.plist",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

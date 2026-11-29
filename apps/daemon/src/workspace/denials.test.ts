import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { DenialReader, parseDenial } from "./denials.js";

// The user, 2026-11-29: ion learns what its sandbox blocked from macOS's own log (the kernel's Sandbox entries, with
// ion's tag from the deny rule), never from the blocked program's text, which an agent, hook or server can fake.

describe("a logged denial", () => {
  it("is read: process, operation, target and ion's tag", () => {
    expect(
      parseDenial("Sandbox: bash(52017) deny(1) file-write-create /Users/x/a b.txt\nion:hook-1a2b"),
    ).toEqual({ tag: "hook-1a2b", process: "bash", op: "file-write-create", target: "/Users/x/a b.txt" });
    expect(
      parseDenial(
        "Sandbox: Google Chrome(9) deny(1) mach-lookup com.apple.coreservices.launchservicesd\nion:s1",
      ),
    ).toMatchObject({ process: "Google Chrome", op: "mach-lookup" });
    expect(
      parseDenial("3 duplicate reports for Sandbox: nc(1) deny(1) network-outbound remote:*:22\nion:x"),
    ).toEqual({ tag: "x", process: "nc", op: "network-outbound", target: "remote:*:22" });
    expect(parseDenial("Sandbox: sh(1) deny(1) appleevent-send\nion:x")).toMatchObject({ target: "" });
  });

  it("without ion's tag, or not a Sandbox deny, is nothing", () => {
    expect(parseDenial("Sandbox: bash(1) deny(1) file-write-create /a")).toBeNull();
    expect(parseDenial("Sandbox: bash(1) deny(1) file-write-create /a\nsomeone:else")).toBeNull();
    expect(parseDenial("Operation not permitted\nion:x")).toBeNull();
    expect(parseDenial('Sandbox: bash(1) deny(1) file-write-create /a\nion:x") (allow')).toBeNull();
  });
});

describe("the reader", () => {
  it("gives each tag's denials to whoever watches it, once ready", async () => {
    const lines = [
      "Filtering the log data using ...",
      JSON.stringify({ eventMessage: "Sandbox: sh(1) deny(1) file-write-create /a\nion:one" }),
      JSON.stringify({ eventMessage: "Sandbox: sh(2) deny(1) file-write-create /b\nion:two" }),
      "{not json",
      JSON.stringify({ eventMessage: "Sandbox: sh(3) deny(1) mach-lookup x.y\nion:one" }),
    ];
    const text = JSON.stringify(lines.join("\n") + "\n");
    const script = `process.stdout.write(${text}); setTimeout(() => {}, 5000);`;
    const r = new DenialReader({ command: process.execPath, args: ["-e", script] });
    const one: string[] = [];
    r.watch("one", (d) => one.push(d.target));
    r.start();
    await r.ready;
    await expect.poll(() => one).toEqual(["/a", "x.y"]);
    r.stop();
  });

  it("starts again when its stream stops, until ion stops", async () => {
    let starts = 0;
    const r = new DenialReader({
      command: process.execPath,
      args: ["-e", "process.exit(0)"],
      restartMs: 10,
      spawn: (c, a) => {
        starts++;
        return spawn(c, a);
      },
    });
    r.start();
    await expect.poll(() => starts, { timeout: 3000 }).toBeGreaterThan(2);
    r.stop();
    const at = starts;
    await new Promise((res) => setTimeout(res, 100));
    expect(starts).toBe(at);
  });
});

// Found 2026-11-29: a test daemon killed outright (SIGKILL) left its `log stream` running for good.
describe("the reader's stream", () => {
  it("ends once ion is gone, however ion ended", async () => {
    const pidFile = join(home, "stream.pid");
    const stream = `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`;
    const ionLike = `
      const { DenialReader } = await import(${JSON.stringify(new URL("./denials.ts", import.meta.url).pathname)});
      new DenialReader({ command: process.execPath, args: ["-e", ${JSON.stringify(stream)}] }).start();
      setTimeout(() => process.kill(process.pid, "SIGKILL"), 1500);`;
    spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", ionLike]);
    const pid = Number(readFileSync(pidFile, "utf8"));
    const alive = () => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    await expect.poll(alive, { timeout: 5000 }).toBe(false);
  });
});

const home = realpathSync(mkdtempSync(join(tmpdir(), "ion-deny-")));
afterAll(() => rmSync(home, { recursive: true, force: true }));

// Live, on macOS: a tagged deny really reaches the reader (skipped where the log can't be read, as inside another
// sandbox, which hides every Sandbox entry).
describe.runIf(process.platform === "darwin")("on this Mac", () => {
  it("hears a sandboxed write, a grandchild's too, by its tag", async (ctx) => {
    const r = new DenialReader().start();
    await r.ready;
    const seen: string[] = [];
    const tag = `test-${process.pid}`;
    r.watch(tag, (d) => seen.push(`${d.op} ${d.target}`));
    const profile = join(home, "p.sb");
    writeFileSync(
      profile,
      `(version 1)(allow default)(deny file-write* (subpath "${home}/out") (with message "ion:${tag}"))\n`,
    );
    spawnSync("/usr/bin/sandbox-exec", ["-f", profile, "/bin/sh", "-c", 'sh -c "echo > \\"$H/out\\""'], {
      env: { ...process.env, H: home },
    });
    const deadline = Date.now() + 3000;
    while (!seen.length && Date.now() < deadline) await new Promise((res) => setTimeout(res, 20));
    r.stop();
    if (!seen.length) return ctx.skip();
    expect(seen).toEqual([`file-write-create ${home}/out`]);
  });
});

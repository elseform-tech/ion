import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RunSandbox } from "@ion/adapter-kit";
import { describe, expect, it, vi } from "vitest";

// Scan, 2026-11-28 (Medium): git() took `{ box: undefined }` as "no sandbox", so a fetch given no sandbox ran git
// unsandboxed. A call's own box replaces ion's only when there is one.
const seen: (RunSandbox | undefined)[] = [];
vi.mock("@ion/adapter-kit", async (real) => {
  const kit = await real<typeof import("@ion/adapter-kit")>();
  return {
    ...kit,
    sandboxed: (sb: RunSandbox | undefined, command: string, args: string[]) => {
      seen.push(sb);
      return { command, args };
    },
  };
});

const { git, sandboxGit } = await import("./git.js");

describe("the sandbox of one git call", () => {
  it("is ion's own when the call gives none", async () => {
    const ions: RunSandbox = {
      kind: "seatbelt",
      paths: { deny: [], read: [], write: [], noWrite: [] },
      dataDir: "/d",
    };
    const own: RunSandbox = { ...ions, paths: { ...ions.paths, write: ["/f"] } };
    sandboxGit(ions);
    const cwd = mkdtempSync(join(tmpdir(), "ion-git-box-"));
    await git(["--version"], cwd, { box: undefined });
    await git(["--version"], cwd, {});
    await git(["--version"], cwd, { box: own });
    expect(seen).toEqual([ions, ions, own]);
    sandboxGit(undefined);
  });
});

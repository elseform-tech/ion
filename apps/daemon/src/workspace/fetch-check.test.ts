import { describe, expect, it, vi } from "vitest";

// Task 1 review, 2026-11-28 (Minor 4): nothing checked that the commit git checked out was the one asked for.
vi.mock("./git.js", () => ({
  git: vi.fn(async (args: string[]) => ({
    code: 0,
    stdout: args.includes("rev-parse") ? "1111111111111111111111111111111111111111\n" : "",
    stderr: "",
  })),
}));

const { fetchAt } = await import("./fetch.js");
const { git } = await import("./git.js");

describe("the commit a fetch checked out", () => {
  it("must be the one asked for", async () => {
    await expect(fetchAt("https://x.dev/r.git", "a".repeat(40), "/nowhere")).rejects.toThrow(/aaaaaaa/);
    expect(await fetchAt("https://x.dev/r.git", "1".repeat(40), "/nowhere")).toBe("1".repeat(40));
  });

  // Scan, 2026-11-28 (Medium): each fetch runs git in a sandbox of its own folder, never the shared one.
  it("runs every git call in the fetch's own sandbox", async () => {
    vi.mocked(git).mockClear();
    const box = {
      kind: "seatbelt" as const,
      paths: { deny: [], read: [], write: ["/f"], noWrite: [] },
      dataDir: "/d",
    };
    await fetchAt("https://x.dev/r.git", "1".repeat(40), "/f", { sandbox: box });
    const calls = vi.mocked(git).mock.calls;
    expect(calls.length).toBeGreaterThan(2);
    for (const c of calls) expect(c[2]).toMatchObject({ box });
  });
});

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

describe("the commit a fetch checked out", () => {
  it("must be the one asked for", async () => {
    await expect(fetchAt("https://x.dev/r.git", "abcdef1", "/nowhere")).rejects.toThrow(/abcdef1/);
    await expect(fetchAt("https://x.dev/r.git", "a".repeat(40), "/nowhere")).rejects.toThrow(/aaaaaaa/);
    expect(await fetchAt("https://x.dev/r.git", "1111111", "/nowhere")).toBe("1".repeat(40));
  });
});

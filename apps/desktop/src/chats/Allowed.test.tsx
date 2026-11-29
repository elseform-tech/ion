// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import type { AllowedLine } from "@ion/schema";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AllowedPanel, ends, useAllowed } from "./Allowed.js";

/** The group as a chat with no worktree shows it (the hook and the panel together). */
function Group({ client, chatId, v = "0:0" }: { client: IonClient; chatId: string; v?: string }) {
  return <AllowedPanel allowed={useAllowed(client, chatId, v)} />;
}

// The user, 2026-11-29: nothing about the sandbox in Settings. A chat's side panel shows what's allowed for it, near
// its changed files, only when there's something: its Allow once items and its project's Always items, one line each
// (kind icon, who, the exact target in mono cut in the middle, "this chat" or "project", ✕ to take back).
afterEach(cleanup);

const line = (o: Partial<AllowedLine>): AllowedLine => ({
  key: "agent:opencode@app",
  who: "opencode",
  kind: "agent",
  op: "write",
  target: "/Users/me/.cache/opencode/node_modules/some-plugin/dist/index.js",
  shown: "~/.cache/opencode/node_modules/some-plugin/dist/index.js",
  scope: "project",
  ...o,
});

function client(lines: AllowedLine[]) {
  const call = vi.fn(async (cmd: string, a: { op?: string; target?: string }) => {
    if (cmd === "chat.allowed") return lines;
    lines = lines.filter((l) => !(l.op === a.op && l.target === a.target));
    return { ok: true };
  });
  return { call, c: { call } as unknown as IonClient };
}

describe("a chat's Allowed group", () => {
  it("is hidden when nothing is allowed", async () => {
    const { call, c } = client([]);
    const { container } = render(<Group client={c} chatId="c1" />);
    await waitFor(() => expect(call).toHaveBeenCalledWith("chat.allowed", { chatId: "c1" }));
    expect(container.querySelector(".allowed")).toBeNull();
  });

  it("one line each: who, the target in mono (cut in the middle, full on hover), its scope; the line says it all", async () => {
    const { c } = client([
      line({}),
      line({
        key: "hook:h1@app",
        who: "Log",
        kind: "hook",
        op: "exec",
        target: "/bin/tf",
        shown: "/bin/tf",
        scope: "chat",
      }),
    ]);
    const { container } = render(<Group client={c} chatId="c1" />);
    const rows = await waitFor(() => {
      const r = container.querySelectorAll(".alw");
      expect(r).toHaveLength(2);
      return r;
    });
    const tg = rows[0]!.querySelector(".tg")!;
    // Tour, 2026-11-29: cut at the right edge, two targets in one folder looked the same; the end (its file) always
    // shows, the start gives way.
    expect(tg.querySelector(".t")!.textContent).toBe("index.js");
    expect(tg.textContent).toBe("~/.cache/opencode/node_modules/some-plugin/dist/index.js");
    expect(tg.getAttribute("title")).toBe("~/.cache/opencode/node_modules/some-plugin/dist/index.js");
    expect(rows[0]!.getAttribute("title")).toBe(
      "opencode may write ~/.cache/opencode/node_modules/some-plugin/dist/index.js (project)",
    );
    expect(rows[1]!.textContent).toContain("Log");
    expect(rows[1]!.querySelector(".sc")!.textContent).toBe("this chat");
  });

  it("✕ takes that line back", async () => {
    const { call, c } = client([line({ scope: "chat" })]);
    const { container } = render(<Group client={c} chatId="c1" />);
    fireEvent.click(await screen.findByRole("button", { name: /Take back/ }));
    await waitFor(() => expect(container.querySelector(".allowed")).toBeNull());
    expect(call).toHaveBeenCalledWith("chat.takeBack", {
      chatId: "c1",
      key: "agent:opencode@app",
      op: "write",
      target: "/Users/me/.cache/opencode/node_modules/some-plugin/dist/index.js",
      scope: "chat",
    });
  });
});

// Tour, 2026-11-29: an Always answered in the chat didn't show until the chat did something else; the chat's
// version now counts its answers too, and a new version reads the lines again.
it("reads again when the chat's version moves (an answer included)", async () => {
  const { call, c } = client([]);
  const { rerender } = render(<Group client={c} chatId="c1" v="3:0" />);
  await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
  rerender(<Group client={c} chatId="c1" v="3:1" />);
  await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
});

describe("ends", () => {
  it("keeps a path's last part whole, else its last 16 characters", () => {
    expect(ends("~/a/b/index.js")).toEqual(["~/a/b/", "index.js"]);
    expect(ends("short")).toEqual(["", "short"]);
    expect(ends(`/x/${"y".repeat(40)}`)).toEqual([`/x/${"y".repeat(24)}`, "y".repeat(16)]);
  });
});

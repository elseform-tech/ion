// @vitest-environment jsdom
import { ApiCallError, type IonClient } from "@ion/client/browser";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { AllowedLine } from "@ion/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as diff from "./diffLines.js";
import { ToolsPanel, useDiff } from "./ToolsPanel.js";

/** The panel as a chat uses it: its changes read for it. */
function ChangesPanel(p: { client: IonClient; chatId: string; version: number }) {
  return <ToolsPanel {...useDiff(p.client, p.chatId, p.version)} />;
}

vi.mock("./diffLines.js", async (real) => {
  const m = await real<typeof diff>();
  return { ...m, diffLines: vi.fn(m.diffLines) };
});

afterEach(cleanup);

const patch = "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n";

describe("ChangesPanel", () => {
  it("lists each changed file with its counts, and colours added and removed lines", async () => {
    const call = vi.fn(async () => ({ files: [{ path: "a.ts", added: 1, removed: 1, patch }] }));
    const { container } = render(
      <ChangesPanel client={{ call } as unknown as IonClient} chatId="c1" version={0} />,
    );
    expect(await screen.findByText("a.ts")).toBeTruthy();
    expect(container.querySelector(".tools .code .ln.add")?.textContent).toBe("2+new");
    expect(container.querySelector(".ln.del")?.textContent).toBe("2−old");
    expect(container.querySelector(".ln.h")?.textContent).toBe("@@ -1,2 +1,2 @@");
    expect(container.querySelector(".fh")?.textContent).toBe("a.ts+1−1");
    expect(call).toHaveBeenCalledWith("chat.diff", { chatId: "c1" });
  });

  // Dec 5: long changes in plain chat need individual and bulk file controls.
  it("collapses and expands file diffs individually and together", () => {
    const files = ["a.ts", "b.ts"].map((path) => ({ path, added: 1, removed: 1, patch }));
    const { container, rerender } = render(<ToolsPanel diff={{ files }} error={null} chatId="c1" />);
    const a = screen.getByRole("button", { name: /^a\.ts/ });
    const b = screen.getByRole("button", { name: /^b\.ts/ });
    const collapse = screen.getByRole("button", { name: "Collapse all files" });
    const expand = screen.getByRole("button", { name: "Expand all files" });
    fireEvent.click(collapse);
    expect(a.getAttribute("aria-expanded")).toBe("false");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".ln")).toBeNull();

    fireEvent.click(a);
    expect(a.getAttribute("aria-expanded")).toBe("true");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    rerender(<ToolsPanel diff={{ files }} error={null} chatId="c1" focus={{ path: "b.ts", n: 1 }} />);
    expect(b.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(a);
    fireEvent.click(expand);
    expect(a.getAttribute("aria-expanded")).toBe("true");
    expect(b.getAttribute("aria-expanded")).toBe("true");
  });

  // Final review I5: no "No changes yet"; an empty panel is empty, as the lab's.
  it("reads the changes again when the chat changes something, and says when there are none", async () => {
    const call = vi.fn(async () => ({ files: [] }));
    const client = { call } as unknown as IonClient;
    const { rerender, container } = render(<ChangesPanel client={client} chatId="c1" version={0} />);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    // The user, 2026-11-19: a quiet "No changes" rather than an empty box (Plan 08 had left it empty).
    expect(container.querySelector(".panel")?.textContent).toBe("No changes");
    rerender(<ChangesPanel client={client} chatId="c1" version={1} />);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  });

  // Final review I3: a burst of edits is one read once things settle, not one per edit.
  it("reads once after a burst of changes settles", async () => {
    const call = vi.fn(async () => ({ files: [] }));
    const client = { call } as unknown as IonClient;
    const { rerender } = render(<ChangesPanel client={client} chatId="c1" version={0} />);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    for (let v = 1; v <= 20; v++) rerender(<ChangesPanel client={client} chatId="c1" version={v} />);
    await new Promise((r) => setTimeout(r, 700));
    expect(call).toHaveBeenCalledTimes(2);
  });

  // Final review M7: a diff ion couldn't read says so; it isn't "no changes".
  it("shows ion's error instead of 'No changes yet'", async () => {
    const call = vi.fn(async () => {
      throw new ApiCallError("invalid", "Couldn't read the chat's changes");
    });
    render(<ChangesPanel client={{ call } as unknown as IonClient} chatId="c1" version={0} />);
    expect(await screen.findByText("Couldn't read the chat's changes")).toBeTruthy();
  });

  it("says when some files aren't shown", async () => {
    const call = vi.fn(async () => ({ files: [], omitted: 3 }));
    render(<ChangesPanel client={{ call } as unknown as IonClient} chatId="c1" version={0} />);
    expect(await screen.findByText("3 more files not shown")).toBeTruthy();
  });
  // Plan 08: the lab's Files tab: the changed files by folder, each with its mark.
  it("shows the changed files by folder in the Files tab, added ones marked A", async () => {
    const added = "diff --git a/src/b.ts b/src/b.ts\nnew file mode 100644\n@@ -0,0 +1 @@\n+x\n";
    const call = vi.fn(async () => ({
      files: [
        { path: "src/a.ts", added: 1, removed: 1, patch },
        { path: "src/b.ts", added: 1, removed: 0, patch: added },
      ],
    }));
    const { container } = render(
      <ChangesPanel client={{ call } as unknown as IonClient} chatId="c1" version={0} />,
    );
    await screen.findByText("src/a.ts");
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    const rows = [...container.querySelectorAll(".tree > *")].map((d) => d.textContent);
    expect(rows).toEqual(["Changed files", "src", "a.tsM", "b.tsA"]);
    expect(container.querySelector(".code")).toBeNull();
  });
  // Final review I2: the chat re-renders on every event; the panel parses each diff only when it changes.
  it("parses a diff once however often the chat re-renders", async () => {
    vi.mocked(diff.diffLines).mockClear();
    const call = vi.fn(async () => ({ files: [{ path: "a.ts", added: 1, removed: 1, patch }] }));
    const client = { call } as unknown as IonClient;
    const { rerender } = render(<ChangesPanel client={client} chatId="c1" version={0} />);
    await screen.findByText("a.ts");
    for (let i = 0; i < 5; i++) rerender(<ChangesPanel client={client} chatId="c1" version={0} />);
    expect(diff.diffLines).toHaveBeenCalledTimes(1);
  });
  // UX tour: "+1 −0": a zero says nothing.
  it("leaves out a zero count in a file's header", async () => {
    const call = vi.fn(async () => ({ files: [{ path: "a.ts", added: 1, removed: 0, patch }] }));
    const { container } = render(
      <ChangesPanel client={{ call } as unknown as IonClient} chatId="c1" version={0} />,
    );
    await screen.findByText("a.ts");
    expect(container.querySelector(".fh")?.textContent).toBe("a.ts+1");
  });
  // Final review I7: a picked file is scrolled to once per pick, not again on every later read.
  it("scrolls to a picked file once per pick", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const diff = { files: [{ path: "a.ts", added: 1, removed: 1, patch }] };
    const { rerender } = render(<ToolsPanel diff={diff} error={null} focus={{ path: "a.ts", n: 1 }} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    rerender(<ToolsPanel diff={{ ...diff }} error={null} focus={{ path: "a.ts", n: 1 }} />);
    expect(scroll).toHaveBeenCalledTimes(1);
    rerender(<ToolsPanel diff={diff} error={null} focus={{ path: "a.ts", n: 2 }} />);
    expect(scroll).toHaveBeenCalledTimes(2);
  });
});

// The user, 2026-11-29: what's allowed past ion's sandbox for a chat sits in its Files tab, near the changed files.
describe("the Files tab's Allowed group", () => {
  it("shows the chat's allowed lines there, and nothing on Changes", async () => {
    const lines = [
      {
        key: "hook:h1@app",
        who: "Log",
        kind: "hook",
        op: "write",
        target: "/x/log",
        shown: "/x/log",
        scope: "chat",
      },
    ];
    const answers: Record<string, unknown> = { "chat.allowed": lines, "chat.artifacts": [] };
    const call = vi.fn(async (cmd: string) => answers[cmd] ?? { files: [] });
    const c = { call } as unknown as IonClient;
    const allowed = { lines: lines as AllowedLine[], back: () => {} };
    const { container } = render(
      <ToolsPanel diff={{ files: [] }} error={null} client={c} chatId="c1" allowed={allowed} />,
    );
    expect(container.querySelector(".allowed")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Files" }));
    await waitFor(() => expect(container.querySelector(".allowed .alw")).toBeTruthy());
  });
});

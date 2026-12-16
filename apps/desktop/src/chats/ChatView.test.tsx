// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import { EV, type IonEvent } from "@ion/schema";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { empty, type Item } from "./timeline.js";

const renders = vi.fn();
vi.mock("./Message.js", () => ({
  Markdown: ({ text }: { text: string }) => {
    renders(text);
    return <p>{text}</p>;
  },
}));

const { ChatView, useTimeline } = await import("./ChatView.js");

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const view = (items: Item[]) => render(<ChatView timeline={{ ...empty(), items }} />);
const work = (o: Partial<Extract<Item, { kind: "work" }>> = {}): Item => ({
  kind: "work",
  runId: "r1",
  started: "2026-11-18T10:00:00.000Z",
  ended: "2026-11-18T10:02:04.000Z",
  steps: [
    {
      kind: "tool",
      toolKind: "read",
      name: "Read",
      summary: "a.ts",
      ok: true,
      input: '{"file_path":"a.ts"}',
      output: "x",
    },
    { kind: "tool", toolKind: "command", name: "Bash", summary: "pnpm test", ok: false },
  ],
  ...o,
});

describe("ChatView", () => {
  it("renders an unchanged message once, however many events follow", () => {
    const a: Item = { kind: "agent", text: "First", done: true };
    const { rerender } = render(<ChatView timeline={{ ...empty(), items: [a] }} />);
    for (let i = 0; i < 5; i++)
      rerender(<ChatView timeline={{ ...empty(), items: [a, { kind: "you", text: `next ${i}` }] }} />);
    expect(renders.mock.calls.filter(([t]) => t === "First")).toHaveLength(1);
  });

  // Review Focus 1: a long run stays cheap: a new step re-renders its work block, not the messages around it.
  it("renders 300 steps, and a new step leaves unchanged messages alone", () => {
    const steps = Array.from({ length: 300 }, (_, i) => ({
      kind: "tool" as const,
      toolKind: "read",
      name: "Read",
      summary: `f${i}.ts`,
      ok: true,
    }));
    const a: Item = { kind: "agent", text: "Before", done: true };
    const w = work({ steps });
    const { container, rerender } = render(<ChatView timeline={{ ...empty(), items: [a, w] }} />);
    fireEvent.click(container.querySelector(".wh")!);
    expect(container.querySelectorAll(".ws")).toHaveLength(300);
    const more = work({ steps: [...steps, { ...steps[0]!, summary: "g.ts" }] });
    rerender(<ChatView timeline={{ ...empty(), items: [a, more] }} />);
    expect(renders.mock.calls.filter(([t]) => t === "Before")).toHaveLength(1);
  });

  // Plan 08: the lab's conversation: .u for you, .a for the agent.
  it("draws your messages and the agent's as the lab", () => {
    const { container } = view([
      { kind: "you", text: "Fix it" },
      { kind: "agent", text: "Done", done: true },
    ]);
    expect(container.querySelector(".msgs .col .u")?.textContent).toBe("Fix it");
    expect(container.querySelector(".msgs .col .a")?.textContent).toBe("Done");
  });

  it("shows a run's work as the lab's umbrella: 'Worked for', one step per tool, failed ones marked", () => {
    const { container } = view([work()]);
    expect(container.querySelector(".work .wh")?.textContent).toBe("Worked for 2m 04s");
    fireEvent.click(container.querySelector(".wh")!);
    const steps = [...container.querySelectorAll(".ws")];
    expect(steps.map((s) => s.querySelector(".wl")?.textContent)).toEqual(["Read a.ts", "Bash pnpm test"]);
    expect(steps[1]!.classList.contains("w-err")).toBe(true);
  });

  // Final review I2: a closed block draws no steps, so a live run's tick doesn't re-render hundreds of hidden rows.
  it("draws no steps while the block is closed", () => {
    const { container } = view([work({ ended: undefined })]);
    expect(container.querySelectorAll(".ws")).toHaveLength(0);
  });

  it("opens a step to show what went in and came out", () => {
    const { container } = view([work()]);
    fireEvent.click(container.querySelector(".wh")!);
    fireEvent.click(container.querySelector(".ws")!);
    expect([...container.querySelectorAll(".ws .wg pre")].map((p) => p.textContent)).toEqual([
      '{"file_path":"a.ts"}',
      "x",
    ]);
  });

  it("says 'Thought for' when the run only thought, and shows its thinking", () => {
    const { container } = view([
      work({
        steps: [
          {
            kind: "think",
            text: "Look at totals",
            from: "2026-11-18T10:00:01.000Z",
            to: "2026-11-18T10:00:05.000Z",
          },
        ],
        ended: "2026-11-18T10:00:05.000Z",
      }),
    ]);
    expect(container.querySelector(".wh")?.textContent).toBe("Thought for 5s");
    fireEvent.click(container.querySelector(".wh")!);
    expect(container.querySelector(".ws.think .wl")?.textContent).toBe("Thought for 4sLook at totals");
  });

  // The user, 2026-11-18: no spinners; what's live shimmers.
  it("shows a live run's current step shimmering, with no spinner", () => {
    const { container } = view([
      work({
        ended: undefined,
        steps: [{ kind: "tool", toolKind: "command", name: "Bash", summary: "pnpm test" }],
      }),
    ]);
    expect(container.querySelector(".spin")).toBeNull();
    expect(container.querySelector(".wh .now")?.textContent).toBe("Bash pnpm test");
    fireEvent.click(container.querySelector(".wh")!);
    expect(container.querySelector(".spin")).toBeNull();
    expect(container.querySelector(".ws.w-run .now")?.textContent).toBe("Bash");
  });

  // Review Focus 2: an agent's text inside lab components is text.
  it("shows HTML in a tool's name or argument as text", () => {
    const { container } = view([
      work({
        steps: [
          { kind: "tool", toolKind: "command", name: "<b>x</b>", summary: '<img src=x onerror="alert(1)">' },
        ],
      }),
    ]);
    fireEvent.click(container.querySelector(".wh")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".ws .wl")?.textContent).toBe('<b>x</b> <img src=x onerror="alert(1)">');
  });

  // Plan 08, a quiet chat.
  // UX tour: quiet lines say it with an icon and few words; a failed run says why, once.
  it("keeps errors, failures and stops to one quiet line each, each with its icon", () => {
    const { container } = view([
      { kind: "error", text: "Rate limited", runId: "r1" },
      { kind: "error", text: "Gone", runId: "r0", gone: true },
      { kind: "end", status: "done", seconds: 3 },
      { kind: "end", status: "failed", seconds: 3, reason: "Overloaded" },
      { kind: "end", status: "interrupted", seconds: 3 },
    ]);
    const lines = [...container.querySelectorAll(".quiet")];
    expect(lines.map((x) => x.textContent)).toEqual(["Rate limited", "Overloaded", "Stopped"]);
    expect(lines.every((x) => x.querySelector("svg"))).toBe(true);
  });

  // Dec 5: long denials in plain chat should only take one line until opened.
  it("folds denial details until the user opens them", () => {
    const { container } = view([
      { kind: "ion", tone: "deny", text: "Denied by ion: read private.txt — Outside the chat's folder" },
      { kind: "ion", tone: "deny", text: "Refused by a hook: write draft.txt — Keep the draft unchanged" },
    ]);
    const denials = [...container.querySelectorAll<HTMLDetailsElement>("details.denial")];
    expect(denials.map((d) => d.querySelector("summary")?.textContent)).toEqual([
      "Denied by ion",
      "Refused by a hook",
    ]);
    expect(denials.every((d) => !d.open)).toBe(true);
    fireEvent.click(denials[0]!.querySelector("summary")!);
    expect(denials[0]?.open).toBe(true);
    expect(denials[0]?.querySelector(".denial-detail")?.textContent).toBe(
      "read private.txt — Outside the chat's folder",
    );
    expect(denials[1]?.open).toBe(false);
  });

  it("says just 'Worked' for under a second", () => {
    const { container } = view([work({ ended: "2026-11-18T10:00:00.400Z" })]);
    expect(container.querySelector(".wh")?.textContent).toBe("Worked");
  });

  it("counts a retry down, and drops it once it starts", () => {
    vi.useFakeTimers({ now: new Date("2026-11-18T10:00:00.000Z") });
    const { container, rerender } = view([{ kind: "retry", until: "2026-11-18T10:00:03.000Z", done: false }]);
    expect(container.querySelector(".msgs")?.textContent).toBe("Retrying in 3s");
    act(() => vi.advanceTimersByTime(1000));
    expect(container.querySelector(".msgs")?.textContent).toBe("Retrying in 2s");
    rerender(
      <ChatView
        timeline={{ ...empty(), items: [{ kind: "retry", until: "2026-11-18T10:00:03.000Z", done: true }] }}
      />,
    );
    expect(container.querySelector(".msgs")?.textContent).toBe("");
  });
  // UX tour: after you send, the chat showed nothing until the agent did something.
  it("shows a playful word under your message while its run starts, growing stronger, and none once the agent is working", () => {
    vi.useFakeTimers({ now: new Date("2026-11-18T10:00:00.000Z") });
    const you: Item = { kind: "you", text: "Fix it" };
    const { container, rerender } = render(
      <ChatView timeline={{ ...empty(), items: [you], running: "r1" }} />,
    );
    const pending = () => container.querySelector(".msgs .pending")!;
    expect(container.querySelector(".spin")).toBeNull();
    const first = pending().textContent;
    expect(first).toBe("Thinking");
    const strength = () => Number((pending() as HTMLElement).style.getPropertyValue("--strength"));
    const before = strength();
    act(() => vi.advanceTimersByTime(3000));
    expect(pending().textContent).not.toBe(first);
    expect(strength()).toBeGreaterThan(before);
    rerender(<ChatView timeline={{ ...empty(), items: [you, work({ ended: undefined })], running: "r1" }} />);
    expect(container.querySelector(".msgs .pending")).toBeNull();
    rerender(<ChatView timeline={{ ...empty(), items: [you], running: null }} />);
    expect(container.querySelector(".msgs .pending")).toBeNull();
  });
  // The user, 2026-11-18: a turn that changed files ends with their list.
  it("ends a run that changed files with their list and counts", () => {
    const onFile = vi.fn();
    const { container } = render(
      <ChatView
        timeline={{
          ...empty(),
          items: [
            {
              kind: "end",
              status: "done",
              seconds: 3,
              files: [
                { path: "src/a.ts", added: 3, removed: 1 },
                { path: "notes.md", added: 1, removed: 0 },
              ],
            },
          ],
        }}
        onFile={onFile}
      />,
    );
    // The user, 2026-11-18: a proper container that scrolls when a run changed many files. Its head gives the count
    // and the totals; each row is the file's name, then its folder (quieter), then its counts.
    expect(container.querySelector(".files .fsum")?.textContent).toBe("2 files changed+4−1");
    expect(container.querySelector(".files .flist")).not.toBeNull();
    const rows = [...container.querySelectorAll(".files .flist button")];
    expect(rows.map((r) => r.textContent)).toEqual(["a.tssrc+3−1", "notes.md+1"]);
    expect(rows[0]?.getAttribute("title")).toBe("src/a.ts");
    fireEvent.click(rows[0]!);
    expect(onFile).toHaveBeenCalledWith("src/a.ts");
  });
});

// The user, 2026-11-21: "after answering, it should appear inline as part of the conversation with the question and
// answer"; and after an agent adds a tool, one quiet line with a link to it in Settings → Tools.
describe("answered questions and added tools in the chat", () => {
  const q = (o: Partial<Extract<Item, { kind: "question" }>>): Item => ({
    kind: "question",
    needId: "n1",
    question: "Should I keep your custom xs breakpoint when moving to Tailwind 4?",
    why: null,
    choices: [],
    resolved: true,
    ...o,
  });

  it("an answered question shows in the chat with your answer", () => {
    const { container, getByText } = view([
      q({ outcome: { by: "you", choice: "Keep xs", always: "Always" } }),
    ]);
    const asked = container.querySelector(".qa .qq") as HTMLButtonElement;
    expect(asked.textContent).toBe("Should I keep your custom xs breakpoint when moving to Tailwind 4?");
    expect(asked.className).toBe("qq");
    fireEvent.click(asked);
    expect(asked.className).toBe("qq open");
    expect(container.querySelector(".u")?.textContent).toBe("Keep xsAlways");
    expect(getByText("Always").className).toBe("chip");
  });

  // Tour, 2026-11-21: the agent's "Asked." showed after your answer; the answer now shows where you sent it.
  it("your answer shows where you sent it, not under the question", () => {
    const { container } = view([
      q({ replied: true, outcome: { by: "you", choice: "Keep xs", always: "Always" } }),
      { kind: "agent", text: "Asked.", done: true },
      { kind: "you", text: "Keep xs", gone: true, answers: "n1", always: "Always" },
    ]);
    expect([...container.children[0]!.querySelectorAll(".qa, .a, .u")].map((e) => e.className)).toEqual([
      "qa",
      "a",
      "u",
    ]);
    expect(container.querySelector(".u")?.textContent).toBe("Keep xsAlways");
  });

  // Task 11, 2026-11-22 (live): a remembered answer to a stopped call says Remember.
  it("a remembered answer says Remember", () => {
    const { getByText } = view([
      q({ blocked: true, outcome: { by: "you", choice: "Don't allow", always: "Remember" } }),
    ]);
    expect(getByText("Remember").className).toBe("chip");
  });

  it("a question that ended without you shows what happened", () => {
    const { container } = view([
      q({ outcome: { by: "stopped" } }),
      q({ needId: "n4", outcome: { by: "stopped", why: "archived" } }),
      q({ needId: "n5", outcome: { by: "stopped", why: "restarted" } }),
      q({ needId: "", outcome: { by: "ion", text: "Answered by ion from your decision: Keep xs" } }),
      q({ needId: "n3", outcome: undefined }),
    ]);
    expect([...container.querySelectorAll(".qa .quiet")].map((e) => e.textContent)).toEqual([
      "The chat stopped before you answered",
      "The chat was archived before you answered",
      "ion restarted before you answered",
      "Answered by ion from your decision: Keep xs",
    ]);
    // Closed but not settled yet (held behind the same question elsewhere): nothing shows.
    expect(container.querySelectorAll(".qa")).toHaveLength(4);
    expect(container.querySelector(".u")).toBeNull();
  });

  it("the chat shows a line after an agent adds, with a link to it in Connected Apps", () => {
    const opened = vi.fn();
    window.addEventListener("ion:open-settings", (e) => opened((e as CustomEvent).detail));
    const { container } = view([{ kind: "added", tool: "mcp", name: "github" }]);
    expect(container.querySelector(".quiet")?.textContent).toBe("github added, off");
    expect(container.querySelector(".quiet .lnk")?.getAttribute("aria-label")).toBe("Open Connected Apps");
    fireEvent.click(container.querySelector(".quiet .lnk") as HTMLButtonElement);
    expect(opened).toHaveBeenCalledWith({ kind: "mcp", name: "github" });
  });
});

// Dec 16 UX review: a failed full subscription erased recent messages and disconnected live replies.
it("keeps live messages during older history failure and retry, without gaps or duplicates", async () => {
  const events: ((event: IonEvent) => void)[] = [];
  const stop = vi.fn();
  const close = vi.fn();
  const message = (text: string) =>
    ({
      v: 1,
      runId: null,
      seq: 1,
      ts: "2026-12-16T00:00:00Z",
      origin: "daemon",
      chatId: "shop",
      id: text,
      type: EV.messageSent,
      data: { text },
    }) as IonEvent;
  const subscribe: IonClient["subscribe"] = async (q, push, history) => {
    events.push(push);
    if (q.recent) {
      history?.([message("recent")], true);
      return stop;
    }
    if (events.length === 2) throw Error("offline");
    return close;
  };
  const client = { subscribe } as IonClient;
  function Log() {
    return <ChatView timeline={useTimeline(client, "shop")} />;
  }
  const page = render(<Log />);
  const load = () => screen.getByRole("button", { name: "Load older messages" });
  fireEvent.click(await screen.findByRole("button", { name: "Load older messages" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(stop).not.toHaveBeenCalled();
  act(() => events[0]!(message("after failure")));
  const log = screen.getByRole("log");
  expect(log.textContent).toContain("recentafter failure");
  Object.defineProperty(log, "scrollHeight", { get: () => (screen.queryByText("old") ? 620 : 420) });
  log.scrollTop = 32;
  fireEvent.scroll(log);
  fireEvent.click(load());
  expect(load().getAttribute("aria-busy")).toBe("true");
  act(() => events[0]!(message("during retry")));
  expect(screen.getByText("during retry")).toBeTruthy();
  log.scrollTop = 70;
  fireEvent.scroll(log);
  await act(async () => {
    ["old", "recent", "after failure", "during retry"].forEach((text) => events[2]!(message(text)));
  });
  expect(log.textContent).toBe("oldrecentafter failureduring retry");
  expect(log.scrollTop).toBe(270);
  expect(close).toHaveBeenCalledTimes(1);
  act(() => events[0]!(message("later")));
  expect(screen.getByText("later")).toBeTruthy();
  page.unmount();
  expect(stop).toHaveBeenCalledTimes(1);
});

// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import { type ChatInfo, EV, type IonEvent } from "@ion/schema";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadLine, ThreadPeek } from "./ThreadLine.js";

afterEach(cleanup);
afterEach(() => vi.unstubAllGlobals());

let seq = 0;
const ev = (type: string, data: Record<string, unknown>, ts: string): IonEvent =>
  ({ v: 1, id: `e${++seq}`, chatId: "t1", runId: "r1", seq, ts, origin: "daemon", type, data }) as IonEvent;

const chat = (lastRunStatus: string): ChatInfo => ({
  chatId: "t1",
  title: "Fix the cart",
  projectId: "storefront",
  branch: "ion/t1",
  archived: false,
  lastRunStatus,
  lastActivityAt: null,
  preview: null,
  by: "ion",
});

const line = (events: IonEvent[], c: ChatInfo, call = vi.fn()) => {
  const subscribe = vi.fn(async (_q: unknown, fn: (e: IonEvent) => void) => {
    for (const e of events) fn(e);
    return () => {};
  });
  return render(
    <ThreadLine
      client={{ subscribe, call } as unknown as IonClient}
      chatId="t1"
      projectId="storefront"
      chat={c}
      on={false}
      onOpen={() => {}}
    />,
  );
};

const started = ev(
  EV.runStarted,
  { harness: "fake", model: "m", effort: null, authMethod: null },
  "2026-11-19T10:00:00Z",
);
const tool = ev(
  EV.toolStarted,
  { toolId: "x", kind: "read", name: "Read", summary: "a.ts" },
  "2026-11-19T10:00:01Z",
);

// Conversation design, 2026-12-03: keep the current state visible without tool or timing detail.
describe("a delegated chat's status", () => {
  it("shows Done once the worker finishes", async () => {
    const done = ev(EV.runFinished, { status: "done" }, "2026-11-19T10:01:04Z");
    const { container } = line([started, tool, done], chat("done"));
    await waitFor(() => expect(container.querySelector(".tt.done")?.textContent).toBe("Done"));
    expect(container.querySelector(".working")).toBeNull();
  });

  it("says it's waiting for you while a question is open", async () => {
    const ask = ev(
      EV.needRaised,
      { needId: "n1", kind: "ask", summary: "Use QA?", detail: null, choices: [{ id: "y", label: "Yes" }] },
      "2026-11-19T10:00:02Z",
    );
    const { container } = line([started, tool, ask], chat("running"));
    await waitFor(() => expect(container.querySelector(".tt.waiting")?.textContent).toBe("Needs you"));
    expect(container.querySelector(".working")).toBeNull();
  });
});

// The user, 2026-11-21: an ion's thread line says what such a task usually takes, on hover, from past chats. Review
// of fb615b0, 2026-11-23: asked on the first hover (not for every line drawn), and only while the thread is at work.
describe("a thread's estimate", () => {
  afterEach(() => vi.useRealTimers());

  it("is asked on the first hover of a thread at work, and shows on hover", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const call = vi.fn(async () => ({ unit: "tokens", low: 40_000, high: 120_000 }));
    const { container } = line([started, tool], chat("running"), call);
    await vi.advanceTimersByTimeAsync(1000);
    expect(call).not.toHaveBeenCalledWith("usage.estimate", expect.anything());
    fireEvent.mouseEnter(container.querySelector(".tl")!);
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(call).toHaveBeenCalledWith("usage.estimate", { chatId: "t1" });
    expect(container.querySelector(".tl")?.getAttribute("title")).toBe("usually 40–120k tokens");
  });

  it("isn't shown once the thread is done", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const done = ev(EV.runFinished, { status: "done" }, "2026-11-19T10:01:04Z");
    const call = vi.fn(async () => ({ unit: "tokens", low: 40_000, high: 120_000 }));
    const { container } = line([started, done], chat("done"), call);
    fireEvent.mouseEnter(container.querySelector(".tl")!);
    await vi.advanceTimersByTimeAsync(1000);
    expect(call).not.toHaveBeenCalledWith("usage.estimate", expect.anything());
    expect(container.querySelector(".tl")?.getAttribute("title")).toBeNull();
  });
});

// The user, 2026-11-21: answered questions stay in the conversation, "the same in ion threads".
describe("a thread open beside its ion's chat", () => {
  // The user, 2026-12-06: the original chat's preview keeps the conversation beside Ion.
  it("keeps a user's original prompt in the chat log instead of calling it a worker brief", async () => {
    const message = ev(EV.messageSent, { text: "Check my coupon preview." }, "2026-12-06T10:00:00Z");
    const subscribe = vi.fn(async (_query: unknown, fn: (e: IonEvent) => void) => {
      fn(message);
      return () => {};
    });
    const view = render(
      <ThreadPeek
        client={{ subscribe, call: vi.fn(async () => []) } as unknown as IonClient}
        chat={{ ...chat("done"), by: null }}
        onClose={() => {}}
        onOpenChat={() => {}}
      />,
    );
    expect(await view.findByText("Check my coupon preview.")).toBeTruthy();
    expect(view.queryByText("Worker brief")).toBeNull();
  });

  // PR #91: a nested viewport scrolled while ChatView tried to follow replies on its own log.
  it("places the scrolling conversation in the panel's own layout below the brief", async () => {
    const brief = ev(
      EV.messageSent,
      { text: "Trace checkout rounding through refunds." },
      "2026-12-03T10:00:00Z",
    );
    const subscribe = vi.fn(async (_q: unknown, fn: (e: IonEvent) => void) => {
      fn(brief);
      return () => {};
    });
    const view = render(
      <ThreadPeek
        client={{ subscribe, call: vi.fn(async () => []) } as unknown as IonClient}
        chat={chat("running")}
        onClose={() => {}}
        onOpenChat={() => {}}
      />,
    );
    const summary = await view.findByText("Worker brief");
    const panel = view.getByRole("complementary", { name: "Fix the cart" });
    expect(view.getByRole("log").parentElement).toBe(panel);
    expect(summary.closest("details")?.parentElement).toBe(panel);
  });

  // PR #91 review: opening a long brief or growing a work block changes height without adding a message.
  it("keeps the newest reply in view after a layout change unless the reader scrolled back", () => {
    let resized = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const { getByRole } = render(
      <ThreadPeek
        client={{ subscribe: vi.fn(async () => () => {}) } as unknown as IonClient}
        chat={chat("running")}
        onClose={() => {}}
        onOpenChat={() => {}}
      />,
    );
    const log = getByRole("log");
    Object.defineProperties(log, { clientHeight: { value: 320 }, scrollHeight: { value: 960 } });
    resized();
    expect(log.scrollTop).toBe(960);
    log.scrollTop = 90;
    fireEvent.scroll(log);
    resized();
    expect(log.scrollTop).toBe(90);
  });

  it("the same in an ion thread: the question and your answer stay where it was asked", async () => {
    const ask = ev(
      EV.needRaised,
      {
        needId: "n1",
        kind: "ask",
        summary: "Use QA?",
        detail: null,
        choices: [{ label: "Yes", consequence: "" }],
      },
      "2026-11-19T10:00:02Z",
    );
    const answer = ev(
      EV.needResolved,
      { needId: "n1", decision: "answered", by: "you", choice: "Yes", scope: "chat" },
      "2026-11-19T10:00:03Z",
    );
    const subscribe = vi.fn(async (_q: unknown, fn: (e: IonEvent) => void) => {
      for (const e of [started, ask, answer]) fn(e);
      return () => {};
    });
    const { container } = render(
      <ThreadPeek
        client={{ subscribe, call: vi.fn(async () => []) } as unknown as IonClient}
        chat={chat("running")}
        onClose={() => {}}
        onOpenChat={() => {}}
      />,
    );
    await waitFor(() => expect(container.querySelector(".qa .qq")?.textContent).toBe("Use QA?"));
    expect(container.querySelector(".u")?.textContent).toBe("Yes");
    expect(container.querySelector(".qbox")).toBeNull();
  });
});

// Coordinator, 2026-11-23: a thread waiting for its agent's reset read as failed on ion's thread line. It says what it
// waits for.
it("a thread waiting for its agent's reset says so, not failed", async () => {
  const fail = ev(EV.runFinished, { status: "failed" }, "2026-11-19T10:00:02Z");
  const c = { ...chat("failed"), waiting: "Waits for Fake — 16:20" };
  const { container } = line([started, fail], c);
  await waitFor(() => expect(container.querySelector(".tt")?.textContent).toBe("Waits for Fake — 16:20"));
  expect(container.querySelector(".lucide-circle-alert")).toBeNull();
});

// Review of Plan 21 Task 4 (2026-11-28): a chat an ion started in `default` still read "default" on its line.
describe("a chat in no project of yours", () => {
  it("reads No project", () => {
    const { container } = render(
      <ThreadLine
        client={{ subscribe: vi.fn(async () => () => {}), call: vi.fn() } as unknown as IonClient}
        chatId="t1"
        projectId="default"
        chat={{ ...chat("done"), projectId: "default" }}
        on={false}
        onOpen={() => {}}
      />,
    );
    expect(container.querySelector("b")?.textContent).toBe("No project");
  });
});

// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import { EV, type IonEvent, type IonInfo, type QueuedInfo } from "@ion/schema";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IonChat } from "./IonChat.js";

afterEach(cleanup);

let seq = 0;
const ev = (type: string, data: Record<string, unknown>, runId: string | null = null): IonEvent =>
  ({
    v: 1,
    id: `e${++seq}`,
    chatId: "ion:storefront",
    runId,
    seq,
    ts: "2026-11-19T10:00:00.000Z",
    origin: "daemon",
    type,
    data,
  }) as IonEvent;

const ion: IonInfo = {
  ionId: "storefront",
  name: "storefront",
  color: null,
  harness: "opencode",
  last: null,
  needs: 0,
  working: false,
  thinking: false,
  starred: false,
};

/** A daemon with this ion chat (its events) and its queue; the ion chat's listener, to add events live. */
function daemon(events: IonEvent[], items: QueuedInfo[] = []) {
  let push: (e: IonEvent) => void = () => {};
  const call = vi.fn(async (cmd: string, _a?: unknown): Promise<unknown> => {
    if (cmd === "queue.list") return items;
    if (cmd === "queue.add") return { queueId: "q9" };
    if (cmd === "queue.take") return { text: "edit me" };
    if (cmd === "ion.stop") {
      push(ev(EV.ionSaid, { text: "Stopped." }, "turn1"));
      return { ok: true, stopped: true };
    }
    return { ok: true };
  });
  const subscribe = vi.fn(async (q: { chatId?: string; fromNow?: boolean }, fn: (e: IonEvent) => void) => {
    if (q.chatId?.startsWith("ion:") && !q.fromNow) {
      push = (e) => act(() => fn(e));
      for (const e of events) fn(e);
    }
    return () => {};
  });
  return { call, subscribe, emit: (e: IonEvent) => push(e) };
}

/** The ion's chat; `thinking`: what ion says of its turn (the daemon's word, not a guess from the chat). */
const show = (d: ReturnType<typeof daemon>, thinking = true, target = ion) =>
  render(
    <IonChat
      client={d as unknown as IonClient}
      ion={{ ...target, thinking }}
      ions={[target]}
      chats={[]}
      needs={[]}
      onOpenChat={() => {}}
    />,
  );

const box = () => screen.getByLabelText("Message storefront") as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const thinking = [
  ev(EV.ionHeard, { text: "Fix the cart" }),
  ev(EV.thinkingDelta, { text: "Looking" }, "turn1"),
];

// PR #136 review: typing approval must update the original confirmation card in the live chat.
it("marks an open verification card as sent when typed approval arrives", () => {
  const d = daemon([
    ev(EV.ionSaid, {
      text: "",
      card: { kind: "confirm", suggestionId: "verify-payments", question: "Ask Payments?", yes: "Ask" },
    }),
  ]);
  show(d, false);
  expect(screen.getByRole("button", { name: "Ask" })).toBeTruthy();

  d.emit(ev(EV.suggestionAnswered, { suggestionId: "verify-payments", keep: true }));

  expect(screen.getByText("Sent", { exact: true })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Ask" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Not now" })).toBeNull();
});

describe("an ion's message box", () => {
  // User, Dec 18: the setup action belongs to a system notice only.
  it("links a missing provider notice to Agents without changing matching model text", async () => {
    const text = "No providers available";
    show(daemon([ev(EV.ionSaid, { text, notice: true }), ev(EV.ionSaid, { text })]), false);
    const setup = await screen.findByRole("button", { name: "Set up an agent" });
    expect(setup.closest(".note")).toBeTruthy();
    expect(screen.getByText(text).closest(".bi")).toBeTruthy();
  });

  // Native walkthrough, 2026-12-06: app status must not read like an Ion reply.
  it("shows a system notice outside the conversational bubble", async () => {
    show(
      daemon([
        ev(EV.ionSaid, { text: "Morning check started.", notice: true }),
        ev(EV.ionSaid, { text: "The tests passed." }),
      ]),
      false,
    );
    expect((await screen.findByText("Morning check started.")).closest(".note")).toBeTruthy();
    expect(screen.getByText("The tests passed.").closest(".bi")).toBeTruthy();
  });
  // The user, 2026-12-06: long Ion turns should show what is really happening alongside the thinking indicator.
  it("uses the current turn's tool activity as a progress update without showing its private input", async () => {
    show(
      daemon([
        ...thinking,
        ev(
          EV.toolStarted,
          { toolId: "a", name: "ion_chat_list", kind: "other", input: "private input" },
          "turn1",
        ),
        ev(EV.toolFinished, { toolId: "a", ok: true }, "turn1"),
        ev(EV.toolStarted, { toolId: "b", name: "mcp__ion__open_needs", kind: "mcp" }, "turn1"),
      ]),
    );
    expect(await screen.findByText("Checking open questions")).toBeTruthy();
    expect(screen.queryByText("private input")).toBeNull();
    expect(screen.queryByText("Looking")).toBeNull();
  });

  it("reassures the user when a quiet turn is still thinking after 12 seconds", () => {
    vi.useFakeTimers();
    try {
      show(daemon(thinking));
      expect(screen.queryByText("Still working")).toBeNull();
      act(() => vi.advanceTimersByTime(12_000));
      expect(screen.getByText("Still working")).toBeTruthy();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  // The user, 2026-12-12: the review animation must follow the visible project reports.
  it("counts visible reports, waits for the review to start and clears on the final reply", () => {
    const threads = ["first", "second"].map((projectId) => ({ projectId, chatId: projectId }));
    const answer = ev(EV.ionSaid, { text: "Checking both projects.", card: { kind: "threads", threads } });
    const report = (projectId: string) =>
      ev(EV.ionSaid, {
        text: "Verified.",
        card: { kind: "projectReport", projectId, chatId: projectId, answerId: answer.id },
      });
    const d = daemon([answer]);
    const chief = { ...ion, ionId: "chief" };
    const chat = (phase: "waiting" | "ready" | "reviewing") => (
      <IonChat
        client={d as unknown as IonClient}
        ion={{ ...chief, reviewProgress: [{ answerId: answer.id, phase }] }}
        ions={[chief]}
        chats={threads.map((thread) => ({
          ...thread,
          title: thread.projectId,
          branch: null,
          archived: false,
          lastRunStatus: "done",
          lastActivityAt: null,
          preview: null,
          by: "ion",
        }))}
        needs={[]}
        onOpenChat={() => {}}
      />
    );
    const view = render(chat("waiting"));
    const status = (name: string) => screen.getByRole("status", { name });
    const scroll = status("Waiting for project reports · 0 of 2 reports received").closest<HTMLDivElement>(
      ".bubbles",
    )!;
    Object.defineProperties(scroll, { clientHeight: { value: 320 }, scrollHeight: { value: 960 } });
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Worked" }));
    const delegation = within(screen.getByRole("group", { name: "Delegated projects" }));
    expect(delegation.getAllByText("Verifying")).toHaveLength(2);
    d.emit(report("first"));
    expect(status("Waiting for project reports · 1 of 2 reports received")).toBeTruthy();
    expect(scroll.scrollTop).toBe(960);
    scroll.scrollTop = 90;
    fireEvent.scroll(scroll);
    expect(delegation.getByRole("button", { name: /first\s*Reported/ })).toBeTruthy();
    expect(delegation.getByRole("button", { name: /second\s*Verifying/ })).toBeTruthy();
    view.rerender(chat("ready"));
    d.emit(report("second"));
    expect(status("2 of 2 reports received").querySelector("i")).toBeNull();
    expect(scroll.scrollTop).toBe(90);
    view.rerender(chat("reviewing"));
    expect(status("Reviewing project reports").querySelector("i")).toBeTruthy();
    const detail =
      "Payments replay ID is unverified. " + "The full release evidence stays available. ".repeat(40);
    d.emit(
      ev(EV.ionSaid, {
        text: `Hold the launch.\n\n${detail}`,
        card: { kind: "chiefReview", answerId: answer.id },
      }),
    );
    expect(screen.getByText("Hold the launch.")).toBeTruthy();
    expect(screen.getByRole("img", { name: "ion chief to first" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "first to ion chief" })).toBeTruthy();
    for (const text of screen.getAllByText("Verified.")) {
      expect(text.closest(".wb")?.querySelector(".tl")).toBeTruthy();
      expect(text.closest(".bi")).toBeNull();
    }
    const evidence = screen.getByText("Review evidence").closest("details");
    expect(evidence?.open).toBe(false);
    expect(evidence?.textContent).toContain(detail.trim());
    expect(screen.queryByRole("status", { name: "Reviewing project reports" })).toBeNull();
  });

  // Dec 13: project ions initiate these checks. Show the exchange without asking the user to fill a form.
  it("shows a project ion’s verification request and the attributed reply", () => {
    const d = daemon([]);
    render(
      <IonChat
        client={d as unknown as IonClient}
        ion={ion}
        ions={[
          { ...ion, name: "Storefront" },
          { ...ion, ionId: "payments-api", name: "Payments" },
        ]}
        chats={[]}
        needs={[]}
        onOpenChat={() => {}}
      />,
    );
    expect(screen.queryByText("Verify with another project")).toBeNull();
    d.emit(
      ev(EV.ionSaid, {
        text: "Does replay preserve the event ID?",
        card: { kind: "verification", projectId: "storefront", upstreamId: "payments-api", request: true },
      }),
    );
    d.emit(
      ev(EV.ionSaid, {
        text: "The fixture does not establish a stable ID.",
        card: { kind: "verification", projectId: "storefront", upstreamId: "payments-api" },
      }),
    );
    expect(screen.queryByText("Storefront asked Payments · via ion chief")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Worked" }));
    expect(screen.getByText("Storefront asked Payments · via ion chief")).toBeTruthy();
    expect(screen.getByText("Payments · via ion chief")).toBeTruthy();
    const reply = screen.getByText("The fixture does not establish a stable ID.");
    expect(reply.closest(".bi")).toBeNull();
    expect(reply.closest(".wb")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Payments to Storefront" })).toBeTruthy();
  });

  // Dec 13: human input appears only when chief explicitly needs a decision.
  it("submits a reply to chief’s particular question and clears the question after delivery", async () => {
    const card = { kind: "verification", projectId: "storefront", upstreamId: "chief" };
    const question = {
      ...ev(EV.ionSaid, {
        text: "Which retry window should the team use?",
        card: { ...card, clarification: "question" },
      }),
      id: "question-1",
    };
    const d = daemon([question]);
    render(
      <IonChat
        client={d as unknown as IonClient}
        ion={{ ...ion, ionId: "chief" }}
        ions={[ion]}
        chats={[]}
        needs={[]}
        onOpenChat={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Your answer"), { target: { value: "Use 24 hours." } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    expect(d.call).toHaveBeenCalledWith("ion.message", {
      ionId: "chief",
      text: "Use 24 hours.",
      clarificationId: "question-1",
    });
    d.emit({
      ...ev(EV.ionSaid, {
        text: "I sent your answer to the project ion.",
        card: { ...card, clarification: "answer", requestId: "question-1" },
      }),
      id: "answer-1",
    });
    expect(screen.queryByLabelText("Your answer")).toBeNull();
  });

  // Dec 14: show the exact question before a project chosen by Ion can be contacted.
  it("shows a proposed project and question and approves that card alone", async () => {
    const d = daemon([
      ev(EV.ionSaid, {
        text: "Ask Payments to verify?",
        card: {
          kind: "confirm",
          suggestionId: "verify-1",
          question: "Ask Payments to verify?",
          detail: "Does replay preserve event_id?",
          yes: "Ask",
        },
      }),
    ]);
    show(d, false);
    expect(screen.getByText("Ask Payments to verify?")).toBeTruthy();
    expect(screen.getByText("Does replay preserve event_id?")).toBeTruthy();
    expect(d.call).not.toHaveBeenCalledWith("suggestion.answer", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Ask" }));
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("suggestion.answer", {
        suggestionId: "verify-1",
        keep: true,
      }),
    );
  });

  // Scheduled briefings have no user message to refresh Ion's busy indicator.
  it("shows a background turn and replaces an old completed step with live status", () => {
    vi.useFakeTimers();
    try {
      show(
        daemon([
          ev(EV.toolStarted, { toolId: "a", name: "ion_search_chats", kind: "mcp" }, "briefing"),
          ev(EV.toolFinished, { toolId: "a", ok: true }, "briefing"),
        ]),
        false,
      );
      expect(screen.getByText("Searched chats")).toBeTruthy();
      act(() => vi.advanceTimersByTime(12_000));
      expect(screen.getByText("Still working")).toBeTruthy();
    } finally {
      cleanup();
      vi.useRealTimers();
    }
  });

  // PR #120 review: a discarded briefing has progress events but no reply.
  it("clears background progress when the briefing ends without a reply", async () => {
    const d = daemon([ev(EV.thinkingDelta, { text: "Looking" }, "briefing")]);
    show(d, false);
    await screen.findByRole("status", { name: "Thinking" });
    d.emit(ev(EV.ionTurnEnded, {}, "briefing"));
    expect(screen.queryByRole("status", { name: "Thinking" })).toBeNull();
  });

  // The user, 2026-11-19: "there is no stop (double esc) for both plain chat and ions". Esc twice stops the ion's
  // turn, and its chat says it stopped.
  it("Esc twice stops an ion's turn, and it says it stopped", async () => {
    const d = daemon(thinking);
    show(d);
    await screen.findByLabelText("Message storefront");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(d.call).not.toHaveBeenCalledWith("ion.stop", expect.anything());
    fireEvent.keyDown(document, { key: "Escape" });
    expect(d.call).toHaveBeenCalledWith("ion.stop", { ionId: "storefront" });
    expect(await screen.findByText("Stopped.")).toBeTruthy();
  });

  // The user, 2026-11-19: "even for ions, maybe?". Enter queues while the ion thinks; ⌘Enter sends it now; when
  // it's done, Enter sends as before.
  it("Enter queues while the ion thinks, ⌘Enter sends now, and Enter sends when it's done", async () => {
    const d = daemon(thinking);
    show(d);
    type("then the tests");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(box().value).toBe("");
    await waitFor(() =>
      expect(d.call).toHaveBeenCalledWith("queue.add", {
        to: { ionId: "storefront" },
        text: "then the tests",
        brain: {},
      }),
    );
    type("this first");
    fireEvent.keyDown(box(), { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(d.call).toHaveBeenCalledWith("queue.sendNow", { queueId: "q9" }));
    expect(d.call).not.toHaveBeenCalledWith("ion.message", expect.anything());
    cleanup();
    const idle = daemon([ev(EV.ionHeard, { text: "hi" }), ev(EV.ionSaid, { text: "Hello." }, "turn1")]);
    show(idle, false);
    type("thanks");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(idle.call).toHaveBeenCalledWith("ion.message", {
      ionId: "storefront",
      text: "thanks",
    });
  });

  // The user, 2026-11-19: "with push now icon, edit icon, remove icon", for an ion's queue too.
  it("each queued line has Send now, Edit and Remove; Edit puts the text back in the box", async () => {
    const d = daemon(thinking, [
      { queueId: "q1", text: "first", brain: {}, addedAt: "" },
      { queueId: "q2", text: "second", brain: {}, addedAt: "" },
    ]);
    show(d);
    const lines = await screen.findAllByRole("listitem");
    expect(lines.map((l) => l.textContent)).toEqual(["first", "second"]);
    fireEvent.click(within(lines[0]!).getByRole("button", { name: "Send now" }));
    expect(d.call).toHaveBeenCalledWith("queue.sendNow", { queueId: "q1" });
    fireEvent.click(within(lines[0]!).getByRole("button", { name: "Remove" }));
    expect(d.call).toHaveBeenCalledWith("queue.remove", { queueId: "q1" });
    fireEvent.click(within(lines[1]!).getByRole("button", { name: "Edit" }));
    await waitFor(() => expect(box().value).toBe("edit me"));
  });

  // Task review, 2026-11-19: the box guessed from the chat whether the ion was thinking; after a restart or in a
  // report turn it guessed wrong. It goes by what ion says.
  it("queues and stops by what ion says, not by what its chat looks like", async () => {
    const quiet = daemon([ev(EV.ionHeard, { text: "hi" }), ev(EV.ionSaid, { text: "Hello." }, "turn1")]);
    show(quiet, true);
    type("next");
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(quiet.call).toHaveBeenCalledWith("queue.add", expect.anything()));
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(quiet.call).toHaveBeenCalledWith("ion.stop", { ionId: "storefront" });
    cleanup();
    const after = daemon([ev(EV.ionHeard, { text: "hi" })]);
    show(after, false);
    type("again");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(after.call).toHaveBeenCalledWith("ion.message", { ionId: "storefront", text: "again" });
  });

  // Final review, 2026-11-19: the chat box has a Stop button while it works; the ion box had only Esc twice. While
  // the ion thinks it shows the same Stop (Enter still queues); when it's done, Send.
  it("shows Stop while the ion thinks, and Send when it's done", async () => {
    const d = daemon(thinking);
    show(d);
    // The user, 2026-12-03: a direct project conversation gets the same quiet thinking bubble as ion chief.
    const bubble = screen.getByRole("status", { name: "Thinking" });
    expect(bubble.parentElement?.querySelector("canvas.av")).not.toBeNull();
    expect(screen.queryByText("Looking")).toBeNull();
    type("later");
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(d.call).toHaveBeenCalledWith("ion.stop", { ionId: "storefront" });
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(d.call).toHaveBeenCalledWith("queue.add", expect.anything()));
    expect(d.call).not.toHaveBeenCalledWith("ion.message", expect.anything());
    cleanup();
    show(daemon([ev(EV.ionHeard, { text: "hi" }), ev(EV.ionSaid, { text: "Hello." }, "turn1")]), false);
    expect(screen.queryByRole("status", { name: "Thinking" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  // Task review, 2026-11-19: after Edit you had to click into the box to go on.
  it("puts the caret at the end of the box after Edit", async () => {
    show(daemon(thinking, [{ queueId: "q1", text: "first", brain: {}, addedAt: "" }]));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    await waitFor(() => expect(box().value).toBe("edit me"));
    await waitFor(() => expect(document.activeElement).toBe(box()));
    expect(box().selectionStart).toBe("edit me".length);
  });
});

// The user, 2026-11-21: "/" in an ion's chat picks a skill the ion should use or pass on to a thread; the chat shows
// the chip, not the text.
describe("/ in an ion's message box", () => {
  it("lists the skills that are on, and sends the pick with the message", async () => {
    const d = daemon([ev(EV.ionHeard, { text: "hi" }), ev(EV.ionSaid, { text: "Hello." }, "turn1")]);
    const base = d.call.getMockImplementation()!;
    d.call.mockImplementation(async (cmd: string, a?: unknown) =>
      cmd === "tools.picks"
        ? { skills: [{ name: "pdf", description: "PDFs", kind: "skill", from: "ion" }], servers: [] }
        : base(cmd, a),
    );
    show(d, false);
    fireEvent.change(box(), { target: { value: "/pd", selectionStart: 3 } });
    await screen.findByRole("listbox", { name: "Skills" });
    expect(d.call).toHaveBeenCalledWith("tools.picks", { ionId: "storefront" });
    fireEvent.keyDown(box(), { key: "Enter" });
    // The user, 2026-11-22: the pick stays in the sentence where it was typed.
    type("/pdf fill the form");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(d.call).toHaveBeenCalledWith("ion.message", {
      ionId: "storefront",
      text: "/pdf fill the form",
      skills: ["pdf"],
    });
  });

  it("shows your message's picks as chips", () => {
    show(daemon([ev(EV.ionHeard, { text: "fill it", skills: ["pdf"] })]), false);
    expect(screen.getByText("pdf").closest(".chip")).not.toBeNull();
    // The user, 2026-11-22: one in the text is a chip there.
    cleanup();
    show(daemon([ev(EV.ionHeard, { text: "/pdf fill it", skills: ["pdf"] })]), false);
    expect(screen.getByText("/pdf").closest(".chip.inl")).not.toBeNull();
  });
});

// The question box redesign tour (2026-11-30): ion chief showed a question waiting in a chat you started, and its card
// read "Answered", because the chat's needs list holds only chats ions started. A card waits on every open question.
describe("a question's card in an ion's chat", () => {
  it("waits on a question in a chat you started", async () => {
    const card = {
      ...{ kind: "question", needId: "n7", chatId: "c7", projectId: "storefront" },
      question: "Should I merge the cart drawer fix into main now?",
      choices: [{ label: "Merge it", consequence: "Ships today." }, { label: "Wait" }],
      typed: true,
    };
    const echo = `“${card.question}”`;
    const d = daemon([
      ev(EV.thinkingDelta, { text: "Looking" }, "turn1"),
      ev(EV.ionSaid, { text: "Waiting in storefront: …", card, questionTurn: "turn1" }),
      ev(EV.ionSaid, { text: "Morning check started.", notice: true }),
    ]);
    const open = vi.fn();
    render(
      <IonChat
        client={d as unknown as IonClient}
        ion={ion}
        ions={[ion]}
        chats={[
          {
            chatId: "c7",
            title: "Checkout preview",
            projectId: "storefront",
            branch: null,
            archived: false,
            lastRunStatus: "done",
            lastActivityAt: null,
            preview: null,
            by: null,
          },
        ]}
        needs={[]}
        waiting={[{ needId: "n7", chatId: "c7" } as never]}
        onOpenChat={open}
      />,
    );
    expect(await screen.findByRole("button", { name: /Merge it/ })).toBeTruthy();
    expect(screen.queryByText("Answered")).toBeNull();
    // The user, 2026-12-06: the selected answer needs visible confirmation that the original chat received it.
    fireEvent.click(screen.getByRole("button", { name: /Wait/ }));
    expect(d.call).toHaveBeenCalledWith("need.answer", { needId: "n7", choice: 2, scope: "chat" });
    expect(await screen.findByText("Answer recorded for the original chat.")).toBeTruthy();
    // PR #120 review: removing the in-progress work row must not reset the card.
    d.emit(ev(EV.ionSaid, { text: echo, answers: "user-message" }, "turn1"));
    d.emit(ev(EV.ionSaid, { text: "The tests passed." }, "turn2"));
    expect(screen.queryByText(echo)).toBeNull();
    expect(screen.getByText("The tests passed.")).toBeTruthy();
    expect(screen.getByText("Wait")).toBeTruthy();
    // The user, 2026-12-06: preview the receiving chat beside this Ion conversation.
    fireEvent.click(screen.getByRole("button", { name: "Preview original chat" }));
    expect(await screen.findByRole("complementary", { name: "Checkout preview" })).toBeTruthy();
    expect(screen.getByLabelText("Message storefront")).toBeTruthy();
    expect(open).not.toHaveBeenCalled();
  });
});

// Dec 17, Phase 2: the avatar followed the last line of work and every handoff looked like another speaker.
it("anchors the target avatar to the first reply and keeps handoffs out of conversation bubbles", () => {
  const thread = { projectId: "storefront", chatId: "job" };
  const delegation = { kind: "threads", threads: [thread] };
  const d = daemon([
    ev(EV.ionHeard, { text: "Check the cart." }),
    ev(EV.ionSaid, { text: "I started one chat.", card: delegation }),
    ev(EV.ionSaid, { text: "The cart passed.", card: { kind: "projectReport", ...thread } }),
    ev(EV.ionSaid, { text: "First reply." }),
    ev(EV.ionSaid, { text: "Second line." }),
    ev(EV.ionHeard, { text: "And the docs?" }),
    ev(EV.ionSaid, { text: "The guide covers cart setup.", card: delegation }),
  ]);
  const { container } = show(d, false);
  expect([...container.querySelectorAll(".bi")].map((b) => b.textContent)).toEqual([
    "The cart passed.",
    "First reply.",
    "Second line.",
    "The guide covers cart setup.",
  ]);
  expect(screen.getByText("The cart passed.").closest("details")).toBeNull();
  expect(screen.getByText("The cart passed.").closest(".bm")?.querySelector(":scope > canvas")).toBeTruthy();
  expect(screen.getByText("Second line.").closest(".bm")?.querySelector(":scope > canvas")).toBeNull();
  expect(
    screen.getByText("The guide covers cart setup.").closest(".bm")?.querySelector(":scope > canvas"),
  ).toBeTruthy();
  for (const button of screen.getAllByRole("button", { name: "Worked" })) fireEvent.click(button);
  expect(screen.getAllByRole("img", { name: "storefront to worker" })).toHaveLength(2);
  expect(screen.getByRole("img", { name: "worker to storefront" })).toBeTruthy();
});

it("keeps historical worker briefs accessible without impersonating the target ion", () => {
  const d = daemon([
    ev(EV.ionSaid, {
      text: "From ion: Verify checkout.",
      card: { kind: "threads", threads: [{ chatId: "job", projectId: "storefront" }] },
    }),
  ]);
  const { container } = show(d, false);
  expect(container.querySelector(".bi")).toBeNull();
  expect(screen.queryByText(/Verify checkout/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Worked" }));
  expect(screen.getByText(/Verify checkout/).closest(".wb")).toBeTruthy();
});

// Dec 17, Phase 2. One local timestamp per user turn, even across a reply and a handoff.
it("labels the day once and keeps the response and tools under the same time", () => {
  const turn = (day: number, minute: number) => ({
    ...ev(EV.ionHeard, { text: "Check it." }),
    ts: new Date(2026, 10, day, 0, minute).toISOString(),
  });
  const first = turn(19, 2);
  const d = daemon([
    first,
    ev(EV.thinkingDelta, { text: "Looking" }, "turn1"),
    ev(EV.ionSaid, { text: "Done." }, "turn1"),
    turn(19, 8),
    ev(EV.ionSaid, { text: "From ion: Verify checkout.", card: { kind: "threads", threads: [] } }),
    turn(20, 3),
  ]);
  const { container } = show(d, false);
  const times = [...container.querySelectorAll<HTMLTimeElement>(".bcol > time")];
  expect(times.map((el) => el.textContent)).toEqual(["Nov 19 · 00:02", "00:08", "Nov 20 · 00:03"]);
  expect(times[0]?.dateTime).toBe(first.ts);
  for (const time of times) expect(time.nextElementSibling?.className).toBe("bu");
});

// Phase 2 audit mode, Dec 17. Route details belong under one work disclosure per handoff.
it("shows the single returned answer immediately without mounting routes until requested", () => {
  const thread = { projectId: "storefront", chatId: "job" };
  const d = daemon([
    ev(EV.ionHeard, { text: "Check the cart." }),
    ev(EV.toolStarted, { toolId: "a", name: "ion_start_thread", kind: "mcp" }, "turn"),
    ev(EV.ionSaid, { text: "I started one chat.", card: { kind: "threads", threads: [thread] } }, "turn"),
    ev(EV.ionSaid, { text: "The cart passed.", card: { kind: "projectReport", ...thread } }),
  ]);
  const { container } = show(d, false);
  expect(screen.getByText("The cart passed.").closest(".bi")).toBeTruthy();
  expect(container.querySelector(".ion-route")).toBeNull();
  const work = screen.getByRole("button", { name: /^Worked/ });
  fireEvent.click(work);
  expect(container.querySelectorAll(".ion-route")).toHaveLength(2);
  expect(container.querySelectorAll(".work")).toHaveLength(1);
  expect(container.querySelector(".work .ws")).toBeTruthy();
  fireEvent.click(work);
  expect(container.querySelector(".ion-route")).toBeNull();
});

// Tour, Dec 17. Independent workers can return the same one-line acknowledgement.
it("keeps distinct jobs visible and hides a replay of the same request and source", () => {
  const d = daemon(
    ["cart", "cart", "docs"].map((chatId) =>
      ev(EV.ionSaid, {
        text: "Tests passed.",
        card: { kind: "projectReport", chatId, projectId: "storefront", answerId: chatId + "-request" },
      }),
    ),
  );
  const { container } = show(d, false);
  expect([...container.querySelectorAll(".bi")].map((b) => b.textContent)).toEqual([
    "Tests passed.",
    "Tests passed.",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Worked" }));
  expect(screen.getAllByRole("group", { name: "Project report source" })).toHaveLength(3);
});

// Native tour, Dec 17. Background jobs were answering a different user turn.
it("keeps background reports in Worked even when a user speaks before completion", () => {
  const thread = { projectId: "storefront", chatId: "worker" };
  const routine = { ...thread, chatId: "morning" };
  const d = daemon([
    ev(EV.ionSaid, { text: "From ion: Verify checkout.", card: { kind: "threads", threads: [thread] } }),
    ev(EV.ionSaid, {
      text: "Morning check started.",
      notice: true,
      card: { kind: "threads", threads: [routine] },
    }),
    ev(EV.ionHeard, { text: "Which project?" }),
    ev(EV.ionSaid, { text: "Storefront." }),
    ev(EV.ionSaid, { text: "Done.", card: { kind: "projectReport", ...thread } }),
    ev(EV.ionSaid, { text: "Morning results.", card: { kind: "projectReport", ...routine } }),
  ]);
  const { container } = show(d, false);
  expect([...container.querySelectorAll(".bi")].map((b) => b.textContent)).toEqual(["Storefront."]);
  fireEvent.click(screen.getAllByRole("button", { name: /^Worked/ }).at(-1)!);
  expect(screen.getByText("Done.")).toBeTruthy();
  expect(screen.getByText("Morning results.")).toBeTruthy();
});

// Dec 17, 2026: Chief's GitHub call was blocked before it ran, leaving no work to inspect.
it.each(["live", "history"])("shows a denied call as Chief's only work (%s)", (mode) => {
  const summary = "GitHub via Codex · list repositories";
  const reason = "Use Ion’s GitHub connection.";
  const decision = { requestId: "gate", by: "policy", summary, reason };
  const heard = ev(EV.ionHeard, { text: "Count the repositories." });
  const denied = ev(EV.approvalResolved, { ...decision, decision: "deny" }, "turn");
  const end =
    mode === "live" ? ev(EV.ionSaid, { text: "I couldn’t check." }, "turn") : ev(EV.ionTurnEnded, {}, "turn");
  end.ts = "2026-11-19T10:00:03.000Z";
  const d = daemon(mode === "live" ? [heard] : [heard, denied, end]);
  show(d, false, { ...ion, ionId: "chief" });
  if (mode === "live") {
    d.emit(ev(EV.approvalResolved, { ...decision, decision: "allow" }, "turn"));
    d.emit(denied);
    d.emit(end);
  }
  expect(screen.queryByText(reason)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Worked for 3s" }));
  expect(screen.getByText(summary).closest(".w-err")).toBeTruthy();
  expect(screen.getByText(reason)).toBeTruthy();
});

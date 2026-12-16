// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import { EV, type ChatInfo, type IonEvent } from "@ion/schema";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Chats } from "./Chats.js";

afterEach(cleanup);

const chat = (chatId: string, projectId: string): ChatInfo => ({
  chatId,
  title: chatId,
  projectId,
  branch: `ion/${chatId}`,
  archived: false,
  lastRunStatus: "done",
  lastActivityAt: "2026-11-18T10:00:00.000Z",
  preview: null,
  by: null,
});
const changed = { files: [{ path: "a.ts", added: 1, removed: 0, patch: "@@ -0,0 +1 @@\n+x\n" }] };
/** ion's answers: these chats, and changes only in chats named in `withChanges`. */
const reply =
  (chats: ChatInfo[], withChanges: string[] = []) =>
  async (cmd: string, a?: { chatId?: string }) => {
    if (cmd === "chats.list") return chats;
    if (cmd !== "chat.diff") return [];
    return withChanges.includes(a?.chatId ?? "") ? changed : { files: [] };
  };

const client = (chats: ChatInfo[], withChanges: string[] = []) =>
  ({
    call: vi.fn(reply(chats, withChanges)),
    subscribe: vi.fn(async () => () => {}),
  }) as unknown as IonClient;

// Plan 08: the lab's new chat and plain chat.
describe("Chats", () => {
  it("opens a new chat as the lab's .empty: its heading and the big message box", () => {
    const { container } = render(<Chats client={client([])} openId={null} setOpenId={() => {}} />);
    expect(container.querySelector(".empty h3")?.textContent).toBe("What are we working on?");
    expect(container.querySelector(".empty .cbox.big")).not.toBeNull();
  });

  // Security review: a plain chat can still change files, so its panel is closed, not gone.
  // The user, 2026-11-18: the side panel starts closed, even when a chat has changes; once you open it, it stays
  // open as you switch chats.
  it("keeps the side panel closed until you open it, then open across chats", async () => {
    const c = client([chat("a", "storefront"), chat("b", "storefront")], ["a", "b"]);
    const { container, rerender } = render(<Chats client={c} openId="a" setOpenId={() => {}} />);
    await screen.findAllByText("a");
    // Native tour, 2026-12-03: a long routing reason squeezed the title with Changes open.
    expect(container.querySelector(".chat .head .title")?.getAttribute("title")).toBe("a");
    await waitFor(() => expect(c.call).toHaveBeenCalledWith("chat.diff", { chatId: "a" }));
    expect(container.querySelector(".tools")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show changes" }));
    // Native tour, 2026-12-03: Changes covered the conversation below a shared header at 900 px.
    const workspace = await screen.findByRole("complementary", { name: "Changes" });
    const conversation = screen.getByRole("main");
    expect(workspace.parentElement).toBe(conversation.parentElement);
    expect(conversation.contains(screen.getByRole("button", { name: "Hide changes" }))).toBe(true);
    rerender(<Chats client={c} openId="b" setOpenId={() => {}} />);
    await waitFor(() => expect(container.querySelector(".tools")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Hide changes" }));
    expect(screen.queryByRole("complementary", { name: "Changes" })).toBeNull();
  });

  // December 5: reviewers share one avatar strip and keep individual activity and results.
  it("groups eight distinct avatars and opens the exact subagent result after reopening", async () => {
    const c = client([chat("a", "storefront"), chat("b", "storefront")]);
    const start = { phase: "started", name: "Reviewer", harness: "opencode" };
    const events = [
      { ...start, id: "s1", task: "Review totals", requestedModel: "configured-model" },
      { ...start, id: "s2", task: "Review refunds", requestedModel: "old-model" },
      { id: "s2", phase: "model", model: "reported-model" },
      ...Array.from({ length: 6 }, (_, i) => ({ ...start, id: `s${i + 3}`, task: `Check case ${i + 3}` })),
      { id: "s1", phase: "tool", name: "Grep" },
      { id: "s2", phase: "activity", activity: "thinking" },
      { id: "s2", phase: "tool", name: "Read", toolId: "read-2", summary: "refund.mjs" },
      { id: "s2", phase: "activity", activity: "working" },
      { id: "s2", phase: "reply", text: "I found the fixture." },
      { id: "s2", phase: "tool", name: "List" },
      { id: "s2", phase: "reply", text: "A cent off" },
      { id: "s2", phase: "finished", status: "done", findings: "A cent off" },
      { id: "s1", phase: "finished", status: "failed", reason: "Time limit" },
      { id: "s3", phase: "activity", activity: "thinking" },
      { id: "s4", phase: "tool", name: "Read" },
      { id: "s4", phase: "activity", activity: "working" },
      { id: "s5", phase: "activity", activity: "replying" },
    ];
    vi.mocked(c.subscribe).mockImplementation(async (filter, onEvent) => {
      if (filter.chatId === "a") {
        events.forEach((data, i) =>
          onEvent({
            v: 1,
            chatId: "a",
            runId: "r1",
            type: EV.subagentUpdated,
            data,
            id: String(i),
            seq: i,
            ts: "2026-11-18T10:00:00.000Z",
            origin: "daemon",
          } as IonEvent),
        );
      }
      return () => {};
    });
    const load = (id: string) => <Chats client={c} openId={id} setOpenId={() => {}} />;
    const { rerender } = render(load("a"));
    const strip = await screen.findByRole("group", { name: "Subagents in this run" });
    const links = within(strip).getAllByRole("button", { name: /^Open Reviewer/ });
    expect(links).toHaveLength(8);
    expect(new Set(links.map((b) => b.querySelector("rect")?.getAttribute("fill"))).size).toBe(8);
    expect(
      new Set(links.map((b) => [...b.querySelectorAll("rect")].map((r) => r.getAttribute("width")).join(",")))
        .size,
    ).toBe(8);
    expect(links[1]?.querySelector("svg")?.getAttribute("data-activity")).toBe("done");
    expect(links[2]?.querySelector("svg")?.getAttribute("data-activity")).toBe("thinking");
    expect(links[3]?.querySelector("svg")?.getAttribute("data-activity")).toBe("working");
    expect(links[4]?.getAttribute("aria-label")).toBe("Open Reviewer, Replying");
    fireEvent.click(links[1]!);
    expect(screen.getByRole("tab", { name: "Subagents" }).getAttribute("aria-selected")).toBe("true");
    const panel = screen.getByRole("tabpanel", { name: "Subagents" });
    const avatars = within(panel).getByRole("group", { name: "Choose subagent" });
    const selected = within(avatars).getByRole("button", { pressed: true });
    expect(selected).toBe(document.activeElement);
    expect(within(panel).getByText("A cent off")).toBeTruthy();
    expect(within(panel).getByText("Review refunds")).toBeTruthy();
    expect(within(panel).getByText(/reported-model/)).toBeTruthy();
    expect(within(panel).queryByText(/old-model/)).toBeNull();
    expect(within(panel).getByRole("heading", { name: "Subagents" }).parentElement).toBe(
      avatars.parentElement,
    );
    const work = within(panel).getByRole("button", { name: /^Worked$/ });
    expect(work.getAttribute("aria-expanded")).toBe("false");
    expect(within(panel).queryByText("Read")).toBeNull();
    fireEvent.click(work);
    expect(work.getAttribute("aria-expanded")).toBe("true");
    expect(within(panel).getByText("Read")).toBeTruthy();
    expect(within(panel).getByText("refund.mjs")).toBeTruthy();
    expect(within(panel).getByText("List")).toBeTruthy();
    expect(within(panel).getByText("Thought for 1s")).toBeTruthy();
    expect(within(panel).getByText("I found the fixture.")).toBeTruthy();
    expect(within(panel).queryByText("Grep")).toBeNull();
    expect(within(panel).queryByText("Time limit")).toBeNull();

    rerender(load("b"));
    await waitFor(() => expect(screen.queryByText("A cent off")).toBeNull());
    rerender(load("a"));
    const reopened = await screen.findByRole("group", { name: "Subagents in this run" });
    fireEvent.click(within(reopened).getAllByRole("button", { name: /^Open Reviewer/ })[0]!);
    expect(screen.getByText("Time limit")).toBeTruthy();
    expect(screen.getByText(/Requested configured-model/)).toBeTruthy();
    expect(screen.queryByText("A cent off")).toBeNull();
  });

  // Commit review, 2026-11-29: a project's Always can be taken back from any chat in it, a new one with no worktree
  // or an archived one included: its panel opens with just what's allowed.
  it("a chat with no worktree still has a panel when something is allowed for it", async () => {
    const lines = [
      {
        key: "agent:opencode@storefront",
        who: "opencode",
        kind: "agent",
        op: "write",
        target: "/x",
        shown: "/x",
        scope: "project",
      },
    ];
    const old = { ...chat("a", "storefront"), branch: null, archived: true };
    const answers: Record<string, unknown> = { "chats.list": [old], "chat.allowed": lines };
    const call = vi.fn(async (cmd: string) => answers[cmd] ?? []);
    const c = { call, subscribe: vi.fn(async () => () => {}) } as unknown as IonClient;
    const { container } = render(<Chats client={c} openId="a" setOpenId={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show changes" }));
    await waitFor(() => expect(container.querySelector(".tools .alw")).not.toBeNull());
  });

  it("makes a project, renames and archives chats through ion", async () => {
    const c = client([chat("a", "storefront")]);
    const { container } = render(<Chats client={c} openId={null} setOpenId={() => {}} />);
    await screen.findAllByText("a");
    expect(container.querySelector(".shead")).toBeTruthy();
    // The user, 2026-11-29: projects are added from the sidebar's +.
    fireEvent.click(screen.getByRole("button", { name: "Add project" }));
    fireEvent.click(screen.getByRole("button", { name: "New project" }));
    const box = screen.getByLabelText("Project name");
    fireEvent.change(box, { target: { value: "billing" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(c.call).toHaveBeenCalledWith("project.create", { name: "billing" });
    fireEvent.click(screen.getByRole("button", { name: "More for a" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    expect(c.call).toHaveBeenCalledWith("chat.archive", { chatId: "a" });
  });
  // UX tour: a new chat showed nothing while ion made it; your message and a starting word show at once.
  it("shows your message at once in a new chat while ion makes it", async () => {
    const c = client([]);
    const fake = {
      id: "fake",
      label: "Fake",
      installed: true,
      signedIn: true,
      models: [],
      defaultModel: null,
    };
    vi.mocked(c.call).mockImplementation(async (cmd: string) => {
      if (cmd === "harnesses.list") return [fake];
      if (cmd === "ask") return new Promise(() => {});
      return [];
    });
    const { container } = render(<Chats client={c} openId={null} setOpenId={() => {}} />);
    // The user, 2026-11-24: a new chat you picked nothing for is on Automatic.
    await waitFor(() => expect(container.querySelector(".bpill")?.textContent).toBe("Automatic"));
    const box = screen.getByLabelText("Message");
    fireEvent.change(box, { target: { value: "Fix the totals" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(container.querySelector(".msgs .u")?.textContent).toBe("Fix the totals");
    expect(container.querySelector(".msgs .pending")).not.toBeNull();
  });

  // Review of #34, 2026-11-23: a private chat could only be made from the CLI. A new chat's head has Don't remember
  // (the lab's ghost); on, the first message goes with noMemory.
  it("starts a chat you don't remember", async () => {
    const c = client([]);
    const fake = {
      id: "fake",
      label: "Fake",
      installed: true,
      signedIn: true,
      models: [],
      defaultModel: null,
    };
    vi.mocked(c.call).mockImplementation(async (cmd: string) => {
      if (cmd === "harnesses.list") return [fake];
      if (cmd === "ask") return new Promise(() => {});
      return [];
    });
    const { container } = render(<Chats client={c} openId={null} setOpenId={() => {}} />);
    // The user, 2026-11-24: a new chat you picked nothing for is on Automatic.
    await waitFor(() => expect(container.querySelector(".bpill")?.textContent).toBe("Automatic"));
    const ghost = screen.getByRole("button", { name: "Don't remember" });
    expect(ghost.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(ghost);
    expect(ghost.getAttribute("aria-pressed")).toBe("true");
    const box = screen.getByLabelText("Message");
    fireEvent.change(box, { target: { value: "Keep this between us" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() =>
      expect(c.call).toHaveBeenCalledWith(
        "ask",
        expect.objectContaining({ text: "Keep this between us", noMemory: true }),
      ),
    );
  });
});

function newClient(firstRun: boolean) {
  const agent = {
    id: "fake",
    label: "Fake",
    installed: true,
    signedIn: true,
    models: [],
    defaultModel: null,
  };
  const call = vi.fn(async (cmd: string) => {
    if (cmd === "start.status") return { firstRun, agents: [] };
    if (cmd === "projects.list") return [{ id: "shop", path: "/test/shop", starred: false }];
    if (cmd === "harnesses.list") return [agent];
    if (cmd === "ask") return { chatId: "sent" };
    return [];
  });
  return { ...client([]), call } as unknown as IonClient;
}
// Dec 16 UX review: the first status response arrived after someone started typing.
it("keeps text typed before the first status resolves", async () => {
  const client = newClient(true);
  render(<Chats client={client} openId={null} setOpenId={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "My first question" } });
  await screen.findByText("Start here");
  expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("My first question");
});

// Dec 16 UX review: Settings used the sidebar project instead of the composer, and lost the draft.
it.each([true, false])(
  "restores the selected project and draft after Settings (onboarding %s)",
  async (firstRun) => {
    const client = newClient(firstRun);
    const onContext = vi.fn();
    const view = <Chats client={client} onContext={onContext} openId={null} setOpenId={vi.fn()} />;
    const first = render(view);
    await screen.findByRole("option", { name: "shop" });
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "shop" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Shop draft" } });
    expect(onContext).toHaveBeenLastCalledWith("shop");
    first.unmount();
    render(view);
    await screen.findByRole("option", { name: "shop" });
    expect((screen.getByLabelText("Project") as HTMLSelectElement).value).toBe("shop");
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Shop draft");
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "default" } });
    expect(onContext).toHaveBeenLastCalledWith("chief");
  },
);

// Dec 16 UX review: session drafts must not leak between clients or survive a send.
it("clears submitted drafts and keeps unsent text in its own session", async () => {
  const c = newClient(false);
  const sent = vi.fn();
  const view = <Chats client={c} openId={null} setOpenId={sent} />;
  const first = render(view);
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Private text" } });
  first.unmount();
  const other = render(<Chats client={newClient(false)} openId={null} setOpenId={vi.fn()} />);
  expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("");
  other.unmount();
  const next = render(view);
  await waitFor(() => expect((screen.getByLabelText("Send") as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByLabelText("Send"));
  await waitFor(() => expect(sent).toHaveBeenCalledWith("sent"));
  next.unmount();
  render(view);
  expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("");
});

// Dec 16 UX review: a project draft briefly appeared and became editable while another chat opened.
it("never displays a new chat draft while loading a different chat", () => {
  const c = newClient(false);
  const first = render(<Chats client={c} openId={null} setOpenId={vi.fn()} />);
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Shop only" } });
  first.unmount();
  render(<Chats client={c} openId="other" setOpenId={vi.fn()} />);
  expect(screen.queryByDisplayValue("Shop only")).toBeNull();
});

// Dec 16 UX review: a choice without text still determines where App Builder opens.
it("keeps a project selection across Settings even before typing", async () => {
  const onContext = vi.fn();
  const view = <Chats client={newClient(false)} openId={null} setOpenId={vi.fn()} onContext={onContext} />;
  const first = render(view);
  await screen.findByRole("option", { name: "shop" });
  fireEvent.change(screen.getByLabelText("Project"), { target: { value: "shop" } });
  first.unmount();
  render(view);
  await screen.findByRole("option", { name: "shop" });
  expect(onContext).toHaveBeenLastCalledWith("shop");
});

// Dec 16 UX review: a reply disappeared when opening Settings to inspect a Connected App.
it("restores unsent replies in the original chat only", async () => {
  const c = client([chat("a", "shop"), chat("b", "docs")]);
  const view = (id: string) => <Chats client={c} openId={id} setOpenId={vi.fn()} />;
  const first = render(view("a"));
  fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "A draft" } });
  first.unmount();
  const next = render(view("b"));
  expect(((await screen.findByLabelText("Message")) as HTMLTextAreaElement).value).toBe("");
  next.rerender(view("a"));
  expect(((await screen.findByLabelText("Message")) as HTMLTextAreaElement).value).toBe("A draft");
});

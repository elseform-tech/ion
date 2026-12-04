// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import { EV, type ChatInfo, type IonEvent } from "@ion/schema";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

  it("opens the exact subagent result from chat and restores both after reopening", async () => {
    const c = client([chat("a", "storefront"), chat("b", "storefront")]);
    const start = { phase: "started", name: "Reviewer", harness: "opencode" };
    const events = [
      { ...start, id: "s1", task: "Review totals" },
      { ...start, id: "s2", task: "Review refunds" },
      { id: "s2", phase: "finished", status: "done", findings: "A cent off" },
      { id: "s1", phase: "finished", status: "failed", reason: "Time limit" },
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
    const links = await screen.findAllByRole("button", { name: "Open Reviewer" });
    fireEvent.click(links[1]!);
    expect(screen.getByRole("tab", { name: "Subagents" }).getAttribute("aria-selected")).toBe("true");
    const result = screen.getByText("A cent off").closest("details");
    expect(result?.open).toBe(true);
    expect(result?.querySelector("summary")).toBe(document.activeElement);
    expect(screen.getByText("Time limit").closest("details")?.open).toBe(false);

    rerender(load("b"));
    await waitFor(() => expect(screen.queryByText("A cent off")).toBeNull());
    rerender(load("a"));
    fireEvent.click((await screen.findAllByRole("button", { name: "Open Reviewer" }))[0]!);
    expect(screen.getByText("Time limit").closest("details")?.open).toBe(true);
    expect(screen.getByText("A cent off").closest("details")?.open).toBe(false);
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

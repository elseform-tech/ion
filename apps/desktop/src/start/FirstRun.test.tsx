// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import { ApiCallError } from "@ion/client/browser";
import type { AgentStep, ChatInfo, HarnessInfo, ProjectInfo } from "@ion/schema";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Chats } from "../chats/Chats.js";
import { Composer } from "../chats/Composer.js";
import { AgentSteps } from "./AgentSteps.js";
import { FirstAnswer } from "./FirstAnswer.js";
import { FirstRun } from "./FirstRun.js";
import { AddFolder } from "./PickFolder.js";
import { clearToasts, Toasts } from "../toast.js";

afterEach(() => {
  cleanup();
  clearToasts();
});

const agent = (o: Partial<HarnessInfo> & { id: string; label: string }): HarnessInfo => ({
  installed: false,
  signedIn: false,
  models: [],
  defaultModel: null,
  ...o,
});
const opencode = agent({ id: "opencode", label: "opencode", install: "npm i -g opencode-ai" });
const grok = agent({
  id: "grok-build",
  label: "Grok Build",
  installed: true,
  install: "npm i -g @xai-official/grok",
  signIn: { command: "grok login", inApp: true },
});
const ready = { ...grok, signedIn: true };

const chat = (chatId: string, projectId: string, at: string): ChatInfo => ({
  chatId,
  title: chatId,
  projectId,
  branch: `ion/${chatId}`,
  archived: false,
  lastRunStatus: "done",
  lastActivityAt: at,
  preview: null,
  by: null,
});

/** ion: a first run or not, these agents, projects and chats; every other call answers nothing. */
function ion(o: {
  firstRun: boolean;
  steps?: AgentStep[];
  harnesses?: HarnessInfo[];
  projects?: ProjectInfo[];
  chats?: ChatInfo[];
}) {
  const call = vi.fn(async (cmd: string, _a?: unknown): Promise<unknown> => {
    if (cmd === "start.status")
      return {
        agents: o.steps ?? [],
        projects: o.projects?.length ?? 0,
        chats: o.chats?.length ?? 0,
        firstRun: o.firstRun,
      };
    if (cmd === "harnesses.list") return o.harnesses ?? [ready];
    if (cmd === "projects.list") return o.projects ?? [];
    if (cmd === "chats.list") return o.chats ?? [];
    if (cmd === "settings.get") return {};
    return [];
  });
  return { call, subscribe: vi.fn(async () => () => {}) } as unknown as IonClient & { call: typeof call };
}

// Plan 21 (the user, 2026-11-22: "if that makes the product even easier to use even for beginners"). Plan 21 audit,
// 2026-11-23: a brand-new ion opened on an empty chat box in ion's empty `default` project, with no sign of which
// agents were ready and no way to add your own folder from the app.
describe("the first run", () => {
  it("first run shows only with no projects and no chats", async () => {
    render(<Chats client={ion({ firstRun: true })} openId={null} setOpenId={() => {}} />);
    expect(await screen.findByRole("heading", { name: "Start here" })).toBeTruthy();
    expect(screen.getByLabelText("Message")).toBeTruthy();
    // Three first messages; one fills the box.
    fireEvent.click(screen.getByRole("button", { name: "Make a small tip calculator web page" }));
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe(
      "Make a small tip calculator web page",
    );
    // The tour, 2026-11-23: focus stayed on the picked message, so Enter picked it again instead of sending.
    expect(document.activeElement).toBe(screen.getByLabelText("Message"));
  });

  it("an existing user never sees it", async () => {
    const c = ion({ firstRun: false, chats: [chat("a", "default", "2026-11-18T10:00:00.000Z")] });
    render(<Chats client={c} openId={null} setOpenId={() => {}} />);
    await waitFor(() => expect(c.call).toHaveBeenCalledWith("start.status", {}));
    expect(screen.queryByRole("heading", { name: "Start here" })).toBeNull();
    expect(screen.getByRole("heading", { name: "What are we working on?" })).toBeTruthy();
  });
});

// Plan 21 audit, 2026-11-23: with no agent ready, Send stayed grey with no reason, and the agent picker said only "Not
// installed", with no way to install one.
// The user, 2026-11-29: ion has its own projects folder, so the first run is the message box: the first chat is in
// No project, and a folder of yours is added from the sidebar's +.
describe("the first run has no folder step", () => {
  it("shows no folder step, and the first chat goes in No project", async () => {
    const c = ion({ firstRun: true });
    render(<Chats client={c} openId={null} setOpenId={() => {}} />);
    await screen.findByRole("heading", { name: "Start here" });
    expect(screen.queryByText("Pick a folder")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Folder" })).toBeNull();
    // An agent is ready: the box is all there is.
    expect(screen.queryByText("Your agents")).toBeNull();
    expect((screen.getByRole("combobox", { name: "Project" }) as HTMLSelectElement).value).toBe("default");
  });

  // Tour, 2026-11-29: a folder opened from the sidebar's + during the first run left the box on No project.
  it("a folder you open meanwhile is where the first chat goes", async () => {
    const projects = [{ id: "tip-calc", path: "/f/tip-calc", starred: false }];
    render(
      <FirstRun
        client={ion({ firstRun: true, projects })}
        harnesses={[ready]}
        projects={projects}
        here="tip-calc"
        onReload={() => {}}
        onSent={() => {}}
      />,
    );
    const pill = screen.getByRole("combobox", { name: "Project" }) as HTMLSelectElement;
    expect(pill.value).toBe("tip-calc");
    expect(pill.closest("label")?.className).toBe("pill q");
  });

  it("keeps your agents while none is ready", async () => {
    render(
      <Chats
        client={ion({ firstRun: true, harnesses: [opencode, grok] })}
        openId={null}
        setOpenId={() => {}}
      />,
    );
    expect(await screen.findByText("Your agents")).toBeTruthy();
    expect(screen.queryByText("Pick a folder")).toBeNull();
  });
});

describe("your agents on the first run", () => {
  // Review of Plan 21 Task 2, 2026-11-23: the app worked out each agent's step itself (a copy of the daemon's); the
  // rows come from start.status now.
  it("an agent that isn't signed in shows its sign-in command", async () => {
    const steps: AgentStep[] = [
      { id: "opencode", label: "opencode", state: "install", command: "npm i -g opencode-ai" },
      { id: "grok-build", label: "Grok Build", state: "signIn", command: "grok login", inApp: true },
    ];
    const c = ion({ firstRun: true, steps });
    const bare = [{ ...opencode, install: undefined }, grok] as HarnessInfo[];
    render(<AgentSteps client={c} harnesses={bare} />);
    expect(await screen.findByText("grok login")).toBeTruthy();
    expect(screen.getByText("Sign in:")).toBeTruthy();
    // ion can run Grok's own sign-in (Plan 20/#35): its button, beside the command to copy.
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.getByText("npm i -g opencode-ai")).toBeTruthy();
    expect(screen.getByText("Install:")).toBeTruthy();
  });

  // The tour, 2026-11-23: while a fresh ion read its agents (30 s for opencode), "Your agents" was an empty box.
  it("says it's checking while the agents are read, never an empty box", () => {
    const { container } = render(<AgentSteps client={ion({ firstRun: true })} harnesses={[]} />);
    expect(screen.getByText("Checking your agents")).toBeTruthy();
    expect(container.querySelector(".fagents")).toBeNull();
  });

  // #65's screenshots (the user, 2026-11-29): the list showed "Checking" rows while the agents were read, then went
  // once one was ready. Until every check settles there's only the quiet spinner; then only agents that aren't ready.
  it("shows only the spinner while any agent is still checked, then only the agents that aren't ready", async () => {
    const checking: AgentStep[] = [
      { id: "opencode", label: "opencode", state: "install", command: "npm i -g opencode-ai" },
      { id: "grok-build", label: "Grok Build", state: "checking" },
    ];
    const first = render(
      <AgentSteps client={ion({ firstRun: true, steps: checking })} harnesses={[opencode]} />,
    );
    await waitFor(() => expect(screen.getByText("Checking your agents")).toBeTruthy());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("npm i -g opencode-ai")).toBeNull();
    expect(screen.queryByText("Checking")).toBeNull();
    first.unmount();
    const settled: AgentStep[] = [
      { id: "opencode", label: "opencode", state: "install", command: "npm i -g opencode-ai" },
      { id: "codex", label: "Codex", state: "ready" },
    ];
    render(<AgentSteps client={ion({ firstRun: true, steps: settled })} harnesses={[opencode]} />);
    expect(await screen.findByText("npm i -g opencode-ai")).toBeTruthy();
    expect(screen.queryByText("Codex")).toBeNull();
    expect(screen.queryByText("Ready")).toBeNull();
  });

  it("Check again reads every agent again now", async () => {
    const c = ion({ firstRun: true });
    const onReload = vi.fn();
    render(<AgentSteps client={c} harnesses={[opencode]} onReload={onReload} />);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(c.call).toHaveBeenCalledWith("start.status", { fresh: true }));
    await waitFor(() => expect(onReload).toHaveBeenCalled());
  });

  // Dec 17, user: no setup panel or synthetic reply when providers are unavailable.
  it("shows a quiet provider status beside the draft", () => {
    const c = ion({
      firstRun: false,
      steps: [
        { id: "opencode", label: "opencode", state: "install", command: "npm i -g opencode-ai" },
        { id: "grok-build", label: "Grok Build", state: "signIn", command: "grok login", inApp: true },
      ],
    });
    render(
      <Composer
        client={c}
        harnesses={[opencode, grok]}
        to={{ projectId: null }}
        running={null}
        onSent={() => {}}
      />,
    );
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hello" } });
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);
    // User, Dec 18: a provider warning left the user stranded.
    const open = vi.fn();
    window.addEventListener("ion:open-settings", open, { once: true });
    fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Set up an agent" }));
    expect(open.mock.calls[0]?.[0].detail).toEqual({ kind: "page", page: "agents" });
    expect(screen.queryByText("Check again")).toBeNull();
    expect((screen.getByLabelText("Message") as HTMLTextAreaElement).value).toBe("hello");
  });
});

// Plan 21 audit, 2026-11-23: the app couldn't add your own folder, and new chats went to ion's empty `default`.
describe("your folder", () => {
  // Review of Plan 21 Task 2, 2026-11-23 (a security scan, HIGH): git was set up without asking. ion asks first, says
  // it's working while it does, and says how many files went in and that some were left out. Plan 21 Task 6 tour
  // (2026-11-28): once done, "Set up git here: …" read like the question again; it says it's done ("Git set up: …").
  it("picking a non-git folder sets up git and says so, once you say yes", async () => {
    let done: (v: unknown) => void = () => {};
    const add = vi.fn((_path: string, confirm?: boolean) =>
      confirm
        ? new Promise((r) => {
            done = r;
          })
        : Promise.reject(new ApiCallError("confirm", "Set up git here? ion makes a first commit of 2 files")),
    );
    const onAdded = vi.fn();
    render(
      <>
        <AddFolder add={add as never} onAdded={onAdded} />
        <Toasts />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open a folder" }));
    const box = screen.getByRole("textbox", { name: "Folder" });
    fireEvent.change(box, { target: { value: "/Users/me/tip-calc" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await screen.findByText("Set up git here? ion makes a first commit of 2 files")).toBeTruthy();
    expect(onAdded).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Set up git" }));
    expect(await screen.findByText("Setting up git…")).toBeTruthy();
    expect(add).toHaveBeenLastCalledWith("/Users/me/tip-calc", true);
    done({ id: "tip-calc", path: "/Users/me/tip-calc", starred: false, gitSetUp: { files: 2, left: 1 } });
    expect(
      await screen.findByText(
        "Git set up: 2 files in its first commit, 1 left out (secrets, dependencies, build output, big files)",
      ),
    ).toBeTruthy();
    expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ id: "tip-calc" }));
  });

  // The tour, review of Plan 21 Task 2, 2026-11-23: in the project menu, the git-setup line never showed: the path box
  // came back in its place.
  it("the sidebar's Open a folder says what it set up, in a toast", async () => {
    const add = vi.fn((_p: string, confirm?: boolean) =>
      confirm
        ? Promise.resolve({ id: "big", path: "/b", starred: false, gitSetUp: { files: 1, left: 2 } })
        : Promise.reject(new ApiCallError("confirm", "Set up git here? ion makes a first commit of 1 file")),
    );
    render(
      <>
        <AddFolder add={add as never} onAdded={() => {}} />
        <Toasts />
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open a folder" }));
    const box = screen.getByRole("textbox", { name: "Folder" });
    fireEvent.change(box, { target: { value: "/b" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.click(await screen.findByRole("button", { name: "Set up git" }));
    expect(
      await screen.findByText(
        "Git set up: 1 file in its first commit, 2 left out (secrets, dependencies, build output, big files)",
      ),
    ).toBeTruthy();
  });

  // The user, 2026-11-29: a new chat starts where you are: on All projects, No project (said in words, as you didn't
  // pick it); inside a project in the sidebar, that project (a folder icon, its name on hover).
  it("a new chat starts in the project the sidebar shows, else No project", async () => {
    const projects = [
      { id: "default", path: "/p/default", starred: false },
      { id: "shop", path: "/p/shop", starred: false },
      { id: "site", path: "/p/site", starred: false },
    ];
    const chats = [
      chat("a", "shop", "2026-11-18T10:00:00.000Z"),
      chat("b", "site", "2026-11-19T10:00:00.000Z"),
    ];
    render(<Chats client={ion({ firstRun: false, projects, chats })} openId={null} setOpenId={() => {}} />);
    const pill = () => screen.getByRole("combobox", { name: "Project" }) as HTMLSelectElement;
    await waitFor(() => expect(pill().value).toBe("default"));
    expect(pill().closest("label")?.className).toBe("pill");
    // Into shop in the sidebar: the new chat is there, quiet.
    fireEvent.click(await screen.findByRole("button", { name: "All projects" }));
    fireEvent.click(
      within(document.querySelector(".pml") as HTMLElement).getByRole("button", { name: "shop" }),
    );
    await waitFor(() => expect(pill().value).toBe("shop"));
    expect(pill().closest("label")?.className).toBe("pill q");
    expect(pill().closest("label")?.title).toBe("shop");
    // Still yours to change.
    fireEvent.change(pill(), { target: { value: "site" } });
    expect(pill().value).toBe("site");
  });

  it("a follow-up has no project pill: a chat's project is fixed once it starts", async () => {
    const chats = [chat("a", "shop", "2026-11-18T10:00:00.000Z")];
    const projects = [{ id: "shop", path: "/p/shop", starred: false }];
    render(<Chats client={ion({ firstRun: false, chats, projects })} openId="a" setOpenId={() => {}} />);
    await screen.findByLabelText("Message");
    expect(screen.queryByRole("combobox", { name: "Project" })).toBeNull();
  });
});

// Review of Plan 21 Task 2, 2026-11-23: the "ion keeps notes" line showed on every visit to your only chat, and to
// people upgrading with one chat. It shows once, after a first run's first answer.
describe("after the first answer", () => {
  it("the memory line shows once: it goes when you leave the chat", async () => {
    const onSeen = vi.fn();
    const { unmount } = render(<FirstAnswer client={ion({ firstRun: false })} onSeen={onSeen} />);
    expect(await screen.findByText("ion keeps notes as you work")).toBeTruthy();
    expect(onSeen).not.toHaveBeenCalled();
    unmount();
    expect(onSeen).toHaveBeenCalledTimes(1);
  });

  it("an existing user with one chat never sees it", async () => {
    const chats = [chat("a", "shop", "2026-11-18T10:00:00.000Z")];
    const projects = [{ id: "shop", path: "/p/shop", starred: false }];
    render(<Chats client={ion({ firstRun: false, chats, projects })} openId="a" setOpenId={() => {}} />);
    await screen.findAllByText("a");
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("ion keeps notes as you work")).toBeNull();
  });
});

// Dec 16 UX review: a late onboarding response or sign-in replaced the whole composer and its draft.
it("keeps the active draft, project and access while agents become ready", async () => {
  const projects = [{ id: "shop", path: "/test/shop", starred: false }];
  const props = {
    projects,
    client: ion({ firstRun: true, projects }),
    here: null,
    onReload: vi.fn(),
    onSent: vi.fn(),
  };
  const page = render(<FirstRun {...props} harnesses={[grok]} />);
  const box = screen.getByLabelText("Message") as HTMLTextAreaElement;
  fireEvent.change(box, { target: { value: "Review shipping" } });
  fireEvent.change(screen.getByLabelText("Project"), { target: { value: "shop" } });
  fireEvent.change(screen.getByLabelText("Access"), { target: { value: "full" } });
  page.rerender(<FirstRun {...props} harnesses={[ready]} />);
  expect(screen.getByLabelText("Message")).toBe(box);
  expect(box.value).toBe("Review shipping");
  expect((screen.getByLabelText("Project") as HTMLSelectElement).value).toBe("shop");
  expect((screen.getByLabelText("Access") as HTMLSelectElement).value).toBe("full");
});

// Dec 16 UX review: failed checks spun forever, with identical Copy controls.
it("reports an agent check failure and recovers when checked again", async () => {
  const client = ion({
    firstRun: true,
    steps: [{ id: "opencode", label: "opencode", state: "install", command: "install" }],
  });
  client.call.mockRejectedValueOnce(new Error("offline"));
  render(<AgentSteps client={client} harnesses={[opencode]} />);
  expect(await screen.findByRole("alert")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Check again" }));
  expect(await screen.findByRole("button", { name: "Copy opencode install command" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

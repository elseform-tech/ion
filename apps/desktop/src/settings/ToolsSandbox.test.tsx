// @vitest-environment jsdom
import type { IonClient } from "@ion/client/browser";
import type { SandboxAllowed } from "@ion/schema";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sandbox } from "./ToolsSandbox.js";

// The user, 2026-11-29: Settings shows what you let past ion's sandbox (Always), per thing, item by item, each taken
// back with one click (the lab: Settings → Tools → Sandbox).

afterEach(cleanup);

const LIST: SandboxAllowed[] = [
  {
    key: "hook:h1@shop",
    name: "Log",
    kind: "hook",
    project: "shop",
    items: [{ op: "write", target: "/Users/me/logs/hook.log", text: "write to ~/logs/hook.log" }],
  },
  {
    key: "agent:opencode@shop",
    name: "opencode",
    kind: "agent",
    project: "shop",
    items: [
      {
        op: "write",
        target: "/Users/me/.cache/opencode/x",
        text: "write to an agent's settings (~/.cache/opencode/x)",
      },
      { op: "exec", target: "/usr/local/bin/tf", text: "start /usr/local/bin/tf" },
    ],
  },
];

function client(list: SandboxAllowed[]) {
  let now = list;
  const call = vi.fn(async (cmd: string, args?: { key: string; item?: { op: string; target: string } }) => {
    if (cmd === "tools.sandboxAllowed") return now;
    if (cmd === "tools.keepInSandbox") {
      now = now
        .map((x) =>
          x.key === args?.key ? { ...x, items: x.items.filter((i) => i.target !== args?.item?.target) } : x,
        )
        .filter((x) => x.items.length);
      return { ok: true };
    }
    throw new Error(cmd);
  });
  return { call, client: { call } as unknown as IonClient };
}

describe("Settings → Tools → Sandbox", () => {
  it("lists each thing by kind and project, item by item", async () => {
    render(<Sandbox client={client(LIST).client} />);
    const log = (await screen.findByText("Log", { selector: ".tname" })).closest(".trow") as HTMLElement;
    expect(within(log).getByText("shop")).toBeTruthy();
    expect(within(log).getByTitle("Hook")).toBeTruthy();
    expect(within(log).getByText("write to ~/logs/hook.log")).toBeTruthy();
    const oc = screen.getByText("opencode", { selector: ".tname" }).closest(".trow") as HTMLElement;
    expect(within(oc).getByTitle("Agent")).toBeTruthy();
    expect(within(oc).getAllByRole("listitem")).toHaveLength(2);
  });

  it("takes back one item with a click; the list reads again", async () => {
    const c = client(LIST);
    render(<Sandbox client={c.client} />);
    fireEvent.click(await screen.findByRole("button", { name: "Take back: start /usr/local/bin/tf" }));
    await waitFor(() =>
      expect(c.call).toHaveBeenCalledWith("tools.keepInSandbox", {
        key: "agent:opencode@shop",
        item: { op: "exec", target: "/usr/local/bin/tf" },
      }),
    );
    await waitFor(() => expect(screen.queryByText("start /usr/local/bin/tf")).toBeNull());
    expect(screen.getByText("write to an agent's settings (~/.cache/opencode/x)")).toBeTruthy();
  });

  it("says plainly when nothing is allowed", async () => {
    render(<Sandbox client={client([]).client} />);
    expect(await screen.findByText("Nothing allowed")).toBeTruthy();
  });
});

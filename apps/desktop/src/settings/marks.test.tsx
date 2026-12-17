// @vitest-environment jsdom
import { ApiCallError } from "@ion/client/browser";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCallError } from "../callError.js";
import { ErrorLine, HeadMark, Mark } from "./marks.js";

// The user, 2026-11-29: messages lingered in Settings and made it noisy; a state that needs you is an icon with its
// words on hover, and an error from something you did goes once that works again or you close it.
afterEach(cleanup);

describe("Mark", () => {
  it("is an icon with its words on hover and to a screen reader, not a line of text", () => {
    const { container } = render(<Mark kind="key" text="Needs a key: API_KEY" />);
    const mark = screen.getByRole("img", { name: "Needs a key: API_KEY" });
    expect(mark.getAttribute("title")).toBe("Needs a key: API_KEY");
    expect(container.textContent).toBe("");
  });

  // Security review, 2026-11-29: a mark is reachable by Tab, its words shown on focus as well as on hover.
  it("is focusable, and carries its words for focus", () => {
    render(<Mark kind="changed" text="Changed: review it" />);
    const mark = screen.getByRole("img", { name: "Changed: review it" });
    expect(mark.tabIndex).toBe(0);
    expect(mark.getAttribute("data-tip")).toBe("Changed: review it");
    mark.focus();
    expect(document.activeElement).toBe(mark);
  });

  // Security review, 2026-11-29: a state that lowers protection is never a muted icon alone.
  it("keeps a short visible word in the warning style for a state that lowers protection", () => {
    render(
      <Mark
        kind="outside"
        text="Not sandboxed: its chats run without the OS sandbox"
        label="Not sandboxed"
      />,
    );
    const mark = screen.getByRole("img", { name: /^Not sandboxed/ });
    expect(mark.textContent).toBe("Not sandboxed");
    expect(mark.className).toContain("w");
    expect(mark.className).not.toContain("q");
  });

  it("puts every line on a header's one marker, once each, and nothing when all is well", () => {
    const { container, rerender } = render(
      <HeadMark lines={["a.md: bad header", "b.md: bad header", "a.md: bad header"]} />,
    );
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(screen.getByRole("img").getAttribute("title")).toBe("a.md: bad header\nb.md: bad header");
    rerender(<HeadMark lines={[]} />);
    expect(container.textContent).toBe("");
    expect(screen.queryByRole("img")).toBeNull();
  });
});

/** A control whose call fails or works, as Settings' rows have them. */
function Control({ calls }: { calls: Promise<unknown>[] }) {
  const [error, run, clear] = useCallError();
  return (
    <>
      <button type="button" onClick={() => run(calls.shift()!)}>
        Turn on
      </button>
      <ErrorLine error={error} onClear={clear} />
    </>
  );
}

describe("ErrorLine", () => {
  it("clears when the action next works", async () => {
    const calls = [Promise.reject(new ApiCallError("invalid", "Can't reach it")), Promise.resolve(1)];
    render(<Control calls={calls} />);
    await act(async () => fireEvent.click(screen.getByText("Turn on")));
    expect(screen.getByRole("alert").textContent).toContain("Can't reach it");
    await act(async () => fireEvent.click(screen.getByText("Turn on")));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("clears on its close button", async () => {
    render(<Control calls={[Promise.reject(new ApiCallError("invalid", "Can't reach it"))]} />);
    await act(async () => fireEvent.click(screen.getByText("Turn on")));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

// Dec 17: real macOS -25293 persisted although the login keychain reported unlocked.
it("offers only a fixed private Terminal unlock on Keychain denial", () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  try {
    const onClear = vi.fn();
    const { rerender } = render(<ErrorLine error="Login expired" onClear={onClear} />);
    expect(screen.queryByRole("button", { name: "Copy unlock command" })).toBeNull();
    rerender(
      <ErrorLine
        error="macOS denied Keychain access. Unlock the login keychain in Keychain Access and retry."
        onClear={onClear}
      />,
    );
    expect(screen.getByText(/only in Terminal/)).toBeTruthy();
    const denied = "macOS denied Keychain access. Unlock the login keychain in Keychain Access and retry.";
    rerender(<ErrorLine error={"Remote: " + denied} onClear={onClear} />);
    expect(screen.queryByRole("button", { name: "Copy unlock command" })).toBeNull();
    rerender(<ErrorLine error={"GitHub authorized Ion. " + denied} onClear={onClear} />);
    expect(screen.getByText(/only in Terminal/)).toBeTruthy();
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Copy unlock command" }));
    expect(writeText).toHaveBeenCalledWith(
      'security unlock-keychain "$HOME/Library/Keychains/login.keychain-db"',
    );
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(onClear).not.toHaveBeenCalled();
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

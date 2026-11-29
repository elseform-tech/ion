// @vitest-environment jsdom
import { ApiCallError } from "@ion/client/browser";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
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

  it("puts every line on a header's one marker, once each, and nothing when all is well", () => {
    const { container, rerender } = render(<HeadMark lines={["a.md: bad header", "b.md: bad header", "a.md: bad header"]} />);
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

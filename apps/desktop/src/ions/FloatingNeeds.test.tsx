// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FloatingNeeds } from "./FloatingNeeds.js";

// Native review, Dec 16: expanding Needs you changed width, and the fixed pin covered messages.
const view = (open = true) => (
  <div className="needs-host">
    <FloatingNeeds open={open}>
      <button type="button" className="pins">
        Open chat
      </button>
    </FloatingNeeds>
  </div>
);
const move = () => screen.getByRole("button", { name: "Move Needs you" });
const size = () => screen.getByRole("button", { name: "Resize Needs you" });
const key = (node: HTMLElement, key: string) => fireEvent.keyDown(node, { key });
const panel = () => move().parentElement!.style;

function setup() {
  let resize = () => {};
  let width = 900;
  let height = 600;
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => width);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => height);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(160);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  const result = render(view());
  return {
    ...result,
    shrink: () =>
      act(() => {
        width = 322;
        height = 220;
        resize();
      }),
  };
}

afterEach(() => {
  key(move(), "Home");
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps the pin centered until moved, then fits the chat after a sidebar opens", () => {
  const { shrink } = setup();
  expect(panel().width).toBe("640px");
  expect(panel().left).toBe("130px");
  expect(panel().maxHeight).toBe("360px");
  move().focus();
  key(move(), "ArrowRight");
  key(move(), "ArrowDown");
  expect(panel().left).toBe("146px");
  expect(panel().top).toBe("28px");
  expect(document.activeElement).toBe(move());
  shrink();
  expect(panel().width).toBe("298px");
  expect(panel().left).toBe("12px");
  expect(panel().maxHeight).toBe("132px");
});

it("remembers resized geometry across collapse and remount, and resets both axes", () => {
  const { rerender, unmount } = setup();
  key(size(), "ArrowLeft");
  key(size(), "ArrowDown");
  expect(panel().height).toBe("176px");
  rerender(view(false));
  expect(panel().height).toBe("");
  key(size(), "ArrowDown");
  expect(panel().width).toBe("624px");
  unmount();
  render(view());
  expect(panel().width).toBe("624px");
  expect(panel().height).toBe("176px");
  fireEvent.doubleClick(size());
  expect(panel().width).toBe("640px");
  expect(panel().height).toBe("");
});

it("captures only the active pointer, clamps drags and releases on cancellation", () => {
  setup();
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      pointerId: number;
      constructor(type: string, init: PointerEventInit) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
      }
    },
  );
  const grip = move();
  grip.setPointerCapture = vi.fn();
  const from = { pointerId: 1, clientX: 200, clientY: 40 };
  fireEvent.pointerDown(grip, from);
  expect(grip.setPointerCapture).toHaveBeenCalledWith(1);
  fireEvent.pointerMove(grip, { ...from, pointerId: 2, clientX: 300 });
  expect(panel().left).toBe("130px");
  fireEvent.pointerMove(grip, { ...from, clientX: 1000, clientY: 900 });
  expect(panel().left).toBe("248px");
  expect(panel().top).toBe("428px");
  fireEvent.pointerCancel(grip, from);
  fireEvent.pointerMove(grip, from);
  expect(panel().top).toBe("428px");
  key(grip, "Home");
  expect(panel().top).toBe("12px");
  const edge = size();
  edge.setPointerCapture = vi.fn();
  fireEvent.pointerDown(edge, from);
  fireEvent.pointerMove(edge, { ...from, clientX: 230, clientY: 80 });
  fireEvent.pointerUp(edge, from);
  expect(panel().width).toBe("670px");
  expect(panel().height).toBe("200px");
});

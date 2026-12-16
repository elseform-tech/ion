import { GripVertical, Maximize2 } from "@ion/design-system";
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

type Box = { left: number; top: number; width: number; height: number };
type Size = { width: number; height: number; measured: number };
type Preference = Partial<Box>;
type Action = "move" | "resize";
const positions = new WeakMap<Document, Preference>();
const margin = 12;
const fit = (value: number, min: number, max: number) => Math.min(Math.max(min, value), Math.max(0, max));

function geometry(pref: Preference, host: Size, open: boolean) {
  const width = fit(pref.width ?? 640, 240, host.width - 2 * margin);
  const left = fit(pref.left ?? (host.width - width) / 2, margin, host.width - width - margin);
  const limit = Math.max(0, host.height - 2 * margin);
  const fixed = open && pref.height !== undefined;
  const maxHeight = open && !fixed ? Math.min(limit, host.height * 0.6) : limit;
  const height = fixed ? fit(pref.height ?? 0, 148, limit) : Math.min(maxHeight, host.measured);
  const top = fit(pref.top ?? margin, margin, host.height - height - margin);
  const box = { left, top, width, height };
  return { box, style: { ...box, maxHeight, height: fixed ? height : undefined } };
}

function usePanelSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0, measured: 0 });
  useLayoutEffect(() => {
    const node = ref.current;
    const host = node?.parentElement;
    if (!node || !host) return;
    const measure = () =>
      setSize({ width: host.clientWidth, height: host.clientHeight, measured: node.offsetHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, size };
}

type Frame = { box: Box; pref: Preference; open: boolean; host: Size };
function change(frame: Frame, action: Action, dx: number, dy: number): Preference {
  const { pref, box, open, host } = frame;
  if (action === "move") {
    const { left, top } = geometry({ ...pref, left: box.left + dx, top: box.top + dy }, host, open).box;
    return { ...pref, left, top };
  }
  const next = { ...pref, left: box.left, top: box.top };
  if (dx) next.width = fit(box.width + dx, 240, host.width - box.left - margin);
  if (dy && open) next.height = fit(box.height + dy, 148, host.height - box.top - margin);
  return next;
}

const keys = new Map<string, [number, number]>([
  ["ArrowLeft", [-16, 0]],
  ["ArrowRight", [16, 0]],
  ["ArrowUp", [0, -16]],
  ["ArrowDown", [0, 16]],
]);
type GripProps = { action: Action; frame: Frame; save: (value: Preference) => void };
type Drag = { id: number; x: number; y: number; frame: Frame };

function Grip({ action, frame, save }: GripProps) {
  const drag = useRef<Drag | null>(null);
  const start = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || drag.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, frame };
  };
  const update = (e: PointerEvent) => {
    const from = drag.current;
    if (from?.id !== e.pointerId) return;
    save(change(from.frame, action, e.clientX - from.x, e.clientY - from.y));
  };
  const stop = (e: PointerEvent) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };
  const keyboard = (e: KeyboardEvent) => {
    const delta = keys.get(e.key);
    if (!delta && e.key !== "Home") return;
    e.preventDefault();
    e.stopPropagation();
    save(delta ? change(frame, action, ...delta) : {});
  };
  const label = action === "move" ? "Move Needs you" : "Resize Needs you";
  const hint = "Drag or use arrow keys. Double-click or press Home to reset.";
  return (
    <button
      type="button"
      className={`needs-${action}`}
      aria-label={label}
      aria-description={hint}
      title={`${label}. ${hint}`}
      onPointerDown={start}
      onPointerMove={update}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onKeyDown={keyboard}
      onDoubleClick={() => save({})}
    >
      {action === "move" ? <GripVertical /> : <Maximize2 />}
    </button>
  );
}

/** Keep only the user's preferred geometry. Narrow sidebars can temporarily constrain the rendered box. */
export function FloatingNeeds({ open, children }: { open: boolean; children: ReactNode }) {
  const { ref, size } = usePanelSize();
  const [pref, setPref] = useState<Preference>(() => positions.get(document) ?? {});
  const save = (next: Preference) => {
    positions.set(document, next);
    setPref(next);
  };
  const { box, style } = geometry(pref, size, open);
  const frame = { box, pref, open, host: size };
  return (
    <div ref={ref} className={open ? "floating-needs" : "floating-needs mini"} style={style}>
      <Grip action="move" frame={frame} save={save} />
      {children}
      <Grip action="resize" frame={frame} save={save} />
    </div>
  );
}

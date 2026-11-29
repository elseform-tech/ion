import { Check } from "@ion/design-system";
import { useEffect, useState, useSyncExternalStore } from "react";

/**
 * Confirmations (the user, 2026-11-29: nothing should linger in Settings): "Saved", "Copied", "Added" as a small toast
 * at the window's edge that fades after about 3 s (kept while the pointer is on it), at most three at once, never a
 * line in the page. Any part of the app calls `toast`; the window shows them once, in `Toasts`.
 */

/** How long a toast stays once the pointer isn't on it. */
export const TOAST_MS = 3000;
/** The most on screen at once: a fourth pushes the oldest out. */
const MOST = 3;

type Item = { id: number; text: string; n: number };

let items: Item[] = [];
let next = 1;
const listeners = new Set<() => void>();
const changed = () => {
  for (const l of listeners) l();
};

/** Says `text` in a toast; the same text already showing starts its time again instead of showing twice. */
export function toast(text: string): void {
  const same = items.find((t) => t.text === text);
  items = same
    ? items.map((t) => (t === same ? { ...t, n: t.n + 1 } : t))
    : [...items, { id: next++, text, n: 0 }].slice(-MOST);
  changed();
}

const dismiss = (id: number) => {
  items = items.filter((t) => t.id !== id);
  changed();
};

/** Copies `text` and says so (a clipboard that refuses says nothing). */
export function copy(text: string): void {
  void navigator.clipboard?.writeText(text).then(
    () => toast("Copied"),
    () => {},
  );
}

/** Every toast gone (tests). */
export function clearToasts(): void {
  items = [];
  changed();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** One toast: its time runs while the pointer isn't on it. */
function Toast({ t }: { t: Item }) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => dismiss(t.id), TOAST_MS);
    return () => clearTimeout(timer);
  }, [held, t.id, t.n]);
  return (
    <div className="toast" onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}>
      <Check />
      {t.text}
    </div>
  );
}

/** The window's toasts, at its bottom right edge; read out politely. */
export function Toasts() {
  const list = useSyncExternalStore(subscribe, () => items);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <Toast key={t.id} t={t} />
      ))}
    </div>
  );
}

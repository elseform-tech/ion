import { ChevronDown, ChevronUp, CircleHelp, CornerDownLeft, PenLine, Repeat } from "@ion/design-system";
import { plainText } from "@ion/schema";
import { type KeyboardEvent, type RefObject, useEffect, useRef, useState } from "react";
import { hit } from "../hotkeys.js";
import { Rich } from "./Rich.js";

/** One option: its label, its trade-off if given, and whether it is recommended. */
export type QOption = { label: string; consequence?: string; recommended?: boolean };
export type QPick = { choice: number } | { text: string };

type Props = {
  question: string;
  options: QOption[];
  /** It takes your own words: a "Type here…" field under the options (never ion's sandbox or a call it stopped). */
  typed?: boolean;
  /** What would run (a call's input, a server's command): data, in mono, 3 lines until clicked. */
  detail?: string | null;
  /** One muted line under the question (an ion's note, the project). */
  note?: string;
  /** Targets in the question only your click may allow: drawn in the warning colour. */
  risky?: ReadonlySet<string>;
  /** Keeping the answer for the project (an agent's question): a toggle by the question. */
  keep?: { label: string; on: boolean; set: (on: boolean) => void };
  busy?: boolean;
  error?: string | null;
  /** "window": number keys work anywhere (the chat's box: the message box is locked); "focus": only inside it. */
  keys: "window" | "focus";
  /** Esc and the chevron fold it to one line (the chat's box). */
  collapsible?: boolean;
  onPick: (p: QPick) => void;
};

/** A key that types into a field, where the box leaves it alone. */
const editable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/**
 * Choosing by keyboard (the user, 2026-11-30): a number's first press arms its option, the second confirms it; arrows
 * move the armed one and Enter confirms it.
 */
function useArm(count: number, pick: (i: number) => void, rows: RefObject<(HTMLButtonElement | null)[]>) {
  const [armed, setArmed] = useState<number | null>(null);
  const arm = (i: number) => {
    setArmed(i);
    rows.current[i]?.focus();
  };
  // Tabbing away must leave Enter to the focused control (including expandable details).
  const isArmed = (i: number) => armed === i && document.activeElement === rows.current[i];
  const press = (i: number) => (isArmed(i) ? pick(i) : arm(i));
  const move = (by: number) => {
    if (armed !== null) arm((armed + by + count) % count);
    else arm(by > 0 ? 0 : count - 1);
  };
  const confirm = () => {
    if (armed === null || !isArmed(armed)) return false;
    pick(armed);
    return true;
  };
  return { armed, press, move, confirm };
}

type Keys = ReturnType<typeof useArm> & { open: boolean; fold: (() => void) | null; count: number };

const ARROWS: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };

/** What a key does to the box: true when it took the key. */
function onBoxKey(e: globalThis.KeyboardEvent | KeyboardEvent, k: Keys): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || !k.open) return false;
  if (e.key === "Escape") {
    k.fold?.();
    return k.fold !== null;
  }
  return !editable(e.target) && choiceKey(e.key, hit("answer", e), k);
}

/** A number, an arrow or Enter, on the open box's options: true when it took the key. */
function choiceKey(key: string, digit: boolean, k: Keys): boolean {
  const n = digit ? Number(key) : 0;
  if (n > 0 && n <= k.count) k.press(n - 1);
  else if (ARROWS[key]) k.move(ARROWS[key]);
  else if (key === "Enter") return k.confirm();
  else return false;
  return true;
}

/** The chat's box takes keys from anywhere, first (Esc folds it before the double Esc that stops the run counts). */
function useWindowKeys(on: boolean, k: Keys, box: RefObject<HTMLDivElement | null>) {
  const keys = useRef(k);
  keys.current = k;
  useEffect(() => {
    if (!on) return;
    const h = (e: globalThis.KeyboardEvent) => {
      const outside = e.target instanceof Node && !box.current?.contains(e.target);
      if ((outside && editable(e.target)) || !onBoxKey(e, keys.current)) return;
      e.preventDefault();
    };
    document.addEventListener("keydown", h, true);
    return () => document.removeEventListener("keydown", h, true);
  }, [on, box]);
}

/** Your own words, sent with Enter. */
function TypeHere({ busy, onSend }: { busy: boolean; onSend: (text: string) => void }) {
  const [own, setOwn] = useState("");
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.stopPropagation();
    e.preventDefault();
    if (own.trim() && !busy) onSend(own.trim());
  };
  return (
    <label className="qtype">
      <PenLine aria-hidden="true" />
      <input
        aria-label="Your own answer"
        placeholder="Type here…"
        value={own}
        disabled={busy}
        onChange={(e) => setOwn(e.target.value)}
        onKeyDown={onKey}
      />
      <CornerDownLeft className="k" aria-hidden="true" />
    </label>
  );
}

/** What would run: in mono, 3 lines until clicked. */
function Detail({ text }: { text: string }) {
  const [full, setFull] = useState(false);
  return (
    <div
      className={`qdetail${full ? "" : " clamp"}`}
      role="button"
      tabIndex={0}
      aria-expanded={full}
      onClick={() => setFull(!full)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setFull(!full)}
    >
      {text}
    </div>
  );
}

/** One numbered option with a label, a trade-off, and the recommendation. */
function Option(p: {
  o: QOption;
  i: number;
  state: "armed" | "chosen" | "";
  busy: boolean;
  pick: (i: number) => void;
  set: (el: HTMLButtonElement | null) => void;
}) {
  const cls = ["qopt", p.o.recommended ? "recd" : "", p.state].filter(Boolean).join(" ");
  return (
    <li>
      <button ref={p.set} type="button" className={cls} disabled={p.busy} onClick={() => p.pick(p.i)}>
        <span className="n">{p.i + 1}</span>
        <span className="lab">
          {p.o.label}
          {p.o.recommended && <span className="rec">Recommended</span>}
        </span>
        {p.o.consequence && <span className="why">{p.o.consequence}</span>}
      </button>
    </li>
  );
}

/** The head: the question mark, the question (never scrolled or cut while open), Always, and fold. */
function Head(p: Props & { open: boolean; setOpen: (v: boolean) => void }) {
  return (
    <div className="qhead">
      <CircleHelp aria-hidden="true" />
      <p className="qtext" title={p.open ? undefined : plainText(p.question)}>
        <Rich text={p.question} {...(p.risky ? { risky: p.risky } : {})} />
      </p>
      {p.keep && p.open && (
        <button
          type="button"
          className={`ib${p.keep.on ? " on" : ""}`}
          aria-label={p.keep.label}
          title={p.keep.label}
          aria-pressed={p.keep.on}
          onClick={() => p.keep!.set(!p.keep!.on)}
        >
          <Repeat />
        </button>
      )}
      {p.collapsible && (
        <button
          type="button"
          className="ib"
          aria-label={p.open ? "Collapse" : "Expand"}
          aria-expanded={p.open}
          onClick={() => p.setOpen(!p.open)}
        >
          {p.open ? <ChevronDown /> : <ChevronUp />}
        </button>
      )}
    </div>
  );
}

/**
 * A question waiting on you (the user, 2026-11-30), the same in a chat and in ion chief's thread: a question mark,
 * the question in plain sentences with its highlights, numbered options with their trade-offs, and a
 * "Type here…" field when it takes your own words. Click an option, or press its number twice; arrows and Enter;
 * Esc folds the chat's box to one line.
 */
export function QuestionBox(p: Props) {
  const [open, setOpen] = useState(true);
  const [chosen, setChosen] = useState<number | null>(null);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const pick = (i: number) => {
    if (p.busy) return;
    setChosen(i);
    p.onPick({ choice: i + 1 });
  };
  const arm = useArm(p.options.length, pick, rows);
  const fold = p.collapsible ? () => setOpen(false) : null;
  const k: Keys = { ...arm, open, fold, count: p.options.length };
  useWindowKeys(p.keys === "window", k, box);
  const shown = p.error ? null : chosen;
  const stateOf = (i: number) => {
    if (i !== (shown ?? arm.armed)) return "";
    return shown === null ? "armed" : "chosen";
  };
  return (
    <div
      ref={box}
      className={`qbox${open ? "" : " shut"}`}
      role="group"
      aria-label="Question"
      onKeyDown={p.keys === "focus" ? (e) => onBoxKey(e, k) && e.preventDefault() : undefined}
    >
      <Head {...p} open={open} setOpen={setOpen} />
      {open && p.note && <div className="qnote">{p.note}</div>}
      {open && p.detail && <Detail text={p.detail} />}
      {open && (
        <ul className="qopts">
          {p.options.map((o, i) => (
            <Option
              key={`${i}-${o.label}`}
              {...{ o, i, pick, state: stateOf(i), busy: Boolean(p.busy) }}
              set={(el) => {
                rows.current[i] = el;
              }}
            />
          ))}
        </ul>
      )}
      {open && p.typed && <TypeHere busy={Boolean(p.busy)} onSend={(text) => p.onPick({ text })} />}
      {p.error && <div className="quiet">{p.error}</div>}
    </div>
  );
}

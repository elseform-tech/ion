import {
  Ban,
  CircleAlert,
  CircleArrowUp,
  FileDiff,
  GitCompare,
  Hourglass,
  Info,
  KeyRound,
  Lock,
  LogIn,
  type LucideIcon,
  ShieldCheck,
  ShieldOff,
  Unplug,
  X,
} from "@ion/design-system";

/**
 * Settings kept quiet (the user, 2026-11-29: "some message often just linger on the setting which can make the
 * settings noisy, and perhaps using icons with hover message would be nicer"). Three kinds, one rule each:
 * - a confirmation is a toast (`toast.tsx`), never a line here;
 * - an error from something you just did sits by its control (`ErrorLine`) until that works or you close it;
 * - a state that needs you is an icon on its row (`Mark`), its words on hover and to a screen reader.
 */

/** Each state's icon. */
const ICON = {
  key: KeyRound,
  signIn: LogIn,
  changed: FileDiff,
  update: CircleArrowUp,
  unreachable: Unplug,
  unchecked: Lock,
  cantRun: Ban,
  stale: Hourglass,
  differs: GitCompare,
  outside: ShieldOff,
  checked: ShieldCheck,
  info: Info,
  alert: CircleAlert,
} satisfies Record<string, LucideIcon>;

export type MarkKind = keyof typeof ICON;

/** Quiet marks (what's so, nothing to do) draw muted; the rest in the waiting colour. */
const QUIET: MarkKind[] = ["stale", "info", "checked", "outside"];

/** A state on a row, as an icon: what it means on hover (title) and to a screen reader (its label). */
export function Mark({ kind, text }: { kind: MarkKind; text: string }) {
  const Icon = ICON[kind];
  return (
    <span className={QUIET.includes(kind) ? "mark q" : "mark"} role="img" aria-label={text} title={text}>
      <Icon />
    </span>
  );
}

/** A header's one marker for everything under it that needs you: every line on hover; nothing when all is well. */
export function HeadMark({ lines }: { lines: string[] }) {
  const all = [...new Set(lines.filter(Boolean))];
  if (!all.length) return null;
  return <Mark kind="alert" text={all.join("\n")} />;
}

/**
 * Why something you just did failed, by its control: gone when it next works (the caller's `useCallError` clears it)
 * or when you close it.
 */
export function ErrorLine({ error, onClear }: { error: string | null | undefined; onClear: () => void }) {
  if (!error) return null;
  return (
    <div className="perr x" role="alert">
      <span>{error}</span>
      <button className="ib" type="button" title="Close" aria-label="Close" onClick={onClear}>
        <X />
      </button>
    </div>
  );
}

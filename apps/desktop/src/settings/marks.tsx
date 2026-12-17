import { copy } from "../toast.js";
import {
  Ban,
  CircleAlert,
  Copy,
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
 * - a state that needs you is an icon on its row (`Mark`), its words on hover, on focus and to a screen reader;
 *   one that lowers protection keeps a short visible word in the warning colour.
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
const QUIET: MarkKind[] = ["stale", "info", "checked"];

/**
 * A state on a row, as an icon: what it means on hover (title), on focus (it's reachable by Tab) and to a screen
 * reader (its label). `label`: a state that lowers protection (no sandbox, outside it) also says so in a short word
 * beside the icon, in the warning colour (security review, 2026-11-29: never a muted icon alone).
 */
export function Mark({ kind, text, label }: { kind: MarkKind; text: string; label?: string }) {
  const Icon = ICON[kind];
  let look = QUIET.includes(kind) ? "mark q" : "mark";
  if (label) look = "mark w";
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: its words show on focus for keyboard users
    <span className={look} role="img" aria-label={text} title={text} data-tip={text} tabIndex={0}>
      <Icon />
      {label && <span aria-hidden="true">{label}</span>}
    </span>
  );
}

/** A header's one marker for everything under it that needs you: every line on hover; nothing when all is well. */
export function HeadMark({ lines }: { lines: string[] }) {
  const all = [...new Set(lines.filter(Boolean))];
  if (!all.length) return null;
  return <Mark kind="alert" text={all.join("\n")} />;
}

/** One close for several errors (a call's, and an Open that failed): each cleared. */
export const clearing =
  (...clears: (() => void)[]) =>
  () => {
    for (const c of clears) c();
  };

const denied = "macOS denied Keychain access. Unlock the login keychain in Keychain Access and retry.";
const unlock = 'security unlock-keychain "$HOME/Library/Keychains/login.keychain-db"';

function UnlockLogin() {
  return (
    <span className="unlock-login">
      Already unlocked? Run this command in Terminal. Enter your login keychain password only in Terminal when
      prompted, then retry.
      <span>
        <code>{unlock}</code>
        <button
          type="button"
          className="ib"
          title="Copy unlock command"
          aria-label="Copy unlock command"
          onClick={() => copy(unlock)}
        >
          <Copy />
        </button>
      </span>
    </span>
  );
}

/**
 * Why something you just did failed, by its control: gone when it next works (the caller's `useCallError` clears it)
 * or when you close it.
 */
export function ErrorLine({ error, onClear }: { error: string | null | undefined; onClear: () => void }) {
  if (!error) return null;
  return (
    <div className="perr x" role="alert">
      <span>
        {error}
        {(error === denied || error === "GitHub authorized Ion. " + denied) && <UnlockLogin />}
      </span>
      <button className="ib" type="button" title="Close" aria-label="Close" onClick={onClear}>
        <X />
      </button>
    </div>
  );
}

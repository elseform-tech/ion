/**
 * A question's highlights (the user, 2026-11-30): who or what in bold (`**x**`), a path or a command in a mono pill
 * (a code span, as in Markdown: fenced by a run of backticks longer than any inside it). ion writes its own questions
 * with `bold` and `code`; an agent's Markdown reads the same way. The app draws the parts, the CLI prints them.
 */
export type RichPart = { kind: "text" | "bold" | "code"; text: string };

/** Who or what, in bold. */
export const bold = (s: string): string => `**${s.replace(/\*\*/g, "* *")}**`;

/** A path or a command, as a pill: fenced so any backticks inside stay its own text. */
export function code(s: string): string {
  const longest = Math.max(0, ...(s.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(longest + 1);
  const pad = s.startsWith("`") || s.endsWith("`") ? " " : "";
  return `${fence}${pad}${s}${pad}${fence}`;
}

/** The code span opening at `i` (a run of backticks), and where it ends; null when it never closes. */
function codeAt(s: string, i: number): { text: string; end: number } | null {
  const run = /^`+/.exec(s.slice(i))?.[0] ?? "";
  const close = new RegExp(`(?<!\`)${run}(?!\`)`, "g");
  close.lastIndex = i + run.length;
  const m = close.exec(s);
  if (!m) return null;
  let text = s.slice(i + run.length, m.index);
  if (text.length > 1 && text.startsWith(" ") && text.endsWith(" ") && text.trim()) text = text.slice(1, -1);
  return { text, end: m.index + run.length };
}

/** The bold span opening at `i`, when it closes on the same text with no space just inside. */
function boldAt(s: string, i: number): { text: string; end: number } | null {
  const end = s.indexOf("**", i + 2);
  const text = end > i + 2 ? s.slice(i + 2, end) : "";
  return text && !/^\s|\s$/.test(text) && !text.includes("`") ? { text, end: end + 2 } : null;
}

/** The code or bold span opening at `i`, if one does. */
function spanAt(s: string, i: number): { text: string; end: number } | null {
  if (s[i] === "`") return codeAt(s, i);
  return s.startsWith("**", i) ? boldAt(s, i) : null;
}

/** The text's parts, in order: plain, bold and code. */
export function richParts(s: string): RichPart[] {
  const parts: RichPart[] = [];
  let plain = "";
  let i = 0;
  const flush = () => {
    if (plain) parts.push({ kind: "text", text: plain });
    plain = "";
  };
  while (i < s.length) {
    const span = spanAt(s, i);
    if (!span) {
      const run = s[i] === "`" ? (/^`+/.exec(s.slice(i))?.[0] ?? "`") : s[i]!;
      plain += run;
      i += run.length;
      continue;
    }
    flush();
    parts.push({ kind: s[i] === "`" ? "code" : "bold", text: span.text });
    i = span.end;
  }
  flush();
  return parts;
}

/** The text without its marks. */
export const plainText = (s: string): string =>
  richParts(s)
    .map((p) => p.text)
    .join("");

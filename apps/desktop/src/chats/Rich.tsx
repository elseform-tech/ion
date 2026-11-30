import { richParts } from "@ion/schema";

/**
 * A question's text with its highlights (the user, 2026-11-30): who or what in bold, a path or a command in a mono
 * pill (`risky`: one only your click may allow, in the warning colour). Drawn as text, never as HTML.
 */
export function Rich({ text, risky }: { text: string; risky?: ReadonlySet<string> }) {
  return (
    <>
      {richParts(text).map((p, i) => {
        const key = `${i}-${p.kind}`;
        if (p.kind === "bold") return <b key={key}>{p.text}</b>;
        if (p.kind === "code")
          return (
            <code key={key} className={risky?.has(p.text) ? "risky" : undefined}>
              {p.text}
            </code>
          );
        return <span key={key}>{p.text}</span>;
      })}
    </>
  );
}

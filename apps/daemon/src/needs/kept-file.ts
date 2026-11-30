import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { UserError } from "../api/errors.js";

/** One section of a small JSON file in ion's data folder (`{ "<section>": {…} }`); empty when it can't be read. */
export function readSection<T>(file: string, section: string): Record<string, T> {
  try {
    const v = (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>)[section];
    return v && typeof v === "object" ? (v as Record<string, T>) : {};
  } catch {
    return {};
  }
}

/** Writes the file whole (0600, in a 0700 folder), moved into place. */
export function writeSection(file: string, section: string, value: object): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ [section]: value }, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
}

/** The label you picked, by its number (1-based) or its words; a plain error naming the choices otherwise. */
export function pickedLabel(choices: { label: string }[], pick: number | string): string {
  const label =
    typeof pick === "number"
      ? choices[pick - 1]?.label
      : // "Always" still picks "Always in storefront" (the question box redesign, the user, 2026-11-30).
        (choices.find((c) => c.label === pick) ?? choices.find((c) => c.label.startsWith(`${pick} `)))?.label;
  if (label) return label;
  throw new UserError(
    `Pick ${choices
      .map((c) => c.label)
      .join(", ")
      .replace(/, (\w+)$/, " or $1")}`,
  );
}

/** The open question with this need id, by its key; a plain error when it's already answered. */
export function openWith<T extends { needId: string }>(open: Map<string, T>, needId: string): [string, T] {
  const entry = [...open.entries()].find(([, o]) => o.needId === needId);
  if (!entry) throw new UserError("That's already answered");
  return entry;
}

/** Whether one of these open questions has this need id. */
export const hasNeed = (open: Map<string, { needId: string }>, needId: string): boolean =>
  [...open.values()].some((o) => o.needId === needId);

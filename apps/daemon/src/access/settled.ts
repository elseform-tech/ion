import type { ApprovalRequest } from "@ion/adapter-kit";
import { realish } from "../runs/policy.js";
import { pathsIn, type RuleCtx, under } from "./paths.js";
import type { Verdict } from "./rules.js";

/**
 * A folder made in the project: ordinary work the judge allowed in every eval, settled by rule in Auto so it doesn't
 * spend a judge call (~16k tokens, ~6 s on the chat's path) on it (Plan 22 Task 3, 2026-11-28). A project's tests,
 * build and lint stay with the judge (Task 3 re-review: what they run can't be told from their words).
 */

/** A plain relative path: no shell syntax, no home or absolute path, no climbing out, no dot-folder (`.git/hooks`). */
const PLAIN = /^[\w.\-/@+:,%]+$/;
const plainFolder = (p: string) =>
  PLAIN.test(p) &&
  !p.startsWith("/") &&
  !p.startsWith("-") &&
  !p.split("/").some((s) => s === ".." || s.startsWith("."));

/** `mkdir [-p] <plain relative paths>`. */
const makesFolder = (words: string[]) => {
  const [tool, ...args] = words;
  const paths = args.filter((a) => a !== "-p");
  return tool === "mkdir" && paths.length > 0 && paths.every(plainFolder);
};

/**
 * Auto's settled work: a chain (`&&` only) of folders made in the project, every path inside the worktree (links
 * followed). Any other shell syntax leaves it to the judge. Only Auto asks (`createAccess`), never `ruleFor`, which
 * is also the read-only floor of ions and agent checks (Task 3 review, 2026-11-28).
 */
export function settledFor(req: ApprovalRequest, c: RuleCtx): Verdict | null {
  const command = typeof req.input.command === "string" ? req.input.command : null;
  if (req.kind !== "command" || !command || /[\n\r<>`$(){}*?[\]'"\\|;=~]/.test(command)) return null;
  const parts = command.split("&&").map((p) => p.trim().split(/\s+/));
  if (parts.some((p) => p.some((w) => w.includes("&")) || p[0] === "") || !parts.every(makesFolder))
    return null;
  const inside = pathsIn(req, c).every((p) => c.roots.some((r) => under(p, realish(r))));
  return inside ? { decision: "allow", reason: "Makes a folder in the project" } : null;
}

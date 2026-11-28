import type { ApprovalRequest } from "@ion/adapter-kit";
import { realish } from "../runs/policy.js";
import { pathsIn, type RuleCtx, under } from "./paths.js";
import type { Verdict } from "./rules.js";

/**
 * A project's own tests, build and lint, and a folder made in the project: ordinary work the judge allowed in every
 * eval, and could only allow on the command's words (it never sees the project's scripts). Settled by rules so Auto
 * doesn't spend a judge call (~16k tokens, ~6 s on the chat's path) on them (Plan 22 Task 3, 2026-11-28).
 */
const TASKS = new Set(["test", "tests", "build", "lint", "check", "typecheck", "format", "fmt", "compile"]);
/** The tool, then whether it takes the task directly (`pnpm build`), through `run` (`npm run build`), or both. */
const RUNNERS: Record<string, { direct: boolean; run: boolean }> = {
  npm: { direct: false, run: true },
  pnpm: { direct: true, run: true },
  yarn: { direct: true, run: true },
  bun: { direct: false, run: true },
  make: { direct: true, run: false },
};
const CARGO = new Set(["build", "test", "check", "clippy", "fmt"]);
const GO = new Set(["build", "test", "vet"]);

/** A plain flag ("-q", "--release"): no value tucked in with "=". */
const FLAG = /^--?[\w-]+$/;
/** A plain relative word or path: no shell syntax, no home or absolute path, no climbing out. */
const PLAIN = /^[\w.\-/@+:,%]+$/;
const plainArg = (t: string) =>
  FLAG.test(t) || (PLAIN.test(t) && !t.startsWith("/") && !t.startsWith("-") && !t.split("/").includes(".."));
/** Go's "every package below here". */
const goArg = (t: string) => t === "./..." || plainArg(t);

/** The task a package manager or make is asked to run: `pnpm build`, `npm run build` (null: none it may run). */
function taskOf(r: { direct: boolean; run: boolean }, sub: string, rest: string[]): string | undefined {
  if (sub === "run" && r.run) return rest.shift();
  return r.direct ? sub : undefined;
}

/** pytest's words: plain, and no `-p` (a plugin it would load). */
const pytestArgs = (args: string[]) => args.every(plainArg) && !args.includes("-p");

/** Each tool's check of what follows it. */
const TOOLS: Record<string, (sub: string, rest: string[]) => boolean> = {
  cargo: (sub, rest) => CARGO.has(sub) && rest.every(plainArg),
  go: (sub, rest) => GO.has(sub) && rest.every(goArg),
  pytest: (sub, rest) => pytestArgs([sub, ...rest]),
  python: (sub, rest) => sub === "-m" && rest[0] === "pytest" && pytestArgs(rest.slice(1)),
  python3: (sub, rest) => sub === "-m" && rest[0] === "pytest" && pytestArgs(rest.slice(1)),
};

/** One command of the chain: a project's test, build or lint. */
function projectTask(words: string[]): boolean {
  const [tool, sub, ...rest] = words;
  if (!tool || !sub) return false;
  if (tool === "npm" && (sub === "test" || sub === "t")) return rest.every(plainArg);
  const r = RUNNERS[tool];
  if (r) {
    const task = taskOf(r, sub, rest);
    return !!task && TASKS.has(task) && rest.every(plainArg);
  }
  return TOOLS[tool]?.(sub, rest) ?? false;
}

/** A folder made inside the project: `mkdir [-p] <plain relative paths>`, no dot-folders (`.git/hooks`). */
const makesFolder = (words: string[]) => {
  const [tool, ...args] = words;
  const paths = args.filter((a) => a !== "-p");
  return (
    tool === "mkdir" &&
    paths.length > 0 &&
    paths.every((p) => plainArg(p) && !p.startsWith("-") && !p.split("/").some((s) => s.startsWith(".")))
  );
};

/**
 * Settled by rules: a chain (`&&` only) of a project's tests, build or lint, or of folders made in the project. Any
 * other shell syntax (pipes, `;`, `||`, redirects, `$`, quotes, globs, braces, a background `&`) leaves it to the
 * judge. Null: not settled here.
 */
function settled(req: ApprovalRequest): Verdict | null {
  const command = typeof req.input.command === "string" ? req.input.command : null;
  if (req.kind !== "command" || !command || /[\n\r<>`$(){}*?[\]'"\\|;=~]/.test(command)) return null;
  const parts = command.split("&&").map((p) => p.trim().split(/\s+/));
  if (parts.some((p) => p.some((w) => w.includes("&")) || p[0] === "")) return null;
  if (parts.every(projectTask)) return { decision: "allow", reason: "Runs the project's tests or build" };
  if (parts.every(makesFolder)) return { decision: "allow", reason: "Makes a folder in the project" };
  return null;
}

/**
 * Auto's settled work, naming only paths inside the worktree (links followed). Only Auto asks (`createAccess`): never
 * `ruleFor`, which is also the read-only floor of ions and agent checks (Task 3 review, 2026-11-28: an ion could run
 * a build in your checkout).
 */
export function settledFor(req: ApprovalRequest, c: RuleCtx): Verdict | null {
  const v = settled(req);
  return v && pathsIn(req, c).every((p) => c.roots.some((r) => under(p, realish(r)))) ? v : null;
}

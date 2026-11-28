import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ApprovalRequest } from "@ion/adapter-kit";
import { realish } from "../runs/policy.js";
import { pathsIn, type RuleCtx, under } from "./paths.js";
import type { WaryData } from "./hard.js";
import type { Verdict } from "./rules.js";
import { readStart } from "./scripts.js";

/**
 * A project's own tests, build and lint, and a folder made in the project: ordinary work the judge allowed in every
 * eval, and could only allow on the command's words. Settled by rules so Auto doesn't spend a judge call (~16k tokens,
 * ~6 s on the chat's path) on them (Plan 22 Task 3, 2026-11-28), but only while the files that define what it runs are
 * as the chat found them (`defines`; Task 3 review: a chat could rewrite package.json's test script, then run it).
 */
const TASKS = new Set(["test", "tests", "build", "lint", "check", "typecheck", "format", "fmt", "compile"]);
/** The tool, then whether it takes the task directly (`pnpm build`), through `run` (`npm run build`), or both. */
const RUNNERS: Record<string, { direct: boolean; run: boolean }> = {
  npm: { direct: false, run: true },
  pnpm: { direct: true, run: true },
  yarn: { direct: true, run: true },
  bun: { direct: false, run: true },
};
const CARGO = new Set(["build", "test", "check", "clippy", "fmt"]);
const GO = new Set(["build", "test", "vet"]);

/** A plain flag ("-q", "--release"): no value tucked in with "=". */
const FLAG = /^--?[\w-]+$/;
/** A plain relative word or path: no shell syntax, no home or absolute path, no climbing out. */
const PLAIN = /^[\w.\-/@+:,%]+$/;
const plainArg = (t: string) =>
  FLAG.test(t) || (PLAIN.test(t) && !t.startsWith("/") && !t.startsWith("-") && !t.split("/").includes(".."));

/**
 * Flags that run another program, or read another config or folder (Task 3 review, 2026-11-28): with one, the judge
 * decides. Matched on the flag's start, so `-pNAME` and `-Csub` count too.
 */
const NO_FLAGS: Record<string, RegExp> = {
  pm: /^(--script-shell|--prefix|--userconfig|--globalconfig|--dir|--cwd|-C)/,
  go: /^--?(exec|toolexec|vettool|overlay|modfile|C)/,
  pytest: /^(-p|-c|-o|--confcutdir|--rootdir|--override-ini|--config-file)/,
  cargo: /^(--config|-Z|-C)/,
};
/** make: only flags that change how, never what (jobs, keep going, silent, always make). */
const MAKE_FLAG = /^(-j\d*|-k|-s|-B|-w|--jobs|--keep-going|--silent|--always-make|--print-directory)$/;
const MAKE_TASKS = new Set([...TASKS, "all"]);

type Kind = "pm" | "make" | "cargo" | "go" | "pytest";
/** A part of the chain: what kind of work, and (a package manager's) the script it runs. */
type Task = { kind: Kind; script?: string };

const argsOk = (kind: keyof typeof NO_FLAGS, args: string[]) =>
  args.every((t) => plainArg(t) || (kind === "go" && t === "./...")) &&
  !args.some((t) => NO_FLAGS[kind]!.test(t));

/** A package manager's script: `pnpm build`, `npm run build`, `npm test`. */
function pmTask(tool: string, sub: string, rest: string[]): Task | null {
  const r = RUNNERS[tool]!;
  let script: string | undefined;
  if (tool === "npm" && (sub === "test" || sub === "t")) script = "test";
  else if (sub === "run" && r.run) script = rest.shift();
  else if (r.direct) script = sub;
  return script && TASKS.has(script) && argsOk("pm", rest) ? { kind: "pm", script } : null;
}

/** Each other tool's check of what follows it. */
const TOOLS: Record<string, (sub: string, rest: string[]) => Task | null> = {
  make: (sub, rest) =>
    [sub, ...rest].every((t) => MAKE_FLAG.test(t) || (MAKE_TASKS.has(t) && plainArg(t))) &&
    [sub, ...rest].some((t) => MAKE_TASKS.has(t))
      ? { kind: "make" }
      : null,
  cargo: (sub, rest) => (CARGO.has(sub) && argsOk("cargo", rest) ? { kind: "cargo" } : null),
  go: (sub, rest) => (GO.has(sub) && argsOk("go", rest) ? { kind: "go" } : null),
  pytest: (sub, rest) => (argsOk("pytest", [sub, ...rest]) ? { kind: "pytest" } : null),
  python: (sub, rest) =>
    sub === "-m" && rest[0] === "pytest" ? TOOLS.pytest!(rest[1] ?? "-q", rest.slice(2)) : null,
};
TOOLS.python3 = TOOLS.python!;

/** One command of the chain: a project's test, build or lint. */
function projectTask(words: string[]): Task | null {
  const [tool, sub, ...rest] = words;
  if (!tool || !sub) return null;
  if (RUNNERS[tool]) return pmTask(tool, sub, rest);
  return TOOLS[tool]?.(sub, rest) ?? null;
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

/** The files (git pathspecs) that define what each kind of work runs. */
const DEFINES: Record<Kind, string[]> = {
  pm: [":(glob)**/package.json", "pnpm-workspace.yaml", "turbo.json", "nx.json", "lerna.json"],
  make: ["Makefile", "makefile", "GNUmakefile", ":(glob)**/*.mk"],
  cargo: [":(glob)**/build.rs", ":(glob)**/Cargo.toml", "rust-toolchain", "rust-toolchain.toml"],
  go: ["go.mod", "go.work", ":(glob)**/go.mod"],
  pytest: [":(glob)**/conftest.py", "pytest.ini", "pyproject.toml", "setup.cfg", "setup.py", "tox.ini"],
};

/** A word of a script that names a file in the project: `scripts/t.js`, `./run.sh`. */
const fileWord = (w: string) =>
  /^[\w@./-]+$/.test(w) && (w.includes("/") || /\.(c?m?[jt]s|sh|py|rb|pl)$/.test(w)) && !w.startsWith("/");

/** The files package.json's scripts for these tasks name (and their pre and post scripts), as literal pathspecs. */
function scriptFiles(root: string, scripts: string[]): string[] {
  let all: Record<string, unknown> = {};
  try {
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { scripts?: unknown };
    if (pkg.scripts && typeof pkg.scripts === "object") all = pkg.scripts as Record<string, unknown>;
  } catch {
    return [];
  }
  const named = scripts.flatMap((s) => [s, `pre${s}`, `post${s}`]).map((s) => all[s]);
  const words = named.flatMap((v) => (typeof v === "string" ? v.split(/[\s;&|()<>'"]+/) : []));
  const files = words.filter((w) => fileWord(w) && !w.split("/").includes(".."));
  return [...new Set(files.map((w) => `:(literal)${w.replace(/^\.\//, "")}`))];
}

/** Settled work and the files that define what it runs (none for a folder). */
export type Settled = Verdict & { defines: string[] };

/**
 * Settled by rules: a chain (`&&` only) of a project's tests, build or lint, or of folders made in the project. Any
 * other shell syntax (pipes, `;`, `||`, redirects, `$`, quotes, globs, braces, a background `&`) leaves it to the
 * judge. Null: not settled here.
 */
function settled(req: ApprovalRequest, root: string): Settled | null {
  const command = typeof req.input.command === "string" ? req.input.command : null;
  if (req.kind !== "command" || !command || /[\n\r<>`$(){}*?[\]'"\\|;=~]/.test(command)) return null;
  const parts = command.split("&&").map((p) => p.trim().split(/\s+/));
  if (parts.some((p) => p.some((w) => w.includes("&")) || p[0] === "")) return null;
  if (parts.every(makesFolder))
    return { decision: "allow", reason: "Makes a folder in the project", defines: [] };
  const tasks = parts.map(projectTask);
  if (!tasks.every((t): t is Task => t !== null)) return null;
  const kinds = [...new Set(tasks.map((t) => t.kind))];
  const scripts = tasks.flatMap((t) => (t.script ? [t.script] : []));
  const defines = [
    ...kinds.flatMap((k) => DEFINES[k]),
    ...(scripts.length ? scriptFiles(root, scripts) : []),
  ];
  return { decision: "allow", reason: "Runs the project's tests or build", defines };
}

/**
 * Auto's settled work, naming only paths inside the worktree (links followed). Only Auto asks (`createAccess`): never
 * `ruleFor`, which is also the read-only floor of ions and agent checks (Task 3 review, 2026-11-28: an ion could run
 * a build in your checkout).
 */
export function settledFor(req: ApprovalRequest, c: RuleCtx): Settled | null {
  const root = c.roots[0];
  const v = root ? settled(req, root) : null;
  return v && pathsIn(req, c).every((p) => c.roots.some((r) => under(p, realish(r)))) ? v : null;
}

const SHOWN_FILES = 4;
const SHOWN_BYTES = 32 * 1024;

/**
 * What the judge is shown when the chat changed what a settled command runs: why, and each changed file's start (only
 * a regular file really inside the worktree; another is named, not shown).
 */
export function changedShown(root: string, files: string[]): WaryData {
  const real = realish(root);
  const scripts = files.slice(0, SHOWN_FILES).map((file) => {
    const p = realish(join(root, file));
    const text = under(p, real) ? readStart(p) : null;
    return text === null ? { file } : { file, text: text.slice(0, SHOWN_BYTES) };
  });
  return { reason: "the files that define what it runs changed in this chat", scripts, decoded: [] };
}

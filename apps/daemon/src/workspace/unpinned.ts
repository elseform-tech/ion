/** Package runners that fetch what they run: `npx`, `uvx` and the like, and `pnpm dlx`, `yarn dlx`, `npm exec`. */
const RUNNERS = new Set(["npx", "pnpx", "bunx", "uvx", "pipx"]);
const SUBCOMMANDS: Record<string, string> = { pnpm: "dlx", yarn: "dlx", npm: "exec", bun: "x" };

/** An exact version: `pkg@1.2.3`, `@scope/pkg@1.2.3`, `pkg==1.2.3`. */
const EXACT = /(@|==)\d+\.\d+\.\d+([-+.][\w.]*)?$/;

/**
 * Whether a server runs a package fetched by a runner with no exact version (security review, 2026-11-29): its code
 * can change under the same command line, so letting it out of the sandbox is never remembered.
 */
export function unpinned(command: string, args: string[]): boolean {
  const base = command.split("/").pop() ?? command;
  let rest = args;
  if (SUBCOMMANDS[base] && args[0] === SUBCOMMANDS[base]) rest = args.slice(1);
  else if (!RUNNERS.has(base)) return false;
  return !rest.some((a) => !a.startsWith("-") && EXACT.test(a));
}

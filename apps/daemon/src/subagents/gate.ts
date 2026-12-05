import { type ApprovalRequest, projectRoots, type RunSandbox, withPaths } from "@ion/adapter-kit";
import { meansToRead, ruleFor, type RuleCtx } from "../access/rules.js";
import { isWebNamed } from "../ions/web.js";

export type Verdict = { decision: "allow" | "deny"; reason?: string };

/** Why a subagent's call was refused. */
export const ONLY_READS = "A subagent only reads; the chat's agent makes the changes.";

/**
 * A subagent's call (Plan 27, Review Focus 2): it reads the chat's folder and nothing else. A read or a reading command
 * inside the folder, under Auto's rules, is allowed; a write, any other command, an MCP tool (it has none: no nesting),
 * the web, or a read outside the folder is refused. Nobody is asked: a review never asks you anything.
 */
export function subagentVerdict(req: ApprovalRequest, c: RuleCtx): Verdict {
  if (req.kind === "mcp" || req.kind === "web" || isWebNamed(req))
    return { decision: "deny", reason: ONLY_READS };
  const rule = ruleFor(req, { roots: c.roots, home: c.home, ionDirs: c.ionDirs });
  const reads = meansToRead(req);
  if (rule?.decision === "allow" && reads) return { decision: "allow" };
  const fallback = reads ? "Read a named file or list a folder inside this worktree." : ONLY_READS;
  return { decision: "deny", reason: rule?.decision === "deny" ? (rule.reason ?? fallback) : fallback };
}

/** What a subagent may read: the chat's folder, never your secrets or ion's own files. */
export const subagentRules = (cwd: string, o: { home: string; ionDirs: string[] }): RuleCtx => ({
  roots: projectRoots(cwd),
  home: o.home,
  ionDirs: o.ionDirs,
});

/**
 * A subagent's sandbox (Review Focus 2): a run's, with the chat's folder readable and never writable (wherever it is),
 * so a write the gate missed still fails. The agent's own files (its sessions) are written where its lean start puts
 * them.
 */
export function readOnlyIn(sb: RunSandbox | undefined, cwd: string): RunSandbox | undefined {
  if (!sb) return undefined;
  const kept = withPaths(sb, { read: [cwd], noWrite: [cwd] })!;
  return { ...kept, paths: { ...kept.paths, write: kept.paths.write.filter((w) => w !== cwd) } };
}

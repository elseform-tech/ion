import { readFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { stripControl } from "@ion/schema";
import { frontMatter } from "../skills/find.js";
import type { AgentPart } from "../tools/plugins/index.js";
import { agentHashOf } from "../tools/plugins/parts.js";

/**
 * A plugin's subagent as a run gets it (Plan 27): named after its plugin (`<plugin>-<name>`, so it never passes for one
 * of yours), what its description says (when to call it: the worker reads this), and its text, which is the subagent's
 * own instructions only: never mixed into the worker's (Review Focus 3).
 */
export type Subagent = { name: string; plugin: string; partId: string; description: string; body: string };

/** The most of an agent file ion reads (pr-review-toolkit's largest is 8 KB). */
const MAX_BYTES = 64 * 1024;
const MAX_DESCRIPTION = 1024;
const MAX_NAME = 64;

/** A name every agent takes: lowercase letters, digits and dashes. */
export const agentSlug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .split("-")
    .filter(Boolean)
    .join("-")
    .slice(0, MAX_NAME);

/** One line, its escaped line breaks (`\n` written out, as silent-failure-hunter's) read as spaces, no controls. */
const oneLine = (s: string, max: number) =>
  stripControl(s.replaceAll("\\n", " ").replace(/\s+/g, " ")).trim().slice(0, max);

/** Where the part's file is in ion's copy of its plugin: `<plugins>/<plugin>/copy/agents/…`. */
function placeOf(p: AgentPart): { copy: string; rel: string } | null {
  const mark = `${sep}copy${sep}agents${sep}`;
  const at = p.folder.lastIndexOf(mark);
  if (at < 0) return null;
  const copy = p.folder.slice(0, at + `${sep}copy`.length);
  const rel = p.folder
    .slice(copy.length + 1)
    .split(sep)
    .join("/");
  return join(copy, rel) === p.folder ? { copy, rel } : null;
}

/**
 * The subagent part read for a run: only when the bytes read are what you turned on (its hash, as a plugin skill's),
 * else null, said in the log. Its `model` and `tools` are left out: a subagent runs on the worker's agent and model,
 * and only reads (Review Focus 2).
 */
export function readSubagent(p: AgentPart): Subagent | null {
  const at = placeOf(p);
  let bytes: Buffer | null = null;
  try {
    bytes = at ? readFileSync(p.folder) : null;
  } catch {
    bytes = null;
  }
  const same =
    at && bytes && bytes.length <= MAX_BYTES
      ? agentHashOf({ source: join(dirname(at.copy), "source"), copy: at.copy }, at.rel, bytes) === p.hash
      : false;
  if (!same || !bytes) {
    console.warn(`subagents: ${p.plugin}'s ${p.id} was left out (too big, or not what you turned on)`);
    return null;
  }
  const { fields, body } = frontMatter(bytes.toString("utf8"));
  const own = agentSlug(fields.name ?? "") || agentSlug(basename(p.folder).replace(/\.md$/i, ""));
  return {
    name: agentSlug(`${p.plugin}-${own}`) || "subagent",
    plugin: p.plugin,
    partId: p.id,
    description: oneLine(fields.description ?? "", MAX_DESCRIPTION),
    body: body.trim(),
  };
}

/**
 * The tools a subagent gets where its agent runs it natively (Claude Code's and Grok's names): reading only, whatever
 * its file says (Review Focus 2). It can't run a command, so the worker names the files to review in its task.
 */
export const READ_TOOLS = "Read, Grep, Glob";

/**
 * A subagent's file as an agent's run plugin carries it (`agents/<name>.md`): its name and description (JSON-quoted),
 * read-only tools, the worker's model (`inherit`), then its text as written.
 */
export const subagentMd = (s: Subagent): string =>
  `---\nname: ${s.name}\ndescription: ${JSON.stringify(s.description)}\ntools: ${READ_TOOLS}\nmodel: inherit\n---\n${s.body}\n`;

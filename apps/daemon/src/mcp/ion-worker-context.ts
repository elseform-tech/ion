export function projectTasks(request: string, projects: string[]): { project: string; task: string }[] {
  return request.split("\n").flatMap((line) => {
    const label = line
      .trim()
      .replace(/^(?:[-*+]|\d+[.)])\s+/, "")
      .replaceAll("**", "");
    const colon = label.indexOf(":");
    const project = label.slice(0, colon).trim().toLowerCase();
    const task = label.slice(colon + 1).trim();
    return colon > 0 && task && projects.includes(project) ? [{ project, task }] : [];
  });
}

const READ_ONLY_CONTEXT = /^(?:keep (?:it|this) )?read[- ]only[.!]?$/i;
const NO_CHANGES = /^(?:do not|don['’]t) (?:change|edit|modify) (?:anything|any files)[.!]?$/i;

export function isReadOnlyContext(text: string): boolean {
  return READ_ONLY_CONTEXT.test(text) || NO_CHANGES.test(text);
}

const SHARED_CONTEXT = /^shared (?:context|(?:constraint|limit)s?)\s*:/i;
const SHARED_LIMIT =
  /^for (?:both|all|each) (?:tasks|workers|chats|projects),?\s+(?:keep|do not|don't|only)\b/i;
const NO_EDITS = /^no (?:edits|changes)[.!]?$/i;

export function sharedContext(request: string): string[] {
  return request.split("\n").flatMap((raw) => {
    const line = raw.trim();
    if (SHARED_CONTEXT.test(line) || SHARED_LIMIT.test(line)) return [line];
    // An indented bare constraint may belong to a Markdown list item.
    return raw.startsWith(line) && (NO_EDITS.test(line) || isReadOnlyContext(line)) ? [line] : [];
  });
}

const DELEGATION = "(?:(?:also|and)[ ,]+)?(?:please\\s+)?(?:ask|get|have|tell) (\\S+) to\\b";
export const QUESTION_THEN_DELEGATION = new RegExp(`\\?\\s+${DELEGATION}`, "i");
export const DELEGATION_START = new RegExp(`^${DELEGATION}`, "i");

export const DIRECT_QUESTION =
  /^(?:(?:what|which|where|when|who|why|how)(?:['’]s)? |(?:can|could|would) you (?:tell me|explain|show me) )[^?!\n]+\?$/i;

// A question followed by one explicit assignment has a stable identity even when a model rewrites its brief.
export function singleDelegation(request: string, projectId: string) {
  const match = QUESTION_THEN_DELEGATION.exec(request);
  if (match?.[1]?.toLowerCase() !== projectId.toLowerCase()) return false;
  if (!DIRECT_QUESTION.test(request.slice(0, match.index + 1).trim())) return false;
  const task = request
    .slice(match.index + match[0].length)
    .trim()
    .replace(/[.!]\s+(?:keep (?:changes|edits) (?:minimal|small|local)|do not [^.!?\n]+)\.?$/i, "");
  return !!task && !/[;?\n]|[.!]\s+\S|\b(?:and|then|chats)\b/i.test(task);
}

// ponytail: recognize common joined commands. If more forms are missed, use explicit spans of the user’s request.
const TASK_JOIN = /\band\s+|;\s*/gi;
export const TASK_BOUNDARY = /,\s+and\s+|;\s*/gi;
const TASK_START =
  /^(?:also\s+)?(?:add|build|change|create|document|fix|implement|remove|update|write)\s+(?:an?|the|it|its|this|that)\b/i;
export const hasJoinedTasks = (request: string, separator = TASK_JOIN) =>
  request
    .split(separator)
    .slice(1)
    .some((part) => TASK_START.test(part));
export function taskParts(request: string): string[] {
  const text = request.trim();
  if (text.includes("\n") || !TASK_START.test(text.replace(/^please[ ,]+/i, ""))) return [];
  const parts: string[] = [];
  let from = 0;
  for (const join of text.matchAll(TASK_BOUNDARY)) {
    const next = join.index + join[0].length;
    if (!TASK_START.test(text.slice(next))) continue;
    parts.push(text.slice(from, join.index).trim().replace(/,$/, ""));
    from = next;
  }
  parts.push(text.slice(from));
  return parts;
}

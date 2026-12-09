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

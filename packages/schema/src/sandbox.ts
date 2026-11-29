/**
 * What ion's sandbox question is about, for the app to draw (the user, 2026-11-29): who wants to do what, every item
 * with its operation and exact target (as shown, `~` for your home), a risky one marked (commit security review,
 * 2026-11-29: none hidden).
 */
export type SandboxWants = {
  who: string;
  kind: "hook" | "server" | "agent";
  items: { op: "write" | "read" | "exec" | "mach"; target: string; risky?: true }[];
};

/**
 * One thing allowed past ion's sandbox for a chat (the user, 2026-11-29: the chat's side panel, never Settings): whose
 * (a hook, a server or an agent), the operation and exact target (`shown` with `~`), and whether it's this chat's
 * Allow once or the project's Always.
 */
export type AllowedLine = {
  key: string;
  who: string;
  kind: "hook" | "server" | "agent";
  op: "write" | "read" | "exec" | "mach";
  target: string;
  shown: string;
  scope: "chat" | "project";
};

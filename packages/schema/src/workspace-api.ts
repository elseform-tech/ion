/**
 * A process a chat's agent left running, in its worktree or anywhere else. `where`: "" in the worktree, null when
 * unknown, else its working folder, your home shown as ~.
 */
export type RunningTaskInfo = {
  status?: "running";
  pid: number;
  command: string;
  elapsed: string;
  ports: number[];
  where: string | null;
};

/** A task that ended. Process listings alone cannot report an exit code or captured output. */
export type ExitedTaskInfo = {
  status: "exited";
  id: string;
  command: string;
  elapsed: string;
  ok?: boolean;
  exitCode?: number;
  output?: string;
};

export type TaskInfo = RunningTaskInfo | ExitedTaskInfo;

/** A file a chat's runs made, as the Artifacts tab lists it; `path` is relative to the worktree. */
export type ArtifactInfo = {
  path: string;
  size: number;
  changedAt: string;
  kind: "image" | "html" | "text" | "binary";
};

/** A file as the preview shows it: text, HTML (rendered locked), an image, or a binary it can't show. */
export type FilePreview =
  | { path: string; kind: "text" | "html"; text: string; size: number }
  | { path: string; kind: "image"; dataUrl: string; size: number }
  | { path: string; kind: "binary"; size: number };

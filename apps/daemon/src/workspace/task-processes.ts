import type { ExitedTaskInfo, RunningTaskInfo, TaskInfo } from "@ion/schema";
import { scanTasks, type TaskSnapshot } from "./tasks.js";

const MAX_CHATS = 50;
const MAX_EXITED = 20;
const MAX_TRACKED = 100;

type History = {
  running: Map<string, RunningTaskInfo>;
  exited: ExitedTaskInfo[];
};

function reconcile(history: History, { tasks, live }: TaskSnapshot): void {
  if (!live) return;
  for (const [identity, task] of history.running) {
    if (live.get(task.pid) === identity) continue;
    history.running.delete(identity);
    history.exited.unshift({
      status: "exited",
      id: `process:${identity}`,
      command: task.command,
      elapsed: task.elapsed,
    });
  }
  history.exited.length = Math.min(history.exited.length, MAX_EXITED);
  for (const task of tasks) {
    const identity = live.get(task.pid);
    if (!identity) continue;
    history.running.delete(identity);
    history.running.set(identity, task);
  }
  while (history.running.size > MAX_TRACKED) history.running.delete(history.running.keys().next().value!);
}

/** Recently seen processes during this daemon session. The OS does not expose their exit details. */
export class TaskProcesses {
  private readonly histories = new Map<string, History>();
  private readonly pending = new Map<string, Promise<TaskInfo[]>>();

  constructor(private readonly scan = scanTasks) {}

  list(worktree: string, chatId: string): Promise<TaskInfo[]> {
    const existing = this.pending.get(chatId);
    if (existing) return existing;
    const reading = this.read(worktree, chatId).finally(() => this.pending.delete(chatId));
    this.pending.set(chatId, reading);
    return reading;
  }

  private async read(worktree: string, chatId: string): Promise<TaskInfo[]> {
    const snapshot = await this.scan(worktree, chatId);
    const history = this.histories.get(chatId) ?? { running: new Map(), exited: [] };
    // Update the last-used order so stale chat histories are the first to make space.
    this.histories.delete(chatId);
    this.histories.set(chatId, history);
    const oldest = this.histories.keys().next().value;
    if (oldest !== undefined && this.histories.size > MAX_CHATS) this.histories.delete(oldest);
    reconcile(history, snapshot);
    return [...snapshot.tasks, ...history.exited];
  }
}

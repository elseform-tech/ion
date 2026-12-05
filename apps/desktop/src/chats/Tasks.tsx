import type { IonClient } from "@ion/client/browser";
import { ChevronDown, CircleCheck, CircleX, Spinner, Square } from "@ion/design-system";
import type { ExitedTaskInfo, RunningTaskInfo, TaskInfo } from "@ion/schema";
import { useEffect, useState } from "react";
import { why } from "../callError.js";

const TASKS_MS = 3000;
type TaskReading = TaskInfo[] | "failed" | null;

function useTasks(client: IonClient, chatId: string): [TaskReading, () => void] {
  const [snapshot, setSnapshot] = useState<{ chatId: string; reading: TaskReading } | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const tasks = await client.call("chat.tasks", { chatId, includeExited: true });
        if (live) setSnapshot({ chatId, reading: tasks });
      } catch {
        // Keep the last reading across a lost connection.
        if (live)
          setSnapshot((previous) => (previous?.chatId === chatId ? previous : { chatId, reading: "failed" }));
      }
      if (live) timer = setTimeout(read, TASKS_MS);
    };
    void read();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, chatId, n]);
  return [snapshot?.chatId === chatId ? snapshot.reading : null, () => setN((x) => x + 1)];
}

function Running({ task, stop }: { task: RunningTaskInfo; stop: (pid: number) => void }) {
  return (
    <div className="task">
      <div className="task-heading">
        <div className="tc" title={task.command}>
          {task.command}
        </div>
        <span className="task-state">
          <span aria-hidden="true">
            <Spinner />
          </span>
          Running
        </span>
      </div>
      {task.where && <div className="tw">{task.where}</div>}
      <div className="tm">
        <span className="chip mono">PID {task.pid}</span>
        {task.ports.map((p) => (
          <span className="chip mono" key={p}>
            :{p}
          </span>
        ))}
        <span className="te">{task.elapsed}</span>
      </div>
      <button
        className="ib"
        type="button"
        aria-label={`Stop ${task.pid}`}
        title="Stop"
        onClick={() => stop(task.pid)}
      >
        <Square />
      </button>
    </div>
  );
}

function Exited({ task }: { task: ExitedTaskInfo }) {
  const reported = task.ok ? "Finished" : "Failed";
  return (
    <details className="task task-ended">
      <summary className="task-heading">
        <span className="tc" title={task.command}>
          {task.command}
        </span>
        <span className="task-state">
          {task.ok === true && <CircleCheck className="ok" aria-hidden="true" />}
          {task.ok === false && <CircleX className="no" aria-hidden="true" />}
          {task.ok === undefined ? "Exited" : reported}
          <ChevronDown className="task-chevron" aria-hidden="true" />
        </span>
      </summary>
      <div className="tm">
        {task.exitCode !== undefined && <span>Exit code {task.exitCode}</span>}
        <span className="te">{task.elapsed}</span>
      </div>
      {task.output && <pre className="task-output">{task.output}</pre>}
    </details>
  );
}

/** A chat's running processes and the commands that ended. */
export function Tasks({ client, chatId }: { client: IonClient; chatId: string }) {
  const [reading, again] = useTasks(client, chatId);
  const tasks = Array.isArray(reading) ? reading : [];
  const [error, setError] = useState<{ chatId: string; text: string } | null>(null);
  const stop = (pid: number) => {
    setError(null);
    void client
      .call("task.stop", { chatId, pid })
      .then(again, (e: unknown) => setError({ chatId, text: why(e) }));
  };
  return (
    <div className="tasks">
      {error?.chatId === chatId && <div className="changes-empty">{error.text}</div>}
      {reading === null && (
        <div className="changes-empty" role="status">
          Loading tasks…
        </div>
      )}
      {reading === "failed" && (
        <div className="changes-empty" role="alert">
          Couldn't load tasks
        </div>
      )}
      {Array.isArray(reading) && tasks.length === 0 && <div className="changes-empty">No tasks</div>}
      {tasks.map((t) =>
        t.status === "exited" ? <Exited key={t.id} task={t} /> : <Running key={t.pid} task={t} stop={stop} />,
      )}
    </div>
  );
}

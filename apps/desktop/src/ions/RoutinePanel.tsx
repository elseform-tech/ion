import type { IonClient } from "@ion/client/browser";
import { Bell, CalendarClock, NotebookText, Pencil, Plus, Square, X } from "@ion/design-system";
import {
  EV,
  type IonEvent,
  type IonRoutineInfo,
  oneTimeOf,
  timeLabel,
  WEEKDAYS,
  whenLabel,
} from "@ion/schema";
import { useCallback, useEffect, useState } from "react";
import { useEvents } from "../events.js";
import { projectName } from "../projectName.js";

type Reminder = Extract<IonRoutineInfo, { nextAt: string }>;
const ROUTINE_ICON = { remind: Bell, report: NotebookText, work: CalendarClock };
type Draft = { repeat: string; value: string; text: string; name: string };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const choices = [
  ["once", "Once"],
  ["daily", "Daily"],
  ["weekdays", "Weekdays"],
  ...WEEKDAYS.map((day, i) => [day, `Every ${DAYS[i]}`]),
  ["every", "Hourly"],
];

function draftOf(r?: IonRoutineInfo): Draft {
  const name = r?.does === "work" ? r.name : "";
  const text = r?.text ?? "";
  const cadence = r?.repeat;
  const once = cadence ? oneTimeOf(cadence) : undefined;
  if (cadence && !once) {
    const [repeat, value] = cadence.split(" ");
    return { repeat: repeat!, value: value!.replace(/h$/, ""), text, name };
  }
  const date = once ?? (r && r.does !== "work" ? new Date(r.nextAt) : null);
  const local = date ? new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString() : "";
  return { repeat: "once", value: local.slice(0, 16), text, name };
}

function whenOf(d: Draft): string {
  if (d.repeat === "once") return d.value.replace("T", " ");
  return `${d.repeat} ${d.value}${d.repeat === "every" ? "h" : ""}`;
}

function ScheduleEvent({ d, set }: { d: Draft; set: (d: Draft) => void }) {
  return (
    <label>
      Event
      <select className="fin" required value={d.value} onChange={(e) => set({ ...d, value: e.target.value })}>
        <option value="" disabled>
          Pick an event
        </option>
        <option value="chat-failed">When a chat fails</option>
        <option value="chat-finished">When a chat succeeds</option>
      </select>
    </label>
  );
}

function ScheduleTime({ d, set }: { d: Draft; set: (d: Draft) => void }) {
  const once = d.repeat === "once";
  const hours = d.repeat === "every";
  const label = hours ? "Every (hours)" : "Time";
  const type = hours ? "number" : "time";
  return (
    <label>
      {once ? "Date and time" : label}
      <input
        className="fin"
        required
        type={once ? "datetime-local" : type}
        min={hours ? "1" : undefined}
        max={hours ? "23" : undefined}
        value={d.value}
        onChange={(e) => set({ ...d, value: e.target.value })}
      />
    </label>
  );
}

function ScheduleFields({ d, set, work }: { d: Draft; set: (d: Draft) => void; work: boolean }) {
  return (
    <>
      <label>
        Repeat
        <select
          className="fin"
          value={d.repeat}
          onChange={(e) => set({ ...d, repeat: e.target.value, value: "" })}
        >
          {[...choices, ...(work ? [["on", "Event"]] : [])].map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </label>
      {d.repeat === "on" ? <ScheduleEvent d={d} set={set} /> : <ScheduleTime d={d} set={set} />}
    </>
  );
}

function RoutineFormActions(p: { busy: boolean; ready: boolean; close: () => void }) {
  return (
    <div className="acts">
      <button className="btn" type="button" onClick={p.close} disabled={p.busy}>
        Cancel
      </button>
      <button className="btn pri" type="submit" disabled={!p.ready || p.busy}>
        Save
      </button>
    </div>
  );
}

function RoutineForm(p: {
  routine?: IonRoutineInfo;
  busy: boolean;
  save: (d: Draft) => void;
  close: () => void;
}) {
  const [d, set] = useState(() => draftOf(p.routine));
  const work = p.routine?.does === "work";
  return (
    <form
      className="routine-form"
      onSubmit={(e) => {
        e.preventDefault();
        p.save(d);
      }}
    >
      {work && (
        <label>
          Name
          <input
            className="fin"
            required
            value={d.name}
            onChange={(e) => set({ ...d, name: e.target.value })}
          />
        </label>
      )}
      <label>
        Prompt
        <textarea
          className="fin"
          required
          maxLength={work ? 4000 : 300}
          rows={3}
          value={d.text}
          onChange={(e) => set({ ...d, text: e.target.value })}
        />
      </label>
      <ScheduleFields d={d} set={set} work={work} />
      <RoutineFormActions
        busy={p.busy}
        ready={Boolean(d.text.trim() && d.value && (!work || d.name.trim()))}
        close={p.close}
      />
    </form>
  );
}

function routineMeta(r: IonRoutineInfo, chief: boolean): string {
  const next = r.does === "work" ? "" : timeLabel(new Date(r.nextAt), new Date());
  const when = r.repeat ? whenLabel(r.repeat) : next;
  const upcoming = r.repeat && next ? `Next ${next}` : "";
  return [
    chief && r.owner !== "chief" ? projectName(r.owner) : "",
    r.does === "report" ? "Report" : "",
    when,
    upcoming,
    r.does === "work" && !r.on ? "Off" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function RoutineRow(p: {
  routine: IonRoutineInfo;
  chief: boolean;
  busy: boolean;
  edit: (r: IonRoutineInfo) => void;
  stop: (r: Reminder) => void;
}) {
  const r = p.routine;
  const Icon = ROUTINE_ICON[r.does];
  const name = r.does === "work" ? r.name : r.text;
  return (
    <div className="routine-row">
      <Icon />
      <div>
        <b>{name}</b>
        <div className="muted">{routineMeta(r, p.chief)}</div>
      </div>
      <button
        className="ib"
        type="button"
        title={`Edit ${name}`}
        aria-label={`Edit ${name}`}
        disabled={p.busy}
        onClick={() => p.edit(r)}
      >
        <Pencil />
      </button>
      {r.does !== "work" && (
        <button
          className="ib"
          type="button"
          title={`Stop ${name}`}
          aria-label={`Stop ${name}`}
          disabled={p.busy}
          onClick={() => p.stop(r)}
        >
          <Square />
        </button>
      )}
    </div>
  );
}

const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

function useRoutines(client: IonClient, ionId: string) {
  const [data, setData] = useState<{ routines: IonRoutineInfo[]; paused: boolean }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const changed = useCallback((event: IonEvent) => {
    if ([EV.ionSaid, EV.routineUndone, EV.notify, EV.suggestionAnswered].some((type) => type === event.type))
      setRefresh((n) => n + 1);
  }, []);
  useEvents(client, changed);

  useEffect(() => {
    let current = true;
    void client.call("routine.list", { ionId }).then(
      (value) => {
        if (current) setData(value);
      },
      (e: unknown) => {
        if (current) setError(errorMessage(e));
      },
    );
    return () => {
      current = false;
    };
  }, [client, ionId, refresh]);
  const act = async (change: () => Promise<unknown>, done?: () => void) => {
    setBusy(true);
    setError("");
    try {
      await change();
      setRefresh((n) => n + 1);
      done?.();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return { data, error, busy, act };
}

function PanelHeader({ blocked, add, close }: { blocked: boolean; add: () => void; close: () => void }) {
  return (
    <header className="head">
      <span className="title">Routines</span>
      <span className="sp" />
      <button
        type="button"
        className="ib"
        title="Add reminder"
        aria-label="Add reminder"
        disabled={blocked}
        onClick={add}
      >
        <Plus />
      </button>
      <button type="button" className="ib" title="Close routines" aria-label="Close routines" onClick={close}>
        <X />
      </button>
    </header>
  );
}

function updateWorkRoutine(client: IonClient, routine: Extract<IonRoutineInfo, { does: "work" }>, d: Draft) {
  const when = whenOf(d);
  const patch = {
    ...(d.name.trim() === routine.name ? {} : { name: d.name.trim() }),
    ...(d.text.trim() === routine.text ? {} : { text: d.text.trim() }),
    ...(when === whenOf(draftOf(routine))
      ? {}
      : { when: d.repeat === "once" ? `once ${new Date(d.value).toISOString()}` : when }),
  };
  if (!Object.keys(patch).length) return Promise.resolve();
  return client.call("routine.update", {
    projectId: routine.owner,
    routineId: routine.id.slice(routine.owner.length + 1),
    ...patch,
  });
}

function useRoutineEditor(client: IonClient, ionId: string, onChanged?: () => void) {
  const { data, error, busy, act } = useRoutines(client, ionId);
  const [editing, setEditing] = useState<IonRoutineInfo | "new" | null>(null);
  const save = (d: Draft) => {
    const routine = editing === "new" ? null : editing;
    const when = whenOf(d);
    const change = () =>
      routine?.does === "work"
        ? updateWorkRoutine(client, routine, d)
        : client.call("routine.save", {
            ionId,
            when,
            text: d.text,
            ...(routine ? { routineId: routine.id } : {}),
          });
    void act(change, () => {
      setEditing(null);
      onChanged?.();
    });
  };
  const stop = (r: Reminder) =>
    void act(() => client.call("routine.stop", { ionId, routineId: r.id }), onChanged);
  return { data, error, busy, editing, setEditing, save, stop };
}

export function RoutinePanel(p: {
  client: IonClient;
  ionId: string;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const { ionId } = p;
  const { data, error, busy, editing, setEditing, save, stop } = useRoutineEditor(
    p.client,
    ionId,
    p.onChanged,
  );
  return (
    <aside className="tpeek routine-pane" aria-label="Routines">
      <PanelHeader blocked={busy || !!editing} add={() => setEditing("new")} close={p.onClose} />
      <div className="routine-content">
        {error && (
          <div role="alert" className="note">
            {error}
          </div>
        )}
        {data?.paused && <p className="quiet">Paused in Activity</p>}
        {editing && (
          <RoutineForm
            key={editing === "new" ? editing : editing.id}
            {...(editing === "new" ? {} : { routine: editing })}
            busy={busy}
            save={save}
            close={() => setEditing(null)}
          />
        )}
        {!editing && data?.routines.length === 0 && <p className="quiet">No routines</p>}
        {data?.routines.map((r) => (
          <RoutineRow
            key={`${r.owner}/${r.id}`}
            routine={r}
            chief={ionId === "chief"}
            busy={busy || !!editing}
            edit={setEditing}
            stop={stop}
          />
        ))}
      </div>
    </aside>
  );
}

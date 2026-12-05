import type { IonClient } from "@ion/client/browser";
import { Bell, CalendarClock, NotebookText, Pencil, Plus, Square, X } from "@ion/design-system";
import { EV, type IonEvent, type IonRoutineInfo, timeLabel, WEEKDAYS, whenLabel } from "@ion/schema";
import { useCallback, useEffect, useState } from "react";
import { useEvents } from "../events.js";
import { projectName } from "../projectName.js";

type Reminder = Extract<IonRoutineInfo, { nextAt: string }>;
const ROUTINE_ICON = { remind: Bell, report: NotebookText, work: CalendarClock };
type Draft = { repeat: string; value: string; text: string };
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const choices = [
  ["once", "Once"],
  ["daily", "Daily"],
  ["weekdays", "Weekdays"],
  ...WEEKDAYS.map((day, i) => [day, `Every ${DAYS[i]}`]),
  ["every", "Hourly"],
];

function draftOf(r?: Reminder): Draft {
  if (!r) return { text: "", repeat: "once", value: "" };
  if (r.repeat) {
    const [repeat, value] = r.repeat.split(" ");
    return { repeat: repeat!, value: value!.replace(/h$/, ""), text: r.text };
  }
  const date = new Date(r.nextAt);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString();
  return { repeat: "once", value: local.slice(0, 16), text: r.text };
}

function whenOf(d: Draft): string {
  if (d.repeat === "once") return d.value.replace("T", " ");
  return `${d.repeat} ${d.value}${d.repeat === "every" ? "h" : ""}`;
}

function ScheduleFields({ d, set }: { d: Draft; set: (d: Draft) => void }) {
  const once = d.repeat === "once";
  const hours = d.repeat === "every";
  const label = hours ? "Every (hours)" : "Time";
  const type = hours ? "number" : "time";
  return (
    <>
      <label>
        Repeat
        <select
          className="fin"
          value={d.repeat}
          onChange={(e) => set({ ...d, repeat: e.target.value, value: "" })}
        >
          {choices.map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>
      </label>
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
    </>
  );
}

function RoutineForm(p: { reminder?: Reminder; busy: boolean; save: (d: Draft) => void; close: () => void }) {
  const [d, set] = useState(() => draftOf(p.reminder));
  return (
    <form
      className="routine-form"
      onSubmit={(e) => {
        e.preventDefault();
        p.save(d);
      }}
    >
      <label>
        Prompt
        <textarea
          className="fin"
          required
          maxLength={300}
          rows={3}
          value={d.text}
          onChange={(e) => set({ ...d, text: e.target.value })}
        />
      </label>
      <ScheduleFields d={d} set={set} />
      <div className="acts">
        <button className="btn" type="button" onClick={p.close} disabled={p.busy}>
          Cancel
        </button>
        <button className="btn pri" type="submit" disabled={!d.text.trim() || !d.value || p.busy}>
          Save
        </button>
      </div>
    </form>
  );
}

function ReminderActions(p: {
  reminder: Reminder;
  busy: boolean;
  edit: (r: Reminder) => void;
  stop: (r: Reminder) => void;
}) {
  const r = p.reminder;
  return (
    <>
      <button
        type="button"
        className="ib"
        title={r.does === "report" ? "Edit report" : "Edit reminder"}
        aria-label={`Edit ${r.text}`}
        disabled={p.busy}
        onClick={() => p.edit(r)}
      >
        <Pencil />
      </button>
      <button
        type="button"
        className="ib"
        title={r.does === "report" ? "Stop report" : "Stop reminder"}
        aria-label={`Stop ${r.text}`}
        disabled={p.busy}
        onClick={() => p.stop(r)}
      >
        <Square />
      </button>
    </>
  );
}

function RoutineRow(p: {
  routine: IonRoutineInfo;
  chief: boolean;
  busy: boolean;
  edit: (r: Reminder) => void;
  stop: (r: Reminder) => void;
}) {
  const r = p.routine;
  const next = r.does === "work" ? "" : timeLabel(new Date(r.nextAt), new Date());
  const when = r.repeat ? whenLabel(r.repeat) : next;
  const upcoming = r.repeat && next ? `Next ${next}` : "";
  const Icon = ROUTINE_ICON[r.does];
  return (
    <div className="routine-row">
      <Icon />
      <div>
        <b>{r.does === "work" ? r.name : r.text}</b>
        <div className="muted">
          {[
            p.chief && r.owner !== "chief" ? projectName(r.owner) : "",
            r.does === "report" ? "Report" : "",
            when,
            upcoming,
            r.does === "work" && !r.on ? "Off" : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
      </div>
      {r.does !== "work" && <ReminderActions {...p} reminder={r} />}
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
    if (event.type === EV.ionSaid || event.type === EV.routineUndone || event.type === EV.notify)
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

function useRoutineEditor(client: IonClient, ionId: string, onChanged?: () => void) {
  const { data, error, busy, act } = useRoutines(client, ionId);
  const [editing, setEditing] = useState<Reminder | "new" | null>(null);
  const save = (d: Draft) => {
    const routineId = editing && editing !== "new" ? editing.id : undefined;
    void act(
      () =>
        client.call("routine.save", {
          ionId,
          when: whenOf(d),
          text: d.text,
          ...(routineId ? { routineId } : {}),
        }),
      () => {
        setEditing(null);
        onChanged?.();
      },
    );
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
            {...(editing === "new" ? {} : { reminder: editing })}
            busy={busy}
            save={save}
            close={() => setEditing(null)}
          />
        )}
        {!editing && data?.routines.length === 0 && <p className="quiet">No routines</p>}
        {data?.routines.map((r) => (
          <RoutineRow
            key={r.id}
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

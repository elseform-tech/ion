import type { IonClient } from "@ion/client/browser";
import { type ActivityInfo, EV, type IonInfo, type ProjectInfo } from "@ion/schema";
import { useCallback, useEffect, useState } from "react";
import { useLive } from "../chats/live.js";
import { useEvents } from "../events.js";
import { NewProject, ProjectMenu } from "../chats/ProjectMenu.js";
import { Star } from "@ion/design-system";
import { Resizer } from "../chats/Resizer.js";
import { IonAvatar, IonName } from "./IonAvatar.js";
import { IonChat } from "./IonChat.js";
import { ActivityPage, ActivityRow, useActivity } from "./Activity.js";

/** The Activity page's place in the panel (no ion has this id). */
const ACTIVITY = "activity";

/**
 * What changes the ions list: your message to an ion (its turn starts), its line, its threads starting, running
 * and ending, their questions.
 */
const IONS_CHANGE = new Set<string>([
  EV.ionHeard,
  EV.ionSaid,
  EV.ionTurnEnded,
  EV.ionReviewStarted,
  EV.chatCreated,
  EV.chatArchived,
  EV.chatMemory,
  EV.runQueued,
  EV.runStarted,
  EV.runFinished,
  EV.needRaised,
  EV.needResolved,
]);

/** The ions, kept live: read again when something they show changes. */
function useIons(client: IonClient): [IonInfo[], () => void] {
  const [ions, setIons] = useState<IonInfo[]>([]);
  const read = useCallback(() => void client.call("ions.list", {}).then(setIons, () => {}), [client]);
  useEffect(read, [read]);
  useEvents(
    client,
    useCallback((e) => IONS_CHANGE.has(e.type) && read(), [read]),
  );
  return [ions, read];
}

/** ion chief's tile: the wordmark, "All projects", and how many questions wait. */
function Chief({ ion, on, onOpen }: { ion: IonInfo; on: boolean; onOpen: () => void }) {
  return (
    <button className={`chief${on ? " on" : ""}`} type="button" onClick={onOpen}>
      <IonAvatar ion={ion} />
      <span className="g">
        <IonName ion={ion} className="tname" />
        <small>All projects</small>
      </span>
      {ion.needs > 0 && <span className="nb">{ion.needs}</span>}
    </button>
  );
}

/** A project's ion: its avatar, name, and last line (shimmering while one of its threads runs), then its star. */
function IonRow({
  ion,
  on,
  onOpen,
  onStar,
}: {
  ion: IonInfo;
  on: boolean;
  onOpen: () => void;
  onStar: (starred: boolean) => void;
}) {
  return (
    <div className={`prow${on ? " on" : ""}`}>
      <button className="pmain" type="button" onClick={onOpen}>
        <IonAvatar ion={ion} />
        <span className="g">
          <b>{ion.name}</b>
          {ion.last && <small className={ion.working ? "now" : undefined}>{ion.last}</small>}
        </span>
        {ion.needs > 0 && <span className="nb">{ion.needs}</span>}
      </button>
      <button
        className={`ib star${ion.starred ? " on" : ""}`}
        type="button"
        title={`${ion.starred ? "Unstar" : "Star"} ${ion.name}`}
        aria-label={`${ion.starred ? "Unstar" : "Star"} ${ion.name}`}
        onClick={() => onStar(!ion.starred)}
      >
        <Star />
      </button>
    </div>
  );
}

/** The project ions, as the lab lists them: Starred, then Other projects (just "Projects" when none is starred). */
function IonList(p: {
  ions: IonInfo[];
  openId: string | undefined;
  onOpen: (id: string) => void;
  onStar: (projectId: string, starred: boolean) => void;
}) {
  const star = (projectId: string) => (starred: boolean) => p.onStar(projectId, starred);
  const row = (ion: IonInfo) => (
    <IonRow
      key={ion.ionId}
      ion={ion}
      on={p.openId === ion.ionId}
      onOpen={() => p.onOpen(ion.ionId)}
      onStar={star(ion.ionId)}
    />
  );
  const starred = p.ions.filter((x) => x.starred);
  const rest = p.ions.filter((x) => !x.starred);
  return (
    <>
      {starred.length > 0 && <div className="lh">Starred</div>}
      {starred.map(row)}
      {rest.length > 0 && (
        <div className="lh">
          {starred.length > 0 ? "Other projects" : "Projects"}
          <span>{rest.length}</span>
        </div>
      )}
      {rest.map(row)}
    </>
  );
}

/** The left panel: the header (project picker), ion chief, each project's ion (Starred first), Add project. */
function IonsPanel(p: {
  ions: IonInfo[];
  activity: ActivityInfo | null;
  configured: number;
  live: ReturnType<typeof useLive>;
  openId: string | undefined;
  project: string | null;
  setProject: (id: string | null) => void;
  onOpen: (id: string) => void;
  onStar: (projectId: string, starred: boolean) => void;
  onNew: (name: string) => Promise<unknown>;
}) {
  const { project, setProject } = p;
  const [chief, ...all] = p.ions;
  const projects = all.filter((x) => project === null || x.ionId === project);
  const { live, onNew: addProject, onStar, openId } = p;
  const setOpenId = p.onOpen;
  const open = { ionId: openId };
  return (
    <aside className="ipanel" aria-label="Ions">
      <Resizer name="--ions-w" label="Panel width" initial={300} min={220} max={460} edge="right" />
      <div className="ihead">
        <b className="brand ititle" aria-label="ions">
          i<i>o</i>ns
        </b>
        <ProjectMenu projects={live.projects} needs={live.needs} project={project} onPick={setProject} />
      </div>
      <ActivityRow
        activity={p.activity}
        configured={p.configured}
        on={openId === ACTIVITY}
        onOpen={() => setOpenId(ACTIVITY)}
      />
      {chief && <Chief ion={chief} on={open?.ionId === "chief"} onOpen={() => setOpenId("chief")} />}
      <div className="ilist">
        <IonList ions={projects} openId={open?.ionId} onOpen={setOpenId} onStar={onStar} />
        {project === null && <NewProject onNew={addProject} label="Add project" className="addp" />}
      </div>
    </aside>
  );
}

function useRoutineChanges(client: IonClient, refresh: () => void) {
  useEvents(
    client,
    useCallback(
      (event) => {
        if (event.type === EV.routineUndone || event.type === EV.suggestionAnswered) refresh();
        if (
          event.type === EV.ionSaid &&
          (event.data as { card?: { kind?: string } }).card?.kind === "routineSaved"
        )
          refresh();
      },
      [refresh],
    ),
  );
}

function countRoutines(projects: ProjectInfo[], activity: ActivityInfo | null, ionId?: string): number {
  const shared = new Set(
    ionId === "chief" ? projects.filter((p) => p.shareWithIon !== false).map((p) => p.id) : [],
  );
  const owns = (id: string) => !ionId || ionId === id || shared.has(id);
  const work = projects.reduce(
    (n, project) => n + (owns(project.id) ? (project.routines?.length ?? 0) : 0),
    0,
  );
  const timed = activity?.upcoming.filter((u) => u.does && owns(u.projectId)).length ?? 0;
  return work + timed;
}

function projectActions(client: IonClient, readIons: () => void, refresh: () => void) {
  const changed = () => {
    readIons();
    refresh();
  };
  return {
    onStar: (projectId: string, starred: boolean) =>
      void client.call("project.star", { projectId, starred }).then(changed, () => {}),
    addProject: async (name: string) => {
      const project = await client.call("project.create", { name });
      changed();
      return project;
    },
  };
}

/** The Ions screen, as the lab's: the header (project picker), ion chief, each project's ion (Starred first) and
 * Add project on the left; the open ion's chat on the right. */
type IonProps = {
  client: IonClient;
  onOpenChat: (chatId: string) => void;
  /** The ion to open first (Settings' "Open chat"). */
  start?: string;
  onContext?: (id: string) => void;
};
export function Ions({ client, onOpenChat, start = "chief", onContext }: IonProps) {
  const [ions, readIons] = useIons(client);
  const live = useLive(client);
  useRoutineChanges(client, live.refreshProjects);
  const { onStar, addProject } = projectActions(client, readIons, live.refreshProjects);
  const [openId, setOpenId] = useState(start);
  const [project, setProject] = useState<string | null>(null);
  const [activity, readActivity] = useActivity(client);
  const open = openId === ACTIVITY ? undefined : (ions.find((x) => x.ionId === openId) ?? ions[0]);
  useEffect(() => onContext?.(open?.ionId ?? "chief"), [open?.ionId, onContext]);
  const openActivityChat = (id: string) => (id.startsWith("ion:") ? setOpenId(id.slice(4)) : onOpenChat(id));
  const configured = countRoutines(live.projects, activity);
  const page = { client, activity, configured, ions, reload: readActivity, onOpenChat: openActivityChat };
  return (
    <>
      <IonsPanel
        {...{ ions, activity, configured, live, onStar, project, setProject }}
        openId={open?.ionId ?? openId}
        onOpen={setOpenId}
        onNew={(name) => addProject(name).then((made) => setOpenId(made.id))}
      />
      {openId === ACTIVITY && <ActivityPage {...page} />}
      {open && (
        <IonChat
          key={open.ionId}
          client={client}
          ion={open}
          chats={live.chats}
          needs={live.needs.filter((n) => live.chats.some((c) => c.chatId === n.chatId && c.by === "ion"))}
          waiting={live.needs}
          ions={ions}
          onOpenChat={onOpenChat}
          onRoutinesChanged={() => {
            readActivity();
            live.refreshProjects();
          }}
          routineCount={countRoutines(live.projects, activity, open.ionId)}
          routineProject={open.ionId === "chief" ? project : null}
        />
      )}
    </>
  );
}

import { Check, ChevronsUpDown, Folder, FolderPlus, Layers, Plus, Search, Star } from "@ion/design-system";
import type { NeedInfo, ProjectInfo } from "@ion/schema";
import { type KeyboardEvent, useRef, useState } from "react";
import { useDismiss } from "./dismiss.js";
import { type AddFolderFn, AddFolder } from "../start/PickFolder.js";
import { projectName } from "../projectName.js";
import { ErrorLine } from "../settings/marks.js";

type Pick = { project: string | null; onPick: (id: string | null) => void };

/** The lab's .pml: All projects (unless searching), then starred projects first, each with its waiting count. */
function ProjectList({
  projects,
  needs,
  q,
  project,
  onPick,
}: Pick & { projects: ProjectInfo[]; needs: NeedInfo[]; q: string }) {
  const list = [...projects]
    .sort((a, b) => Number(b.starred) - Number(a.starred))
    .filter(
      (x) =>
        !q.trim() || `${x.id} ${projectName(x.id, x.name)}`.toLowerCase().includes(q.trim().toLowerCase()),
    );
  return (
    <div className="pml">
      {!q.trim() && (
        <button type="button" className={project === null ? "on" : ""} onClick={() => onPick(null)}>
          <Layers />
          All projects
          {project === null && <Check className="ck" />}
        </button>
      )}
      {list.map((x) => {
        const waiting = needs.filter((n) => n.projectId === x.id).length;
        return (
          <button
            type="button"
            key={x.id}
            className={x.id === project ? "on" : ""}
            onClick={() => onPick(x.id)}
          >
            {x.starred ? <Star className="stari" /> : <Folder />}
            {projectName(x.id, x.name)}
            {waiting > 0 && <span className="nb">{waiting}</span>}
            {x.id === project && <Check className="ck" />}
          </button>
        );
      })}
      {list.length === 0 && q.trim() && <div className="pempty">No project matches</div>}
    </div>
  );
}

/** The lab's project menu: find a project, or show all. */
/** The project menu's find field. */
const FindProject = ({ q, onQ }: { q: string; onQ: (q: string) => void }) => (
  <div className="pmi">
    <Search />
    <input
      type="text"
      placeholder="Find a project"
      aria-label="Find a project"
      autoComplete="off"
      value={q}
      onChange={(e) => onQ(e.target.value)}
    />
  </div>
);

/**
 * "New project": any name, made with Enter (ion makes the folder under your projects folder). A refusal shows under
 * the box, which keeps your words.
 */
export function NewProject({
  onNew,
  label = "New project",
  className = "pnew",
}: {
  onNew: (name: string) => Promise<unknown>;
  label?: string;
  className?: string;
}) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!naming)
    return (
      <button type="button" className={className} onClick={() => setNaming(true)}>
        <FolderPlus />
        {label}
      </button>
    );
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") setNaming(false);
    if (e.key !== "Enter" || !name.trim()) return;
    onNew(name.trim()).then(
      () => {
        setNaming(false);
        setName("");
        setError(null);
      },
      (err: unknown) => setError(err instanceof Error ? err.message : "Something went wrong"),
    );
  };
  return (
    <div className="pmi pnew">
      <FolderPlus />
      {/* biome-ignore lint/a11y/noAutofocus: naming starts in the box you asked for */}
      <input
        aria-label="Project name"
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError(null);
        }}
        onKeyDown={onKey}
      />
      <ErrorLine error={error} onClear={() => setError(null)} />
    </div>
  );
}

/**
 * The sidebar's + (the user, 2026-11-29: projects aren't a first-run step): New project (ion makes its folder in its own
 * projects folder) and Open a folder of yours, where ion can add one (ion's git setup asked first for one that isn't a
 * repo). What you added opens, with a new chat in it.
 */
export function AddProject(p: {
  onNew: (name: string) => Promise<unknown>;
  onAddFolder: AddFolderFn | undefined;
  onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useDismiss(open, wrap, close);
  return (
    <div className="pwrap padd" ref={wrap}>
      <button
        className="ib"
        type="button"
        title="Add project"
        aria-label="Add project"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Plus />
      </button>
      {open && (
        <div className="pmenu">
          <NewProject onNew={(name) => p.onNew(name).then(close)} />
          {p.onAddFolder && (
            <AddFolder
              add={p.onAddFolder}
              onAdded={(added) => {
                p.onPick(added.id);
                close();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

export function ProjectMenu(
  p: Pick & {
    projects: ProjectInfo[];
    needs: NeedInfo[];
  },
) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  const close = () => {
    setOpen(false);
    setQ("");
  };
  useDismiss(open, wrap, close);
  return (
    <div className="pwrap" ref={wrap}>
      <button
        className="proj"
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="projLbl">
          {p.project
            ? projectName(p.project, p.projects.find((x) => x.id === p.project)?.name)
            : "All projects"}
        </span>
        <ChevronsUpDown />
      </button>
      <div className="pmenu" hidden={!open}>
        <FindProject q={q} onQ={setQ} />
        <ProjectList
          projects={p.projects}
          needs={p.needs}
          q={q}
          project={p.project}
          onPick={(id) => {
            p.onPick(id);
            close();
          }}
        />
      </div>
    </div>
  );
}

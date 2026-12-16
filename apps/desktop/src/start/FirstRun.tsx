import type { IonClient } from "@ion/client/browser";
import type { HarnessInfo, ProjectInfo } from "@ion/schema";
import { Ghost } from "@ion/design-system";
import { useEffect, useState } from "react";
import { Starting } from "../chats/ChatView.js";
import { Composer } from "../chats/Composer.js";
import { AgentSteps } from "./AgentSteps.js";
import { EXAMPLES } from "./steps.js";
import { NO_PROJECT } from "../projectName.js";

type Props = {
  client: IonClient;
  first?: boolean;
  onContext?: ((id: string) => void) | undefined;
  harnesses: HarnessInfo[];
  /** Your projects, and the one the sidebar shows (a folder you opened meanwhile): the first chat goes there. */
  projects: ProjectInfo[];
  here: string | null;
  onReload: () => void;
  onSent: (chatId: string) => void;
};

/** A first message you picked, put in the box (`n` counts picks, so the same one picked again goes in again). */
type Seed = { text: string; n: number } | null;

/** A new chat's head: Don't remember (the lab's ghost; review of #34, 2026-11-23), pressed while it's on. */
function NewHead(p: { first: boolean; noMemory: boolean; onNoMemory: (on: boolean) => void }) {
  if (p.first && !p.noMemory) return <header className="head" data-tauri-drag-region />;
  return (
    <header className="head" data-tauri-drag-region>
      <span className="sp" />
      <button
        className={`ib${p.noMemory ? " on" : ""}`}
        type="button"
        title="Don't remember"
        aria-label="Don't remember"
        aria-pressed={p.noMemory}
        onClick={() => p.onNoMemory(!p.noMemory)}
      >
        <Ghost />
      </button>
    </header>
  );
}

/** Three first messages; one picked goes in the box. */
function Examples({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="fex">
      {EXAMPLES.map((text) => (
        <button key={text} className="chip" type="button" onClick={() => onPick(text)}>
          {text}
        </button>
      ))}
    </div>
  );
}

// Keep unsent text within this window and sidebar context, including its explicit project choice.
type Draft = { text: string; picked: string | null; noMemory: boolean };
const drafts = new WeakMap<IonClient, { last: string | null; boxes: Map<string | null, Draft> }>();
export const draftSidebar = (client: IonClient) => drafts.get(client)?.last ?? null;
function useDraft({ client, here, onContext, projects }: Props) {
  const [book] = useState(() => drafts.get(client) ?? { last: null, boxes: new Map<string | null, Draft>() });
  const [saved] = useState(() => book.boxes.get(here));
  const [picked, setPicked] = useState(saved?.picked ?? null);
  const [noMemory, setNoMemory] = useState(saved?.noMemory ?? false);
  const projectId = picked ?? here ?? "default";
  const options = [
    { id: "default", name: NO_PROJECT },
    ...projects.filter((x) => x.id !== "default").map((x) => ({ id: x.id, name: x.name ?? x.id })),
  ];
  // A restored project may precede the project list. Never show No project for a project draft.
  if (!options.some((o) => o.id === projectId)) options.push({ id: projectId, name: projectId });
  useEffect(() => {
    onContext?.(projectId === "default" ? "chief" : projectId);
  }, [onContext, projectId]);
  const save = (text: string) => {
    drafts.set(client, book);
    book.last = here;
    if (text || picked) book.boxes.set(here, { text, picked, noMemory: !!text && noMemory });
    else book.boxes.delete(here);
  };
  const project = { value: projectId, options, onChange: setPicked, quiet: picked !== null || here !== null };
  return { project, noMemory, setNoMemory, draft: { initial: saved?.text ?? "", save } };
}

function Sending({ text }: { text: string }) {
  return (
    <div className="msgs">
      <div className="col">
        <div className="u">{text}</div>
        <Starting />
      </div>
    </div>
  );
}

/** The same editor stays mounted when first-run detection or sign-in completes. */
export function FirstRun(p: Props) {
  const { first = true } = p;
  const [seed, setSeed] = useState<Seed>(null);
  const [sending, setSending] = useState<string | null>(null);
  const { project, noMemory, setNoMemory, draft } = useDraft(p);
  const steps = first && p.harnesses.length > 0 && !p.harnesses.some((h) => h.installed && h.signedIn);
  return (
    <>
      <NewHead first={first} noMemory={noMemory} onNoMemory={setNoMemory} />
      {sending !== null && <Sending text={sending} />}
      <div className={first ? "first" : "empty"} style={sending !== null ? { display: "none" } : undefined}>
        <div className="inner">
          <h3>{first ? "Start here" : "What are we working on?"}</h3>
          {steps && (
            <div className="fstep">
              <AgentSteps client={p.client} harnesses={p.harnesses} onReload={p.onReload} n={1} />
            </div>
          )}
          <div className={steps ? "fstep" : undefined} style={steps ? undefined : { display: "contents" }}>
            {steps && (
              <div className="fh2">
                <span className="n">2</span>Ask
              </div>
            )}
            <Composer
              client={p.client}
              harnesses={p.harnesses}
              onBrainOpen={p.onReload}
              to={{ projectId: project.value === "default" ? null : project.value }}
              running={null}
              project={project}
              onSent={p.onSent}
              onSending={setSending}
              noMemory={noMemory}
              auto
              agentsAbove={steps}
              seed={seed}
              draft={draft}
            />
            {first && <Examples onPick={(text) => setSeed((s) => ({ text, n: (s?.n ?? 0) + 1 }))} />}
          </div>
        </div>
      </div>
    </>
  );
}

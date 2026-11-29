import type { IonClient } from "@ion/client/browser";
import type { HarnessInfo, ProjectInfo } from "@ion/schema";
import { type ReactNode, useState } from "react";
import { Composer } from "../chats/Composer.js";
import { AgentSteps } from "./AgentSteps.js";
import { EXAMPLES } from "./steps.js";
import { NO_PROJECT } from "../projectName.js";

type Props = {
  client: IonClient;
  harnesses: HarnessInfo[];
  /** Your projects, and the one the sidebar shows (a folder you opened meanwhile): the first chat goes there. */
  projects: ProjectInfo[];
  here: string | null;
  onReload: () => void;
  onSent: (chatId: string) => void;
};

/** A first message you picked, put in the box (`n` counts picks, so the same one picked again goes in again). */
type Seed = { text: string; n: number } | null;

/** One step: its number and name, then what it holds. */
const Step = ({ n, name, children }: { n: number; name: string; children: ReactNode }) => (
  <div className="fstep">
    <div className="fh2">
      <span className="n">{n}</span>
      {name}
    </div>
    {children}
  </div>
);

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

/** Step 2: the message box, in No project (ion's own folder) or a folder you opened meanwhile, with three first messages. */
function Ask(p: Props & { agentsAbove?: boolean }) {
  const [seed, setSeed] = useState<Seed>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const here = p.here && p.projects.some((x) => x.id === p.here) ? p.here : null;
  const projectId = picked ?? here ?? "default";
  const options = [
    { id: "default", name: NO_PROJECT },
    ...p.projects.filter((x) => x.id !== "default").map((x) => ({ id: x.id, name: x.name ?? x.id })),
  ];
  return (
    <>
      <Composer
        client={p.client}
        harnesses={p.harnesses}
        onBrainOpen={p.onReload}
        to={{ projectId: projectId === "default" ? null : projectId }}
        running={null}
        project={{ value: projectId, options, onChange: setPicked, quiet: picked !== null || here !== null }}
        onSent={p.onSent}
        auto
        agentsAbove={p.agentsAbove === true}
        seed={seed}
      />
      <Examples onPick={(text) => setSeed((s) => ({ text, n: (s?.n ?? 0) + 1 }))} />
    </>
  );
}

/**
 * The first run (Plan 21; the lab's `first` screen): with no projects and no chats, your agents (while none is ready),
 * then the message box with three first messages, on one screen. The first chat is in No project (the user, 2026-11-29: ion has its own
 * projects folder; a project of yours is added from the sidebar's +). Your first message opens its chat.
 */
export function FirstRun(p: Props) {
  // Tour, 2026-11-29: shown while the agents were still read, the list came and went; it shows once they're read.
  const ready = !p.harnesses.length || p.harnesses.some((h) => h.installed && h.signedIn);
  return (
    <>
      <header className="head" data-tauri-drag-region>
        <span className="sp" />
      </header>
      <div className="first">
        <div className="inner">
          <h3>Start here</h3>
          {/* Your agents only when none is ready: otherwise the box is all there is. */}
          {ready ? (
            <Ask {...p} />
          ) : (
            <>
              <div className="fstep">
                <AgentSteps client={p.client} harnesses={p.harnesses} onReload={p.onReload} n={1} />
              </div>
              <Step n={2} name="Ask">
                <Ask {...p} agentsAbove />
              </Step>
            </>
          )}
        </div>
      </div>
    </>
  );
}

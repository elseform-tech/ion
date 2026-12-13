import type { IonInfo } from "@ion/schema";
import { useEffect, useState } from "react";
import type { ToolStep, Work } from "../chats/steps.js";
import { IonAvatar } from "./IonAvatar.js";

const ACTIVITY: Record<string, readonly [string, string]> = {
  projects: ["Checking projects", "Checked projects"],
  chat_list: ["Checking recent chats", "Checked recent chats"],
  chat_history: ["Reading chat history", "Read chat history"],
  search_chats: ["Searching chats", "Searched chats"],
  open_needs: ["Checking open questions", "Checked open questions"],
  memory_index: ["Checking saved notes", "Checked saved notes"],
  memory_search: ["Searching saved notes", "Searched saved notes"],
  memory_read: ["Reading a saved note", "Read a saved note"],
  start_thread: ["Checking whether a chat can start", "Checked whether a chat can start"],
};

/** Only show an observed step. Its inputs and thinking text stay out of the transient status. */
function activityOf(tool: ToolStep | undefined): string | undefined {
  if (!tool || tool.ok === false) return undefined;
  const name = tool.name.replace(/^(?:mcp__ion__|ion__?)/, "");
  const labels = Object.hasOwn(ACTIVITY, name) ? ACTIVITY[name] : undefined;
  if (labels) return labels[tool.ok ? 1 : 0];
  if (tool.toolKind === "read" || tool.toolKind === "search")
    return tool.ok ? "Checked project files" : "Checking project files";
  return undefined;
}

export function IonProgress({ ion, work }: { ion: IonInfo; work?: Work | undefined }) {
  const [quietStep, setQuietStep] = useState<string>();
  const tool = work?.ended ? undefined : work?.steps.findLast((step) => step.kind === "tool");
  const step = `${work?.runId ?? ""}:${work?.steps.length ?? 0}:${tool?.ok ?? ""}`;
  useEffect(() => {
    const timer = setTimeout(() => setQuietStep(step), 12_000);
    return () => clearTimeout(timer);
  }, [step]);
  const activity = quietStep === step ? "Still working" : activityOf(tool);
  return <IonStatus ion={ion} label={activity} moving />;
}

export function IonStatus(p: { ion: IonInfo; label: string | undefined; moving: boolean }) {
  const { ion, label, moving } = p;
  return (
    <div className="bm">
      <IonAvatar ion={ion} state="working" />
      <span className="typing ion-progress" role="status" aria-label={label ?? "Thinking"}>
        {moving && (
          <>
            <i aria-hidden="true" />
            <i aria-hidden="true" />
            <i aria-hidden="true" />
          </>
        )}
        {label && <span>{label}</span>}
      </span>
    </div>
  );
}

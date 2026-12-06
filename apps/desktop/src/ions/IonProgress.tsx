import type { IonInfo } from "@ion/schema";
import { useEffect, useState } from "react";
import type { ToolStep, Work } from "../chats/steps.js";
import { IonAvatar } from "./IonAvatar.js";

const ACTIVITY: Record<string, readonly [string, string]> = {
  projects: ["Checking projects", "Checked projects"],
  chat_list: ["Checking recent chats", "Checked recent chats"],
  chat_history: ["Reading chat history", "Read chat history"],
  open_needs: ["Checking open questions", "Checked open questions"],
  memory_index: ["Checking saved notes", "Checked saved notes"],
  memory_search: ["Searching saved notes", "Searched saved notes"],
  memory_read: ["Reading a saved note", "Read a saved note"],
  start_thread: ["Starting a chat", "Started a chat"],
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
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(true), 12_000);
    return () => clearTimeout(timer);
  }, []);
  const tool = work?.ended ? undefined : work?.steps.findLast((step) => step.kind === "tool");
  const label = activityOf(tool) ?? (delayed ? "Still working" : undefined);
  return (
    <div className="bm">
      <IonAvatar ion={ion} state="working" />
      <span className="typing ion-progress" role="status" aria-label={label ?? "Thinking"}>
        <i aria-hidden="true" />
        <i aria-hidden="true" />
        <i aria-hidden="true" />
        {label && <span>{label}</span>}
      </span>
    </div>
  );
}

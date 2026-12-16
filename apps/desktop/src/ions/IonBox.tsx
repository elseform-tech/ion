import type { IonClient } from "@ion/client/browser";
import { ArrowUp, Square } from "@ion/design-system";
import type { IonInfo } from "@ion/schema";
import { useEffect, useState } from "react";
import { CREATE_APP, PickedBox, usePicker } from "../chats/Picks.js";
import { onEnter, QueueLines, submit, useDoubleEsc, useEditInto, useQueue } from "../chats/Queue.js";

// Only in memory and scoped to this daemon connection and ion. A draft can contain private text.
const drafts = new WeakMap<IonClient, Map<string, string>>();
function draftsFor(client: IonClient) {
  let map = drafts.get(client);
  if (!map) {
    map = new Map();
    drafts.set(client, map);
  }
  return map;
}
export function prepareApp(client: IonClient, id: string) {
  const map = draftsFor(client);
  if (!map.has(id)) map.set(id, CREATE_APP);
}

/** Send, or Stop while the ion thinks (as a chat's box has). */
function SendOrStop(p: { thinking: boolean; canSend: boolean; onSend: () => void; onStop: () => void }) {
  if (p.thinking)
    return (
      <button type="button" className="send" aria-label="Stop" onClick={p.onStop}>
        <Square />
      </button>
    );
  return (
    <button type="button" className="send" aria-label="Send" disabled={!p.canSend} onClick={p.onSend}>
      <ArrowUp />
    </button>
  );
}

/**
 * The message box for an ion: Enter sends; while it thinks (ion's word), Enter queues (⌘Enter: sends now) and Stop
 * (or Esc twice) stops its turn.
 */
function useIonComposer({
  client,
  ion,
  routineProject,
}: {
  client: IonClient;
  ion: IonInfo;
  routineProject?: string | null;
}) {
  const drafts = draftsFor(client);
  const [text, setText] = useState(() => drafts.get(ion.ionId) ?? "");
  useEffect(() => {
    if (text) drafts.set(ion.ionId, text);
    else drafts.delete(ion.ionId);
  }, [drafts, ion.ionId, text]);
  const q = useQueue(client, { ionId: ion.ionId });
  const { ref, onEdit } = useEditInto(setText);
  const stop = (ionId: string) => void client.call("ion.stop", { ionId }).catch(() => {});
  useDoubleEsc(ion.thinking ? ion.ionId : null, stop);
  const edit = (t: string) => {
    setText(t);
    q.clearError();
  };
  const pk = usePicker({ client, args: { ionId: ion.ionId }, text, setText: edit });
  const scope = routineProject ? { routineProject } : {};
  const send = () => {
    if (!text.trim()) return;
    void client
      .call("ion.message", pk.take({ ionId: ion.ionId, text: text.trim(), ...scope }))
      .catch(() => {});
    edit("");
  };
  // A queued message keeps its picks too.
  const brain = () => pk.take(scope);
  const b = { q, working: ion.thinking, text, setText, send, brain };
  return { text, q, ref, onEdit, edit, pk, b, stop };
}

export function IonBox(p: Parameters<typeof useIonComposer>[0]) {
  const { ion } = p;
  const { text, q, ref, onEdit, edit, pk, b, stop } = useIonComposer(p);
  return (
    <div className="foot">
      <div className="fcol">
        <QueueLines q={q} onEdit={onEdit} />
        <div className="cbox">
          <PickedBox
            pk={pk}
            box={{
              "aria-label": `Message ${ion.name}`,
              ref,
              placeholder: `Message ${ion.name}`,
              rows: 1,
              value: text,
            }}
            onEdit={edit}
            onKey={onEnter(b)}
          />
          {q.error && <div className="quiet">{q.error}</div>}
          <div className="bar">
            <span className="sp" />
            <SendOrStop
              thinking={ion.thinking}
              canSend={Boolean(text.trim())}
              onSend={() => submit(b, false)}
              onStop={() => stop(ion.ionId)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

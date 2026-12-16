import { type IonClient } from "@ion/client/browser";
import { EV, type ToolsInfo } from "@ion/schema";
import { useCallback, useEffect, useState } from "react";

/** What the daemon's Tools events mean here: read the list again. */
const REREAD: string[] = [EV.toolSignedIn, EV.toolNeedsSignIn, EV.toolSignedOut];

export type ToolsData = {
  info: ToolsInfo | null;
  /** Shows what a change answered (every tools.* change answers the whole list). */
  set: (info: ToolsInfo) => void;
};

/**
 * Settings → Tools, read when it opens, again when the window gets focus (you may have saved mcp.json in your
 * editor: the daemon reads it on each call), and when a sign-in finishes or a hook runs.
 */
export function useTools(client: IonClient): ToolsData {
  const [info, set] = useState<ToolsInfo | null>(null);
  const read = useCallback(() => {
    void client.call("tools.list", { browse: true }).then(set, () => {});
  }, [client]);
  useEffect(() => {
    let gone = false;
    let stop: (() => void) | undefined;
    read();
    window.addEventListener("focus", read);
    void client
      .subscribe({ fromNow: true }, (e) => {
        if (REREAD.includes(e.type)) read();
      })
      .then(
        (s) => {
          if (gone) s();
          else stop = s;
        },
        () => {},
      );
    return () => {
      gone = true;
      stop?.();
      window.removeEventListener("focus", read);
    };
  }, [client, read]);
  return { info, set };
}

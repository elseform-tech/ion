import type { IncomingMessage, ServerResponse } from "node:http";
import type { createAuth } from "./auth.js";
import type { RunManager } from "../runs/manager.js";
import type { IonTurns } from "../ions/turn.js";

/** Only the local app owning the daemon token may request an idle shutdown. Worker keys are not accepted. */
export function updateRestart(
  auth: ReturnType<typeof createAuth>,
  runs: RunManager,
  turns: IonTurns,
  stop?: () => void,
) {
  return (req: IncomingMessage, res: ServerResponse) => {
    if (!auth.isAuthorized(req)) return res.writeHead(401).end();
    if (req.method !== "POST") return res.writeHead(405, { Allow: "POST" }).end();
    if (req.headers["x-ion-pid"] !== String(process.pid)) return res.writeHead(412).end();
    if (!stop) return res.writeHead(503).end();
    // The full check and both admission holds run together without yielding to another dispatch.
    if (!runs.canRestart() || !turns.canRestart()) return res.writeHead(409).end();
    runs.holdForRestart();
    turns.holdForRestart();
    let closing = false;
    const shutdown = () => {
      if (closing) return;
      closing = true;
      stop();
    };
    res.once("finish", shutdown);
    res.once("close", shutdown);
    return res.writeHead(202).end();
  };
}

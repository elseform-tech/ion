import type { IncomingMessage, ServerResponse } from "node:http";
import type { Grants, IonScope, RunScope } from "../mcp/index.js";

const MAX_BODY = 1024 * 1024;
/** The most of an after-tool report read (and dropped) past MAX_BODY before it's torn down. */
const DRAIN_MAX = 4 * MAX_BODY;
/** How long a request's body may take to arrive. */
const BODY_MS = 30_000;

export type GateAnswer = { decision: "allow" | "deny"; reason?: string };

const send = (res: ServerResponse, status: number, body: GateAnswer | object | string) => {
  const json = typeof body !== "string";
  res
    .writeHead(status, { "content-type": json ? "application/json" : "text/plain" })
    .end(json ? JSON.stringify(body) : body);
};

export async function readJson(req: IncomingMessage): Promise<unknown> {
  return (await readBody(req, false)).value;
}

/**
 * A request's JSON body, up to 1 MB. Over that, `tooLarge`: the request is torn down, or with `drain` read to its end
 * unkept (an after-tool report: it's answered, with nothing; Task 5 review, Minor 7).
 */
function readBody(
  req: IncomingMessage,
  drain: boolean,
  bodyMs = BODY_MS,
): Promise<{ value: unknown; tooLarge?: true }> {
  return new Promise((resolve) => {
    // A body that doesn't arrive in time, or one past 4 MB even when drained, is torn down (scan, 2026-11-28).
    const timer = setTimeout(() => {
      settle({ value: undefined });
      req.destroy();
    }, bodyMs);
    const chunks: Buffer[] = [];
    let size = 0;
    // Settles exactly once, however the request ends: done, failed, torn down for being too large.
    let settled = false;
    const settle = (v: { value: unknown; tooLarge?: true }) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        resolve(v);
      }
    };
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
      else if (!drain || size > DRAIN_MAX) {
        settle({ value: undefined, tooLarge: true });
        req.destroy();
      }
    });
    req.on("end", () => {
      if (size > MAX_BODY) return settle({ value: undefined, tooLarge: true });
      try {
        settle({ value: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      } catch {
        settle({ value: undefined });
      }
    });
    req.on("error", () => settle({ value: undefined }));
    req.on("close", () => settle({ value: undefined }));
  });
}

/** After a tool ran: what plugins add, or nothing (an ion's turn, a call ion can't read); it never blocks. */
async function afterAnswer(
  after: ((scope: RunScope, payload: unknown, o?: { tooLarge?: true }) => Promise<object | null>) | undefined,
  scope: RunScope | IonScope,
  req: IncomingMessage,
  bodyMs?: number,
): Promise<object> {
  const { value, tooLarge } = await readBody(req, true, bodyMs);
  if (scope.kind !== "run") return {};
  return (await after?.(scope, value, tooLarge ? { tooLarge } : undefined)) || {};
}

/**
 * ion's gate: `POST /gate/<key>` with the harness's hook payload, answered `{decision, reason?}`. The key is in
 * the path because hooks can't always set headers; it only answers for its own run, or its own ion's turn (`ion`;
 * without it an ion's key is unknown here). No browser (any Origin). A call ion can't read is a 400 with a deny,
 * so a hook that fails closed blocks it.
 */
export function createGateHandler(d: {
  grants: Grants;
  decide: (scope: RunScope, payload: unknown) => Promise<GateAnswer | null>;
  ion?: (scope: IonScope, payload: unknown) => Promise<GateAnswer | null>;
  /** A call that ran, from a run's after-tool hook (Plan 24 Task 5): what plugins' hooks add, in Claude's shape. */
  after?: (scope: RunScope, payload: unknown, o?: { tooLarge?: true }) => Promise<object | null>;
  /** How long a body may take to arrive (tests); 30 s. */
  bodyMs?: number;
}) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.headers.origin !== undefined) return send(res, 403, "Forbidden");
    const m = /^\/gate\/([0-9a-f]{64})(\/after)?$/.exec((req.url ?? "").split("?")[0]!);
    const key = m?.[1];
    const scope = key ? d.grants.check(key, "gate") : null;
    if (!scope || (scope.kind === "ion" && !d.ion)) return send(res, 401, "Unknown key");
    if (req.method !== "POST") return send(res, 405, "Use POST");
    if (m?.[2]) return send(res, 200, await afterAnswer(d.after, scope, req, d.bodyMs));
    const payload = await readJson(req);
    const answer = scope.kind === "run" ? await d.decide(scope, payload) : await d.ion!(scope, payload);
    if (!answer) return send(res, 400, { decision: "deny", reason: "ion couldn't read this tool call" });
    send(res, 200, answer);
  };
}

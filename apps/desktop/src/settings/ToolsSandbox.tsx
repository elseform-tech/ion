import type { IonClient } from "@ion/client/browser";
import { Bot, type LucideIcon, PlugZap, Webhook, X } from "@ion/design-system";
import type { SandboxAllowed } from "@ion/schema";
import { useCallback, useEffect, useState } from "react";
import { useCallError } from "../callError.js";

const KIND: Record<SandboxAllowed["kind"], [LucideIcon, string]> = {
  hook: [Webhook, "Hook"],
  server: [PlugZap, "Connection"],
  agent: [Bot, "Agent"],
};

/** One thing you let past ion's sandbox: its kind (an icon, its word on hover), its project, and each item to take back. */
function AllowedRow({
  x,
  take,
}: {
  x: SandboxAllowed;
  take: (item: SandboxAllowed["items"][number]) => void;
}) {
  const [Icon, word] = KIND[x.kind];
  return (
    <div className="trow">
      <span className="ti" title={word}>
        <Icon />
      </span>
      <div>
        <span className="tname">{x.name}</span>
        {x.project && <div className="s">{x.project}</div>}
        <ul className="sbx">
          {x.items.map((i) => (
            <li key={`${i.op} ${i.target}`}>
              <span title={i.text}>{i.text}</span>
              <button
                className="ib"
                type="button"
                title="Take back"
                aria-label={`Take back: ${i.text}`}
                onClick={() => take(i)}
              >
                <X />
              </button>
            </li>
          ))}
        </ul>
      </div>
      <span className="hsup" />
      <div className="acts2" />
    </div>
  );
}

/**
 * Settings → Tools → Sandbox (the user, 2026-11-29; the lab's): what you let past ion's sandbox with Always, per hook,
 * connection or agent, item by item; a click takes one back (asked or decided again next time it's blocked). What the
 * judge or Full allowed holds for its chat only and isn't here.
 */
export function Sandbox({ client }: { client: IonClient }) {
  const [list, setList] = useState<SandboxAllowed[] | null>(null);
  const [error, run] = useCallError();
  const read = useCallback(() => {
    void client.call("tools.sandboxAllowed", {}).then(setList, () => {});
  }, [client]);
  useEffect(read, [read]);
  if (!list) return null;
  const take = (key: string) => (item: SandboxAllowed["items"][number]) =>
    run(client.call("tools.keepInSandbox", { key, item: { op: item.op, target: item.target } }), read);
  return (
    <div className="group">
      {list.length ? (
        list.map((x) => <AllowedRow key={x.key} x={x} take={take(x.key)} />)
      ) : (
        <div className="srow">
          <span className="g s">Nothing allowed</span>
        </div>
      )}
      {error && <div className="perr">{error}</div>}
    </div>
  );
}

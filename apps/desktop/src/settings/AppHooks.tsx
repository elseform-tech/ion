import type { IonClient } from "@ion/client/browser";
import type { InstalledPlugin, PluginPart, ToolsInfo } from "@ion/schema";
import { Spinner } from "@ion/design-system";
import { useState } from "react";
import { why } from "../callError.js";
import { ErrorLine } from "./marks.js";
import { partName, usePlugins, USE_NAMES } from "./plugins-data.js";
import { ReviewPanel } from "./plugins-part.js";
import { Switch } from "./Switch.js";

type Props = { client: IonClient; apps: NonNullable<ToolsInfo["previewApps"]> };
type Row = {
  client: IonClient;
  pkg: InstalledPlugin;
  part: PluginPart;
  disabled: boolean;
  put: (k: InstalledPlugin) => void;
};
function HookScope({ pkg, part, disabled }: Pick<Row, "pkg" | "part" | "disabled">) {
  return (
    <div>
      <strong>
        {pkg.name} · {part.uses.map((u) => USE_NAMES[u]).join(", ") || "Command hook"}
      </strong>
      <div>
        {partName(part)}
        {part.matcher && part.matcher !== "*" ? " · " + part.matcher : ""}
      </div>
      <div>
        {part.changed
          ? "Files changed. Review before enabling."
          : (part.hookEffect ?? "Runs package code. Its exact behavior is unknown.")}
      </div>
      {!part.hookEffect && part.event === "PreToolUse" && <div>Can block matching tool calls.</div>}
      {part.failClosed && <div>Blocks the action if the hook fails.</div>}
      {part.outside && <div>Runs with additional sandbox access.</div>}
      {part.conversation && <div>May read the conversation.</div>}
      {part.why && <div>{part.why}</div>}
      {disabled && <div>App disabled</div>}
    </div>
  );
}
function useTurn({ client, pkg, part, put }: Omit<Row, "disabled">) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState<string | null>(null);

  const turn = async (on: boolean, hash = part.hash) => {
    wait(true);
    fail(null);
    try {
      put(
        await client.call("plugins.setPart", { name: pkg.name, part: part.id, on, ...(on ? { hash } : {}) }),
      );
    } catch (e) {
      fail(why(e));
    } finally {
      wait(false);
    }
  };

  return { busy, error, turn, fail };
}
function HookRow({ client, pkg, part, disabled, put }: Row) {
  const { busy, error, turn, fail } = useTurn({ client, pkg, part, put });
  const [review, show] = useState(false);
  const trigger = partName(part);
  const unavailable = Array.isArray(part.runsIn) && !part.runsIn.length;
  return (
    <>
      <div className="app-line hook-entry">
        <HookScope pkg={pkg} part={part} disabled={disabled} />
        {part.changed ? (
          <button type="button" className="btn sm" disabled={disabled || busy} onClick={() => show(true)}>
            Review
          </button>
        ) : (
          <Switch
            label={pkg.name + " · " + trigger}
            title={part.on ? "Disable hook" : "Allow this hook"}
            on={!disabled && part.on}
            disabled={disabled || busy || unavailable}
            onPick={(on) => void turn(on)}
          />
        )}
      </div>
      {review && (
        <ReviewPanel
          client={client}
          plugin={pkg.name}
          part={part}
          commit={pkg.commit}
          done={(allow, r) => {
            show(false);
            if (allow && r) void turn(true, r.hash);
          }}
        />
      )}
      <ErrorLine error={error} onClear={() => fail(null)} />
    </>
  );
}
export function AppHooks({ client, apps }: Props) {
  const { list, put, failed, reload } = usePlugins(client, true);
  if (failed)
    return (
      <div role="alert">
        Couldn’t load hooks{" "}
        <button type="button" className="btn sm" onClick={reload}>
          Retry
        </button>
      </div>
    );
  if (!list) return <Spinner label="Checking hooks" />;
  const rows = list.flatMap((pkg) =>
    pkg.parts
      .filter((part) => part.kind === "hook")
      .map((part) => (
        <HookRow
          key={pkg.name + ":" + part.id}
          pkg={pkg}
          part={part}
          client={client}
          put={put}
          disabled={!!apps.find((a) => a.name === pkg.name)?.disabled}
        />
      )),
  );
  return rows.length ? <div className="app-category">{rows}</div> : <p>No installed hooks</p>;
}

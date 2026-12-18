import { IonTools } from "./tools-own.js";
import type { IonClient } from "@ion/client/browser";
import type { InstalledPlugin, PluginPart } from "@ion/schema";
import { type Run } from "../callError.js";
import { type PluginsData } from "./plugins-data.js";
import { type PartActs } from "./plugins-part.js";

/** A part that follows a moving version: its row says so, and turning it on is your yes (`confirm`). */
const moving = (p: PluginPart) => /newest version|version ion can't tell/.test(p.why ?? "");

/** Turns parts on or off in turn (a plugin's commands are one switch), each answer shown. */
async function turnAll(client: IonClient, name: string, parts: PluginPart[], on: boolean) {
  let last: InstalledPlugin | null = null;
  for (const x of parts)
    last = await client.call("plugins.setPart", {
      name,
      part: x.id,
      on,
      ...(on && moving(x) ? { confirm: true } : {}),
    });
  return last!;
}

/** What an installed plugin's part switches do: the daemon's answer replaces the plugin's row. */
export function partActs(
  client: IonClient,
  name: string,
  data: Pick<PluginsData, "put" | "reload">,
  run: Run,
): PartActs {
  return {
    turn: (parts, on) => run(turnAll(client, name, parts, on), data.put),
    refuse: (p, on) => run(client.call("plugins.setFailClosed", { name, part: p.id, on }), data.put),
    keepIn: (p) => run(client.call("tools.keepInSandbox", { key: `plugin:${name}:${p.id}` }), data.reload),
    // A key kept or a sign-in done: the plugin is read again (a sign-in finishes in your browser; focus reads it too).
    access: { client, saved: data.reload },
  };
}

import { useState, useEffect, useRef, useContext } from "react";
import { openLink } from "../opener.js";
import { Spinner } from "@ion/design-system";
import { why } from "../callError.js";
import { AppMark } from "./tools-parts.js";
import { ErrorLine } from "./marks.js";
type SetupProps = {
  switching?: boolean;
  registered: boolean;
  hash?: string | undefined;
  client: IonClient;
  name: string;
  done: () => void;
};
async function activate({ client, name, hash }: SetupProps) {
  const part = "mcp:" + name;
  const k = await client.call("plugins.setPart", {
    name,
    part,
    ...(hash ? { hash } : {}),
    on: true,
    confirm: name === "playwright",
  });
  const found = k.parts.find((p) => p.id === part);
  if (!found?.on || found.setup || found.needs) return found?.setup ?? "Check access and retry.";
  return null;
}

function useSetup(props: SetupProps) {
  const [busy, wait] = useState(props.name === "github" && props.registered);
  const [activating, display] = useState(false);
  const [error, fail] = useState<string | null>(null);
  useActivation(props, busy, { wait, fail, display });
  return {
    busy,
    canLeave: !busy || (props.name === "github" && !activating),
    error,
    fail,
    start: () => {
      display(false);
      fail(null);
      wait(true);
    },
  };
}
function useActivation(
  props: SetupProps,
  busy: boolean,
  actions: { wait: (b: boolean) => void; fail: (m: string) => void; display: (s: boolean) => void },
) {
  const { wait, fail, display } = actions;
  const { client, name } = props;
  const initial = useRef(props);
  const latest = useRef(props);
  latest.current = props;
  useEffect(() => {
    if (!busy) return;
    const session = browserSession(client, !!initial.current.switching);
    const run = async () => {
      if (name === "github" && !(await session.authorize(step))) return;
      if (!session.active()) return;
      display(true);
      const message = initial.current.switching ? null : await activate(initial.current);
      if (!session.active()) return;
      if (message) {
        fail(message);
        wait(false);
      } else latest.current.done();
    };
    const step = () =>
      void run().catch((e) => {
        if (session.active()) {
          fail(why(e));
          wait(false);
        }
      });
    step();
    return session.close;
  }, [busy, client, name, wait, fail, display]);
}
function browserSession(client: IonClient, switching: boolean) {
  let live = true;
  let id = "";
  let timer: ReturnType<typeof setTimeout>;
  const cancel = () => {
    if (id) void client.call("plugins.github", { action: "cancel", id }).catch(() => {});
  };
  const first = switching ? "switch" : "begin";
  const authorize = async (step: () => void) => {
    const flow = await client.call("plugins.github", {
      action: id ? "poll" : first,
      id,
    });
    if (flow.id) id = flow.id;
    if (!live) {
      cancel();
      return false;
    }
    if (flow.state === "pending") {
      if (flow.url) await openLink(flow.url);
      if (live) timer = setTimeout(step, (flow.wait ?? 5) * 1000);
      return false;
    }
    if (flow.state !== "connected") throw new Error();
    return true;
  };
  return {
    authorize,
    active: () => live,
    close: () => {
      live = false;
      clearTimeout(timer);
      cancel();
    },
  };
}
export function Setup(props: SetupProps) {
  const { name, done } = props;
  const { busy, canLeave, error, fail, start } = useSetup(props);
  const github = name === "github";
  const available = !github || props.registered;
  const installTitle = github ? "GitHub sign-in" : "Playwright permission";
  const title = props.switching ? "Switch GitHub account" : installTitle;
  return (
    <section aria-label={title}>
      <div className="app-line">
        <span className="app-logo">
          <AppMark name={name} />
        </span>
        {!github && <span>Allow Playwright to run locally and open an isolated browser?</span>}
        {!available && <span>GitHub sign-in is unavailable in this build.</span>}
        {busy && github && <Spinner label="Signing in" />}
        {available && (!github || !busy) && (
          <button type="button" className="btn sm" disabled={busy} aria-busy={busy} onClick={start}>
            {busy && <Spinner />}
            {github ? "Retry" : "Allow"}
          </button>
        )}
        {canLeave && (
          <button type="button" className="btn sm" onClick={done}>
            {busy ? "Cancel" : "Back"}
          </button>
        )}
      </div>
      <ErrorLine error={error} onClear={() => fail(null)} />
    </section>
  );
}

export function useGithubIdentity(client: IonClient, missing: boolean, refresh: () => void) {
  const enabled = useContext(IonTools);
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (!enabled || !missing) return;
    let active = true;
    const read = () => {
      void client
        .call("plugins.github", { action: "identity" })
        .then((result) => {
          if (active && result.state === "connected") latest.current();
        })
        .catch(() => {});
    };
    read();
    window.addEventListener("focus", read);
    return () => {
      active = false;
      window.removeEventListener("focus", read);
    };
  }, [client, missing, enabled]);
}

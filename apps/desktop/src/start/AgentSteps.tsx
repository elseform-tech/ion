import type { IonClient } from "@ion/client/browser";
import { Copy, RotateCw } from "@ion/design-system";
import type { AgentStep, HarnessInfo } from "@ion/schema";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAgentSignIn, useSignInsWaiting } from "../settings/AgentSignIn.js";
import { copy } from "../toast.js";

/** A command to type, and its Copy. */
function Command({ text, label }: { text: string; label: string }) {
  return (
    <>
      <code>{text}</code>
      <button className="ib" type="button" title={label} aria-label={label} onClick={() => copy(text)}>
        <Copy />
      </button>
    </>
  );
}

/** An agent ion can sign in itself (Plan 20/#35): its Sign in, and the page and code once it's going. */
function SignIn({ client, h, reload }: { client: IonClient; h: HarnessInfo; reload: () => void }) {
  const { action, panel } = useAgentSignIn(client, h, reload);
  return (
    <>
      <span className="sp" />
      {action}
      {panel}
    </>
  );
}

/** What a step's row says before its command. */
const SAYS: Record<AgentStep["state"], string> = {
  ready: "Ready",
  install: "Install:",
  signIn: "Sign in:",
  checking: "Checking",
};

/** One agent that isn't ready: "Install:" / "Sign in:" with the command to copy (and ion's own Sign in where it can). */
function AgentRow(p: { client: IonClient; step: AgentStep; h: HarnessInfo | undefined; reload: () => void }) {
  const { step, h } = p;
  return (
    <div className="farow">
      <span className="nm">{step.label}</span>
      <span className="g">{SAYS[step.state]}</span>
      {step.command && (
        <Command
          text={step.command}
          label={`Copy ${step.label} ${step.state === "install" ? "install" : "sign-in"} command`}
        />
      )}
      {step.inApp && h && <SignIn client={p.client} h={h} reload={p.reload} />}
    </div>
  );
}

/**
 * Each agent's step, as ion says it (`start.status`; review of Plan 21 Task 2, 2026-11-23: the app had its own copy
 * of the rules): read again when the agents change, and now with `fresh` (Check again).
 */
function useSteps(client: IonClient, harnesses: HarnessInfo[]) {
  const [steps, setSteps] = useState<AgentStep[]>([]);
  const [failed, fail] = useState(false);
  const sequence = useRef(0);
  const read = useCallback(
    async (fresh: boolean) => {
      const current = ++sequence.current;
      fail(false);
      try {
        const status = await client.call("start.status", fresh ? { fresh } : {});
        if (sequence.current !== current) return;
        if (status?.agents?.length) setSteps(status.agents);
        else fail(true);
      } catch {
        if (sequence.current === current) fail(true);
      }
    },
    [client],
  );
  // The agents changing (one installed or signed in) is what asks again.
  const known = harnesses.map((h) => `${h.id}:${h.installed}:${h.signedIn}`).join();
  useEffect(() => {
    void read(false);
  }, [read, known]);
  return { steps, read, failed };
}

/** The agents that aren't ready, one row each. */
function AgentRows(p: {
  client: IonClient;
  steps: AgentStep[];
  harnesses: HarnessInfo[];
  reload: () => void;
}) {
  return (
    <div className="fagents">
      {p.steps
        .filter((step) => step.state !== "ready")
        .map((step) => (
          <AgentRow
            key={step.id}
            client={p.client}
            step={step}
            h={p.harnesses.find((h) => h.id === step.id)}
            reload={p.reload}
          />
        ))}
    </div>
  );
}

/** Every agent read (none still "Checking"), and at least one. */
const settled = (steps: AgentStep[]) => steps.length > 0 && steps.every((s) => s.state !== "checking");

/**
 * Your agents that aren't ready, one row each, and Check again (Plan 21): the first run's step 1, and what a message box with no agent
 * ready shows instead of a Send that silently stays grey. Check again reads every agent again now; `onReload` reads
 * the app's list of agents (after Check again, and while a sign-in ion started is going).
 */
export function AgentSteps(p: {
  client: IonClient;
  harnesses: HarnessInfo[];
  onReload?: () => void;
  title?: string;
  n?: number;
}) {
  const [checking, setChecking] = useState(false);
  const reload = p.onReload ?? (() => {});
  const { steps, read, failed } = useSteps(p.client, p.harnesses);
  useSignInsWaiting(p.harnesses, reload);
  const check = () => {
    setChecking(true);
    void read(true).finally(() => {
      setChecking(false);
      reload();
    });
  };
  return (
    <>
      <div className="fh2">
        {p.n !== undefined && <span className="n">{p.n}</span>}
        {p.title ?? "Your agents"}
        <span className="sp" />
        <button
          className="ib"
          type="button"
          title="Check again"
          aria-label="Check again"
          disabled={checking}
          aria-busy={checking}
          onClick={check}
        >
          {checking ? <i className="spin" /> : <RotateCw />}
        </button>
      </div>
      {failed && <div role="alert">Couldn’t check your agents. Try again.</div>}
      {!failed &&
        (settled(steps) ? (
          <AgentRows client={p.client} steps={steps} harnesses={p.harnesses} reload={reload} />
        ) : (
          // Keep the spinner until every agent check settles (#65).
          <div className="fwait" role="status">
            <i className="spin" />
            Checking your agents
          </div>
        ))}
    </>
  );
}

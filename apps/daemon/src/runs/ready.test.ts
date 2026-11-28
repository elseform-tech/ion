import type { HarnessInfo } from "@ion/schema";
import { expect, it, vi } from "vitest";
import type { HarnessEntry } from "../adapters/registry.js";
import { HarnessInfos } from "../api/harness-infos.js";
import { inRunWords, Readiness } from "./ready.js";

const grok = { label: "Grok Build", loginHint: "grok login" } as HarnessEntry;

// Plan 22 Review Focus 1: an agent signed out since ion last read it failed with its own words ("authentication
// failed", an ACP agent's "Authentication required"), or as a session that wouldn't start. ion says it plainly.
it("says a missing sign-in in ion's words, whichever way the agent put it", () => {
  const signedOut = "Grok Build isn't signed in. Run: grok login";
  const said = (code: string, message: string) => inRunWords({ code, retryable: false, message }, grok);
  expect(said("authentication_failed", "authentication failed")).toEqual({
    code: "auth",
    retryable: false,
    message: signedOut,
  });
  expect(said("start", "Authentication required").message).toBe(signedOut);
  expect(said("agent", "401 Unauthorized").message).toBe(signedOut);
  const limited = { code: "rate_limit", retryable: true, message: "Rate limited" };
  expect(inRunWords(limited, grok)).toBe(limited);
});

// Plan 22 Task 2 review (coordinator, 2026-11-28): a message sent while opencode's first read was still going (it can
// take 6–15 s after start) asked opencode's CLI a second time, 4 s more. It waits on that same read instead.
it("a message during an agent's first read waits on that read, never starts a second", async () => {
  let now = 0;
  let detects = 0;
  const load = vi.fn(async (id: string): Promise<HarnessInfo> => {
    await new Promise((r) => setTimeout(r, 300));
    return { id, label: "Grok Build", installed: true, signedIn: true, models: [], defaultModel: null };
  });
  const infos = new HarnessInfos(["grok-build"], load, { maxAgeMs: 300_000, now: () => now });
  infos.warm();
  now = 60_000; // well past the first few seconds after start
  const h = {
    label: "Grok Build",
    loginHint: "grok login",
    adapter: {
      id: "grok-build",
      detect: async () => {
        detects++;
        return { installed: true };
      },
      auth: { status: async () => ({ signedIn: true }) },
    },
  } as unknown as HarnessEntry;
  await new Readiness().check(h, undefined, { known: (id) => infos.one(id), recheck: (id) => void infos.refresh(id) });
  expect(detects).toBe(0);
  expect(load).toHaveBeenCalledTimes(1);
});

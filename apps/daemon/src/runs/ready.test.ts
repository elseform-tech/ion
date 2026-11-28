import { expect, it } from "vitest";
import type { HarnessEntry } from "../adapters/registry.js";
import { inRunWords } from "./ready.js";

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

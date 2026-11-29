import { ApiCallError } from "@ion/client/browser";
import { useCallback, useState } from "react";

/** Why a call failed: the daemon's own words, else a plain line. */
export const why = (e: unknown) => (e instanceof ApiCallError ? e.message : "Something went wrong");

export type Run = <T>(call: Promise<T>, then?: (r: T) => void) => void;

/** A control's last failed call, shown by it until a call works again (or it's cleared): [why, run a call, clear]. */
export function useCallError(): [string | null, Run, () => void] {
  const [error, setError] = useState<string | null>(null);
  const run: Run = useCallback(
    (call, then) =>
      void call.then(
        (r) => {
          setError(null);
          then?.(r);
        },
        (e: unknown) => setError(why(e)),
      ),
    [],
  );
  const clear = useCallback(() => setError(null), []);
  return [error, run, clear];
}

/**
 * A call that fetches (a plugin or a catalog from its URL, live check 2026-11-29: up to 10 s with nothing on screen):
 * what it's fetching while it runs (null when nothing), and how to start one with `run`.
 */
export function useFetching(
  run: Run,
): [string | null, <T>(key: string, call: Promise<T>, then?: (r: T) => void) => void] {
  const [fetching, setFetching] = useState<string | null>(null);
  const start = <T>(key: string, call: Promise<T>, then?: (r: T) => void) => {
    setFetching(key);
    run(
      call.finally(() => setFetching(null)),
      then,
    );
  };
  return [fetching, start];
}

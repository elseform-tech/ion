import { Channel, invoke } from "@tauri-apps/api/core";
import { type Dispatch, type RefObject, type SetStateAction, useEffect, useRef, useState } from "react";

export type AppUpdate =
  | { kind: "available"; version: string }
  | { kind: "failed"; version: string }
  | { kind: "downloading"; percent: number | null }
  | { kind: "installing" }
  | { kind: "ready"; message?: string }
  | { kind: "restarting" };

type Progress = { phase: "download"; percent: number | null } | { phase: "install" };
type Backend = {
  check: () => Promise<string | null>;
  install: (version: string, report: (progress: Progress) => void) => Promise<void>;
  restart: () => Promise<void>;
};

const native: Backend = {
  check: () => invoke<string | null>("check_app_update"),
  install(version, report) {
    const progress = new Channel<Progress>(report);
    return invoke<void>("install_app_update", { version, progress });
  },
  restart: () => invoke<void>("restart_after_update"),
};

/** The walkthrough uses an isolated dev build and never downloads or installs a real update. */
const tour: Backend = {
  check: async () => "1.2.3",
  async install(_version, report) {
    for (const percent of [null, 0, 25, 42, 75, 100]) {
      report({ phase: "download", percent });
      await new Promise<void>((done) => window.setTimeout(done, percent === 42 ? 15000 : 450));
    }
    report({ phase: "install" });
    await new Promise<void>((done) => window.setTimeout(done, 450));
  },
  restart: async () => {},
};

function backend(): Backend | null {
  if (import.meta.env.DEV && import.meta.env.VITE_ION_UPDATE_WALKTHROUGH === "1") return tour;
  return "__TAURI_INTERNALS__" in window ? native : null;
}

function progressState(progress: Progress): AppUpdate {
  return progress.phase === "download"
    ? { kind: "downloading", percent: progress.percent }
    : { kind: "installing" };
}

type SetUpdate = Dispatch<SetStateAction<AppUpdate | undefined>>;

function nextOffer(version: string | null, previous: AppUpdate | undefined): AppUpdate | undefined {
  if (!version) return undefined;
  if (previous?.kind === "failed" && previous.version === version) return previous;
  return { kind: "available", version };
}

function useAvailableUpdate(setUpdate: SetUpdate, locked: RefObject<boolean>) {
  useEffect(() => {
    const source = backend();
    if (!source) return;
    let active = true;
    const check = () => {
      if (locked.current) return;
      void source
        .check()
        .catch(() => null)
        .then((version) => {
          if (active && !locked.current) setUpdate((previous) => nextOffer(version, previous));
        });
    };
    check();
    const timer = window.setInterval(check, 30 * 60 * 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [locked, setUpdate]);
}

/** A quiet check at startup and every 30 minutes. Only clicking the rail icon installs. */
export function useAppUpdate() {
  const [update, setUpdate] = useState<AppUpdate>();
  const locked = useRef(false);
  useAvailableUpdate(setUpdate, locked);
  const onUpdate = () => {
    const source = backend();
    if (!source || !update) return;
    if (update.kind === "ready") {
      setUpdate({ kind: "restarting" });
      void source.restart().catch((message: unknown) =>
        setUpdate({
          kind: "ready",
          message: typeof message === "string" ? message : "Restart failed. Try again",
        }),
      );
      return;
    }
    if (locked.current || (update.kind !== "available" && update.kind !== "failed")) return;
    const { version } = update;
    locked.current = true;
    setUpdate({ kind: "downloading", percent: null });
    void source
      .install(version, (progress) => setUpdate(progressState(progress)))
      .then(
        () => setUpdate({ kind: "ready" }),
        async () => {
          setUpdate(undefined);
          const offered = await source.check().catch(() => null);
          locked.current = false;
          setUpdate(nextOffer(offered, { kind: "failed", version }));
        },
      );
  };
  return { update, onUpdate };
}

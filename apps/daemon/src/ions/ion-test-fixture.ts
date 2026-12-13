import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG, saveUserConfig } from "@ion/config";
import { EV } from "@ion/schema";
import { type Mock, vi } from "vitest";
import { type Db, EventStore, openDb } from "../store/index.js";
import { allViews } from "../views/index.js";
import { Ions } from "./service.js";
import type { TurnOpts } from "./turn.js";

type Thread = { chatId: string; projectId: string };
type Turn = (
  ionId: string,
  text: string,
  options?: TurnOpts,
) => Promise<{ reply: string; threads: Thread[]; turnId?: string }>;

type Ask = (args: {
  chatId?: string;
  projectId?: string;
  text: string;
}) => Promise<{ chatId: string; runId: string }>;
type Fixture = {
  db: Db;
  store: EventStore;
  configFile: string;
  ask: Mock<Ask>;
  turn: Mock<Turn>;
  ions: () => Ions;
  said: (ionId: string) => { text: string; card?: unknown }[];
};

export function ionFixture(): Fixture {
  const db: Db = openDb(":memory:");
  const store = new EventStore(db, allViews);
  const configFile = join(mkdtempSync(join(tmpdir(), "ion-ions-")), "config.toml");
  saveUserConfig(configFile, {
    ...DEFAULT_CONFIG,
    projects: [
      { id: "storefront", path: "/p/storefront", starred: false },
      { id: "payments-api", path: "/p/payments-api", starred: false, harness: "opencode" },
      { id: "default", path: "/p/default", starred: false },
      { id: "private", path: "/p/private", starred: false, shareWithIon: false },
    ],
  });
  let n = 0;
  // A thread starts like a real ask: its chat (by ion), then the run.
  const ask = vi.fn(async (a: { chatId?: string; projectId?: string; text: string }) => {
    if (a.chatId) return { chatId: a.chatId, runId: `r${++n}` };
    const chatId = `t${++n}`;
    store.append({
      chatId,
      runId: null,
      origin: "daemon",
      type: EV.chatCreated,
      data: { title: a.text, projectId: a.projectId, by: "ion" },
    });
    return { chatId, runId: `r${n}` };
  });
  const turn = vi.fn<Turn>(async () => ({ reply: "ok", threads: [] }));
  const ions = () => new Ions({ store, db, configFile, runs: { ask }, turns: { turn } });
  const said = (ionId: string) =>
    store
      .read({ chatId: `ion:${ionId}` })
      .filter((e) => e.type === EV.ionSaid)
      .map((e) => e.data as { text: string; card?: unknown });
  return { db, store, configFile, ask, turn, ions, said };
}

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { EV } from "@ion/schema";
import { UserError } from "../api/errors.js";
import { type Sign, sameMark } from "../secrets/consent-key.js";
import type { Db, EventStore } from "../store/index.js";
import { needsView } from "../views/needs.js";
import type { NeedsService } from "./service.js";

/**
 * Something ion's sandbox blocked (the user, 2026-11-29: don't loosen it by default; ask when blocked): a hook that
 * couldn't write outside the chat's folder, or a local server that couldn't start in it. `key`: `hook:<id>` (yours),
 * `plugin:<plugin>:<part>` (a plugin's hook or server), `server:<name>` (your server); `hash`: what it runs now, so an
 * Always holds only until that changes.
 */
export type OutsideThing = { key: string; hash: string; name: string; kind: "hook" | "server" };

const ONCE = "Allow once";
const ALWAYS = "Always";
const NO = "No";
const CHOICES = [
  { label: ONCE, consequence: "Its next run only" },
  { label: ALWAYS, consequence: "Until what it runs changes, or you take it back in Settings" },
  { label: NO, consequence: "Not asked again in this chat" },
];

const questionOf = (t: OutsideThing) =>
  t.kind === "hook"
    ? `Let ${t.name} write outside the chat's folder?`
    : `${t.name} couldn't start in ion's sandbox. Run it outside?`;

type Deps = { store: EventStore; db: Db; needs: NeedsService; sign: Sign; file: string };

/**
 * ion's question when its sandbox blocked a hook or a server, and your answers: Allow once (its next run), Always
 * (kept in `outside.json` in ion's data folder, signed over what it runs, so one written by hand or a changed hook or
 * server asks again), No (not asked again in that chat while ion runs). One question at a time per thing.
 */
export class Outside {
  private readonly open = new Map<string, { needId: string; thing: OutsideThing }>();
  private readonly once = new Set<string>();
  private readonly no = new Set<string>();
  private readonly listeners: ((key: string) => void)[] = [];
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly d: Deps) {}

  /** ion's, at its start: kept in `outside.json` in its data folder; its questions from before are closed. */
  static at(d: Omit<Deps, "file"> & { dataDir: string }): Outside {
    const o = new Outside({ ...d, file: join(d.dataDir, "outside.json") });
    o.sweep();
    return o;
  }

  private read(): Record<string, string> {
    try {
      const v = JSON.parse(readFileSync(this.d.file, "utf8")) as { always?: Record<string, unknown> };
      return Object.fromEntries(
        Object.entries(v.always ?? {}).filter((e): e is [string, string] => typeof e[1] === "string"),
      );
    } catch {
      return {};
    }
  }

  private write(always: Record<string, string>): void {
    mkdirSync(dirname(this.d.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.d.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ always }, null, 2), { mode: 0o600 });
    renameSync(tmp, this.d.file);
  }

  private markOf(key: string, hash: string): Promise<string> {
    return this.d.sign(`outside:${JSON.stringify([key, hash])}`);
  }

  /** Whether you said Always to it, as it runs now. */
  async always(key: string, hash: string): Promise<boolean> {
    const mark = this.read()[key];
    return !!mark && sameMark(mark, await this.markOf(key, hash).catch(() => ""));
  }

  /** Whether it may run outside ion's sandbox now: Always, or an Allow once not used yet. */
  async allowed(t: Pick<OutsideThing, "key" | "hash">): Promise<boolean> {
    return this.once.has(t.key) || (await this.always(t.key, t.hash));
  }

  /** It ran outside: an Allow once is used up. */
  used(key: string): void {
    this.once.delete(key);
  }

  /** Called with its key when you allow something (a server is started again, outside); returns how to stop. */
  onAllow(f: (key: string) => void): () => void {
    this.listeners.push(f);
    return () => {
      const i = this.listeners.indexOf(f);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  /** Blocked by the sandbox: asked in the chat, unless asked already, allowed, or you said No in this chat. */
  async blocked(t: OutsideThing, at: { chatId: string; runId: string }): Promise<void> {
    if (this.open.has(t.key) || this.no.has(`${at.chatId}\0${t.key}`)) return;
    if (await this.allowed(t)) return;
    if (this.open.has(t.key)) return;
    const needId = this.d.needs.raiseAsk({
      ...at,
      question: questionOf(t),
      choices: CHOICES,
      noRemember: true,
      sandbox: true,
    });
    this.open.set(t.key, { needId, thing: t });
  }

  /**
   * At ion's start: its questions from before can't be answered (what they'd let out isn't known any more); each is
   * closed, and asked again if the sandbox blocks it again.
   */
  sweep(): void {
    const raised = this.d.store.read({ types: [EV.needRaised], newest: true, limit: 2000 });
    for (const e of raised) {
      const d = e.data as { needId?: string; sandbox?: boolean };
      if (!d.sandbox || !d.needId || !e.chatId || !e.runId) continue;
      if (needsView.find(this.d.db, d.needId)?.open)
        this.d.needs.askedAgain({ needId: d.needId, chatId: e.chatId, runId: e.runId });
    }
  }

  /** Whether this question is ion's about its sandbox. */
  owns(needId: string): boolean {
    return [...this.open.values()].some((o) => o.needId === needId);
  }

  /** Your answer: its choice (1-based) or its label. */
  answer(needId: string, pick: number | string): void {
    const entry = [...this.open.entries()].find(([, o]) => o.needId === needId);
    if (!entry) throw new UserError("That's already answered");
    const [key, { thing }] = entry;
    const label =
      typeof pick === "number" ? CHOICES[pick - 1]?.label : CHOICES.find((c) => c.label === pick)?.label;
    if (!label) throw new UserError("Pick Allow once, Always or No");
    const need = needsView.find(this.d.db, needId);
    this.d.needs.answered(needId, label, "chat");
    this.open.delete(key);
    if (label === NO) {
      if (need) this.no.add(`${need.chatId}\0${key}`);
      return;
    }
    if (label === ONCE) {
      this.once.add(key);
      return this.allow(key);
    }
    this.pending = this.pending.then(async () => {
      const mark = await this.markOf(key, thing.hash);
      this.write({ ...this.read(), [key]: mark });
      this.allow(key);
    });
  }

  private allow(key: string): void {
    for (const f of this.listeners) f(key);
  }

  /** Resolves once your last Always is kept. */
  settled(): Promise<void> {
    return this.pending;
  }

  /** Taken back in Settings: in the sandbox again (asked again if it's blocked). */
  forget(key: string): void {
    this.once.delete(key);
    const all = this.read();
    delete all[key];
    this.write(all);
  }
}

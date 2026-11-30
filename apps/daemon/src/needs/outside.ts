import { join } from "node:path";
import { bold, EV } from "@ion/schema";
import { type Sign, sameMark } from "../secrets/consent-key.js";
import type { Db, EventStore } from "../store/index.js";
import { needsView } from "../views/needs.js";
import { hasNeed, openWith, pickedLabel, readSection, writeSection } from "./kept-file.js";
import type { NeedsService } from "./service.js";

/**
 * Something ion's sandbox blocked (the user, 2026-11-29: don't loosen it by default; ask when blocked): a hook that
 * couldn't write outside the chat's folder, or a local server that couldn't start in it. `key`: `hook:<id>` (yours),
 * `plugin:<plugin>:<part>` (a plugin's hook or server), `server:<name>` (your server); `hash`: what it runs now, so an
 * Always holds only until that changes.
 */
export type OutsideThing = {
  key: string;
  hash: string;
  name: string;
  kind: "hook" | "server";
  /**
   * What it runs can change under the same command (a worktree script, an unpinned package; security review,
   * 2026-11-29): Allow once or No, never Always.
   */
  onceOnly?: true;
  /** A server with no sandbox at all (asked after the looser one wasn't enough), and the command it would run. */
  none?: true;
  line?: string;
  /** What it runs (a hook's command): shown to Auto's judge as data, so a hook's own work is judged by it. */
  runs?: string;
};

const ONCE = "Allow once";
const ALWAYS = "Always";
const NO = "No";
// The question box redesign (the user, 2026-11-30): one short line on each option's trade-off.
const CHOICES = [
  { label: ONCE, consequence: "Its next run only; ion asks again after that." },
  { label: ALWAYS, consequence: "No more asks until what it runs changes." },
  { label: NO, consequence: "It stays blocked; not asked again in this chat." },
];

const choicesOf = (t: OutsideThing) => (t.onceOnly ? CHOICES.filter((c) => c.label !== ALWAYS) : CHOICES);

/** ion's question, its name in bold, in about 4 lines (the question box redesign, the user, 2026-11-30). */
const questionOf = (t: OutsideThing) => {
  const name = bold(t.name);
  if (t.kind === "hook") return `Let ${name} write outside the chat's folder? ion's sandbox blocked it.`;
  // Security review, 2026-11-29: what each step lets it reach, plainly.
  if (t.none) return `Run ${name} with no sandbox? It could read ion's own files.`;
  return `${name} couldn't start in ion's sandbox. Loosen it? ion's own files stay out of its reach.`;
};

type Deps = { store: EventStore; db: Db; needs: NeedsService; sign: Sign; file: string };

/**
 * ion's question when its sandbox blocked a hook or a server, and your answers: Allow once (its next run), Always
 * (kept in `outside.json` in ion's data folder, signed over what it runs, so one written by hand or a changed hook or
 * server asks again), No (not asked again in that chat while ion runs). One question at a time per thing.
 */
export class Outside {
  private readonly open = new Map<string, { needId: string; thing: OutsideThing }>();
  /** Allow once, by key: for the chat that asked and what it ran then (security review, 2026-11-29). */
  private readonly once = new Map<string, { chatId: string; hash: string }>();
  private readonly no = new Set<string>();
  private readonly listeners: ((key: string, chatId: string) => void)[] = [];
  private pending: Promise<void> = Promise.resolve();

  constructor(private readonly d: Deps) {}

  /** ion's, at its start: kept in `outside.json` in its data folder; its questions from before are closed. */
  static at(d: Omit<Deps, "file"> & { dataDir: string }): Outside {
    const o = new Outside({ ...d, file: join(d.dataDir, "outside.json") });
    o.sweep();
    return o;
  }

  private read(): Record<string, string> {
    const all = readSection<unknown>(this.d.file, "always");
    return Object.fromEntries(
      Object.entries(all).filter((e): e is [string, string] => typeof e[1] === "string"),
    );
  }

  private write(always: Record<string, string>): void {
    writeSection(this.d.file, "always", always);
  }

  private markOf(key: string, hash: string): Promise<string> {
    return this.d.sign(`outside:${JSON.stringify([key, hash])}`);
  }

  /** Whether you said Always to it, as it runs now. */
  async always(key: string, hash: string): Promise<boolean> {
    const mark = this.read()[key];
    return !!mark && sameMark(mark, await this.markOf(key, hash).catch(() => ""));
  }

  /** Whether it may run outside ion's sandbox now, in this chat: Always, or this chat's Allow once, not used yet. */
  async allowed(t: Pick<OutsideThing, "key" | "hash">, chatId: string): Promise<boolean> {
    const o = this.once.get(t.key);
    if (o && o.chatId === chatId && o.hash === t.hash) return true;
    return this.always(t.key, t.hash);
  }

  /** It ran outside in this chat: that chat's Allow once is used up. */
  used(key: string, chatId: string): void {
    if (this.once.get(key)?.chatId === chatId) this.once.delete(key);
  }

  /**
   * Called with its key and the chat that asked when you allow something (that chat's server starts again, outside);
   * returns how to stop.
   */
  onAllow(f: (key: string, chatId: string) => void): () => void {
    this.listeners.push(f);
    return () => {
      const i = this.listeners.indexOf(f);
      if (i >= 0) this.listeners.splice(i, 1);
    };
  }

  /** Blocked by the sandbox: asked in the chat, unless asked already, allowed, or you said No in this chat. */
  async blocked(t: OutsideThing, at: { chatId: string; runId: string }): Promise<void> {
    if (this.open.has(t.key) || this.no.has(`${at.chatId}\0${t.key}`)) return;
    if (await this.allowed(t, at.chatId)) return;
    if (this.open.has(t.key)) return;
    this.ask(t, at);
  }

  private ask(t: OutsideThing, at: { chatId: string; runId: string }): void {
    const needId = this.d.needs.raiseAsk({
      ...at,
      question: questionOf(t),
      choices: choicesOf(t),
      ...(t.line ? { why: t.line } : {}),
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
    return hasNeed(this.open, needId);
  }

  /** Your answer: its choice (1-based) or its label. */
  answer(needId: string, pick: number | string): void {
    const [key, { thing }] = openWith(this.open, needId);
    const label = pickedLabel(choicesOf(thing), pick);
    const need = needsView.find(this.d.db, needId);
    this.d.needs.answered(needId, label, "chat");
    this.open.delete(key);
    if (!need) return;
    if (label === NO) return void this.no.add(`${need.chatId}\0${key}`);
    this.once.set(key, { chatId: need.chatId, hash: thing.hash });
    if (label === ONCE) return this.allow(key, need.chatId);
    // Kept signed; one that can't be kept (the keychain didn't answer) holds once here and is asked again, and the
    // chain goes on (security review, 2026-11-29: a rejection here was caught by nothing).
    this.pending = this.pending.then(async () => {
      try {
        const mark = await this.markOf(key, thing.hash);
        this.write({ ...this.read(), [key]: mark });
      } catch (e) {
        console.warn(`ion couldn't keep your Always for ${thing.name}: ${(e as Error).message}`);
        this.ask(thing, need);
      }
      this.allow(key, need.chatId);
    });
  }

  private allow(key: string, chatId: string): void {
    for (const f of this.listeners) f(key, chatId);
  }

  /** Resolves once your last Always is kept. */
  settled(): Promise<void> {
    return this.pending;
  }

  /** The keys kept for it: itself, one per project (`<key>@<project>`), and its no-sandbox ones (`<key>#none…`). */
  private keysOf(base: string): string[] {
    return Object.keys(this.read()).filter(
      (k) => k === base || (/^[@#]/.test(k.slice(base.length)) && k.startsWith(base)),
    );
  }

  /**
   * Whether you said Always to it in any project, as it runs now (Settings shows it). One kept before Always was per
   * project (no `@<project>`) isn't taken anywhere, so it isn't shown either (coordinator's review, 2026-11-29).
   */
  async alwaysAny(base: string, hash: string): Promise<boolean> {
    for (const k of this.keysOf(base))
      if (k.slice(base.length).includes("@") && (await this.always(k, hash))) return true;
    return false;
  }

  /** Taken back in Settings: in the sandbox again everywhere (asked again if it's blocked). */
  forget(base: string): void {
    const gone = new Set(this.keysOf(base));
    for (const k of this.once.keys())
      if (k === base || (k.startsWith(base) && /^[@#]/.test(k.slice(base.length)))) this.once.delete(k);
    this.write(Object.fromEntries(Object.entries(this.read()).filter(([k]) => !gone.has(k))));
  }
}

/** A server's Always, as Settings shows it: no sandbox, a looser one, or neither. */
export async function serverLevel(
  out: Pick<Outside, "alwaysAny">,
  key: string,
  hash: string,
): Promise<"none" | "loose" | null> {
  if (await out.alwaysAny(`${key}#none`, hash)) return "none";
  return (await out.alwaysAny(key, hash)) ? "loose" : null;
}

import { join } from "node:path";
import type { ApprovalRequest } from "@ion/adapter-kit";
import { EV } from "@ion/schema";
import type { Judge } from "../access/judge.js";
import { type Sign, sameMark } from "../secrets/consent-key.js";
import type { Db, EventStore } from "../store/index.js";
import { needsView } from "../views/needs.js";
import { inProject } from "../decisions/blocked.js";
import { type Item, type ItemsWhere, itemsText, itemText, shownTarget, wantsOf } from "./blocked.js";
import { hookNamesWrite } from "./hook-named.js";
import { hasNeed, openWith, pickedLabel, readSection, writeSection } from "./kept-file.js";
import type { NeedsService } from "./service.js";

/**
 * What ion's sandbox blocked: a hook, a server or an agent's run. `key`: per project for yours (`hook:<id>@<project>`,
 * `server:<name>@<project>`, `agent:<harness>@<project>`), a plugin part's own; `hash`: what it runs now.
 */
export type BlockedThing = {
  key: string;
  hash: string;
  name: string;
  kind: "hook" | "server" | "agent";
  /** What it runs can change under the same command (a worktree script, an unpinned package): never Always. */
  onceOnly?: true;
  /** What it runs (a hook's command): what it names literally may be its own write (`hook-named.ts`); never judged. */
  runs?: string;
  /** Where it runs (a hook's folder): its command's relative paths are read from here. */
  cwd?: string;
};

/** The call it was blocked in (already allowed by the gate), and the chat's access and request. */
export type BlockedAt = {
  chatId: string;
  runId: string;
  projectId: string;
  access: "auto" | "full";
  request: string;
  call?: Pick<ApprovalRequest, "toolName" | "kind" | "summary" | "input">;
};

const ONCE = "Allow once";
const ALWAYS = "Always";
const NO = "No";

/** Each option with one line on its trade-off (the question box redesign, the user, 2026-11-30). */
function choicesOf(t: BlockedThing, projectId: string) {
  const once =
    t.kind === "agent"
      ? "This chat, from its next run; asks again elsewhere."
      : "This chat only; asks again in another chat.";
  const all = [
    { label: ONCE, consequence: once },
    {
      label: `${ALWAYS} ${inProject(projectId)}`,
      consequence: "Every chat here, until what it runs changes.",
    },
    { label: NO, consequence: "It stays blocked; not asked again in this chat." },
  ];
  return t.onceOnly ? all.filter((c) => !c.label.startsWith(ALWAYS)) : all;
}

/**
 * ion's question, in about 4 lines (the question box redesign, the user, 2026-11-30): who wants what, ion's sandbox
 * blocked it, and why it asks (a risky item's line, or the judge's).
 */
function questionOf(line: string, why?: string): string {
  if (!why) return `${line}, which ion's sandbox blocked.`;
  const sentence = /^ion\b/.test(why) ? why : `It ${why}`;
  const stop = /[.!?]$/.test(why) ? "" : ".";
  return `${line}, which ion's sandbox blocked. ${sentence}${stop}`;
}

const sameItem = (a: Item, b: Item) => a.op === b.op && a.target === b.target;
const plain = (i: Item): Item => ({ op: i.op, target: i.target });
const union = (a: Item[], b: Item[]) => [...a, ...b.filter((x) => !a.some((y) => sameItem(x, y)))].map(plain);

/** One line of what's allowed for a chat: whose, what, and whether it's this chat's or the project's. */
export type AllowedLine = {
  key: string;
  who: string;
  kind: BlockedThing["kind"];
  op: Item["op"];
  target: string;
  shown: string;
  scope: "chat" | "project";
};

/** `project`: the one it was given in (commit review, 2026-11-29: shown from here, never from the key's text). */
type Kept = {
  name: string;
  kind: BlockedThing["kind"];
  hash: string;
  items: Item[];
  mark: string;
  project?: string;
};

/** The project an Always is for: the one kept with it, when its key is for it too (else none shown). */
const keptProject = (key: string, k: Pick<Kept, "project">): string | null =>
  k.project && key.endsWith(`@${k.project}`) ? k.project : null;
type Deps = {
  store: EventStore;
  db: Db;
  needs: NeedsService;
  sign: Sign;
  file: string;
  where: ItemsWhere;
  /** Auto's judge (its sandbox prompt); none: what Auto would judge is asked. */
  judge?: Judge;
};

/**
 * ion's one rule for what its sandbox blocked (the user, 2026-11-29): whoever approved the call covers what it needs.
 * Full: allowed for this chat. Auto: the judge sees the exact items with the call it allowed; if they fit, allowed for
 * this chat. Risky items, and what the judge doesn't allow, ask you: Allow once (this chat), Always (this project,
 * kept signed in `sandbox.json`, tied to what it runs; only ever your click), No (not again in this chat). ion's
 * folders are never allowed or asked, said once in the chat. Nothing allowed here ever changes the gate's decision.
 */
export class SandboxAsks {
  private readonly chat = new Map<string, { hash: string; items: Item[] }>();
  /** What you allowed once in a chat (by chat and key): listed in its side panel, taken back there. */
  private readonly yours = new Map<string, { name: string; kind: BlockedThing["kind"]; items: Item[] }>();
  private readonly open = new Map<
    string,
    { needId: string; thing: BlockedThing; items: Item[]; chatId: string; projectId: string }
  >();
  /** Chats that said No to a thing, and the refused lines already said in a chat (each said once). */
  private readonly saidNo = new Set<string>();
  private readonly said = new Set<string>();
  private pending: Promise<void> = Promise.resolve();
  private readonly listeners: ((key: string, chatId: string) => void)[] = [];

  constructor(private readonly d: Deps) {}

  static at(d: Omit<Deps, "file"> & { dataDir: string }): SandboxAsks {
    return new SandboxAsks({ ...d, file: join(d.dataDir, "sandbox.json") });
  }

  private read(): Record<string, Kept> {
    return readSection<Kept>(this.d.file, "allow");
  }

  private write(allow: Record<string, Kept>): void {
    writeSection(this.d.file, "allow", allow);
  }

  private markOf(key: string, hash: string, items: Item[]): Promise<string> {
    return this.d.sign(`sandbox:${JSON.stringify([key, hash, items.map(plain)])}`);
  }

  /** What may get through its sandbox now, in this chat: this chat's allows, and your Always as it runs now. */
  async allowedItems(t: Pick<BlockedThing, "key" | "hash">, chatId: string): Promise<Item[]> {
    const c = this.chat.get(`${chatId}\0${t.key}`);
    const here = c && c.hash === t.hash ? c.items : [];
    const k = this.read()[t.key];
    if (!k || k.hash !== t.hash || !Array.isArray(k.items)) return here;
    const ok = sameMark(k.mark, await this.markOf(t.key, t.hash, k.items).catch(() => ""));
    return ok ? union(here, k.items) : here;
  }

  /** Called with its key and chat when something is allowed (that chat's server starts again); returns how to stop. */
  onAllow(f: (key: string, chatId: string) => void): () => void {
    this.listeners.push(f);
    return () => void this.listeners.splice(this.listeners.indexOf(f) >>> 0, 1);
  }

  /** What ion's sandbox blocked for `t` in a call already allowed: decided as above. */
  async decide(t: BlockedThing, items: Item[], refused: { text: string }[], at: BlockedAt): Promise<void> {
    for (const r of refused) this.refusedLine(t, r.text, at);
    const allowed = await this.allowedItems(t, at.chatId);
    const fresh = items.filter((i) => !allowed.some((a) => sameItem(a, i)));
    const benign = fresh.filter((i) => i.benign && !i.risky);
    // Benign: allowed silently (log only). Nothing was decided by you, so nothing is said in the chat (live, 2026-11-29:
    // Playwright's start looked LaunchServices up in every chat, as opencode starts every server each run).
    if (benign.length) {
      this.grant(t, benign, at);
      console.info(`ion's sandbox: let ${t.name} ${itemsText(benign, this.d.where)} in ${at.chatId}`);
    }
    const ask = fresh.filter((i) => i.risky);
    const fits = this.hookOwn(
      t,
      fresh.filter((i) => !i.risky && !i.benign),
      at,
    );
    let why = ask.map((i) => i.risky).filter(Boolean)[0];
    if (fits.length) {
      const by = await this.cover(t, fits, at);
      if (by.allowed) this.grant(t, fits, at, by.line);
      else {
        ask.push(...fits);
        why ??= by.line;
      }
    }
    if (ask.length) this.ask(t, ask, at, why);
  }

  /**
   * A hook's own writes, to paths its command names literally (`hook-named.ts`; commit security review, 2026-11-29):
   * allowed for this chat silently, in code. Returns the rest, for the judge.
   */
  private hookOwn(t: BlockedThing, items: Item[], at: BlockedAt): Item[] {
    if (t.kind !== "hook" || !t.runs) return items;
    const o = {
      runs: t.runs,
      home: this.d.where.home,
      ...(t.onceOnly ? { onceOnly: t.onceOnly } : {}),
      ...(t.cwd ? { cwd: t.cwd } : {}),
    };
    const own = items.filter((i) => hookNamesWrite(o, i));
    if (!own.length) return items;
    this.grant(t, own, at);
    console.info(
      `ion's sandbox: let ${t.name} ${itemsText(own, this.d.where)} in ${at.chatId}: its command names it`,
    );
    return items.filter((i) => !own.includes(i));
  }

  /** Whether whoever approved the call covers these: Full does; in Auto, the judge's allow. */
  private async cover(
    t: BlockedThing,
    items: Item[],
    at: BlockedAt,
  ): Promise<{ allowed: boolean; line?: string }> {
    if (at.access === "full") return { allowed: true, line: "Full access" };
    if (!this.d.judge) return { allowed: false };
    const req = {
      requestId: `sandbox-${at.runId}`,
      toolId: `sandbox-${at.runId}`,
      ...(at.call ?? { toolName: t.kind, kind: t.kind, summary: `${t.name} runs`, input: {} }),
    } as ApprovalRequest;
    const sandbox = { thing: t.name, items: items.map((i) => itemText(i, this.d.where)) };
    const v = await this.d
      .judge({ projectId: at.projectId, text: at.request, req, sandbox })
      .catch(() => ({ verdict: "unsure" as const, reason: "ion couldn't decide" }));
    if (v.verdict === "allow")
      return { allowed: true, line: `fits ${JSON.stringify(req.summary)}, which the judge allowed` };
    return { allowed: false, line: `ion's judge: ${v.reason}` };
  }

  private grant(t: BlockedThing, items: Item[], at: { chatId: string; runId: string }, line?: string): void {
    const k = `${at.chatId}\0${t.key}`;
    const before = this.chat.get(k);
    this.chat.set(k, { hash: t.hash, items: union(before?.hash === t.hash ? before.items : [], items) });
    if (line) this.note(at, `ion let ${t.name} ${itemsText(items, this.d.where)}: ${line}`);
    for (const f of this.listeners) f(t.key, at.chatId);
  }

  /**
   * What's never allowed, said once per chat: in the chat for your hooks and servers; in ion's log for an agent, whose
   * own tools look around on ordinary work (live, 2026-11-29: opencode's git read other chats' worktrees).
   */
  private refusedLine(t: BlockedThing, text: string, at: BlockedAt): void {
    if (t.kind !== "agent") return this.note(at, `${t.name} ${text}`, `${t.key}\0${text}`);
    const once = `${at.chatId}\0${t.key}\0${text}`;
    if (this.said.has(once)) return;
    this.said.add(once);
    console.warn(`ion's sandbox: ${t.name} in ${at.chatId} ${text}`);
  }

  /** A line in the chat's step (`once`: said only the first time). */
  private note(at: { chatId: string; runId: string }, text: string, once?: string): void {
    if (once && this.said.has(`${at.chatId}\0${once}`)) return;
    if (once) this.said.add(`${at.chatId}\0${once}`);
    const data = { text: text.slice(0, 1000) };
    this.d.store.append({ chatId: at.chatId, runId: at.runId, origin: "daemon", type: EV.hookNoted, data });
  }

  private ask(t: BlockedThing, items: Item[], at: BlockedAt, why?: string): void {
    const k = `${at.chatId}\0${t.key}`;
    if (this.saidNo.has(k) || this.open.has(k)) return;
    const { line, wants } = wantsOf(t, items, this.d.where);
    const needId = this.d.needs.raiseAsk({
      chatId: at.chatId,
      runId: at.runId,
      question: questionOf(line, why),
      wants,
      choices: choicesOf(t, at.projectId),
      noRemember: true,
      sandbox: true,
    });
    this.open.set(k, {
      needId,
      thing: t,
      items: items.map(plain),
      chatId: at.chatId,
      projectId: at.projectId,
    });
  }

  /** Whether this question is ion's about its sandbox. */
  owns(needId: string): boolean {
    return hasNeed(this.open, needId);
  }

  /** Your answer: its choice (1-based) or its label. */
  answer(needId: string, pick: number | string): void {
    const [k, o] = openWith(this.open, needId);
    const label = pickedLabel(choicesOf(o.thing, o.projectId), pick);
    const need = needsView.find(this.d.db, needId);
    this.d.needs.answered(needId, label, "chat");
    this.open.delete(k);
    const at = { chatId: o.chatId, runId: need?.runId ?? "" };
    if (label === NO) return void this.saidNo.add(k);
    this.grant(o.thing, o.items, at);
    if (label === ONCE) {
      const before = this.yours.get(k)?.items ?? [];
      this.yours.set(k, { name: o.thing.name, kind: o.thing.kind, items: union(before, o.items) });
    }
    if (label.startsWith(ALWAYS))
      this.pending = this.pending.then(() => this.keep(o.thing, o.items, o.projectId));
  }

  /** Your Always, kept signed (merged with what you allowed it before); one that can't be kept holds in this chat. */
  private async keep(t: BlockedThing, items: Item[], project: string): Promise<void> {
    try {
      const all = this.read();
      const before = all[t.key]?.hash === t.hash ? (all[t.key]?.items ?? []) : [];
      const merged = union(before, items);
      const mark = await this.markOf(t.key, t.hash, merged);
      this.write({
        ...this.read(),
        [t.key]: { name: t.name, kind: t.kind, hash: t.hash, items: merged, mark, project },
      });
    } catch (e) {
      console.warn(`ion couldn't keep your Always for ${t.name}: ${(e as Error).message}`);
    }
  }

  /** Resolves once your last Always is kept. */
  settled(): Promise<void> {
    return this.pending;
  }

  /**
   * What's allowed past ion's sandbox for this chat, one line each (the user, 2026-11-29: the chat's side panel, never
   * Settings): this chat's Allow once items, and this project's Always items. What the judge, Full or ion allowed on
   * its own isn't listed: you didn't decide it.
   */
  async forChat(chatId: string, projectId: string | null): Promise<AllowedLine[]> {
    const lines: AllowedLine[] = [];
    const add = (
      key: string,
      x: { name: string; kind: string },
      items: Item[],
      scope: AllowedLine["scope"],
    ) => {
      for (const i of items)
        lines.push({
          key,
          who: x.name,
          kind: x.kind as AllowedLine["kind"],
          op: i.op,
          target: i.target,
          shown: shownTarget(i, this.d.where),
          scope,
        });
    };
    const kept = this.read();
    for (const [k, x] of this.yours) {
      const [chat, key = ""] = k.split("\0");
      const always = kept[key]?.items ?? [];
      if (chat === chatId)
        add(
          key,
          x,
          x.items.filter((i) => !always.some((a) => sameItem(a, i))),
          "chat",
        );
    }
    for (const [key, x] of Object.entries(kept))
      if (keptProject(key, x) === (projectId ?? "-") && Array.isArray(x.items))
        add(key, x, x.items, "project");
    return lines;
  }

  /** One line taken back from a chat's side panel: this chat's allow, or the project's Always. */
  async takeBackIn(chatId: string, key: string, item: Item, scope: AllowedLine["scope"]): Promise<void> {
    if (scope === "project") return this.takeBack(key, item);
    const k = `${chatId}\0${key}`;
    const y = this.yours.get(k);
    if (y) this.yours.set(k, { ...y, items: y.items.filter((i) => !sameItem(i, item)) });
    const c = this.chat.get(k);
    if (c) this.chat.set(k, { ...c, items: c.items.filter((i) => !sameItem(i, item)) });
    this.changed(key, chatId);
  }

  /**
   * Who runs with it starts again without what was taken back (commit security review, 2026-11-29): a server at once
   * (`*`: in every chat); a hook and an agent's run take it at their next start.
   */
  private changed(key: string, chatId: string): void {
    for (const f of this.listeners) f(key, chatId);
  }

  /** Every Always you gave, item by item (Settings). */
  async list(): Promise<
    {
      key: string;
      name: string;
      kind: string;
      project: string | null;
      items: (Item & { text: string; shown: string })[];
    }[]
  > {
    return Object.entries(this.read()).map(([key, k]) => ({
      key,
      name: k.name,
      kind: k.kind,
      project: keptProject(key, k),
      items: (k.items ?? []).map((i) => ({
        ...plain(i),
        text: itemText(i, this.d.where),
        shown: shownTarget(i, this.d.where),
      })),
    }));
  }

  /** Taken back in Settings: one item (or all of it); asked again next time it's blocked. */
  async takeBack(key: string, item?: Item): Promise<void> {
    await this.pending;
    const all = this.read();
    const k = all[key];
    // Out of every chat's allows too: the item taken back, or (all of it) the whole entry, asked again; never left
    // only because the kept file no longer has it (commit security review, 2026-11-29).
    for (const [c, v] of this.chat)
      if (c.endsWith(`\0${key}`))
        if (item) this.chat.set(c, { ...v, items: v.items.filter((i) => !sameItem(i, item)) });
        else this.chat.delete(c);
    this.changed(key, "*");
    if (!k) return;
    const items = item ? k.items.filter((i) => !sameItem(i, item)) : [];
    const rest = Object.fromEntries(Object.entries(all).filter(([x]) => x !== key));
    if (!items.length) return this.write(rest);
    const mark = await this.markOf(key, k.hash, items);
    this.write({ ...rest, [key]: { ...k, items, mark } });
  }
}

import type { HarnessAdapter } from "@ion/adapter-kit";
import type { HarnessInfo } from "@ion/schema";

/** How long after ion starts it reads the agents' model lists again (the first screens come first). */
const START_DELAY_MS = 20_000;

export type ModelListsDeps = {
  /** The agents ion lists. */
  ids: () => string[];
  adapter: (id: string) => HarnessAdapter | undefined;
  /** What ion knows of an agent now (only one installed and signed in is asked for its models). */
  known: (id: string) => Promise<HarnessInfo | undefined>;
  /** Reads the agent again, so what ion knows has its new list. */
  reread: (id: string) => Promise<void>;
};

/**
 * Each agent's model list read again in the background, never holding a screen (the user, 2026-11-29): a while after
 * ion starts, after a sign-in or out, and in the nightly upkeep; one agent at a time, so ion never starts several
 * agents' processes at once. A read that fails keeps the list ion has.
 */
export class ModelLists {
  private chain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly d: ModelListsDeps) {}

  /** One agent's list read again, after the ones already waiting; resolves once it's done. */
  refresh(id: string, o: { upkeep?: boolean } = {}): Promise<void> {
    const next = this.chain.then(() => this.one(id, o));
    this.chain = next.catch(() => {});
    return next;
  }

  /** Every agent's, one at a time (`upkeep`: the nightly one, which may also refresh an agent's own model cache). */
  async refreshAll(o: { upkeep?: boolean } = {}): Promise<void> {
    await Promise.all(this.d.ids().map((id) => this.refresh(id, o)));
  }

  /** Every agent's, a while after ion starts. */
  soon(delayMs = START_DELAY_MS): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refreshAll(), delayMs);
    this.timer.unref?.();
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  private async one(id: string, o: { upkeep?: boolean }): Promise<void> {
    const a = this.d.adapter(id);
    if (!a?.refreshModels) return;
    const info = await this.d.known(id).catch(() => undefined);
    if (!info?.installed || !info.signedIn) return;
    const answered = await a.refreshModels(o).catch(() => false);
    if (answered) await this.d.reread(id).catch(() => {});
  }
}

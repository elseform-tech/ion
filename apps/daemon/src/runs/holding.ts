/** Calls ion is holding, by run, and who to tell when a run starts or stops having any (re-review, 2026-11-21). */
export class Holding {
  private readonly count = new Map<string, number>();
  private readonly listeners = new Map<string, ((held: boolean) => void)[]>();

  listen(runId: string, f: (held: boolean) => void): void {
    this.listeners.set(runId, [...(this.listeners.get(runId) ?? []), f]);
  }

  async during<T>(runId: string, work: Promise<T>): Promise<T> {
    this.move(runId, 1);
    try {
      return await work;
    } finally {
      this.move(runId, -1);
    }
  }

  drop(runId: string): void {
    this.count.delete(runId);
    this.listeners.delete(runId);
  }

  private move(runId: string, by: number): void {
    const was = this.count.get(runId) ?? 0;
    const now = Math.max(0, was + by);
    this.count.set(runId, now);
    if ((was === 0) !== (now === 0)) for (const f of this.listeners.get(runId) ?? []) f(now > 0);
  }
}

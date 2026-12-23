import { createContextualError } from "./api-service-utils.js";
import type { BaseProvider } from "./providers/index.js";
import type { PriceData, Target } from "./poll-types.js";
import { notify } from "./poll-targets.js";

const MAX_HISTORY = 2;

interface History {
  prices: PriceData[];
  error: Error | undefined;
  receivedAt?: number;
  stale?: boolean;
}

export class QuoteHistory {
  private readonly entries = new Map<string, History>();

  public clear(): void {
    this.entries.clear();
  }

  public retain(targets: readonly Target[]): void {
    const keys = new Set(targets.map((target) => target.key));
    for (const key of this.entries.keys()) {
      if (!keys.has(key)) {
        this.entries.delete(key);
      }
    }
  }

  public replay(target: Target): void {
    const entry = this.entries.get(target.key);
    if (entry === undefined) {
      return;
    }
    const { error, prices } = entry;
    for (const subscriber of target.subscribers) {
      if (prices.length > 0) {
        notify(subscriber, () => {
          subscriber.onUpdatePriceData([...prices]);
        });
      }
      if (entry.stale === true) {
        notify(subscriber, () => {
          subscriber.onUpdateStale?.();
        });
      }
      if (error !== undefined) {
        notify(subscriber, () => {
          subscriber.onUpdateError(error);
        });
      }
    }
  }

  /** Mark age-based staleness independently of errors and return the next expiry delay. */
  public expire(
    targets: readonly Target[],
    now: number,
    wallTime: number,
    maxAge: ReadonlyMap<string, number> | number,
  ): number | undefined {
    let next: number | undefined;
    for (const target of targets) {
      const entry = this.entries.get(target.key);
      const price = entry?.prices[0];
      if (entry?.receivedAt === undefined || price === undefined || entry.stale === true) {
        continue;
      }
      const age = Math.max(now - entry.receivedAt, wallTime - price.date.getTime());
      const threshold = typeof maxAge === "number" ? maxAge : (maxAge.get(target.url) ?? 0);
      const remaining = threshold - age;
      if (remaining <= 0) {
        entry.stale = true;
        for (const subscriber of target.subscribers) {
          notify(subscriber, () => {
            subscriber.onUpdateStale?.();
          });
        }
      } else {
        next = Math.min(next ?? remaining, remaining);
      }
    }
    return next;
  }

  public reportError(target: Target, error: Error): void {
    const entry = this.entries.get(target.key) ?? { error: undefined, prices: [] };
    entry.error = error;
    this.entries.set(target.key, entry);
    for (const subscriber of target.subscribers) {
      notify(subscriber, () => {
        subscriber.onUpdateError(error, { ticker: target.ticker });
      });
    }
  }

  public receive(
    provider: BaseProvider.Api,
    target: Target,
    data: unknown,
    date: Date,
    receivedAt = date.getTime(),
  ): boolean {
    try {
      const value = provider.parseData(data, target.ticker);
      const observedAt = provider.observationDate?.(data, target.ticker);
      const previous = this.entries.get(target.key)?.prices ?? [];
      const current = observedAt === undefined ? { date, value } : { date, observedAt, value };
      const prices = [current, ...previous].slice(0, MAX_HISTORY);
      this.entries.set(target.key, { error: undefined, prices, receivedAt, stale: false });
      this.replay(target);
      return true;
    } catch (error: unknown) {
      this.reportError(target, createContextualError(error, { provider, ticker: target.ticker }));
      return false;
    }
  }
}

import { createContextualError } from "./api-service-utils.js";
import type { BaseProvider } from "./providers/index.js";
import type { PriceData, Target } from "./poll-types.js";
import { notify } from "./poll-targets.js";

const MAX_HISTORY = 2;

function validateObservationDate(observedAt: Date | undefined, receivedDate: Date): void {
  if (
    observedAt !== undefined &&
    observedAt.getTime() >
      Date.UTC(receivedDate.getUTCFullYear(), receivedDate.getUTCMonth(), receivedDate.getUTCDate())
  ) {
    throw new Error("future source date");
  }
}

function prependPrice(
  date: Date,
  value: number,
  observedAt: Date | undefined,
  previous: readonly PriceData[],
): PriceData[] {
  const current = observedAt === undefined ? { date, value } : { date, observedAt, value };
  const isSameObservation =
    observedAt !== undefined && previous[0]?.observedAt?.getTime() === observedAt.getTime();
  return isSameObservation
    ? [current, ...previous.slice(1)].slice(0, MAX_HISTORY)
    : [current, ...previous].slice(0, MAX_HISTORY);
}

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
      const observation = provider.parseObservation?.(data, target.ticker);
      const value = observation?.value ?? provider.parseData(data, target.ticker);
      const observedAt = observation?.observedAt;
      validateObservationDate(observedAt, date);
      const previous = this.entries.get(target.key)?.prices ?? [];
      if (observedAt !== undefined && previous[0]?.observedAt !== undefined) {
        const latest = previous[0].observedAt;
        if (observedAt.getTime() < latest.getTime()) {
          throw new Error("regressive source date");
        }
      }
      const prices = prependPrice(date, value, observedAt, previous);
      this.entries.set(target.key, { error: undefined, prices, receivedAt, stale: false });
      this.replay(target);
      return true;
    } catch (error: unknown) {
      this.reportError(target, createContextualError(error, { provider, ticker: target.ticker }));
      return false;
    }
  }
}

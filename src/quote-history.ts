import { createContextualError } from "./api-service-utils.js";
import type { BaseProvider } from "./providers/index.js";
import type { PriceData, Target } from "./poll-types.js";
import { notify } from "./poll-targets.js";
import { makeClockStamp, restoreClockStamp, type ClockStamp } from "./quote-checkpoint-model.js";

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
  /** Identity guard: history is only reused for the same pair on the same request URL. */
  url: string;
  receivedAt?: number;
  stale?: boolean;
}

export interface StoredQuote {
  readonly key: string;
  readonly url: string;
  readonly prices: readonly {
    readonly date: number;
    readonly observedAt?: number;
    readonly value: number;
  }[];
  readonly receivedAt: ClockStamp;
  readonly stale: boolean;
}

function identityOf(target: Target): string {
  return JSON.stringify([target.key, target.url]);
}

export class QuoteHistory {
  private readonly entries = new Map<string, History>();

  public clear(): void {
    this.entries.clear();
  }

  public export(targets: readonly Target[], wallNow: number, monotonicNow: number): StoredQuote[] {
    return targets.flatMap((target) => {
      const entry = this.entryFor(target);
      if (entry === undefined || entry.prices.length === 0 || entry.receivedAt === undefined) {
        return [];
      }
      return [
        {
          key: target.key,
          prices: entry.prices.map((price) => ({
            date: price.date.getTime(),
            ...(price.observedAt === undefined ? {} : { observedAt: price.observedAt.getTime() }),
            value: price.value,
          })),
          receivedAt: makeClockStamp(
            wallNow - Math.max(0, monotonicNow - entry.receivedAt),
            monotonicNow - Math.max(0, monotonicNow - entry.receivedAt),
          ),
          stale: entry.stale === true,
          url: target.url,
        },
      ];
    });
  }

  public restore(
    target: Target,
    stored: StoredQuote,
    wallNow: number,
    monotonicNow: number,
    savedBootId: string | null = null,
    currentBootId: string | null = null,
  ): boolean {
    const sameBoot =
      savedBootId !== null && currentBootId !== null && savedBootId === currentBootId;
    const receiptAge =
      sameBoot && stored.receivedAt.monotonicMs !== null
        ? Math.max(0, monotonicNow - stored.receivedAt.monotonicMs)
        : wallNow - stored.receivedAt.wallMs;
    if (
      stored.key !== target.key ||
      stored.url !== target.url ||
      stored.prices.length > MAX_HISTORY ||
      !Number.isFinite(stored.receivedAt.wallMs) ||
      (!sameBoot && stored.receivedAt.wallMs > wallNow + 60_000) ||
      receiptAge > 7 * 24 * 60 * 60 * 1000
    ) {
      return false;
    }
    const prices: PriceData[] = [];
    for (const item of stored.prices) {
      if (
        !Number.isFinite(item.value) ||
        !Number.isFinite(item.date) ||
        (!sameBoot && item.date > wallNow + 60_000) ||
        (item.observedAt !== undefined &&
          (!Number.isFinite(item.observedAt) ||
            (!sameBoot && item.observedAt > stored.receivedAt.wallMs + 60_000)))
      ) {
        return false;
      }
      prices.push({
        date: new Date(item.date),
        value: item.value,
        ...(item.observedAt === undefined ? {} : { observedAt: new Date(item.observedAt) }),
      });
    }
    if (prices.length === 0) {
      return false;
    }
    this.entries.set(target.key, {
      error: undefined,
      prices,
      receivedAt:
        restoreClockStamp(stored.receivedAt, savedBootId, currentBootId, wallNow, monotonicNow) ??
        monotonicNow,
      stale: stored.stale,
      url: target.url,
    });
    return true;
  }

  /**
   * Extension disable: drop transient error objects (which may carry foreign cause chains)
   * and keep only the bounded last valid quote, its receipt time and staleness.
   */
  public clearErrors(): void {
    for (const [key, entry] of this.entries) {
      entry.error = undefined;
      if (entry.prices.length === 0) {
        this.entries.delete(key);
      }
    }
  }

  /** True when a valid quote for this pair is retained from the same request URL. */
  public hasQuoteFor(target: Target): boolean {
    return (this.entryFor(target)?.prices.length ?? 0) > 0;
  }

  public retain(targets: readonly Target[]): void {
    const identities = new Set(targets.map((target) => identityOf(target)));
    for (const [key, entry] of this.entries) {
      if (!identities.has(JSON.stringify([key, entry.url]))) {
        this.entries.delete(key);
      }
    }
  }

  /** The entry for this pair, or undefined when it was recorded for another URL. */
  private entryFor(target: Target): History | undefined {
    const entry = this.entries.get(target.key);
    return entry?.url === target.url ? entry : undefined;
  }

  public replay(target: Target): void {
    const entry = this.entryFor(target);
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
      const entry = this.entryFor(target);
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
    const entry = this.entryFor(target) ?? { error: undefined, prices: [], url: target.url };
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
      const previous = this.entryFor(target)?.prices ?? [];
      if (observedAt !== undefined && previous[0]?.observedAt !== undefined) {
        const latest = previous[0].observedAt;
        if (observedAt.getTime() < latest.getTime()) {
          throw new Error("regressive source date");
        }
      }
      const prices = prependPrice(date, value, observedAt, previous);
      this.entries.set(target.key, {
        error: undefined,
        prices,
        receivedAt,
        stale: false,
        url: target.url,
      });
      this.replay(target);
      return true;
    } catch (error: unknown) {
      this.reportError(target, createContextualError(error, { provider, ticker: target.ticker }));
      return false;
    }
  }
}

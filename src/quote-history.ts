import { createContextualError } from "./api-service-utils.js";
import type { BaseProvider } from "./providers/index.js";
import type { PriceData, Target } from "./poll-types.js";
import { notify } from "./poll-targets.js";

const MAX_HISTORY = 2;

interface History {
  prices: PriceData[];
  error: Error | undefined;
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
          subscriber.onUpdatePriceData(prices.slice());
        });
      }
      if (error !== undefined) {
        notify(subscriber, () => {
          subscriber.onUpdateError(error);
        });
      }
    }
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

  public receive(provider: BaseProvider.Api, target: Target, data: unknown, date: Date): boolean {
    try {
      const value = provider.parseData(data, target.ticker);
      const previous = this.entries.get(target.key)?.prices ?? [];
      const prices = [{ date, value }, ...previous].slice(0, MAX_HISTORY);
      this.entries.set(target.key, { error: undefined, prices });
      this.replay(target);
      return true;
    } catch (error: unknown) {
      this.reportError(target, createContextualError(error, { provider, ticker: target.ticker }));
      return false;
    }
  }
}

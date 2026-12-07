import Gio from "gi://Gio";
import * as Config from "resource:///org/gnome/shell/misc/config.js";
import { idleAdd, timeoutAdd, timeoutRemove } from "./timeouts.js";
import * as HTTP from "./http.js";
import { getProvider, Providers, type BaseProvider } from "./providers/index.js";
import {
  CircuitBreaker,
  createContextualError,
  ERROR_MESSAGES,
  toError,
} from "./api-service-utils.js";

export interface PriceData {
  date: Date;
  value: number;
}

export interface Subscriber {
  options: BaseProvider.Options;
  onUpdateStart(): void;
  onUpdateError(error: Error, opts?: { ticker: BaseProvider.Ticker }): void;
  onUpdatePriceData(priceData: PriceData[]): void;
}

export { CircuitBreaker, ERROR_MESSAGES, createContextualError } from "./api-service-utils.js";

const MAX_HISTORY = 10;
const MILLISECONDS_PER_SECOND = 1000;
export const PERMANENT_ERROR_TIMEOUT = 60 * 60 * MILLISECONDS_PER_SECOND;

interface Target {
  key: string;
  ticker: BaseProvider.Ticker;
  url: string;
  subscribers: Subscriber[];
}

interface History {
  prices: PriceData[];
  error: Error | undefined;
}

function tickerKey(ticker: BaseProvider.Ticker): string {
  return JSON.stringify([ticker.base, ticker.quote]);
}

function notify(subscriber: Subscriber, callback: () => void): void {
  try {
    callback();
  } catch (error: unknown) {
    try {
      subscriber.onUpdateError(toError(error));
    } catch {
      // An individual widget must not interrupt the other subscribers.
    }
  }
}

/** One request in flight per provider; history contains validated prices only. */
class PollLoop {
  private readonly breaker = new CircuitBreaker();
  private readonly history = new Map<string, History>();
  private readonly attempts = new Map<string, number>();
  private targets: Target[] = [];
  private source: number | undefined;
  private cancellable: Gio.Cancellable | undefined;
  private blockedUntil = 0;
  private userAgent = HTTP.getDefaultUserAgent(undefined, Config.PACKAGE_VERSION);

  public constructor(private readonly provider: BaseProvider.Api) {}

  private cancel(): void {
    if (this.source !== undefined) {
      timeoutRemove(this.source);
      this.source = undefined;
    }
    this.cancellable?.cancel();
    this.cancellable = undefined;
  }

  public destroy(): void {
    this.cancel();
    this.targets = [];
    this.history.clear();
    this.attempts.clear();
    this.blockedUntil = 0;
    this.breaker.recordSuccess();
  }

  public setSubscribers(subscribers: Subscriber[], userAgent: string): void {
    this.userAgent = userAgent;
    const grouped = new Map<string, Target>();
    for (const subscriber of subscribers) {
      const { options } = subscriber;
      if (getProvider(options.api) !== this.provider) {
        continue;
      }
      try {
        const url = this.provider.getUrl(options);
        const ticker = { base: options.base, quote: options.quote };
        const key = tickerKey(ticker);
        const existing = grouped.get(key);
        if (existing === undefined) {
          grouped.set(key, { key, subscribers: [subscriber], ticker, url });
        } else {
          existing.subscribers.push(subscriber);
        }
      } catch (error: unknown) {
        notify(subscriber, () => {
          subscriber.onUpdateError(toError(error));
        });
      }
    }

    const next = [...grouped.values()];
    const changed =
      next.length !== this.targets.length ||
      next.some(
        (target, index) =>
          target.key !== this.targets[index]?.key || target.url !== this.targets[index]?.url,
      );
    this.targets = next;
    for (const key of this.history.keys()) {
      if (!grouped.has(key)) {
        this.history.delete(key);
      }
    }
    const urls = new Set(next.map((target) => target.url));
    for (const url of this.attempts.keys()) {
      if (!urls.has(url)) {
        this.attempts.delete(url);
      }
    }
    if (next.length === 0) {
      this.cancel();
      return;
    }

    for (const target of next) {
      const history = this.history.get(target.key);
      if (history === undefined) {
        continue;
      }
      for (const subscriber of target.subscribers) {
        if (history.prices.length > 0) {
          notify(subscriber, () => {
            subscriber.onUpdatePriceData(history.prices);
          });
        }
        const { error } = history;
        if (error !== undefined) {
          notify(subscriber, () => {
            subscriber.onUpdateError(error);
          });
        }
      }
    }

    if (changed) {
      this.cancel();
    }
    if (this.cancellable === undefined) {
      const cancellable = new Gio.Cancellable();
      this.cancellable = cancellable;
      this.source = idleAdd(() => {
        this.source = undefined;
        void this.run(cancellable);
      });
    }
  }

  private schedule(cancellable: Gio.Cancellable): void {
    if (this.cancellable !== cancellable || this.targets.length === 0) {
      return;
    }
    const interval = Math.max(5, this.provider.interval) * MILLISECONDS_PER_SECOND;
    const delay = Math.max(
      interval,
      Math.min(PERMANENT_ERROR_TIMEOUT, this.blockedUntil - Date.now()),
    );
    this.source = timeoutAdd(delay, () => {
      this.source = undefined;
      void this.run(cancellable);
    });
  }

  private reportError(target: Target, error: Error): void {
    const history = this.history.get(target.key) ?? { error: undefined, prices: [] };
    history.error = error;
    this.history.set(target.key, history);
    for (const subscriber of target.subscribers) {
      notify(subscriber, () => {
        subscriber.onUpdateError(error, { ticker: target.ticker });
      });
    }
  }

  private async run(cancellable: Gio.Cancellable): Promise<void> {
    try {
      if (this.cancellable !== cancellable) {
        return;
      }
      if (this.blockedUntil > Date.now() || this.breaker.isOpen()) {
        const error = new Error(ERROR_MESSAGES.PROVIDER_DISABLED);
        for (const target of this.targets) {
          this.reportError(target, error);
        }
        return;
      }
      const urls = [...new Set(this.targets.map((target) => target.url))];
      urls.sort((left, right) => (this.attempts.get(left) ?? 0) - (this.attempts.get(right) ?? 0));
      const url = urls[0];
      if (url === undefined) {
        return;
      }
      this.attempts.set(url, Date.now());
      for (const target of this.targets.filter((entry) => entry.url === url)) {
        for (const subscriber of target.subscribers) {
          notify(subscriber, () => {
            subscriber.onUpdateStart();
          });
        }
      }

      try {
        const data = await HTTP.getJSON(url, {
          cancellable,
          userAgent: this.userAgent,
        });
        if (this.cancellable !== cancellable) {
          return;
        }
        const date = new Date();
        let valid = false;
        for (const target of this.targets.filter((entry) => entry.url === url)) {
          try {
            const value = this.provider.parseData(data, target.ticker);
            const previous = this.history.get(target.key)?.prices ?? [];
            const prices = [{ date, value }, ...previous].slice(0, MAX_HISTORY);
            this.history.set(target.key, { error: undefined, prices });
            valid = true;
            for (const subscriber of target.subscribers) {
              notify(subscriber, () => {
                subscriber.onUpdatePriceData(prices);
              });
            }
          } catch (error: unknown) {
            this.reportError(
              target,
              createContextualError(error, { provider: this.provider, ticker: target.ticker }),
            );
          }
        }
        if (valid) {
          this.breaker.recordSuccess();
        } else {
          this.breaker.recordFailure();
        }
      } catch (error: unknown) {
        if (this.cancellable !== cancellable) {
          return;
        }
        if (HTTP.isErrTooManyRequests(error)) {
          this.blockedUntil = Date.now() + PERMANENT_ERROR_TIMEOUT;
        } else {
          this.breaker.recordFailure();
        }
        const contextual = createContextualError(error, { provider: this.provider });
        for (const target of this.targets.filter((entry) => entry.url === url)) {
          this.reportError(target, contextual);
        }
      }
    } catch (error: unknown) {
      if (this.cancellable === cancellable) {
        for (const target of this.targets) {
          this.reportError(target, toError(error));
        }
      }
    } finally {
      this.schedule(cancellable);
    }
  }
}

const pollLoops = [...new Set(Object.values(Providers))].map((provider) => new PollLoop(provider));

export function setSubscribers(subscribers: Subscriber[], metadata?: unknown): void {
  const userAgent = HTTP.getDefaultUserAgent(metadata, Config.PACKAGE_VERSION);
  const valid: Subscriber[] = [];
  for (const subscriber of subscribers) {
    try {
      getProvider(subscriber.options.api);
      valid.push(subscriber);
    } catch (error: unknown) {
      notify(subscriber, () => {
        subscriber.onUpdateError(toError(error));
      });
    }
  }
  for (const loop of pollLoops) {
    loop.setSubscribers(valid, userAgent);
  }
}

export function destroy(): void {
  for (const loop of pollLoops) {
    loop.destroy();
  }
}

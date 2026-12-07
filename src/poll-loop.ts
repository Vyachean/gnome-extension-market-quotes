import Gio from "gi://Gio";
import GLib from "gi://GLib";
import * as HTTP from "./http.js";
import { isPairRequestError } from "./http-error.js";
import {
  CircuitBreaker,
  createContextualError,
  ERROR_MESSAGES,
  toError,
} from "./api-service-utils.js";
import type { BaseProvider } from "./providers/index.js";
import { idleAdd, timeoutAdd, timeoutRemove } from "./timeouts.js";
import type { Subscriber, Target } from "./poll-types.js";
import { collectTargets, nextUrl, notify, sameTargets } from "./poll-targets.js";
import { QuoteHistory } from "./quote-history.js";

const RATE_LIMIT_COOLDOWN_MS = 3_600_000;
const MINIMUM_INTERVAL_SECONDS = 5;
const MILLISECONDS_PER_SECOND = 1000;
const MICROSECONDS_PER_MILLISECOND = 1000;

function monotonicTime(): number {
  return GLib.get_monotonic_time() / MICROSECONDS_PER_MILLISECOND;
}

/** One sequential request at a time per provider, with cancellable scheduling. */
export class PollLoop {
  private readonly provider: BaseProvider.Api;
  private readonly request: typeof HTTP.getJSON;
  private readonly breaker = new CircuitBreaker(monotonicTime);
  private readonly history = new QuoteHistory();
  private readonly attempts = new Map<string, number>();
  private targets: Target[] = [];
  private source: number | undefined;
  private cancellable: Gio.Cancellable | undefined;
  private blockedUntil = 0;
  private userAgent = "";

  public constructor(provider: BaseProvider.Api, request = HTTP.getJSON) {
    this.provider = provider;
    this.request = request;
  }

  private cancel(): void {
    if (this.source !== undefined) {
      timeoutRemove(this.source);
      this.source = undefined;
    }
    const active = this.cancellable;
    this.cancellable = undefined;
    active?.cancel();
  }

  public destroy(): void {
    this.cancel();
    this.targets = [];
    this.history.clear();
    this.attempts.clear();
    this.blockedUntil = 0;
    this.breaker.recordSuccess();
  }

  public setSubscribers(subscribers: readonly Subscriber[], userAgent: string): void {
    this.userAgent = userAgent;
    const next = collectTargets(this.provider, subscribers);
    const changed = !sameTargets(next, this.targets);
    this.targets = next;
    this.history.retain(next);
    const urls = new Set(next.map((target) => target.url));
    for (const url of this.attempts.keys()) {
      if (!urls.has(url)) {
        this.attempts.delete(url);
      }
    }
    if (changed || next.length === 0) {
      this.cancel();
    }
    if (next.length === 0) {
      return;
    }
    for (const target of next) {
      this.history.replay(target);
    }
    if (this.cancellable === undefined) {
      const cancellable = new Gio.Cancellable();
      this.cancellable = cancellable;
      this.source = idleAdd(() => {
        this.start(cancellable);
      });
    }
  }

  private start(cancellable: Gio.Cancellable): void {
    this.source = undefined;
    this.run(cancellable).catch((error: unknown) => {
      if (this.cancellable === cancellable) {
        this.reportAll(toError(error));
      }
    });
  }

  private schedule(cancellable: Gio.Cancellable): void {
    if (this.cancellable !== cancellable || this.targets.length === 0) {
      return;
    }
    const interval =
      Math.max(MINIMUM_INTERVAL_SECONDS, this.provider.interval) * MILLISECONDS_PER_SECOND;
    const delay = Math.ceil(Math.max(interval, this.blockedUntil - monotonicTime()));
    this.source = timeoutAdd(delay, () => {
      this.start(cancellable);
    });
  }

  private reportAll(error: Error): void {
    for (const target of this.targets) {
      this.history.reportError(target, error);
    }
  }

  private forUrl(url: string): Target[] {
    return this.targets.filter((target) => target.url === url);
  }

  private startUpdates(url: string): void {
    for (const target of this.forUrl(url)) {
      for (const subscriber of target.subscribers) {
        notify(subscriber, () => {
          subscriber.onUpdateStart();
        });
      }
    }
  }

  private receive(url: string, data: unknown): void {
    const date = new Date();
    // A malformed pair must not open the circuit for unrelated pairs.
    this.breaker.recordSuccess();
    for (const target of this.forUrl(url)) {
      this.history.receive(this.provider, target, data, date);
    }
  }

  private reportTransportError(url: string, error: unknown): void {
    if (HTTP.isErrTooManyRequests(error)) {
      this.blockedUntil = monotonicTime() + RATE_LIMIT_COOLDOWN_MS;
      this.reportAll(new Error(ERROR_MESSAGES.RATE_LIMITED));
      return;
    } else if (isPairRequestError(error)) {
      // A valid HTTP response for a missing market does not imply provider outage.
      this.breaker.recordSuccess();
    } else {
      this.breaker.recordFailure();
      if (this.breaker.isOpen()) {
        this.reportAll(new Error(ERROR_MESSAGES.PROVIDER_DISABLED));
        return;
      }
    }
    for (const target of this.forUrl(url)) {
      this.history.reportError(
        target,
        createContextualError(error, { provider: this.provider, ticker: target.ticker }),
      );
    }
  }

  private async run(cancellable: Gio.Cancellable): Promise<void> {
    try {
      if (this.cancellable !== cancellable) {
        return;
      }
      if (this.blockedUntil > monotonicTime()) {
        this.reportAll(new Error(ERROR_MESSAGES.RATE_LIMITED));
        return;
      }
      if (this.breaker.isOpen()) {
        this.reportAll(new Error(ERROR_MESSAGES.PROVIDER_DISABLED));
        return;
      }
      const url = nextUrl(this.targets, this.attempts);
      if (url === undefined) {
        return;
      }
      this.attempts.set(url, monotonicTime());
      this.startUpdates(url);
      if (this.cancellable !== cancellable) {
        return;
      }
      try {
        const data = await this.request(url, { cancellable, userAgent: this.userAgent });
        if (this.cancellable === cancellable) {
          this.receive(url, data);
        }
      } catch (error: unknown) {
        if (this.cancellable === cancellable) {
          this.reportTransportError(url, error);
        }
      }
    } finally {
      this.schedule(cancellable);
    }
  }
}

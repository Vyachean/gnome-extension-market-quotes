import Gio from "gi://Gio";
import * as HTTP from "./http.js";
import { CircuitBreaker, toError } from "./api-service-utils.js";
import type { BaseProvider } from "./providers/index.js";
import { timeoutRemove } from "./timeouts.js";
import type { Subscriber, Target } from "./poll-types.js";
import { collectTargets, nextUrl, startUpdates, targetsForUrl } from "./poll-targets.js";
import { QuoteHistory } from "./quote-history.js";
import * as PollConstants from "./poll-constants.js";
import { RefreshQueue } from "./refresh-queue.js";
import { requestRefresh, updateNetworkAvailability } from "./poll-refresh.js";
import { checkAge, reportTargets, schedulePoll } from "./poll-timers.js";
import { reportTransportFailure, resumeTransport } from "./poll-transport.js";
export class PollLoop {
  private readonly provider: BaseProvider.Api;
  private readonly request: typeof HTTP.getJSON;
  private readonly now: () => number;
  private readonly interval: number;
  private readonly breaker: CircuitBreaker;
  private readonly history = new QuoteHistory();
  private readonly attempts = new Map<string, number>();
  private targets: Target[] = [];
  private source: number | undefined;
  private ageSource: number | undefined;
  private cancellable: Gio.Cancellable | undefined;
  private activeUrl: string | undefined;
  private nextAllowed = 0;
  private blockedUntil = 0;
  private rateLimitUntil = 0;
  private serverBlockedUntil = 0;
  private failures = 0;
  private blockedError: Error | undefined;
  private userAgent = "";
  private online = true;
  private readonly refreshQueue = new RefreshQueue();
  private readonly refreshIntents = new Set<string>();
  public constructor(
    provider: BaseProvider.Api,
    request = HTTP.getJSON,
    now = PollConstants.monotonicTime,
  ) {
    this.provider = provider;
    this.request = request;
    this.now = now;
    this.interval =
      Math.max(PollConstants.MINIMUM_INTERVAL_SECONDS, provider.interval) *
      PollConstants.MILLISECONDS_PER_SECOND;
    this.breaker = new CircuitBreaker(now);
  }
  public owns(provider: BaseProvider.Api): boolean {
    return this.provider === provider;
  }
  private cancelRequest(): void {
    if (this.source !== undefined) {
      timeoutRemove(this.source);
      this.source = undefined;
    }
    if (this.activeUrl !== undefined) {
      this.nextAllowed = Math.max(this.nextAllowed, this.now() + this.interval);
      this.activeUrl = undefined;
    }
    const active = this.cancellable;
    this.cancellable = undefined;
    active?.cancel();
  }
  public destroy(): void {
    this.cancelRequest();
    timeoutRemove(this.ageSource);
    this.ageSource = undefined;
    this.targets = [];
    this.history.clear();
    this.attempts.clear();
    this.refreshIntents.clear();
  }
  public setSubscribers(subscribers: readonly Subscriber[], userAgent: string): void {
    this.userAgent = userAgent;
    const next = collectTargets(this.provider, subscribers);
    this.targets = next;
    this.history.retain(next);
    const urls = new Set(next.map((target) => target.url));
    this.refreshQueue.retain(urls);
    for (const url of this.refreshIntents) {
      if (!urls.has(url)) {
        this.refreshIntents.delete(url);
      }
    }
    for (const url of this.attempts.keys()) {
      if (!urls.has(url)) {
        this.attempts.delete(url);
      }
    }
    if (next.length === 0 || (this.activeUrl !== undefined && !urls.has(this.activeUrl))) {
      this.cancelRequest();
    }
    if (next.length === 0) {
      this.refreshQueue.clear();
      timeoutRemove(this.ageSource);
      this.ageSource = undefined;
      return;
    }
    for (const target of next) {
      this.history.replay(target);
    }
    this.checkAge();
    if (
      this.blockedError &&
      Math.max(this.blockedUntil, this.rateLimitUntil, this.serverBlockedUntil) > this.now()
    ) {
      this.reportAll(this.blockedError);
    }
    if (this.online && this.cancellable === undefined) {
      const cancellable = new Gio.Cancellable();
      this.cancellable = cancellable;
      this.schedule(cancellable);
    }
  }
  public setNetworkAvailable(available: boolean): void {
    this.online = updateNetworkAvailability(
      available,
      this.online,
      this.refreshIntents,
      this.targets,
      this.refreshQueue,
      () => {
        this.cancelRequest();
      },
      () => {
        this.resumeAfterTransportChange();
      },
    );
  }
  public invalidateTransport(): void {
    this.cancelRequest();
    this.resumeAfterTransportChange();
  }
  public requestRefresh(subscriber: Subscriber): void {
    const target = this.targets.find((candidate) => candidate.subscribers.includes(subscriber));
    if (target === undefined) {
      return;
    }
    requestRefresh(
      target.url,
      this.online,
      this.activeUrl,
      this.now(),
      this.targets,
      [this.nextAllowed, this.blockedUntil, this.rateLimitUntil, this.serverBlockedUntil],
      this.refreshIntents,
      this.refreshQueue,
      () => {
        if (this.cancellable !== undefined && this.source !== undefined) {
          timeoutRemove(this.source);
          this.source = undefined;
          this.schedule(this.cancellable);
        }
      },
    );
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
    if (this.cancellable !== cancellable || this.targets.length === 0 || !this.online) {
      return;
    }
    this.source = schedulePoll(
      this.now(),
      [this.nextAllowed, this.blockedUntil, this.rateLimitUntil, this.serverBlockedUntil],
      () => {
        this.start(cancellable);
      },
    );
  }
  private checkAge(): void {
    this.ageSource = checkAge(
      this.targets,
      this.history,
      this.now(),
      this.interval,
      this.ageSource,
      () => {
        this.ageExpired();
      },
    );
  }
  private ageExpired(): void {
    this.ageSource = undefined;
    this.checkAge();
  }
  private reportAll(error: Error): void {
    reportTargets(this.targets, this.history, error);
  }
  private resetRecovery(): void {
    this.failures = 0;
    this.blockedUntil = 0;
    this.rateLimitUntil = 0;
    this.blockedError = undefined;
    this.breaker.recordSuccess();
  }
  private resumeAfterTransportChange(): void {
    if (this.targets.length > 0) {
      this.checkAge();
    }
    const state = resumeTransport(
      {
        blockedError: this.blockedError,
        blockedUntil: this.blockedUntil,
        failures: this.failures,
        rateLimitUntil: this.rateLimitUntil,
        serverBlockedUntil: this.serverBlockedUntil,
      },
      this.now(),
    );
    this.blockedUntil = state.blockedUntil;
    this.blockedError = state.blockedError;
    if (this.online && this.targets.length > 0 && this.cancellable === undefined) {
      const cancellable = new Gio.Cancellable();
      this.cancellable = cancellable;
      this.schedule(cancellable);
    }
  }
  private receive(url: string, data: unknown): void {
    const date = new Date();
    this.resetRecovery();
    this.refreshIntents.delete(url);
    this.refreshQueue.delete(url);
    for (const target of targetsForUrl(this.targets, url)) {
      this.history.receive(this.provider, target, data, date, this.now());
    }
    this.checkAge();
  }
  private reportTransportError(url: string, error: unknown): void {
    this.refreshIntents.delete(url);
    this.refreshQueue.delete(url);
    reportTransportFailure(
      url,
      error,
      this.provider,
      this.targets,
      this.history,
      this.breaker,
      this.now(),
      this.interval,
      {
        blockedError: this.blockedError,
        blockedUntil: this.blockedUntil,
        failures: this.failures,
        rateLimitUntil: this.rateLimitUntil,
        serverBlockedUntil: this.serverBlockedUntil,
      },
      (state) => {
        this.failures = state.failures;
        this.blockedUntil = state.blockedUntil;
        this.rateLimitUntil = state.rateLimitUntil;
        this.serverBlockedUntil = state.serverBlockedUntil;
        this.blockedError = state.blockedError;
      },
      (blocked) => {
        this.reportAll(blocked);
      },
    );
  }
  private async run(cancellable: Gio.Cancellable): Promise<void> {
    try {
      if (this.cancellable !== cancellable) {
        return;
      }
      if (
        this.blockedUntil > this.now() ||
        this.rateLimitUntil > this.now() ||
        this.serverBlockedUntil > this.now() ||
        this.nextAllowed > this.now()
      ) {
        return;
      }
      if (this.breaker.isOpen()) {
        this.blockedUntil = this.now() + this.interval;
        return;
      }
      const url = this.refreshQueue.take(nextUrl(this.targets, this.attempts));
      if (url === undefined) {
        return;
      }
      this.attempts.set(url, this.now());
      this.activeUrl = url;
      this.nextAllowed = this.now() + this.interval;
      startUpdates(this.targets, url);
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
      } finally {
        if (this.cancellable === cancellable) {
          this.activeUrl = undefined;
          this.nextAllowed = this.now() + this.interval;
        }
      }
    } finally {
      this.schedule(cancellable);
    }
  }
}

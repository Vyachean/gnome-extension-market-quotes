import Gio from "gi://Gio";
import * as HTTP from "./http.js";
import { CircuitBreaker, toError } from "./api-service-utils.js";
import type { BaseProvider } from "./providers/index.js";
import { timeoutRemove } from "./timeouts.js";
import type { Subscriber, Target } from "./poll-types.js";
import { configureTargets } from "./poll-targets.js";
import { QuoteHistory } from "./quote-history.js";
import * as PollConstants from "./poll-constants.js";
import { RefreshQueue } from "./refresh-queue.js";
import { requestSubscriberRefresh, updateNetworkAvailability } from "./poll-refresh.js";
import { reportTargets, schedulePoll } from "./poll-timers.js";
import { updateAgeTimer } from "./poll-age.js";
import {
  reportTransportError,
  resumeAfterTransportChange,
  transportDeadlines,
} from "./poll-transport.js";
import { receiveQuote } from "./poll-receive.js";
import { runPoll } from "./poll-runner.js";
import type { FailureState } from "./poll-failures.js";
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
    const next = configureTargets(
      this.provider,
      subscribers,
      this.history,
      this.refreshQueue,
      this.refreshIntents,
      this.attempts,
      this.activeUrl,
      () => {
        this.cancelRequest();
      },
      () => {
        timeoutRemove(this.ageSource);
        this.ageSource = undefined;
      },
    );
    this.targets = next;
    if (next.length === 0) {
      return;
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
    const previous = this.online;
    this.online = available;
    updateNetworkAvailability(
      available,
      previous,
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
    if (this.activeUrl !== undefined && this.refreshIntents.has(this.activeUrl)) {
      this.refreshQueue.enqueue(this.activeUrl);
    }
    this.cancelRequest();
    this.resumeAfterTransportChange();
  }
  public requestRefresh(subscriber: Subscriber): void {
    requestSubscriberRefresh(
      subscriber,
      this.targets,
      this.online,
      this.activeUrl,
      this.now(),
      this.deadlines(),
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
    this.source = schedulePoll(this.now(), this.deadlines(), () => {
      this.start(cancellable);
    });
  }
  private checkAge(): void {
    this.ageSource = updateAgeTimer(
      this.targets,
      this.history,
      this.now(),
      this.interval,
      this.ageSource,
      () => {
        this.ageSource = undefined;
        this.checkAge();
      },
    );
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
  private deadlines(): readonly number[] {
    return transportDeadlines(
      this.nextAllowed,
      this.blockedUntil,
      this.rateLimitUntil,
      this.serverBlockedUntil,
    );
  }
  private failureState(): FailureState {
    return {
      blockedError: this.blockedError,
      blockedUntil: this.blockedUntil,
      failures: this.failures,
      rateLimitUntil: this.rateLimitUntil,
      serverBlockedUntil: this.serverBlockedUntil,
    };
  }
  private resumeAfterTransportChange(): void {
    resumeAfterTransportChange(
      this.failureState(),
      this.now(),
      this.targets.length > 0,
      this.online,
      this.cancellable !== undefined,
      this.checkAge.bind(this),
      () => {
        const cancellable = new Gio.Cancellable();
        this.cancellable = cancellable;
        this.schedule(cancellable);
      },
      (state) => {
        this.blockedUntil = state.blockedUntil;
        this.blockedError = state.blockedError;
      },
    );
  }
  private receive(url: string, data: unknown): void {
    receiveQuote(
      this.provider,
      url,
      data,
      this.targets,
      this.history,
      this.refreshQueue,
      this.refreshIntents,
      this.now(),
      new Date(),
      this.resetRecovery.bind(this),
      this.checkAge.bind(this),
    );
  }
  private reportTransportError(url: string, error: unknown): void {
    reportTransportError(
      url,
      error,
      this.provider,
      this.targets,
      this.history,
      this.breaker,
      this.now(),
      this.interval,
      this.failureState(),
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
      this.refreshIntents,
      this.refreshQueue,
    );
  }
  private async run(cancellable: Gio.Cancellable): Promise<void> {
    await runPoll(cancellable, {
      attempts: this.attempts,
      breakerOpen: () => this.breaker.isOpen(),
      cancellable: () => this.cancellable,
      deadlines: () => this.deadlines(),
      fail: this.reportTransportError.bind(this),
      interval: this.interval,
      now: this.now,
      queue: this.refreshQueue,
      receive: this.receive.bind(this),
      request: this.request,
      schedule: this.schedule.bind(this),
      setActiveUrl: (url) => {
        this.activeUrl = url;
      },
      setNextAllowed: (time) => {
        this.nextAllowed = time;
      },
      targets: () => this.targets,
      userAgent: () => this.userAgent,
    });
  }
}

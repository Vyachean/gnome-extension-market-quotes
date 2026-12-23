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
import { removePoll, reportTargets } from "./poll-timers.js";
import { scheduleTargetPoll } from "./poll-loop-schedule.js";
import { startPoll } from "./poll-loop-start.js";
import { updateAgeTimer } from "./poll-age.js";
import { transportDeadlines } from "./poll-transport.js";
import { handlePollError } from "./poll-loop-error.js";
import { resumePollLoop } from "./poll-loop-resume.js";
import { receiveQuote } from "./poll-receive.js";
import { runPoll } from "./poll-runner.js";
import { currentFailureState, resetFailureState, type FailureState } from "./poll-failures.js";
import * as Intervals from "./intervals.js";
export class PollLoop {
  private readonly provider: BaseProvider.Api;
  private readonly request: typeof HTTP.getJSON;
  private readonly now: () => number;
  private readonly interval: number;
  private readonly breaker: CircuitBreaker;
  private readonly history = new QuoteHistory();
  private readonly attempts = new Map<string, number>();
  private readonly due = new Map<string, number>();
  private readonly completed = new Map<string, number>();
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
      Math.max(Intervals.MINIMUM_INTERVAL_SECONDS, provider.interval) *
      PollConstants.MILLISECONDS_PER_SECOND;
    this.breaker = new CircuitBreaker(now);
  }
  public owns(provider: BaseProvider.Api): boolean {
    return this.provider === provider;
  }
  private cancelRequest(): void {
    if (this.source !== undefined) {
      removePoll(this.source);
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
    this.due.clear();
    this.completed.clear();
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
      this.due,
      this.completed,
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
    const target = this.targets.find((candidate) => candidate.subscribers.includes(subscriber));
    if (target !== undefined) {
      this.due.set(target.url, this.now());
    }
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
          removePoll(this.source);
          this.source = undefined;
          this.schedule(this.cancellable);
        }
      },
    );
  }
  private start(cancellable: Gio.Cancellable): void {
    this.source = undefined;
    startPoll(
      () => this.cancellable === cancellable,
      () => this.run(cancellable),
      (error) => {
        this.reportAll(toError(error));
      },
    );
  }
  private schedule(cancellable: Gio.Cancellable): void {
    if (this.cancellable !== cancellable || this.targets.length === 0 || !this.online) {
      return;
    }
    this.source = scheduleTargetPoll(
      this.now(),
      this.deadlines(),
      this.targets,
      this.due,
      this.start.bind(this, cancellable),
    );
  }
  private checkAge(): void {
    this.ageSource = updateAgeTimer(
      this.targets,
      this.history,
      this.now(),
      this.interval,
      this.ageSource,
      this.checkAge.bind(this),
    );
  }
  private reportAll(error: Error): void {
    reportTargets(this.targets, this.history, error);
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
    return currentFailureState(
      this.failures,
      this.blockedUntil,
      this.rateLimitUntil,
      this.serverBlockedUntil,
      this.blockedError,
    );
  }
  private resumeAfterTransportChange(): void {
    resumePollLoop({
      checkAge: this.checkAge.bind(this),
      hasTargets: this.targets.length > 0,
      now: this.now(),
      online: this.online,
      running: this.cancellable !== undefined,
      start: () => {
        const cancellable = new Gio.Cancellable();
        this.cancellable = cancellable;
        this.schedule(cancellable);
      },
      state: this.failureState(),
      updateBlocked: (state) => {
        this.blockedUntil = state.blockedUntil;
        this.blockedError = state.blockedError;
      },
    });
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
      () => {
        Object.assign(this, resetFailureState(this.breaker));
      },
      this.checkAge.bind(this),
    );
  }
  private reportTransportError(url: string, error: unknown): void {
    handlePollError({
      breaker: this.breaker,
      error,
      history: this.history,
      intents: this.refreshIntents,
      interval: this.interval,
      now: this.now(),
      provider: this.provider,
      queue: this.refreshQueue,
      reportAll: this.reportAll.bind(this),
      setState: (state) => {
        this.failures = state.failures;
        this.blockedUntil = state.blockedUntil;
        this.rateLimitUntil = state.rateLimitUntil;
        this.serverBlockedUntil = state.serverBlockedUntil;
        this.blockedError = state.blockedError;
      },
      state: this.failureState(),
      targets: this.targets,
      url,
    });
  }
  private async run(cancellable: Gio.Cancellable): Promise<void> {
    await runPoll(cancellable, {
      attempts: this.attempts,
      breakerOpen: () => this.breaker.isOpen(),
      cancellable: () => this.cancellable,
      completed: this.completed,
      deadlines: this.deadlines.bind(this),
      due: this.due,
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

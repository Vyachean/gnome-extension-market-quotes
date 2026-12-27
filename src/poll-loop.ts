import Gio from "gi://Gio";
import * as HTTP from "./http.js";
import { CircuitBreaker, toError } from "./api-service-utils.js";
import type { BaseProvider } from "./providers/index.js";
import type { Subscriber, Target } from "./poll-types.js";
import { clearLiveState, configureTargets } from "./poll-targets.js";
import { QuoteHistory } from "./quote-history.js";
import * as PollConstants from "./poll-constants.js";
import { RefreshQueue } from "./refresh-queue.js";
import { requestSubscriberRefresh, updateNetworkAvailability } from "./poll-refresh.js";
import { removePoll, reportTargets } from "./poll-timers.js";
import { PollLoopTiming, scheduleCurrentPoll } from "./poll-loop-schedule.js";
import { startPoll } from "./poll-loop-start.js";
import { PollAgeTimer } from "./poll-age.js";
import {
  reportTransportError as reportTransportFailure,
  resumeAfterTransportChange,
} from "./poll-transport.js";
import { resetFailureState, type FailureState } from "./poll-failures.js";
import { runPoll } from "./poll-runner.js";
import { receiveQuote } from "./poll-receive.js";
import * as Intervals from "./intervals.js";
import type { CheckpointEntry } from "./quote-checkpoint.js";
export class PollLoop {
  private readonly provider: BaseProvider.Api;
  private readonly request: typeof HTTP.getJSON;
  private readonly now: () => number;
  private readonly interval: number;
  private readonly breaker: CircuitBreaker;
  private readonly history = new QuoteHistory();
  private readonly ageTimer = new PollAgeTimer();
  private readonly timing = new PollLoopTiming();
  private readonly attempts = new Map<string, number>();
  private readonly due = new Map<string, number>();
  private readonly completed = new Map<string, number>();
  private targets: Target[] = [];
  private source: number | undefined;
  private cancellable: Gio.Cancellable | undefined;
  private activeUrl: string | undefined;
  private failureState: FailureState = {
    blockedError: undefined,
    blockedUntil: 0,
    failures: 0,
    rateLimitUntil: 0,
    serverBlockedUntil: 0,
  };
  private userAgent = "";
  private online = true;
  private readonly refreshQueue = new RefreshQueue();
  private readonly refreshIntents = new Set<string>();
  private stateChanged: (() => void) | undefined;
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
  public onStateChanged(callback: () => void): void {
    this.stateChanged = callback;
  }
  public restoreCheckpoint(entries: readonly CheckpointEntry[], wallNow: number): void {
    const now = this.now();
    const targetsByUrl = new Map(this.targets.map((target) => [target.url, target]));
    for (const entry of entries) {
      const target = targetsByUrl.get(entry.url);
      if (target === undefined) {continue;}
      const remaining = (deadline: number): number =>
        Math.max(0, Math.min(7 * 24 * 60 * 60 * 1000, deadline - wallNow));
      this.attempts.set(
        entry.url,
        now - Math.min(7 * 24 * 60 * 60 * 1000, Math.max(0, wallNow - entry.attemptedAt)),
      );
      this.completed.set(
        entry.url,
        now - Math.min(7 * 24 * 60 * 60 * 1000, Math.max(0, wallNow - entry.completedAt)),
      );
      this.due.set(entry.url, now + remaining(entry.completedAt + target.interval));
      this.failureState = {
        ...this.failureState,
        blockedUntil: now + remaining(entry.blockedUntil),
        rateLimitUntil: now + remaining(entry.rateLimitUntil),
        serverBlockedUntil: now + remaining(entry.serverBlockedUntil),
      };
      for (const quote of entry.quotes) {this.history.restore(target, quote, wallNow, now);}
    }
  }

  public checkpoint(wallNow: number): CheckpointEntry[] {
    const byUrl = new Map<string, CheckpointEntry>();
    for (const target of this.targets) {
      const prior = byUrl.get(target.url);
      const attempt = this.attempts.get(target.url) ?? this.now();
      const completed = this.completed.get(target.url) ?? this.now();
      const convert = (time: number): number =>
        wallNow +
        Math.max(-7 * 24 * 60 * 60 * 1000, Math.min(7 * 24 * 60 * 60 * 1000, time - this.now()));
      const quote = this.history.export([target], wallNow, this.now());
      byUrl.set(target.url, {
        attemptedAt: Math.max(prior?.attemptedAt ?? 0, convert(attempt)),
        blockedUntil: convert(this.failureState.blockedUntil),
        completedAt: Math.max(prior?.completedAt ?? 0, convert(completed)),
        quotes: [...(prior?.quotes ?? []), ...quote].slice(-128),
        rateLimitUntil: convert(this.failureState.rateLimitUntil),
        serverBlockedUntil: convert(this.failureState.serverBlockedUntil),
        url: target.url,
      });
    }
    return [...byUrl.values()];
  }
  private cancelRequest(): void {
    if (this.source !== undefined) {
      removePoll(this.source);
      this.source = undefined;
    }
    if (this.activeUrl !== undefined) {
      this.timing.deferUntil(this.now() + this.interval);
      this.activeUrl = undefined;
    }
    const active = this.cancellable;
    this.cancellable = undefined;
    active?.cancel();
  }
  /** Extension disable: stop I/O and callbacks; keep cadence, last valid quote and cooldowns. */
  public suspend(): void {
    this.cancelRequest();
    this.ageTimer.clear();
    this.targets = [];
    clearLiveState(this.refreshQueue, this.refreshIntents, this.due, this.history);
  }

  /** Forget all per-URL state, including cadence, history and attempts. */
  public destroy(): void {
    this.suspend();
    this.history.clear();
    this.attempts.clear();
    this.completed.clear();
  }
  public setSubscribers(
    subscribers: readonly Subscriber[],
    userAgent: string,
    schedule = true,
  ): void {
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
        this.ageTimer.clear();
      },
      this.now(),
    );
    this.targets = next;
    if (next.length === 0 || !schedule) {
      return;
    }
    this.checkAge();
    if (
      this.failureState.blockedError &&
      Math.max(
        this.failureState.blockedUntil,
        this.failureState.rateLimitUntil,
        this.failureState.serverBlockedUntil,
      ) > this.now()
    ) {
      reportTargets(this.targets, this.history, this.failureState.blockedError);
    }
    if (this.online && this.cancellable !== undefined && this.source !== undefined) {
      removePoll(this.source);
      this.source = undefined;
      this.schedule(this.cancellable);
    } else if (this.online && this.cancellable === undefined) {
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
      this.timing.deadlines(this.failureState),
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
        reportTargets(this.targets, this.history, toError(error));
      },
    );
  }
  private schedule(cancellable: Gio.Cancellable): void {
    this.source = scheduleCurrentPoll(
      this.source,
      this.cancellable === cancellable,
      this.online,
      this.now(),
      this.timing.deadlines(this.failureState),
      this.targets,
      this.due,
      new Set(this.refreshQueue.values()),
      this.start.bind(this, cancellable),
    );
  }
  private checkAge(): void {
    this.ageTimer.update(
      this.targets,
      this.history,
      this.now(),
      this.interval,
      this.checkAge.bind(this),
    );
  }
  private resumeAfterTransportChange(): void {
    resumeAfterTransportChange(
      this.failureState,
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
        this.failureState = state;
      },
    );
  }
  private reportTransportError(url: string, error: unknown): void {
    reportTransportFailure(
      url,
      error,
      this.provider,
      this.targets,
      this.history,
      this.breaker,
      this.now(),
      this.interval,
      this.failureState,
      (state) => {
        this.failureState = state;
      },
      (issue) => {
        reportTargets(this.targets, this.history, issue);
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
      completed: this.completed,
      deadlines: () => this.timing.deadlines(this.failureState),
      due: this.due,
      fail: this.reportTransportError.bind(this),
      interval: this.interval,
      now: this.now,
      queue: this.refreshQueue,
      receive: (url, data) => {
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
            const { serverBlockedUntil } = this.failureState;
            Object.assign(this.failureState, resetFailureState(this.breaker), {
              serverBlockedUntil,
            });
          },
          this.checkAge.bind(this),
        );
      },
      request: this.request,
      schedule: this.schedule.bind(this),
      setActiveUrl: (url) => {
        this.activeUrl = url;
      },
      setNextAllowed: this.timing.setNextAllowed.bind(this.timing),
      targets: () => this.targets,
      userAgent: () => this.userAgent,
    });
    if (this.cancellable === cancellable) {this.stateChanged?.();}
  }
}

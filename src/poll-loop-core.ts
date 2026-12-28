import Gio from "gi://Gio";
import * as HTTP from "./http.js";
import { CircuitBreaker, toError } from "./api-service-utils.js";
import type { BaseProvider } from "./providers/index.js";
import type { Target } from "./poll-types.js";
import { QuoteHistory } from "./quote-history.js";
import * as PollConstants from "./poll-constants.js";
import { RefreshQueue } from "./refresh-queue.js";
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
import { notify } from "./poll-targets.js";
import * as Intervals from "./intervals.js";

/**
 * Internal state, request cycle and transport bridge of PollLoop. PollLoop extends this
 * class and keeps the public API; nothing here is exported beyond the module.
 */
export class PollLoopCore {
  protected readonly provider: BaseProvider.Api;
  protected readonly request: typeof HTTP.getJSON;
  protected readonly now: () => number;
  protected readonly interval: number;
  protected readonly breaker: CircuitBreaker;
  protected readonly history = new QuoteHistory();
  protected readonly ageTimer = new PollAgeTimer();
  protected readonly timing = new PollLoopTiming();
  protected readonly attempts = new Map<string, number>();
  protected readonly due = new Map<string, number>();
  protected readonly completed = new Map<string, number>();
  protected readonly restoredAttemptBasis = new Map<string, number>();
  protected readonly restoredIdentities = new Set<string>();
  protected targets: Target[] = [];
  protected source: number | undefined;
  protected cancellable: Gio.Cancellable | undefined;
  protected activeUrl: string | undefined;
  protected failureState: FailureState = {
    blockedError: undefined,
    blockedUntil: 0,
    failures: 0,
    rateLimitUntil: 0,
    serverBlockedUntil: 0,
  };
  protected userAgent = "";
  protected online = true;
  protected readonly refreshQueue = new RefreshQueue();
  protected readonly refreshIntents = new Set<string>();
  /** Persists the current state; resolves once the write settles and never rejects. */
  protected stateChanged: (() => Promise<void>) | undefined;
  protected constructor(
    provider: BaseProvider.Api,
    request: typeof HTTP.getJSON,
    now: () => number,
  ) {
    this.provider = provider;
    this.request = request;
    this.now = now;
    this.interval =
      Math.max(Intervals.MINIMUM_INTERVAL_SECONDS, provider.interval) *
      PollConstants.MILLISECONDS_PER_SECOND;
    this.breaker = new CircuitBreaker(now);
  }
  /** Apply the host window and restored provider cadence when a real service generation starts. */
  public beginGeneration(): void {
    const now = this.now();
    const restoredBasis = Math.max(
      Number.NEGATIVE_INFINITY,
      ...this.attempts.values(),
      ...this.completed.values(),
    );
    this.timing.deferUntil(
      Math.max(
        now + HTTP.HOST_WINDOW_MS,
        restoredBasis === Number.NEGATIVE_INFINITY ? now : restoredBasis + this.interval,
      ),
    );
  }
  protected cancelRequest(): void {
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
  protected start(cancellable: Gio.Cancellable): void {
    this.source = undefined;
    startPoll(
      () => this.cancellable === cancellable,
      () => this.run(cancellable),
      (error) => {
        reportTargets(this.targets, this.history, toError(error));
      },
    );
  }
  protected schedule(cancellable: Gio.Cancellable): void {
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
  protected checkAge(): void {
    this.ageTimer.update(
      this.targets,
      this.history,
      this.now(),
      this.interval,
      this.checkAge.bind(this),
    );
  }
  protected notifyScheduleChanged(): void {
    for (const target of this.targets) {
      for (const subscriber of target.subscribers) {
        notify(subscriber, () => subscriber.onScheduleChanged?.());
      }
    }
  }
  protected resumeAfterTransportChange(): void {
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
  protected reportTransportError(url: string, error: unknown): void {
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
  protected async run(cancellable: Gio.Cancellable): Promise<void> {
    const persist = this.stateChanged;
    await runPoll(cancellable, {
      afterRequest:
        persist === undefined
          ? undefined
          : async () => {
              await persist();
            },
      attempts: this.attempts,
      // The attempt must be durable before any network I/O for it starts.
      beforeRequest:
        persist === undefined
          ? undefined
          : async () => {
              await persist();
            },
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
      restoredAttemptBasis: this.restoredAttemptBasis,
      restoredIdentities: this.restoredIdentities,
      schedule: this.schedule.bind(this),
      scheduleChanged: this.notifyScheduleChanged.bind(this),
      setActiveUrl: (url) => {
        this.activeUrl = url;
      },
      setNextAllowed: this.timing.setNextAllowed.bind(this.timing),
      targets: () => this.targets,
      userAgent: () => this.userAgent,
    });
  }
}

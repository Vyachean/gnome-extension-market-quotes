import Gio from "gi://Gio";
import * as HTTP from "./http.js";
import type { BaseProvider } from "./providers/index.js";
import type { Subscriber } from "./poll-types.js";
import { clearLiveState, configureTargets, effectiveCadence } from "./poll-targets.js";
import * as PollConstants from "./poll-constants.js";
import { requestSubscriberRefresh, updateNetworkAvailability } from "./poll-refresh.js";
import { removePoll, reportTargets } from "./poll-timers.js";
import { PollLoopCore } from "./poll-loop-core.js";
import type { CheckpointEntry } from "./quote-checkpoint-model.js";
import {
  exportPollCheckpoint,
  restorePollCheckpoint,
  type PollCheckpointState,
} from "./poll-checkpoint.js";

export class PollLoop extends PollLoopCore {
  public snapshot(options: BaseProvider.Options):
    | {
        readonly online: boolean;
        readonly cadence: number;
        readonly dueIn: number;
        readonly deadlineIn: number;
        readonly cooldownIn: number;
        readonly queued: boolean;
        readonly inFlight: boolean;
        readonly restored: boolean;
        readonly receiptAge: number | undefined;
        readonly waiting: boolean;
      }
    | undefined {
    const url = this.provider.getUrl(options);
    const target = this.targets.find(
      (candidate) =>
        candidate.url === url && candidate.key === JSON.stringify([options.base, options.quote]),
    );
    if (target === undefined) {
      return undefined;
    }
    const cadence = effectiveCadence(this.targets).get(url);
    if (cadence === undefined) {
      return undefined;
    }
    const now = this.now();
    const deadlines = this.timing.deadlines(this.failureState);
    const dueAt = this.due.get(url) ?? now;
    const basis = this.restoredAttemptBasis.get(url);
    const receiptAge = this.history.elapsed(target, now, Date.now());
    return {
      cadence,
      cooldownIn: Math.max(
        0,
        this.failureState.blockedUntil - now,
        this.failureState.rateLimitUntil - now,
        this.failureState.serverBlockedUntil - now,
      ),
      deadlineIn: Math.max(0, ...deadlines.map((deadline) => deadline - now)),
      dueIn: Math.max(0, dueAt - now),
      inFlight: this.activeUrl === url,
      online: this.online,
      queued: this.refreshQueue.has(url),
      receiptAge,
      restored: basis !== undefined && now < basis + cadence,
      waiting: this.activeUrl !== undefined && this.activeUrl !== url && dueAt <= now,
    };
  }
  public constructor(
    provider: BaseProvider.Api,
    request = HTTP.getJSON,
    now = PollConstants.monotonicTime,
  ) {
    super(provider, request, now);
  }
  public owns(provider: BaseProvider.Api): boolean {
    return this.provider === provider;
  }
  public onStateChanged(callback?: () => Promise<void>): void {
    this.stateChanged = callback;
  }
  public restoreCheckpoint(
    entries: readonly CheckpointEntry[],
    wallNow: number,
    savedBootId: string | null = null,
    currentBootId: string | null = null,
  ): void {
    restorePollCheckpoint(this.checkpointState(), entries, wallNow, savedBootId, currentBootId);
  }

  public checkpoint(wallNow: number): CheckpointEntry[] {
    return exportPollCheckpoint(this.checkpointState(), wallNow);
  }
  private checkpointState(): PollCheckpointState {
    return {
      attempts: this.attempts,
      completed: this.completed,
      due: this.due,
      failureState: this.failureState,
      history: this.history,
      now: this.now,
      provider: this.provider,
      restoredAttemptBasis: this.restoredAttemptBasis,
      restoredIdentities: this.restoredIdentities,
      targets: this.targets,
    };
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
    this.restoredAttemptBasis.clear();
    this.restoredIdentities.clear();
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
      this.restoredAttemptBasis,
      this.restoredIdentities,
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
    this.notifyScheduleChanged();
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
}

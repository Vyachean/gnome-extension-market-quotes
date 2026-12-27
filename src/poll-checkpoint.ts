import type { BaseProvider } from "./providers/index.js";
import { effectiveCadence } from "./poll-targets.js";
import type { FailureState, Target } from "./poll-types.js";
import type { QuoteHistory } from "./quote-history.js";
import {
  makeClockStamp,
  remainingClockStamp,
  restoreClockStamp,
  type CheckpointEntry,
  type ClockStamp,
} from "./quote-checkpoint-model.js";

/** Loop state that checkpoint restore/export reads or updates in place. */
export interface PollCheckpointState {
  readonly provider: BaseProvider.Api;
  readonly targets: readonly Target[];
  readonly history: QuoteHistory;
  readonly attempts: Map<string, number>;
  readonly completed: Map<string, number>;
  readonly restoredAttemptBasis: Map<string, number>;
  readonly restoredIdentities: Set<string>;
  readonly due: Map<string, number>;
  /** Updated in place so that the owning loop keeps the same failure-state object. */
  readonly failureState: FailureState;
  readonly now: () => number;
}

export function restorePollCheckpoint(
  state: PollCheckpointState,
  entries: readonly CheckpointEntry[],
  wallNow: number,
  savedBootId: string | null,
  currentBootId: string | null,
): void {
  const now = state.now();
  for (const entry of entries) {
    const target = state.targets.find(
      (candidate) =>
        candidate.key === entry.key &&
        candidate.url === entry.url &&
        entry.provider === state.provider.apiName,
    );
    if (target === undefined) {
      continue;
    }
    state.restoredIdentities.add(`${entry.url}\n${entry.key}`);
    const attempted = restoreClockStamp(entry.attempted, savedBootId, currentBootId, wallNow, now);
    const completed = restoreClockStamp(entry.completed, savedBootId, currentBootId, wallNow, now);
    if (attempted !== undefined) {
      state.attempts.set(
        entry.url,
        Math.max(attempted, state.attempts.get(entry.url) ?? attempted),
      );
    }
    if (completed !== undefined) {
      state.completed.set(
        entry.url,
        Math.max(completed, state.completed.get(entry.url) ?? completed),
      );
    }
    // Keep a restored interrupted attempt separate from live cancellation pacing.
    if (attempted !== undefined && (completed === undefined || attempted > completed)) {
      state.restoredAttemptBasis.set(
        entry.url,
        Math.max(attempted, state.restoredAttemptBasis.get(entry.url) ?? attempted),
      );
      const cadence = effectiveCadence(state.targets).get(entry.url) ?? target.interval;
      state.due.set(entry.url, Math.max(now, attempted + cadence, state.due.get(entry.url) ?? now));
    } else if (completed !== undefined) {
      const cadence = effectiveCadence(state.targets).get(entry.url) ?? target.interval;
      state.due.set(entry.url, Math.max(now, completed + cadence, state.due.get(entry.url) ?? now));
    }
    const remaining = (stamp: CheckpointEntry["cooldownUntil"]): number =>
      remainingClockStamp(stamp, savedBootId, currentBootId, wallNow, now);
    const failure = state.failureState;
    Object.assign(failure, {
      blockedUntil: Math.max(failure.blockedUntil, now + remaining(entry.cooldownUntil)),
      rateLimitUntil: Math.max(failure.rateLimitUntil, now + remaining(entry.rateLimitUntil)),
      serverBlockedUntil: Math.max(
        failure.serverBlockedUntil,
        now + remaining(entry.serverCooldownUntil),
      ),
    });
    for (const quote of entry.quotes) {
      state.history.restore(target, quote, wallNow, now, savedBootId, currentBootId);
    }
  }
}

export function exportPollCheckpoint(
  state: PollCheckpointState,
  wallNow: number,
): CheckpointEntry[] {
  return state.targets.map((target) => {
    const monotonicNow = state.now();
    const failure = state.failureState;
    const deadlineStamp = (deadline: number): ClockStamp | null =>
      deadline > monotonicNow
        ? makeClockStamp(
            wallNow + deadline - monotonicNow,
            Number.isFinite(deadline) && deadline >= 0 ? deadline : null,
          )
        : null;
    const eventStamp = (event: number | undefined): ClockStamp | null =>
      event === undefined
        ? null
        : makeClockStamp(
            wallNow + event - monotonicNow,
            Number.isFinite(event) && event >= 0 ? event : null,
          );
    const quote = state.history.export([target], wallNow, monotonicNow);
    return {
      attempted: eventStamp(state.attempts.get(target.url)),
      completed: eventStamp(state.completed.get(target.url)),
      cooldownUntil: deadlineStamp(failure.blockedUntil),
      key: target.key,
      provider: state.provider.apiName,
      quotes: quote,
      rateLimitUntil: deadlineStamp(failure.rateLimitUntil),
      serverCooldownUntil: deadlineStamp(failure.serverBlockedUntil),
      url: target.url,
    };
  });
}

import { schedulePoll } from "./poll-timers.js";
import type { Target } from "./poll-types.js";
import type { FailureState } from "./poll-failures.js";
import { transportDeadlines } from "./poll-transport.js";

export class PollLoopTiming {
  private nextAllowed = 0;
  public setNextAllowed(time: number): void {
    this.nextAllowed = time;
  }
  public deferUntil(time: number): void {
    this.nextAllowed = Math.max(this.nextAllowed, time);
  }
  public deadlines(state: FailureState): readonly number[] {
    return transportDeadlines(
      this.nextAllowed,
      state.blockedUntil,
      state.rateLimitUntil,
      state.serverBlockedUntil,
    );
  }
}

export function scheduleTargetPoll(
  now: number,
  deadlines: readonly number[],
  targets: readonly Target[],
  due: ReadonlyMap<string, number>,
  queued: ReadonlySet<string>,
  callback: () => void,
): number {
  const earliest = Math.min(
    ...targets.map((target) => (queued.has(target.url) ? now : (due.get(target.url) ?? now))),
  );
  return schedulePoll(now, [...deadlines, earliest], callback);
}

export function scheduleCurrentPoll(
  currentSource: number | undefined,
  current: boolean,
  online: boolean,
  now: number,
  deadlines: readonly number[],
  targets: readonly Target[],
  due: ReadonlyMap<string, number>,
  queued: ReadonlySet<string>,
  callback: () => void,
): number | undefined {
  if (!current || targets.length === 0 || !online) {
    return currentSource;
  }
  return scheduleTargetPoll(now, deadlines, targets, due, queued, callback);
}

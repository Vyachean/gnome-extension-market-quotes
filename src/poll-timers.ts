import { idleAdd, timeoutAdd, timeoutRemove } from "./timeouts.js";
import * as PollConstants from "./poll-constants.js";
import type { Target } from "./poll-types.js";
import type { QuoteHistory } from "./quote-history.js";

export function schedulePoll(
  now: number,
  deadlines: readonly number[],
  callback: () => void,
): number {
  const delay = PollConstants.scheduleDelay(now, ...deadlines);
  return delay === 0
    ? idleAdd(callback)
    : timeoutAdd(Math.min(delay, PollConstants.MAX_TIMER_DELAY_MS), callback);
}

export function scheduleAgeCheck(
  targets: readonly Target[],
  history: QuoteHistory,
  now: number,
  interval: number,
  previousSource: number | undefined,
  onExpire: () => void,
): number | undefined {
  timeoutRemove(previousSource);
  const count = new Set(targets.map((target) => target.url)).size;
  const maxAge = count * (interval + PollConstants.REQUEST_TIME_BUDGET_MS) + interval;
  const next = history.expire(targets, now, Date.now(), maxAge);
  if (next === undefined) {
    return undefined;
  }
  return timeoutAdd(Math.ceil(Math.min(next, PollConstants.MAX_AGE_CHECK_MS)), onExpire);
}

export function reportTargets(
  targets: readonly Target[],
  history: QuoteHistory,
  error: Error,
): void {
  for (const target of targets) {
    history.reportError(target, error);
  }
}

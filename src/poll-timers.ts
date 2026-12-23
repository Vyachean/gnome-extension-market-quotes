import { idleAdd, timeoutAdd, timeoutRemove } from "./timeouts.js";
import * as PollConstants from "./poll-constants.js";
import type { Target } from "./poll-types.js";
import type { QuoteHistory } from "./quote-history.js";

export interface PollTimer {
  readonly add: (delay: number, callback: () => void) => number;
  readonly remove: (source: number) => void;
}

const defaultPollTimer: PollTimer = {
  add: (delay, callback) => (delay === 0 ? idleAdd(callback) : timeoutAdd(delay, callback)),
  remove: timeoutRemove,
};

let pollTimer = defaultPollTimer;

export function setPollTimerForTests(timer: PollTimer | undefined): void {
  pollTimer = timer ?? defaultPollTimer;
}

export function removePoll(source: number): void {
  pollTimer.remove(source);
}

export function schedulePoll(
  now: number,
  deadlines: readonly number[],
  callback: () => void,
): number {
  const delay = PollConstants.scheduleDelay(now, ...deadlines);
  return pollTimer.add(Math.min(delay, PollConstants.MAX_TIMER_DELAY_MS), callback);
}

export function checkAge(
  targets: readonly Target[],
  history: QuoteHistory,
  now: number,
  interval: number,
  previousSource: number | undefined,
  onExpire: () => void,
): number | undefined {
  timeoutRemove(previousSource);
  const perUrl = new Map<string, number>();
  for (const target of targets) {
    perUrl.set(target.url, Math.min(perUrl.get(target.url) ?? Infinity, target.interval));
  }
  const cadence = [...perUrl.values()];
  const contentionBudget = cadence.reduce(
    (total) => total + PollConstants.REQUEST_TIME_BUDGET_MS,
    0,
  );
  const maxAge = new Map(
    [...perUrl].map(([url, value]) => [url, value + contentionBudget + Math.max(interval, value)]),
  );
  const next = history.expire(targets, now, Date.now(), maxAge);
  return next === undefined
    ? undefined
    : timeoutAdd(Math.ceil(Math.min(next, PollConstants.MAX_AGE_CHECK_MS)), onExpire);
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

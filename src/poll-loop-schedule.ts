import { schedulePoll } from "./poll-timers.js";
import type { Target } from "./poll-types.js";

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

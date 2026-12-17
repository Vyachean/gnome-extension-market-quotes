import type { QuoteHistory } from "./quote-history.js";
import type { Target } from "./poll-types.js";
import { checkAge } from "./poll-timers.js";

export function updateAgeTimer(
  targets: readonly Target[],
  history: QuoteHistory,
  now: number,
  interval: number,
  source: number | undefined,
  expired: () => void,
): number | undefined {
  return checkAge(targets, history, now, interval, source, expired);
}

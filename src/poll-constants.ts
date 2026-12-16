import GLib from "gi://GLib";

export const MINIMUM_INTERVAL_SECONDS = 5;
export const MILLISECONDS_PER_SECOND = 1000;
const MICROSECONDS_PER_MILLISECOND = 1000;
export const REQUEST_TIME_BUDGET_MS = 30_000;
export const CIRCUIT_RECOVERY_MS = 60_000;
export const MAX_TIMER_DELAY_MS = 3_600_000;
export const MAX_AGE_CHECK_MS = 30_000;

export function monotonicTime(): number {
  return GLib.get_monotonic_time() / MICROSECONDS_PER_MILLISECOND;
}

export function scheduleDelay(now: number, ...deadlines: number[]): number {
  return Math.ceil(Math.max(0, ...deadlines.map((deadline) => deadline - now)));
}

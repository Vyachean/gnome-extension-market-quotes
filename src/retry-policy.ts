/** Retry guidance and bounded fallback, independent of wall-clock changes after receipt. */
const MIN_BACKOFF_MS = 15_000;
const MAX_BACKOFF_MS = 300_000;
const MAX_SAFE_DELAY_MS = 4_000_000_000_000_000;
const BACKOFF_MULTIPLIER = 2;
const MAX_EXPONENT = 5;
const JITTER_FRACTION = 0.25;
const MILLISECONDS_PER_SECOND = 1000;

export function parseRetryAfter(value: string | null, wallTime: number): number | undefined {
  if (value === null) {
    return undefined;
  }
  const text = value.trim();
  if (/^\d+$/u.test(text)) {
    return Math.min(MAX_SAFE_DELAY_MS, Number(text) * MILLISECONDS_PER_SECOND);
  }
  if (!/^[A-Za-z]{3}, \d{2} [A-Za-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/u.test(text)) {
    return undefined;
  }
  const date = Date.parse(text);
  return Number.isFinite(date) ? Math.max(0, date - wallTime) : undefined;
}

export function retryDelay(
  failures: number,
  retryAfterMs: number | undefined,
  random: number,
): number {
  if (retryAfterMs !== undefined) {
    return retryAfterMs;
  }
  const exponent = Math.min(MAX_EXPONENT, Math.max(0, failures - 1));
  const base = MIN_BACKOFF_MS * BACKOFF_MULTIPLIER ** exponent;
  return Math.min(MAX_BACKOFF_MS, Math.ceil(base * (1 + random * JITTER_FRACTION)));
}

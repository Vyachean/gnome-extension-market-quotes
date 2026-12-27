import type { StoredQuote } from "./quote-history.js";
import { positivePrice, validateSymbol } from "./validation.js";

const KIBIBYTE = 1024;
const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MAX_CHECKPOINT_KIBIBYTES = 128;
const MAX_CHECKPOINT_AGE_DAYS = 7;
const MAX_TIME_MS = 8.64e15;
const MAX_URL_LENGTH = 2048;
const MIN_URL_LENGTH = 9;
const MAX_KEY_LENGTH = 133;
const MAX_BOOT_ID_LENGTH = 128;
const MAX_PROVIDER_LENGTH = 128;
const MAX_QUOTES_PER_ENTRY = 2;
const MAX_PRICES_PER_QUOTE = 2;
const PAIR_LENGTH = 2;

export const CHECKPOINT_VERSION = 1 as const;
export const MAX_CHECKPOINT_ENTRIES = 128;
export const MAX_CHECKPOINT_BYTES = MAX_CHECKPOINT_KIBIBYTES * KIBIBYTE;
export const MAX_CHECKPOINT_AGE =
  MAX_CHECKPOINT_AGE_DAYS *
  HOURS_PER_DAY *
  MINUTES_PER_HOUR *
  SECONDS_PER_MINUTE *
  MILLISECONDS_PER_SECOND;

export interface ClockStamp {
  readonly wallMs: number;
  readonly monotonicMs: number | null;
}

export interface CheckpointEntry {
  readonly key: string;
  readonly url: string;
  readonly attempted: ClockStamp | null;
  readonly completed: ClockStamp | null;
  readonly provider: string;
  readonly cooldownUntil: ClockStamp | null;
  readonly serverCooldownUntil: ClockStamp | null;
  readonly rateLimitUntil: ClockStamp | null;
  readonly quotes: readonly StoredQuote[];
}

export interface Checkpoint {
  readonly version: typeof CHECKPOINT_VERSION;
  readonly bootId: string | null;
  readonly entries: readonly CheckpointEntry[];
}

function record(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

function finiteBounded(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function validBootId(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length <= MAX_BOOT_ID_LENGTH);
}

function validStamp(value: unknown): value is ClockStamp | null {
  if (value === null) {
    return true;
  }
  if (!record(value)) {
    return false;
  }
  return (
    finiteBounded(value["wallMs"], 0, MAX_TIME_MS) &&
    (value["monotonicMs"] === null || finiteBounded(value["monotonicMs"], 0, MAX_TIME_MS))
  );
}

function validPrice(value: unknown): boolean {
  try {
    positivePrice(value);
    return true;
  } catch {
    return false;
  }
}

/** Prices are newest-first by observation (or source date); the list is bounded and ordered. */
function validPrices(value: unknown): boolean {
  if (!Array.isArray(value)) {
    return false;
  }
  const items: unknown[] = value;
  if (items.length === 0 || items.length > MAX_PRICES_PER_QUOTE) {
    return false;
  }
  let previous = Infinity;
  for (const item of items) {
    if (!record(item)) {
      return false;
    }
    const { date, observedAt, value: price } = item;
    const observed = observedAt ?? date;
    if (
      !finiteBounded(date, 0, MAX_TIME_MS) ||
      (observedAt !== undefined && !finiteBounded(observedAt, 0, MAX_TIME_MS)) ||
      typeof price !== "number" ||
      !validPrice(price) ||
      !finiteBounded(observed, 0, MAX_TIME_MS) ||
      observed > previous
    ) {
      return false;
    }
    previous = observed;
  }
  return true;
}

function validQuote(value: unknown, key: string, url: string): value is StoredQuote {
  if (
    !record(value) ||
    value["key"] !== key ||
    value["url"] !== url ||
    typeof value["stale"] !== "boolean" ||
    value["receivedAt"] === null ||
    !validStamp(value["receivedAt"]) ||
    !validPrices(value["prices"])
  ) {
    return false;
  }
  return true;
}

/** Each stored quote must match the entry identity and be unique by its own key. */
function validQuotes(value: unknown, key: string, url: string): boolean {
  if (!Array.isArray(value) || value.length > MAX_QUOTES_PER_ENTRY) {
    return false;
  }
  const quotes: unknown[] = value;
  if (!quotes.every((quote): quote is StoredQuote => validQuote(quote, key, url))) {
    return false;
  }
  return new Set(quotes.map((quote) => quote.key)).size === quotes.length;
}

function validKey(key: unknown): key is string {
  if (typeof key !== "string" || key.length > MAX_KEY_LENGTH) {
    return false;
  }
  try {
    const pair: unknown = JSON.parse(key);
    return (
      Array.isArray(pair) &&
      pair.length === PAIR_LENGTH &&
      JSON.stringify([validateSymbol(pair[0]), validateSymbol(pair[1])]) === key
    );
  } catch {
    return false;
  }
}

function validEntry(value: unknown): value is CheckpointEntry {
  if (!record(value)) {
    return false;
  }
  const { key, url } = value;
  if (
    !validKey(key) ||
    typeof url !== "string" ||
    url.length < MIN_URL_LENGTH ||
    url.length > MAX_URL_LENGTH ||
    !url.startsWith("https://") ||
    typeof value["provider"] !== "string" ||
    value["provider"].length === 0 ||
    value["provider"].length > MAX_PROVIDER_LENGTH ||
    !validStamp(value["attempted"]) ||
    !validStamp(value["completed"]) ||
    !validStamp(value["cooldownUntil"]) ||
    !validStamp(value["serverCooldownUntil"]) ||
    !validStamp(value["rateLimitUntil"]) ||
    !validQuotes(value["quotes"], key, url)
  ) {
    return false;
  }
  return true;
}

export function validateCheckpoint(value: unknown): value is Checkpoint {
  if (
    !record(value) ||
    value["version"] !== CHECKPOINT_VERSION ||
    !validBootId(value["bootId"]) ||
    !Array.isArray(value["entries"]) ||
    value["entries"].length > MAX_CHECKPOINT_ENTRIES ||
    !value["entries"].every(validEntry)
  ) {
    return false;
  }
  const identities = value["entries"].map((entry) =>
    JSON.stringify([entry.provider, entry.key, entry.url]),
  );
  return new Set(identities).size === identities.length;
}

export function encodeCheckpoint(checkpoint: Checkpoint): Uint8Array | undefined {
  if (!validateCheckpoint(checkpoint)) {
    return undefined;
  }
  const bytes = new TextEncoder().encode(JSON.stringify(checkpoint));
  return bytes.length <= MAX_CHECKPOINT_BYTES ? bytes : undefined;
}

export function decodeCheckpoint(bytes: Uint8Array): Checkpoint | undefined {
  if (bytes.length > MAX_CHECKPOINT_BYTES) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (
      !record(parsed) ||
      parsed["version"] !== CHECKPOINT_VERSION ||
      !validBootId(parsed["bootId"]) ||
      !Array.isArray(parsed["entries"]) ||
      parsed["entries"].length > MAX_CHECKPOINT_ENTRIES
    ) {
      return undefined;
    }
    const entries: CheckpointEntry[] = [];
    const identities = new Set<string>();
    for (const candidate of parsed["entries"]) {
      if (!validEntry(candidate)) {
        continue;
      }
      const identity = JSON.stringify([candidate.provider, candidate.key, candidate.url]);
      if (identities.has(identity)) {
        continue;
      }
      identities.add(identity);
      entries.push(candidate);
    }
    return { bootId: parsed["bootId"], entries, version: CHECKPOINT_VERSION };
  } catch {
    return undefined;
  }
}

/** Convert a wall timestamp to the monotonic domain, using conservative wall fallback. */
export function restoreClockStamp(
  stamp: ClockStamp | null,
  checkpointBootId: string | null,
  currentBootId: string | null,
  wallNow: number,
  monotonicNow: number,
): number | undefined {
  if (stamp === null) {
    return undefined;
  }
  const sameBoot =
    checkpointBootId !== null && currentBootId !== null && checkpointBootId === currentBootId;
  const elapsed =
    sameBoot && stamp.monotonicMs !== null
      ? Math.max(0, monotonicNow - stamp.monotonicMs)
      : Math.max(0, wallNow - stamp.wallMs);
  return monotonicNow - Math.min(MAX_CHECKPOINT_AGE, elapsed);
}

/** Remaining time from a persisted deadline; same-boot monotonic time survives wall jumps. */
export function remainingClockStamp(
  stamp: ClockStamp | null,
  checkpointBootId: string | null,
  currentBootId: string | null,
  wallNow: number,
  monotonicNow: number,
): number {
  if (stamp === null) {
    return 0;
  }
  const sameBoot =
    checkpointBootId !== null && currentBootId !== null && checkpointBootId === currentBootId;
  const remaining =
    sameBoot && stamp.monotonicMs !== null
      ? stamp.monotonicMs - monotonicNow
      : stamp.wallMs - wallNow;
  return Math.max(0, Math.min(MAX_CHECKPOINT_AGE, remaining));
}

export function makeClockStamp(wallMs: number, monotonicMs: number | null): ClockStamp {
  return { monotonicMs, wallMs };
}

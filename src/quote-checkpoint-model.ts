import type { StoredQuote } from "./quote-history.js";
import { positivePrice, validateSymbol } from "./validation.js";

export const CHECKPOINT_VERSION = 1 as const;
export const MAX_CHECKPOINT_ENTRIES = 128;
export const MAX_CHECKPOINT_BYTES = 128 * 1024;
export const MAX_CHECKPOINT_AGE = 7 * 24 * 60 * 60 * 1000;
const MAX_URL_LENGTH = 2048;
const MAX_QUOTES_PER_ENTRY = 2;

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

function validStamp(value: unknown): value is ClockStamp | null {
  if (value === null) {
    return true;
  }
  if (!record(value)) {
    return false;
  }
  return (
    finiteBounded(value["wallMs"], 0, 8.64e15) &&
    (value["monotonicMs"] === null || finiteBounded(value["monotonicMs"], 0, 8.64e15))
  );
}

function validQuote(value: unknown, key: string, url: string): value is StoredQuote {
  if (
    !record(value) ||
    value["key"] !== key ||
    value["url"] !== url ||
    typeof value["stale"] !== "boolean" ||
    !validStamp(value["receivedAt"]) ||
    value["receivedAt"] === null ||
    !Array.isArray(value["prices"]) ||
    value["prices"].length === 0 ||
    value["prices"].length > 2
  ) {
    return false;
  }
  let previousDate = Infinity;
  for (const item of value["prices"]) {
    if (
      !record(item) ||
      !finiteBounded(item["date"], 0, 8.64e15) ||
      typeof item["value"] !== "number" ||
      !validPrice(item["value"]) ||
      (item["observedAt"] !== undefined && !finiteBounded(item["observedAt"], 0, 8.64e15)) ||
      (item["observedAt"] ?? item["date"]) > previousDate
    ) {
      return false;
    }
    previousDate = item["observedAt"] ?? item["date"];
  }
  return true;
}

function validPrice(value: unknown): boolean {
  try {
    positivePrice(value);
    return true;
  } catch {
    return false;
  }
}

function validKey(key: unknown): key is string {
  if (typeof key !== "string" || key.length > 133) {
    return false;
  }
  try {
    const pair: unknown = JSON.parse(key);
    return (
      Array.isArray(pair) &&
      pair.length === 2 &&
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
  const { key } = value;
  const { url } = value;
  if (
    !validKey(key) ||
    typeof url !== "string" ||
    url.length < 9 ||
    url.length > MAX_URL_LENGTH ||
    !url.startsWith("https://") ||
    typeof value["provider"] !== "string" ||
    value["provider"].length === 0 ||
    value["provider"].length > 128 ||
    !validStamp(value["attempted"]) ||
    !validStamp(value["completed"]) ||
    !validStamp(value["cooldownUntil"]) ||
    !validStamp(value["serverCooldownUntil"]) ||
    !validStamp(value["rateLimitUntil"]) ||
    !Array.isArray(value["quotes"]) ||
    value["quotes"].length > MAX_QUOTES_PER_ENTRY
  ) {
    return false;
  }
  const { quotes } = value;
  if (quotes.some((quote) => !validQuote(quote, key, url))) {
    return false;
  }
  return new Set(quotes.map((quote) => quote.key)).size === quotes.length;
}

export function validateCheckpoint(value: unknown): value is Checkpoint {
  if (
    !record(value) ||
    value["version"] !== CHECKPOINT_VERSION ||
    !(
      value["bootId"] === null ||
      (typeof value["bootId"] === "string" && value["bootId"].length <= 128)
    ) ||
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
      !(
        parsed["bootId"] === null ||
        (typeof parsed["bootId"] === "string" && parsed["bootId"].length <= 128)
      ) ||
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

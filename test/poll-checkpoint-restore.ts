import assert from "node:assert/strict";
import test from "node:test";
import { getProvider } from "../src/providers/index.js";
import {
  exportPollCheckpoint,
  restorePollCheckpoint,
  type PollCheckpointState,
} from "../src/poll-checkpoint.js";
import type { FailureState, PriceData, Subscriber, Target } from "../src/poll-types.js";
import { collectTargets } from "../src/poll-targets.js";
import {
  makeClockStamp,
  type CheckpointEntry,
  type ClockStamp,
} from "../src/quote-checkpoint-model.js";
import { QuoteHistory } from "../src/quote-history.js";

const FAST = 60_000;
const SLOW = 3_600_000;
const BOOT = "boot-a";
const wall = Date.UTC(2026, 11, 27, 12);
// Monotonic test clock: attempts at 500–950 are in the past, so their cadence deadlines are future.
const now = 1000;

const provider = getProvider("coinbase");
const subscriber = (quote: string): Subscriber => ({
  onUpdateError: () => {
    // No UI needed.
  },
  onUpdatePriceData: (_prices: PriceData[]) => {
    // No UI needed.
  },
  onUpdateStart: () => {
    // No UI needed.
  },
  options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote },
});
// Two pairs with the same base share one request URL, which is the shared-URL case under test.
const [base] = collectTargets(provider, [subscriber("GEL")]);
const [, sibling] = collectTargets(provider, [subscriber("GEL"), subscriber("USD")]);
if (base === undefined || sibling === undefined) {
  throw new Error("fixture targets were not collected");
}
const URL = base.url;
const fastTarget: Target = {
  interval: FAST,
  key: base.key,
  subscribers: base.subscribers,
  ticker: base.ticker,
  url: URL,
};
const slowTarget: Target = {
  interval: SLOW,
  key: `${sibling.key}-slow`,
  subscribers: sibling.subscribers,
  ticker: sibling.ticker,
  url: URL,
};

/** Monotonic values are stored with the wall time they were observed at (same boot). */
function stamp(monotonic: number | null): ClockStamp | null {
  return monotonic === null ? null : makeClockStamp(wall - (now - monotonic), monotonic);
}

function entry(key: string, attempted: number | null, completed: number | null): CheckpointEntry {
  return {
    attempted: stamp(attempted),
    completed: stamp(completed),
    cooldownUntil: null,
    key,
    provider: provider.apiName,
    quotes: [],
    rateLimitUntil: null,
    serverCooldownUntil: null,
    url: URL,
  };
}

function restore(
  targets: Target[],
  entries: CheckpointEntry[],
): { due: Map<string, number>; attempts: Map<string, number> } {
  const failureState: FailureState = {
    blockedError: undefined,
    blockedUntil: 0,
    failures: 0,
    rateLimitUntil: 0,
    serverBlockedUntil: 0,
  };
  const state: PollCheckpointState = {
    attempts: new Map(),
    completed: new Map(),
    due: new Map(),
    failureState,
    history: new QuoteHistory(),
    now: () => now,
    provider,
    restoredAttemptBasis: new Map(),
    restoredIdentities: new Set(),
    targets,
  };
  restorePollCheckpoint(state, entries, wall, BOOT, BOOT);
  return { attempts: state.attempts, due: state.due };
}

await test("a durable attempt alone sets the restored URL due one cadence after it", () => {
  const { due, attempts } = restore([fastTarget], [entry(fastTarget.key, 900, null)]);
  assert.equal(attempts.get(URL), 900);
  assert.equal(due.get(URL), 900 + FAST);
});

await test("a completion newer than the attempt sets the cadence basis", () => {
  const { due } = restore([fastTarget], [entry(fastTarget.key, 500, 900)]);
  assert.equal(due.get(URL), 900 + FAST);
});

await test("an attempt newer than its completion (disable mid-request) is the conservative basis", () => {
  const { due } = restore([fastTarget], [entry(fastTarget.key, 900, 500)]);
  assert.equal(due.get(URL), 900 + FAST);
});

await test("a shared URL restores with its fastest cadence, not the slow sibling", () => {
  const { due } = restore([fastTarget, slowTarget], [entry(slowTarget.key, 900, null)]);
  assert.equal(due.get(URL), 900 + FAST);
});

await test("negative reboot monotonic basis falls back to wall time on export", () => {
  const state: PollCheckpointState = {
    attempts: new Map([[URL, -10]]),
    completed: new Map(),
    due: new Map(),
    failureState: {
      blockedError: undefined,
      blockedUntil: 0,
      failures: 0,
      rateLimitUntil: 0,
      serverBlockedUntil: 0,
    },
    history: new QuoteHistory(),
    now: () => -5,
    provider,
    restoredAttemptBasis: new Map(),
    restoredIdentities: new Set(),
    targets: [fastTarget],
  };
  const exported = exportPollCheckpoint(state, wall);
  const [first] = exported;
  assert.ok(first);
  const { attempted } = first;
  assert.ok(attempted);
  assert.equal(attempted.wallMs, wall - 5);
  assert.equal(attempted.monotonicMs, null);
});

await test("duplicate entries for one URL keep the latest event regardless of order", () => {
  const first = entry(fastTarget.key, null, 900);
  const second = entry(slowTarget.key, 950, null);
  const targets = [fastTarget, slowTarget];
  const forward = restore(targets, [first, second]);
  const backward = restore(targets, [second, first]);
  assert.equal(forward.due.get(URL), 950 + FAST);
  assert.equal(backward.due.get(URL), 950 + FAST);
  assert.equal(backward.attempts.get(URL), 950);
});

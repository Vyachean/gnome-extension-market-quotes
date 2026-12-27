import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeCheckpoint,
  encodeCheckpoint,
  makeClockStamp,
  remainingClockStamp,
  restoreClockStamp,
  validateCheckpoint,
  type Checkpoint,
  type CheckpointEntry,
} from "../src/quote-checkpoint-model.js";
import { collectTargets } from "../src/poll-targets.js";
import { getProvider } from "../src/providers/index.js";
import { QuoteHistory, type StoredQuote } from "../src/quote-history.js";
import type { Subscriber, Target } from "../src/poll-types.js";
import { exportPollCheckpoint } from "../src/poll-checkpoint.js";

type Provider = ReturnType<typeof getProvider>;

const wall = Date.UTC(2026, 11, 27, 12);
const mono = 80_000;
function assertQuoteReceiptHasMonotonicBasis(
  entries: readonly CheckpointEntry[],
  message: string,
): void {
  for (const storedQuote of entries.flatMap((item) => item.quotes)) {
    assert.ok(storedQuote.receivedAt.monotonicMs !== null, message);
  }
}
function exportHistoryForReboot(
  history: QuoteHistory,
  targets: readonly Target[],
  provider: Provider,
): CheckpointEntry[] {
  return exportPollCheckpoint(
    {
      attempts: new Map(),
      completed: new Map(),
      due: new Map(),
      failureState: {
        blockedError: undefined,
        blockedUntil: 0,
        failures: 0,
        rateLimitUntil: 0,
        serverBlockedUntil: 0,
      },
      history,
      now: () => mono + 10_000,
      provider,
      restoredAttemptBasis: new Map(),
      restoredIdentities: new Set(),
      targets,
    },
    wall + 86_400_000,
  );
}
const quote = (key: string, url: string, date = wall - 10_000): StoredQuote => ({
  key,
  prices: [{ date, observedAt: date - 1000, value: 42.5 }],
  receivedAt: makeClockStamp(wall - 10_000, mono - 10_000),
  stale: false,
  url,
});
const entry = (
  key: string,
  url: string,
  overrides: Partial<CheckpointEntry> = {},
): CheckpointEntry => {
  const base: CheckpointEntry = {
    attempted: null,
    completed: null,
    cooldownUntil: null,
    key,
    provider: "Fixture Provider",
    quotes: [quote(key, url)],
    rateLimitUntil: null,
    serverCooldownUntil: null,
    url,
  };
  return Object.assign(base, overrides);
};
const checkpoint = (...entries: CheckpointEntry[]): Checkpoint => ({
  bootId: "boot-a",
  entries,
  version: 1,
});

function required<T>(value: T | undefined): T {
  if (value === undefined) {
    throw new Error("expected a defined value");
  }
  return value;
}

function unexpectedCallback(name: string): never {
  throw new Error(`unexpected ${name} callback`);
}

function subscriber(base: string, quoteSymbol: string): Subscriber {
  return {
    onUpdateError: () => unexpectedCallback("error"),
    onUpdatePriceData: () => unexpectedCallback("price data"),
    onUpdateStart: () => unexpectedCallback("start"),
    options: { api: "coinbase", attribute: "last", base, format: "{v}", quote: quoteSymbol },
  };
}

function receiveTwoRates(
  history: QuoteHistory,
  provider: Provider,
  targets: readonly Target[],
): void {
  for (const [i, target] of targets.entries()) {
    const date = new Date(wall - 20_000 + i * 1000);
    assert.equal(
      history.receive(
        provider,
        target,
        { data: { currency: target.ticker.base, rates: { [target.ticker.quote]: "42.5" } } },
        date,
        mono - 20_000 + i * 1000,
      ),
      true,
    );
    const nextDate = new Date(date.getTime() + 1000);
    assert.equal(
      history.receive(
        provider,
        target,
        { data: { currency: target.ticker.base, rates: { [target.ticker.quote]: "43.5" } } },
        nextDate,
        mono - 10_000 + i * 1000,
      ),
      true,
    );
  }
}

await test("round trips real Coinbase BTC/USD and USD/GEL history through target restore", () => {
  const provider = getProvider("coinbase");
  const targets = collectTargets(provider, [subscriber("BTC", "USD"), subscriber("USD", "GEL")]);
  const history = new QuoteHistory();
  receiveTwoRates(history, provider, targets);
  const entries = targets.map((target) =>
    entry(target.key, target.url, {
      provider: provider.apiName,
      quotes: history.export([target], wall, mono),
    }),
  );
  const encoded = encodeCheckpoint(checkpoint(...entries));
  assert.ok(encoded);
  const decoded = required(decodeCheckpoint(encoded));
  assert.equal(decoded.entries.length, 2);
  assertQuoteReceiptHasMonotonicBasis(
    decoded.entries,
    "same-boot quote receipt lost its monotonic value",
  );
  const restored = new QuoteHistory();
  for (const target of targets) {
    const stored: StoredQuote | undefined = decoded.entries.find((item) => item.key === target.key)
      ?.quotes[0];
    assert.ok(stored);
    assert.equal(
      restored.restore(target, stored, wall + 86_400_000, mono + 10_000, "boot-a", "boot-b"),
      true,
    );
  }
  const rebootEntry = exportHistoryForReboot(restored, targets, provider);
  assert.ok(
    rebootEntry
      .flatMap((item) => item.quotes)
      .every((item) => item.receivedAt.monotonicMs === null),
    "negative reboot-restored receipt basis was persisted",
  );
  const firstTarget = required(targets[0]);
  const storedFirst = decoded.entries.find((item) => item.key === firstTarget.key)?.quotes[0];
  assert.ok(storedFirst);
  const backwardWall = new QuoteHistory();
  assert.equal(
    backwardWall.restore(
      firstTarget,
      storedFirst,
      wall - 86_400_000,
      mono + 10_000,
      "boot-a",
      "boot-a",
    ),
    true,
  );
  for (const target of targets) {
    assert.deepEqual(
      restored
        .export([target], wall + 86_400_000, mono + 10_000)[0]
        ?.prices.map((item) => item.value),
      [43.5, 42.5],
    );
  }
  const empty = entry(firstTarget.key, firstTarget.url, { quotes: [] });
  assert.equal(empty.attempted, null);
  assert.equal(empty.completed, null);
});

await test("round trips hourly BTC/USD and six-hour USD/GEL with absent initial attempt/completion", () => {
  const value = checkpoint(
    entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", {
      attempted: makeClockStamp(wall - 3_600_000, null),
      completed: makeClockStamp(wall - 3_600_000, null),
    }),
    entry(JSON.stringify(["USD", "GEL"]), "https://api.example.test/price", {
      attempted: makeClockStamp(wall - 21_600_000, null),
      completed: makeClockStamp(wall - 21_600_000, null),
    }),
  );
  const encoded = encodeCheckpoint(value);
  assert.ok(encoded);
  assert.deepEqual(decodeCheckpoint(encoded), value);
  const initiallyEmpty = entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", {
    quotes: [],
  });
  assert.equal(initiallyEmpty.attempted, null);
  assert.equal(initiallyEmpty.completed, null);
});

await test("keeps distinct pair and URL identities sharing one endpoint", () => {
  const value = checkpoint(
    entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/shared"),
    entry(JSON.stringify(["USD", "GEL"]), "https://api.example.test/shared"),
    entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/alternate"),
  );
  const first = required(value.entries[0]);
  assert.equal(validateCheckpoint(value), true);
  assert.equal(validateCheckpoint(checkpoint(first, first)), false);
  const crossQuote = entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/shared", {
    quotes: [quote(JSON.stringify(["USD", "GEL"]), "https://api.example.test/shared")],
  });
  assert.equal(validateCheckpoint(checkpoint(crossQuote)), false);
});

await test("restores before and after due deadlines and persists 429 cooldown", () => {
  const due = makeClockStamp(wall + 60_000, mono + 60_000);
  assert.equal(remainingClockStamp(due, "boot-a", "boot-a", wall, mono), 60_000);
  assert.equal(remainingClockStamp(due, "boot-a", "boot-a", wall, mono + 60_001), 0);
  const limited = entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", {
    rateLimitUntil: due,
  });
  const encoded = required(encodeCheckpoint(checkpoint(limited)));
  const decoded = required(decodeCheckpoint(encoded));
  assert.equal(required(decoded.entries[0]).rateLimitUntil?.wallMs, wall + 60_000);
});

await test("same-boot monotonic age and deadlines ignore wall clock jumps", () => {
  const stamp = makeClockStamp(wall - 30_000, mono - 30_000);
  assert.equal(
    restoreClockStamp(stamp, "boot-a", "boot-a", wall + 86_400_000, mono),
    mono - 30_000,
  );
  assert.equal(
    remainingClockStamp(
      makeClockStamp(wall + 60_000, mono + 60_000),
      "boot-a",
      "boot-a",
      wall - 86_400_000,
      mono,
    ),
    60_000,
  );
});

await test("missing completion remains absent and reboot fallback is conservative", () => {
  assert.equal(restoreClockStamp(null, "boot-a", "boot-a", wall, mono), undefined);
  const stamp = makeClockStamp(wall - 15_000, mono - 90_000);
  assert.equal(restoreClockStamp(stamp, "boot-a", "boot-b", wall, mono), mono - 15_000);
  assert.equal(restoreClockStamp(stamp, null, null, wall - 60_000, mono), mono);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  decodeCheckpoint,
  encodeCheckpoint,
  makeClockStamp,
  validateCheckpoint,
  type Checkpoint,
  type CheckpointEntry,
} from "../src/quote-checkpoint-model.js";
import type { StoredQuote } from "../src/quote-history.js";

const wall = Date.UTC(2026, 11, 27, 12);
const mono = 80_000;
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

function withFields<T extends object, U extends object>(base: T, fields: U): T & U {
  return Object.assign(structuredClone(base), fields);
}

const btcKey = JSON.stringify(["BTC", "USD"]);
const priceUrl = "https://api.example.test/price";

await test("rejects malformed, duplicate, mismatched, unordered, oversized and nonfinite records", () => {
  const base = checkpoint(entry(btcKey, priceUrl));
  const baseEntry = required(base.entries[0]);
  const bad = [
    withFields(base, { version: 2 }),
    withFields(base, { entries: [...base.entries, baseEntry] }),
    withFields(base, { entries: [entry(btcKey, "http://api.example.test/price")] }),
    withFields(base, {
      entries: [
        entry(btcKey, priceUrl, {
          attempted: { monotonicMs: null, wallMs: Number.NaN },
        }),
      ],
    }),
    withFields(base, {
      entries: [
        entry(btcKey, priceUrl, {
          quotes: [quote(btcKey, "https://wrong.test")],
        }),
      ],
    }),
    withFields(base, {
      entries: [
        entry(btcKey, priceUrl, {
          quotes: [quote(btcKey, priceUrl, wall - 1), quote(btcKey, priceUrl, wall)],
        }),
      ],
    }),
    withFields(base, {
      entries: Array.from({ length: 129 }, (_, i) => entry(`A${i}/USD`, priceUrl)),
    }),
  ];
  for (const value of bad) {
    assert.equal(validateCheckpoint(value), false);
  }
  const invalidJson = new TextEncoder().encode('{"version":1,"bootId":"x","entries":[]} trailing');
  assert.equal(decodeCheckpoint(invalidJson), undefined);
  assert.ok(encodeCheckpoint(withFields(base, { bootId: "x" })));
});

await test("decodes valid siblings independently and rejects nonpositive checkpoint prices", () => {
  const good = entry(btcKey, priceUrl);
  const goodQuote = required(good.quotes[0]);
  const goodPrice = required(goodQuote.prices[0]);
  const invalid = withFields(good, {
    quotes: [withFields(goodQuote, { prices: [withFields(goodPrice, { value: -1 })] })],
  });
  const duplicate = withFields(good, { attempted: makeClockStamp(wall - 1, mono - 1) });
  const siblings = checkpoint(
    good,
    invalid,
    duplicate,
    entry(JSON.stringify(["USD", "GEL"]), "https://api.example.test/other"),
  );
  const wire = new TextEncoder().encode(JSON.stringify(siblings));
  const decoded = decodeCheckpoint(wire);
  assert.deepEqual(
    decoded?.entries.map((item) => [item.key, item.url]),
    [
      [good.key, good.url],
      [JSON.stringify(["USD", "GEL"]), "https://api.example.test/other"],
    ],
  );
});

await test("requires numeric wire prices and orders reference dates independently of receipt time", () => {
  const good = entry(btcKey, priceUrl);
  const quoteValue = required(good.quotes[0]);
  const quotePrice = required(quoteValue.prices[0]);
  const numericString = withFields(good, {
    quotes: [withFields(quoteValue, { prices: [withFields(quotePrice, { value: "42.5" })] })],
  });
  assert.equal(validateCheckpoint({ bootId: null, entries: [numericString], version: 1 }), false);
  const backwardsReceipt = withFields(good, {
    quotes: [
      withFields(quoteValue, {
        prices: [
          { date: wall - 2000, observedAt: wall - 1000, value: 42.5 },
          { date: wall - 4000, observedAt: wall - 3000, value: 41.5 },
        ],
        receivedAt: makeClockStamp(wall - 86_400_000, mono),
      }),
    ],
  });
  assert.equal(validateCheckpoint(checkpoint(backwardsReceipt)), true);
});

await test("preserves two quote observations in newest-first order", () => {
  const newer = quote(btcKey, priceUrl, wall - 1000);
  const older = quote(btcKey, priceUrl, wall - 2000);
  const prices = [required(newer.prices[0]), required(older.prices[0])];
  const value = checkpoint(
    entry(btcKey, priceUrl, {
      quotes: [
        {
          key: btcKey,
          prices,
          receivedAt: makeClockStamp(wall, mono),
          stale: false,
          url: priceUrl,
        },
      ],
    }),
  );
  const encoded = required(encodeCheckpoint(value));
  assert.ok(decodeCheckpoint(encoded));
  const inheritedEntry: object = {};
  Object.setPrototypeOf(inheritedEntry, { inherited: true });
  Object.assign(inheritedEntry, required(value.entries[0]));
  assert.equal(validateCheckpoint(withFields(value, { entries: [inheritedEntry] })), false);
});

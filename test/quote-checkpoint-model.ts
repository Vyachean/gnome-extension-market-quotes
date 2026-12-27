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

const wall = Date.UTC(2026, 11, 27, 12);
const mono = 80_000;
const quote = (key: string, url: string, date = wall - 10_000) => ({
  key,
  prices: [{ date, observedAt: date - 1000, value: 42.5 }],
  receivedAt: wall - 10_000,
  stale: false,
  url,
});
const entry = (
  key: string,
  url: string,
  overrides: Partial<CheckpointEntry> = {},
): CheckpointEntry => ({
  attempted: null,
  completed: null,
  cooldownUntil: null,
  key,
  provider: "Fixture Provider",
  quotes: [quote(key, url)],
  rateLimitUntil: null,
  serverCooldownUntil: null,
  url,
  ...overrides,
});
const checkpoint = (...entries: CheckpointEntry[]): Checkpoint => ({
  bootId: "boot-a",
  entries,
  version: 1,
});

await test("round trips hourly BTC/USD and six-hour USD/GEL with absent initial attempt/completion", () => {
  const value = checkpoint(
    entry("BTC/USD", "https://api.example.test/price", {
      attempted: makeClockStamp(wall - 3_600_000, null),
      completed: makeClockStamp(wall - 3_600_000, null),
    }),
    entry("USD/GEL", "https://api.example.test/price", {
      attempted: makeClockStamp(wall - 21_600_000, null),
      completed: makeClockStamp(wall - 21_600_000, null),
    }),
  );
  const encoded = encodeCheckpoint(value);
  assert.ok(encoded);
  assert.deepEqual(decodeCheckpoint(encoded), value);
  const initiallyEmpty = entry("BTC/USD", "https://api.example.test/price", { quotes: [] });
  assert.equal(initiallyEmpty.attempted, null);
  assert.equal(initiallyEmpty.completed, null);
});

await test("keeps distinct pair and URL identities sharing one endpoint", () => {
  const value = checkpoint(
    entry("BTC/USD", "https://api.example.test/shared"),
    entry("USD/GEL", "https://api.example.test/shared"),
    entry("BTC/USD", "https://api.example.test/alternate"),
  );
  assert.equal(validateCheckpoint(value), true);
  assert.equal(validateCheckpoint(checkpoint(value.entries[0]!, value.entries[0]!)), false);
  assert.equal(
    validateCheckpoint(
      checkpoint(
        entry("BTC/USD", "https://api.example.test/shared", {
          quotes: [quote("USD/GEL", "https://api.example.test/shared")],
        }),
      ),
    ),
    false,
  );
});

await test("restores before and after due deadlines and persists 429 cooldown", () => {
  const due = makeClockStamp(wall + 60_000, mono + 60_000);
  assert.equal(remainingClockStamp(due, "boot-a", "boot-a", wall, mono), 60_000);
  assert.equal(remainingClockStamp(due, "boot-a", "boot-a", wall, mono + 60_001), 0);
  const limited = entry("BTC/USD", "https://api.example.test/price", {
    rateLimitUntil: due,
  });
  assert.equal(
    decodeCheckpoint(encodeCheckpoint(checkpoint(limited))!)?.entries[0]?.rateLimitUntil?.wallMs,
    wall + 60_000,
  );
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

await test("rejects malformed, duplicate, mismatched, unordered, oversized and nonfinite records", () => {
  const base = checkpoint(entry("BTC/USD", "https://api.example.test/price"));
  const bad = [
    { ...base, version: 2 },
    { ...base, entries: [...base.entries, base.entries[0]] },
    { ...base, entries: [entry("BTC/USD", "http://api.example.test/price")] },
    {
      ...base,
      entries: [
        entry("BTC/USD", "https://api.example.test/price", {
          attempted: { monotonicMs: null, wallMs: NaN },
        }),
      ],
    },
    {
      ...base,
      entries: [
        entry("BTC/USD", "https://api.example.test/price", {
          quotes: [quote("BTC/USD", "https://wrong.test")],
        }),
      ],
    },
    {
      ...base,
      entries: [
        entry("BTC/USD", "https://api.example.test/price", {
          quotes: [
            quote("BTC/USD", "https://api.example.test/price", wall - 1),
            quote("BTC/USD", "https://api.example.test/price", wall),
          ],
        }),
      ],
    },
    {
      ...base,
      entries: Array.from({ length: 129 }, (_, i) =>
        entry(`A${i}/USD`, "https://api.example.test/price"),
      ),
    },
  ];
  for (const value of bad) {assert.equal(validateCheckpoint(value), false);}
  const invalidJson = new TextEncoder().encode('{"version":1,"bootId":"x","entries":[]} trailing');
  assert.equal(decodeCheckpoint(invalidJson), undefined);
  assert.ok(encodeCheckpoint({ ...base, bootId: "x" }));
});

await test("preserves two quote observations in newest-first order", () => {
  const prices = [
    quote("BTC/USD", "https://api.example.test/price", wall - 1000).prices[0]!,
    quote("BTC/USD", "https://api.example.test/price", wall - 2000).prices[0]!,
  ];
  const value = checkpoint(
    entry("BTC/USD", "https://api.example.test/price", {
      quotes: [
        {
          key: "BTC/USD",
          prices,
          receivedAt: wall,
          stale: false,
          url: "https://api.example.test/price",
        },
      ],
    }),
  );
  assert.ok(decodeCheckpoint(encodeCheckpoint(value)!));
  assert.equal(
    validateCheckpoint({
      ...value,
      entries: [Object.assign(Object.create({ inherited: true }), value.entries[0])],
    }),
    false,
  );
});

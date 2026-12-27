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
import { QuoteHistory } from "../src/quote-history.js";
import type { Subscriber } from "../src/poll-types.js";
import type { StoredQuote } from "../src/quote-history.js";

const wall = Date.UTC(2026, 11, 27, 12);
const mono = 80_000;
const quote = (key: string, url: string, date = wall - 10_000) => ({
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

await test("round trips real Coinbase BTC/USD and USD/GEL history through target restore", () => {
  const subscriber = (base: string, quoteSymbol: string): Subscriber => ({
    onUpdateError: () => {},
    onUpdatePriceData: () => {},
    onUpdateStart: () => {},
    options: { api: "coinbase", attribute: "last", base, format: "{v}", quote: quoteSymbol },
  });
  const provider = getProvider("coinbase");
  const targets = collectTargets(provider, [subscriber("BTC", "USD"), subscriber("USD", "GEL")]);
  const history = new QuoteHistory();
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
  const entries = targets.map((target) =>
    entry(target.key, target.url, {
      provider: provider.apiName,
      quotes: history.export([target], wall, mono),
    }),
  );
  const encoded = encodeCheckpoint(checkpoint(...entries));
  assert.ok(encoded);
  const decoded = decodeCheckpoint(encoded);
  assert.equal(decoded?.entries.length, 2);
  const restored = new QuoteHistory();
  for (const target of targets) {
    const stored: StoredQuote | undefined = decoded?.entries.find((item) => item.key === target.key)
      ?.quotes[0];
    assert.ok(stored);
    assert.equal(
      restored.restore(target, stored, wall + 86_400_000, mono + 10_000, "boot-a", "boot-a"),
      true,
    );
  }
  const firstTarget = targets[0]!;
  const storedFirst = decoded?.entries.find((item) => item.key === firstTarget.key)?.quotes[0];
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
  const empty = entry(targets[0]!.key, targets[0]!.url, { quotes: [] });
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
  assert.equal(validateCheckpoint(value), true);
  assert.equal(validateCheckpoint(checkpoint(value.entries[0]!, value.entries[0]!)), false);
  assert.equal(
    validateCheckpoint(
      checkpoint(
        entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/shared", {
          quotes: [quote(JSON.stringify(["USD", "GEL"]), "https://api.example.test/shared")],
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
  const limited = entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", {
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
  const base = checkpoint(entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price"));
  const bad = [
    { ...base, version: 2 },
    { ...base, entries: [...base.entries, base.entries[0]] },
    { ...base, entries: [entry(JSON.stringify(["BTC", "USD"]), "http://api.example.test/price")] },
    {
      ...base,
      entries: [
        entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", {
          attempted: { monotonicMs: null, wallMs: NaN },
        }),
      ],
    },
    {
      ...base,
      entries: [
        entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", {
          quotes: [quote(JSON.stringify(["BTC", "USD"]), "https://wrong.test")],
        }),
      ],
    },
    {
      ...base,
      entries: [
        entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", {
          quotes: [
            quote(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", wall - 1),
            quote(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", wall),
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
  for (const value of bad) {
    assert.equal(validateCheckpoint(value), false);
  }
  const invalidJson = new TextEncoder().encode('{"version":1,"bootId":"x","entries":[]} trailing');
  assert.equal(decodeCheckpoint(invalidJson), undefined);
  assert.ok(encodeCheckpoint({ ...base, bootId: "x" }));
});

await test("decodes valid siblings independently and rejects nonpositive checkpoint prices", () => {
  const good = entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price");
  const invalid = {
    ...good,
    quotes: [{ ...good.quotes[0]!, prices: [{ ...good.quotes[0]!.prices[0]!, value: -1 }] }],
  };
  const duplicate = { ...good, attempted: makeClockStamp(wall - 1, mono - 1) };
  const wire = new TextEncoder().encode(
    JSON.stringify(
      checkpoint(
        good,
        invalid,
        duplicate,
        entry(JSON.stringify(["USD", "GEL"]), "https://api.example.test/other"),
      ),
    ),
  );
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
  const good = entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price");
  const quoteValue = good.quotes[0]!;
  const numericString = {
    ...good,
    quotes: [{ ...quoteValue, prices: [{ ...quoteValue.prices[0]!, value: "42.5" }] }],
  };
  assert.equal(validateCheckpoint({ bootId: null, entries: [numericString], version: 1 }), false);
  const backwardsReceipt = {
    ...good,
    quotes: [
      {
        ...quoteValue,
        receivedAt: makeClockStamp(wall - 86_400_000, mono),
        prices: [
          { date: wall - 2_000, observedAt: wall - 1_000, value: 42.5 },
          { date: wall - 4_000, observedAt: wall - 3_000, value: 41.5 },
        ],
      },
    ],
  };
  assert.equal(validateCheckpoint(checkpoint(backwardsReceipt)), true);
});

await test("preserves two quote observations in newest-first order", () => {
  const prices = [
    quote(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", wall - 1000).prices[0]!,
    quote(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", wall - 2000).prices[0]!,
  ];
  const value = checkpoint(
    entry(JSON.stringify(["BTC", "USD"]), "https://api.example.test/price", {
      quotes: [
        {
          key: JSON.stringify(["BTC", "USD"]),
          prices,
          receivedAt: makeClockStamp(wall, mono),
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

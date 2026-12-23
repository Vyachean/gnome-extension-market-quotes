import { it } from "node:test";
import * as assert from "node:assert/strict";
import { parseFrankfurterRates } from "../src/providers/provider-rates.js";
import { QuoteHistory } from "../src/quote-history.js";
import { getProvider } from "../src/providers/index.js";
import type { PriceData, Target } from "../src/poll-types.js";

await it("validates Frankfurter base-conditioned daily rows without inventing pairs", () => {
  const result = parseFrankfurterRates(
    [
      { base: "USD", date: "2026-12-23", quote: "GEL", rate: 2.58 },
      { base: "USD", date: "2026-12-22", quote: "XAU", rate: 0.0002 },
      { base: "USD", date: "2026-12-23", quote: "USD", rate: 1 },
    ],
    "USD",
  );
  assert.deepEqual(result, { base: "USD", kind: "base-quotes", quotes: ["GEL", "XAU"] });
  const sorted = parseFrankfurterRates(
    [
      { base: "USD", date: "2026-12-23", quote: "XAU", rate: 0.0002 },
      { base: "USD", date: "2026-12-22", quote: "GEL", rate: 2.58 },
    ],
    "USD",
  );
  assert.deepEqual(sorted, { base: "USD", kind: "base-quotes", quotes: ["GEL", "XAU"] });
  assert.throws(() =>
    parseFrankfurterRates([{ base: "EUR", date: "2026-12-23", quote: "USD", rate: 1 }], "USD"),
  );
  assert.throws(() =>
    parseFrankfurterRates([{ base: "USD", date: "2026-02-30", quote: "USD", rate: 1 }], "USD"),
  );
  assert.throws(() =>
    parseFrankfurterRates(
      [{ base: "USD", date: "2026-12-23", quote: "USD", rate: Infinity }],
      "USD",
    ),
  );
  assert.throws(() =>
    parseFrankfurterRates(
      [
        { base: "USD", date: "2026-12-23", quote: "GEL", rate: 2 },
        { base: "USD", date: "2026-12-23", quote: "GEL", rate: 3 },
      ],
      "USD",
    ),
  );
  assert.throws(() =>
    parseFrankfurterRates([{ base: "USD", date: "2026-12-23", quote: "GEL" }], "USD"),
  );
  for (const rate of [Number.NaN, Infinity, 0, -1, "2.58"]) {
    assert.throws(() =>
      parseFrankfurterRates([{ base: "USD", date: "2026-12-23", quote: "GEL", rate }], "USD"),
    );
  }
  assert.throws(() => parseFrankfurterRates([{ base: "USD", quote: "GEL", rate: 2.58 }], "USD"));
  for (const date of ["2026-02-30", "2026-12-23T00:00:00Z", "not-a-date"]) {
    assert.throws(() =>
      parseFrankfurterRates([{ base: "USD", date, quote: "GEL", rate: 2.58 }], "USD"),
    );
  }
  assert.throws(() =>
    parseFrankfurterRates([{ base: "USD", date: "2026-12-23", quote: "USD", rate: 2 }], "USD"),
  );
  assert.throws(() =>
    parseFrankfurterRates(
      Array.from({ length: 2001 }, (_, index) => ({
        base: "USD",
        date: "2026-12-23",
        quote: `Q${index}`,
        rate: 1,
      })),
      "USD",
    ),
  );
});

await it("registers the keyless providers with base-shared URLs and conservative cadence", () => {
  const frankfurter = getProvider("frankfurter");
  assert.equal(
    frankfurter.getUrl({ base: "EUR", quote: "USD" }),
    "https://api.frankfurter.dev/v2/rates?base=EUR",
  );
  assert.equal(frankfurter.catalogBaseConditioned, true);
  const observation = frankfurter.parseObservation?.(
    [
      { base: "USD", date: "2026-12-22", quote: "GEL", rate: 2.58 },
      { base: "USD", date: "2026-12-23", quote: "XAU", rate: 0.0002 },
    ],
    { base: "USD", quote: "XAU" },
  );
  assert.deepEqual(observation, {
    observedAt: new Date("2026-12-23T00:00:00.000Z"),
    value: 0.0002,
  });
  assert.throws(() =>
    frankfurter.parseObservation?.(
      [{ base: "USD", date: "2026-12-23", quote: "GEL", rate: 2.58 }],
      { base: "EUR", quote: "GEL" },
    ),
  );
});

await it("keeps distinct source dates and prior valid history across revised, future, and regressive rows", () => {
  const provider = getProvider("frankfurter");
  const received: PriceData[][] = [];
  let ignoredCallbacks = 0;
  const target: Target = {
    interval: provider.interval,
    key: "frankfurter:USD/GEL-history",
    subscribers: [
      {
        onUpdateError: () => {
          ignoredCallbacks += 1;
        },
        onUpdatePriceData: (prices) => {
          received.push(prices);
        },
        onUpdateStart: () => {
          ignoredCallbacks += 1;
        },
        options: {
          api: "frankfurter",
          attribute: "last",
          base: "USD",
          format: "{v}",
          quote: "GEL",
        },
      },
    ],
    ticker: { base: "USD", quote: "GEL" },
    url: provider.getUrl({ base: "USD", quote: "GEL" }),
  };
  const history = new QuoteHistory();
  const receive = (sourceDate: string, rate: unknown, receipt: string): boolean =>
    history.receive(
      provider,
      target,
      [{ base: "USD", date: sourceDate, quote: "GEL", rate }],
      new Date(receipt),
      Date.parse(receipt),
    );

  assert.equal(receive("2026-12-20", 2.5, "2026-12-21T01:00:00Z"), true);
  assert.equal(receive("2026-12-21", 2.6, "2026-12-22T01:00:00Z"), true);
  assert.equal(receive("2026-12-21", 2.7, "2026-12-23T01:00:00Z"), true);
  assert.deepEqual(
    received.at(-1)?.map((price) => [price.value, price.observedAt?.toISOString()]),
    [
      [2.7, "2026-12-21T00:00:00.000Z"],
      [2.5, "2026-12-20T00:00:00.000Z"],
    ],
  );

  assert.equal(receive("2026-12-24", 2.8, "2026-12-23T12:00:00Z"), false);
  assert.equal(receive("2026-12-19", 2.4, "2026-12-23T12:00:00Z"), false);
  for (const badRate of [Number.NaN, Infinity, 0, -2, "2.8"]) {
    assert.equal(receive("2026-12-21", badRate, "2026-12-23T12:00:00Z"), false);
  }
  history.replay(target);
  assert.deepEqual(
    received.at(-1)?.map((price) => [price.value, price.observedAt?.toISOString()]),
    [
      [2.7, "2026-12-21T00:00:00.000Z"],
      [2.5, "2026-12-20T00:00:00.000Z"],
    ],
  );
});

await it("keeps provider source date distinct from receipt time and retains a good rate on failure", () => {
  const provider = getProvider("frankfurter");
  const received: PriceData[][] = [];
  const errors: Error[] = [];
  let starts = 0;
  const target: Target = {
    interval: provider.interval,
    key: "frankfurter:USD/GEL",
    subscribers: [
      {
        onUpdateError: (error) => {
          errors.push(error);
        },
        onUpdatePriceData: (prices) => {
          received.push(prices);
        },
        onUpdateStart: () => {
          starts += 1;
        },
        options: {
          api: "frankfurter",
          attribute: "last",
          base: "USD",
          format: "{v}",
          quote: "GEL",
        },
      },
    ],
    ticker: { base: "USD", quote: "GEL" },
    url: provider.getUrl({ base: "USD", quote: "GEL" }),
  };
  const history = new QuoteHistory();
  const response = [{ base: "USD", date: "2026-12-23", quote: "GEL", rate: 2.58 }];
  history.receive(provider, target, response, new Date("2026-12-23T01:00:00Z"), 1000);
  history.receive(provider, target, response, new Date("2026-12-24T01:00:00Z"), 2000);
  assert.equal(received[0]?.[0]?.observedAt?.toISOString(), "2026-12-23T00:00:00.000Z");
  assert.equal(received[1]?.[0]?.date.toISOString(), "2026-12-24T01:00:00.000Z");
  assert.equal(received[1][0].observedAt?.toISOString(), "2026-12-23T00:00:00.000Z");
  assert.equal(
    history.receive(provider, target, [], new Date("2026-12-25T01:00:00Z"), 3000),
    false,
  );
  history.replay(target);
  const latest = received.at(-1);
  assert.ok(latest !== undefined);
  assert.equal(latest[0]?.value, 2.58);
  assert.equal(latest[0].observedAt?.toISOString(), "2026-12-23T00:00:00.000Z");
  assert.equal(errors.length, 2);
  assert.equal(starts, 0);
});

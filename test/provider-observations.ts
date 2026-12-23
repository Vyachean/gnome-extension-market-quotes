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
});

await it("registers the keyless providers with base-shared URLs and conservative cadence", () => {
  const frankfurter = getProvider("frankfurter");
  assert.equal(
    frankfurter.getUrl({ base: "EUR", quote: "USD" }),
    "https://api.frankfurter.dev/v2/rates?base=EUR",
  );
  assert.equal(frankfurter.catalogBaseConditioned, true);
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

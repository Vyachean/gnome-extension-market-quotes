import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getProvider } from "../src/providers/index.js";
import type { PriceData, Subscriber, Target } from "../src/poll-types.js";
import { collectTargets } from "../src/poll-targets.js";
import { QuoteHistory } from "../src/quote-history.js";

await describe("quote history identity", async () => {
  await it("reuses a retained quote only for the same pair on the same request URL", () => {
    const counts: number[] = [];
    const subscriber: Subscriber = {
      onUpdateError: () => {
        // No UI needed.
      },
      onUpdatePriceData: (prices: PriceData[]) => {
        counts.push(prices.length);
      },
      onUpdateStart: () => {
        // No UI needed.
      },
      options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote: "GEL" },
    };
    const provider = getProvider("coinbase");
    const [target] = collectTargets(provider, [subscriber]);
    assert.ok(target);
    const mirror: Target = {
      interval: target.interval,
      key: target.key,
      subscribers: target.subscribers,
      ticker: target.ticker,
      url: `${target.url}&mirror=1`,
    };
    const data = { data: { currency: "BTC", rates: { GEL: "100" } } };
    const history = new QuoteHistory();

    history.receive(provider, target, data, new Date(1000), 100);
    history.replay(mirror);
    assert.deepEqual(counts, [1], "A different request URL replayed another URL's quote");

    history.receive(provider, mirror, data, new Date(2000), 200);
    assert.deepEqual(counts, [1, 1], "New URL history carried the previous URL's quote");

    // The retained entry now belongs to the mirror URL, so retaining only `target` prunes it.
    history.retain([target]);
    history.replay(target);
    history.replay(mirror);
    assert.deepEqual(counts, [1, 1], "Mismatched identity survived retention");

    const kept = new QuoteHistory();
    kept.receive(provider, target, data, new Date(1000), 100);
    const beforeReplay = counts.length;
    kept.retain([target]);
    kept.replay(target);
    assert.equal(counts.length, beforeReplay + 1, "Retention dropped the matching identity");
  });
});

await describe("quote history suspend", async () => {
  await it("keeps the last two valid prices across suspend and drops transient errors", () => {
    const received: { prices: number[]; errors: unknown[] } = { errors: [], prices: [] };
    const subscriber: Subscriber = {
      onUpdateError: (error: unknown) => {
        received.errors.push(error);
      },
      onUpdatePriceData: (prices: PriceData[]) => {
        received.prices.push(...prices.map((price) => price.value));
      },
      onUpdateStart: () => {
        // No UI needed.
      },
      options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote: "GEL" },
    };
    const provider = getProvider("coinbase");
    const [target] = collectTargets(provider, [subscriber]);
    assert.ok(target);
    const other: Target = {
      interval: target.interval,
      key: target.key,
      subscribers: target.subscribers,
      ticker: target.ticker,
      url: `${target.url}&other=1`,
    };
    const history = new QuoteHistory();
    history.receive(
      provider,
      target,
      { data: { currency: "BTC", rates: { GEL: "100" } } },
      new Date(1000),
      100,
    );
    history.receive(
      provider,
      target,
      { data: { currency: "BTC", rates: { GEL: "200" } } },
      new Date(2000),
      200,
    );
    const cause = new Error("foreign cause");
    history.reportError(target, Object.assign(new Error("transient"), { cause }));
    // Setup notifications are not part of the assertions; only the post-suspend replay is.
    received.errors.length = 0;
    received.prices.length = 0;

    history.clearErrors();
    assert.equal(history.hasQuoteFor(target), true, "Suspend dropped the last valid quote");
    assert.equal(history.hasQuoteFor(other), false, "Another request URL reused the quote");
    history.replay(target);
    assert.equal(received.errors.length, 0, "Transient error survived suspend");
    assert.deepEqual(received.prices, [200, 100], "Two-price history was not preserved");
  });
});

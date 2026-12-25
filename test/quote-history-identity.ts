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

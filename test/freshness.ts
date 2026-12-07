import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getProvider } from "../src/providers/index.js";
import type { Subscriber } from "../src/poll-types.js";
import { collectTargets } from "../src/poll-targets.js";
import { QuoteHistory } from "../src/quote-history.js";

await describe("quote freshness", async () => {
  await it("expires once, replays stale status, and recovers on receipt", () => {
    const events: string[] = [];
    const subscriber: Subscriber = {
      onUpdateError: () => {
        events.push("error");
      },
      onUpdatePriceData: () => {
        events.push("price");
      },
      onUpdateStale: () => {
        events.push("stale");
      },
      onUpdateStart: () => {
        // No UI needed.
      },
      options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote: "GEL" },
    };
    const provider = getProvider("coinbase");
    const targets = collectTargets(provider, [subscriber]);
    const [target] = targets;
    assert.ok(target);
    const data = { data: { currency: "BTC", rates: { GEL: "100" } } };
    const history = new QuoteHistory();
    history.receive(provider, target, data, new Date(1000), 100);
    assert.equal(history.expire(targets, 199, 1099, 100), 1);
    assert.equal(history.expire(targets, 200, 900, 100), undefined);
    assert.equal(history.expire(targets, 300, 1300, 100), undefined);
    history.replay(target);
    assert.deepEqual(events, ["price", "stale", "price", "stale"]);
    history.receive(provider, target, data, new Date(2000), 400);
    assert.equal(history.expire(targets, 401, 2100, 100), undefined);
    assert.deepEqual(events, ["price", "stale", "price", "stale", "price", "stale"]);
  });
});

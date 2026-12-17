import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { getProvider } from "../src/providers/index.js";

await describe("provider source timestamp freshness", async () => {
  await it("accepts recent timestamps and rejects stale HitBTC timestamps", () => {
    const hitbtc = getProvider("hitbtc");
    const ticker = { base: "BTC", quote: "USDT" };
    assert.equal(
      hitbtc.parseData({ last: "123", timestamp: new Date().toISOString() }, ticker),
      123,
    );
    assert.throws(
      () => hitbtc.parseData({ last: "123", timestamp: "2020-01-01T00:00:00.000Z" }, ticker),
      /stale or future source timestamp/u,
    );
  });

  await it("rejects future Bitstamp timestamps", () => {
    const bitstamp = getProvider("bitstamp");
    assert.throws(
      () =>
        bitstamp.parseData(
          { last: "123", timestamp: (Date.now() + 120_000) / 1000 },
          { base: "BTC", quote: "USD" },
        ),
      /stale or future source timestamp/u,
    );
  });

  await it("rejects missing and malformed source timestamps", () => {
    const poloniex = getProvider("poloniex");
    for (const ts of [undefined, null, {}, "not-a-time"]) {
      assert.throws(() =>
        poloniex.parseData([{ close: "123", symbol: "BTC_USDT", ts }], {
          base: "BTC",
          quote: "USDT",
        }),
      );
    }
  });

  await it("checks HTX response time after matching its symbol channel", () => {
    const htx = getProvider("htx");
    assert.throws(
      () =>
        htx.parseData(
          {
            ch: "market.btcusdt.detail.merged",
            status: "ok",
            tick: { close: "123" },
            ts: 1,
          },
          { base: "BTC", quote: "USDT" },
        ),
      /stale or future source timestamp/u,
    );
  });
});

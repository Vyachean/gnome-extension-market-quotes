import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { getProvider } from "../src/providers/index.js";

await describe("HTX timestamp contract", async () => {
  await it("accepts old and future response-generation milliseconds without treating them as trade time", () => {
    const htx = getProvider("htx");
    const ticker = { base: "BTC", quote: "USDT" };
    for (const ts of [1, 4_102_444_800_000]) {
      assert.equal(
        htx.parseData(
          {
            ch: "market.btcusdt.detail.merged",
            status: "ok",
            tick: { close: "123" },
            ts,
          },
          ticker,
        ),
        123,
      );
    }
    for (const ts of [undefined, null, "1700000000000", 1.5, Number.NaN]) {
      assert.throws(() =>
        htx.parseData(
          {
            ch: "market.btcusdt.detail.merged",
            status: "ok",
            tick: { close: "123" },
            ts,
          },
          ticker,
        ),
      );
    }
  });
});

await describe("Poloniex timestamp contract", async () => {
  await it("treats ts as pushed-record milliseconds, separate from closeTime", () => {
    const poloniex = getProvider("poloniex");
    const ticker = { base: "BTC", quote: "USDT" };
    assert.equal(
      poloniex.parseData(
        [{ close: "123", closeTime: 1_700_000_000_000, symbol: "BTC_USDT", ts: 1 }],
        ticker,
      ),
      123,
    );
    assert.equal(
      poloniex.parseData(
        [{ close: "123", closeTime: 1, symbol: "BTC_USDT", ts: 4_102_444_800_000 }],
        ticker,
      ),
      123,
    );
    for (const ts of [undefined, null, {}, "not-a-time", 1.5]) {
      assert.throws(() => poloniex.parseData([{ close: "123", symbol: "BTC_USDT", ts }], ticker));
    }
  });
});

await describe("other explicit timestamp formats", async () => {
  await it("validates Bitstamp seconds and HitBTC ISO timestamps without age heuristics", () => {
    const bitstamp = getProvider("bitstamp");
    assert.equal(
      bitstamp.parseData({ last: "123", timestamp: "1" }, { base: "BTC", quote: "USD" }),
      123,
    );
    assert.throws(() =>
      bitstamp.parseData({ last: "123", timestamp: 1_700_000_000 }, { base: "BTC", quote: "USD" }),
    );

    const hitbtc = getProvider("hitbtc");
    assert.equal(
      hitbtc.parseData(
        { last: "123", timestamp: "2000-01-01T00:00:00.000Z" },
        { base: "BTC", quote: "USDT" },
      ),
      123,
    );
    assert.throws(() =>
      hitbtc.parseData({ last: "123", timestamp: "not-a-time" }, { base: "BTC", quote: "USDT" }),
    );
  });
});

import { it } from "node:test";
import * as assert from "node:assert/strict";
import { parseCoinGeckoTargets } from "../src/providers/catalog.js";
import { parseHTXCatalog, parseMexcCatalog } from "../src/providers/catalog-additional.js";

await it("parses only online HTX markets with ticker-compatible base and quote IDs", () => {
  assert.deepEqual(
    parseHTXCatalog({
      data: [
        { "base-currency": "btc", "quote-currency": "usdt", state: "online", symbol: "btcusdt" },
        { "base-currency": "eth", "quote-currency": "usdt", state: "offline", symbol: "ethusdt" },
      ],
      status: "ok",
    }).pairs,
    [{ base: "btc", quote: "usdt" }],
  );
  assert.throws(() =>
    parseHTXCatalog({
      data: [
        { "base-currency": "btc", "quote-currency": "usdt", state: "online", symbol: "ethusdt" },
      ],
      status: "ok",
    }),
  );
  assert.throws(() => parseHTXCatalog({ data: [], status: "ok" }));
});

await it("parses online MEXC spot markets with exact native ticker IDs", () => {
  assert.deepEqual(
    parseMexcCatalog({
      symbols: [
        { baseAsset: "BTC", quoteAsset: "USDT", status: "1", symbol: "BTCUSDT" },
        { baseAsset: "ETH", quoteAsset: "USDT", status: "2", symbol: "ETHUSDT" },
      ],
    }).pairs,
    [{ base: "BTC", quote: "USDT" }],
  );
  assert.throws(() =>
    parseMexcCatalog({
      symbols: [{ baseAsset: "BTC", quoteAsset: "USD", status: "1", symbol: "BTCUSDT" }],
    }),
  );
  assert.throws(() =>
    parseMexcCatalog({
      symbols: Array.from({ length: 20_001 }, () => ({
        baseAsset: "BTC",
        quoteAsset: "USD",
        status: "1",
        symbol: "BTCUSD",
      })),
    }),
  );
});

await it("uses only fresh, non-anomalous CoinGecko ticker targets for the requested coin ID", () => {
  assert.deepEqual(
    parseCoinGeckoTargets(
      {
        tickers: [
          { coin_id: "bitcoin", is_anomaly: false, is_stale: false, target: "USDT" },
          { coin_id: "bitcoin", is_anomaly: true, is_stale: false, target: "BAD" },
          { coin_id: "other", is_anomaly: false, is_stale: false, target: "BAD" },
          { coin_id: "bitcoin", is_anomaly: false, is_stale: true, target: "OLD" },
        ],
      },
      "Bitcoin",
    ),
    { base: "BITCOIN", kind: "base-targets", quotes: ["USDT"] },
  );
  assert.throws(() => parseCoinGeckoTargets({ tickers: [] }, "bitcoin"));
});

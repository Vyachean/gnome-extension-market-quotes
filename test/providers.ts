import { describe, it } from "node:test";
import * as assert from "node:assert";

import { getProvider, Providers } from "../src/providers/index.js";
import { throwNoData, throwApiError, formatSymbol } from "../src/providers/base-provider.js";

// Mock response data for different provider types
const mockResponses = {
  binance: { price: "56379.30000000", symbol: "BTCUSDT" },
  bitfinex: [null, null, null, null, null, null, 56_438.1],
  bitpay: [
    { code: "BTC", rate: 1 },
    { code: "USD", rate: 56_451.73 },
  ],
  coinGecko: {
    tickers: [
      { coin_id: "bitcoin", is_anomaly: false, is_stale: false, last: 56_438.1, target: "USD" },
    ],
  },
  coinbase: {
    data: {
      currency: "BTC",
      rates: {
        EUR: "47743.72",
        USD: "56451.73",
      },
    },
  },
  kraken: {
    error: [],
    result: {
      XXBTZUSD: {
        c: ["56438.10000", "0.00001000"],
      },
    },
  },
};

await describe("getLast method parsing", async () => {
  await it("should parse Binance response correctly", () => {
    const provider = getProvider("binance");
    const ticker = { base: "BTC", quote: "USDT" };
    const result = provider.getLast(mockResponses.binance, ticker);
    assert.strictEqual(result, "56379.30000000");
  });

  await it("should parse BitPay response correctly", () => {
    const provider = getProvider("bitpay");
    const ticker = { base: "BTC", quote: "USD" };
    const result = provider.getLast(mockResponses.bitpay, ticker);
    assert.strictEqual(result, 56_451.73);
  });

  await it("should parse Bitfinex response correctly", () => {
    const provider = getProvider("bitfinex");
    const ticker = { base: "BTC", quote: "USD" };
    const result = provider.getLast(mockResponses.bitfinex, ticker);
    assert.strictEqual(result, 56_438.1);
  });

  await it("should parse Coinbase response correctly", () => {
    const provider = getProvider("coinbase");
    const ticker = { base: "BTC", quote: "USD" };
    const result = provider.getLast(mockResponses.coinbase, ticker);
    assert.strictEqual(result, "56451.73");
  });

  await it("should parse Kraken response correctly", () => {
    const provider = getProvider("kraken");
    const ticker = { base: "XXBT", quote: "ZUSD" };
    const result = provider.getLast(mockResponses.kraken, ticker);
    assert.strictEqual(result, "56438.10000");
  });

  await it("should parse CoinGecko response correctly", () => {
    const provider = getProvider("coingecko");
    const ticker = { base: "bitcoin", quote: "usd" };
    const result = provider.getLast(mockResponses.coinGecko, ticker);
    assert.strictEqual(result, 56_438.1);
  });
});

await describe("error handling", async () => {
  await it("should throw error for invalid BitPay response", () => {
    const provider = getProvider("bitpay");
    const ticker = { base: "BTC", quote: "INVALID" };
    assert.throws(() => {
      provider.getLast(mockResponses.bitpay, ticker);
    }, /no data for quote INVALID/u);
  });

  await it("should throw error for Kraken error response", () => {
    const provider = getProvider("kraken");
    const ticker = { base: "XXBT", quote: "ZUSD" };
    const errorResponse = {
      error: ["Some error occurred"],
      result: {},
    };
    assert.throws(() => {
      provider.getLast(errorResponse, ticker);
    }, /Some error occurred/u);
  });

  await it("should throw error for missing Kraken pair", () => {
    const provider = getProvider("kraken");
    const ticker = { base: "INVALID", quote: "ZUSD" };
    assert.throws(() => {
      provider.getLast(mockResponses.kraken, ticker);
    }, /no data for pair INVALIDZUSD/u);
  });
});

await describe("parseData method", async () => {
  await it("should convert getLast result to number", () => {
    const provider = getProvider("binance");
    const ticker = { base: "BTC", quote: "USDT" };
    const result = provider.parseData(mockResponses.binance, ticker);
    assert.strictEqual(typeof result, "number");
    assert.strictEqual(result, 56_379.3);
  });

  await it("should handle string prices", () => {
    const provider = getProvider("kraken");
    const ticker = { base: "XXBT", quote: "ZUSD" };
    const result = provider.parseData(mockResponses.kraken, ticker);
    assert.strictEqual(typeof result, "number");
    assert.strictEqual(result, 56_438.1);
  });
});

await describe("BaseProvider helpers", async () => {
  await it("throwNoData should throw with correct message", () => {
    assert.throws(() => throwNoData("quote", "EUR"), /no data for quote EUR/u);
  });

  await it("throwApiError should throw with provided message", () => {
    assert.throws(() => throwApiError("rate limit exceeded"), /rate limit exceeded/u);
  });

  await it('throwApiError should throw "unknown error" when undefined', () => {
    assert.throws(() => throwApiError(), /unknown error/u);
  });

  await it("formatSymbol should concatenate and uppercase", () => {
    assert.strictEqual(formatSymbol("btc", "usd"), "BTCUSD");
    assert.strictEqual(formatSymbol("Eth", "Eur"), "ETHEUR");
    assert.strictEqual(formatSymbol("BTC", "USDT"), "BTCUSDT");
  });
});

await describe("provider metadata", async () => {
  await it("should have valid apiName for all providers", () => {
    for (const name of Object.keys(Providers)) {
      const provider = getProvider(name);
      assert.strictEqual(typeof provider.apiName, "string");
      assert.ok(provider.apiName.length > 0);
    }
  });

  await it("should have valid interval for all providers", () => {
    for (const name of Object.keys(Providers)) {
      const provider = getProvider(name);
      assert.strictEqual(typeof provider.interval, "number");
      assert.ok(provider.interval > 0);
    }
  });

  await it("should have default ticker for all providers", () => {
    for (const name of Object.keys(Providers)) {
      const provider = getProvider(name);
      const ticker = provider.getDefaultTicker();
      assert.ok(ticker.base);
      assert.ok(ticker.quote);
    }
  });
});

await describe("untrusted provider payloads", async () => {
  await it("rejects non-finite, non-positive and non-numeric prices", () => {
    const provider = getProvider("binance");
    const ticker = { base: "BTC", quote: "USDT" };
    for (const price of [null, undefined, false, "", " ", "NaN", Infinity, 0, -1, {}, []]) {
      assert.throws(
        () => provider.parseData({ price, symbol: "BTCUSDT" }, ticker),
        /invalid price/u,
      );
    }
  });
  await it("rejects inherited provider names", () => {
    assert.throws(() => getProvider("constructor"), /unknown api/u);
  });
  await it("rejects malformed price objects", () => {
    const provider = getProvider("binance");
    const ticker = { base: "BTC", quote: "USDT" };
    for (const payload of [null, [], 7, "invalid"]) {
      assert.throws(() => provider.parseData(payload, ticker), /invalid response/u);
    }
  });
});

await describe("provider trust boundary", async () => {
  await it("validates identifiers before constructing any provider URL", () => {
    for (const provider of Object.values(Providers)) {
      assert.throws(
        () => provider.getUrl({ base: "../BTC", quote: "USD" }),
        /invalid currency symbol/u,
      );
      assert.throws(
        () => provider.getUrl({ base: "BTC", quote: "USD&other=1" }),
        /invalid currency symbol/u,
      );
    }
  });
  await it("preserves the legacy Huobi alias", () => {
    assert.strictEqual(getProvider("huobi"), getProvider("htx"));
  });
});

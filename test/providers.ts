import { describe, it } from "node:test";
import * as assert from "node:assert";

import { getProvider, type ProviderKey, Providers } from "../src/providers/index.js";
import { throwNoData, throwApiError, formatSymbol } from "../src/providers/base-provider.js";

// Mock response data for different provider types
const mockResponses = {
  binance: { price: "56379.30000000", symbol: "BTCUSDT" },
  bitfinex: [null, null, null, null, null, null, 56438.1],
  bitpay: [
    { code: "BTC", rate: 1 },
    { code: "USD", rate: 56451.73 },
  ],
  coinGecko: {
    tickers: [{ target: "USD", last: 56438.1 }],
  },
  coinbase: {
    data: {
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

void describe("providers", () => {
  void describe("getLast method parsing", () => {
    void it("should parse Binance response correctly", () => {
      const provider = getProvider("binance");
      const ticker = { base: "BTC", quote: "USDT" };
      const result = provider.getLast(mockResponses.binance, ticker);
      assert.strictEqual(result, "56379.30000000");
    });

    void it("should parse BitPay response correctly", () => {
      const provider = getProvider("bitpay");
      const ticker = { base: "BTC", quote: "USD" };
      const result = provider.getLast(mockResponses.bitpay, ticker);
      assert.strictEqual(result, 56451.73);
    });

    void it("should parse Bitfinex response correctly", () => {
      const provider = getProvider("bitfinex");
      const ticker = { base: "BTC", quote: "USD" };
      const result = provider.getLast(mockResponses.bitfinex, ticker);
      assert.strictEqual(result, 56438.1);
    });

    void it("should parse Coinbase response correctly", () => {
      const provider = getProvider("coinbase");
      const ticker = { base: "BTC", quote: "USD" };
      const result = provider.getLast(mockResponses.coinbase, ticker);
      assert.strictEqual(result, "56451.73");
    });

    void it("should parse Kraken response correctly", () => {
      const provider = getProvider("kraken");
      const ticker = { base: "XXBT", quote: "ZUSD" };
      const result = provider.getLast(mockResponses.kraken, ticker);
      assert.strictEqual(result, "56438.10000");
    });

    void it("should parse CoinGecko response correctly", () => {
      const provider = getProvider("coingecko");
      const ticker = { base: "bitcoin", quote: "usd" };
      const result = provider.getLast(mockResponses.coinGecko, ticker);
      assert.strictEqual(result, 56438.1);
    });
  });

  void describe("error handling", () => {
    void it("should throw error for invalid BitPay response", () => {
      const provider = getProvider("bitpay");
      const ticker = { base: "BTC", quote: "INVALID" };
      assert.throws(() => {
        provider.getLast(mockResponses.bitpay, ticker);
      }, /no data for quote INVALID/);
    });

    void it("should throw error for Kraken error response", () => {
      const provider = getProvider("kraken");
      const ticker = { base: "XXBT", quote: "ZUSD" };
      const errorResponse = {
        result: {},
        error: ["Some error occurred"],
      };
      assert.throws(() => {
        provider.getLast(errorResponse, ticker);
      }, /Some error occurred/);
    });

    void it("should throw error for missing Kraken pair", () => {
      const provider = getProvider("kraken");
      const ticker = { base: "INVALID", quote: "ZUSD" };
      assert.throws(() => {
        provider.getLast(mockResponses.kraken, ticker);
      }, /no data for pair INVALIDZUSD/);
    });
  });

  void describe("parseData method", () => {
    void it("should convert getLast result to number", () => {
      const provider = getProvider("binance");
      const ticker = { base: "BTC", quote: "USDT" };
      const result = provider.parseData(mockResponses.binance, ticker);
      assert.strictEqual(typeof result, "number");
      assert.strictEqual(result, 56379.3);
    });

    void it("should handle string prices", () => {
      const provider = getProvider("kraken");
      const ticker = { base: "XXBT", quote: "ZUSD" };
      const result = provider.parseData(mockResponses.kraken, ticker);
      assert.strictEqual(typeof result, "number");
      assert.strictEqual(result, 56438.1);
    });
  });

  void describe("BaseProvider helpers", () => {
    void it("throwNoData should throw with correct message", () => {
      assert.throws(() => throwNoData("quote", "EUR"), /no data for quote EUR/);
    });

    void it("throwApiError should throw with provided message", () => {
      assert.throws(() => throwApiError("rate limit exceeded"), /rate limit exceeded/);
    });

    void it('throwApiError should throw "unknown error" when undefined', () => {
      assert.throws(() => throwApiError(undefined), /unknown error/);
    });

    void it("formatSymbol should concatenate and uppercase", () => {
      assert.strictEqual(formatSymbol("btc", "usd"), "BTCUSD");
      assert.strictEqual(formatSymbol("Eth", "Eur"), "ETHEUR");
      assert.strictEqual(formatSymbol("BTC", "USDT"), "BTCUSDT");
    });
  });

  void describe("provider metadata", () => {
    void it("should have valid apiName for all providers", () => {
      Object.keys(Providers).forEach((name: ProviderKey) => {
        const provider = getProvider(name);
        assert.strictEqual(typeof provider.apiName, "string");
        assert.ok(provider.apiName.length > 0);
      });
    });

    void it("should have valid interval for all providers", () => {
      Object.keys(Providers).forEach((name: ProviderKey) => {
        const provider = getProvider(name);
        assert.strictEqual(typeof provider.interval, "number");
        assert.ok(provider.interval > 0);
      });
    });

    void it("should have default ticker for all providers", () => {
      Object.keys(Providers).forEach((name: ProviderKey) => {
        const provider = getProvider(name);
        const ticker = provider.getDefaultTicker();
        assert.ok(ticker.base);
        assert.ok(ticker.quote);
      });
    });
  });
});

void describe("untrusted provider payloads", () => {
  void it("rejects non-finite, non-positive and non-numeric prices", () => {
    const provider = getProvider("binance");
    const ticker = { base: "BTC", quote: "USDT" };
    for (const price of [null, undefined, false, "", " ", "NaN", Infinity, 0, -1, {}, []]) {
      assert.throws(
        () => provider.parseData({ price, symbol: "BTCUSDT" }, ticker),
        /invalid price/,
      );
    }
  });
  void it("rejects inherited provider names", () => {
    assert.throws(() => getProvider("constructor"), /unknown api/);
  });
  void it("rejects malformed price objects", () => {
    const provider = getProvider("binance");
    const ticker = { base: "BTC", quote: "USDT" };
    for (const payload of [null, [], 7, "invalid"]) {
      assert.throws(() => provider.parseData(payload, ticker), /invalid response/);
    }
  });
});

void describe("provider trust boundary", () => {
  void it("validates identifiers before constructing any provider URL", () => {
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
  void it("preserves the legacy Huobi alias", () => {
    assert.strictEqual(getProvider("huobi"), getProvider("htx"));
  });
});

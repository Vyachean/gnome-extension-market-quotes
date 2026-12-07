import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getProvider } from "../src/providers/index.js";
import { parseIndicator } from "../src/settings.js";
import { positivePrice, validateSymbol } from "../src/validation.js";

describe("external data boundaries", () => {
  it("preserves legacy currency settings", () => {
    const options = parseIndicator(
      JSON.stringify({ api: "coinbase", coin: "BTC", currency: "GEL", show_base_currency: true }),
    );
    assert.equal(options.base, "BTC");
    assert.equal(options.quote, "GEL");
    assert.equal(options.format, "{b}/{q} {v}");
  });
  it("rejects malformed and oversized settings", () => {
    for (const raw of [
      "null",
      "[]",
      "{",
      JSON.stringify({ api: "constructor" }),
      JSON.stringify({ quote: "USD&foo=x" }),
      JSON.stringify({ base: "../x" }),
      JSON.stringify({ show_change: "false" }),
      JSON.stringify({ format: "x".repeat(9000) }),
    ]) {
      assert.throws(() => parseIndicator(raw));
    }
  });
  it("rejects invalid template transformers and null settings", () => {
    assert.throws(() => parseIndicator(JSON.stringify({ format: "{v!unknown}" })));
    assert.throws(() => parseIndicator(JSON.stringify({ base: null })));
  });
  it("rejects mismatched ticker identity", () => {
    const ticker = { base: "BTC", quote: "USDT" };
    for (const provider of ["binance", "binanceFutures", "mexc"]) {
      assert.throws(
        () => getProvider(provider).parseData({ symbol: "ETHUSDT", price: "12.5" }, ticker),
        /unexpected ticker symbol/,
      );
      assert.equal(
        getProvider(provider).parseData({ symbol: "BTCUSDT", price: "12.5" }, ticker),
        12.5,
      );
    }
    const bybit = getProvider("bybit");
    const response = {
      retCode: 0,
      result: { category: "spot", list: [{ symbol: "BTCUSDT", lastPrice: "12.5" }] },
    };
    assert.equal(bybit.parseData(response, ticker), 12.5);
    assert.throws(() =>
      bybit.parseData({ ...response, result: { ...response.result, category: "linear" } }, ticker),
    );
    assert.throws(() => bybit.parseData({ ...response, retCode: 10001 }, ticker));
  });
  it("accepts decimal numbers and scientific notation only", () => {
    for (const raw of ["0x10", "0b10", "Infinity", false, [], 0, -1, null]) {
      assert.throws(() => positivePrice(raw), /invalid price/);
    }
    assert.equal(positivePrice("1.25e-4"), 0.000125);
    assert.equal(positivePrice("12.5"), 12.5);
  });
  it("rejects URL path and query delimiters in symbols", () => {
    for (const raw of ["../BTC", "..", "BTC?x=1", "BTC#x", "%2f", "a/b", "x".repeat(65)]) {
      assert.throws(() => validateSymbol(raw));
    }
    assert.equal(validateSymbol("bitcoin-cash"), "bitcoin-cash");
  });
});

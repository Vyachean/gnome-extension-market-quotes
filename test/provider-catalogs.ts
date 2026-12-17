import { it } from "node:test";
import * as assert from "node:assert/strict";
import {
  parseBitPayRates,
  parseCoinbaseRates,
  parseBitsoCatalog,
  parseBtcMarketsCatalog,
  parsePoloniexCatalog,
} from "../src/providers/catalog.js";
import { getProvider } from "../src/providers/index.js";

await it("parses Bitso book identifiers as explicit pairs", () => {
  assert.deepEqual(
    parseBitsoCatalog({
      payload: [{ book: "btc_mxn" }, { book: "eth_btc" }],
      success: true,
    }).pairs,
    [
      { base: "btc", quote: "mxn" },
      { base: "eth", quote: "btc" },
    ],
  );
  assert.throws(() => parseBitsoCatalog({ payload: [], success: false }));
  assert.throws(() => parseBitsoCatalog({ payload: [{ book: "BTC_MXN_EXTRA" }], success: true }));
});

await it("keeps only online BTC Markets pairs and checks native identifiers", () => {
  assert.deepEqual(
    parseBtcMarketsCatalog([
      {
        baseAssetName: "BTC",
        marketId: "BTC-AUD",
        quoteAssetName: "AUD",
        status: "Online",
      },
      {
        baseAssetName: "ETH",
        marketId: "ETH-AUD",
        quoteAssetName: "AUD",
        status: "Offline",
      },
    ]).pairs,
    [{ base: "BTC", quote: "AUD" }],
  );
  assert.throws(() =>
    parseBtcMarketsCatalog([
      { baseAssetName: "BTC", marketId: "ETH-AUD", quoteAssetName: "AUD", status: "Online" },
    ]),
  );
});

await it("keeps only normal Poloniex pairs and checks native identifiers", () => {
  assert.deepEqual(
    parsePoloniexCatalog([
      {
        baseCurrencyName: "BTC",
        quoteCurrencyName: "USDT",
        state: "NORMAL",
        symbol: "BTC_USDT",
      },
      {
        baseCurrencyName: "ETH",
        quoteCurrencyName: "USDT",
        state: "PAUSE",
        symbol: "ETH_USDT",
      },
    ]).pairs,
    [{ base: "BTC", quote: "USDT" }],
  );
  assert.throws(() =>
    parsePoloniexCatalog([
      {
        baseCurrencyName: "BTC",
        quoteCurrencyName: "USDT",
        state: "NORMAL",
        symbol: "ETH_USDT",
      },
    ]),
  );
});

await it("wires documented pair catalogs to the active provider keys", () => {
  const providers = [
    ["bitso", "https://api.bitso.com/v3/available_books", parseBitsoCatalog],
    ["btcmarkets", "https://api.btcmarkets.net/v3/markets", parseBtcMarketsCatalog],
    ["poloniex", "https://api.poloniex.com/markets", parsePoloniexCatalog],
  ] as const;
  for (const [key, url, parser] of providers) {
    const provider = getProvider(key);
    assert.equal(provider.catalogUrl?.(), url);
    assert.equal(provider.loadCatalog, parser);
  }
});

await it("parses BitPay rates as quotes conditional on the requested base", () => {
  assert.deepEqual(
    parseBitPayRates(
      [
        { code: "USD", rate: 65_000 },
        { code: "EUR", rate: 60_000 },
      ],
      "BTC",
    ),
    { base: "BTC", kind: "base-quotes", quotes: ["EUR", "USD"] },
  );
  assert.throws(() => parseBitPayRates([{ code: "USD", rate: 0 }], "BTC"));
  const provider = getProvider("bitpay");
  assert.equal(provider.catalogUrl?.("BTC"), "https://bitpay.com/api/rates/BTC");
  assert.equal(provider.loadCatalog, parseBitPayRates);
});

await it("parses Coinbase rate keys only for the requested response base", () => {
  assert.deepEqual(
    parseCoinbaseRates({ data: { currency: "BTC", rates: { EUR: "60000", USD: "65000" } } }, "BTC"),
    { base: "BTC", kind: "base-quotes", quotes: ["EUR", "USD"] },
  );
  assert.throws(() =>
    parseCoinbaseRates({ data: { currency: "ETH", rates: { USD: "2000" } } }, "BTC"),
  );
  assert.throws(() =>
    parseCoinbaseRates({ data: { currency: "BTC", rates: { USD: "Infinity" } } }, "BTC"),
  );
  const provider = getProvider("coinbase");
  assert.equal(
    provider.catalogUrl?.("BTC"),
    "https://api.coinbase.com/v2/exchange-rates?currency=BTC",
  );
  assert.equal(provider.loadCatalog, parseCoinbaseRates);
});

await it("keeps broad Binance exchangeInfo discovery disabled", () => {
  assert.equal(getProvider("binance").catalogUrl, undefined);
  assert.equal(getProvider("binance").loadCatalog, undefined);
});

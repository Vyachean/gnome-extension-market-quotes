import { it } from "node:test";
import * as assert from "node:assert/strict";
import {
  parseBitPayRates,
  parseCoinbaseRates,
  parseBitsoCatalog,
  parseBtcMarketsCatalog,
  parsePoloniexCatalog,
  parseCoinGeckoTargets,
} from "../src/providers/catalog.js";
import {
  parseBitstampCatalog,
  parseBudaCatalog,
  parseCexioCatalog,
  parseGateCatalog,
  parseKucoinCatalog,
  parseHTXCatalog,
  parseMexcCatalog,
} from "../src/providers/catalog-additional.js";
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

await it("parses enabled Bitstamp spot pairs with native ticker symbols", () => {
  assert.deepEqual(
    parseBitstampCatalog([
      {
        base_currency: "BTC",
        counter_currency: "USD",
        market_symbol: "btcusd",
        market_type: "SPOT",
        matching: "Enabled",
        trading: "Enabled",
      },
      {
        base_currency: "ETH",
        counter_currency: "USD",
        market_symbol: "ethusd",
        market_type: "SPOT",
        matching: "Disabled",
        trading: "Enabled",
      },
    ]).pairs,
    [{ base: "BTC", quote: "USD" }],
  );
  assert.throws(() =>
    parseBitstampCatalog([
      {
        base_currency: "BTC",
        counter_currency: "USD",
        market_symbol: "ethusd",
        market_type: "SPOT",
        matching: "Enabled",
        trading: "Enabled",
      },
    ]),
  );
});

await it("parses enabled Buda markets with ticker-compatible IDs", () => {
  assert.deepEqual(
    parseBudaCatalog({
      markets: [
        { base_currency: "BTC", disabled: false, id: "BTC-CLP", quote_currency: "CLP" },
        { base_currency: "ETH", disabled: true, id: "ETH-BTC", quote_currency: "BTC" },
      ],
    }).pairs,
    [{ base: "BTC", quote: "CLP" }],
  );
  assert.throws(() =>
    parseBudaCatalog({
      markets: [{ base_currency: "BTC", disabled: false, id: "ETH-CLP", quote_currency: "CLP" }],
    }),
  );
});

await it("parses CEX.IO currency limit pair identifiers", () => {
  assert.deepEqual(
    parseCexioCatalog({
      data: {
        pairs: [
          { symbol1: "BTC", symbol2: "USD" },
          { symbol1: "ETH", symbol2: "BTC" },
        ],
      },
      e: "currency_limits",
      ok: "ok",
    }).pairs,
    [
      { base: "BTC", quote: "USD" },
      { base: "ETH", quote: "BTC" },
    ],
  );
  assert.throws(() => parseCexioCatalog({ data: { pairs: [] }, e: "currency_limits", ok: "no" }));
});

await it("filters Gate spot pairs by trade status and validates IDs", () => {
  assert.deepEqual(
    parseGateCatalog([
      { base: "BTC", id: "BTC_USDT", quote: "USDT", trade_status: "tradable" },
      { base: "ETH", id: "ETH_USDT", quote: "USDT", trade_status: "untradable" },
    ]).pairs,
    [{ base: "BTC", quote: "USDT" }],
  );
  assert.throws(() =>
    parseGateCatalog([{ base: "BTC", id: "ETH_USDT", quote: "USDT", trade_status: "buyable" }]),
  );
});

await it("filters KuCoin symbols by enabled trading and validates ticker symbols", () => {
  assert.deepEqual(
    parseKucoinCatalog({
      code: "200000",
      data: [
        { baseCurrency: "BTC", enableTrading: true, quoteCurrency: "USDT", symbol: "BTC-USDT" },
        { baseCurrency: "ETH", enableTrading: false, quoteCurrency: "USDT", symbol: "ETH-USDT" },
      ],
    }).pairs,
    [{ base: "BTC", quote: "USDT" }],
  );
  assert.throws(() =>
    parseKucoinCatalog({
      code: "200000",
      data: [
        { baseCurrency: "BTC", enableTrading: true, quoteCurrency: "USDT", symbol: "ETH-USDT" },
      ],
    }),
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
    ["bitstamp", "https://www.bitstamp.net/api/v2/markets/", parseBitstampCatalog],
    ["buda", "https://www.buda.com/api/v2/markets", parseBudaCatalog],
    ["cexio", "https://cex.io/api/currency_limits", parseCexioCatalog],
    ["bitso", "https://api.bitso.com/v3/available_books", parseBitsoCatalog],
    ["btcmarkets", "https://api.btcmarkets.net/v3/markets", parseBtcMarketsCatalog],
    ["gate", "https://api.gateio.ws/api/v4/spot/currency_pairs", parseGateCatalog],
    ["kucoin", "https://api.kucoin.com/api/v2/symbols", parseKucoinCatalog],
    ["htx", "https://api.huobi.pro/v1/common/symbols", parseHTXCatalog],
    ["mexc", "https://api.mexc.com/api/v3/exchangeInfo", parseMexcCatalog],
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

await it("wires CoinGecko page-one ticker targets to the selected coin ID", () => {
  const provider = getProvider("coingecko");
  assert.equal(
    provider.catalogUrl?.("Bitcoin"),
    "https://api.coingecko.com/api/v3/coins/bitcoin/tickers?page=1",
  );
  assert.equal(provider.loadCatalog, parseCoinGeckoTargets);
  assert.equal(provider.catalogBaseConditioned, true);
});

await it("keeps unverified discovery manual-only", () => {
  for (const key of ["binance", "bitfinex", "paymium"] as const) {
    assert.equal(getProvider(key).catalogUrl, undefined);
    assert.equal(getProvider(key).loadCatalog, undefined);
  }
});

import { describe, it } from "node:test";
import * as assert from "node:assert/strict";
import { getProvider, Providers } from "../src/providers/index.js";
import { parseIndicator } from "../src/settings.js";
import {
  parseBinanceCatalog,
  parseHitBtcCatalog,
  parseKrakenCatalog,
} from "../src/providers/catalog.js";

await describe("provider catalogs", async () => {
  await it("parses pair relationships and keeps only active markets", () => {
    const binance = parseBinanceCatalog({
      symbols: [
        { baseAsset: "BTC", quoteAsset: "USDT", status: "TRADING" },
        { baseAsset: "BAD", quoteAsset: "USDT", status: "BREAK" },
      ],
    });
    assert.deepEqual(binance.pairs, [{ base: "BTC", quote: "USDT" }]);
    const kraken = parseKrakenCatalog({
      error: [],
      result: {
        XXBTZEUR: {
          altname: "XBTEUR",
          base: "XXBT",
          quote: "ZEUR",
          status: "cancel_only",
          wsname: "XBT/EUR",
        },
        XXBTZUSD: {
          altname: "XBTUSD",
          base: "XXBT",
          quote: "ZUSD",
          status: "online",
          wsname: "XBT/USD",
        },
      },
    });
    assert.deepEqual(kraken.pairs, [
      { base: "XXBT", baseName: "XBT", quote: "ZUSD", quoteName: "USD" },
    ]);
    assert.throws(() =>
      parseKrakenCatalog({
        error: [],
        result: {
          WRONGKEY: {
            altname: "XBTUSD",
            base: "XXBT",
            quote: "ZUSD",
            status: "online",
            wsname: "XBT/USD",
          },
        },
      }),
    );
    const hitbtc = parseHitBtcCatalog({
      BTCUSDT: {
        base_currency: "BTC",
        quote_currency: "USDT",
        status: "working",
        type: "spot",
      },
    });
    assert.deepEqual(hitbtc.pairs, [{ base: "BTC", quote: "USDT" }]);
  });
});
await it("rejects malformed, empty and oversized provider catalogs", () => {
  assert.throws(() =>
    parseBinanceCatalog({ symbols: [{ baseAsset: "", quoteAsset: "USD", status: "TRADING" }] }),
  );
  assert.throws(() => parseKrakenCatalog({ error: ["maintenance"], result: {} }));
  assert.throws(() => parseHitBtcCatalog({}));
  assert.throws(() =>
    parseBinanceCatalog({
      symbols: Array.from({ length: 20_001 }, () => ({
        baseAsset: "BTC",
        quoteAsset: "USD",
        status: "TRADING",
      })),
    }),
  );
});

await describe("provider API contracts", async () => {
  await it("rejects a Coinbase response for a different base", () => {
    const provider = getProvider("coinbase");
    const ticker = { base: "BTC", quote: "GEL" };
    assert.equal(
      provider.parseData({ data: { currency: "BTC", rates: { GEL: "200000" } } }, ticker),
      200_000,
    );
    assert.throws(
      () => provider.parseData({ data: { currency: "ETH", rates: { GEL: "200000" } } }, ticker),
      /unexpected base currency/u,
    );
  });

  await it("checks the Gate trading pair", () => {
    const provider = getProvider("gate");
    const ticker = { base: "BTC", quote: "USDT" };
    assert.equal(provider.parseData([{ currency_pair: "BTC_USDT", last: "123" }], ticker), 123);
    assert.throws(
      () => provider.parseData([{ currency_pair: "ETH_USDT", last: "123" }], ticker),
      /unexpected currency pair/u,
    );
  });

  await it("uses HTX closing trade rather than bid and verifies the channel", () => {
    const provider = getProvider("htx");
    const ticker = { base: "BTC", quote: "USDT" };
    assert.equal(
      provider.parseData(
        {
          ch: "market.btcusdt.detail.merged",
          status: "ok",
          tick: { bid: [120, 1], close: 123 },
          ts: Date.now(),
        },
        ticker,
      ),
      123,
    );
    assert.throws(
      () =>
        provider.parseData(
          {
            ch: "market.ethusdt.detail.merged",
            status: "ok",
            tick: { close: 123 },
            ts: Date.now(),
          },
          ticker,
        ),
      /unexpected ticker channel/u,
    );
  });

  await it("requires a successful Bitso response for the requested book", () => {
    const provider = getProvider("bitso");
    const ticker = { base: "BTC", quote: "USD" };
    assert.equal(
      provider.parseData({ payload: { book: "btc_usd", last: "123" }, success: true }, ticker),
      123,
    );
    assert.throws(
      () =>
        provider.parseData({ payload: { book: "btc_usd", last: "123" }, success: false }, ticker),
      /unsuccessful ticker/u,
    );
    assert.throws(
      () =>
        provider.parseData({ payload: { book: "eth_usd", last: "123" }, success: true }, ticker),
      /unexpected order book/u,
    );
  });
});

await describe("provider-specific symbol casing", async () => {
  await it("normalizes BitPay currency codes without rewriting stored symbols", () => {
    const provider = getProvider("bitpay");
    const ticker = { base: "btc", quote: "gel" };
    assert.equal(provider.getUrl(ticker), "https://bitpay.com/api/rates/BTC");
    assert.equal(provider.parseData([{ code: "GEL", rate: "2.7" }], ticker), 2.7);
  });

  await it("applies Bitfinex's legacy asset aliases case-insensitively", () => {
    const provider = getProvider("bitfinex");
    assert.equal(
      provider.getUrl({ base: "dash", quote: "usd" }),
      "https://api.bitfinex.com/v2/ticker/tDSHUSD/",
    );
    assert.equal(
      provider.getUrl({ base: "iota", quote: "usd" }),
      "https://api.bitfinex.com/v2/ticker/tIOTUSD/",
    );
  });
});

await describe("provider endpoint migrations", async () => {
  await it("uses the BTC Markets v3 endpoint and validates marketId", () => {
    const provider = getProvider("btcmarkets");
    const ticker = provider.getDefaultTicker();
    assert.equal(provider.getUrl(ticker), "https://api.btcmarkets.net/v3/markets/BTC-AUD/ticker");
    assert.equal(provider.parseData({ lastPrice: "123", marketId: "BTC-AUD" }, ticker), 123);
    assert.throws(
      () => provider.parseData({ lastPrice: "123", marketId: "ETH-AUD" }, ticker),
      /unexpected market identifier/u,
    );
  });

  await it("uses current documented HitBTC and KuCoin endpoints", () => {
    const hitbtc = getProvider("hitbtc");
    const kucoin = getProvider("kucoin");
    assert.equal(
      hitbtc.getUrl(hitbtc.getDefaultTicker()),
      "https://api.hitbtc.com/api/3/public/ticker/BTCUSDT",
    );
    assert.equal(
      kucoin.getUrl(kucoin.getDefaultTicker()),
      "https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=BTC-USDT",
    );
  });

  await it("ignores stale, anomalous and wrong-coin CoinGecko tickers", () => {
    const provider = getProvider("coingecko");
    const ticker = provider.getDefaultTicker();
    const tickers = [
      { coin_id: "ethereum", is_anomaly: false, is_stale: false, last: 1, target: "USD" },
      { coin_id: "bitcoin", is_anomaly: true, is_stale: false, last: 2, target: "USD" },
      { coin_id: "bitcoin", is_anomaly: false, is_stale: true, last: 3, target: "USD" },
      { coin_id: "bitcoin", is_anomaly: false, is_stale: false, last: 123, target: "USD" },
    ];
    assert.equal(provider.parseData({ tickers }, ticker), 123);
    assert.throws(
      () => provider.parseData({ tickers: tickers.slice(0, -1) }, ticker),
      /no quote currency/u,
    );
  });
});

await describe("retired providers", async () => {
  await it("preserves old provider identifiers and never constructs requests", () => {
    const keys = ["binanceFutures", "bit2c", "bitmex", "bybit", "bybitPerpetual", "cryptocompare"];
    for (const api of keys) {
      const options = parseIndicator(JSON.stringify({ api, base: "BTC", quote: "USD" }));
      const provider = getProvider(options.api);
      assert.equal(provider.retired, true);
      assert.equal(options.api, api);
      assert.throws(() => provider.getUrl(options), /Select another provider/u);
      assert.throws(() => provider.parseData({}, options), /Select another provider/u);
    }
    const active = new Set(Object.values(Providers).filter((provider) => !provider.retired));
    assert.equal(active.size, 19);
  });

  await it("uses Binance official public market data host", () => {
    const provider = getProvider("binance");
    assert.equal(
      provider.getUrl(provider.getDefaultTicker()),
      "https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT",
    );
  });

  await it("preserves old CryptoCompare configurations without issuing requests", () => {
    const options = parseIndicator('{"api":"cryptocompare","base":"BTC","quote":"USD"}');
    assert.equal(options.api, "cryptocompare");
    const provider = getProvider(options.api);
    assert.equal(provider.retired, true);
    assert.throws(() => provider.getUrl(options), /requires authentication/u);
  });
});

await describe("Buda and CEX.IO response identity", async () => {
  await it("checks Buda market and price denomination", () => {
    const provider = getProvider("buda");
    const ticker = { base: "btc", quote: "clp" };
    const payload = { ticker: { last_price: ["123", "CLP"], market_id: "BTC-CLP" } };
    assert.equal(provider.parseData(payload, ticker), 123);
    assert.equal(provider.getUrl(ticker), "https://www.buda.com/api/v2/markets/btc-clp/ticker");
    assert.throws(
      () => provider.parseData(payload, { base: "ETH", quote: "CLP" }),
      /unexpected market identifier/u,
    );
    const wrongCurrency = { ticker: { last_price: ["123", "USD"], market_id: "BTC-CLP" } };
    assert.throws(() => provider.parseData(wrongCurrency, ticker), /unexpected quote currency/u);
  });

  await it("checks CEX.IO pair and uses uppercase REST symbols", () => {
    const provider = getProvider("cexio");
    const ticker = { base: "btc", quote: "usd" };
    assert.equal(provider.getUrl(ticker), "https://cex.io/api/ticker/BTC/USD");
    assert.equal(provider.parseData({ last: "123", pair: "BTC:USD" }, ticker), 123);
    assert.throws(
      () => provider.parseData({ last: "123", pair: "ETH:USD" }, ticker),
      /unexpected currency pair/u,
    );
    assert.throws(() => provider.parseData({ last: "123" }, ticker), /unexpected currency pair/u);
  });
});

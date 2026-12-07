import * as BaseProvider from "./base-provider.js";

function retiredProvider(
  name: string,
  documentation: string,
  reason: string,
  ticker: BaseProvider.Ticker,
): BaseProvider.Api {
  const unavailable = (): never => {
    throw new Error(`${name}: ${reason}. Select another provider.`);
  };
  return BaseProvider.defineProvider({
    apiDocs: [["API Docs", documentation]],
    apiName: `${name} (unsupported)`,
    getDefaultTicker: () => ticker,
    getLast: unavailable,
    getUrl: unavailable,
    interval: 60,
    retired: true,
  });
}

// Compatibility records only. Never send requests or silently substitute another market.
const ACCESS_UNCONFIRMED = "Public API access could not be verified";
const BTC_USDT = { base: "BTC", quote: "USDT" };

export const RetiredProviders = {
  binanceFutures: retiredProvider(
    "Binance Futures",
    "https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Symbol-Price-Ticker-v2",
    ACCESS_UNCONFIRMED,
    BTC_USDT,
  ),
  bit2c: retiredProvider(
    "Bit2C",
    "https://bit2c.co.il/home/api?language=en-US",
    ACCESS_UNCONFIRMED,
    { base: "BTC", quote: "NIS" },
  ),
  bitmex: retiredProvider(
    "BitMEX",
    "https://docs.bitmex.com/api-explorer/get-instruments",
    ACCESS_UNCONFIRMED,
    { base: "XBT", quote: "USD" },
  ),
  bybit: retiredProvider(
    "Bybit",
    "https://bybit-exchange.github.io/docs/v5/guide",
    ACCESS_UNCONFIRMED,
    BTC_USDT,
  ),
  bybitPerpetual: retiredProvider(
    "Bybit Perpetual",
    "https://bybit-exchange.github.io/docs/v5/guide",
    ACCESS_UNCONFIRMED,
    BTC_USDT,
  ),
  cryptocompare: retiredProvider(
    "CryptoCompare",
    "https://developers.coindesk.com/documentation/data-api/introduction",
    "Public API requires authentication",
    { base: "BTC", quote: "USD" },
  ),
};

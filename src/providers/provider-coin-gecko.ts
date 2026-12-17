import * as BaseProvider from "./base-provider.js";
import { parseCoinGeckoTargets } from "./catalog.js";
import { validateSymbol } from "../validation.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://docs.coingecko.com/demo/reference/coins-id-tickers"],
    ["Coins List (JSON)", "https://api.coingecko.com/api/v3/coins/list"],
  ],

  apiName: "CoinGecko",

  catalogBaseConditioned: true,

  getCatalog: (base?: string): string =>
    `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(validateSymbol(base).toLowerCase())}/tickers?page=1`,

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "bitcoin", quote: "usd" }),

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const quote = ticker.quote.toUpperCase();
    const row = BaseProvider.list(BaseProvider.field(data, "tickers")).find(
      (item) =>
        BaseProvider.field(item, "coin_id") === ticker.base.toLowerCase() &&
        BaseProvider.field(item, "target") === quote &&
        BaseProvider.field(item, "is_stale") === false &&
        BaseProvider.field(item, "is_anomaly") === false,
    );
    if (row === undefined) {
      throw new Error(`no quote currency ${quote}`);
    }
    return BaseProvider.field(row, "last");
  },

  getUrl: ({ base }: BaseProvider.Ticker): string =>
    `https://api.coingecko.com/api/v3/coins/${base}/tickers`.toLowerCase(),

  interval: 60,

  parseCatalog: parseCoinGeckoTargets,
});

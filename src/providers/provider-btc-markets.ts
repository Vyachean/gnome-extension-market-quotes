import * as BaseProvider from "./base-provider.js";
import { parseBtcMarketsCatalog } from "./catalog.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://docs.btcmarkets.net/"],
    ["Active Markets (JSON)", "https://api.btcmarkets.net/v3/markets"],
  ],

  apiName: "BTCMarkets",

  getCatalog: (): string => "https://api.btcmarkets.net/v3/markets",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "AUD" }),

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const pair = `${ticker.base}-${ticker.quote}`.toUpperCase();
    if (BaseProvider.field(data, "marketId") !== pair) {
      throw new Error("unexpected market identifier");
    }
    return BaseProvider.field(data, "lastPrice");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.btcmarkets.net/v3/markets/${`${base}-${quote}`.toUpperCase()}/ticker`,

  interval: 10,

  parseCatalog: parseBtcMarketsCatalog,
});

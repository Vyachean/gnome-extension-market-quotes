import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiName: "Poloniex",

  apiDocs: [
    ["API Docs", "https://api-docs.poloniex.com/"],
    ["Market Data", "https://api-docs.poloniex.com/spot/api/public/market-data"],
  ],

  interval: 10,

  getUrl: (_options: BaseProvider.Ticker): string => {
    return "https://api.poloniex.com/markets/ticker24h";
  },

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const pair = `${ticker.base}_${ticker.quote}`;
    const row = BaseProvider.list(data).find((item) => BaseProvider.field(item, "symbol") === pair);
    if (row === undefined) {
      throw new Error(`no data for pair ${pair}`);
    }
    return BaseProvider.field(row, "close");
  },

  getDefaultTicker: (): BaseProvider.Ticker => {
    return { base: "BTC", quote: "USDT" };
  },
});

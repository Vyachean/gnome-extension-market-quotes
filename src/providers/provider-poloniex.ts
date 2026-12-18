import * as BaseProvider from "./base-provider.js";
import { parsePoloniexCatalog } from "./catalog.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://api-docs.poloniex.com/"],
    ["Market Data", "https://api-docs.poloniex.com/spot/api/public/market-data"],
  ],

  apiName: "Poloniex",

  getCatalog: (): string => "https://api.poloniex.com/markets",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "USDT" }),

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const pair = `${ticker.base}_${ticker.quote}`;
    const row = BaseProvider.list(data).find((item) => BaseProvider.field(item, "symbol") === pair);
    if (row === undefined) {
      throw new Error(`no data for pair ${pair}`);
    }
    // Poloniex ts is when the ticker record was pushed; it is not close's trade time.
    BaseProvider.assertUnixMilliseconds(BaseProvider.field(row, "ts"));
    return BaseProvider.field(row, "close");
  },

  getUrl: (_options: BaseProvider.Ticker): string => "https://api.poloniex.com/markets/ticker24h",

  interval: 10,

  parseCatalog: parsePoloniexCatalog,
});

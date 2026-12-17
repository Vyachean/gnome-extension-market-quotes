import * as BaseProvider from "./base-provider.js";
import { ProviderIntervals, DefaultTickers } from "../defaults.js";
import { parseBinanceCatalog } from "./catalog.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://developers.binance.com/en/docs/products/spot/rest-api"]],

  apiName: "Binance",

  getCatalog: (): string => "https://data-api.binance.vision/api/v3/exchangeInfo",

  getDefaultTicker: (): BaseProvider.Ticker => DefaultTickers.BTC_USDT,

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const symbol = BaseProvider.formatSymbol(ticker.base, ticker.quote);
    if (BaseProvider.field(data, "symbol") !== symbol) {
      throw new Error("unexpected ticker symbol");
    }
    return BaseProvider.field(data, "price");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://data-api.binance.vision/api/v3/ticker/price?symbol=${BaseProvider.formatSymbol(base, quote)}`,

  interval: ProviderIntervals.CAUTIOUS,

  parseCatalog: parseBinanceCatalog,
});

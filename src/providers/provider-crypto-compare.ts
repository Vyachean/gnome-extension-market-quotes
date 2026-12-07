import * as BaseProvider from "./base-provider.js";
import { ProviderIntervals, DefaultTickers } from "../defaults.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://min-api.cryptocompare.com/documentation"]],

  apiName: "CryptoCompare",

  getDefaultTicker: (): BaseProvider.Ticker => DefaultTickers.BTC_USD,

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const record = BaseProvider.record(data);
    if (!Object.hasOwn(record, ticker.quote)) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return record[ticker.quote];
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://min-api.cryptocompare.com/data/price?fsym=${base}&tsyms=${quote}`,

  interval: ProviderIntervals.CAUTIOUS,
});

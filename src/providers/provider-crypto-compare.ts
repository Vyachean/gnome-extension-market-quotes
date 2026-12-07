import * as BaseProvider from "./base-provider.js";
import { ProviderIntervals, DefaultTickers } from "../defaults.js";

export const provider = BaseProvider.defineProvider({
  apiName: "CryptoCompare",

  apiDocs: [["API Docs", "https://min-api.cryptocompare.com/documentation"]],

  interval: ProviderIntervals.CAUTIOUS,

  getUrl: ({ base, quote }: BaseProvider.Ticker): string => {
    return `https://min-api.cryptocompare.com/data/price?fsym=${base}&tsyms=${quote}`;
  },

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const record = BaseProvider.record(data);
    if (!Object.hasOwn(record, ticker.quote)) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return record[ticker.quote];
  },

  getDefaultTicker: (): BaseProvider.Ticker => {
    return DefaultTickers.BTC_USD;
  },
});

import * as BaseProvider from "./base-provider.js";
import { DefaultTickers } from "../defaults.js";

export const provider = BaseProvider.defineProvider({
  apiName: "Coinbase",

  apiDocs: [["API Docs", "https://developers.coinbase.com/api/v2#exchange-rates"]],

  interval: 60,

  getUrl: ({ base }: BaseProvider.Ticker): string => {
    return `https://api.coinbase.com/v2/exchange-rates?currency=${base.toUpperCase()}`;
  },

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const rates = BaseProvider.record(
      BaseProvider.field(BaseProvider.field(data, "data"), "rates"),
    );
    const quote = ticker.quote.toUpperCase();
    if (!Object.hasOwn(rates, quote)) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return rates[quote];
  },

  getDefaultTicker: (): BaseProvider.Ticker => {
    return DefaultTickers.BTC_USD;
  },
});

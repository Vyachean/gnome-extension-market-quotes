import * as BaseProvider from "./base-provider.js";
import { DefaultTickers } from "../defaults.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://developers.coinbase.com/api/v2#exchange-rates"]],

  apiName: "Coinbase",

  getDefaultTicker: (): BaseProvider.Ticker => DefaultTickers.BTC_USD,

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const payload = BaseProvider.field(data, "data");
    if (BaseProvider.field(payload, "currency") !== ticker.base.toUpperCase()) {
      throw new Error("unexpected base currency");
    }
    const rates = BaseProvider.record(BaseProvider.field(payload, "rates"));
    const quote = ticker.quote.toUpperCase();
    if (!Object.hasOwn(rates, quote)) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return rates[quote];
  },

  getUrl: ({ base }: BaseProvider.Ticker): string =>
    `https://api.coinbase.com/v2/exchange-rates?currency=${base.toUpperCase()}`,

  interval: 60,
});

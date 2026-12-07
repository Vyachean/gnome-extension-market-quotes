import * as BaseProvider from "./base-provider.js";
import { DefaultTickers } from "../defaults.js";

export const provider = BaseProvider.defineProvider({
  apiName: "BitPay",

  apiDocs: [["API Docs", "https://bitpay.com/api"]],

  interval: 60,

  getUrl: ({ base }: BaseProvider.Ticker): string => {
    return `https://bitpay.com/api/rates/${base}`;
  },

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const result = BaseProvider.list(data).find(
      (row) => BaseProvider.field(row, "code") === ticker.quote,
    );
    if (result === undefined) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return BaseProvider.field(result, "rate");
  },

  getDefaultTicker: (): BaseProvider.Ticker => {
    return DefaultTickers.BTC_USD;
  },
});

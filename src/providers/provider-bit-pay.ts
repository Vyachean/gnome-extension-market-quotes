import * as BaseProvider from "./base-provider.js";
import { DefaultTickers } from "../defaults.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://bitpay.com/api"]],

  apiName: "BitPay",

  getDefaultTicker: (): BaseProvider.Ticker => DefaultTickers.BTC_USD,

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const result = BaseProvider.list(data).find(
      (row) => BaseProvider.field(row, "code") === ticker.quote,
    );
    if (result === undefined) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return BaseProvider.field(result, "rate");
  },

  getUrl: ({ base }: BaseProvider.Ticker): string => `https://bitpay.com/api/rates/${base}`,

  interval: 60,
});

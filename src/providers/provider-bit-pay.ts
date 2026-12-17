import * as BaseProvider from "./base-provider.js";
import { DefaultTickers } from "../defaults.js";
import { validateSymbol } from "../validation.js";
import { parseBitPayRates } from "./catalog.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://bitpay.com/api"]],

  apiName: "BitPay",
  catalogBaseConditioned: true,

  getCatalog: (base?: string): string =>
    `https://bitpay.com/api/rates/${encodeURIComponent(validateSymbol(base).toUpperCase())}`,

  getDefaultTicker: (): BaseProvider.Ticker => DefaultTickers.BTC_USD,

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const result = BaseProvider.list(data).find(
      (row) => BaseProvider.field(row, "code") === ticker.quote.toUpperCase(),
    );
    if (result === undefined) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return BaseProvider.field(result, "rate");
  },

  getUrl: ({ base }: BaseProvider.Ticker): string =>
    `https://bitpay.com/api/rates/${encodeURIComponent(validateSymbol(base).toUpperCase())}`,

  interval: 60,

  parseCatalog: parseBitPayRates,
});

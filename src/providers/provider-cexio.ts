import * as BaseProvider from "./base-provider.js";
import { parseCexioCatalog } from "./catalog-additional.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://docs.cex.io/"],
    ["Pairs (JSON)", "https://cex.io/api/currency_limits"],
  ],

  apiName: "CEX.IO",

  getCatalog: (): string => "https://cex.io/api/currency_limits",

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const error = BaseProvider.field(data, "error");
    if (error !== undefined && error !== null && error !== false && error !== "") {
      BaseProvider.throwApiError(error);
    }
    const pair = `${ticker.base}:${ticker.quote}`.toUpperCase();
    if (BaseProvider.field(data, "pair") !== pair) {
      throw new Error("unexpected currency pair");
    }
    return BaseProvider.field(data, "last");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://cex.io/api/ticker/${base.toUpperCase()}/${quote.toUpperCase()}`,

  interval: 10,

  parseCatalog: parseCexioCatalog,
});

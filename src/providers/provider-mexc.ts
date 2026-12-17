import * as BaseProvider from "./base-provider.js";
import { parseMexcCatalog } from "./catalog-additional.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://mexcdevelop.github.io/apidocs/spot_v3_en"]],

  apiName: "MEXC",

  getCatalog: (): string => "https://api.mexc.com/api/v3/exchangeInfo",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "USDT" }),

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const symbol = BaseProvider.formatSymbol(ticker.base, ticker.quote);
    if (BaseProvider.field(data, "symbol") !== symbol) {
      throw new Error("unexpected ticker symbol");
    }
    return BaseProvider.field(data, "price");
  },

  // https://mexcdevelop.github.io/apidocs/spot_v3_en/#symbol-price-ticker
  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.mexc.com/api/v3/ticker/price?symbol=${BaseProvider.formatSymbol(base, quote)}`,

  interval: 10,

  parseCatalog: parseMexcCatalog,
});

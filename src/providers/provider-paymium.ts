import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://github.com/Paymium/api-documentation#ticker"]],

  apiName: "Paymium",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "EUR" }),

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    if (ticker.base !== "BTC") {
      throw new Error(`invalid base ${ticker.base}`);
    }
    return BaseProvider.field(data, "price");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string => {
    if (base !== "BTC") {
      throw new Error(`invalid base ${base}`);
    }
    if (quote === "BTC") {
      // Returns some garbage
      throw new Error(`invalid quote ${quote}`);
    }
    return `https://paymium.com/api/v1/data/${quote}/ticker`.toLowerCase();
  },

  interval: 60,
});

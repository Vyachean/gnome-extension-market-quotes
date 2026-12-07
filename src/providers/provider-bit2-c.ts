import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiName: "Bit2C",

  apiDocs: [["API Docs", "https://bit2c.co.il/home/api"]],

  interval: 10,

  getUrl: ({ base, quote }: BaseProvider.Ticker): string => {
    return `https://bit2c.co.il/Exchanges/${base}${quote}/Ticker.json`;
  },

  getLast: (data: unknown): unknown => {
    const error = BaseProvider.field(data, "error");
    if (error !== undefined && error !== null && error !== false && error !== "") {
      BaseProvider.throwApiError(error);
    }
    return BaseProvider.field(data, "ll");
  },

  getDefaultTicker: (): BaseProvider.Ticker => {
    return { base: "BTC", quote: "NIS" };
  },
});

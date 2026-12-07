import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://bit2c.co.il/home/api"]],

  apiName: "Bit2C",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "NIS" }),

  getLast: (data: unknown): unknown => {
    const error = BaseProvider.field(data, "error");
    if (error !== undefined && error !== null && error !== false && error !== "") {
      BaseProvider.throwApiError(error);
    }
    return BaseProvider.field(data, "ll");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://bit2c.co.il/Exchanges/${base}${quote}/Ticker.json`,

  interval: 10,
});

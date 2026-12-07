import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://cex.io/rest-api#ticker"],
    ["Pairs (JSON)", "https://cex.io/api/currency_limits"],
  ],

  apiName: "CEX.IO",

  getLast: (data: unknown): unknown => {
    const error = BaseProvider.field(data, "error");
    if (error !== undefined && error !== null && error !== false && error !== "") {
      BaseProvider.throwApiError(error);
    }
    return BaseProvider.field(data, "last");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://cex.io/api/ticker/${base}/${quote}`,

  interval: 10,
});

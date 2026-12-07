import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiName: "CEX.IO",

  apiDocs: [
    ["API Docs", "https://cex.io/rest-api#ticker"],
    ["Pairs (JSON)", "https://cex.io/api/currency_limits"],
  ],

  interval: 10,

  getUrl: ({ base, quote }: BaseProvider.Ticker): string => {
    return `https://cex.io/api/ticker/${base}/${quote}`;
  },

  getLast: (data: unknown): unknown => {
    const error = BaseProvider.field(data, "error");
    if (error !== undefined && error !== null && error !== false && error !== "") {
      BaseProvider.throwApiError(error);
    }
    return BaseProvider.field(data, "last");
  },
});

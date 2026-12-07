import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://www.htx.com/en-us/opend/newApiPages/"]],

  apiName: "HTX",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "btc", quote: "usdt" }),

  getLast: (data: unknown): unknown => {
    if (BaseProvider.field(data, "status") === "error") {
      BaseProvider.throwApiError(BaseProvider.field(data, "err-msg"));
    }
    return BaseProvider.list(BaseProvider.field(BaseProvider.field(data, "tick"), "bid"))[0];
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.htx.com/market/detail/${`merged?symbol=${base}${quote}`.toLowerCase()}`,

  // Each API Key can send maximum of 100 https requests within 10 seconds
  // So 15 should be safe.
  interval: 15,
});

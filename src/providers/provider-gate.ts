import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://www.gate.io/docs/developers/apiv4"]],

  apiName: "Gate.io",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "USDT" }),

  getLast: (data: unknown): unknown => {
    const rows = BaseProvider.list(data);
    if (rows.length !== 1) {
      throw new Error("invalid response");
    }
    return BaseProvider.field(rows[0], "last");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${base}_${quote}`,

  interval: 60,
});

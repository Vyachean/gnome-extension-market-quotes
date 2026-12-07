import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://github.com/BTCMarkets/API/wiki/Market-data-API"],
    ["Active Markets (JSON)", "https://api.btcmarkets.net/v2/market/active"],
  ],

  apiName: "BTCMarkets",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "AUD" }),

  getLast: (data: unknown): unknown => {
    const record = BaseProvider.record(data);
    if (record["success"] === false) {
      throw new Error(`${String(record["errorCode"])}: ${String(record["errorMessage"])}`);
    }
    return record["lastPrice"];
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.btcmarkets.net/market/${base}/${quote}/tick`,

  interval: 10,
});

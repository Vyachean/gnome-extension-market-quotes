import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiName: "BTCMarkets",

  apiDocs: [
    ["API Docs", "https://github.com/BTCMarkets/API/wiki/Market-data-API"],
    ["Active Markets (JSON)", "https://api.btcmarkets.net/v2/market/active"],
  ],

  interval: 10,

  getUrl: ({ base, quote }: BaseProvider.Ticker): string => {
    return `https://api.btcmarkets.net/market/${base}/${quote}/tick`;
  },

  getLast: (data: unknown): unknown => {
    const record = BaseProvider.record(data);
    if (record["success"] === false) {
      throw new Error(`${String(record["errorCode"])}: ${String(record["errorMessage"])}`);
    }
    return record["lastPrice"];
  },

  getDefaultTicker: (): BaseProvider.Ticker => {
    return { base: "BTC", quote: "AUD" };
  },
});

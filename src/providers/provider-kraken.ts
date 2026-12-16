import * as BaseProvider from "./base-provider.js";
import { ProviderIntervals } from "../defaults.js";
import { parseKrakenCatalog } from "./catalog.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://www.kraken.com/help/api#public-market-data"],
    ["Asset Pairs (JSON)", "https://api.kraken.com/0/public/AssetPairs"],
  ],

  apiName: "Kraken",

  getCatalog: (): string => "https://api.kraken.com/0/public/AssetPairs",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "XXBT", quote: "ZUSD" }),

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const errors = BaseProvider.list(BaseProvider.field(data, "error"));
    if (errors.length > 0) {
      BaseProvider.throwApiError(errors[0]);
    }
    const pair = BaseProvider.formatSymbol(ticker.base, ticker.quote);
    const result = BaseProvider.record(BaseProvider.field(data, "result"));
    if (!Object.hasOwn(result, pair)) {
      BaseProvider.throwNoData("pair", pair);
    }
    return BaseProvider.list(BaseProvider.field(result[pair], "c"))[0];
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.kraken.com/0/public/Ticker?pair=${BaseProvider.formatSymbol(base, quote)}`,

  interval: ProviderIntervals.STANDARD,

  parseCatalog: parseKrakenCatalog,
});

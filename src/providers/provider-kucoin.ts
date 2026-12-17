import * as BaseProvider from "./base-provider.js";
import { parseKucoinCatalog } from "./catalog-additional.js";

const SUCCESS_CODE = 200_000;

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://www.kucoin.com/docs-new/api-3470160"]],

  apiName: "Kucoin",

  getCatalog: (): string => "https://api.kucoin.com/api/v2/symbols",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "USDT" }),

  getLast: (data: unknown): unknown => {
    const code = BaseProvider.field(data, "code");
    if (code !== SUCCESS_CODE && code !== "200000") {
      BaseProvider.throwApiError(BaseProvider.field(data, "msg"));
    }
    return BaseProvider.field(BaseProvider.field(data, "data"), "price");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=${`${base}-${quote}`.toUpperCase()}`,

  interval: 15,

  parseCatalog: parseKucoinCatalog,
});

import * as BaseProvider from "./base-provider.js";
import type { Ticker } from "./base-provider.js";
import { parseBudaCatalog } from "./catalog-additional.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://api.buda.com/en/"]],

  apiName: "Buda",

  getCatalog: (): string => "https://www.buda.com/api/v2/markets",

  getDefaultTicker: (): Ticker => ({ base: "BTC", quote: "CLP" }),

  getLast: (data: unknown, ticker: Ticker): unknown => {
    const payload = BaseProvider.field(data, "ticker");
    const pair = `${ticker.base}-${ticker.quote}`.toUpperCase();
    if (BaseProvider.field(payload, "market_id") !== pair) {
      throw new Error("unexpected market identifier");
    }
    const price = BaseProvider.list(BaseProvider.field(payload, "last_price"));
    if (price[1] !== ticker.quote.toUpperCase()) {
      throw new Error("unexpected quote currency");
    }
    return price[0];
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://www.buda.com/api/v2/markets/${`${base}-${quote}`.toLowerCase()}/ticker`,

  interval: 60,

  parseCatalog: parseBudaCatalog,
});

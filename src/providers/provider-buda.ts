import * as BaseProvider from "./base-provider.js";
import type { Ticker } from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://api.buda.com/#la-api-de-buda-com"]],

  apiName: "Buda",

  getDefaultTicker: (): Ticker => ({ base: "BTC", quote: "CLP" }),

  getLast: (data: unknown): unknown => {
    return BaseProvider.list(
      BaseProvider.field(BaseProvider.field(data, "ticker"), "last_price"),
    )[0];
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://www.buda.com/api/v2/markets/${base}-${quote}/ticker`,

  interval: 60,
});

import * as BaseProvider from "./base-provider.js";
import type { Ticker } from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiName: "Buda",

  apiDocs: [["API Docs", "https://api.buda.com/#la-api-de-buda-com"]],

  interval: 60,

  getDefaultTicker: (): Ticker => {
    return { base: "BTC", quote: "CLP" };
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string => {
    return `https://www.buda.com/api/v2/markets/${base}-${quote}/ticker`;
  },

  getLast: (data: unknown): unknown => {
    return BaseProvider.list(
      BaseProvider.field(BaseProvider.field(data, "ticker"), "last_price"),
    )[0];
  },
});

import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiName: "HitBTC",

  apiDocs: [["API Docs", "https://api.hitbtc.com/"]],

  interval: 15,

  getUrl: ({ base, quote }: BaseProvider.Ticker): string => {
    return `https://api.hitbtc.com/api/2/public/ticker/${BaseProvider.formatSymbol(base, quote)}`;
  },

  getLast: (data: unknown): unknown => {
    return BaseProvider.field(data, "last");
  },
});

import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://api.hitbtc.com/"],
    ["Symbols (JSON)", "https://api.hitbtc.com/api/3/public/symbol"],
  ],

  apiName: "HitBTC",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "USDT" }),

  getLast: (data: unknown): unknown => BaseProvider.field(data, "last"),

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.hitbtc.com/api/3/public/ticker/${BaseProvider.formatSymbol(base, quote)}`,

  interval: 15,
});

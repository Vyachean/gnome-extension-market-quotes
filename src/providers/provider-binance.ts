import * as BaseProvider from "./base-provider.js";
import { ProviderIntervals, DefaultTickers } from "../defaults.js";

export const provider = BaseProvider.defineProvider({
  apiName: "Binance",

  apiDocs: [
    ["API Docs", "https://binance-docs.github.io/apidocs/spot/en/#symbol-price-ticker"],
  ],

  interval: ProviderIntervals.CAUTIOUS,

  getUrl: ({ base, quote }: BaseProvider.Ticker): string => {
    return `https://api.binance.com/api/v3/ticker/price?symbol=${BaseProvider.formatSymbol(base, quote)}`;
  },

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const symbol = BaseProvider.formatSymbol(ticker.base, ticker.quote);
    if (BaseProvider.field(data, "symbol") !== symbol) {
      throw new Error("unexpected ticker symbol");
    }
    return BaseProvider.field(data, "price");
  },

  getDefaultTicker: (): BaseProvider.Ticker => {
    return DefaultTickers.BTC_USDT;
  },
});

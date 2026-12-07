import * as BaseProvider from "./base-provider.js";
import { ProviderIntervals, DefaultTickers } from "../defaults.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    [
      "API Docs",
      "https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Symbol-Price-Ticker-v2",
    ],
  ],

  apiName: "Binance Futures",

  getDefaultTicker: (): BaseProvider.Ticker => DefaultTickers.BTC_USDT,

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const symbol = BaseProvider.formatSymbol(ticker.base, ticker.quote);
    if (BaseProvider.field(data, "symbol") !== symbol) {
      throw new Error("unexpected ticker symbol");
    }
    return BaseProvider.field(data, "price");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://fapi.binance.com/fapi/v2/ticker/price?symbol=${BaseProvider.formatSymbol(base, quote)}`,

  interval: ProviderIntervals.CAUTIOUS,
});

import * as BaseProvider from "./base-provider.js";
import { parseGateCatalog } from "./catalog-additional.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://www.gate.com/docs/developers/apiv4/en/spot/"]],

  apiName: "Gate.io",

  getCatalog: (): string => "https://api.gateio.ws/api/v4/spot/currency_pairs",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "USDT" }),

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const rows = BaseProvider.list(data);
    if (rows.length !== 1) {
      throw new Error("invalid response");
    }
    const [row] = rows;
    const pair = `${ticker.base}_${ticker.quote}`.toUpperCase();
    if (BaseProvider.field(row, "currency_pair") !== pair) {
      throw new Error("unexpected currency pair");
    }
    return BaseProvider.field(row, "last");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${`${base}_${quote}`.toUpperCase()}`,

  interval: 60,

  parseCatalog: parseGateCatalog,
});

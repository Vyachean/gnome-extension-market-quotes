import * as BaseProvider from "./base-provider.js";
import { parseHTXCatalog } from "./catalog-additional.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://huobiapi.github.io/docs/spot/v1/en/#get-latest-aggregated-ticker"],
  ],

  apiName: "HTX",

  getCatalog: (): string => "https://api.huobi.pro/v1/common/symbols",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "btc", quote: "usdt" }),

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    if (BaseProvider.field(data, "status") !== "ok") {
      BaseProvider.throwApiError(BaseProvider.field(data, "err-msg"));
    }
    const pair = `${ticker.base}${ticker.quote}`.toLowerCase();
    if (BaseProvider.field(data, "ch") !== `market.${pair}.detail.merged`) {
      throw new Error("unexpected ticker channel");
    }
    // HTX documents this as response generation time (milliseconds), not trade time.
    BaseProvider.assertUnixMilliseconds(BaseProvider.field(data, "ts"));
    return BaseProvider.field(BaseProvider.field(data, "tick"), "close");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.htx.com/market/detail/${`merged?symbol=${base}${quote}`.toLowerCase()}`,

  // Each API Key can send maximum of 100 https requests within 10 seconds
  // So 15 should be safe.
  interval: 15,

  parseCatalog: parseHTXCatalog,
});

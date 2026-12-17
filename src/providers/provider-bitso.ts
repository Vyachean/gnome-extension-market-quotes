import * as BaseProvider from "./base-provider.js";
import { parseBitsoCatalog } from "./catalog.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://docs.bitso.com/bitso-api/docs/ticker"],
    ["Books (JSON)", "https://api.bitso.com/v3/available_books"],
  ],

  apiName: "Bitso",

  getCatalog: (): string => "https://api.bitso.com/v3/available_books",

  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    if (BaseProvider.field(data, "success") !== true) {
      throw new Error("unsuccessful ticker response");
    }
    const payload = BaseProvider.field(data, "payload");
    const pair = `${ticker.base}_${ticker.quote}`.toLowerCase();
    if (BaseProvider.field(payload, "book") !== pair) {
      throw new Error("unexpected order book");
    }
    return BaseProvider.field(payload, "last");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.bitso.com/v3/ticker?book=${base}_${quote}`.toLowerCase(),

  /* Quote https://bitso.com/api_info#rate-limits
   *
   * > Rate limits are are based on one minute windows. If you do more than 30
   * > requests in a minute, you get locked out for one minute.
   */
  interval: 10,

  parseCatalog: parseBitsoCatalog,
});

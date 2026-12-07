import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://bitso.com/api_info#http-api-responses"],
    ["Books (JSON)", "https://api.bitso.com/v3/available_books"],
  ],

  apiName: "Bitso",

  getLast: (data: unknown): unknown =>
    BaseProvider.field(BaseProvider.field(data, "payload"), "last"),

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://api.bitso.com/v3/ticker?book=${base}_${quote}`.toLowerCase(),

  /* Quote https://bitso.com/api_info#rate-limits
   *
   * > Rate limits are are based on one minute windows. If you do more than 30
   * > requests in a minute, you get locked out for one minute.
   */
  interval: 10,
});

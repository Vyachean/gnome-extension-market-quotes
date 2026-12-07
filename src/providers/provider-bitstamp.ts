import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://www.bitstamp.net/api/"]],

  apiName: "Bitstamp",

  getLast: (data: unknown): unknown => BaseProvider.field(data, "last"),

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://www.bitstamp.net/api/v2/ticker/${base}${quote}`.toLowerCase(),

  // Quote 2013-08-09  ---  https://www.bitstamp.net/api/
  // `` Do not make more than 600 request per 10 minutes or we will ban your
  //  IP address. ''
  interval: 10,
});

import * as BaseProvider from "./base-provider.js";
import { parseBitstampCatalog } from "./catalog-additional.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://www.bitstamp.net/api/"]],

  apiName: "Bitstamp",

  getCatalog: (): string => "https://www.bitstamp.net/api/v2/markets/",

  getLast: (data: unknown): unknown => {
    BaseProvider.assertRecentSourceTimestamp(BaseProvider.field(data, "timestamp"));
    return BaseProvider.field(data, "last");
  },

  getUrl: ({ base, quote }: BaseProvider.Ticker): string =>
    `https://www.bitstamp.net/api/v2/ticker/${base}${quote}`.toLowerCase(),

  // Quote 2013-08-09  ---  https://www.bitstamp.net/api/
  // `` Do not make more than 600 request per 10 minutes or we will ban your
  //  IP address. ''
  interval: 10,

  parseCatalog: parseBitstampCatalog,
});

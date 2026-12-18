import * as BaseProvider from "./base-provider.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [
    ["API Docs", "https://docs.bitfinex.com/v1/reference#rest-public-ticker"],
    ["Symbols (JSON)", "https://api.bitfinex.com/v1/symbols"],
  ],

  apiName: "Bitfinex",

  getDefaultTicker: (): BaseProvider.Ticker => ({ base: "BTC", quote: "USD" }),

  getLast: (data: unknown): unknown => BaseProvider.list(data)[6],

  getUrl: ({ base, quote }: BaseProvider.Ticker): string => {
    const normalizedBase = base.toUpperCase();
    let symbol = normalizedBase;
    switch (normalizedBase) {
      case "DASH": {
        symbol = "DSH";
        break;
      }
      case "IOTA": {
        symbol = "IOT";
        break;
      }
      case "QTUM": {
        symbol = "QTM";
        break;
      }
      case "DATA": {
        symbol = "DAT";
        break;
      }
      case "QASH": {
        symbol = "QSH";
        break;
      }
      default: {
        break;
      }
    }
    return `https://api.bitfinex.com/v2/ticker/t${symbol}${quote.toUpperCase()}/`;
  },

  /* Quote https://www.bitfinex.com/posts/188
   *
   * > If an IP address exceeds 90 requests per minute to the REST APIs,
   * > the requesting IP address will be blocked for 10-60 seconds
   */
  interval: 10,
});

import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Bitfinex";

  public readonly apiDocs = [
    ["API Docs", "https://docs.bitfinex.com/v1/reference#rest-public-ticker"],
    ["Symbols (JSON)", "https://api.bitfinex.com/v1/symbols"],
  ];

  /* Quote https://www.bitfinex.com/posts/188
   *
   * > If an IP address exceeds 90 requests per minute to the REST APIs,
   * > the requesting IP address will be blocked for 10-60 seconds
   */
  public readonly interval = 10;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    switch (base) {
      case "DASH": {
        base = "DSH";
        break;
      }
      case "IOTA": {
        base = "IOT";
        break;
      }
      case "QTUM": {
        base = "QTM";
        break;
      }
      case "DATA": {
        base = "DAT";
        break;
      }
      case "QASH": {
        base = "QSH";
        break;
      }
      default: {
        break;
      }
    }
    return `https://api.bitfinex.com/v2/ticker/t${base}${quote}/`;
  }

  public getLast(data: unknown): unknown {
    return BaseProvider.list(data)[6];
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "USD" };
  }
}

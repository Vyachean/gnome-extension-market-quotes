import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Bitstamp";

  public readonly apiDocs = [["API Docs", "https://www.bitstamp.net/api/"]];

  // Quote 2013-08-09  ---  https://www.bitstamp.net/api/
  // `` Do not make more than 600 request per 10 minutes or we will ban your
  //  IP address. ''
  public readonly interval = 10;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://www.bitstamp.net/api/v2/ticker/${base}${quote}`.toLowerCase();
  }

  public getLast(data: unknown): unknown {
    return BaseProvider.field(data, "last");
  }
}

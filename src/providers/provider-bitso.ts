import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Bitso";

  public readonly apiDocs = [
    ["API Docs", "https://bitso.com/api_info#http-api-responses"],
    ["Books (JSON)", "https://api.bitso.com/v3/available_books"],
  ];

  /* Quote https://bitso.com/api_info#rate-limits
   *
   * > Rate limits are are based on one minute windows. If you do more than 30
   * > requests in a minute, you get locked out for one minute.
   */
  public readonly interval = 10;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://api.bitso.com/v3/ticker?book=${base}_${quote}`.toLowerCase();
  }

  public getLast(data: unknown): unknown {
    return BaseProvider.field(BaseProvider.field(data, "payload"), "last");
  }
}

import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "CEX.IO";

  public readonly apiDocs = [
    ["API Docs", "https://cex.io/rest-api#ticker"],
    ["Pairs (JSON)", "https://cex.io/api/currency_limits"],
  ];

  public readonly interval = 10;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://cex.io/api/ticker/${base}/${quote}`;
  }

  public getLast(data: unknown): unknown {
    const error = BaseProvider.field(data, "error");
    if (error) {
      BaseProvider.throwApiError(error);
    }
    return BaseProvider.field(data, "last");
  }
}

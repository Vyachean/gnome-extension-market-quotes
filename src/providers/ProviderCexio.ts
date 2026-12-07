import * as BaseProvider from "./BaseProvider.js";

export class Api extends BaseProvider.Api {
  apiName = "CEX.IO";

  apiDocs = [
    ["API Docs", "https://cex.io/rest-api#ticker"],
    ["Pairs (JSON)", "https://cex.io/api/currency_limits"],
  ];

  interval = 10;

  getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://cex.io/api/ticker/${base}/${quote}`;
  }

  getLast(data: unknown): unknown {
    const error = BaseProvider.field(data, "error");
    if (error) {
      BaseProvider.throwApiError(error);
    }
    return BaseProvider.field(data, "last");
  }
}

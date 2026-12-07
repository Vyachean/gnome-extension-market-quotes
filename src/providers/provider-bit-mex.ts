import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "BitMEX";

  public readonly apiDocs = [["API Docs", "https://www.bitmex.com/app/restAPI"]];

  // ```
  //   Requests to our REST API are rate limited to 300 requests per 5
  //   Minutes.  This counter refills continuously. If you are not logged in,
  //   Your ratelimit is 150/5minutes.
  // ```
  public readonly interval = 10;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    const symbol = BaseProvider.formatSymbol(base, quote);
    return "https://www.bitmex.com" + `/api/v1/instrument?symbol=${symbol}&columns=lastPrice`;
  }

  public getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const row = BaseProvider.list(data)[0];
    const symbol = BaseProvider.formatSymbol(ticker.base, ticker.quote);
    if (BaseProvider.field(row, "symbol") !== symbol) {
      throw new Error(
        `expected symbol ${symbol}, get ${String(BaseProvider.field(row, "symbol"))}`,
      );
    }
    return BaseProvider.field(row, "lastPrice");
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "XBT", quote: "USD" };
  }
}

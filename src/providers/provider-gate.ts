import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Gate.io";

  public readonly apiDocs = [["API Docs", "https://www.gate.io/docs/developers/apiv4"]];

  public readonly interval = 60; // Unknown, guessing

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${base}_${quote}`;
  }

  public getLast(data: unknown): unknown {
    const rows = BaseProvider.list(data);
    if (rows.length !== 1) {
      throw new Error("invalid response");
    }
    return BaseProvider.field(rows[0], "last");
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "USDT" };
  }
}

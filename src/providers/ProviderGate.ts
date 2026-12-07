import * as BaseProvider from "./BaseProvider.js";

export class Api extends BaseProvider.Api {
  apiName = "Gate.io";

  apiDocs = [["API Docs", "https://www.gate.io/docs/developers/apiv4"]];

  interval = 60; // Unknown, guessing

  getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://api.gateio.ws/api/v4/spot/tickers?currency_pair=${base}_${quote}`;
  }

  getLast(data: unknown): unknown {
    const rows = BaseProvider.list(data);
    if (rows.length !== 1) {
      throw new Error("invalid response");
    }
    return BaseProvider.field(rows[0], "last");
  }

  override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "USDT" };
  }
}

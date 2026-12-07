import * as BaseProvider from "./BaseProvider.js";

export class Api extends BaseProvider.Api {
  apiName = "Bit2C";

  apiDocs = [["API Docs", "https://bit2c.co.il/home/api"]];

  interval = 10; // Unknown, guessing

  getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://bit2c.co.il/Exchanges/${base}${quote}/Ticker.json`;
  }

  getLast(data: unknown): unknown {
    const error = BaseProvider.field(data, "error");
    if (error) {
      BaseProvider.throwApiError(error);
    }
    return BaseProvider.field(data, "ll");
  }

  override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "NIS" };
  }
}

import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Bit2C";

  public readonly apiDocs = [["API Docs", "https://bit2c.co.il/home/api"]];

  public readonly interval = 10; // Unknown, guessing

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://bit2c.co.il/Exchanges/${base}${quote}/Ticker.json`;
  }

  public getLast(data: unknown): unknown {
    const error = BaseProvider.field(data, "error");
    if (error) {
      BaseProvider.throwApiError(error);
    }
    return BaseProvider.field(data, "ll");
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "NIS" };
  }
}

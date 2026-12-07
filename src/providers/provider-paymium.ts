import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Paymium";

  public readonly apiDocs = [["API Docs", "https://github.com/Paymium/api-documentation#ticker"]];

  public readonly interval = 60; // Unclear, should be safe

  public getUrl({ base: _base, quote }: BaseProvider.Ticker): string {
    if (quote === "BTC") {
      // Returns some garbage
      throw new Error(`invalid quote ${quote}`);
    }
    return `https://paymium.com/api/v1/data/${quote}/ticker`.toLowerCase();
  }

  public getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    if (ticker.base !== "BTC") {
      throw new Error(`invalid base ${ticker.base}`);
    }
    return BaseProvider.field(data, "price");
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "EUR" };
  }
}

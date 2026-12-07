import * as BaseProvider from "./BaseProvider.js";

export class Api extends BaseProvider.Api {
  apiName = "Paymium";

  apiDocs = [["API Docs", "https://github.com/Paymium/api-documentation#ticker"]];

  interval = 60; // Unclear, should be safe

  getUrl({ base: _base, quote }: BaseProvider.Ticker): string {
    if (quote === "BTC") {
      // Returns some garbage
      throw new Error(`invalid quote ${quote}`);
    }
    return `https://paymium.com/api/v1/data/${quote}/ticker`.toLowerCase();
  }

  getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    if (ticker.base !== "BTC") {
      throw new Error(`invalid base ${ticker.base}`);
    }
    return BaseProvider.field(data, "price");
  }

  override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "EUR" };
  }
}

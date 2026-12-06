import * as BaseProvider from "./BaseProvider.js";

export class Api extends BaseProvider.Api {
  apiName = "MEXC";

  apiDocs = [["API Docs", "https://mexcdevelop.github.io/apidocs/spot_v3_en"]];

  interval = 10; // unknown, guessing

  getUrl({ base, quote }: BaseProvider.Ticker): string {
    // https://mexcdevelop.github.io/apidocs/spot_v3_en/#symbol-price-ticker
    return `https://api.mexc.com/api/v3/ticker/price?symbol=${base}${quote}`;
  }

  getLast(data: unknown): unknown {
    return BaseProvider.field(data,"price");
  }

  override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "USDT" };
  }
}

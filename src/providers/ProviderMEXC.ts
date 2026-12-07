import * as BaseProvider from "./BaseProvider.js";

export class Api extends BaseProvider.Api {
  apiName = "MEXC";

  apiDocs = [["API Docs", "https://mexcdevelop.github.io/apidocs/spot_v3_en"]];

  interval = 10; // unknown, guessing

  getUrl({ base, quote }: BaseProvider.Ticker): string {
    // https://mexcdevelop.github.io/apidocs/spot_v3_en/#symbol-price-ticker
    return `https://api.mexc.com/api/v3/ticker/price?symbol=${BaseProvider.formatSymbol(base, quote)}`;
  }

  getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const symbol = BaseProvider.formatSymbol(ticker.base, ticker.quote);
    if (BaseProvider.field(data, "symbol") !== symbol) {
      throw new Error("unexpected ticker symbol");
    }
    return BaseProvider.field(data, "price");
  }

  override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "USDT" };
  }
}

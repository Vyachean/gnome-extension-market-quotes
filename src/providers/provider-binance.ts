import * as BaseProvider from "./base-provider.js";
import { ProviderIntervals, DefaultTickers } from "../defaults.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Binance";

  public readonly apiDocs = [
    ["API Docs", "https://binance-docs.github.io/apidocs/spot/en/#symbol-price-ticker"],
  ];

  public readonly interval = ProviderIntervals.CAUTIOUS;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://api.binance.com/api/v3/ticker/price?symbol=${BaseProvider.formatSymbol(base, quote)}`;
  }

  public getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const symbol = BaseProvider.formatSymbol(ticker.base, ticker.quote);
    if (BaseProvider.field(data, "symbol") !== symbol) {
      throw new Error("unexpected ticker symbol");
    }
    return BaseProvider.field(data, "price");
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return DefaultTickers.BTC_USDT;
  }
}

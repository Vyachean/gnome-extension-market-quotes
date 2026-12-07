import * as BaseProvider from "./base-provider.js";
import { DefaultTickers } from "../defaults.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Coinbase";

  public readonly apiDocs = [["API Docs", "https://developers.coinbase.com/api/v2#exchange-rates"]];

  public readonly interval = 60; // Unclear, should be safe

  public getUrl({ base }: BaseProvider.Ticker): string {
    return `https://api.coinbase.com/v2/exchange-rates?currency=${base.toUpperCase()}`;
  }

  public getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const rates = BaseProvider.record(
      BaseProvider.field(BaseProvider.field(data, "data"), "rates"),
    );
    const quote = ticker.quote.toUpperCase();
    if (!Object.hasOwn(rates, quote)) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return rates[quote];
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return DefaultTickers.BTC_USD;
  }
}

import * as BaseProvider from "./BaseProvider.js";
import { DefaultTickers } from "../defaults.js";

export class Api extends BaseProvider.Api {
  apiName = "Coinbase";

  apiDocs = [["API Docs", "https://developers.coinbase.com/api/v2#exchange-rates"]];

  interval = 60; // Unclear, should be safe

  getUrl({ base }: BaseProvider.Ticker): string {
    return `https://api.coinbase.com/v2/exchange-rates?currency=${base.toUpperCase()}`;
  }

  getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const rates = BaseProvider.record(
      BaseProvider.field(BaseProvider.field(data, "data"), "rates"),
    );
    const quote = ticker.quote.toUpperCase();
    if (!Object.hasOwn(rates, quote)) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return rates[quote];
  }

  override getDefaultTicker(): BaseProvider.Ticker {
    return DefaultTickers.BTC_USD;
  }
}

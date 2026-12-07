import * as BaseProvider from "./BaseProvider.js";
import { ProviderIntervals, DefaultTickers } from "../defaults.js";

export class Api extends BaseProvider.Api {
  apiName = "CryptoCompare";

  apiDocs = [["API Docs", "https://min-api.cryptocompare.com/documentation"]];

  interval = ProviderIntervals.CAUTIOUS;

  getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://min-api.cryptocompare.com/data/price?fsym=${base}&tsyms=${quote}`;
  }

  getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const record = BaseProvider.record(data);
    if (!Object.hasOwn(record, ticker.quote)) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return record[ticker.quote];
  }

  override getDefaultTicker(): BaseProvider.Ticker {
    return DefaultTickers.BTC_USD;
  }
}
